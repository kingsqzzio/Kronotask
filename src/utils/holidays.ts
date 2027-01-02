import {
  DEFAULT_NATIONAL_HOLIDAYS,
  NationalHoliday,
  NationalHolidaysConfig,
  TaskItem,
} from '../types';
import {
  addCalendarDaysLocal,
  diffCalendarDaysLocal,
  getLocalIanaTimeZone,
  parseLocalDateKey,
  safeParseDate,
  shiftDateKey,
  toDateKeyInTimeZone,
  toLocalDateKey,
} from './dateTime';

const MAX_HOLIDAYS = 300;
const MAX_HOLIDAY_NAME = 100;

let activeHolidaysConfig: NationalHolidaysConfig = DEFAULT_NATIONAL_HOLIDAYS;

export function setActiveHolidaysConfig(config?: NationalHolidaysConfig | null): void {
  activeHolidaysConfig = sanitizeHolidaysConfig(config);
}

export function getActiveHolidaysConfig(): NationalHolidaysConfig {
  return activeHolidaysConfig;
}

const MONTH_NAME_MAP: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};

function cleanInvisibleChars(raw: string): string {
  return String(raw || '')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/[\u00A0\u202F]/g, ' ');
}

function expandTwoDigitYear(yy: number): number {
  return yy <= 69 ? 2000 + yy : 1900 + yy;
}

function stripAccentsLower(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeHolidayDateKey(raw: string): string | null {
  const trimmed = cleanInvisibleChars(raw)
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  if (!trimmed) return null;

  // YYYY-MM-DD, YYYY/MM/DD or YYYY.MM.DD (allows optional spaces around separators)
  let match = trimmed.match(/^(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    return validateYmd(y, m, d);
  }

  // DD/MM/YYYY, DD-MM-YYYY or DD.MM.YYYY
  match = trimmed.match(/^(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})$/);
  if (match) {
    const d = Number(match[1]);
    const m = Number(match[2]);
    const y = Number(match[3]);
    return validateYmd(y, m, d);
  }

  // DD/MM/YY, DD-MM-YY or DD.MM.YY
  match = trimmed.match(/^(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2})$/);
  if (match) {
    const d = Number(match[1]);
    const m = Number(match[2]);
    const y = expandTwoDigitYear(Number(match[3]));
    return validateYmd(y, m, d);
  }

  // YYYYMMDD
  match = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    return validateYmd(y, m, d);
  }

  // Spanish / English text dates: "24 de diciembre de 2030", "24 dic 2030", "24-dic-2030"
  const normText = stripAccentsLower(trimmed).replace(/\s+/g, ' ');
  match = normText.match(
    /^(\d{1,2})(?:\s+de\s+|\s+|[-/.])([a-z]{3,12})\.?(?:\s+(?:de|del)\s+|\s+|[-/.])(\d{2}|\d{4})$/
  );
  if (match) {
    const d = Number(match[1]);
    const m = MONTH_NAME_MAP[match[2]];
    const rawY = Number(match[3]);
    const y = match[3].length === 2 ? expandTwoDigitYear(rawY) : rawY;
    if (m) return validateYmd(y, m, d);
  }

  // English month-first: "December 24, 2030" or "Dec 24 2030"
  match = normText.match(/^([a-z]{3,12})\.?\s+(\d{1,2}),?\s+(\d{2}|\d{4})$/);
  if (match) {
    const m = MONTH_NAME_MAP[match[1]];
    const d = Number(match[2]);
    const rawY = Number(match[3]);
    const y = match[3].length === 2 ? expandTwoDigitYear(rawY) : rawY;
    if (m) return validateYmd(y, m, d);
  }

  return null;
}

