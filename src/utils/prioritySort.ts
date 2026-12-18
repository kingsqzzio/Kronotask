import { TaskItem, CustomPriorityDefinition, TaskStatus, QuadrantConfig, DEFAULT_QUADRANT_CONFIG } from '../types';
import { calculateTimeLevel } from './timeColor';

export interface TaskStatusMismatch {
  isMismatched: boolean;
  suggestedStatus: TaskStatus;
  suggestedStatusLabel: string;
  badgeLabel: string;
  badgeColor: string;
  reason: string;
  urgencyLevel: 'critical' | 'high' | 'medium';
}

/**
 * Distinct task grouping interface and helpers for counting unique tasks in quadrants
 * rather than counting recurring repetitions multiple times.
 */
export function getDistinctTaskKey(task: TaskItem): string {
  if (task.recurrenceSeriesId) {
    return `series:${task.recurrenceSeriesId}`;
  }
  const normTitle = (task.title || '').trim().toLowerCase();
  return normTitle ? `title:${normTitle}` : `id:${task.id}`;
}

export interface DistinctTaskStats {
  distinctCount: number;
  totalCount: number;
  distinctTasks: TaskItem[];
}

export function getDistinctTasksCount(tasks: TaskItem[]): DistinctTaskStats {
  const seen = new Set<string>();
  const distinctTasks: TaskItem[] = [];

  for (const t of tasks) {
    if (!t) continue;
    const key = getDistinctTaskKey(t);
    if (!seen.has(key)) {
      seen.add(key);
      distinctTasks.push(t);
    }
  }

  return {
    distinctCount: distinctTasks.length,
    totalCount: tasks.length,
    distinctTasks,
  };
}

/**
 * Task status is now purely date-driven (active vs completed).
 * detectTaskStatusMismatch is kept for backward compatibility and always returns false.
 */
export function detectTaskStatusMismatch(
  task: TaskItem,
  _now: number = Date.now()
): TaskStatusMismatch {
  return {
    isMismatched: false,
    suggestedStatus: task.status,
    suggestedStatusLabel: task.status === 'done' ? 'Completada' : 'Activa',
    badgeLabel: '',
    badgeColor: '',
    reason: '',
    urgencyLevel: 'medium',
  };
}

export interface TaskUrgencyDetails {
  percentElapsed: number;
  effectiveUrgency: number;
  urgencyCategory: 'high' | 'medium' | 'low';
  priorityLevelNum: number;
  priorityCategory: 'high' | 'medium' | 'low';
  score: number;
  quadrantNumber: number;
  mismatch: TaskStatusMismatch;
  targetHours: number;
  criticidad: number;
  isQ6DirectToQ2Alert: boolean;
  isOverdue: boolean;
  hoursOverdue: number;
}

/**
 * Returns the timestamp for the end of the next Sunday (23:59:59.999).
 * If today is Sunday, it returns the end of today.
 */
export function getNextSundayEnd(nowMs: number = Date.now()): number {
  const date = new Date(nowMs);
  const day = date.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const daysUntilSunday = day === 0 ? 0 : 7 - day;
  const sunday = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + daysUntilSunday,
    23,
    59,
    59,
    999
  );
  return sunday.getTime();
}

/**
 * Direct Quadrant calculation (1 to 9) using customizable thresholds in QuadrantConfig.
 * Purely driven by start date, end date, and current time.
 */
