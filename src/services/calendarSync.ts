import {
  Board,
  CalendarSyncSettings,
  ExternalCalendarSource,
  IcsFeedSource,
  IcsImportMode,
  TaskItem,
  TaskStatus,
} from '../types';
import {
  clearGoogleCalendarAccessToken,
  getGoogleCalendarAccessToken,
  getGoogleCalendarConnectedEmail,
  getServerAuthToken,
} from './firebase';
import {
  DetectedOriginBoard,
  detectTitleStatusPrefix,
  parseIcsContent,
  parseIcsContentDetailed,
} from '../utils/icsParser';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { clearTaskNotificationCache } from './notifications';
import { getActiveHolidaysConfig, shiftTaskDatesOutOfHoliday } from '../utils/holidays';
import {
  deduplicateExternalEvents,
  deduplicateTaskList,
  getCoreExternalEventId,
  getSemanticTaskFingerprint,
  normalizeTaskTitle,
} from '../utils/taskDeduplication';
import {
  calculateAllOccurrences,
  createFollowUpPeriodicRule,
  expandTaskToFollowUpPeriodicSeries,
  extendRecurringSeries,
  replanSeriesFromTask,
} from '../utils/recurrence';
import { getLocalIanaTimeZone } from '../utils/dateTime';

function normalizeCalendarMatchTitle(title?: string): string {
  const stripped = (title || '')
    .replace(/^[\s\u200B\uFEFF]+/, '')
    .replace(/^(?:✅|✔️|☑️|✔|☑|🚩)\uFE0F?\s*/u, '');
  return normalizeTaskTitle(stripped);
}

export interface ExternalCalendarEvent {
  source: ExternalCalendarSource;
  externalEventId: string;
  externalCalendarId: string;
  externalCalendarName: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  isAllDay?: boolean;
  timezone?: string;
  meetingUrl?: string;
  targetBoardId: string;
  originBoardId?: string;
  originBoardName?: string;
  priority?: string;
  type?: string;
  tags?: string[];
  assignee?: string;
  status?: TaskStatus;
  completedAt?: string | null;
  completionOutcome?: 'completed' | 'missed' | null;
}

export interface MissingCalendarPeriodicPrompt {
  seriesKey: string;
  recurrenceSeriesId?: string;
  anchorTaskId: string;
  title: string;
  calendarName: string;
  externalCalendarId: string;
  externalEventId: string;
  pendingTaskIds: string[];
  pendingCount: number;
  reason: 'completed_in_calendar' | 'missing_from_calendar';
}

export interface CalendarSyncRunResult {
  skipped?: boolean;
  reason?: string;
  createdCount: number;
  updatedCount: number;
  removedCount: number;
  unchangedCount: number;
  nextTasks: TaskItem[];
  changedTasks: TaskItem[];
  removedTaskIds: string[];
  providerMessages: string[];
  errors: string[];
  googleNeedsAuth?: boolean;
  googleSyncedAt?: string;
  syncedIcsFeedIds: string[];
  missingPeriodicPrompts?: MissingCalendarPeriodicPrompt[];
}

export function getApiBasePrefix(): string {
  const base = (import.meta as any).env?.BASE_URL || '/chronotask/';
  const clean = base.endsWith('/') ? base.slice(0, -1) : base;
  if (typeof window !== 'undefined') {
    const pathname = window.location.pathname || '';
    if (clean && !pathname.startsWith(clean)) {
      return '';
    }
  }
  return clean;
}

function buildApiUrl(subpath: string): string {
  const prefix = getApiBasePrefix();
  return `${prefix}${subpath}`;
}

const SYNC_FETCH_TIMEOUT_MS = 15000;
const GOOGLE_CALENDAR_SYNC_STATE_KEY = 'kronotask_gcal_sync_state_v1';

interface GoogleSyncState {
  syncToken: string;
  windowSignature: string;
  updatedAt: string;
}

