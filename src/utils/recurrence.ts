import { RecurrenceRule, RecurrenceUnit, TaskItem } from '../types';

export function addWorkdays(d: Date, workdaysToAdd: number): Date {
  const result = new Date(d);
  let added = 0;
  while (added < workdaysToAdd) {
    result.setDate(result.getDate() + 1);
    const dayOfWeek = result.getDay();
    // 0 = Sunday, 6 = Saturday
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      added++;
    }
  }
  return result;
}

function stepOnceByUnit(d: Date, interval: number, unit: RecurrenceUnit): Date {
  const safeInterval = Math.max(1, interval || 1);
  const result = new Date(d);
  switch (unit) {
    case 'hours':
      result.setHours(result.getHours() + safeInterval);
      return result;
    case 'days':
      result.setDate(result.getDate() + safeInterval);
      return result;
    case 'workdays':
      return addWorkdays(d, safeInterval);
    case 'weeks':
      result.setDate(result.getDate() + safeInterval * 7);
      return result;
    case 'months': {
      const origDay = d.getDate();
      result.setMonth(result.getMonth() + safeInterval);
      // Evitar salto de mes en días como 31 de enero -> fin de febrero
      if (result.getDate() !== origDay) {
        result.setDate(0);
      }
      return result;
    }
    case 'years':
      result.setFullYear(result.getFullYear() + safeInterval);
      return result;
  }
}