export function getQuadrantForTask(
  task: TaskItem,
  nowMs: number = Date.now(),
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): number {
  if (task.status === 'done') return 9;

  const startMs = new Date(task.startDate).getTime();
  const endMs = new Date(task.endDate).getTime();
  const nextSundayEnd = getNextSundayEnd(nowMs);

  // Started status is strictly determined by start date vs now (no artificial states)
  const isStarted = !isNaN(startMs) && nowMs >= startMs;
  const isOverdue = !isNaN(endMs) && nowMs >= endMs;

  // 1. Q1: Exclusivo para actividades vencidas y en proceso (aquellas cuya fecha/hora de inicio ya hayan pasado)
  if (isOverdue || isStarted) {
    return 1;
  }

  // 2. Tareas pendientes que aún NO han iniciado (startMs > nowMs):
  // Q2: Tareas que inician en menos de config.q1Days (umbral configurable de inicio inminente, ej. < 3d o < 1d)
  const q2HorizonMs = (config.q1Days || 3) * 24 * 60 * 60 * 1000;
  const q2End = nowMs + q2HorizonMs;

  // Q3: Tareas que inician desde el fin de Q2 hasta el final de la semana (o días fijos configurados)
  const q3End = config.q2UseNextSunday
    ? nextSundayEnd
    : nowMs + (config.q2CustomDays || 7) * 24 * 60 * 60 * 1000;

  // Q4: Siguiente horizonte de inicio (ej. +15d post domingo o días fijos)
  const q4End = config.q2UseNextSunday
    ? nextSundayEnd + (config.q3DaysPostSunday || 15) * 24 * 60 * 60 * 1000
    : nowMs + (config.q3DaysPostSunday || 15) * 24 * 60 * 60 * 1000;

  // Q5: Horizonte de mediano plazo (ej. +30d)
  const q5End = config.q2UseNextSunday
    ? nextSundayEnd + (config.q4DaysPostSunday || 30) * 24 * 60 * 60 * 1000
    : nowMs + (config.q4DaysPostSunday || 30) * 24 * 60 * 60 * 1000;

  // Q6 a Q9: Planificación intermedia y a largo plazo
  const msInQ7 = (config.q7DaysPostSunday || 15) * 24 * 60 * 60 * 1000;
  const msInQ8 = (config.q8DaysPostSunday || 30) * 24 * 60 * 60 * 1000;

  const q6End = config.q6UseNextSunday
    ? nextSundayEnd + (config.q6CustomDays || 7) * 24 * 60 * 60 * 1000
    : nowMs + (config.q6CustomDays || 7) * 24 * 60 * 60 * 1000;

  const q7End = config.q6UseNextSunday
    ? nextSundayEnd + msInQ7
    : nowMs + msInQ7;

  const q8End = config.q6UseNextSunday
    ? nextSundayEnd + msInQ8
    : nowMs + msInQ8;

  const effectiveTaskStart = !isNaN(startMs) ? startMs : endMs;

  if (effectiveTaskStart <= q2End) return 2;
  if (effectiveTaskStart <= Math.max(q2End, q3End)) return 3;
  if (effectiveTaskStart <= Math.max(q3End, q4End)) return 4;
  if (effectiveTaskStart <= Math.max(q4End, q5End)) return 5;
  if (effectiveTaskStart <= Math.max(q5End, q6End)) return 6;
  if (effectiveTaskStart <= Math.max(q6End, q7End)) return 7;
  if (effectiveTaskStart <= Math.max(q7End, q8End)) return 8;
  return 9;
}

export interface QuadrantColorStyle {
  borderLeft: string;
  borderColor: string;
  bgLight: string;
  badgeBg: string;
  badgeText: string;
  accentText: string;
  hoverBg: string;
}

