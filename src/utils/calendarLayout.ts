import { TaskItem } from '../types';
import { getLocalDayBoundsMs, getTaskCalendarDayRange, toLocalDateKey } from './dateTime';
import { isTaskOccurringOnDate } from './recurrence';

export const MINUTES_PER_DAY = 24 * 60;
export const MIN_TIMED_EVENT_MINUTES = 28;

export interface PositionedCalendarEvent {
  task: TaskItem;
  startMinute: number;
  endMinute: number;
  visualEndMinute: number;
  col: number;
  totalCols: number;
  isContinuedFromPrev: boolean;
  isContinuesNext: boolean;
  isVirtualRecurrence: boolean;
}

export interface DayBuckets {
  allDayTasks: TaskItem[];
  timedEvents: PositionedCalendarEvent[];
}

export function getMondayStartOfWeek(date: Date): Date {
  const dow = date.getDay();
  const mondayOffset = (dow + 6) % 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - mondayOffset, 0, 0, 0, 0);
}

export function getDaysInWeek(anchorDate: Date): Date[] {
  const monday = getMondayStartOfWeek(anchorDate);
  const days: Date[] = [];
  for (let i = 0; i < 7; i++) {
    days.push(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i, 0, 0, 0, 0));
  }
  return days;
}

export function shiftLocalDays(date: Date, deltaDays: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + deltaDays, 0, 0, 0, 0);
}

/**
 * Indexes tasks across an arbitrary list of local dates in a single pass, keyed by YYYY-MM-DD.
 * Properly includes multi-day events that start before the visible window and end inside (or span across) it.
 */
export function groupTasksByDateKey(tasks: TaskItem[], dates: Date[]): Map<string, TaskItem[]> {
  const map = new Map<string, TaskItem[]>();
  if (dates.length === 0) return map;

  const dayMeta = dates.map((d) => {
    const key = toLocalDateKey(d);
    const bounds = getLocalDayBoundsMs(d);
    map.set(key, []);
    return { date: d, key, startMs: bounds.startMs, endMs: bounds.endMs };
  });

  const rangeStartKey = dayMeta[0].key;
  const rangeEndKey = dayMeta[dayMeta.length - 1].key;
  const rangeStartMs = dayMeta[0].startMs;
  const rangeEndMs = dayMeta[dayMeta.length - 1].endMs;

  for (const task of tasks) {
    const range = getTaskCalendarDayRange(task);
    if (!range) continue;

    const directKeys = new Set<string>();

    if (task.isAllDay) {
      if (range.endKey >= rangeStartKey && range.startKey <= rangeEndKey) {
        for (const dm of dayMeta) {
          if (dm.key >= range.startKey && dm.key <= range.endKey) {
            directKeys.add(dm.key);
            map.get(dm.key)!.push(task);
          }
        }
      }
    } else if (range.endMs >= rangeStartMs && range.startMs <= rangeEndMs) {
      for (const dm of dayMeta) {
        if (
          (range.endMs >= dm.startMs && range.endMs <= dm.endMs) ||
          (range.startMs >= dm.startMs && range.startMs <= dm.endMs) ||
          (range.startMs <= dm.startMs && range.endMs >= dm.endMs)
        ) {
          directKeys.add(dm.key);
          map.get(dm.key)!.push(task);
        }
      }
    }

    const hasExpandedSeries = Boolean(
      task.recurrenceSeriesId && task.recurrenceTotal && task.recurrenceTotal > 1
    );
    if (!hasExpandedSeries && task.recurrence?.enabled) {
      for (const dm of dayMeta) {
        if (directKeys.has(dm.key)) continue;
        if (isTaskOccurringOnDate(task, dm.date)) {
          map.get(dm.key)!.push(task);
        }
      }
    }
  }

  return map;
}

/**
 * Splits a day's tasks into all-day items and timed events, then assigns non-overlapping
 * horizontal columns within each connected overlap cluster (Google Calendar-style packing).
 */