function validateYmd(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function sanitizeHolidaysConfig(
  raw?: Partial<NationalHolidaysConfig> | null
): NationalHolidaysConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_NATIONAL_HOLIDAYS, holidays: [] };
  }
  const seen = new Set<string>();
  const holidays: NationalHoliday[] = [];
  if (Array.isArray(raw.holidays)) {
    for (const item of raw.holidays) {
      if (!item || typeof item !== 'object') continue;
      const dateKey = normalizeHolidayDateKey(String((item as any).date || ''));
      if (!dateKey || seen.has(dateKey)) continue;
      seen.add(dateKey);
      const name =
        String((item as any).name || 'Feriado nacional')
          .trim()
          .slice(0, MAX_HOLIDAY_NAME) || 'Feriado nacional';
      const id =
        String((item as any).id || `hol-${dateKey}`)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 64) || `hol-${dateKey}`;
      holidays.push({
        id,
        date: dateKey,
        name,
        recurringYearly: Boolean((item as any).recurringYearly),
      });
      if (holidays.length >= MAX_HOLIDAYS) break;
    }
  }
  holidays.sort((a, b) => a.date.localeCompare(b.date));
  const rawBoardId =
    typeof raw.holidayTaskBoardId === 'string'
      ? raw.holidayTaskBoardId.trim().slice(0, 128)
      : undefined;
  return {
    enabled: raw.enabled !== false,
    autoShiftEnabled: raw.autoShiftEnabled !== false,
    showAsTasks: raw.showAsTasks !== false,
    ...(rawBoardId ? { holidayTaskBoardId: rawBoardId } : {}),
    holidays,
  };
}

export function isHolidayTask(
  task?: Pick<TaskItem, 'id' | 'isHolidayTask'> | null
): boolean {
  return Boolean(task?.isHolidayTask || task?.id?.startsWith('holiday-task-'));
}

export function isIcsTask(
  task?: Pick<TaskItem, 'externalSource'> | null
): boolean {
  return task?.externalSource === 'ics';
}

export function getCurrentWeekStartDateKey(refDate: Date = new Date()): string {
  const localDay = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const dow = localDay.getDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  localDay.setDate(localDay.getDate() + diffToMonday);
  return toLocalDateKey(localDay);
}

export function getHolidayForDate(
  dateOrKey: Date | string,
  config?: NationalHolidaysConfig | null
): NationalHoliday | null {
  const effective = config ?? activeHolidaysConfig;
  if (!effective?.enabled || !effective.holidays?.length) return null;

  const key =
    typeof dateOrKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateOrKey.trim())
      ? dateOrKey.trim()
      : toLocalDateKey(dateOrKey);
  if (!key) return null;

  const exact = effective.holidays.find((h) => h.date === key);
  if (exact) return exact;

  const mmdd = key.slice(5);
  return effective.holidays.find((h) => h.recurringYearly && h.date.slice(5) === mmdd) || null;
}

export function isHolidayDate(
  dateOrKey: Date | string,
  config?: NationalHolidaysConfig | null
): boolean {
  return Boolean(getHolidayForDate(dateOrKey, config));
}

export function isBusinessDay(
  date: Date,
  config?: NationalHolidaysConfig | null
): boolean {
  const dow = date.getDay();
  if (dow === 0 || dow === 6) return false;
  return !isHolidayDate(date, config);
}

/**
 * Advances a date to the next business day (Mon–Fri and not a configured holiday),
 * preserving the local wall-clock time-of-day.
 */
export function getNextBusinessDay(
  date: Date,
  config?: NationalHolidaysConfig | null,
  includeCurrentDay = true
): Date {
  let candidate = includeCurrentDay ? new Date(date.getTime()) : addCalendarDaysLocal(date, 1);
  for (let i = 0; i < 366; i++) {
    if (isBusinessDay(candidate, config)) {
      return candidate;
    }
    candidate = addCalendarDaysLocal(candidate, 1);
  }
  return candidate;
}

export interface HolidayShiftResult {
  shifted: boolean;
  startDate: string;
  endDate: string;
  holiday: NationalHoliday | null;
  movedFromKey: string;
  movedToKey: string;
}

