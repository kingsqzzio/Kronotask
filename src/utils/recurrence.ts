import { RecurrenceRule, RecurrenceUnit, TaskItem } from '../types';
import {
  addCalendarMonthsLocal,
  addCalendarYearsLocal,
  computeDstSafeEndDate,
  diffCalendarDaysLocal,
  getLocalDayBoundsMs,
  safeParseDate,
  setLocalWallClockTime,
  toLocalDateKey,
} from './dateTime';
import { getActiveHolidaysConfig, getNextBusinessDay, isBusinessDay, isHolidayDate } from './holidays';

export function addWorkdays(
  d: Date,
  workdaysToAdd: number,
  options?: { avoidHolidays?: boolean }
): Date {
  const result = new Date(d);
  const holidaysCfg = getActiveHolidaysConfig();
  const skipHolidays = Boolean(options?.avoidHolidays && holidaysCfg.enabled);
  let added = 0;
  for (let guard = 0; guard < 1500 && added < workdaysToAdd; guard++) {
    result.setDate(result.getDate() + 1);
    const dow = result.getDay();
    const isWeekday = dow !== 0 && dow !== 6;
    if (isWeekday && (!skipHolidays || isBusinessDay(result, holidaysCfg))) {
      added++;
    }
  }
  return result;
}

