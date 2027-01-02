import { ExternalCalendarEvent } from '../services/calendarSync';
import { TaskItem } from '../types';

/**
 * Extracts the raw/core UID of an external event by stripping any feed prefix (e.g., "feed-123::").
 */
export function getCoreExternalEventId(externalEventId?: string): string {
  if (!externalEventId) return '';
  const trimmed = externalEventId.trim();
  const parts = trimmed.split('::');
  if (parts.length <= 1) {
    return trimmed;
  }
  // Standard recurring event ID without feed prefix: "baseUid::YYYY-MM-DD"
  if (
    parts.length === 2 &&
    /^\d{4}-\d{2}-\d{2}$/.test(parts[1].trim()) &&
    !/^(ics|local)-/i.test(parts[0].trim())
  ) {
    return trimmed;
  }
  // Feed-prefixed ID: "ics-123::baseUid" or "ics-123::baseUid::YYYY-MM-DD" -> strip only feed prefix
  return parts.slice(1).join('::').trim();
}

/**
 * Normalizes title text for robust semantic comparison (lowercasing, trimming, collapsing whitespace).
 */
export function normalizeTaskTitle(title?: string): string {
  if (!title) return '';
  return title
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents (e.g., técnica -> tecnica)
    .replace(/\s+/g, ' ');
}

/**
 * Checks whether two ISO date strings fall within a close minute tolerance.
 */
export function areDatesClose(dateA?: string, dateB?: string, toleranceMinutes = 2): boolean {
  if (!dateA || !dateB) return dateA === dateB;
  const msA = new Date(dateA).getTime();
  const msB = new Date(dateB).getTime();
  if (isNaN(msA) || isNaN(msB)) return dateA === dateB;
  return Math.abs(msA - msB) <= toleranceMinutes * 60 * 1000;
}

/**
 * Generates a semantic fingerprint for a task based on board, normalized title, and time block.
 */
export function getSemanticTaskFingerprint(task: TaskItem): string {
  const normTitle = normalizeTaskTitle(task.title);
  const boardKey = (task.boardId || 'default').toLowerCase().trim();
  const startMs = task.startDate ? Math.round(new Date(task.startDate).getTime() / 60000) : 0;
  const endMs = task.endDate ? Math.round(new Date(task.endDate).getTime() / 60000) : 0;
  return `${boardKey}::${normTitle}::${startMs}::${endMs}`;
}

/**
 * Checks if two tasks represent the same meeting or user task.
 */
export function areTasksDuplicate(a: TaskItem, b: TaskItem): boolean {
  if (a.id === b.id) return true;

  // 1. External event ID match (stripping feed prefixes)
  const coreA = getCoreExternalEventId(a.externalEventId);
  const coreB = getCoreExternalEventId(b.externalEventId);
  if (coreA && coreB && coreA === coreB) {
    return true;
  }

  // 2. Semantic match: same board, same normalized title, and same start/end time window
  const titleA = normalizeTaskTitle(a.title);
  const titleB = normalizeTaskTitle(b.title);
  if (!titleA || !titleB || titleA !== titleB) {
    return false;
  }

  const boardA = (a.boardId || '').toLowerCase().trim();
  const boardB = (b.boardId || '').toLowerCase().trim();
  const sameBoard = boardA === boardB || !boardA || !boardB;
  if (!sameBoard) {
    return false;
  }

  return areDatesClose(a.startDate, b.startDate, 3) && areDatesClose(a.endDate, b.endDate, 3);
}

/**
 * Merges two duplicate tasks into a single authoritative task, retaining the best metadata.
 */