export function shiftTaskDatesOutOfHoliday(
  startDateIso: string,
  endDateIso: string,
  config?: NationalHolidaysConfig | null,
  options?: { isAllDay?: boolean; timezone?: string; respectToggle?: boolean }
): HolidayShiftResult {
  const effective = config ?? activeHolidaysConfig;
  const respectToggle = options?.respectToggle !== false;
  const startParsed = safeParseDate(startDateIso);
  const endParsed = safeParseDate(endDateIso);

  if (!startParsed || !endParsed) {
    return {
      shifted: false,
      startDate: startDateIso,
      endDate: endDateIso,
      holiday: null,
      movedFromKey: '',
      movedToKey: '',
    };
  }

  const movedFromKey = options?.isAllDay
    ? toDateKeyInTimeZone(startParsed, options?.timezone)
    : toLocalDateKey(startParsed);

  if (!effective?.enabled || (respectToggle && !effective.autoShiftEnabled)) {
    return {
      shifted: false,
      startDate: startDateIso,
      endDate: endDateIso,
      holiday: null,
      movedFromKey,
      movedToKey: movedFromKey,
    };
  }

  const holiday = getHolidayForDate(movedFromKey, effective);
  if (!holiday) {
    return {
      shifted: false,
      startDate: startDateIso,
      endDate: endDateIso,
      holiday: null,
      movedFromKey,
      movedToKey: movedFromKey,
    };
  }

  const baseDayLocal = options?.isAllDay
    ? parseLocalDateKey(movedFromKey, 9, 0, 0, 0) || startParsed
    : startParsed;
  const nextBusiness = getNextBusinessDay(baseDayLocal, effective, false);
  const movedToKey = toLocalDateKey(nextBusiness);

  if (options?.isAllDay) {
    const endKeyRaw = toDateKeyInTimeZone(endParsed, options?.timezone);
    const startRef = parseLocalDateKey(movedFromKey, 9, 0, 0, 0) || startParsed;
    const endRef = parseLocalDateKey(endKeyRaw >= movedFromKey ? endKeyRaw : movedFromKey, 21, 0, 0, 0) || endParsed;
    const spanDays = Math.max(0, diffCalendarDaysLocal(startRef, endRef));
    const newEndKey = shiftDateKey(movedToKey, spanDays);
    const newStart = parseLocalDateKey(movedToKey, 9, 0, 0, 0) || nextBusiness;
    const newEnd = parseLocalDateKey(newEndKey, 21, 0, 0, 0) || nextBusiness;
    return {
      shifted: true,
      startDate: newStart.toISOString(),
      endDate: newEnd.toISOString(),
      holiday,
      movedFromKey,
      movedToKey,
    };
  }

  const dayDelta = diffCalendarDaysLocal(startParsed, nextBusiness);
  const nextEnd = addCalendarDaysLocal(endParsed, dayDelta);
  // Guard duration integrity across DST transitions
  if (nextEnd.getTime() <= nextBusiness.getTime()) {
    const durMs = Math.max(30 * 60 * 1000, endParsed.getTime() - startParsed.getTime());
    nextEnd.setTime(nextBusiness.getTime() + durMs);
  }

  return {
    shifted: true,
    startDate: nextBusiness.toISOString(),
    endDate: nextEnd.toISOString(),
    holiday,
    movedFromKey,
    movedToKey,
  };
}

export function findTasksFallingOnHolidays(
  tasks: TaskItem[],
  config?: NationalHolidaysConfig | null
): Array<{ task: TaskItem; holiday: NationalHoliday; movedFromKey: string; movedToKey: string }> {
  const effective = config ?? activeHolidaysConfig;
  if (!effective?.enabled || !effective.holidays.length) return [];

  const matches: Array<{
    task: TaskItem;
    holiday: NationalHoliday;
    movedFromKey: string;
    movedToKey: string;
  }> = [];

  for (const task of tasks) {
    if (task.status === 'done' || isHolidayTask(task)) continue;
    const res = shiftTaskDatesOutOfHoliday(task.startDate, task.endDate, effective, {
      isAllDay: task.isAllDay,
      timezone: task.timezone,
      respectToggle: false,
    });
    if (res.shifted && res.holiday) {
      matches.push({
        task,
        holiday: res.holiday,
        movedFromKey: res.movedFromKey,
        movedToKey: res.movedToKey,
      });
    }
  }

  return matches;
}