function stepOnceByUnit(
  d: Date,
  interval: number,
  unit: RecurrenceUnit,
  anchor?: { dayOfMonth: number; month: number; hour: number; minute: number; second: number; ms: number }
): Date {
  const safeInterval = Math.max(1, interval || 1);
  const result = new Date(d);
  switch (unit) {
    case 'hours':
      result.setHours(result.getHours() + safeInterval);
      return result;
    case 'days': {
      result.setDate(result.getDate() + safeInterval);
      return anchor
        ? setLocalWallClockTime(result, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : result;
    }
    case 'workdays': {
      const next = addWorkdays(d, safeInterval);
      return anchor
        ? setLocalWallClockTime(next, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : next;
    }
    case 'weeks': {
      result.setDate(result.getDate() + safeInterval * 7);
      return anchor
        ? setLocalWallClockTime(result, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : result;
    }
    case 'months': {
      const next = addCalendarMonthsLocal(d, safeInterval, anchor?.dayOfMonth);
      return anchor
        ? setLocalWallClockTime(next, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : next;
    }
    case 'years': {
      const baseForYear = anchor
        ? new Date(d.getFullYear(), anchor.month, 1, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : d;
      const next = addCalendarYearsLocal(baseForYear, safeInterval);
      if (anchor) {
        const lastDay = new Date(next.getFullYear(), anchor.month + 1, 0).getDate();
        return new Date(
          next.getFullYear(),
          anchor.month,
          Math.min(anchor.dayOfMonth, lastDay),
          anchor.hour,
          anchor.minute,
          anchor.second,
          anchor.ms
        );
      }
      return next;
    }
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

export interface RecurrenceAnchor {
  dayOfMonth: number;
  month: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

export function buildRecurrenceAnchor(d: Date): RecurrenceAnchor {
  return {
    dayOfMonth: d.getDate(),
    month: d.getMonth(),
    hour: d.getHours(),
    minute: d.getMinutes(),
    second: d.getSeconds(),
    ms: d.getMilliseconds(),
  };
}

export function addRecurrenceInterval(
  d: Date,
  interval: number,
  unit: RecurrenceUnit,
  weekDays?: number[],
  anchor?: RecurrenceAnchor,
  options?: { avoidHolidays?: boolean }
): Date {
  const safeInterval = Math.max(1, interval || 1);
  const effectiveWeekDays = getEffectiveWeekDays(unit, weekDays);

  if (!effectiveWeekDays || effectiveWeekDays.length === 0) {
    return stepOnceByUnit(d, safeInterval, unit, anchor);
  }

  // En Días o Días Hábiles con días seleccionados:
  // avanza contando únicamente los días elegibles marcados (op1),
  // ej. cada 2 días hábiles en [Lun, Mié, Jue, Vie] desde Vie -> Lun (1), Mié (2).
  if (unit === 'days' || unit === 'workdays') {
    const allowed = new Set(effectiveWeekDays);
    const holidaysCfg = getActiveHolidaysConfig();
    const skipHolidays = Boolean(options?.avoidHolidays && unit === 'workdays' && holidaysCfg.enabled);
    const result = new Date(d);
    let counted = 0;
    for (let step = 0; step < 800 && counted < safeInterval; step++) {
      result.setDate(result.getDate() + 1);
      if (allowed.has(result.getDay()) && (!skipHolidays || isBusinessDay(result, holidaysCfg))) {
        counted++;
      }
    }
    return anchor
      ? setLocalWallClockTime(result, anchor.hour, anchor.minute, anchor.second, anchor.ms)
      : result;
  }

  // Caso semanal con días específicos (ej. cada 1 semana en Lun/Mié/Vie, o cada 2 semanas en Lun/Jue)
  if (unit === 'weeks') {
    if (safeInterval === 1) {
      const snapped = snapToAllowedWeekDay(d, effectiveWeekDays, false);
      return anchor
        ? setLocalWallClockTime(snapped, anchor.hour, anchor.minute, anchor.second, anchor.ms)
        : snapped;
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
    return anchor
      ? setLocalWallClockTime(result, anchor.hour, anchor.minute, anchor.second, anchor.ms)
      : result;
  }

  // Para Horas, Meses o Años con filtro de días específicos:
  // avanza la unidad solicitada y ajusta al siguiente día permitido si cae fuera.
  const stepped = stepOnceByUnit(d, safeInterval, unit, anchor);
  if (effectiveWeekDays.includes(stepped.getDay())) {
    return stepped;
  }
  const snapped = snapToAllowedWeekDay(stepped, effectiveWeekDays, true);
  return anchor && unit !== 'hours'
    ? setLocalWallClockTime(snapped, anchor.hour, anchor.minute, anchor.second, anchor.ms)
    : snapped;
}

export function calculateNextOccurrence(
  currentStart: string,
  currentEnd: string,
  recurrence: RecurrenceRule,
  anchor?: RecurrenceAnchor,
  options?: { avoidHolidays?: boolean }
): { nextStart: string; nextEnd: string } {
  const start = safeParseDate(currentStart) || new Date();
  const end = safeParseDate(currentEnd) || new Date(start.getTime() + 60 * 60 * 1000);
  const effAnchor = anchor || buildRecurrenceAnchor(start);

  const rawNextStart = addRecurrenceInterval(
    start,
    recurrence.interval,
    recurrence.unit,
    recurrence.weekDays,
    effAnchor,
    options
  );
  const holidaysCfg = getActiveHolidaysConfig();
  const shouldShift =
    Boolean(options?.avoidHolidays) &&
    holidaysCfg.enabled &&
    holidaysCfg.autoShiftEnabled &&
    (recurrence.unit === 'workdays'
      ? !isBusinessDay(rawNextStart, holidaysCfg)
      : isHolidayDate(rawNextStart, holidaysCfg));
  const nextStart = shouldShift ? getNextBusinessDay(rawNextStart, holidaysCfg, true) : rawNextStart;
  const nextEnd = computeDstSafeEndDate(start, end, nextStart);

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
  maxCap: number = 90,
  options?: { avoidHolidays?: boolean }
): OccurrenceDateRange[] {
  if (!recurrence || !recurrence.enabled) {
    return [{ startDate: startDateIso, endDate: endDateIso, index: 1 }];
  }

  const start = safeParseDate(startDateIso);
  const end = safeParseDate(endDateIso);
  if (!start || !end) {
    return [{ startDate: startDateIso, endDate: endDateIso, index: 1 }];
  }
  const interval = Math.max(1, recurrence.interval || 1);
  const unit = recurrence.unit || 'days';
  const effectiveWeekDays = getEffectiveWeekDays(unit, recurrence.weekDays);
  const hasWeekDays = Boolean(effectiveWeekDays && effectiveWeekDays.length > 0);
  const excludedSet = new Set(
    Array.isArray(recurrence.excludedDates) ? recurrence.excludedDates : []
  );

  // Ancla lógica independiente de saltos por feriados, fin de mes (31 -> 28 -> 31) y DST
  const baseAnchor = buildRecurrenceAnchor(start);

  // Determinar condición de fin
  const endCondition =
    recurrence.endCondition ||
    (recurrence.repeatCount ? 'count' : recurrence.repeatUntilDate ? 'until_date' : 'until_date');

  let untilTimeMs: number | null = null;
  if (endCondition === 'until_date') {
    if (recurrence.repeatUntilDate) {
      const parsedUntil = safeParseDate(recurrence.repeatUntilDate);
      untilTimeMs = parsedUntil ? parsedUntil.getTime() : null;
    } else {
      const firstCycleNextMs = addRecurrenceInterval(start, interval, unit, effectiveWeekDays, baseAnchor).getTime();
      if (end.getTime() > firstCycleNextMs) {
        untilTimeMs = end.getTime();
      } else {
        const defaultUntil = new Date(start);
        defaultUntil.setMonth(defaultUntil.getMonth() + 3);
        untilTimeMs = defaultUntil.getTime();
      }
    }
  }

  const holidaysCfg = getActiveHolidaysConfig();
  const shouldShiftHoliday =
    Boolean(options?.avoidHolidays) && holidaysCfg.enabled && holidaysCfg.autoShiftEnabled;

  // Cursor lógico (no contaminado por desplazamientos de feriados)
  let ruleCursor = new Date(start);
  if (hasWeekDays && !effectiveWeekDays!.includes(ruleCursor.getDay())) {
    const snapped = snapToAllowedWeekDay(ruleCursor, effectiveWeekDays!, true);
    if (untilTimeMs === null || snapped.getTime() <= untilTimeMs) {
      ruleCursor =
        unit === 'hours'
          ? snapped
          : setLocalWallClockTime(snapped, baseAnchor.hour, baseAnchor.minute, baseAnchor.second, baseAnchor.ms);
    }
  }

  const ruleAnchor: RecurrenceAnchor =
    unit === 'months' || unit === 'years' ? baseAnchor : buildRecurrenceAnchor(ruleCursor);

  const mapToEmittedDate = (logicalDate: Date): Date => {
    const shifted =
      shouldShiftHoliday &&
      (unit === 'workdays' ? !isBusinessDay(logicalDate, holidaysCfg) : isHolidayDate(logicalDate, holidaysCfg))
        ? getNextBusinessDay(logicalDate, holidaysCfg, true)
        : logicalDate;
    return unit === 'hours'
      ? shifted
      : setLocalWallClockTime(shifted, ruleAnchor.hour, ruleAnchor.minute, ruleAnchor.second, ruleAnchor.ms);
  };

  let maxCount = maxCap;
  if (endCondition === 'count') {
    maxCount = Math.min(Math.max(1, recurrence.repeatCount || 1), maxCap);
  } else if (endCondition === 'never') {
    maxCount = Math.min(12, maxCap);
  }

  const occurrences: OccurrenceDateRange[] = [];
  const emittedKeys = new Set<string>();

  const tryPushOccurrence = (logicalDate: Date): boolean => {
    const emittedStart = mapToEmittedDate(logicalDate);
    if (untilTimeMs !== null && emittedStart.getTime() > untilTimeMs) {
      return false;
    }
    const dayKey = toLocalDateKey(emittedStart);
    if (excludedSet.has(dayKey) || excludedSet.has(toLocalDateKey(logicalDate))) {
      return true;
    }
    const dedupKey = unit === 'hours' ? emittedStart.toISOString() : dayKey;
    if (emittedKeys.has(dedupKey)) {
      return true;
    }
    emittedKeys.add(dedupKey);
    const emittedEnd = computeDstSafeEndDate(start, end, emittedStart);
    occurrences.push({
      startDate: emittedStart.toISOString(),
      endDate: emittedEnd.toISOString(),
      index: occurrences.length + 1,
    });
    return true;
  };

  tryPushOccurrence(ruleCursor);

  // Salvaguarda para evitar bucles si hay muchas fechas excluidas
  const maxIterations = Math.max(maxCount * 4, 240);
  for (let step = 0; step < maxIterations && occurrences.length < maxCount; step++) {
    const nextLogical = addRecurrenceInterval(ruleCursor, interval, unit, recurrence.weekDays, ruleAnchor);
    if (untilTimeMs !== null && nextLogical.getTime() > untilTimeMs) {
      break;
    }
    ruleCursor = nextLogical;
    const withinLimit = tryPushOccurrence(nextLogical);
    if (!withinLimit && unit !== 'workdays') {
      break;
    }
  }

  if (occurrences.length === 0) {
    return [{ startDate: startDateIso, endDate: endDateIso, index: 1 }];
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
  const occurrences = calculateAllOccurrences(
    baseTask.startDate,
    baseTask.endDate,
    baseTask.recurrence,
    90,
    { avoidHolidays: baseTask.externalSource === 'ics' }
  );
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

  const isIcsSeries =
    referenceTask.externalSource === 'ics' ||
    isCalendarFollowUpSeries(allTasks, referenceTask) ||
    allTasks.some((t) => t.recurrenceSeriesId === seriesId && t.externalSource === 'ics');

  for (let i = 1; i <= safeExtra; i++) {
    const nextIndex = maxExistingIndex + i;
    let { nextStart, nextEnd } = calculateNextOccurrence(
      curStart,
      curEnd,
      baseRule,
      undefined,
      { avoidHolidays: isIcsSeries }
    );

    if (i === 1 && typeof options?.skipPastBeforeMs === 'number') {
      let guard = 0;
      while (new Date(nextStart).getTime() < options.skipPastBeforeMs && guard < 120) {
        const stepped = calculateNextOccurrence(
          nextStart,
          nextEnd,
          baseRule,
          undefined,
          { avoidHolidays: isIcsSeries }
        );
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
  const d = safeParseDate(isoOrDate) || new Date();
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

/**
 * Divide una serie periódica en RFC 5545 "Esta y las siguientes":
 * conserva intactos los ciclos anteriores al ciclo editado (ajustando su total)
 * y genera una nueva serie independiente a partir de la tarea editada.
 */
export function splitSeriesAtTask(
  allTasks: TaskItem[],
  editedTask: TaskItem,
  originalTask: TaskItem
): {
  keptEarlierTasks: TaskItem[];
  detachedCompletedTasks: TaskItem[];
  newSeriesId: string;
  newSeriesTasks: TaskItem[];
  removedTaskIds: string[];
} {
  const oldSeriesId = originalTask.recurrenceSeriesId;
  const oldSeriesTasks = oldSeriesId
    ? allTasks.filter((t) => t.recurrenceSeriesId === oldSeriesId)
    : [originalTask];

  const sortedOld = [...oldSeriesTasks].sort((a, b) => {
    const idxDiff = (a.recurrenceIndex || 0) - (b.recurrenceIndex || 0);
    if (idxDiff !== 0) return idxDiff;
    return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
  });

  const pivotIdx = originalTask.recurrenceIndex;
  const pivotStartMs = new Date(originalTask.startDate).getTime();

  const isBeforePivot = (t: TaskItem): boolean => {
    if (t.id === originalTask.id) return false;
    if (typeof pivotIdx === 'number' && typeof t.recurrenceIndex === 'number') {
      return t.recurrenceIndex < pivotIdx;
    }
    return new Date(t.startDate).getTime() < pivotStartMs;
  };

  const nowIso = new Date().toISOString();
  const earlierRaw = sortedOld.filter(isBeforePivot);
  const tailRaw = sortedOld.filter((t) => !isBeforePivot(t) && t.id !== editedTask.id);

  // Conservar intactas las tareas anteriores en la serie original
  const clearEarlierSeriesMeta = earlierRaw.length <= 1;
  const keptEarlierTasks: TaskItem[] = earlierRaw.map((t, idx) => {
    const next: TaskItem = {
      ...t,
      recurrence: t.recurrence
        ? {
            ...t.recurrence,
            endCondition: 'count',
            repeatCount: earlierRaw.length,
          }
        : undefined,
      updatedAt: nowIso,
    };
    if (clearEarlierSeriesMeta) {
      delete next.recurrenceSeriesId;
      delete next.recurrenceIndex;
      delete next.recurrenceTotal;
    } else {
      next.recurrenceIndex = idx + 1;
      next.recurrenceTotal = earlierRaw.length;
    }
    return next;
  });

  // Conservar completadas de la cola en el historial desvinculadas
  const detachedCompletedTasks: TaskItem[] = tailRaw
    .filter((t) => t.status === 'done')
    .map((t) => {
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

  const newSeriesId = `series-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const tailPending = tailRaw.filter((t) => t.status !== 'done');
  const tailPendingByDayKey = new Map<string, TaskItem>();
  tailPending.forEach((p) => {
    const key = getLocalDayKey(p.startDate);
    if (!tailPendingByDayKey.has(key)) tailPendingByDayKey.set(key, p);
  });

  let newSeriesTasks: TaskItem[];
  if (editedTask.recurrence?.enabled && editedTask.recurrence.generateInstances !== false) {
    const baseRule: RecurrenceRule = {
      ...editedTask.recurrence,
      repeatCount:
        editedTask.recurrence.endCondition === 'count' && !editedTask.recurrence.repeatCount
          ? Math.max(1, tailPending.length + 1)
          : editedTask.recurrence.repeatCount,
    };
    const anchorTask: TaskItem = {
      ...editedTask,
      recurrence: baseRule,
      recurrenceSeriesId: newSeriesId,
      recurrenceIndex: 1,
      recurrenceTotal: undefined,
      updatedAt: nowIso,
    };
    const rawGenerated = generateRecurringTaskSeries(anchorTask, { seriesId: newSeriesId });
    const usedIds = new Set<string>();
    newSeriesTasks = rawGenerated.map((item, idx) => {
      const cycleNum = idx + 1;
      let finalId = idx === 0 ? editedTask.id : item.id;
      let finalStatus = idx === 0 ? editedTask.status : item.status;
      let finalCreatedAt = idx === 0 ? editedTask.createdAt : item.createdAt;
      if (idx > 0 && baseRule.unit !== 'hours') {
        const dayMatch = tailPendingByDayKey.get(getLocalDayKey(item.startDate));
        if (dayMatch && !usedIds.has(dayMatch.id) && dayMatch.id !== editedTask.id) {
          finalId = dayMatch.id;
          finalStatus = dayMatch.status;
          finalCreatedAt = dayMatch.createdAt;
        }
      }
      if (usedIds.has(finalId)) {
        finalId = `task-${newSeriesId}-${cycleNum}-${idx}`;
      }
      usedIds.add(finalId);
      return {
        ...item,
        id: finalId,
        status: finalStatus,
        createdAt: finalCreatedAt,
        recurrenceSeriesId: newSeriesId,
        recurrenceIndex: cycleNum,
        recurrenceTotal: rawGenerated.length,
        updatedAt: nowIso,
      };
    });
  } else {
    const single: TaskItem = {
      ...editedTask,
      recurrence: editedTask.recurrence ? { ...editedTask.recurrence, enabled: false } : undefined,
      updatedAt: nowIso,
    };
    delete single.recurrenceSeriesId;
    delete single.recurrenceIndex;
    delete single.recurrenceTotal;
    newSeriesTasks = [single];
  }

  const reusedIds = new Set(newSeriesTasks.map((t) => t.id));
  const removedTaskIds = tailPending
    .filter((t) => !reusedIds.has(t.id))
    .map((t) => t.id);

  return {
    keptEarlierTasks,
    detachedCompletedTasks,
    newSeriesId,
    newSeriesTasks,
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
  const { startMs: startOfDay, endMs: endOfDay } = getLocalDayBoundsMs(date);

  const startParsed = safeParseDate(task.startDate);
  const endParsed = safeParseDate(task.endDate);
  if (!startParsed || !endParsed) return false;
  const taskStart = startParsed.getTime();
  const taskEnd = endParsed.getTime();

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

  const initialStart = startParsed;
  const initialStartDay = new Date(initialStart.getFullYear(), initialStart.getMonth(), initialStart.getDate()).getTime();

  if (startOfDay < initialStartDay) return false;

  if (rule.endCondition === 'until_date' && rule.repeatUntilDate) {
    const untilDate = safeParseDate(rule.repeatUntilDate);
    if (untilDate && startOfDay > untilDate.getTime()) return false;
  }

  if (Array.isArray(rule.excludedDates) && rule.excludedDates.includes(toLocalDateKey(date))) {
    return false;
  }

  const interval = Math.max(1, rule.interval || 1);
  const unit = rule.unit;
  const effectiveWeekDays = getEffectiveWeekDays(unit, rule.weekDays);

  if (effectiveWeekDays && effectiveWeekDays.length > 0 && unit !== 'hours' && !effectiveWeekDays.includes(date.getDay())) {
    return false;
  }

  if (unit === 'hours') {
    const startMs = initialStart.getTime();
    const untilMs =
      rule.endCondition === 'until_date' && rule.repeatUntilDate
        ? safeParseDate(rule.repeatUntilDate)?.getTime() ?? Infinity
        : Infinity;
    const approxK = Math.max(0, Math.floor((startOfDay - startMs) / (interval * 3600_000)) - 2);
    const maxK =
      rule.endCondition === 'count' && rule.repeatCount
        ? rule.repeatCount - 1
        : approxK + 48;
    for (let k = approxK; k <= maxK; k++) {
      const occStart = new Date(initialStart.getTime());
      occStart.setHours(occStart.getHours() + k * interval);
      const occMs = occStart.getTime();
      if (occMs > endOfDay || occMs > untilMs) break;
      if (occMs >= startOfDay && occMs <= endOfDay) {
        if (!effectiveWeekDays || effectiveWeekDays.includes(occStart.getDay())) {
          return true;
        }
      }
    }
    return false;
  } else if (unit === 'days' || unit === 'workdays') {
    if (unit === 'workdays' && (date.getDay() === 0 || date.getDay() === 6)) {
      return false;
    }
    if (unit === 'days' && (!effectiveWeekDays || effectiveWeekDays.length === 0)) {
      const diffDays = diffCalendarDaysLocal(initialStart, date);
      if (diffDays >= 0 && diffDays % interval === 0) {
        if (rule.endCondition === 'count' && rule.repeatCount) {
          if (diffDays / interval >= rule.repeatCount) return false;
        }
        return true;
      }
      return false;
    }

    // Count eligible days (Mon..Fri or custom effectiveWeekDays) in O(1) using full weeks + remainder
    const allowedSet = new Set(
      effectiveWeekDays && effectiveWeekDays.length > 0 ? effectiveWeekDays : [1, 2, 3, 4, 5]
    );
    const totalCalDays = diffCalendarDaysLocal(initialStart, date);
    if (totalCalDays < 0) return false;
    if (totalCalDays === 0) return allowedSet.has(date.getDay());

    const fullWeeks = Math.floor(totalCalDays / 7);
    const remDays = totalCalDays % 7;
    let eligibleSteps = fullWeeks * allowedSet.size;
    const cursor = new Date(initialStart.getFullYear(), initialStart.getMonth(), initialStart.getDate());
    cursor.setDate(cursor.getDate() + fullWeeks * 7);
    for (let i = 0; i < remDays; i++) {
      cursor.setDate(cursor.getDate() + 1);
      if (allowedSet.has(cursor.getDay())) {
        eligibleSteps++;
      }
    }
    // Check if total steps land on an eligible interval and `date` itself is eligible
    if (!allowedSet.has(date.getDay())) return false;
    if (eligibleSteps % interval === 0) {
      if (rule.endCondition === 'count' && rule.repeatCount) {
        if (eligibleSteps / interval >= rule.repeatCount) return false;
      }
      return true;
    }
  } else if (unit === 'weeks') {
    if (effectiveWeekDays && effectiveWeekDays.length > 0) {
      const toMonOrder = (day: number) => (day + 6) % 7;
      const startMon = new Date(
        initialStart.getFullYear(),
        initialStart.getMonth(),
        initialStart.getDate() - toMonOrder(initialStart.getDay())
      );
      const targetMon = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate() - toMonOrder(date.getDay())
      );
      const diffWeeks = Math.round(diffCalendarDaysLocal(startMon, targetMon) / 7);
      if (diffWeeks >= 0 && diffWeeks % interval === 0 && effectiveWeekDays.includes(date.getDay())) {
        if (diffWeeks === 0 && toMonOrder(date.getDay()) < toMonOrder(initialStart.getDay())) {
          return false;
        }
        if (rule.endCondition === 'count' && rule.repeatCount) {
          const sortedDays = Array.from(new Set(effectiveWeekDays)).sort(
            (a, b) => toMonOrder(a) - toMonOrder(b)
          );
          const startOrder = toMonOrder(initialStart.getDay());
          const targetOrder = toMonOrder(date.getDay());
          let occIndex: number;
          if (diffWeeks === 0) {
            occIndex = sortedDays.filter((d) => toMonOrder(d) >= startOrder && toMonOrder(d) <= targetOrder).length;
          } else {
            const week0Count = sortedDays.filter((d) => toMonOrder(d) >= startOrder).length;
            const fullActiveWeeksBetween = Math.max(0, Math.floor(diffWeeks / interval) - 1);
            const targetWeekCount = sortedDays.filter((d) => toMonOrder(d) <= targetOrder).length;
            occIndex = week0Count + fullActiveWeeksBetween * sortedDays.length + targetWeekCount;
          }
          if (occIndex > rule.repeatCount) return false;
        }
        return true;
      }
      return false;
    }

    const diffDays = diffCalendarDaysLocal(initialStart, date);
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
    const targetLastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const expectedDay = Math.min(initialStart.getDate(), targetLastDay);
    if (date.getDate() === expectedDay && date.getMonth() === initialStart.getMonth()) {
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