export function getQuadrantStyle(quadrantNumber: number): QuadrantColorStyle {
  switch (quadrantNumber) {
    case 1:
      return {
        borderLeft: 'border-l-rose-600',
        borderColor: 'border-rose-300',
        bgLight: 'bg-rose-50/95',
        hoverBg: 'hover:bg-rose-100/90',
        badgeBg: 'bg-rose-600',
        badgeText: 'text-white',
        accentText: 'text-rose-700',
      };
    case 2:
      return {
        borderLeft: 'border-l-amber-600',
        borderColor: 'border-amber-300',
        bgLight: 'bg-amber-50/95',
        hoverBg: 'hover:bg-amber-100/90',
        badgeBg: 'bg-amber-600',
        badgeText: 'text-white',
        accentText: 'text-amber-700',
      };
    case 3:
      return {
        borderLeft: 'border-l-blue-600',
        borderColor: 'border-blue-300',
        bgLight: 'bg-blue-50/95',
        hoverBg: 'hover:bg-blue-100/90',
        badgeBg: 'bg-blue-600',
        badgeText: 'text-white',
        accentText: 'text-blue-700',
      };
    case 4:
      return {
        borderLeft: 'border-l-orange-500',
        borderColor: 'border-orange-300',
        bgLight: 'bg-orange-50/95',
        hoverBg: 'hover:bg-orange-100/90',
        badgeBg: 'bg-orange-500',
        badgeText: 'text-white',
        accentText: 'text-orange-700',
      };
    case 5:
      return {
        borderLeft: 'border-l-yellow-500',
        borderColor: 'border-yellow-300',
        bgLight: 'bg-yellow-50/95',
        hoverBg: 'hover:bg-yellow-100/90',
        badgeBg: 'bg-yellow-500',
        badgeText: 'text-white',
        accentText: 'text-yellow-800',
      };
    case 6:
      return {
        borderLeft: 'border-l-sky-500',
        borderColor: 'border-sky-300',
        bgLight: 'bg-sky-50/95',
        hoverBg: 'hover:bg-sky-100/90',
        badgeBg: 'bg-sky-600',
        badgeText: 'text-white',
        accentText: 'text-sky-700',
      };
    case 7:
      return {
        borderLeft: 'border-l-stone-600',
        borderColor: 'border-stone-300',
        bgLight: 'bg-stone-100/95',
        hoverBg: 'hover:bg-stone-200/90',
        badgeBg: 'bg-stone-700',
        badgeText: 'text-white',
        accentText: 'text-stone-700',
      };
    case 8:
      return {
        borderLeft: 'border-l-slate-500',
        borderColor: 'border-slate-300',
        bgLight: 'bg-slate-50/95',
        hoverBg: 'hover:bg-slate-100/90',
        badgeBg: 'bg-slate-600',
        badgeText: 'text-white',
        accentText: 'text-slate-700',
      };
    case 9:
    default:
      return {
        borderLeft: 'border-l-slate-400',
        borderColor: 'border-slate-200',
        bgLight: 'bg-slate-50/80',
        hoverBg: 'hover:bg-slate-100/80',
        badgeBg: 'bg-slate-400',
        badgeText: 'text-white',
        accentText: 'text-slate-600',
      };
  }
}

/**
 * Calculates complete urgency and importance details for a task
 */
export function calculateTaskUrgencyInfo(
  task: TaskItem,
  allPriorities?: CustomPriorityDefinition[],
  now: number = Date.now(),
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): TaskUrgencyDetails {
  const isDone = task.status === 'done';
  const timeCalc = calculateTimeLevel(task.startDate, task.endDate, now, isDone);
  const percentElapsed = isNaN(timeCalc.percentElapsed) ? 0 : timeCalc.percentElapsed;

  const startMs = new Date(task.startDate).getTime();
  const endMs = new Date(task.endDate).getTime();
  const nextSundayEnd = getNextSundayEnd(now);

  const isStarted = !isDone && !isNaN(startMs) && now >= startMs;

  const mismatch = detectTaskStatusMismatch(task, now);

  // Criticidad (1 a 5)
  let criticidad = 2; // Default Media
  const taskPriorityStr = (task.priority || 'media').toLowerCase();
  const matched = allPriorities?.find(
    (p) =>
      p.id?.toLowerCase() === taskPriorityStr ||
      p.name?.toLowerCase() === taskPriorityStr
  );

  if (matched && typeof matched.level === 'number' && !isNaN(matched.level)) {
    criticidad = matched.level;
  } else {
    const norm = taskPriorityStr.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (norm.includes('critica') || norm.includes('critical') || norm === '5') criticidad = 5;
    else if (norm.includes('urgente') || norm.includes('urgent') || norm === '4') criticidad = 4;
    else if (norm.includes('alta') || norm.includes('high') || norm === '3') criticidad = 3;
    else if (norm.includes('baja') || norm.includes('low') || norm === '1') criticidad = 1;
    else criticidad = 2;
  }

  const quadrantNumber = getQuadrantForTask(task, now, config);

  // Target hours / remaining hours calculation
  // En Q1 (vencidas y en proceso), el tiempo objetivo es hasta la fecha límite de entrega (endMs)
  // En cuadrantes ordenados por inicio (Q2 a Q9), el tiempo objetivo es hasta la fecha de inicio (startMs)
  const targetHours = quadrantNumber === 1
    ? (endMs - now) / (1000 * 60 * 60)
    : (startMs - now) / (1000 * 60 * 60);

  const isOverdue = now >= endMs && !isDone;
  const hoursOverdue = isOverdue ? (now - endMs) / (1000 * 60 * 60) : 0;

  // Formula exact mathematical calculation
  let rawScore = 0;
  if (isDone) {
    rawScore = 0;
  } else if (targetHours >= 0) {
    rawScore = criticidad / (targetHours + 1);
  } else {
    const hoursOverdueAbs = Math.abs(targetHours);
    rawScore = 100 + criticidad * hoursOverdueAbs;
  }

  const score = Math.round(rawScore * 100) / 100;

  // Q6 alert condition
  const q6End = config.q6UseNextSunday ? nextSundayEnd : now + (config.q6CustomDays || 7) * 24 * 60 * 60 * 1000;
  const isQ6DirectToQ2Alert =
    !isStarted && startMs <= q6End && endMs <= nextSundayEnd;

  let urgencyCategory: 'high' | 'medium' | 'low' = 'low';
  if (quadrantNumber <= 3) urgencyCategory = 'high';
  else if (quadrantNumber <= 6) urgencyCategory = 'medium';
  else urgencyCategory = 'low';

  let priorityCategory: 'high' | 'medium' | 'low' = 'medium';
  if (criticidad >= 4) priorityCategory = 'high';
  else if (criticidad >= 2) priorityCategory = 'medium';
  else priorityCategory = 'low';

  return {
    percentElapsed,
    effectiveUrgency: score,
    urgencyCategory,
    priorityLevelNum: criticidad,
    priorityCategory,
    score,
    quadrantNumber,
    mismatch,
    targetHours: Math.max(0, targetHours),
    criticidad,
    isQ6DirectToQ2Alert,
    isOverdue,
    hoursOverdue,
  };
}

