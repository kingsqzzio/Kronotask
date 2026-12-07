import {
  Board,
  CalendarSyncSettings,
  ExternalCalendarSource,
  IcsFeedSource,
  IcsImportMode,
  TaskItem,
} from '../types';
import {
  clearGoogleCalendarAccessToken,
  getGoogleCalendarAccessToken,
  getServerAuthToken,
} from './firebase';
import { parseIcsContent } from '../utils/icsParser';

export interface ExternalCalendarEvent {
  source: ExternalCalendarSource;
  externalEventId: string;
  externalCalendarId: string;
  externalCalendarName: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  meetingUrl?: string;
  targetBoardId: string;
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

async function authenticatedServerFetch(subpath: string, init: RequestInit = {}): Promise<Response> {
  const token = await getServerAuthToken();
  const headers = new Headers(init.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(buildApiUrl(subpath), {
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

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  startIso: string,
  endIso: string,
  targetBoardId: string
): Promise<ExternalCalendarEvent[]> {
  const events: ExternalCalendarEvent[] = [];
  let pageToken = '';

  for (let page = 0; page < 4; page++) {
    const params = new URLSearchParams({
      timeMin: startIso,
      timeMax: endIso,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    if (res.status === 401 || res.status === 403) {
      clearGoogleCalendarAccessToken();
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
      if (item.status === 'cancelled') continue;

      let startDate = '';
      let endDate = '';

      if (item.start?.dateTime) {
        startDate = new Date(item.start.dateTime).toISOString();
      } else if (item.start?.date) {
        const [y, m, d] = String(item.start.date).split('-').map(Number);
        startDate = new Date(y, (m || 1) - 1, d || 1, 9, 0, 0).toISOString();
      }
      if (!startDate) continue;

      if (item.end?.dateTime) {
        endDate = new Date(item.end.dateTime).toISOString();
      } else if (item.end?.date) {
        const [y, m, d] = String(item.end.date).split('-').map(Number);
        const endExclusive = new Date(y, (m || 1) - 1, d || 1, 18, 0, 0);
        endDate = new Date(endExclusive.getTime() - 24 * 60 * 60 * 1000).toISOString();
      } else {
        endDate = new Date(new Date(startDate).getTime() + 60 * 60 * 1000).toISOString();
      }

      if (new Date(endDate).getTime() <= new Date(startDate).getTime()) {
        endDate = new Date(new Date(startDate).getTime() + 30 * 60 * 1000).toISOString();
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

      events.push({
        source: 'google',
        externalEventId: String(item.id),
        externalCalendarId: 'primary',
        externalCalendarName: 'Google Calendar',
        title: String(item.summary || 'Evento de Google Calendar').trim(),
        description: descParts.join('\n\n'),
        startDate,
        endDate,
        meetingUrl: extractGoogleMeetingUrl(item),
        targetBoardId,
      });
    }

    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }

  return events;
}

export function normalizeIcsUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/^webcals:\/\//i, 'https://')
    .replace(/^webcal:\/\//i, 'https://');
}

export async function previewRemoteIcsFeed(
  rawUrl: string,
  fallbackName = 'Calendario Outlook',
  daysBehind = 1,
  daysAhead = 30
): Promise<{
  normalizedUrl: string;
  detectedCalendarName: string;
  rawContent: string;
  events: ReturnType<typeof parseIcsContent>;
}> {
  const normalizedUrl = normalizeIcsUrl(rawUrl);
  const res = await authenticatedServerFetch('/api/calendar/ics/fetch', {
    method: 'POST',
    body: JSON.stringify({ url: normalizedUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.content) {
    throw new Error(
      data.error ||
        'No se pudo descargar el calendario .ics desde esa URL. Verifica que sea un enlace público de Outlook o descarga el archivo .ics e impórtalo directamente.'
    );
  }

  const now = Date.now();
  const windowStart = now - daysBehind * 24 * 60 * 60 * 1000;
  const windowEnd = now + daysAhead * 24 * 60 * 60 * 1000;
  const events = parseIcsContent(String(data.content), fallbackName, windowStart, windowEnd);
  const detectedCalendarName = events[0]?.calendarName || fallbackName;

  return {
    normalizedUrl,
    detectedCalendarName,
    rawContent: String(data.content),
    events,
  };
}

export async function fetchIcsFeedEvents(
  feed: IcsFeedSource,
  startIso: string,
  endIso: string
): Promise<ExternalCalendarEvent[]> {
  if (!feed.url) return [];
  const normalizedUrl = normalizeIcsUrl(feed.url);
  const res = await authenticatedServerFetch('/api/calendar/ics/fetch', {
    method: 'POST',
    body: JSON.stringify({ url: normalizedUrl }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.content) {
    throw new Error(data.error || `Error leyendo calendario .ics "${feed.name}".`);
  }

  const parsed = parseIcsContent(
    data.content,
    feed.name || 'Calendario ICS',
    new Date(startIso).getTime(),
    new Date(endIso).getTime()
  );

  return parsed.map((ev) => ({
    source: 'ics' as const,
    externalEventId: `${feed.id}::${ev.externalEventId}`,
    externalCalendarId: feed.id,
    externalCalendarName: ev.calendarName || feed.name || 'ICS',
    title: ev.title,
    description: ev.description,
    startDate: ev.startDate,
    endDate: ev.endDate,
    meetingUrl: ev.meetingUrl,
    targetBoardId: feed.boardId,
  }));
}

export function parseLocalIcsFileToEvents(
  icsContent: string,
  calendarName: string,
  feedId: string,
  targetBoardId: string,
  daysBehind = 1,
  daysAhead = 30
): ExternalCalendarEvent[] {
  const now = Date.now();
  const windowStart = now - daysBehind * 24 * 60 * 60 * 1000;
  const windowEnd = now + daysAhead * 24 * 60 * 60 * 1000;

  return parseIcsContent(icsContent, calendarName, windowStart, windowEnd).map((ev) => ({
    source: 'ics' as const,
    externalEventId: `${feedId}::${ev.externalEventId}`,
    externalCalendarId: feedId,
    externalCalendarName: ev.calendarName || calendarName,
    title: ev.title,
    description: ev.description,
    startDate: ev.startDate,
    endDate: ev.endDate,
    meetingUrl: ev.meetingUrl,
    targetBoardId,
  }));
}

export function applyCalendarImportWithMode(params: {
  existingTasks: TaskItem[];
  incomingEvents: ExternalCalendarEvent[];
  targetBoardId: string;
  mode: IcsImportMode;
  scopeCalendarId?: string;
}): {
  nextTasks: TaskItem[];
  createdCount: number;
  updatedCount: number;
  removedCount: number;
  unchangedCount: number;
  changedTasks: TaskItem[];
  removedTaskIds: string[];
} {
  const { existingTasks, incomingEvents, targetBoardId, mode, scopeCalendarId } = params;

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

  const upsert = upsertCalendarEventsIntoTasks(filteredBaseTasks, normalizedIncoming, targetBoardId);

  return {
    nextTasks: upsert.nextTasks,
    createdCount: upsert.createdCount,
    updatedCount: upsert.updatedCount,
    removedCount: removedTaskIds.length,
    unchangedCount: upsert.unchangedCount,
    changedTasks: upsert.changedTasks,
    removedTaskIds,
  };
}

export function upsertCalendarEventsIntoTasks(
  existingTasks: TaskItem[],
  incomingEvents: ExternalCalendarEvent[],
  fallbackBoardId: string
): {
  nextTasks: TaskItem[];
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  changedTasks: TaskItem[];
} {
  const nowIso = new Date().toISOString();
  const nextTasks = [...existingTasks];
  const indexByKey = new Map<string, number>();

  nextTasks.forEach((task, idx) => {
    if (task.externalSource && task.externalEventId) {
      indexByKey.set(`${task.externalSource}::${task.externalEventId}`, idx);
    }
  });

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  const changedTasks: TaskItem[] = [];

  for (const ev of incomingEvents) {
    const key = `${ev.source}::${ev.externalEventId}`;
    const existingIdx = indexByKey.get(key);

    if (existingIdx !== undefined) {
      const current = nextTasks[existingIdx];
      const nextBoardId = current.boardId || ev.targetBoardId || fallbackBoardId;
      const hasChanges =
        current.title !== ev.title ||
        current.description !== ev.description ||
        current.startDate !== ev.startDate ||
        current.endDate !== ev.endDate ||
        (current.meetingUrl || '') !== (ev.meetingUrl || '') ||
        (current.externalCalendarName || '') !== ev.externalCalendarName;

      if (hasChanges) {
        const updatedTask: TaskItem = {
          ...current,
          boardId: nextBoardId,
          title: ev.title,
          description: ev.description,
          startDate: ev.startDate,
          endDate: ev.endDate,
          meetingUrl: ev.meetingUrl,
          externalCalendarId: ev.externalCalendarId,
          externalCalendarName: ev.externalCalendarName,
          lastSyncedAt: nowIso,
          updatedAt: nowIso,
        };
        nextTasks[existingIdx] = updatedTask;
        changedTasks.push(updatedTask);
        updatedCount++;
      } else {
        unchangedCount++;
      }
    } else {
      const safeSlug = ev.externalEventId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'evt';
      const newTask: TaskItem = {
        id: `task-cal-${ev.source}-${Date.now()}-${createdCount}-${safeSlug}`,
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
        reminders: [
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
      nextTasks.unshift(newTask);
      // Re-index shifted entries or store at start; safer to rebuild or track properly:
      indexByKey.clear();
      nextTasks.forEach((t, i) => {
        if (t.externalSource && t.externalEventId) {
          indexByKey.set(`${t.externalSource}::${t.externalEventId}`, i);
        }
      });
      changedTasks.push(newTask);
      createdCount++;
    }
  }

  return {
    nextTasks,
    createdCount,
    updatedCount,
    unchangedCount,
    changedTasks,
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
  const startIso = new Date(now - (settings.syncDaysBehind || 1) * 24 * 60 * 60 * 1000).toISOString();
  const endIso = new Date(now + (settings.syncDaysAhead || 30) * 24 * 60 * 60 * 1000).toISOString();
  const fallbackBoardId = resolveTeamsBoardId(boards);

  const collectedEvents: ExternalCalendarEvent[] = [];
  const overwriteIcsFeedIds = new Set<string>();
  const providerMessages: string[] = [];
  const errors: string[] = [];
  let googleNeedsAuth = false;
  let googleSyncedAt: string | undefined;
  const syncedIcsFeedIds: string[] = [];

  // 1. Google Calendar (only if explicitly enabled)
  if (settings.google.enabled) {
    const token = getGoogleCalendarAccessToken();
    if (!token) {
      googleNeedsAuth = true;
      errors.push('Google Calendar requiere autorización en Ajustes.');
    } else {
      try {
        const gEvents = await fetchGoogleCalendarEvents(
          token,
          startIso,
          endIso,
          settings.google.boardId || fallbackBoardId
        );
        collectedEvents.push(...gEvents);
        googleSyncedAt = new Date().toISOString();
        providerMessages.push(`Google: ${gEvents.length}`);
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
        const icsEvents = await fetchIcsFeedEvents(feed, startIso, endIso);
        collectedEvents.push(...icsEvents);
        if (feed.importMode === 'overwrite_synced' || feed.importMode === 'overwrite_board') {
          overwriteIcsFeedIds.add(feed.id);
        }
        syncedIcsFeedIds.push(feed.id);
        providerMessages.push(`${feed.name}: ${icsEvents.length}`);
      } catch (err: any) {
        errors.push(err?.message || `Error en feed .ics "${feed.name}".`);
      }
    }
  }

  const removedTaskIds: string[] = [];
  const baseTasks =
    overwriteIcsFeedIds.size > 0
      ? tasks.filter((t) => {
          if (
            t.externalSource === 'ics' &&
            t.externalCalendarId &&
            overwriteIcsFeedIds.has(t.externalCalendarId)
          ) {
            removedTaskIds.push(t.id);
            return false;
          }
          return true;
        })
      : tasks;

  const upsert = upsertCalendarEventsIntoTasks(baseTasks, collectedEvents, fallbackBoardId);

  return {
    createdCount: upsert.createdCount,
    updatedCount: upsert.updatedCount,
    removedCount: removedTaskIds.length,
    unchangedCount: upsert.unchangedCount,
    nextTasks: upsert.nextTasks,
    changedTasks: upsert.changedTasks,
    removedTaskIds,
    providerMessages,
    errors,
    googleNeedsAuth,
    googleSyncedAt,
    syncedIcsFeedIds,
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