export function mergeDuplicateTasks(existing: TaskItem, incoming: TaskItem): TaskItem {
  // If one task is done, keep done
  const isDone =
    existing.status === 'done' ||
    incoming.status === 'done' ||
    Boolean(existing.sharedLocalCompleted) ||
    Boolean(incoming.sharedLocalCompleted);

  // Determine which is more recently updated
  const existingUpdated = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
  const incomingUpdated = new Date(incoming.updatedAt || incoming.createdAt || 0).getTime();
  const primary = existingUpdated >= incomingUpdated ? existing : incoming;
  const secondary = existingUpdated >= incomingUpdated ? incoming : existing;

  // Merge tags uniquely
  const mergedTags = Array.from(new Set([...(primary.tags || []), ...(secondary.tags || [])]));

  // Merge attachments uniquely by id/name
  const seenAtt = new Set<string>();
  const mergedAttachments = [...(primary.attachments || []), ...(secondary.attachments || [])].filter(
    (att) => {
      const key = att.id || att.name;
      if (seenAtt.has(key)) return false;
      seenAtt.add(key);
      return true;
    }
  );

  // Merge comments uniquely by id
  const seenCom = new Set<string>();
  const mergedComments = [...(primary.comments || []), ...(secondary.comments || [])].filter((c) => {
    if (seenCom.has(c.id)) return false;
    seenCom.add(c.id);
    return true;
  });

  return {
    ...primary,
    status: isDone ? 'done' : primary.status,
    completedAt: isDone ? primary.completedAt || secondary.completedAt || new Date().toISOString() : null,
    sharedLocalCompleted: isDone ? true : primary.sharedLocalCompleted || secondary.sharedLocalCompleted,
    meetingUrl: primary.meetingUrl || secondary.meetingUrl,
    externalSource: primary.externalSource || secondary.externalSource,
    externalEventId: primary.externalEventId || secondary.externalEventId,
    externalCalendarId: primary.externalCalendarId || secondary.externalCalendarId,
    externalCalendarName: primary.externalCalendarName || secondary.externalCalendarName,
    tags: mergedTags,
    attachments: mergedAttachments,
    comments: mergedComments,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Deduplicates a list of tasks thoroughly:
 * - Eliminates exact ID collisions (without generating "-dup-" clones)
 * - Eliminates duplicate external event UIDs
 * - Eliminates semantic duplicates (same title + same board + same start/end time)
 * Returns the sanitized task list and all removed task IDs for cloud purging.
 */
export function deduplicateTaskList(taskList: TaskItem[]): {
  cleanTasks: TaskItem[];
  removedTaskIds: string[];
} {
  if (!Array.isArray(taskList) || taskList.length === 0) {
    return { cleanTasks: [], removedTaskIds: [] };
  }

  const cleanTasks: TaskItem[] = [];
  const removedTaskIds: string[] = [];

  const taskById = new Map<string, number>();
  const taskByCoreEventId = new Map<string, number>();
  const taskBySemanticKey = new Map<string, number>();
  const taskByTitleBoard = new Map<string, number[]>();

  for (let idx = 0; idx < taskList.length; idx++) {
    const candidate = taskList[idx];
    if (!candidate || !candidate.id) continue;

    // Check 1: Exact ID duplicate
    if (taskById.has(candidate.id)) {
      const existingIdx = taskById.get(candidate.id)!;
      cleanTasks[existingIdx] = mergeDuplicateTasks(cleanTasks[existingIdx], candidate);
      if (cleanTasks[existingIdx].id !== candidate.id) {
        removedTaskIds.push(candidate.id);
      }
      continue;
    }

    // Check 1b: Ancestor of a previously generated '-dup-' clone
    const rootId = candidate.id.split('-dup-')[0];
    if (candidate.id !== rootId && taskById.has(rootId)) {
      const existingIdx = taskById.get(rootId)!;
      cleanTasks[existingIdx] = mergeDuplicateTasks(cleanTasks[existingIdx], candidate);
      removedTaskIds.push(candidate.id);
      continue;
    }

    // Check 2: Core external event ID duplicate (e.g. from Outlook / Google Calendar / ICS)
    const coreEventId = getCoreExternalEventId(candidate.externalEventId);
    if (coreEventId && taskByCoreEventId.has(coreEventId)) {
      const existingIdx = taskByCoreEventId.get(coreEventId)!;
      cleanTasks[existingIdx] = mergeDuplicateTasks(cleanTasks[existingIdx], candidate);
      removedTaskIds.push(candidate.id);
      continue;
    }

    // Check 3: Semantic fingerprint (same board + same title + same start/end minute)
    const semanticKey = getSemanticTaskFingerprint(candidate);
    if (taskBySemanticKey.has(semanticKey)) {
      const existingIdx = taskBySemanticKey.get(semanticKey)!;
      cleanTasks[existingIdx] = mergeDuplicateTasks(cleanTasks[existingIdx], candidate);
      removedTaskIds.push(candidate.id);
      continue;
    }

    // Check 4: Board + Normalized Title proximity match (within 5-minute tolerance window)
    const titleBoardKey = `${(candidate.boardId || 'default').toLowerCase().trim()}::${normalizeTaskTitle(
      candidate.title
    )}`;
    if (taskByTitleBoard.has(titleBoardKey)) {
      const existingCandidates = taskByTitleBoard.get(titleBoardKey)!;
      let matchedIdx: number | null = null;
      for (const eIdx of existingCandidates) {
        const existing = cleanTasks[eIdx];
        if (
          areDatesClose(existing.startDate, candidate.startDate, 5) &&
          areDatesClose(existing.endDate, candidate.endDate, 5)
        ) {
          matchedIdx = eIdx;
          break;
        }
      }

      if (matchedIdx !== null) {
        cleanTasks[matchedIdx] = mergeDuplicateTasks(cleanTasks[matchedIdx], candidate);
        removedTaskIds.push(candidate.id);
        continue;
      }
    }

    // If none matched, it's a unique task
    const newIdx = cleanTasks.length;
    cleanTasks.push(candidate);
    taskById.set(candidate.id, newIdx);
    if (rootId) {
      taskById.set(rootId, newIdx);
    }
    if (coreEventId) {
      taskByCoreEventId.set(coreEventId, newIdx);
    }
    taskBySemanticKey.set(semanticKey, newIdx);

    const list = taskByTitleBoard.get(titleBoardKey) || [];
    list.push(newIdx);
    taskByTitleBoard.set(titleBoardKey, list);
  }

  const cleanIdSet = new Set(cleanTasks.map((t) => t.id));
  const safeRemovedTaskIds = Array.from(
    new Set(removedTaskIds.filter((id) => Boolean(id) && !cleanIdSet.has(id)))
  );
  return { cleanTasks, removedTaskIds: safeRemovedTaskIds };
}

/**
 * Deduplicates incoming external calendar events before upserting into the task list.
 */
export function deduplicateExternalEvents(
  events: ExternalCalendarEvent[]
): ExternalCalendarEvent[] {
  if (!Array.isArray(events) || events.length === 0) return [];
  const seenKeys = new Set<string>();
  const result: ExternalCalendarEvent[] = [];

  for (const ev of events) {
    if (!ev) continue;
    const coreId = getCoreExternalEventId(ev.externalEventId);
    const normTitle = normalizeTaskTitle(ev.title);
    const startMs = ev.startDate ? Math.round(new Date(ev.startDate).getTime() / 60000) : 0;
    const endMs = ev.endDate ? Math.round(new Date(ev.endDate).getTime() / 60000) : 0;
    const boardKey = (ev.targetBoardId || 'default').toLowerCase().trim();

    const primaryKey = coreId ? `${ev.source}::${coreId}` : '';
    const semanticKey = `${boardKey}::${normTitle}::${startMs}::${endMs}`;

    if (primaryKey && seenKeys.has(primaryKey)) {
      continue;
    }
    if (seenKeys.has(semanticKey)) {
      continue;
    }

    if (primaryKey) seenKeys.add(primaryKey);
    seenKeys.add(semanticKey);
    result.push(ev);
  }

  return result;
}