function readGoogleSyncState(): GoogleSyncState | null {
  try {
    const raw = localStorage.getItem(GOOGLE_CALENDAR_SYNC_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.syncToken === 'string' && typeof parsed.windowSignature === 'string') {
      return parsed as GoogleSyncState;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeGoogleSyncState(state: GoogleSyncState): void {
  try {
    localStorage.setItem(GOOGLE_CALENDAR_SYNC_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function clearGoogleCalendarSyncState(): void {
  try {
    localStorage.removeItem(GOOGLE_CALENDAR_SYNC_STATE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = SYNC_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError' && !externalSignal?.aborted) {
      throw new Error('La solicitud de calendario tardó demasiado en responder.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function authenticatedServerFetch(subpath: string, init: RequestInit = {}): Promise<Response> {
  const token = await getServerAuthToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetchWithTimeout(buildApiUrl(subpath), {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });
}

function extractGoogleMeetingUrl(item: any): string | undefined {
  if (item.hangoutLink) return String(item.hangoutLink);
  const entryPoints = item.conferenceData?.entryPoints;
  if (Array.isArray(entryPoints)) {
    const video = entryPoints.find((e: any) => e.entryPointType === 'video' && e.uri);
    if (video?.uri) return String(video.uri);
  }
  const text = `${item.location || ''}\n${item.description || ''}`;
  const match = text.match(/https:\/\/(?:teams\.microsoft\.com|meet\.google\.com|[\w.-]*zoom\.us)\/[^\s<>"')]+/i);
  return match ? match[0] : undefined;
}

function parseGoogleCalendarItem(item: any, targetBoardId: string): ExternalCalendarEvent | null {
  let startDate = '';
  let endDate = '';
  const isAllDay = Boolean(!item.start?.dateTime && item.start?.date);
  const timezone = item.start?.timeZone
    ? String(item.start.timeZone)
    : isAllDay
    ? getLocalIanaTimeZone()
    : undefined;

  if (item.start?.dateTime) {
    startDate = new Date(item.start.dateTime).toISOString();
  } else if (item.start?.date) {
    const [y, m, d] = String(item.start.date).split('-').map(Number);
    startDate = new Date(y, (m || 1) - 1, d || 1, 9, 0, 0).toISOString();
  }
  if (!startDate) return null;

  if (item.end?.dateTime) {
    endDate = new Date(item.end.dateTime).toISOString();
  } else if (item.end?.date) {
    const [y, m, d] = String(item.end.date).split('-').map(Number);
    const inclusiveEnd = new Date(y, (m || 1) - 1, (d || 1) - 1, 21, 0, 0);
    endDate =
      inclusiveEnd.getTime() < new Date(startDate).getTime()
        ? new Date(new Date(startDate).setHours(21, 0, 0, 0)).toISOString()
        : inclusiveEnd.toISOString();
  } else if (isAllDay) {
    const s = new Date(startDate);
    endDate = new Date(s.getFullYear(), s.getMonth(), s.getDate(), 21, 0, 0).toISOString();
  } else {
    endDate = new Date(new Date(startDate).getTime() + 60 * 60 * 1000).toISOString();
  }

  if (new Date(endDate).getTime() <= new Date(startDate).getTime()) {
    endDate = isAllDay
      ? new Date(
          new Date(startDate).getFullYear(),
          new Date(startDate).getMonth(),
          new Date(startDate).getDate(),
          21,
          0,
          0
        ).toISOString()
      : new Date(new Date(startDate).getTime() + 30 * 60 * 1000).toISOString();
  }

  const descParts: string[] = [];
  if (item.organizer?.displayName || item.organizer?.email) {
    descParts.push(`Organizador: ${item.organizer.displayName || item.organizer.email}`);
  }
  if (item.location) {
    descParts.push(`Ubicación: ${item.location}`);
  }
  if (item.description) {
    descParts.push(String(item.description).trim());
  }

  return {
    source: 'google',
    externalEventId: String(item.id),
    externalCalendarId: 'primary',
    externalCalendarName: 'Google Calendar',
    title: String(item.summary || 'Evento de Google Calendar').trim(),
    description: descParts.join('\n\n'),
    startDate,
    endDate,
    isAllDay,
    timezone,
    meetingUrl: extractGoogleMeetingUrl(item),
    targetBoardId,
  };
}

export async function fetchGoogleCalendarEventsIncremental(
  accessToken: string,
  startIso: string,
  endIso: string,
  targetBoardId: string,
  windowSignature?: string
): Promise<{
  events: ExternalCalendarEvent[];
  cancelledEventIds: string[];
  isIncremental: boolean;
}> {
  const MAX_GOOGLE_PAGES = 12;
  const runRequestLoop = async (activeSyncToken: string | null) => {
    const events: ExternalCalendarEvent[] = [];
    const cancelledEventIds: string[] = [];
    let pageToken = '';
    let nextSyncToken = '';

    for (let page = 0; page < MAX_GOOGLE_PAGES; page++) {
      const params = new URLSearchParams({
        singleEvents: 'true',
        maxResults: '250',
      });
      if (activeSyncToken) {
        params.set('syncToken', activeSyncToken);
        params.set('showDeleted', 'true');
      } else {
        params.set('timeMin', startIso);
        params.set('timeMax', endIso);
        params.set('orderBy', 'startTime');
      }
      if (pageToken) params.set('pageToken', pageToken);

      const res = await fetchWithTimeout(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      if (res.status === 410 && activeSyncToken) {
        return { gone410: true as const, events: [], cancelledEventIds: [], nextSyncToken: '' };
      }

      if (res.status === 401 || res.status === 403) {
        clearGoogleCalendarAccessToken();
        clearGoogleCalendarSyncState();
        const err: Error & { needsAuth?: boolean } = new Error(
          'La autorización de Google Calendar expiró o fue revocada. Vuelve a autorizar en Ajustes.'
        );
        err.needsAuth = true;
        throw err;
      }

      if (!res.ok) {
        throw new Error(`Google Calendar respondió HTTP ${res.status}.`);
      }

      const data = await res.json();
      for (const item of data.items || []) {
        if (item.status === 'cancelled') {
          if (item.id) cancelledEventIds.push(String(item.id));
          continue;
        }
        const parsed = parseGoogleCalendarItem(item, targetBoardId);
        if (parsed) {
          events.push(parsed);
        }
      }

      pageToken = data.nextPageToken || '';
      if (!pageToken) {
        nextSyncToken = typeof data.nextSyncToken === 'string' ? data.nextSyncToken : '';
        break;
      }
    }

    return { gone410: false as const, events, cancelledEventIds, nextSyncToken };
  };

  const storedState = windowSignature ? readGoogleSyncState() : null;
  const usableSyncToken =
    storedState && storedState.windowSignature === windowSignature ? storedState.syncToken : null;

  let isIncremental = Boolean(usableSyncToken);
  let result = await runRequestLoop(usableSyncToken);

  if (result.gone410) {
    clearGoogleCalendarSyncState();
    isIncremental = false;
    result = await runRequestLoop(null);
  }

  if (windowSignature && result.nextSyncToken) {
    writeGoogleSyncState({
      syncToken: result.nextSyncToken,
      windowSignature,
      updatedAt: new Date().toISOString(),
    });
  }

  return {
    events: result.events,
    cancelledEventIds: result.cancelledEventIds,
    isIncremental,
  };
}

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  startIso: string,
  endIso: string,
  targetBoardId: string
): Promise<ExternalCalendarEvent[]> {
  const result = await fetchGoogleCalendarEventsIncremental(accessToken, startIso, endIso, targetBoardId);
  return result.events;
}

export function normalizeIcsUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/^webcals:\/\//i, 'https://')
    .replace(/^webcal:\/\//i, 'https://');
}

async function fetchRawIcsFromUrl(normalizedUrl: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url: normalizedUrl,
      headers: {
        Accept: 'text/calendar, text/plain, */*',
        'Cache-Control': 'no-cache, no-store, max-age=0',
        Pragma: 'no-cache',
      },
      connectTimeout: 15000,
      readTimeout: 15000,
    });
    const text = typeof res.data === 'string' ? res.data : String(res.data || '');
    if (
      res.status < 200 ||
      res.status >= 300 ||
      (!text.includes('BEGIN:VCALENDAR') && !text.includes('BEGIN:VEVENT') && !text.includes('BEGIN:VTODO'))
    ) {
      throw new Error(
        `No se pudo descargar el calendario .ics (HTTP ${res.status || 'error'}). Verifica que el enlace de Outlook sea público.`
      );
    }
    return text;
  }

  // Allow direct fetch for same-origin Taskings live .ics feeds (works on localhost & preview too)
  if (
    typeof window !== 'undefined' &&
    (normalizedUrl.startsWith(window.location.origin) ||
      normalizedUrl.startsWith('/api/calendar/ics/shared/') ||
      normalizedUrl.includes('/api/calendar/ics/shared/'))
  ) {
    try {
      const sameOriginUrl = normalizedUrl.startsWith(window.location.origin) || normalizedUrl.startsWith('/')
        ? normalizedUrl
        : normalizedUrl;
      const directRes = await fetchWithTimeout(sameOriginUrl, {
        headers: {
          Accept: 'text/calendar, text/plain, */*',
          'Cache-Control': 'no-cache, no-store, max-age=0',
          Pragma: 'no-cache',
        },
        cache: 'no-store',
      });
      if (directRes.ok) {
        const text = await directRes.text();
        if (text.includes('BEGIN:VCALENDAR') || text.includes('BEGIN:VEVENT') || text.includes('BEGIN:VTODO')) {
          return text;
        }
      }
    } catch {
      // Fallback to proxy below
    }
  }

  const res = await authenticatedServerFetch('/api/calendar/ics/fetch', {
    method: 'POST',
    body: JSON.stringify({ url: normalizedUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.content) {
    throw new Error(
      data.error ||
        'No se pudo descargar el calendario .ics desde esa URL. Verifica que sea un enlace público o descarga el archivo .ics e impórtalo directamente.'
    );
  }
  return String(data.content);
}

export async function previewRemoteIcsFeed(
  rawUrl: string,
  fallbackName = 'Calendario .ics',
  daysBehind = 1,
  daysAhead = 30
): Promise<{
  normalizedUrl: string;
  detectedCalendarName: string;
  rawContent: string;
  events: ReturnType<typeof parseIcsContent>;
  originBoards: DetectedOriginBoard[];
}> {
  const normalizedUrl = normalizeIcsUrl(rawUrl);
  const rawContent = await fetchRawIcsFromUrl(normalizedUrl);

  const now = Date.now();
  const windowStart = now - daysBehind * 24 * 60 * 60 * 1000;
  const windowEnd = now + daysAhead * 24 * 60 * 60 * 1000;
  const parsed = parseIcsContentDetailed(rawContent, fallbackName, windowStart, windowEnd);
  const detectedCalendarName = parsed.calendarName || parsed.events[0]?.calendarName || fallbackName;

  return {
    normalizedUrl,
    detectedCalendarName,
    rawContent,
    events: parsed.events,
    originBoards: parsed.originBoards,
  };
}

export interface FetchedIcsFeedDetailed {
  events: ExternalCalendarEvent[];
  cancelledEventIds: string[];
  cancelledUidPrefixes: string[];
  originBoards: DetectedOriginBoard[];
}

export async function fetchIcsFeedDetailed(
  feed: IcsFeedSource,
  startIso: string,
  endIso: string,
  alwaysIncludeCoreEventIds?: Set<string>
): Promise<FetchedIcsFeedDetailed> {
  if (!feed.url) {
    return { events: [], cancelledEventIds: [], cancelledUidPrefixes: [], originBoards: [] };
  }
  const normalizedUrl = normalizeIcsUrl(feed.url);
  const rawContent = await fetchRawIcsFromUrl(normalizedUrl);

  const parsed = parseIcsContentDetailed(
    rawContent,
    feed.name || 'Calendario ICS',
    new Date(startIso).getTime(),
    new Date(endIso).getTime(),
    alwaysIncludeCoreEventIds ? { alwaysIncludeEventIds: alwaysIncludeCoreEventIds } : undefined
  );

  return {
    events: parsed.events.map((ev) => ({
      source: 'ics' as const,
      externalEventId: `${feed.id}::${ev.externalEventId}`,
      externalCalendarId: feed.id,
      externalCalendarName: ev.calendarName || feed.name || 'ICS',
      title: ev.title,
      description: ev.description,
      startDate: ev.startDate,
      endDate: ev.endDate,
      isAllDay: ev.isAllDay,
      timezone: ev.timezone,
      meetingUrl: ev.meetingUrl,
      targetBoardId: feed.boardId,
      originBoardId: ev.originBoardId,
      originBoardName: ev.originBoardName,
      priority: ev.priority,
      type: ev.type,
      tags: ev.tags,
      assignee: ev.assignee,
      status: ev.kronoStatus,
      completedAt: ev.completedAt,
      completionOutcome: ev.completionOutcome,
    })),
    cancelledEventIds: parsed.cancelledEventIds.map((id) => `${feed.id}::${id}`),
    cancelledUidPrefixes: parsed.cancelledUidPrefixes.map((p) => `${feed.id}::${p}`),
    originBoards: parsed.originBoards,
  };
}

export async function fetchIcsFeedEvents(
  feed: IcsFeedSource,
  startIso: string,
  endIso: string
): Promise<ExternalCalendarEvent[]> {
  const detailed = await fetchIcsFeedDetailed(feed, startIso, endIso);
  return detailed.events;
}

export function parseLocalIcsFileToEvents(
  icsContent: string,
  calendarName: string,
  feedId: string,
  targetBoardId: string,
  daysBehind = 1,
  daysAhead = 30,
  alwaysIncludeCoreEventIds?: Set<string>
): ExternalCalendarEvent[] {
  const now = Date.now();
  const windowStart = now - daysBehind * 24 * 60 * 60 * 1000;
  const windowEnd = now + daysAhead * 24 * 60 * 60 * 1000;

  const mapped = parseIcsContentDetailed(
    icsContent,
    calendarName,
    windowStart,
    windowEnd,
    alwaysIncludeCoreEventIds ? { alwaysIncludeEventIds: alwaysIncludeCoreEventIds } : undefined
  ).events.map((ev) => ({
    source: 'ics' as const,
    externalEventId: `${feedId}::${ev.externalEventId}`,
    externalCalendarId: feedId,
    externalCalendarName: ev.calendarName || calendarName,
    title: ev.title,
    description: ev.description,
    startDate: ev.startDate,
    endDate: ev.endDate,
    isAllDay: ev.isAllDay,
    timezone: ev.timezone,
    meetingUrl: ev.meetingUrl,
    targetBoardId,
    originBoardId: ev.originBoardId,
    originBoardName: ev.originBoardName,
    priority: ev.priority,
    type: ev.type,
    tags: ev.tags,
    assignee: ev.assignee,
    status: ev.kronoStatus,
    completedAt: ev.completedAt,
    completionOutcome: ev.completionOutcome,
  }));

  return deduplicateExternalEvents(mapped);
}

export function buildDismissedEventSet(dismissedEventIds?: string[]): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(dismissedEventIds)) return set;
  for (const rawId of dismissedEventIds) {
    const clean = String(rawId || '').trim();
    if (!clean) continue;
    set.add(clean);
    const core = getCoreExternalEventId(clean);
    if (core) set.add(core);
  }
  return set;
}

export function isExternalEventDismissed(
  externalEventId: string | undefined,
  dismissedSet: Set<string>
): boolean {
  if (!externalEventId || dismissedSet.size === 0) return false;
  const clean = externalEventId.trim();
  if (dismissedSet.has(clean)) return true;
  const core = getCoreExternalEventId(clean);
  return Boolean(core && dismissedSet.has(core));
}

export function applyCalendarImportWithMode(params: {
  existingTasks: TaskItem[];
  incomingEvents: ExternalCalendarEvent[];
  targetBoardId: string;
  mode: IcsImportMode;
  scopeCalendarId?: string;
  dismissedEventIds?: string[];
  autoPeriodicFollowUp?: boolean;
}): {
  nextTasks: TaskItem[];
  createdCount: number;
  updatedCount: number;
  removedCount: number;
  unchangedCount: number;
  changedTasks: TaskItem[];
  removedTaskIds: string[];
} {
  const {
    existingTasks,
    incomingEvents,
    targetBoardId,
    mode,
    scopeCalendarId,
    dismissedEventIds,
    autoPeriodicFollowUp,
  } = params;

  const removedTaskIds: string[] = [];
  let filteredBaseTasks = existingTasks;

  if (mode === 'overwrite_board') {
    filteredBaseTasks = existingTasks.filter((t) => {
      if (t.boardId === targetBoardId) {
        removedTaskIds.push(t.id);
        return false;
      }
      return true;
    });
  } else if (mode === 'overwrite_synced') {
    filteredBaseTasks = existingTasks.filter((t) => {
      const sameBoard = t.boardId === targetBoardId;
      const isSynced = Boolean(t.externalSource);
      const matchesScope = scopeCalendarId ? t.externalCalendarId === scopeCalendarId : isSynced;
      if (sameBoard && isSynced && matchesScope) {
        removedTaskIds.push(t.id);
        return false;
      }
      return true;
    });
  }

  const normalizedIncoming = incomingEvents.map((ev) => ({
    ...ev,
    targetBoardId,
  }));

  const autoFeedIds = autoPeriodicFollowUp
    ? new Set(
        normalizedIncoming
          .map((ev) => ev.externalCalendarId)
          .filter((id): id is string => Boolean(id))
      )
    : undefined;

  const upsert = upsertCalendarEventsIntoTasks(
    filteredBaseTasks,
    normalizedIncoming,
    targetBoardId,
    dismissedEventIds,
    autoFeedIds ? { autoPeriodicFollowUpFeedIds: autoFeedIds } : undefined
  );
  const allRemovedIds = Array.from(new Set([...removedTaskIds, ...(upsert.removedTaskIds || [])]));

  return {
    nextTasks: upsert.nextTasks,
    createdCount: upsert.createdCount,
    updatedCount: upsert.updatedCount,
    removedCount: allRemovedIds.length,
    unchangedCount: upsert.unchangedCount,
    changedTasks: upsert.changedTasks,
    removedTaskIds: allRemovedIds,
  };
}

export function upsertCalendarEventsIntoTasks(
  existingTasks: TaskItem[],
  incomingEvents: ExternalCalendarEvent[],
  fallbackBoardId: string,
  dismissedEventIds?: string[],
  options?: { autoPeriodicFollowUpFeedIds?: Set<string> }
): {
  nextTasks: TaskItem[];
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  changedTasks: TaskItem[];
  removedTaskIds: string[];
} {
  const nowIso = new Date().toISOString();
  void dismissedEventIds;
  // Clean pre-existing duplicate tasks first
  const { cleanTasks: baseTasks, removedTaskIds: baseRemovedIds } = deduplicateTaskList(existingTasks);
  const nextTasks = [...baseTasks];

  const buildIndexes = () => {
    const exact = new Map<string, number>();
    const core = new Map<string, number>();
    const semantic = new Map<string, number>();

    nextTasks.forEach((task, idx) => {
      if (task.externalSource && task.externalEventId) {
        exact.set(`${task.externalSource}::${task.externalEventId}`, idx);
        const coreId = getCoreExternalEventId(task.externalEventId);
        if (coreId) {
          core.set(`${task.externalSource}::${coreId}`, idx);
        }
      }
      semantic.set(getSemanticTaskFingerprint(task), idx);
    });

    return { exact, core, semantic };
  };

  let { exact: indexByExact, core: indexByCore, semantic: indexBySemantic } = buildIndexes();

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  const changedTasks: TaskItem[] = [];
  const extraRemovedIds: string[] = [];

  const uniqueIncoming = deduplicateExternalEvents(incomingEvents);

  // Pre-compute Tier 1-3 matches so Tier 4 (1-to-1 same-calendar title reschedule) only pairs truly unmatched entries
  const preMatchedTaskIndices = new Set<number>();
  const unmatchedIncomingCountByFeedTitle = new Map<string, number>();

  for (const ev of uniqueIncoming) {
    const exactKey = `${ev.source}::${ev.externalEventId}`;
    const coreKey = `${ev.source}::${getCoreExternalEventId(ev.externalEventId)}`;
    const syntheticTask: TaskItem = {
      id: '',
      boardId: ev.targetBoardId || fallbackBoardId,
      title: ev.title,
      description: ev.description,
      status: 'todo',
      startDate: ev.startDate,
      endDate: ev.endDate,
      priority: 'media',
      type: 'evento',
      tags: [],
      attachments: [],
      comments: [],
      reminders: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const semanticKey = getSemanticTaskFingerprint(syntheticTask);
    let mIdx = indexByExact.get(exactKey);
    if (mIdx === undefined && getCoreExternalEventId(ev.externalEventId)) {
      mIdx = indexByCore.get(coreKey);
    }
    if (mIdx === undefined) {
      mIdx = indexBySemantic.get(semanticKey);
    }
    if (mIdx !== undefined) {
      preMatchedTaskIndices.add(mIdx);
    } else if (ev.source === 'ics' && ev.externalCalendarId) {
      const normTitle = normalizeCalendarMatchTitle(ev.title);
      if (normTitle) {
        const feedTitleKey = `${ev.externalCalendarId}::${normTitle}`;
        unmatchedIncomingCountByFeedTitle.set(
          feedTitleKey,
          (unmatchedIncomingCountByFeedTitle.get(feedTitleKey) || 0) + 1
        );
      }
    }
  }

  const unmatchedTaskIndicesByFeedTitle = new Map<string, number[]>();
  nextTasks.forEach((task, idx) => {
    if (
      preMatchedTaskIndices.has(idx) ||
      task.externalSource !== 'ics' ||
      !task.externalCalendarId ||
      task.status === 'done' ||
      task.sharedLocalCompleted
    ) {
      return;
    }
    const normTitle = normalizeCalendarMatchTitle(task.title);
    if (!normTitle) return;
    const feedTitleKey = `${task.externalCalendarId}::${normTitle}`;
    const list = unmatchedTaskIndicesByFeedTitle.get(feedTitleKey) || [];
    list.push(idx);
    unmatchedTaskIndicesByFeedTitle.set(feedTitleKey, list);
  });

  for (const ev of uniqueIncoming) {
    const exactKey = `${ev.source}::${ev.externalEventId}`;
    const coreKey = `${ev.source}::${getCoreExternalEventId(ev.externalEventId)}`;
    const syntheticTask: TaskItem = {
      id: '',
      boardId: ev.targetBoardId || fallbackBoardId,
      title: ev.title,
      description: ev.description,
      status: 'todo',
      startDate: ev.startDate,
      endDate: ev.endDate,
      priority: 'media',
      type: 'evento',
      tags: [],
      attachments: [],
      comments: [],
      reminders: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const semanticKey = getSemanticTaskFingerprint(syntheticTask);

    // Multi-tier lookup: Exact ID -> Core UID -> Semantic (board + title + start/end) -> 1-to-1 same-calendar title reschedule
    let existingIdx = indexByExact.get(exactKey);
    if (existingIdx === undefined && getCoreExternalEventId(ev.externalEventId)) {
      existingIdx = indexByCore.get(coreKey);
    }
    if (existingIdx === undefined) {
      existingIdx = indexBySemantic.get(semanticKey);
    }
    if (existingIdx === undefined && ev.source === 'ics' && ev.externalCalendarId) {
      const normTitle = normalizeCalendarMatchTitle(ev.title);
      if (normTitle) {
        const feedTitleKey = `${ev.externalCalendarId}::${normTitle}`;
        const candidateList = unmatchedTaskIndicesByFeedTitle.get(feedTitleKey);
        const unmatchedInc = unmatchedIncomingCountByFeedTitle.get(feedTitleKey) || 0;
        if (candidateList && candidateList.length === 1 && unmatchedInc === 1) {
          existingIdx = candidateList[0];
          unmatchedTaskIndicesByFeedTitle.delete(feedTitleKey);
        }
      }
    }

    if (existingIdx !== undefined) {
      const current = nextTasks[existingIdx];
      const nextBoardId = current.boardId || ev.targetBoardId || fallbackBoardId;
      const titlePrefix = detectTitleStatusPrefix(ev.title);
      const externalStatus = ev.status || titlePrefix?.status;
      const externalSaysDone = externalStatus === 'done';
      const externalSaysFollowUp = titlePrefix?.kind === 'followup';
      const isLocallyCompleted =
        current.status === 'done' || Boolean(current.sharedLocalCompleted);
      const remoteReopened =
        externalStatus === 'todo' &&
        current.status === 'done' &&
        !current.sharedLocalCompleted &&
        detectTitleStatusPrefix(current.title)?.kind === 'completed';

      const nextStatus: TaskStatus = externalSaysDone
        ? 'done'
        : remoteReopened
        ? 'todo'
        : isLocallyCompleted
        ? 'done'
        : current.status;

      const nextCompletedAt =
        nextStatus === 'done'
          ? current.completedAt || ev.completedAt || nowIso
          : null;
      const nextCompletionOutcome =
        nextStatus === 'done'
          ? current.completionOutcome || ev.completionOutcome || 'completed'
          : null;

      const existingTags = Array.isArray(current.tags) ? current.tags : [];
      let nextTags = existingTags;
      const shouldHaveFollowUpTag =
        externalSaysFollowUp ||
        Boolean(ev.tags?.some((tag) => tag.toLowerCase() === 'seguimiento'));
      if (
        nextStatus !== 'done' &&
        shouldHaveFollowUpTag &&
        !existingTags.some((tag) => tag.toLowerCase() === 'seguimiento')
      ) {
        nextTags = [...existingTags, 'Seguimiento'];
      } else if (
        externalSaysDone &&
        existingTags.some((tag) => tag.toLowerCase() === 'seguimiento')
      ) {
        nextTags = existingTags.filter((tag) => tag.toLowerCase() !== 'seguimiento');
      }

      const isPeriodicFollowUpAnchor =
        Boolean(current.recurrence?.enabled || current.recurrenceSeriesId) &&
        shouldHaveFollowUpTag;
      const incomingStartMs = new Date(ev.startDate).getTime();
      const rawEffectiveEndDate =
        isPeriodicFollowUpAnchor && !isNaN(incomingStartMs)
          ? new Date(incomingStartMs + 2 * 60 * 60 * 1000).toISOString()
          : ev.endDate;
      const holidaysCfg = getActiveHolidaysConfig();
      const holidayShift =
        ev.source === 'ics' && nextStatus !== 'done' && holidaysCfg.enabled && holidaysCfg.autoShiftEnabled
          ? shiftTaskDatesOutOfHoliday(ev.startDate, rawEffectiveEndDate, holidaysCfg, {
              isAllDay: ev.isAllDay,
              timezone: ev.timezone ?? current.timezone,
              respectToggle: true,
            })
          : null;
      const effectiveStartDate = holidayShift?.shifted ? holidayShift.startDate : ev.startDate;
      const effectiveEndDate = holidayShift?.shifted ? holidayShift.endDate : rawEffectiveEndDate;

      const statusChanged = current.status !== nextStatus;
      const tagsChanged =
        nextTags.length !== existingTags.length ||
        nextTags.some((tag, i) => tag !== existingTags[i]);
      const nextAssignee =
        ev.assignee !== undefined && ev.assignee.trim()
          ? ev.assignee.trim()
          : current.assignee;
      const assigneeChanged = (current.assignee || '') !== (nextAssignee || '');

      const hasChanges =
        current.title !== ev.title ||
        current.description !== ev.description ||
        current.startDate !== effectiveStartDate ||
        current.endDate !== effectiveEndDate ||
        Boolean(current.isAllDay) !== Boolean(ev.isAllDay) ||
        (current.timezone || '') !== (ev.timezone || '') ||
        (current.meetingUrl || '') !== (ev.meetingUrl || '') ||
        (current.externalCalendarName || '') !== ev.externalCalendarName ||
        current.externalEventId !== ev.externalEventId ||
        statusChanged ||
        tagsChanged ||
        assigneeChanged;

      if (hasChanges) {
        const datesChanged = current.startDate !== effectiveStartDate || current.endDate !== effectiveEndDate;
        const transitionedToDone = current.status !== 'done' && nextStatus === 'done';
        const updatedTask: TaskItem = {
          ...current,
          boardId: nextBoardId,
          title: ev.title,
          description: ev.description,
          status: nextStatus,
          completedAt: nextCompletedAt,
          completionOutcome: nextCompletionOutcome,
          tags: nextTags,
          assignee: nextAssignee,
          startDate: effectiveStartDate,
          endDate: effectiveEndDate,
          isAllDay: ev.isAllDay,
          timezone: ev.timezone ?? current.timezone,
          meetingUrl: ev.meetingUrl || current.meetingUrl,
          externalSource: ev.source,
          externalEventId: ev.externalEventId,
          externalCalendarId: ev.externalCalendarId || current.externalCalendarId,
          externalCalendarName: ev.externalCalendarName || current.externalCalendarName,
          sharedLocalCompleted:
            nextStatus === 'done'
              ? transitionedToDone && externalSaysDone
                ? false
                : current.sharedLocalCompleted
              : false,
          lastSyncedAt: nowIso,
          updatedAt:
            nextStatus === 'done' && current.status === 'done' && !statusChanged
              ? current.updatedAt
              : nowIso,
        };
        if (datesChanged && isPeriodicFollowUpAnchor && nextStatus !== 'done' && current.recurrenceSeriesId) {
          const replanSource: TaskItem = {
            ...updatedTask,
            recurrence: updatedTask.recurrence?.enabled
              ? updatedTask.recurrence
              : createFollowUpPeriodicRule(),
          };
          const {
            detachedCompletedTasks,
            regeneratedTasks,
            removedTaskIds: replanRemovedIds,
          } = replanSeriesFromTask(nextTasks, replanSource, current);

          const replanRemoveSet = new Set(replanRemovedIds);
          const oldSeriesId = current.recurrenceSeriesId;
          for (let i = nextTasks.length - 1; i >= 0; i--) {
            if (replanRemoveSet.has(nextTasks[i].id) || nextTasks[i].recurrenceSeriesId === oldSeriesId) {
              nextTasks.splice(i, 1);
            }
          }
          for (let i = detachedCompletedTasks.length - 1; i >= 0; i--) {
            nextTasks.unshift(detachedCompletedTasks[i]);
          }
          for (let i = regeneratedTasks.length - 1; i >= 0; i--) {
            nextTasks.unshift(regeneratedTasks[i]);
          }
          extraRemovedIds.push(...replanRemovedIds);
          replanRemovedIds.forEach((id) => clearTaskNotificationCache(id));
          [...detachedCompletedTasks, ...regeneratedTasks].forEach((rt) => {
            clearTaskNotificationCache(rt.id);
            const prevIdx = changedTasks.findIndex((c) => c.id === rt.id);
            if (prevIdx >= 0) changedTasks[prevIdx] = rt;
            else changedTasks.push(rt);
          });
          const reindexed = buildIndexes();
          indexByExact = reindexed.exact;
          indexByCore = reindexed.core;
          indexBySemantic = reindexed.semantic;
          updatedCount++;
        } else {
          nextTasks[existingIdx] = updatedTask;
          if ((datesChanged && nextStatus !== 'done') || transitionedToDone) {
            clearTaskNotificationCache(updatedTask.id);
          }
          changedTasks.push(updatedTask);
          updatedCount++;

          if (datesChanged && isPeriodicFollowUpAnchor && nextStatus === 'done' && current.recurrenceSeriesId) {
            const rule = updatedTask.recurrence?.enabled
              ? updatedTask.recurrence
              : createFollowUpPeriodicRule();
            const pendingSiblings = nextTasks
              .map((t, idx) => ({ t, idx }))
              .filter(
                ({ t, idx }) =>
                  idx !== existingIdx &&
                  t.recurrenceSeriesId === current.recurrenceSeriesId &&
                  t.status !== 'done'
              )
              .sort((a, b) => (a.t.recurrenceIndex || 0) - (b.t.recurrenceIndex || 0));

            if (pendingSiblings.length > 0) {
              const occs = calculateAllOccurrences(
                ev.startDate,
                effectiveEndDate,
                { ...rule, endCondition: 'count', repeatCount: Math.max(6, pendingSiblings.length + 1) }
              );
              pendingSiblings.forEach(({ t, idx }, pos) => {
                const occ = occs[pos + 1] || occs[pos];
                if (!occ) return;
                clearTaskNotificationCache(t.id);
                const shifted: TaskItem = {
                  ...t,
                  title: ev.title,
                  description: ev.description,
                  assignee: nextAssignee,
                  startDate: occ.startDate,
                  endDate: occ.endDate,
                  updatedAt: nowIso,
                };
                nextTasks[idx] = shifted;
                changedTasks.push(shifted);
              });
            }
          }

          if (assigneeChanged && current.recurrenceSeriesId) {
            nextTasks.forEach((sib, sibIdx) => {
              if (
                sibIdx !== existingIdx &&
                sib.recurrenceSeriesId === current.recurrenceSeriesId &&
                sib.status !== 'done' &&
                (sib.assignee || '') !== (nextAssignee || '')
              ) {
                const updatedSib: TaskItem = {
                  ...sib,
                  assignee: nextAssignee,
                  updatedAt: nowIso,
                };
                nextTasks[sibIdx] = updatedSib;
                changedTasks.push(updatedSib);
              }
            });
          }
        }
      } else {
        unchangedCount++;
      }

      const activeTaskAfterUpdate =
        nextTasks.find((t) => t.externalSource === ev.source && t.externalEventId === ev.externalEventId) ||
        nextTasks[existingIdx];
      const isActiveFollowUpInFeed =
        ev.source === 'ics' &&
        !externalSaysDone &&
        Boolean(ev.externalCalendarId && options?.autoPeriodicFollowUpFeedIds?.has(ev.externalCalendarId)) &&
        (externalSaysFollowUp || shouldHaveFollowUpTag);

      if (isActiveFollowUpInFeed && activeTaskAfterUpdate) {
        const seriesId = activeTaskAfterUpdate.recurrenceSeriesId;
        const hasPendingInSeries = seriesId
          ? nextTasks.some((t) => t.recurrenceSeriesId === seriesId && t.status !== 'done')
          : activeTaskAfterUpdate.status !== 'done';

        if (!seriesId && !activeTaskAfterUpdate.recurrence?.enabled && activeTaskAfterUpdate.status !== 'done') {
          const expandedSeries = expandTaskToFollowUpPeriodicSeries(activeTaskAfterUpdate);
          if (expandedSeries.length > 0) {
            nextTasks[existingIdx] = expandedSeries[0];
            const prevIdx = changedTasks.findIndex((c) => c.id === expandedSeries[0].id);
            if (prevIdx >= 0) changedTasks[prevIdx] = expandedSeries[0];
            else changedTasks.push(expandedSeries[0]);
            for (let i = expandedSeries.length - 1; i >= 1; i--) {
              nextTasks.unshift(expandedSeries[i]);
              changedTasks.push(expandedSeries[i]);
            }
            createdCount += expandedSeries.length - 1;
            const reindexed = buildIndexes();
            indexByExact = reindexed.exact;
            indexByCore = reindexed.core;
            indexBySemantic = reindexed.semantic;
          }
        } else if (!hasPendingInSeries) {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          const seriesTasks = seriesId
            ? nextTasks.filter((t) => t.recurrenceSeriesId === seriesId)
            : [activeTaskAfterUpdate];
          const sortedSeries = [...seriesTasks].sort((a, b) => {
            const idxDiff = (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
            if (idxDiff !== 0) return idxDiff;
            return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
          });
          const lastInSeries = sortedSeries[sortedSeries.length - 1] || activeTaskAfterUpdate;
          const baseRef: TaskItem = {
            ...lastInSeries,
            title: ev.title,
            description: ev.description,
            tags: shouldHaveFollowUpTag
              ? Array.from(new Set([...(lastInSeries.tags || []), 'Seguimiento']))
              : lastInSeries.tags,
            assignee: nextAssignee,
            meetingUrl: ev.meetingUrl || lastInSeries.meetingUrl,
            recurrence: createFollowUpPeriodicRule(),
          };
          const { updatedExistingTasks, newlyCreatedTasks } = extendRecurringSeries(
            nextTasks,
            baseRef,
            6,
            { skipPastBeforeMs: todayStart.getTime(), durationHours: 2 }
          );
          const updatedMap = new Map(updatedExistingTasks.map((t) => [t.id, t]));
          for (let idx = 0; idx < nextTasks.length; idx++) {
            const replacement = updatedMap.get(nextTasks[idx].id);
            if (replacement) nextTasks[idx] = replacement;
          }
          for (let i = newlyCreatedTasks.length - 1; i >= 0; i--) {
            nextTasks.unshift(newlyCreatedTasks[i]);
          }
          updatedExistingTasks.forEach((ut) => {
            const prevIdx = changedTasks.findIndex((c) => c.id === ut.id);
            if (prevIdx >= 0) changedTasks[prevIdx] = ut;
            else changedTasks.push(ut);
          });
          newlyCreatedTasks.forEach((nt) => changedTasks.push(nt));
          createdCount += newlyCreatedTasks.length;
          const reindexed = buildIndexes();
          indexByExact = reindexed.exact;
          indexByCore = reindexed.core;
          indexBySemantic = reindexed.semantic;
        }
      }
    } else {
      const safeSlug = getCoreExternalEventId(ev.externalEventId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'evt';
      const titlePrefix = detectTitleStatusPrefix(ev.title);
      const initialStatus: TaskStatus = ev.status || titlePrefix?.status || 'todo';
      const initialTags = Array.isArray(ev.tags) ? [...ev.tags] : [];
      if (
        initialStatus !== 'done' &&
        titlePrefix?.kind === 'followup' &&
        !initialTags.some((tag) => tag.toLowerCase() === 'seguimiento')
      ) {
        initialTags.push('Seguimiento');
      }
      const holidaysCfg = getActiveHolidaysConfig();
      const newHolidayShift =
        ev.source === 'ics' && initialStatus !== 'done' && holidaysCfg.enabled && holidaysCfg.autoShiftEnabled
          ? shiftTaskDatesOutOfHoliday(ev.startDate, ev.endDate, holidaysCfg, {
              isAllDay: ev.isAllDay,
              timezone: ev.timezone,
              respectToggle: true,
            })
          : null;
      const newTask: TaskItem = {
        id: `task-cal-${ev.source}-${Date.now()}-${createdCount}-${safeSlug}`,
        boardId: ev.targetBoardId || fallbackBoardId,
        title: ev.title,
        description: ev.description,
        status: initialStatus,
        startDate: newHolidayShift?.shifted ? newHolidayShift.startDate : ev.startDate,
        endDate: newHolidayShift?.shifted ? newHolidayShift.endDate : ev.endDate,
        isAllDay: ev.isAllDay,
        timezone: ev.timezone,
        completedAt:
          initialStatus === 'done' ? ev.completedAt || ev.endDate || nowIso : null,
        completionOutcome:
          initialStatus === 'done' ? ev.completionOutcome || 'completed' : null,
        priority: ev.priority || 'media',
        type: ev.type || 'evento',
        tags: initialTags,
        assignee: ev.assignee?.trim() || undefined,
        attachments: [],
        comments: [],
        reminders:
          initialStatus === 'done'
            ? []
            : [
                {
                  id: `rem-15-${Date.now()}-${createdCount}`,
                  offsetMinutes: 15,
                  label: '15 min antes',
                },
              ],
        externalSource: ev.source,
        externalEventId: ev.externalEventId,
        externalCalendarId: ev.externalCalendarId,
        externalCalendarName: ev.externalCalendarName,
        meetingUrl: ev.meetingUrl,
        lastSyncedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const shouldExpandFollowUpPeriodic =
        initialStatus !== 'done' &&
        ev.source === 'ics' &&
        Boolean(ev.externalCalendarId && options?.autoPeriodicFollowUpFeedIds?.has(ev.externalCalendarId)) &&
        (titlePrefix?.kind === 'followup' ||
          initialTags.some((tag) => tag.toLowerCase() === 'seguimiento'));

      if (shouldExpandFollowUpPeriodic) {
        const seriesTasks = expandTaskToFollowUpPeriodicSeries(newTask);
        for (let i = seriesTasks.length - 1; i >= 0; i--) {
          nextTasks.unshift(seriesTasks[i]);
          changedTasks.push(seriesTasks[i]);
        }
        const reindexed = buildIndexes();
        indexByExact = reindexed.exact;
        indexByCore = reindexed.core;
        indexBySemantic = reindexed.semantic;
        createdCount += seriesTasks.length;
      } else {
        nextTasks.unshift(newTask);
        const reindexed = buildIndexes();
        indexByExact = reindexed.exact;
        indexByCore = reindexed.core;
        indexBySemantic = reindexed.semantic;
        changedTasks.push(newTask);
        createdCount++;
      }
    }
  }

  // Final deduplication pass to ensure absolute uniqueness
  const { cleanTasks: finalTasks, removedTaskIds: finalRemovedIds } = deduplicateTaskList(nextTasks);
  const finalIdSet = new Set(finalTasks.map((t) => t.id));
  const removedTaskIds = Array.from(
    new Set([...baseRemovedIds, ...extraRemovedIds, ...finalRemovedIds])
  ).filter((id) => Boolean(id) && !finalIdSet.has(id));

  return {
    nextTasks: finalTasks,
    createdCount,
    updatedCount,
    unchangedCount,
    changedTasks,
    removedTaskIds,
  };
}

export function resolveTeamsBoardId(boards: Board[]): string {
  const found = boards.find(
    (b) => b.id === 'board-teams' || b.name.trim().toLowerCase() === 'teams'
  );
  return found?.id || boards[0]?.id || 'board-work';
}

export async function runCalendarSyncAllEnabled(params: {
  tasks: TaskItem[];
  settings: CalendarSyncSettings;
  boards: Board[];
}): Promise<CalendarSyncRunResult> {
  const { tasks, settings, boards } = params;

  // Strict opt-in gate: never run unless master switch is enabled
  if (!settings.masterEnabled) {
    return {
      skipped: true,
      reason: 'Sincronización con otras cuentas desactivada en Ajustes.',
      createdCount: 0,
      updatedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
      nextTasks: tasks,
      changedTasks: [],
      removedTaskIds: [],
      providerMessages: [],
      errors: [],
      syncedIcsFeedIds: [],
    };
  }

  const anyEnabled = settings.google.enabled || settings.ics.enabled;
  if (!anyEnabled) {
    return {
      skipped: true,
      reason: 'Activa Google Calendar o un calendario .ics en Ajustes.',
      createdCount: 0,
      updatedCount: 0,
      removedCount: 0,
      unchangedCount: 0,
      nextTasks: tasks,
      changedTasks: [],
      removedTaskIds: [],
      providerMessages: [],
      errors: [],
      syncedIcsFeedIds: [],
    };
  }

  const now = Date.now();
  const windowStartMs = now - (settings.syncDaysBehind || 1) * 24 * 60 * 60 * 1000;
  const windowEndMs = now + (settings.syncDaysAhead || 30) * 24 * 60 * 60 * 1000;
  const startIso = new Date(windowStartMs).toISOString();
  const endIso = new Date(windowEndMs).toISOString();
  const fallbackBoardId = resolveTeamsBoardId(boards);

  const collectedEvents: ExternalCalendarEvent[] = [];
  const providerMessages: string[] = [];
  const errors: string[] = [];
  let googleNeedsAuth = false;
  let googleSyncedAt: string | undefined;
  let googleSucceeded = false;
  let googleIsIncremental = false;
  const activeGoogleEventIds = new Set<string>();
  const cancelledGoogleEventIds = new Set<string>();
  const syncedIcsFeedIds: string[] = [];

  interface SucceededIcsFeedInfo {
    feedName: string;
    activeEventIds: Set<string>;
    completedEventMap: Map<string, ExternalCalendarEvent>;
    cancelledEventIds: Set<string>;
    cancelledUidPrefixes: string[];
    importMode: IcsImportMode;
    boardId: string;
  }
  const succeededIcsFeeds = new Map<string, SucceededIcsFeedInfo>();
  const overwriteBoardIds = new Set<string>();
  const autoPeriodicFollowUpFeedIds = new Set<string>();

  // 1. Google Calendar (only if explicitly enabled)
  if (settings.google.enabled) {
    const token = getGoogleCalendarAccessToken();
    if (!token) {
      googleNeedsAuth = true;
      errors.push('Google Calendar requiere autorización en Ajustes.');
    } else {
      try {
        const googleTargetBoardId = settings.google.boardId || fallbackBoardId;
        const googleAccountEmail = getGoogleCalendarConnectedEmail() || '';
        const googleWindowSig = `${googleAccountEmail}|${googleTargetBoardId}|${settings.syncDaysBehind || 1}|${settings.syncDaysAhead || 30}`;
        const gResult = await fetchGoogleCalendarEventsIncremental(
          token,
          startIso,
          endIso,
          googleTargetBoardId,
          googleWindowSig
        );
        collectedEvents.push(...gResult.events);
        gResult.events.forEach((ev) => activeGoogleEventIds.add(ev.externalEventId));
        gResult.cancelledEventIds.forEach((id) => cancelledGoogleEventIds.add(id));
        googleIsIncremental = gResult.isIncremental;
        googleSucceeded = true;
        googleSyncedAt = new Date().toISOString();
        providerMessages.push(`Google: ${gResult.events.length}`);
      } catch (err: any) {
        if (err?.needsAuth) googleNeedsAuth = true;
        errors.push(err?.message || 'Error sincronizando Google Calendar.');
      }
    }
  }

  // 2. ICS Feeds (only if explicitly enabled)
  if (settings.ics.enabled && settings.ics.feeds.length > 0) {
    for (const feed of settings.ics.feeds) {
      if (!feed.enabled || !feed.url) continue;
      try {
        const knownIdsForFeed = new Set<string>();
        for (const t of tasks) {
          if (t.externalSource === 'ics' && t.externalCalendarId === feed.id && t.externalEventId) {
            const coreId = getCoreExternalEventId(t.externalEventId);
            if (coreId) knownIdsForFeed.add(coreId);
          }
        }
        const detailed = await fetchIcsFeedDetailed(feed, startIso, endIso, knownIdsForFeed);
        const hasPrefixMarkers = detailed.events.some(
          (ev) => detectTitleStatusPrefix(ev.title) !== null
        );
        const allHavePrefixMarkers =
          detailed.events.length > 0 &&
          detailed.events.every((ev) => detectTitleStatusPrefix(ev.title) !== null);
        const isFlaggedOnlyFeed =
          feed.onlyFlaggedFollowUps === true ||
          (feed.onlyFlaggedFollowUps === undefined && hasPrefixMarkers && allHavePrefixMarkers);

        const activeFeedEvents = isFlaggedOnlyFeed
          ? detailed.events.filter((ev) => detectTitleStatusPrefix(ev.title)?.kind === 'followup')
          : detailed.events;
        const completedEventMap = new Map<string, ExternalCalendarEvent>();
        if (isFlaggedOnlyFeed) {
          for (const ev of detailed.events) {
            const prefix = detectTitleStatusPrefix(ev.title);
            if (prefix?.kind === 'completed' || ev.status === 'done') {
              completedEventMap.set(ev.externalEventId, ev);
            }
          }
        }

        collectedEvents.push(...activeFeedEvents);
        const isAutoPeriodicFollowUp =
          feed.autoPeriodicFollowUp === true ||
          (feed.autoPeriodicFollowUp === undefined && isFlaggedOnlyFeed);
        if (isAutoPeriodicFollowUp) {
          autoPeriodicFollowUpFeedIds.add(feed.id);
        }
        succeededIcsFeeds.set(feed.id, {
          feedName: feed.name || 'Calendario ICS',
          activeEventIds: new Set(activeFeedEvents.map((ev) => ev.externalEventId)),
          completedEventMap,
          cancelledEventIds: new Set(detailed.cancelledEventIds),
          cancelledUidPrefixes: detailed.cancelledUidPrefixes,
          importMode: feed.importMode || 'merge',
          boardId: feed.boardId,
        });
        if (feed.importMode === 'overwrite_board') {
          overwriteBoardIds.add(feed.boardId);
        }
        syncedIcsFeedIds.push(feed.id);
        providerMessages.push(`${feed.name}: ${activeFeedEvents.length}`);
      } catch (err: any) {
        errors.push(err?.message || `Error en feed .ics "${feed.name}".`);
      }
    }
  }

  const overlapsSyncWindow = (task: TaskItem): boolean => {
    const s = new Date(task.startDate).getTime();
    const e = new Date(task.endDate).getTime();
    if (isNaN(s) && isNaN(e)) return true;
    const effStart = isNaN(s) ? e : s;
    const effEnd = isNaN(e) ? s : e;
    return effEnd >= windowStartMs && effStart <= windowEndMs;
  };

  // Track 1-to-1 same-calendar reschedules whose UID or occurrence date tag changed so we update in-place instead of deleting & recreating
  const incomingIdsByFeed = new Set<string>();
  const incomingCoreIdsByFeed = new Set<string>();
  for (const ev of collectedEvents) {
    if (ev.source === 'ics' && ev.externalCalendarId) {
      incomingIdsByFeed.add(`${ev.externalCalendarId}::${ev.externalEventId}`);
      const cId = getCoreExternalEventId(ev.externalEventId);
      if (cId) incomingCoreIdsByFeed.add(`${ev.externalCalendarId}::${cId}`);
    }
  }

  const existingIdsByFeed = new Set<string>();
  const existingCoreIdsByFeed = new Set<string>();
  for (const t of tasks) {
    if (t.externalSource === 'ics' && t.externalCalendarId && t.externalEventId) {
      existingIdsByFeed.add(`${t.externalCalendarId}::${t.externalEventId}`);
      const cId = getCoreExternalEventId(t.externalEventId);
      if (cId) existingCoreIdsByFeed.add(`${t.externalCalendarId}::${cId}`);
    }
  }

  const unmatchedIncomingCounts = new Map<string, number>();
  for (const ev of collectedEvents) {
    if (ev.source !== 'ics' || !ev.externalCalendarId) continue;
    const hasExact = existingIdsByFeed.has(`${ev.externalCalendarId}::${ev.externalEventId}`);
    const cId = getCoreExternalEventId(ev.externalEventId);
    const hasCore = Boolean(cId && existingCoreIdsByFeed.has(`${ev.externalCalendarId}::${cId}`));
    if (!hasExact && !hasCore) {
      const normTitle = normalizeCalendarMatchTitle(ev.title);
      if (normTitle) {
        const key = `${ev.externalCalendarId}::${normTitle}`;
        unmatchedIncomingCounts.set(key, (unmatchedIncomingCounts.get(key) || 0) + 1);
      }
    }
  }

  const missingFromFeedCounts = new Map<string, number>();
  for (const t of tasks) {
    if (t.externalSource !== 'ics' || !t.externalCalendarId) continue;
    const feedInfo = succeededIcsFeeds.get(t.externalCalendarId);
    if (!feedInfo) continue;
    const extId = t.externalEventId || '';
    const isExplicitlyCancelled =
      feedInfo.cancelledEventIds.has(extId) ||
      feedInfo.cancelledUidPrefixes.some((prefix) => extId.startsWith(prefix));
    const isMissingFromFeed = !feedInfo.activeEventIds.has(extId);
    const isLocallyCompleted = t.status === 'done' || Boolean(t.sharedLocalCompleted);
    const isUserPeriodic = Boolean(t.recurrence?.enabled || t.recurrenceSeriesId);
    if (isMissingFromFeed && !isExplicitlyCancelled && !isLocallyCompleted && !isUserPeriodic) {
      const normTitle = normalizeCalendarMatchTitle(t.title);
      if (normTitle) {
        const key = `${t.externalCalendarId}::${normTitle}`;
        missingFromFeedCounts.set(key, (missingFromFeedCounts.get(key) || 0) + 1);
      }
    }
  }

  const pendingTasksBySeriesId = new Map<string, TaskItem[]>();
  for (const t of tasks) {
    if (t.recurrenceSeriesId && t.status !== 'done') {
      const list = pendingTasksBySeriesId.get(t.recurrenceSeriesId) || [];
      list.push(t);
      pendingTasksBySeriesId.set(t.recurrenceSeriesId, list);
    }
  }

  const missingPeriodicPromptsMap = new Map<string, MissingCalendarPeriodicPrompt>();

  // Reconcile cancellations, deletions, completed non-periodic tasks, and reschedules cleanly
  const removedTaskIds: string[] = [];
  const baseTasks = tasks.filter((t) => {
    if (t.externalSource === 'ics' && t.externalCalendarId) {
      const feedInfo = succeededIcsFeeds.get(t.externalCalendarId);
      if (feedInfo) {
        const extId = t.externalEventId || '';
        const isExplicitlyCancelled =
          feedInfo.cancelledEventIds.has(extId) ||
          feedInfo.cancelledUidPrefixes.some((prefix) => extId.startsWith(prefix));
        const isMissingFromFeed = !feedInfo.activeEventIds.has(extId);
        const isLocallyCompleted = t.status === 'done' || Boolean(t.sharedLocalCompleted);
        const isUserPeriodic = Boolean(t.recurrence?.enabled || t.recurrenceSeriesId);

        const normTitle = normalizeCalendarMatchTitle(t.title);
        const feedTitleKey = normTitle ? `${t.externalCalendarId}::${normTitle}` : '';
        const isOneToOneReschedule =
          !isExplicitlyCancelled &&
          Boolean(feedTitleKey) &&
          unmatchedIncomingCounts.get(feedTitleKey) === 1 &&
          missingFromFeedCounts.get(feedTitleKey) === 1;

        if (isUserPeriodic && isMissingFromFeed && !isOneToOneReschedule) {
          const pendingForSeries = t.recurrenceSeriesId
            ? pendingTasksBySeriesId.get(t.recurrenceSeriesId) || []
            : t.status !== 'done'
            ? [t]
            : [];
          if (pendingForSeries.length > 0) {
            const seriesKey = t.recurrenceSeriesId || t.id;
            if (!missingPeriodicPromptsMap.has(seriesKey)) {
              missingPeriodicPromptsMap.set(seriesKey, {
                seriesKey,
                recurrenceSeriesId: t.recurrenceSeriesId,
                anchorTaskId: t.id,
                title: t.title,
                calendarName: t.externalCalendarName || feedInfo.feedName,
                externalCalendarId: t.externalCalendarId,
                externalEventId: extId,
                pendingTaskIds: pendingForSeries.map((p) => p.id),
                pendingCount: pendingForSeries.length,
                reason: feedInfo.completedEventMap.has(extId)
                  ? 'completed_in_calendar'
                  : 'missing_from_calendar',
              });
            }
          }
          // Keep periodic series alive until user confirms finishing it
          return true;
        }

        if (!isUserPeriodic && !isExplicitlyCancelled && isMissingFromFeed) {
          const completedRemoteEvent = feedInfo.completedEventMap.get(extId);
          if (completedRemoteEvent && !isLocallyCompleted) {
            // Update existing non-periodic task to done without importing brand-new ✅ events
            collectedEvents.push(completedRemoteEvent);
            return true;
          }
        }

        if (
          (isExplicitlyCancelled || (isMissingFromFeed && !isUserPeriodic && !isOneToOneReschedule)) &&
          !isLocallyCompleted
        ) {
          removedTaskIds.push(t.id);
          clearTaskNotificationCache(t.id);
          return false;
        }
      }
    } else if (t.externalSource === 'google' && googleSucceeded) {
      const extId = t.externalEventId || '';
      const isLocallyCompleted = t.status === 'done' || Boolean(t.sharedLocalCompleted);
      const isUserPeriodic = Boolean(t.recurrence?.enabled || t.recurrenceSeriesId);
      const shouldRemoveGoogleTask = googleIsIncremental
        ? cancelledGoogleEventIds.has(extId)
        : !activeGoogleEventIds.has(extId) && overlapsSyncWindow(t);
      if (shouldRemoveGoogleTask && !isLocallyCompleted && !isUserPeriodic) {
        removedTaskIds.push(t.id);
        clearTaskNotificationCache(t.id);
        return false;
      }
    } else if (overwriteBoardIds.has(t.boardId)) {
      removedTaskIds.push(t.id);
      clearTaskNotificationCache(t.id);
      return false;
    }
    return true;
  });

  const upsert = upsertCalendarEventsIntoTasks(
    baseTasks,
    collectedEvents,
    fallbackBoardId,
    settings.dismissedEventIds,
    autoPeriodicFollowUpFeedIds.size > 0
      ? { autoPeriodicFollowUpFeedIds }
      : undefined
  );
  const allRemovedIds = Array.from(new Set([...removedTaskIds, ...(upsert.removedTaskIds || [])]));

  return {
    createdCount: upsert.createdCount,
    updatedCount: upsert.updatedCount,
    removedCount: allRemovedIds.length,
    unchangedCount: upsert.unchangedCount,
    nextTasks: upsert.nextTasks,
    changedTasks: upsert.changedTasks,
    removedTaskIds: allRemovedIds,
    providerMessages,
    errors,
    googleNeedsAuth,
    googleSyncedAt,
    syncedIcsFeedIds,
    missingPeriodicPrompts: Array.from(missingPeriodicPromptsMap.values()),
  };
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isPastDailyScheduleTime(timeHHmm = '08:30', now = new Date()): boolean {
  const [hhStr, mmStr] = timeHHmm.split(':');
  const targetMinutes = (Number(hhStr) || 8) * 60 + (Number(mmStr) ?? 30);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  return currentMinutes >= targetMinutes;
}
