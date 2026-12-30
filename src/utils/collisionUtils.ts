import { TaskItem, Board } from '../types';

export const COLLISION_MIN_TASKS = 4; // Más de 3 tareas (> 3)
export const COLLISION_WINDOW_MS = 2 * 60 * 60 * 1000; // Espacio de 2 horas
const MIN_WINDOW_OVERLAP_MS = 5 * 60 * 1000; // Solapamiento mínimo de 5 min para tareas iniciadas antes de la ventana

export const isEventType = (item: { type?: string }): boolean => {
  const t = (item.type || '').toLowerCase().trim();
  return t === 'evento' || t === 'event';
};

export interface TaskCollision {
  id: string; // sorted task IDs joined by '___'
  tasks: TaskItem[]; // 4 or more tasks coinciding in the 2-hour window
  taskA: TaskItem; // First task in chronological order
  taskB: TaskItem; // Last task in chronological order (candidate for auto-reschedule)
  boards: (Board | undefined)[];
  isInterBoard: boolean;
  windowStart: Date;
  windowEnd: Date;
  overlapStart: Date;
  overlapEnd: Date;
  overlapMinutes: number;
  suggestedMoveAfterMs: number;
  isAccepted: boolean;
}

export const getCollisionClusterKey = (ids: string[]): string => {
  return [...ids].sort().join('___');
};

export const getCollisionPairKey = (idA: string, idB: string): string => {
  return [idA, idB].sort().join('___');
};

interface NormalizedTaskWindow {
  task: TaskItem;
  startMs: number;
  endMs: number;
}

function findMaximalCollisionClusters(tasks: TaskItem[]): {
  tasks: TaskItem[];
  windowStartMs: number;
  windowEndMs: number;
  overlapStartMs: number;
  overlapEndMs: number;
  suggestedMoveAfterMs: number;
}[] {
  const normalized: NormalizedTaskWindow[] = [];

  for (const t of tasks) {
    if (t.status === 'done') continue;
    const startMs = new Date(t.startDate).getTime();
    const rawEndMs = new Date(t.endDate).getTime();
    if (isNaN(startMs) || isNaN(rawEndMs)) continue;
    const endMs = Math.max(rawEndMs, startMs + 60 * 1000);
    normalized.push({ task: t, startMs, endMs });
  }

  if (normalized.length < COLLISION_MIN_TASKS) {
    return [];
  }

  normalized.sort((a, b) => a.startMs - b.startMs || a.task.id.localeCompare(b.task.id));

  // Evaluate a 2-hour sliding window anchored at each distinct task startMs.
  // A task coincides in [W, W + 2h) if:
  //   1. It starts inside [W, W + 2h), OR
  //   2. It started before W and remains active at least 5 minutes into [W, W + 2h).
  const candidateAnchors = Array.from(new Set(normalized.map((n) => n.startMs))).sort((a, b) => a - b);

  interface RawCluster {
    items: NormalizedTaskWindow[];
    idSet: Set<string>;
    key: string;
    windowStartMs: number;
    windowEndMs: number;
  }

  const rawByKey = new Map<string, RawCluster>();
  let activePrior: NormalizedTaskWindow[] = [];
  let startCursor = 0;
  let endCursor = 0;

  for (const anchorMs of candidateAnchors) {
    const windowEndMs = anchorMs + COLLISION_WINDOW_MS;

    // Move tasks that started before this anchorMs into activePrior
    while (startCursor < normalized.length && normalized[startCursor].startMs < anchorMs) {
      if (normalized[startCursor].endMs >= anchorMs + MIN_WINDOW_OVERLAP_MS) {
        activePrior.push(normalized[startCursor]);
      }
      startCursor++;
    }
    // Prune tasks that no longer reach MIN_WINDOW_OVERLAP_MS past anchorMs
    if (activePrior.length > 0) {
      activePrior = activePrior.filter((item) => item.endMs >= anchorMs + MIN_WINDOW_OVERLAP_MS);
    }

    // Advance endCursor to include all tasks starting before windowEndMs
    while (endCursor < normalized.length && normalized[endCursor].startMs < windowEndMs) {
      endCursor++;
    }

    // Tasks starting inside [anchorMs, windowEndMs) are normalized[startCursor .. endCursor - 1]
    const matching = [...activePrior, ...normalized.slice(startCursor, endCursor)];

    if (matching.length >= COLLISION_MIN_TASKS) {
      const key = getCollisionClusterKey(matching.map((m) => m.task.id));
      if (!rawByKey.has(key)) {
        rawByKey.set(key, {
          items: matching,
          idSet: new Set(matching.map((m) => m.task.id)),
          key,
          windowStartMs: anchorMs,
          windowEndMs,
        });
      }
    }
  }

  // Prune strict subsets so a 5-task collision doesn't emit redundant 4-task subsets
  const allRaw = Array.from(rawByKey.values()).sort(
    (a, b) => b.items.length - a.items.length || a.windowStartMs - b.windowStartMs
  );

  const maximal: RawCluster[] = [];
  for (const candidate of allRaw) {
    const isSubsetOfExisting = maximal.some((existing) => {
      if (existing.items.length <= candidate.items.length) return false;
      for (const id of candidate.idSet) {
        if (!existing.idSet.has(id)) return false;
      }
      return true;
    });
    if (!isSubsetOfExisting) {
      maximal.push(candidate);
    }
  }

  maximal.sort((a, b) => a.windowStartMs - b.windowStartMs);

  return maximal.map((cluster) => {
    const items = cluster.items;
    const maxStart = Math.max(...items.map((i) => i.startMs));
    const minEnd = Math.min(...items.map((i) => i.endMs));
    const overlapStartMs = minEnd > maxStart ? maxStart : cluster.windowStartMs;
    const overlapEndMs = minEnd > maxStart ? minEnd : cluster.windowEndMs;

    // To clear taskB (last item) out of this 2h window, move it past both:
    //   - the 2-hour window end (+15m buffer)
    //   - the earliest end of the remaining tasks in the cluster (+15m buffer)
    const remainingItems = items.slice(0, -1);
    const earliestRemainingEndMs =
      remainingItems.length > 0
        ? Math.min(...remainingItems.map((i) => i.endMs))
        : cluster.windowEndMs;

    const bufferMs = 15 * 60 * 1000;
    const suggestedMoveAfterMs = Math.max(
      cluster.windowEndMs + bufferMs,
      earliestRemainingEndMs + bufferMs
    );

    return {
      tasks: items.map((i) => i.task),
      windowStartMs: cluster.windowStartMs,
      windowEndMs: cluster.windowEndMs,
      overlapStartMs,
      overlapEndMs,
      suggestedMoveAfterMs,
    };
  });
}