export function buildDayBuckets(dayTasks: TaskItem[], dayDate: Date): DayBuckets {
  const { startMs: dayStartMs, endMs: dayEndMs } = getLocalDayBoundsMs(dayDate);
  const allDayTasks: TaskItem[] = [];

  interface RawTimed {
    task: TaskItem;
    startMinute: number;
    endMinute: number;
    visualEndMinute: number;
    isContinuedFromPrev: boolean;
    isContinuesNext: boolean;
    isVirtualRecurrence: boolean;
  }

  const rawTimed: RawTimed[] = [];

  for (const task of dayTasks) {
    if (task.isAllDay) {
      allDayTasks.push(task);
      continue;
    }

    const range = getTaskCalendarDayRange(task);
    if (!range) {
      allDayTasks.push(task);
      continue;
    }

    const sDate = new Date(range.startMs);
    const eDate = new Date(range.endMs);
    const overlapsDirectly = range.endMs >= dayStartMs && range.startMs <= dayEndMs;

    let startMinute: number;
    let endMinute: number;
    let isContinuedFromPrev = false;
    let isContinuesNext = false;
    let isVirtualRecurrence = false;

    if (overlapsDirectly) {
      isContinuedFromPrev = range.startMs < dayStartMs;
      isContinuesNext = range.endMs > dayEndMs;
      startMinute = isContinuedFromPrev ? 0 : sDate.getHours() * 60 + sDate.getMinutes();
      endMinute = isContinuesNext ? MINUTES_PER_DAY : eDate.getHours() * 60 + eDate.getMinutes();
    } else {
      // Unexpanded virtual recurrence occurring on dayDate: keep its wall-clock start/duration
      isVirtualRecurrence = true;
      startMinute = sDate.getHours() * 60 + sDate.getMinutes();
      const durationMin = Math.max(
        MIN_TIMED_EVENT_MINUTES,
        Math.round((range.endMs - range.startMs) / 60_000)
      );
      endMinute = Math.min(MINUTES_PER_DAY, startMinute + durationMin);
    }

    if (endMinute <= startMinute) {
      endMinute = Math.min(MINUTES_PER_DAY, startMinute + MIN_TIMED_EVENT_MINUTES);
    }
    const visualEndMinute = Math.min(
      MINUTES_PER_DAY,
      Math.max(endMinute, startMinute + MIN_TIMED_EVENT_MINUTES)
    );

    rawTimed.push({
      task,
      startMinute,
      endMinute,
      visualEndMinute,
      isContinuedFromPrev,
      isContinuesNext,
      isVirtualRecurrence,
    });
  }

  rawTimed.sort((a, b) => {
    if (a.startMinute !== b.startMinute) return a.startMinute - b.startMinute;
    return b.visualEndMinute - a.visualEndMinute;
  });

  // Partition into connected clusters so isolated events get 100% width
  const positioned: PositionedCalendarEvent[] = [];
  let cluster: RawTimed[] = [];
  let clusterMaxEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const colEnds: number[] = [];
    const assignedCols: number[] = [];

    for (const item of cluster) {
      let lane = -1;
      for (let i = 0; i < colEnds.length; i++) {
        if (colEnds[i] <= item.startMinute) {
          lane = i;
          break;
        }
      }
      if (lane === -1) {
        lane = colEnds.length;
        colEnds.push(item.visualEndMinute);
      } else {
        colEnds[lane] = item.visualEndMinute;
      }
      assignedCols.push(lane);
    }

    const totalCols = Math.max(1, colEnds.length);
    for (let i = 0; i < cluster.length; i++) {
      positioned.push({
        ...cluster[i],
        col: assignedCols[i],
        totalCols,
      });
    }

    cluster = [];
    clusterMaxEnd = -1;
  };

  for (const item of rawTimed) {
    if (cluster.length > 0 && item.startMinute >= clusterMaxEnd) {
      flushCluster();
    }
    cluster.push(item);
    if (item.visualEndMinute > clusterMaxEnd) {
      clusterMaxEnd = item.visualEndMinute;
    }
  }
  flushCluster();

  return {
    allDayTasks,
    timedEvents: positioned,
  };
}
