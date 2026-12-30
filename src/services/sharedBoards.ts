import { Capacitor } from '@capacitor/core';
import {
  Board,
  SharedBoardConfig,
  SharedBoardPermission,
  SharedBoardSubscription,
  SharedTaskRecord,
  TaskItem,
  TaskStatus,
} from '../types';
import { getApiBasePrefix } from './calendarSync';
import { clearTaskNotificationCache } from './notifications';

export function generateShareId(): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `sh-${rand}`;
}

export function generateFeedToken(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(12);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `tk${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}

const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAllowedEditorEmails(input?: string[] | string | null): string[] {
  const rawItems = Array.isArray(input)
    ? input
    : typeof input === 'string'
    ? input.split(/[\s,;]+/)
    : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawItems) {
    const email = String(item || '').trim().toLowerCase();
    if (!email || email.length > 200 || !BASIC_EMAIL_RE.test(email)) continue;
    if (seen.has(email)) continue;
    seen.add(email);
    normalized.push(email);
    if (normalized.length >= 50) break;
  }
  return normalized;
}

export function getPublicAppBaseUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_PUBLIC_APP_URL as string | undefined;
  if (Capacitor.isNativePlatform()) {
    if (envUrl && envUrl.startsWith('http')) {
      return envUrl.replace(/\/+$/, '');
    }
    return 'https://kings.qzz.io/chronotask';
  }
  if (typeof window !== 'undefined') {
    const prefix = getApiBasePrefix();
    return `${window.location.origin}${prefix}`.replace(/\/+$/, '');
  }
  return 'https://kings.qzz.io/chronotask';
}

export function buildShareLinks(
  shareId: string,
  feedToken: string
): {
  kronoShareUrl: string;
  icsFeedUrl: string;
} {
  const baseUrl = getPublicAppBaseUrl();
  const kronoShareUrl = `${baseUrl}/?share=${encodeURIComponent(shareId)}`;
  const icsFeedUrl = `${baseUrl}/api/calendar/ics/shared/${encodeURIComponent(shareId)}?token=${encodeURIComponent(feedToken)}`;
  return { kronoShareUrl, icsFeedUrl };
}

export function extractShareIdFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/^sh-[a-zA-Z0-9_-]{6,100}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const normalized = trimmed.replace(/^webcals?:\/\//i, 'https://');
    const url = new URL(normalized);
    const param = url.searchParams.get('share');
    if (param && /^[a-zA-Z0-9_-]{4,128}$/.test(param.trim())) {
      return param.trim();
    }
    const match = url.pathname.match(/\/api\/calendar\/ics\/shared\/([a-zA-Z0-9_-]+)/i);
    if (match?.[1]) {
      return match[1];
    }
  } catch {
    // Check raw query substring
    const qMatch = trimmed.match(/[?&]share=([a-zA-Z0-9_-]+)/i);
    if (qMatch?.[1]) return qMatch[1];
  }

  return null;
}

export function toSharedTaskRecord(
  task: TaskItem,
  boards: Board[],
  updatedBy: string
): SharedTaskRecord {
  const board = boards.find((b) => b.id === task.boardId);
  const safeStatus: Exclude<TaskStatus, 'done'> =
    task.status === 'done' ? 'todo' : task.status;

  const originBoardId = (task.sharedOriginBoardId || task.boardId || 'board-work').slice(0, 128);
  const originBoardName = (
    task.sharedOriginBoardName ||
    board?.name ||
    'Tablero'
  ).slice(0, 120);

  const rec: SharedTaskRecord = {
    id: (task.sharedOriginTaskId || task.id).slice(0, 128),
    originBoardId,
    originBoardName,
    title: (task.title || 'Tarea sin título').trim().slice(0, 300) || 'Tarea',
    description: (task.description || '').slice(0, 10000),
    status: safeStatus,
    startDate: (task.startDate || new Date().toISOString()).slice(0, 64),
    endDate: (task.endDate || new Date().toISOString()).slice(0, 64),
    priority: (task.priority || 'media').slice(0, 64),
    type: (task.type || 'tarea').slice(0, 64),
    tags: Array.isArray(task.tags) ? task.tags.slice(0, 30).map((t) => String(t).slice(0, 48)) : [],
    updatedBy: (updatedBy || 'owner').slice(0, 200),
    createdAt: (task.createdAt || new Date().toISOString()).slice(0, 64),
    updatedAt: (task.updatedAt || new Date().toISOString()).slice(0, 64),
  };

  if (task.assignee?.trim()) rec.assignee = task.assignee.trim().slice(0, 120);
  if (task.dependsOnPerson?.trim()) rec.dependsOnPerson = task.dependsOnPerson.trim().slice(0, 120);
  if (task.recurrence) rec.recurrence = task.recurrence;
  if (task.recurrenceSeriesId) rec.recurrenceSeriesId = task.recurrenceSeriesId;
  if (typeof task.recurrenceIndex === 'number') rec.recurrenceIndex = task.recurrenceIndex;
  if (typeof task.recurrenceTotal === 'number') rec.recurrenceTotal = task.recurrenceTotal;
  if (typeof task.isAllDay === 'boolean') rec.isAllDay = task.isAllDay;
  if (task.timezone?.trim()) rec.timezone = task.timezone.trim().slice(0, 100);
  if (task.meetingUrl) rec.meetingUrl = task.meetingUrl;

  return rec;
}

export function filterTasksForSharedConfig(
  config: SharedBoardConfig,
  allTasks: TaskItem[],
  allBoards: Board[],
  updatedByFallback?: string
): SharedTaskRecord[] {
  const includedMasterBoardIds = new Set(
    allBoards.filter((b) => b.includeInMaster !== false).map((b) => b.id)
  );
  const updatedBy = updatedByFallback || config.ownerKey || 'owner';

  return allTasks
    .filter((t) => {
      if (t.status === 'done') return false;
      // Avoid cascading third-party external shared tasks unless belonging to owner's own workspace
      if (config.scope === 'master') {
        const boardId = t.boardId || 'board-work';
        return includedMasterBoardIds.size === 0 || includedMasterBoardIds.has(boardId);
      }
      return (t.boardId || 'board-work') === config.sourceBoardId;
    })
    .map((t) => toSharedTaskRecord(t, allBoards, updatedBy));
}

/**
 * Reconciles incoming live shared tasks into the recipient's local tasks list.
 * CRITICAL INVARIANT:
 * - Completing a shared task NEVER propagates back to the owner.
 * - If the recipient already completed a task locally (`status === 'done' || sharedLocalCompleted`),
 *   subsequent owner updates keep the recipient's local `done`, `completedAt`, `completionOutcome`,
 *   and `sharedLocalCompleted: true` untouched.
 */
export function mergeIncomingSharedTasks(params: {
  subscription: SharedBoardSubscription;
  permission: SharedBoardPermission;
  remoteTasks: SharedTaskRecord[];
  existingTasks: TaskItem[];
  existingBoards: Board[];
}): {
  nextTasks: TaskItem[];
  nextBoards: Board[];
  updatedOriginBoardMap: Record<string, string>;
  createdTasks: TaskItem[];
  updatedTasks: TaskItem[];
  removedTaskIds: string[];
  createdBoards: Board[];
} {
  const { subscription, permission, remoteTasks, existingTasks, existingBoards } = params;
  const nowIso = new Date().toISOString();

  const nextBoards = [...existingBoards];
  const createdBoards: Board[] = [];
  const updatedOriginBoardMap: Record<string, string> = { ...(subscription.originBoardMap || {}) };
  const palette = ['#2563eb', '#0d9488', '#6366f1', '#d97706', '#059669', '#e11d48'];

  const resolveDestinationBoardId = (originBoardId: string, originBoardName: string): string => {
    if (subscription.targetMode === 'single_board') {
      const exists = nextBoards.some((b) => b.id === subscription.targetBoardId);
      return exists ? subscription.targetBoardId : nextBoards[0]?.id || 'board-work';
    }

    // per_origin_board mode
    const mappedId = updatedOriginBoardMap[originBoardId];
    if (mappedId && nextBoards.some((b) => b.id === mappedId)) {
      return mappedId;
    }

    // Check by case-insensitive name match before creating a new board
    const byName = nextBoards.find(
      (b) => b.name.trim().toLowerCase() === (originBoardName || '').trim().toLowerCase()
    );
    if (byName) {
      updatedOriginBoardMap[originBoardId] = byName.id;
      return byName.id;
    }

    const newBoardId = `board-sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newBoard: Board = {
      id: newBoardId,
      name: originBoardName || subscription.title || 'Tablero Compartido',
      description: `Tablero compartido desde ${subscription.ownerName || 'Taskings'}`,
      color: palette[(nextBoards.length + createdBoards.length) % palette.length],
      includeInMaster: true,
      createdAt: nowIso,
    };
    nextBoards.push(newBoard);
    createdBoards.push(newBoard);
    updatedOriginBoardMap[originBoardId] = newBoardId;
    return newBoardId;
  };

  const remoteByOriginId = new Map<string, SharedTaskRecord>();
  remoteTasks.forEach((rt) => {
    if (rt && rt.id) remoteByOriginId.set(rt.id, rt);
  });

  const existingSharedByOriginId = new Map<string, TaskItem>();
  const removedTaskIds: string[] = [];
  const filteredTasks: TaskItem[] = [];

  for (const t of existingTasks) {
    if (t.sharedSourceId === subscription.shareId && t.sharedOriginTaskId) {
      const stillActiveRemotely = remoteByOriginId.has(t.sharedOriginTaskId);
      const isLocallyCompleted = t.status === 'done' || Boolean(t.sharedLocalCompleted);

      if (!stillActiveRemotely && !isLocallyCompleted) {
        // Owner completed or deleted this task and recipient had not completed it -> remove locally
        removedTaskIds.push(t.id);
        clearTaskNotificationCache(t.id);
        continue;
      }

      existingSharedByOriginId.set(t.sharedOriginTaskId, t);
    }
    filteredTasks.push(t);
  }

  const nextTasks = [...filteredTasks];
  const createdTasks: TaskItem[] = [];
  const updatedTasks: TaskItem[] = [];

  for (const rt of remoteTasks) {
    const destBoardId = resolveDestinationBoardId(rt.originBoardId, rt.originBoardName);
    const existing = existingSharedByOriginId.get(rt.id);

    if (existing) {
      const isLocallyCompleted =
        existing.status === 'done' || Boolean(existing.sharedLocalCompleted);
      const nextStatus: TaskStatus = isLocallyCompleted ? 'done' : rt.status;
      const nextBoardId =
        subscription.targetMode === 'single_board' ? destBoardId : existing.boardId || destBoardId;

      const changed =
        existing.title !== rt.title ||
        existing.description !== rt.description ||
        existing.status !== nextStatus ||
        existing.startDate !== rt.startDate ||
        existing.endDate !== rt.endDate ||
        existing.priority !== rt.priority ||
        existing.type !== rt.type ||
        existing.boardId !== nextBoardId ||
        existing.sharedPermission !== permission ||
        (existing.assignee || '') !== (rt.assignee || '') ||
        (existing.dependsOnPerson || '') !== (rt.dependsOnPerson || '') ||
        Boolean(existing.isAllDay) !== Boolean(rt.isAllDay) ||
        (existing.timezone || '') !== (rt.timezone || '') ||
        (existing.meetingUrl || '') !== (rt.meetingUrl || '') ||
        JSON.stringify(existing.tags || []) !== JSON.stringify(rt.tags || []);

      if (changed) {
        const datesChanged =
          existing.startDate !== rt.startDate || existing.endDate !== rt.endDate;
        const mergedTask: TaskItem = {
          ...existing,
          boardId: nextBoardId,
          title: rt.title,
          description: rt.description,
          status: nextStatus,
          startDate: rt.startDate,
          endDate: rt.endDate,
          priority: rt.priority,
          type: rt.type,
          tags: rt.tags || [],
          assignee: rt.assignee,
          dependsOnPerson: rt.dependsOnPerson,
          recurrence: rt.recurrence,
          recurrenceSeriesId: rt.recurrenceSeriesId,
          recurrenceIndex: rt.recurrenceIndex,
          recurrenceTotal: rt.recurrenceTotal,
          isAllDay: rt.isAllDay,
          timezone: rt.timezone,
          meetingUrl: rt.meetingUrl,
          sharedPermission: permission,
          sharedOriginBoardId: rt.originBoardId,
          sharedOriginBoardName: rt.originBoardName,
          sharedLocalCompleted: isLocallyCompleted ? true : existing.sharedLocalCompleted,
          lastSyncedAt: nowIso,
          updatedAt: isLocallyCompleted ? existing.updatedAt : rt.updatedAt || nowIso,
        };
        const idx = nextTasks.findIndex((t) => t.id === existing.id);
        if (idx >= 0) nextTasks[idx] = mergedTask;
        if (datesChanged && !isLocallyCompleted) {
          clearTaskNotificationCache(mergedTask.id);
        }
        updatedTasks.push(mergedTask);
      }
    } else {
      const localId = `task-sh-${subscription.shareId.slice(-6)}-${rt.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28)}-${Date.now().toString(36)}`;
      const newTask: TaskItem = {
        id: localId,
        boardId: destBoardId,
        title: rt.title,
        description: rt.description,
        status: rt.status,
        startDate: rt.startDate,
        endDate: rt.endDate,
        priority: rt.priority || 'media',
        type: rt.type || 'tarea',
        tags: rt.tags || [],
        assignee: rt.assignee,
        dependsOnPerson: rt.dependsOnPerson,
        recurrence: rt.recurrence,
        recurrenceSeriesId: rt.recurrenceSeriesId,
        recurrenceIndex: rt.recurrenceIndex,
        recurrenceTotal: rt.recurrenceTotal,
        isAllDay: rt.isAllDay,
        timezone: rt.timezone,
        attachments: [],
        comments: [],
        reminders: [
          {
            id: `rem-sh-${Date.now()}-${createdTasks.length}`,
            offsetMinutes: 15,
            label: '15 min antes',
          },
        ],
        meetingUrl: rt.meetingUrl,
        sharedSourceId: subscription.shareId,
        sharedOriginTaskId: rt.id,
        sharedOriginBoardId: rt.originBoardId,
        sharedOriginBoardName: rt.originBoardName,
        sharedPermission: permission,
        lastSyncedAt: nowIso,
        createdAt: rt.createdAt || nowIso,
        updatedAt: rt.updatedAt || nowIso,
      };
      nextTasks.unshift(newTask);
      createdTasks.push(newTask);
    }
  }

  return {
    nextTasks,
    nextBoards,
    updatedOriginBoardMap,
    createdTasks,
    updatedTasks,
    removedTaskIds,
    createdBoards,
  };
}