/**
 * Calculates the exact Relative Priority Score for a task.
 */
export function getTaskPriorityScore(
  task: TaskItem,
  allPriorities?: CustomPriorityDefinition[],
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): number {
  return calculateTaskUrgencyInfo(task, allPriorities, Date.now(), config).score;
}

/**
 * Primary sort: Closest End Date
 */
export function sortTasksByDeadlineAndPriority(
  tasks: TaskItem[],
  allPriorities?: CustomPriorityDefinition[],
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): TaskItem[] {
  return [...tasks].sort((a, b) => {
    const endA = new Date(a.endDate).getTime();
    const endB = new Date(b.endDate).getTime();

    if (endA !== endB) {
      return endA - endB;
    }

    const scoreA = getTaskPriorityScore(a, allPriorities, config);
    const scoreB = getTaskPriorityScore(b, allPriorities, config);
    return scoreB - scoreA;
  });
}

/**
 * Sorts tasks within quadrants
 */
export function sortTasksByPriorityAndUrgency(
  tasks: TaskItem[],
  allPriorities?: CustomPriorityDefinition[],
  now: number = Date.now(),
  config: QuadrantConfig = DEFAULT_QUADRANT_CONFIG
): TaskItem[] {
  const mapped = tasks.map((t) => ({
    task: t,
    info: calculateTaskUrgencyInfo(t, allPriorities, now, config),
  }));

  mapped.sort((a, b) => {
    // 1. Regla especial Q6
    if (a.info.quadrantNumber === 6 && b.info.quadrantNumber === 6) {
      if (a.info.isQ6DirectToQ2Alert && !b.info.isQ6DirectToQ2Alert) return -1;
      if (!a.info.isQ6DirectToQ2Alert && b.info.isQ6DirectToQ2Alert) return 1;
    }

    // 2. Mayor puntuación primero
    if (b.info.score !== a.info.score) {
      return b.info.score - a.info.score;
    }

    // 3. Desempate por fecha fin
    const endMsA = new Date(a.task.endDate).getTime();
    const endMsB = new Date(b.task.endDate).getTime();
    return endMsA - endMsB;
  });

  return mapped.map((item) => item.task);
}