export interface HolidayTaskSyncPlan {
  nextTasks: TaskItem[];
  upsertedTasks: TaskItem[];
  deletedTaskIds: string[];
  createdCount: number;
  updatedCount: number;
  removedCount: number;
}

export function buildHolidayTaskSyncPlan(
  config: NationalHolidaysConfig,
  existingTasks: TaskItem[],
  options: {
    defaultBoardId: string;
    defaultTypeId: string;
    defaultPriorityId: string;
    validBoardIds?: string[];
    timezone?: string;
    nowIso?: string;
    referenceDate?: Date;
  }
): HolidayTaskSyncPlan {
  const effective = sanitizeHolidaysConfig(config);
  const existingById = new Map<string, TaskItem>();
  const existingHolidayTasks: TaskItem[] = [];
  for (const t of existingTasks) {
    existingById.set(t.id, t);
    if (isHolidayTask(t)) existingHolidayTasks.push(t);
  }

  const shouldShow = effective.enabled && effective.showAsTasks !== false;
  if (!shouldShow || effective.holidays.length === 0) {
    if (existingHolidayTasks.length === 0) {
      return {
        nextTasks: existingTasks,
        upsertedTasks: [],
        deletedTaskIds: [],
        createdCount: 0,
        updatedCount: 0,
        removedCount: 0,
      };
    }
    const deletedSet = new Set(existingHolidayTasks.map((t) => t.id));
    return {
      nextTasks: existingTasks.filter((t) => !deletedSet.has(t.id)),
      upsertedTasks: [],
      deletedTaskIds: Array.from(deletedSet),
      createdCount: 0,
      updatedCount: 0,
      removedCount: deletedSet.size,
    };
  }

  const tz = options.timezone || getLocalIanaTimeZone();
  const refDate = options.referenceDate || new Date();
  const nowIso = options.nowIso || refDate.toISOString();
  const currentYear = refDate.getFullYear();
  const currentWeekStartKey = getCurrentWeekStartDateKey(refDate);
  const validBoards = options.validBoardIds ? new Set(options.validBoardIds) : null;
  const targetBoardId =
    effective.holidayTaskBoardId &&
    (!validBoards || validBoards.has(effective.holidayTaskBoardId))
      ? effective.holidayTaskBoardId
      : options.defaultBoardId;

  const desiredByDate = new Map<string, { name: string; recurringYearly: boolean }>();
  for (const h of effective.holidays) {
    desiredByDate.set(h.date, { name: h.name, recurringYearly: Boolean(h.recurringYearly) });
    if (h.recurringYearly) {
      const mmdd = h.date.slice(5);
      const thisYearKey = `${currentYear}-${mmdd}`;
      if (normalizeHolidayDateKey(thisYearKey) && !desiredByDate.has(thisYearKey)) {
        desiredByDate.set(thisYearKey, { name: h.name, recurringYearly: true });
      }
    }
  }

  const desiredIds = new Set<string>();
  const upsertedTasks: TaskItem[] = [];
  const upsertedById = new Map<string, TaskItem>();
  let createdCount = 0;
  let updatedCount = 0;

  desiredByDate.forEach((info, dateKey) => {
    const taskId = `holiday-task-${dateKey}`;
    desiredIds.add(taskId);
    const startLocal = parseLocalDateKey(dateKey, 9, 0, 0, 0);
    const endLocal = parseLocalDateKey(dateKey, 21, 0, 0, 0);
    if (!startLocal || !endLocal) return;

    const startIso = startLocal.toISOString();
    const endIso = endLocal.toISOString();
    const title = `Feriado: ${info.name}`;
    const description = `Feriado nacional (${info.name}). Las tareas importadas de ICS se mueven al siguiente día hábil; las demás muestran aviso.`;
    const isBeforeCurrentWeek = dateKey < currentWeekStartKey;

    const prev = existingById.get(taskId);
    if (prev) {
      const desiredBoard =
        effective.holidayTaskBoardId &&
        (!validBoards || validBoards.has(effective.holidayTaskBoardId))
          ? effective.holidayTaskBoardId
          : prev.boardId;
      const shouldAutoComplete = isBeforeCurrentWeek && prev.status !== 'done';
      const needsUpdate =
        prev.title !== title ||
        prev.description !== description ||
        prev.startDate !== startIso ||
        prev.endDate !== endIso ||
        prev.isAllDay !== true ||
        prev.isHolidayTask !== true ||
        prev.boardId !== desiredBoard ||
        shouldAutoComplete;
      if (needsUpdate) {
        const updated: TaskItem = {
          ...prev,
          boardId: desiredBoard,
          title,
          description,
          startDate: startIso,
          endDate: endIso,
          isAllDay: true,
          timezone: prev.timezone || tz,
          isHolidayTask: true,
          status: shouldAutoComplete ? 'done' : prev.status,
          completedAt: shouldAutoComplete ? prev.completedAt || endIso : prev.completedAt,
          completionOutcome: shouldAutoComplete
            ? prev.completionOutcome || 'completed'
            : prev.completionOutcome,
          updatedAt: nowIso,
        };
        upsertedTasks.push(updated);
        upsertedById.set(taskId, updated);
        updatedCount++;
      }
    } else {
      const created: TaskItem = {
        id: taskId,
        boardId: targetBoardId,
        title,
        description,
        status: isBeforeCurrentWeek ? 'done' : 'todo',
        startDate: startIso,
        endDate: endIso,
        isAllDay: true,
        timezone: tz,
        completedAt: isBeforeCurrentWeek ? endIso : null,
        completionOutcome: isBeforeCurrentWeek ? 'completed' : null,
        priority: options.defaultPriorityId,
        type: options.defaultTypeId,
        tags: [],
        attachments: [],
        comments: [],
        reminders: [],
        notificationConfig: { enabled: false, toneMode: 'inherit_type' },
        isHolidayTask: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      upsertedTasks.push(created);
      upsertedById.set(taskId, created);
      createdCount++;
    }
  });

  const deletedTaskIds: string[] = [];
  const deletedSet = new Set<string>();
  for (const t of existingHolidayTasks) {
    if (!desiredIds.has(t.id)) {
      deletedTaskIds.push(t.id);
      deletedSet.add(t.id);
    }
  }

  if (upsertedTasks.length === 0 && deletedTaskIds.length === 0) {
    return {
      nextTasks: existingTasks,
      upsertedTasks: [],
      deletedTaskIds: [],
      createdCount: 0,
      updatedCount: 0,
      removedCount: 0,
    };
  }

  const nextTasks: TaskItem[] = [];
  for (const t of existingTasks) {
    if (deletedSet.has(t.id)) continue;
    nextTasks.push(upsertedById.get(t.id) || t);
  }
  for (const created of upsertedTasks) {
    if (!existingById.has(created.id)) {
      nextTasks.push(created);
    }
  }

  return {
    nextTasks,
    upsertedTasks,
    deletedTaskIds,
    createdCount,
    updatedCount,
    removedCount: deletedTaskIds.length,
  };
}

function parseBoolToken(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  const s = String(val ?? '').trim().toLowerCase();
  return ['true', '1', 'si', 'sí', 'yes', 'y', 'anual', 'yearly'].includes(s);
}

function isBoolTokenValue(val: string): boolean {
  const s = stripAccentsLower(val.trim());
  return ['true', 'false', '1', '0', 'si', 'no', 'yes', 'y', 'n', 'anual', 'yearly'].includes(s);
}

function splitCsvLineRespectingQuotes(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out.map((p) => p.replace(/^["']|["']$/g, '').trim());
}

const LEADING_DATE_RE = new RegExp(
  '^(?:' +
    '\\d{4}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{1,2}' +
    '|\\d{1,2}\\s*[-/.]\\s*\\d{1,2}\\s*[-/.]\\s*\\d{2,4}' +
    '|\\d{8}' +
    '|\\d{1,2}(?:\\s+de\\s+|\\s+|[-/.])[a-záéíóúñ]{3,12}\\.?(?:\\s+(?:de|del)\\s+|\\s+|[-/.])\\d{2,4}' +
    '|[a-záéíóúñ]{3,12}\\.?\\s+\\d{1,2},?\\s+\\d{2,4}' +
  ')',
  'i'
);

/**
 * Parses bulk holiday lists from JSON, CSV/TSV, or plain lines like:
 *  - 2026-01-01, Año Nuevo, si
 *  - 24/12/2030, Nochebuena
 *  - 01/05/2026 - Día del Trabajo
 *  - - 25.12.2030 Navidad
 *  - Nochebuena, 24/12/2030
 *  - 24 de diciembre de 2030, Nochebuena
 */
export function parseBulkHolidaysInput(rawText: string): {
  items: NationalHoliday[];
  errors: string[];
} {
  const cleaned = cleanInvisibleChars(rawText).trim();
  if (!cleaned) return { items: [], errors: ['No hay datos para importar.'] };

  const items: NationalHoliday[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  let truncated = false;

  const pushItem = (dateRaw: string, nameRaw: string, recurringYearly: boolean, sourceLabel: string) => {
    const dateKey = normalizeHolidayDateKey(dateRaw);
    if (!dateKey) {
      errors.push(`Fecha inválida en "${sourceLabel}"`);
      return;
    }
    if (seen.has(dateKey)) return;
    if (items.length >= MAX_HOLIDAYS) {
      truncated = true;
      return;
    }
    seen.add(dateKey);
    const cleanName = cleanInvisibleChars(nameRaw)
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim()
      .slice(0, MAX_HOLIDAY_NAME);
    items.push({
      id: `hol-${dateKey}`,
      date: dateKey,
      name: cleanName || 'Feriado nacional',
      recurringYearly,
    });
  };

  if (cleaned.startsWith('[') || cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.holidays)
        ? parsed.holidays
        : null;
      if (!list) {
        return { items: [], errors: ['El JSON debe ser una lista de feriados o contener la propiedad "holidays".'] };
      }
      list.forEach((entry: any, idx: number) => {
        if (typeof entry === 'string') {
          pushItem(entry, 'Feriado nacional', false, `elemento ${idx + 1}`);
        } else if (entry && typeof entry === 'object') {
          const d = entry.date || entry.fecha || '';
          const n = entry.name || entry.nombre || entry.title || 'Feriado nacional';
          const rec = parseBoolToken(entry.recurringYearly ?? entry.recurring ?? entry.anual);
          pushItem(String(d), String(n), rec, `elemento ${idx + 1}`);
        }
      });
      if (truncated) {
        errors.push(`Se importaron los primeros ${MAX_HOLIDAYS} feriados (límite máximo).`);
      }
      return { items, errors };
    } catch {
      return { items: [], errors: ['El contenido JSON no es válido.'] };
    }
  }

  const lines = cleaned.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = cleanInvisibleChars(lines[i]).trim();
    if (!line || line.startsWith('#')) continue;

    // Unwrap a line wrapped completely in matching quotes: "24/12/2030, Nochebuena"
    if (
      line.length >= 2 &&
      ((line.startsWith('"') && line.endsWith('"') && line.slice(1, -1).indexOf('"') === -1) ||
        (line.startsWith("'") && line.endsWith("'") && line.slice(1, -1).indexOf("'") === -1))
    ) {
      line = line.slice(1, -1).trim();
    }

    // Strip leading bullets or list numbers ("- ", "• ", "* ", "1. ", "1) ")
    line = line.replace(/^(?:[-*•◦▪‣–—]+|\d{1,3}[.)])\s+/, '').trim();
    if (!line) continue;

    // Skip CSV/table header lines regardless of blank lines above
    if (/^(date|fecha)\s*[,;|\t]/i.test(line) || /^(nombre|name|feriado)\s*[,;|\t]\s*(date|fecha)/i.test(line)) {
      continue;
    }

    // 1. Check if the line starts with a recognized date token (preserves commas inside names!)
    const leadMatch = line.match(LEADING_DATE_RE);
    if (leadMatch) {
      const candidateDate = leadMatch[0];
      const normalized = normalizeHolidayDateKey(candidateDate);
      if (normalized) {
        let rest = line.slice(candidateDate.length).trim();
        let namePart = 'Feriado nacional';
        let rec = false;

        if (rest) {
          // Strip leading delimiter between date and name
          rest = rest.replace(/^(?:[,;|\t:]|[-–—→])+\s*/, '').trim();
          // Check optional trailing recurrence token separated by comma/semicolon/pipe/tab
          const trailingSep = rest.match(/^(.*?)[\s]*[,;|\t]\s*([^,;|\t]+)$/);
          if (trailingSep && isBoolTokenValue(trailingSep[2])) {
            namePart = trailingSep[1].trim() || 'Feriado nacional';
            rec = parseBoolToken(trailingSep[2]);
          } else {
            namePart = rest.replace(/[,;|\t]+$/, '').trim() || 'Feriado nacional';
          }
        }

        pushItem(normalized, namePart, rec, line);
        continue;
      }
    }

    // 2. Fallback: delimited line (CSV/TSV/pipe), supporting both date-first and name-first
    const sepMatch = line.match(/[,;|\t]/);
    if (sepMatch) {
      const parts = splitCsvLineRespectingQuotes(line, sepMatch[0]);
      if (parts.length >= 2) {
        const firstDate = normalizeHolidayDateKey(parts[0]);
        const secondDate = !firstDate ? normalizeHolidayDateKey(parts[1]) : null;
        if (firstDate) {
          let rec = false;
          let nameParts = parts.slice(1);
          if (nameParts.length >= 2 && isBoolTokenValue(nameParts[nameParts.length - 1])) {
            rec = parseBoolToken(nameParts[nameParts.length - 1]);
            nameParts = nameParts.slice(0, -1);
          }
          pushItem(firstDate, nameParts.join(', ') || 'Feriado nacional', rec, line);
          continue;
        }
        if (secondDate) {
          const rec = parts.length >= 3 && isBoolTokenValue(parts[2]) ? parseBoolToken(parts[2]) : false;
          pushItem(secondDate, parts[0] || 'Feriado nacional', rec, line);
          continue;
        }
      }
      errors.push(`Fecha inválida en "${line}"`);
      continue;
    }

    // 3. Name-first separated by dash or colon: "Nochebuena - 24/12/2030"
    const tailMatch = line.match(/^(.*?)\s*[-–—:]\s*([^\-–—:]+)$/);
    if (tailMatch) {
      const tailDate = normalizeHolidayDateKey(tailMatch[2]);
      if (tailDate) {
        pushItem(tailDate, tailMatch[1] || 'Feriado nacional', false, line);
        continue;
      }
    }

    errors.push(`No se pudo leer la línea "${line}"`);
  }

  if (truncated) {
    errors.push(`Se importaron los primeros ${MAX_HOLIDAYS} feriados (límite máximo).`);
  }

  return { items, errors };
}

export function exportHolidaysToCsv(holidays: NationalHoliday[]): string {
  const esc = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const header = 'fecha,nombre,anual';
  const rows = holidays
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((h) => `${h.date},${esc(h.name)},${h.recurringYearly ? 'si' : 'no'}`);
  return `\uFEFF${[header, ...rows].join('\r\n')}`;
}