/**
 * Used by the OWNER of an `'edit'` shared board to absorb content/date changes
 * or newly created active tasks from collaborators, without ever letting a
 * collaborator complete or mark owner's tasks as `done`.
 */
export function mergeCollaboratorEditsIntoOwnerTasks(params: {
  config: SharedBoardConfig;
  remoteTasks: SharedTaskRecord[];
  ownerTasks: TaskItem[];
  ownerBoards: Board[];
}): {
  nextTasks: TaskItem[];
  changedTasks: TaskItem[];
} {
  const { config, remoteTasks, ownerTasks, ownerBoards } = params;
  if (config.permission !== 'edit') {
    return { nextTasks: ownerTasks, changedTasks: [] };
  }

  const nextTasks = [...ownerTasks];
  const changedTasks: TaskItem[] = [];
  const ownerTaskById = new Map<string, number>();
  nextTasks.forEach((t, idx) => ownerTaskById.set(t.id, idx));

  const validBoardIds = new Set(ownerBoards.map((b) => b.id));

  for (const rt of remoteTasks) {
    if (!rt || !rt.id) continue;
    // Ignore updates authored by the owner themselves
    if (rt.updatedBy === config.ownerKey) continue;

    const existingIdx = ownerTaskById.get(rt.id);
    if (existingIdx !== undefined) {
      const current = nextTasks[existingIdx];
      if (current.status === 'done') continue; // Owner completed it; do not reopen

      const remoteUpdatedMs = new Date(rt.updatedAt).getTime();
      const localUpdatedMs = new Date(current.updatedAt).getTime();
      if (!isNaN(remoteUpdatedMs) && !isNaN(localUpdatedMs) && remoteUpdatedMs <= localUpdatedMs) {
        continue;
      }

      const changed =
        current.title !== rt.title ||
        current.description !== rt.description ||
        current.status !== rt.status ||
        current.startDate !== rt.startDate ||
        current.endDate !== rt.endDate ||
        current.priority !== rt.priority ||
        current.type !== rt.type ||
        Boolean(current.isAllDay) !== Boolean(rt.isAllDay) ||
        (current.timezone || '') !== (rt.timezone || '') ||
        JSON.stringify(current.tags || []) !== JSON.stringify(rt.tags || []);

      if (changed) {
        const updated: TaskItem = {
          ...current,
          title: rt.title,
          description: rt.description,
          status: rt.status,
          startDate: rt.startDate,
          endDate: rt.endDate,
          isAllDay: rt.isAllDay,
          timezone: rt.timezone,
          priority: rt.priority,
          type: rt.type,
          tags: rt.tags || [],
          updatedAt: rt.updatedAt || new Date().toISOString(),
        };
        nextTasks[existingIdx] = updated;
        changedTasks.push(updated);
      }
    } else {
      // Collaborator created a brand-new task directly into the shared board
      const targetBoardId =
        config.scope === 'board'
          ? config.sourceBoardId
          : validBoardIds.has(rt.originBoardId)
          ? rt.originBoardId
          : ownerBoards[0]?.id || 'board-work';

      const created: TaskItem = {
        id: rt.id,
        boardId: targetBoardId,
        title: rt.title,
        description: rt.description,
        status: rt.status,
        startDate: rt.startDate,
        endDate: rt.endDate,
        isAllDay: rt.isAllDay,
        timezone: rt.timezone,
        priority: rt.priority || 'media',
        type: rt.type || 'tarea',
        tags: rt.tags || [],
        attachments: [],
        comments: [],
        reminders: [
          {
            id: `rem-collab-${Date.now()}`,
            offsetMinutes: 15,
            label: '15 min antes',
          },
        ],
        createdAt: rt.createdAt || new Date().toISOString(),
        updatedAt: rt.updatedAt || new Date().toISOString(),
      };
      nextTasks.unshift(created);
      ownerTaskById.clear();
      nextTasks.forEach((t, i) => ownerTaskById.set(t.id, i));
      changedTasks.push(created);
    }
  }

  return { nextTasks, changedTasks };
}