export function snapToAllowedWeekDay(d: Date, weekDays: number[], includeStartDay: boolean = true): Date {
  const allowed = new Set(weekDays);
  const candidate = new Date(d);
  if (!includeStartDay) {
    candidate.setDate(candidate.getDate() + 1);
  }
  for (let i = 0; i < 14; i++) {
    if (allowed.has(candidate.getDay())) {
      return candidate;
    }
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate;
}

export function getEffectiveWeekDays(unit: RecurrenceUnit, weekDays?: number[]): number[] | undefined {
  if (!weekDays || weekDays.length === 0) return undefined;
  if (unit === 'workdays') {
    const workdaysOnly = weekDays.filter((d) => d !== 0 && d !== 6);
    return workdaysOnly.length > 0 ? workdaysOnly : undefined;
  }
  return weekDays;
}

export function addRecurrenceInterval(d: Date, interval: number, unit: RecurrenceUnit, weekDays?: number[]): Date {
  const safeInterval = Math.max(1, interval || 1);
  const effectiveWeekDays = getEffectiveWeekDays(unit, weekDays);

  if (!effectiveWeekDays || effectiveWeekDays.length === 0) {
    return stepOnceByUnit(d, safeInterval, unit);
  }

  // En Días o Días Hábiles con días seleccionados:
  // avanza contando únicamente los días elegibles marcados (op1),
  // ej. cada 2 días hábiles en [Lun, Mié, Jue, Vie] desde Vie -> Lun (1), Mié (2).
  if (unit === 'days' || unit === 'workdays') {
    const allowed = new Set(effectiveWeekDays);
    const result = new Date(d);
    let counted = 0;
    for (let step = 0; step < 400 && counted < safeInterval; step++) {
      result.setDate(result.getDate() + 1);
      if (allowed.has(result.getDay())) {
        counted++;
      }
    }
    return result;
  }

  // Caso semanal con días específicos (ej. cada 1 semana en Lun/Mié/Vie, o cada 2 semanas en Lun/Jue)
  if (unit === 'weeks') {
    if (safeInterval === 1) {
      return snapToAllowedWeekDay(d, effectiveWeekDays, false);
    }
    // Orden lunes-primero (Lun=0 .. Dom=6)
    const toMonOrder = (day: number) => (day + 6) % 7;
    const sortedMonOrders = Array.from(new Set(effectiveWeekDays.map(toMonOrder))).sort((a, b) => a - b);
    const currentMonOrder = toMonOrder(d.getDay());
    const nextInSameWeek = sortedMonOrders.find((o) => o > currentMonOrder);

    const result = new Date(d);
    if (nextInSameWeek !== undefined) {
      result.setDate(result.getDate() + (nextInSameWeek - currentMonOrder));
    } else {
      const daysToAdd = safeInterval * 7 - currentMonOrder + sortedMonOrders[0];
      result.setDate(result.getDate() + daysToAdd);
    }
    return result;
  }

  // Para Horas, Meses o Años con filtro de días específicos:
  // avanza la unidad solicitada y ajusta al siguiente día permitido si cae fuera.
  const stepped = stepOnceByUnit(d, safeInterval, unit);
  if (effectiveWeekDays.includes(stepped.getDay())) {
    return stepped;
  }
  return snapToAllowedWeekDay(stepped, effectiveWeekDays, true);
}

export function calculateNextOccurrence(
  currentStart: string,
  currentEnd: string,
  recurrence: RecurrenceRule
): { nextStart: string; nextEnd: string } {
  const start = new Date(currentStart);
  const end = new Date(currentEnd);
  const durationMs = Math.max(1000 * 60 * 30, end.getTime() - start.getTime());

  const nextStart = addRecurrenceInterval(start, recurrence.interval, recurrence.unit, recurrence.weekDays);
  const nextEnd = new Date(nextStart.getTime() + durationMs);

  return {
    nextStart: nextStart.toISOString(),
    nextEnd: nextEnd.toISOString(),
  };
}

export interface OccurrenceDateRange {
  startDate: string;
  endDate: string;
  index: number;
}

/**
 * Calcula todas las ocurrencias de una periodicidad desde la fecha de inicio hasta el límite establecido
 * (fecha fin de periodicidad o número de repeticiones).
 */
export function calculateAllOccurrences(
  startDateIso: string,
  endDateIso: string,
  recurrence: RecurrenceRule,
  maxCap: number = 90
): OccurrenceDateRange[] {
  if (!recurrence || !recurrence.enabled) {
    return [{ startDate: startDateIso, endDate: endDateIso, index: 1 }];
  }

  const start = new Date(startDateIso);
  const end = new Date(endDateIso);
  const durationMs = Math.max(1000 * 60 * 30, end.getTime() - start.getTime());
  const interval = Math.max(1, recurrence.interval || 1);
  const unit = recurrence.unit || 'days';
  const effectiveWeekDays = getEffectiveWeekDays(unit, recurrence.weekDays);
  const hasWeekDays = Boolean(effectiveWeekDays && effectiveWeekDays.length > 0);

  // Determinar condición de fin
  const endCondition = recurrence.endCondition || (recurrence.repeatCount ? 'count' : recurrence.repeatUntilDate ? 'until_date' : 'until_date');

  let untilTimeMs: number | null = null;
  if (endCondition === 'until_date') {
    if (recurrence.repeatUntilDate) {
      untilTimeMs = new Date(recurrence.repeatUntilDate).getTime();
    } else {
      // Si la fecha de fin de la tarea es mayor que el primer intervalo, usar esa fecha como límite
      const firstCycleNextMs = addRecurrenceInterval(start, interval, unit, effectiveWeekDays).getTime();
      if (end.getTime() > firstCycleNextMs) {
        untilTimeMs = end.getTime();
      } else {
        // Por defecto hasta 3 meses en el futuro
        const defaultUntil = new Date(start);
        defaultUntil.setMonth(defaultUntil.getMonth() + 3);
        untilTimeMs = defaultUntil.getTime();
      }
    }
  }

  // Si hay filtro de días específicos y la fecha de inicio no coincide con ninguno,
  // alinear la primera ocurrencia al primer día permitido dentro del límite (si cabe)
  let firstStart = new Date(start);
  if (hasWeekDays && !effectiveWeekDays!.includes(firstStart.getDay())) {
    const snapped = snapToAllowedWeekDay(firstStart, effectiveWeekDays!, true);
    if (untilTimeMs === null || snapped.getTime() <= untilTimeMs) {
      firstStart = snapped;
    }
  }
  const firstEnd = new Date(firstStart.getTime() + durationMs);

  const occurrences: OccurrenceDateRange[] = [
    {
      startDate: firstStart.toISOString(),
      endDate: firstEnd.toISOString(),
      index: 1,
    },
  ];

  let currentStart = new Date(firstStart);
  let currentIndex = 1;

  // Determinar número máximo de ocurrencias según la condición activa
  let maxCount = maxCap;
  if (endCondition === 'count') {
    maxCount = Math.min(Math.max(1, recurrence.repeatCount || 1), maxCap);
  } else if (endCondition === 'never') {
    maxCount = Math.min(12, maxCap);
  }

  while (currentIndex < maxCount) {
    const nextStart = addRecurrenceInterval(currentStart, interval, unit, recurrence.weekDays);
    const nextEnd = new Date(nextStart.getTime() + durationMs);

    if (untilTimeMs !== null && nextStart.getTime() > untilTimeMs) {
      break;
    }

    currentIndex++;
    occurrences.push({
      startDate: nextStart.toISOString(),
      endDate: nextEnd.toISOString(),
      index: currentIndex,
    });

    currentStart = nextStart;
  }

  return occurrences;
}

/**
 * Genera el conjunto de tareas completas correspondientes a la serie periódica
 */
export function generateRecurringTaskSeries(
  baseTask: TaskItem,
  options?: { seriesId?: string }
): TaskItem[] {
  if (!baseTask.recurrence || !baseTask.recurrence.enabled) {
    return [baseTask];
  }

  const seriesId = options?.seriesId || baseTask.recurrenceSeriesId || `series-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const occurrences = calculateAllOccurrences(baseTask.startDate, baseTask.endDate, baseTask.recurrence);
  const total = occurrences.length;
  const baseTaskIndex = baseTask.recurrenceIndex || 1;

  const usedIds = new Set<string>();

  return occurrences.map((occ, idx) => {
    const cycleNum = occ.index;
    const isBaseOccurrence = cycleNum === baseTaskIndex || (idx === 0 && !baseTask.recurrenceIndex);

    let taskId: string;
    if (isBaseOccurrence) {
      taskId = baseTask.id;
    } else {
      taskId = `task-${seriesId}-${cycleNum}`;
      if (taskId === baseTask.id || usedIds.has(taskId)) {
        taskId = `task-${seriesId}-${cycleNum}-${idx}`;
      }
    }

    usedIds.add(taskId);

    const cycleTask: TaskItem = {
      ...baseTask,
      id: taskId,
      title: baseTask.title,
      status: isBaseOccurrence ? baseTask.status : 'todo',
      startDate: occ.startDate,
      endDate: occ.endDate,
      completedAt: isBaseOccurrence ? baseTask.completedAt : null,
      recurrence: {
        ...baseTask.recurrence!,
        repeatCount: total,
      },
      recurrenceSeriesId: seriesId,
      recurrenceIndex: cycleNum,
      recurrenceTotal: total,
      createdAt: isBaseOccurrence ? baseTask.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    if (!isBaseOccurrence) {
      delete cycleTask.externalSource;
      delete cycleTask.externalEventId;
      delete cycleTask.externalCalendarId;
      delete cycleTask.externalCalendarName;
      delete cycleTask.lastSyncedAt;
    }

    return cycleTask;
  });
}

export function createFollowUpPeriodicRule(): RecurrenceRule {
  return {
    enabled: true,
    interval: 3,
    unit: 'workdays',
    endCondition: 'count',
    repeatCount: 6,
    generateInstances: true,
  };
}

export function expandTaskToFollowUpPeriodicSeries(
  baseTask: TaskItem,
  options?: { seriesId?: string; durationHours?: number }
): TaskItem[] {
  const existingTags = Array.isArray(baseTask.tags) ? [...baseTask.tags] : [];
  if (!existingTags.some((t) => t.toLowerCase() === 'seguimiento')) {
    existingTags.push('Seguimiento');
  }
  const durationHours = options?.durationHours ?? 2;
  const startMs = new Date(baseTask.startDate).getTime();
  const normalizedEndDate = !isNaN(startMs)
    ? new Date(startMs + durationHours * 60 * 60 * 1000).toISOString()
    : baseTask.endDate;
  const enrichedTask: TaskItem = {
    ...baseTask,
    endDate: normalizedEndDate,
    tags: existingTags,
    recurrence: createFollowUpPeriodicRule(),
  };
  return generateRecurringTaskSeries(enrichedTask, options);
}

export function isCalendarFollowUpSeries(allTasks: TaskItem[], task: TaskItem): boolean {
  if (!task) return false;
  const seriesTasks = task.recurrenceSeriesId
    ? allTasks.filter((t) => t.recurrenceSeriesId === task.recurrenceSeriesId)
    : [task];
  const hasIcsAnchor = seriesTasks.some((t) => t.externalSource === 'ics');
  if (!hasIcsAnchor) return false;
  const hasFollowUpTag = seriesTasks.some(
    (t) => Array.isArray(t.tags) && t.tags.some((tag) => tag.toLowerCase() === 'seguimiento')
  );
  const hasFollowUpTitle = seriesTasks.some((t) =>
    /^🚩\uFE0F?/u.test((t.title || '').replace(/^[\s\u200B\uFEFF]+/, ''))
  );
  const isWorkdayFollowUpRule =
    task.recurrence?.enabled === true &&
    task.recurrence.unit === 'workdays' &&
    task.recurrence.interval === 3;
  return hasFollowUpTag || hasFollowUpTitle || isWorkdayFollowUpRule;
}

export type RecurrenceCompletionAction =
  | { type: 'continue' }
  | { type: 'extend'; extraCycles: number }
  | { type: 'finish' };

/**
 * Obtiene las tareas futuras pendientes (no completadas) de la misma serie posteriores a `currentTask`.
 */
export function getFuturePendingSeriesTasks(allTasks: TaskItem[], currentTask: TaskItem): TaskItem[] {
  if (!currentTask.recurrenceSeriesId) return [];
  const currentIdx = currentTask.recurrenceIndex || 0;
  const currentStartMs = new Date(currentTask.startDate).getTime();

  return allTasks.filter((t) => {
    if (t.recurrenceSeriesId !== currentTask.recurrenceSeriesId) return false;
    if (t.id === currentTask.id) return false;
    if (t.status === 'done') return false;

    if (currentIdx > 0 && t.recurrenceIndex) {
      return t.recurrenceIndex > currentIdx;
    }
    return new Date(t.startDate).getTime() > currentStartMs;
  });
}

/**
 * Extiende una serie periódica existente agregando `extraCycles` ciclos adicionales
 * después del último ciclo programado en la serie.
 */
export function extendRecurringSeries(
  allTasks: TaskItem[],
  referenceTask: TaskItem,
  extraCycles: number,
  options?: { skipPastBeforeMs?: number; durationHours?: number }
): {
  seriesId: string;
  updatedExistingTasks: TaskItem[];
  newlyCreatedTasks: TaskItem[];
  newTotal: number;
} {
  const safeExtra = Math.max(1, Math.min(60, Math.round(extraCycles || 1)));
  const seriesId =
    referenceTask.recurrenceSeriesId ||
    `series-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

  const seriesTasks = referenceTask.recurrenceSeriesId
    ? allTasks.filter((t) => t.recurrenceSeriesId === seriesId)
    : [referenceTask];

  const sortedSeries = [...seriesTasks].sort((a, b) => {
    const idxDiff = (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
    if (idxDiff !== 0) return idxDiff;
    return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
  });

  const anchorLastTask = sortedSeries[sortedSeries.length - 1] || referenceTask;
  const maxExistingIndex = sortedSeries.reduce(
    (max, t, idx) => Math.max(max, t.recurrenceIndex || idx + 1),
    1
  );
  const newTotal = maxExistingIndex + safeExtra;

  const baseRule: RecurrenceRule = {
    enabled: true,
    interval: Math.max(1, referenceTask.recurrence?.interval || anchorLastTask.recurrence?.interval || 1),
    unit: referenceTask.recurrence?.unit || anchorLastTask.recurrence?.unit || 'weeks',
    weekDays: referenceTask.recurrence?.weekDays || anchorLastTask.recurrence?.weekDays,
    endCondition:
      referenceTask.recurrence?.endCondition === 'never' ? 'never' : 'count',
    repeatCount: newTotal,
    generateInstances: true,
  };

  const existingIds = new Set(allTasks.map((t) => t.id));
  const newlyCreatedTasks: TaskItem[] = [];

  let curStart = anchorLastTask.startDate;
  let curEnd = anchorLastTask.endDate;
  if (options?.durationHours && options.durationHours > 0) {
    const sMs = new Date(curStart).getTime();
    if (!isNaN(sMs)) {
      curEnd = new Date(sMs + options.durationHours * 60 * 60 * 1000).toISOString();
    }
  }
  const nowIso = new Date().toISOString();

  for (let i = 1; i <= safeExtra; i++) {
    const nextIndex = maxExistingIndex + i;
    let { nextStart, nextEnd } = calculateNextOccurrence(curStart, curEnd, baseRule);

    if (i === 1 && typeof options?.skipPastBeforeMs === 'number') {
      let guard = 0;
      while (new Date(nextStart).getTime() < options.skipPastBeforeMs && guard < 120) {
        const stepped = calculateNextOccurrence(nextStart, nextEnd, baseRule);
        nextStart = stepped.nextStart;
        nextEnd = stepped.nextEnd;
        guard++;
      }
    }

    let newId = `task-${seriesId}-${nextIndex}`;
    if (existingIds.has(newId)) {
      newId = `task-${seriesId}-${nextIndex}-${Date.now().toString(36).slice(-4)}`;
    }
    existingIds.add(newId);

    const createdCycle: TaskItem = {
      ...referenceTask,
      id: newId,
      status: 'todo',
      waitingSince: null,
      waitingDays: undefined,
      frictionPoints: 0,
      startDate: nextStart,
      endDate: nextEnd,
      completedAt: null,
      completionOutcome: null,
      sharedLocalCompleted: false,
      recurrence: { ...baseRule },
      recurrenceSeriesId: seriesId,
      recurrenceIndex: nextIndex,
      recurrenceTotal: newTotal,
      comments: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    delete createdCycle.externalSource;
    delete createdCycle.externalEventId;
    delete createdCycle.externalCalendarId;
    delete createdCycle.externalCalendarName;
    delete createdCycle.lastSyncedAt;

    newlyCreatedTasks.push(createdCycle);

    curStart = nextStart;
    curEnd = nextEnd;
  }

  // Actualizar los totales y regla de repetición en las tareas existentes de la serie
  const updatedExistingTasks: TaskItem[] = sortedSeries.map((t, idx) => ({
    ...t,
    recurrenceSeriesId: seriesId,
    recurrenceIndex: t.recurrenceIndex || idx + 1,
    recurrenceTotal: newTotal,
    recurrence: t.recurrence
      ? {
          ...t.recurrence,
          enabled: true,
          repeatCount: newTotal,
          endCondition: (t.recurrence.endCondition === 'never' ? 'never' : 'count') as RecurrenceRule['endCondition'],
        }
      : { ...baseRule },
    updatedAt: nowIso,
  }));

  return {
    seriesId,
    updatedExistingTasks,
    newlyCreatedTasks,
    newTotal,
  };
}

/**
 * Detiene el seguimiento de una serie periódica después de `currentTask`,
 * eliminando todas las ocurrencias futuras pendientes y ajustando el total de ciclos.
 */
export function stopRecurringSeriesAfter(
  allTasks: TaskItem[],
  currentTask: TaskItem
): {
  updatedRemainingTasks: TaskItem[];
  removedTaskIds: string[];
  newTotal: number;
} {
  const futurePending = getFuturePendingSeriesTasks(allTasks, currentTask);
  const removedIds = new Set(futurePending.map((t) => t.id));

  const remainingSeriesTasks = currentTask.recurrenceSeriesId
    ? allTasks.filter(
        (t) => t.recurrenceSeriesId === currentTask.recurrenceSeriesId && !removedIds.has(t.id)
      )
    : [currentTask];

  const newTotal = Math.max(
    currentTask.recurrenceIndex || 1,
    remainingSeriesTasks.length
  );
  const nowIso = new Date().toISOString();

  const clearSeriesMeta = remainingSeriesTasks.length <= 1;
  const updatedRemainingTasks: TaskItem[] = remainingSeriesTasks.map((t, idx) => {
    const base: TaskItem = {
      ...t,
      recurrence: t.recurrence
        ? {
            ...t.recurrence,
            endCondition: (t.recurrence.endCondition === 'never' ? 'count' : t.recurrence.endCondition) as RecurrenceRule['endCondition'],
            repeatCount: newTotal,
          }
        : undefined,
      updatedAt: nowIso,
    };
    if (clearSeriesMeta) {
      delete base.recurrenceSeriesId;
      delete base.recurrenceIndex;
      delete base.recurrenceTotal;
    } else {
      base.recurrenceIndex = idx + 1;
      base.recurrenceTotal = newTotal;
    }
    return base;
  });

  return {
    updatedRemainingTasks,
    removedTaskIds: Array.from(removedIds),
    newTotal,
  };
}

/**
 * Consolida una serie de tareas periódicas o microtareas de regreso en una sola tarea única,
 * conservando el rango completo desde el inicio del primer ciclo hasta el fin del último ciclo.
 */
export function consolidateSeriesToSingleTask(
  allTasks: TaskItem[],
  referenceTask: TaskItem
): {
  consolidatedTask: TaskItem;
  removedTaskIds: string[];
} {
  const seriesId = referenceTask.recurrenceSeriesId;
  const seriesTasks = seriesId
    ? allTasks.filter((t) => t.recurrenceSeriesId === seriesId)
    : [referenceTask];

  const sortedByStart = [...seriesTasks].sort((a, b) => {
    const timeDiff = new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
    if (timeDiff !== 0) return timeDiff;
    return (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
  });

  const firstCycle = sortedByStart[0] || referenceTask;
  const earliestStart = firstCycle.startDate || referenceTask.startDate;
  const latestEnd = seriesTasks.reduce((maxIso, cur) => {
    return new Date(cur.endDate).getTime() > new Date(maxIso).getTime() ? cur.endDate : maxIso;
  }, referenceTask.endDate);

  const allDone = seriesTasks.length > 0 && seriesTasks.every((t) => t.status === 'done');
  const keepId = firstCycle.id || referenceTask.id;
  const removedTaskIds = seriesTasks.filter((t) => t.id !== keepId).map((t) => t.id);
  const nowIso = new Date().toISOString();

  const consolidatedTask: TaskItem = {
    ...referenceTask,
    id: keepId,
    startDate: earliestStart,
    endDate: latestEnd,
    status: allDone ? 'done' : 'todo',
    completedAt: allDone ? referenceTask.completedAt || nowIso : null,
    createdAt: firstCycle.createdAt || referenceTask.createdAt,
    updatedAt: nowIso,
  };
  delete consolidatedTask.recurrence;
  delete consolidatedTask.recurrenceSeriesId;
  delete consolidatedTask.recurrenceIndex;
  delete consolidatedTask.recurrenceTotal;

  return {
    consolidatedTask,
    removedTaskIds,
  };
}

function getLocalDayKey(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getSeriesEarliestPendingTask(
  allTasks: TaskItem[],
  referenceTask: TaskItem
): TaskItem | null {
  if (!referenceTask.recurrenceSeriesId) return null;
  const pending = allTasks
    .filter((t) => t.recurrenceSeriesId === referenceTask.recurrenceSeriesId && t.status !== 'done')
    .sort((a, b) => {
      const tDiff = new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
      if (tDiff !== 0) return tDiff;
      return (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
    });
  return pending[0] || null;
}

/**
 * Replanifica una serie periódica cuando se modifica la fecha/hora de inicio o fin
 * en modo "Toda la serie": conserva los ciclos ya completados en el historial (desvinculados),
 * actualiza todas las microtareas pendientes (manteniendo las anteriores al ciclo editado
 * cuando solo cambia la hora o duración en el mismo día) y regenera los ciclos con la nueva programación.
 */
export function replanSeriesFromTask(
  allTasks: TaskItem[],
  editedTask: TaskItem,
  originalTask: TaskItem
): {
  newSeriesId: string;
  detachedCompletedTasks: TaskItem[];
  regeneratedTasks: TaskItem[];
  removedTaskIds: string[];
} {
  const oldSeriesId = originalTask.recurrenceSeriesId;
  const oldSeriesTasks = oldSeriesId
    ? allTasks.filter((t) => t.recurrenceSeriesId === oldSeriesId)
    : [originalTask];
  const oldSeriesSiblings = oldSeriesTasks.filter((t) => t.id !== editedTask.id);

  const nowIso = new Date().toISOString();

  const completedTasks = oldSeriesSiblings.filter((t) => t.status === 'done');
  const detachedCompletedTasks: TaskItem[] = completedTasks.map((t) => {
    const detached: TaskItem = {
      ...t,
      recurrence: t.recurrence ? { ...t.recurrence, enabled: false } : undefined,
      updatedAt: nowIso,
    };
    delete detached.recurrenceSeriesId;
    delete detached.recurrenceIndex;
    delete detached.recurrenceTotal;
    return detached;
  });

  const pendingTasksSorted = oldSeriesTasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const tDiff = new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
      if (tDiff !== 0) return tDiff;
      return (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
    });

  const earliestPending = pendingTasksSorted[0] || null;
  const origStart = new Date(originalTask.startDate);
  const editedStart = new Date(editedTask.startDate);
  const editedEnd = new Date(editedTask.endDate);
  const editedStartLocalDay = getLocalDayKey(editedStart);
  const sameCalendarStartDay = getLocalDayKey(origStart) === editedStartLocalDay;
  const durationMs = Math.max(30 * 60 * 1000, editedEnd.getTime() - editedStart.getTime());
  const unit = editedTask.recurrence?.unit || 'days';

  const shouldAnchorAtEarliestPending = Boolean(
    sameCalendarStartDay &&
      earliestPending &&
      earliestPending.id !== editedTask.id &&
      durationMs <= 2 * 24 * 60 * 60 * 1000
  );

  let anchorStartDate = new Date(editedStart);
  if (shouldAnchorAtEarliestPending && earliestPending) {
    if (unit === 'hours') {
      const deltaMs = editedStart.getTime() - origStart.getTime();
      anchorStartDate = new Date(new Date(earliestPending.startDate).getTime() + deltaMs);
    } else {
      anchorStartDate = new Date(earliestPending.startDate);
      anchorStartDate.setHours(
        editedStart.getHours(),
        editedStart.getMinutes(),
        editedStart.getSeconds(),
        editedStart.getMilliseconds()
      );
    }
  }
  const anchorEndDate = new Date(anchorStartDate.getTime() + durationMs);

  const newSeriesId = `series-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const anchorId = shouldAnchorAtEarliestPending && earliestPending ? earliestPending.id : editedTask.id;
  const anchorStatus =
    shouldAnchorAtEarliestPending && earliestPending
      ? earliestPending.status
      : editedTask.status === 'done'
      ? 'todo'
      : editedTask.status;

  const baseSingleTask: TaskItem = {
    ...editedTask,
    id: anchorId,
    status: anchorStatus,
    completedAt: anchorStatus === 'done' ? editedTask.completedAt : null,
    completionOutcome: anchorStatus === 'done' ? editedTask.completionOutcome : null,
    startDate: anchorStartDate.toISOString(),
    endDate: anchorEndDate.toISOString(),
    recurrenceSeriesId: newSeriesId,
    recurrenceIndex: 1,
    recurrenceTotal: undefined,
    createdAt:
      shouldAnchorAtEarliestPending && earliestPending ? earliestPending.createdAt : editedTask.createdAt,
    updatedAt: nowIso,
  };

  const rawGenerated = generateRecurringTaskSeries(baseSingleTask, {
    seriesId: newSeriesId,
  });

  // Cuando se edita en el mismo día calendario, evitar regenerar microtasks en días (o índices por hora)
  // que ya fueron completados en el historial.
  let filteredGenerated = rawGenerated;
  if (sameCalendarStartDay && completedTasks.length > 0) {
    if (unit === 'hours') {
      const doneIndices = new Set(
        completedTasks
          .map((c) => c.recurrenceIndex)
          .filter((idx): idx is number => typeof idx === 'number')
      );
      const withoutDone = rawGenerated.filter(
        (item) => !doneIndices.has(item.recurrenceIndex || -1) || item.id === editedTask.id
      );
      if (withoutDone.length > 0) filteredGenerated = withoutDone;
    } else {
      const doneDayKeys = new Set(completedTasks.map((c) => getLocalDayKey(c.startDate)));
      const withoutDone = rawGenerated.filter(
        (item) =>
          !doneDayKeys.has(getLocalDayKey(item.startDate)) ||
          (getLocalDayKey(item.startDate) === editedStartLocalDay && editedTask.status !== 'done')
      );
      if (withoutDone.length > 0) filteredGenerated = withoutDone;
    }
  }

  const pendingByDayKey = new Map<string, TaskItem>();
  if (unit !== 'hours') {
    pendingTasksSorted.forEach((p) => {
      const key = getLocalDayKey(p.startDate);
      if (!pendingByDayKey.has(key)) pendingByDayKey.set(key, p);
    });
  }

  const total = filteredGenerated.length;
  const usedIds = new Set<string>();
  const editedTargetAssigned = { done: false };

  const regeneratedTasks: TaskItem[] = filteredGenerated.map((item, idx) => {
    const cycleNum = idx + 1;
    const itemDayKey = getLocalDayKey(item.startDate);

    let finalId = item.id;
    let finalStatus = item.status;
    let finalCompletedAt = item.completedAt;
    let finalOutcome = item.completionOutcome;
    let finalCreatedAt = item.createdAt;

    if (
      shouldAnchorAtEarliestPending &&
      !editedTargetAssigned.done &&
      !usedIds.has(editedTask.id) &&
      ((unit !== 'hours' && itemDayKey === editedStartLocalDay) ||
        (unit === 'hours' && item.recurrenceIndex === originalTask.recurrenceIndex))
    ) {
      editedTargetAssigned.done = true;
      finalId = editedTask.id;
      finalStatus = editedTask.status === 'done' ? 'todo' : editedTask.status;
      finalCompletedAt = null;
      finalOutcome = null;
      finalCreatedAt = editedTask.createdAt;
    } else if (idx === 0 && !usedIds.has(anchorId)) {
      finalId = anchorId;
    } else if (unit !== 'hours') {
      const existingOnDay = pendingByDayKey.get(itemDayKey);
      if (existingOnDay && !usedIds.has(existingOnDay.id) && existingOnDay.id !== editedTask.id) {
        finalId = existingOnDay.id;
        finalStatus = existingOnDay.status;
        finalCreatedAt = existingOnDay.createdAt;
      } else if (usedIds.has(finalId)) {
        finalId = `task-${newSeriesId}-${cycleNum}-${idx}`;
      }
    } else if (usedIds.has(finalId)) {
      finalId = `task-${newSeriesId}-${cycleNum}-${idx}`;
    }

    usedIds.add(finalId);

    return {
      ...item,
      id: finalId,
      status: finalStatus,
      completedAt: finalCompletedAt,
      completionOutcome: finalOutcome,
      createdAt: finalCreatedAt,
      recurrence: {
        ...item.recurrence!,
        repeatCount: total,
      },
      recurrenceSeriesId: newSeriesId,
      recurrenceIndex: cycleNum,
      recurrenceTotal: total,
      updatedAt: nowIso,
    };
  });

  const regeneratedIdSet = new Set(regeneratedTasks.map((t) => t.id));
  const removedTaskIds = oldSeriesTasks
    .filter((t) => t.status !== 'done' && !regeneratedIdSet.has(t.id))
    .map((t) => t.id);

  return {
    newSeriesId,
    detachedCompletedTasks,
    regeneratedTasks,
    removedTaskIds,
  };
}

export function formatRecurrenceLabel(rule?: RecurrenceRule): string {
  if (!rule || !rule.enabled) return 'Sin repetición';
  const { interval, unit, weekDays, endCondition, repeatUntilDate, repeatCount } = rule;

  const dayNamesShort: Record<number, string> = {
    1: 'Lun',
    2: 'Mar',
    3: 'Mié',
    4: 'Jue',
    5: 'Vie',
    6: 'Sáb',
    0: 'Dom',
  };

  const unitMap: Record<RecurrenceUnit, { singular: string; plural: string }> = {
    hours: { singular: 'hora', plural: 'horas' },
    days: { singular: 'día', plural: 'días' },
    workdays: { singular: 'día hábil', plural: 'días hábiles' },
    weeks: { singular: 'semana', plural: 'semanas' },
    months: { singular: 'mes', plural: 'meses' },
    years: { singular: 'año', plural: 'años' },
  };

  let baseText: string;
  const effectiveWeekDays = getEffectiveWeekDays(unit, weekDays);
  if (effectiveWeekDays && effectiveWeekDays.length > 0) {
    const monOrder = (d: number) => (d + 6) % 7;
    const sortedDays = Array.from(new Set(effectiveWeekDays)).sort((a, b) => monOrder(a) - monOrder(b));
    const daysStr = sortedDays.map((d) => dayNamesShort[d]).join(', ');
    if (unit === 'weeks' && (interval || 1) === 1) {
      baseText = `Días específicos: ${daysStr}`;
    } else {
      const label = interval === 1 ? unitMap[unit].singular : `${interval} ${unitMap[unit].plural}`;
      baseText = `Cada ${label} (solo ${daysStr})`;
    }
  } else {
    const label = interval === 1 ? unitMap[unit].singular : `${interval} ${unitMap[unit].plural}`;
    baseText = `Cada ${label}`;
  }

  if ((endCondition === 'count' || (!endCondition && repeatCount)) && repeatCount) {
    baseText += ` · ${repeatCount} repeticiones`;
  } else if (endCondition === 'until_date' && repeatUntilDate) {
    const d = new Date(repeatUntilDate);
    const dateStr = d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
    baseText += ` · Hasta ${dateStr}`;
  } else if (repeatCount) {
    baseText += ` · ${repeatCount} repeticiones`;
  }

  return baseText;
}

export function isTaskOccurringOnDate(task: TaskItem, date: Date): boolean {
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const endOfDay = startOfDay + 24 * 60 * 60 * 1000 - 1;

  const taskStart = new Date(task.startDate).getTime();
  const taskEnd = new Date(task.endDate).getTime();

  // Coincidencia directa con fecha de esta tarea
  if (
    (taskEnd >= startOfDay && taskEnd <= endOfDay) ||
    (taskStart >= startOfDay && taskStart <= endOfDay) ||
    (taskStart <= startOfDay && taskEnd >= endOfDay)
  ) {
    return true;
  }

  // Si la tarea tiene tareas hijas de la serie generadas en el sistema,
  // cada una ya tiene sus fechas individuales.
  // Solo evaluamos el patrón recurrente si la tarea es única y no tiene serie generada.
  if (task.recurrenceSeriesId && task.recurrenceTotal && task.recurrenceTotal > 1) {
    return false;
  }

  const rule = task.recurrence;
  if (!rule || !rule.enabled) return false;

  const initialStart = new Date(task.startDate);
  const initialStartDay = new Date(initialStart.getFullYear(), initialStart.getMonth(), initialStart.getDate()).getTime();

  if (startOfDay < initialStartDay) return false;

  if (rule.endCondition === 'until_date' && rule.repeatUntilDate) {
    const untilTime = new Date(rule.repeatUntilDate).getTime();
    if (startOfDay > untilTime) return false;
  }

  const interval = Math.max(1, rule.interval || 1);
  const unit = rule.unit;

  if (rule.weekDays && rule.weekDays.length > 0 && !rule.weekDays.includes(date.getDay())) {
    return false;
  }

  if (unit === 'days') {
    const diffDays = Math.round((startOfDay - initialStartDay) / (24 * 60 * 60 * 1000));
    if (diffDays >= 0 && diffDays % interval === 0) {
      if (rule.endCondition === 'count' && rule.repeatCount) {
        if (diffDays / interval >= rule.repeatCount) return false;
      }
      return true;
    }
  } else if (unit === 'weeks') {
    const diffDays = Math.round((startOfDay - initialStartDay) / (24 * 60 * 60 * 1000));
    if (diffDays >= 0 && diffDays % (interval * 7) === 0) {
      if (rule.endCondition === 'count' && rule.repeatCount) {
        if (diffDays / (interval * 7) >= rule.repeatCount) return false;
      }
      return true;
    }
  } else if (unit === 'months') {
    const targetDay = date.getDate();
    const startDayNum = initialStart.getDate();
    const lastDayOfTargetMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const expectedDay = Math.min(startDayNum, lastDayOfTargetMonth);

    if (targetDay === expectedDay) {
      const monthDiff = (date.getFullYear() - initialStart.getFullYear()) * 12 + (date.getMonth() - initialStart.getMonth());
      if (monthDiff >= 0 && monthDiff % interval === 0) {
        if (rule.endCondition === 'count' && rule.repeatCount) {
          if (monthDiff / interval >= rule.repeatCount) return false;
        }
        return true;
      }
    }
  } else if (unit === 'years') {
    if (date.getDate() === initialStart.getDate() && date.getMonth() === initialStart.getMonth()) {
      const yearDiff = date.getFullYear() - initialStart.getFullYear();
      if (yearDiff >= 0 && yearDiff % interval === 0) {
        if (rule.endCondition === 'count' && rule.repeatCount) {
          if (yearDiff / interval >= rule.repeatCount) return false;
        }
        return true;
      }
    }
  }

  return false;
}