/**
 * Detects collisions when MORE than 3 active tasks (4+) coincide within a 2-hour window.
 */
export function detectCollisions(
  tasks: TaskItem[],
  boards: Board[],
  acceptedCollisionKeys: string[] = []
): TaskCollision[] {
  const acceptedSet = new Set(acceptedCollisionKeys);
  const clusters = findMaximalCollisionClusters(tasks);

  return clusters.map((cluster) => {
    const clusterKey = getCollisionClusterKey(cluster.tasks.map((t) => t.id));
    const boardList = cluster.tasks.map((t) => boards.find((b) => b.id === t.boardId));
    const distinctBoards = new Set(cluster.tasks.map((t) => t.boardId || 'board-work'));
    const overlapMinutes = Math.max(
      1,
      Math.round((cluster.overlapEndMs - cluster.overlapStartMs) / (1000 * 60))
    );

    return {
      id: clusterKey,
      tasks: cluster.tasks,
      taskA: cluster.tasks[0],
      taskB: cluster.tasks[cluster.tasks.length - 1],
      boards: boardList,
      isInterBoard: distinctBoards.size > 1,
      windowStart: new Date(cluster.windowStartMs),
      windowEnd: new Date(cluster.windowEndMs),
      overlapStart: new Date(cluster.overlapStartMs),
      overlapEnd: new Date(cluster.overlapEndMs),
      overlapMinutes,
      suggestedMoveAfterMs: cluster.suggestedMoveAfterMs,
      isAccepted: acceptedSet.has(clusterKey),
    };
  });
}

/**
 * Checks if a proposed task time window triggers a 2-hour collision (> 3 tasks coinciding).
 */
export function checkTaskCollisionWithExisting(
  currentTaskId: string | undefined,
  currentType: string,
  startIso: string,
  endIso: string,
  allTasks: TaskItem[],
  boards: Board[],
  acceptedKeys: string[] = []
): {
  collides: boolean;
  totalTasksInWindow: number;
  suggestedMoveAfterMs?: number;
  collidingTasks: { task: TaskItem; board?: Board; pairKey: string; isAccepted: boolean; isEvent: boolean }[];
} {
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();

  if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
    return { collides: false, totalTasksInWindow: 0, collidingTasks: [] };
  }

  const targetId = currentTaskId || '__draft__';
  const syntheticTask: TaskItem = {
    id: targetId,
    boardId: '',
    title: '',
    description: '',
    status: 'todo',
    startDate: new Date(startMs).toISOString(),
    endDate: new Date(endMs).toISOString(),
    priority: 'media',
    type: currentType || 'tarea',
    tags: [],
    attachments: [],
    comments: [],
    reminders: [],
    createdAt: '',
    updatedAt: '',
  };

  const simulatedTasks = [
    ...allTasks.filter((t) => t.id !== currentTaskId && t.status !== 'done'),
    syntheticTask,
  ];

  const clusters = detectCollisions(simulatedTasks, boards, acceptedKeys).filter((c) =>
    c.tasks.some((t) => t.id === targetId)
  );

  if (clusters.length === 0) {
    return { collides: false, totalTasksInWindow: 0, collidingTasks: [] };
  }

  const primaryCluster = clusters[0];
  const seenOtherIds = new Set<string>();
  const colliding: { task: TaskItem; board?: Board; pairKey: string; isAccepted: boolean; isEvent: boolean }[] = [];

  for (const col of clusters) {
    for (const t of col.tasks) {
      if (t.id === targetId || seenOtherIds.has(t.id)) continue;
      seenOtherIds.add(t.id);
      colliding.push({
        task: t,
        board: boards.find((b) => b.id === t.boardId),
        pairKey: col.id,
        isAccepted: col.isAccepted,
        isEvent: isEventType(t),
      });
    }
  }

  return {
    collides: colliding.length > 0,
    totalTasksInWindow: primaryCluster.tasks.length,
    suggestedMoveAfterMs: primaryCluster.suggestedMoveAfterMs,
    collidingTasks: colliding,
  };
}
