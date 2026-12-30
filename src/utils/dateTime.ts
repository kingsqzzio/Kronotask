export function safeParseDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toLocalDateKey(value: Date | string | number): string {
  const d = safeParseDate(value) || new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function addCalendarDaysLocal(date: Date, days: number): Date {
  const result = new Date(date.getTime());
  result.setDate(result.getDate() + Math.trunc(days));
  return result;
}

export function addCalendarMonthsLocal(date: Date, months: number, targetDayOverride?: number): Date {
  const origDay = targetDayOverride ?? date.getDate();
  const result = new Date(date.getTime());
  result.setDate(1);
  result.setMonth(result.getMonth() + Math.trunc(months));
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(origDay, lastDay));
  return result;
}

export function addCalendarYearsLocal(date: Date, years: number): Date {
  const origMonth = date.getMonth();
  const origDay = date.getDate();
  const result = new Date(date.getTime());
  result.setDate(1);
  result.setFullYear(result.getFullYear() + Math.trunc(years));
  result.setMonth(origMonth);
  const lastDay = new Date(result.getFullYear(), origMonth + 1, 0).getDate();
  result.setDate(Math.min(origDay, lastDay));
  return result;
}

export function getLocalDayBoundsMs(date: Date): { startMs: number; endMs: number } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  return { startMs: start.getTime(), endMs: end.getTime() };
}

export function diffCalendarDaysLocal(from: Date, to: Date): number {
  const utcFrom = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const utcTo = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((utcTo - utcFrom) / 86_400_000);
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateKeyString(value: string | null | undefined): boolean {
  return typeof value === 'string' && DATE_KEY_RE.test(value.trim());
}

export function getLocalIanaTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim() ? tz.trim() : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function toDateKeyInTimeZone(
  value: Date | string | number,
  timeZone?: string
): string {
  const d = safeParseDate(value);
  if (!d) return toLocalDateKey(new Date());
  const cleanTz = typeof timeZone === 'string' ? timeZone.trim() : '';
  if (cleanTz) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: cleanTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d);
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (y && m && day) return `${y}-${m}-${day}`;
    } catch {
      // Fallback to local calendar date if timezone identifier is invalid
    }
  }
  return toLocalDateKey(d);
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = String(dateKey || '').trim().match(DATE_KEY_RE);
  if (!match) return toLocalDateKey(new Date());
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const shifted = new Date(Date.UTC(y, m, d + Math.trunc(deltaDays)));
  const sy = shifted.getUTCFullYear();
  const sm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const sd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${sy}-${sm}-${sd}`;
}

export function parseLocalDateKey(
  dateKey: string,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): Date | null {
  const match = String(dateKey || '').trim().match(DATE_KEY_RE);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]) - 1;
  const d = Number(match[3]);
  const parsed = new Date(y, m, d, hour, minute, second, ms);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function getTaskCalendarDayRange(task: {
  startDate: string;
  endDate: string;
  isAllDay?: boolean;
  timezone?: string;
}): { startKey: string; endKey: string; startMs: number; endMs: number } | null {
  const startParsed = safeParseDate(task.startDate);
  const endParsed = safeParseDate(task.endDate);
  if (!startParsed || !endParsed) return null;

  if (task.isAllDay) {
    const startKey = isDateKeyString(task.startDate)
      ? task.startDate.trim()
      : toDateKeyInTimeZone(startParsed, task.timezone);
    const rawEndKey = isDateKeyString(task.endDate)
      ? task.endDate.trim()
      : toDateKeyInTimeZone(endParsed, task.timezone);
    const endKey = rawEndKey >= startKey ? rawEndKey : startKey;
    const startLocal = parseLocalDateKey(startKey, 0, 0, 0, 0);
    const endLocal = parseLocalDateKey(endKey, 23, 59, 59, 999);
    if (!startLocal || !endLocal) return null;
    return {
      startKey,
      endKey,
      startMs: startLocal.getTime(),
      endMs: endLocal.getTime(),
    };
  }

  const sMs = startParsed.getTime();
  const eMs = Math.max(sMs, endParsed.getTime());
  return {
    startKey: toLocalDateKey(sMs),
    endKey: toLocalDateKey(eMs),
    startMs: sMs,
    endMs: eMs,
  };
}

/**
 * Restores a target local wall-clock time-of-day on a date (prevents permanent
 * ±1h drift when stepping recurring occurrences across DST transitions).
 */
export function setLocalWallClockTime(
  date: Date,
  hour: number,
  minute: number,
  second = 0,
  ms = 0
): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    hour,
    minute,
    second,
    ms
  );
}

/**
 * Computes the end date for a recurring occurrence while preserving local wall-clock
 * end time across DST transitions for multi-day or full-day spans, and preserving
 * exact elapsed duration for sub-day tasks.
 */
export function computeDstSafeEndDate(
  origStart: Date,
  origEnd: Date,
  nextStart: Date,
  minDurationMs = 30 * 60 * 1000
): Date {
  const rawDurationMs = Math.max(minDurationMs, origEnd.getTime() - origStart.getTime());
  const calendarDaySpan = diffCalendarDaysLocal(origStart, origEnd);
  if (calendarDaySpan > 0) {
    const candidate = new Date(
      nextStart.getFullYear(),
      nextStart.getMonth(),
      nextStart.getDate() + calendarDaySpan,
      origEnd.getHours(),
      origEnd.getMinutes(),
      origEnd.getSeconds(),
      origEnd.getMilliseconds()
    );
    if (candidate.getTime() > nextStart.getTime()) {
      return candidate;
    }
  }
  return new Date(nextStart.getTime() + rawDurationMs);
}
