import {
  Board,
  CustomPriorityDefinition,
  CustomTag,
  CustomTypeDefinition,
  RecurrenceRule,
  TaskItem,
  TaskNotificationConfig,
  TaskReminder,
  TaskStatus,
} from '../types';
import { exportTextFile, ExportDownloadResult } from './fileExport';
import { getLocalIanaTimeZone, shiftDateKey, toDateKeyInTimeZone } from './dateTime';

export interface ParsedIcsEvent {
  externalEventId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  isAllDay?: boolean;
  timezone?: string;
  meetingUrl?: string;
  location?: string;
  organizer?: string;
  calendarName: string;
  originBoardId?: string;
  originBoardName?: string;
  kronoStatus?: TaskStatus;
  completedAt?: string | null;
  completionOutcome?: 'completed' | 'missed' | null;
  priority?: string;
  type?: string;
  tags?: string[];
  assignee?: string;
  dependsOnPerson?: string;
}

export interface DetectedOriginBoard {
  id: string;
  name: string;
  count: number;
}

export interface ParsedIcsResult {
  events: ParsedIcsEvent[];
  cancelledEventIds: string[];
  cancelledUidPrefixes: string[];
  calendarName: string;
  originBoards: DetectedOriginBoard[];
}

interface RawIcsProp {
  value: string;
  params: string;
}

interface RawVEvent {
  props: Record<string, RawIcsProp>;
  exdates: RawIcsProp[];
  rdates?: RawIcsProp[];
}

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else {
      unfolded.push(line);
    }
  }
  return unfolded;
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function isCancelledEventTitle(rawTitle?: string): boolean {
  const clean = (rawTitle || '').trim();
  if (!clean) return false;
  return /^(?:cancelad[oa]|cancell?ed)\s*(?:[:\-–]|$)/i.test(clean);
}

export type TitleStatusPrefixKind = 'followup' | 'completed';

export function detectTitleStatusPrefix(
  rawTitle?: string
): { kind: TitleStatusPrefixKind; status: TaskStatus } | null {
  const clean = (rawTitle || '').replace(/^[\s\u200B\uFEFF]+/, '');
  if (!clean) return null;
  if (/^(?:✅|✔️|☑️|✔|☑)\uFE0F?/u.test(clean)) {
    return { kind: 'completed', status: 'done' };
  }
  if (/^🚩\uFE0F?/u.test(clean)) {
    return { kind: 'followup', status: 'todo' };
  }
  return null;
}

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'Greenwich Standard Time': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'Central Europe Standard Time': 'Europe/Budapest',
  'E. Europe Standard Time': 'Europe/Bucharest',
  'SA Western Standard Time': 'America/Caracas',
  'Venezuela Standard Time': 'America/Caracas',
  'SA Pacific Standard Time': 'America/Bogota',
  'SA Eastern Standard Time': 'America/Cayenne',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Central Brazilian Standard Time': 'America/Cuiaba',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'Pacific SA Standard Time': 'America/Santiago',
  'Eastern Standard Time': 'America/New_York',
  'Eastern Standard Time (Mexico)': 'America/Cancun',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Central America Standard Time': 'America/Guatemala',
  'Mountain Standard Time': 'America/Denver',
  'Mountain Standard Time (Mexico)': 'America/Mazatlan',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Pacific Standard Time (Mexico)': 'America/Tijuana',
  'Atlantic Standard Time': 'America/Halifax',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'India Standard Time': 'Asia/Kolkata',
};

function resolveIanaTimeZone(tzRaw: string): string {
  let cleaned = tzRaw.replace(/^"|"$/g, '').trim();
  if (!cleaned) return '';
  if (WINDOWS_TO_IANA_TZ[cleaned]) return WINDOWS_TO_IANA_TZ[cleaned];
  cleaned = cleaned.replace(/^\/[^/]+\//, '');
  if (WINDOWS_TO_IANA_TZ[cleaned]) return WINDOWS_TO_IANA_TZ[cleaned];
  return cleaned;
}

function parseFixedUtcOffsetMs(tzStr: string): number | null {
  const m = tzStr.match(/^(?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const hours = Number(m[2] || '0');
  const mins = Number(m[3] || '0');
  return sign * (hours * 60 + mins) * 60 * 1000;
}

function getTimeZoneOffsetMs(timeZone: string, utcTimestampMs: number): number | null {
  const fixedOffset = parseFixedUtcOffsetMs(timeZone);
  if (fixedOffset !== null) return fixedOffset;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(new Date(utcTimestampMs));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const tzAsUtc = Date.UTC(
      map.year,
      (map.month || 1) - 1,
      map.day || 1,
      map.hour === 24 ? 0 : map.hour || 0,
      map.minute || 0,
      map.second || 0
    );
    return tzAsUtc - utcTimestampMs;
  } catch {
    return null;
  }
}

function parseIcsDateValue(
  rawValue: string,
  paramsStr: string
): { date: Date; isAllDay: boolean; timezone?: string } | null {
  const value = rawValue.trim();
  const isAllDay =
    (paramsStr.toUpperCase().includes('VALUE=DATE') && !paramsStr.toUpperCase().includes('VALUE=DATE-TIME')) ||
    /^\d{8}$/.test(value);

  // Format: YYYYMMDD
  if (/^\d{8}$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6)) - 1;
    const day = Number(value.slice(6, 8));
    return { date: new Date(year, month, day, 9, 0, 0), isAllDay: true, timezone: getLocalIanaTimeZone() };
  }

  // Format: YYYYMMDDTHHmmss(Z)?
  const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const isUtc = Boolean(match[7]);

  if (isUtc) {
    return { date: new Date(Date.UTC(year, month, day, hour, minute, second)), isAllDay: false, timezone: 'UTC' };
  }

  // Check TZID parameter if present (two-pass fixed-point offset resolution for DST transitions)
  const tzMatch = paramsStr.match(/TZID=([^;:]+)/i);
  const tzResolved = tzMatch ? resolveIanaTimeZone(tzMatch[1]) : '';

  if (tzResolved) {
    const utcGuess = Date.UTC(year, month, day, hour, minute, second);
    const off1 = getTimeZoneOffsetMs(tzResolved, utcGuess);
    if (off1 !== null) {
      const pass1 = utcGuess - off1;
      const off2 = getTimeZoneOffsetMs(tzResolved, pass1);
      const finalMs = utcGuess - (off2 !== null ? off2 : off1);
      return { date: new Date(finalMs), isAllDay: false, timezone: tzResolved };
    }
  }

  const localApprox = new Date(year, month, day, hour, minute, second);
  return { date: localApprox, isAllDay };
}

function extractMeetingLink(text: string): string | undefined {
  const match = text.match(/https:\/\/(?:teams\.microsoft\.com|meet\.google\.com|[\w.-]*zoom\.us)\/[^\s<>"')]+/i);
  return match ? match[0] : undefined;
}

interface ByDayRule {
  day: number;
  ordinal?: number;
}

interface ParsedRRule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count?: number;
  until?: Date;
  byDay?: number[];
  byDayRules?: ByDayRule[];
  byMonthDay?: number[];
  byMonth?: number[];
  bySetPos?: number[];
  wkst?: number;
}

const ICS_WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function parseIntList(raw: string | undefined, min: number, max: number, allowZero = false): number[] | undefined {
  if (!raw) return undefined;
  const nums = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= min && n <= max && (allowZero || n !== 0));
  return nums.length > 0 ? Array.from(new Set(nums)) : undefined;
}

function parseRRule(rruleRaw: string): ParsedRRule | null {
  const parts: Record<string, string> = {};
  for (const item of rruleRaw.split(';')) {
    const [k, v] = item.split('=');
    if (k && v) parts[k.trim().toUpperCase()] = v.trim();
  }
  const freq = parts.FREQ as ParsedRRule['freq'] | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const interval = Math.max(1, Number(parts.INTERVAL || '1') || 1);
  const count = parts.COUNT ? Number(parts.COUNT) : undefined;
  const untilRaw = parts.UNTIL?.trim() || '';
  let untilDate: Date | undefined;
  if (untilRaw) {
    const untilParsed = parseIcsDateValue(untilRaw, '');
    if (untilParsed) {
      untilDate = untilParsed.isAllDay
        ? new Date(
            untilParsed.date.getFullYear(),
            untilParsed.date.getMonth(),
            untilParsed.date.getDate(),
            23,
            59,
            59,
            999
          )
        : untilParsed.date;
    }
  }

  let byDay: number[] | undefined;
  let byDayRules: ByDayRule[] | undefined;
  if (parts.BYDAY) {
    const rules: ByDayRule[] = [];
    for (const token of parts.BYDAY.split(',')) {
      const m = token.trim().toUpperCase().match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
      if (!m) continue;
      const day = ICS_WEEKDAY_MAP[m[2]];
      const ordinal = m[1] ? Number(m[1]) : undefined;
      if (ordinal !== undefined && (ordinal === 0 || ordinal < -53 || ordinal > 53)) continue;
      rules.push({ day, ordinal });
    }
    if (rules.length > 0) {
      byDayRules = rules;
      byDay = Array.from(new Set(rules.map((r) => r.day)));
    }
  }

  const byMonthDay = parseIntList(parts.BYMONTHDAY, -31, 31);
  const byMonth = parseIntList(parts.BYMONTH, 1, 12);
  const bySetPos = parseIntList(parts.BYSETPOS, -366, 366);
  const wkst = parts.WKST ? ICS_WEEKDAY_MAP[parts.WKST.trim().toUpperCase()] : undefined;

  return {
    freq,
    interval,
    count,
    until: untilDate,
    byDay,
    byDayRules,
    byMonthDay,
    byMonth,
    bySetPos,
    wkst,
  };
}

function localYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const ASSIGNEE_LINE_REGEX =
  /^(?:[-*•]\s*)?(?:asignado(?:\s+a)?|responsable|encargado|assignee)\s*[:\-]\s*(.*)$/i;

const EMAIL_ID_LINE_REGEX =
  /^(?:[-*•]\s*)?(?:id\.?\s*(?:de\s*)?(?:correo|e-?mail|mensaje|conversaci[oó]n)|(?:correo|e-?mail|message|conversation|internet\s*message|outlook\s*item)\s*id|(?:idcorreo|emailid|messageid|conversationid))\s*[:=\-]\s*.*$/i;

function normalizeDescriptionText(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\u00A0/g, ' ');
  if (/<[a-z!/][^>]*>/i.test(text)) {
    text = text
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(?:p|div|li|tr|h[1-6]|blockquote)\s*>/gi, '\n')
      .replace(/<\s*(?:p|div|li|tr|h[1-6]|blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
  }
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function isPlaceholderAssignee(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    !lower ||
    lower === '-' ||
    lower === '--' ||
    lower === 'n/a' ||
    lower === 'na' ||
    lower === 'ninguno' ||
    lower === 'ninguna' ||
    lower === 'sin asignar' ||
    lower === 'unassigned'
  );
}

function extractAssigneeFromDescription(rawDescText: string): {
  assignee?: string;
  cleanedText: string;
} {
  const normalized = normalizeDescriptionText(rawDescText);
  if (!normalized) return { cleanedText: '' };

  let extractedAssignee: string | undefined;
  const keptLines: string[] = [];

  for (const line of normalized.split('\n')) {
    const trimmed = line.trim();
    if (EMAIL_ID_LINE_REGEX.test(trimmed)) {
      continue;
    }
    const match = trimmed.match(ASSIGNEE_LINE_REGEX);
    if (match) {
      const candidate = match[1].trim();
      if (!extractedAssignee && !isPlaceholderAssignee(candidate)) {
        extractedAssignee = candidate;
      }
      continue;
    }
    keptLines.push(line);
  }

  return {
    assignee: extractedAssignee,
    cleanedText: keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
  };
}

function extractCommonEventFields(current: Record<string, RawIcsProp>) {
  const title = unescapeIcsText(current.SUMMARY?.value || 'Evento sin título');
  const rawDesc = unescapeIcsText(current.DESCRIPTION?.value || '');
  const rawAltDesc = unescapeIcsText(current['X-ALT-DESC']?.value || '');
  const location = unescapeIcsText(current.LOCATION?.value || '');
  const teamsUrlProp = current['X-MICROSOFT-SKYPETEAMSMEETINGURL']?.value?.trim();
  const googleConfProp = current['X-GOOGLE-CONFERENCE']?.value?.trim();
  const urlProp = current.URL?.value?.trim();

  const { assignee: descAssignee, cleanedText: cleanedDesc } =
    extractAssigneeFromDescription(rawDesc);
  const altDescAssignee = !descAssignee && rawAltDesc
    ? extractAssigneeFromDescription(rawAltDesc).assignee
    : undefined;

  const meetingUrl =
    teamsUrlProp ||
    googleConfProp ||
    extractMeetingLink(`${location}\n${cleanedDesc || rawDesc}`) ||
    (urlProp && /^https?:\/\//i.test(urlProp) ? urlProp : undefined);

  let organizer = '';
  if (current.ORGANIZER) {
    const cnMatch = current.ORGANIZER.params.match(/CN=([^;:]+)/i);
    organizer = cnMatch
      ? unescapeIcsText(cnMatch[1].replace(/^"|"$/g, ''))
      : current.ORGANIZER.value.replace(/^mailto:/i, '').trim();
  }

  const descParts: string[] = [];
  if (organizer) descParts.push(`Organizador: ${organizer}`);
  if (location) descParts.push(`Ubicación: ${location}`);
  if (cleanedDesc) descParts.push(cleanedDesc);

  const originBoardId = unescapeIcsText(current['X-KRONOTASK-BOARD-ID']?.value || '') || undefined;
  const rawCategories = current.CATEGORIES?.value || '';
  const nonAssigneeCategories: string[] = [];
  let categoryAssignee: string | undefined;
  if (rawCategories) {
    const rawParts = rawCategories.split(/(?<!\\),/);
    for (const part of rawParts) {
      const cleaned = unescapeIcsText(part).trim();
      if (!cleaned) continue;
      if (EMAIL_ID_LINE_REGEX.test(cleaned)) continue;
      const assigneeMatch = cleaned.match(ASSIGNEE_LINE_REGEX);
      if (assigneeMatch) {
        const extracted = assigneeMatch[1].trim();
        if (!categoryAssignee && !isPlaceholderAssignee(extracted)) {
          categoryAssignee = extracted;
        }
      } else {
        nonAssigneeCategories.push(cleaned);
      }
    }
  }
  const explicitAssignee = unescapeIcsText(current['X-KRONOTASK-ASSIGNEE']?.value || '').trim();
  const assignee =
    (!isPlaceholderAssignee(explicitAssignee) ? explicitAssignee : undefined) ||
    descAssignee ||
    altDescAssignee ||
    categoryAssignee ||
    undefined;
  const explicitDependsOn = unescapeIcsText(current['X-KRONOTASK-DEPENDS-ON']?.value || '').trim();
  const dependsOnPerson = !isPlaceholderAssignee(explicitDependsOn) ? explicitDependsOn : undefined;
  const categoriesVal = nonAssigneeCategories[0]?.trim();
  const originBoardName =
    unescapeIcsText(current['X-KRONOTASK-BOARD-NAME']?.value || '') ||
    categoriesVal ||
    undefined;

  const rawStatus = (current['X-KRONOTASK-STATUS']?.value || '').trim();
  const stdStatus = (current.STATUS?.value || '').trim().toUpperCase();
  const percentComplete = Number(current['PERCENT-COMPLETE']?.value || '0');
  const prefixStatus = detectTitleStatusPrefix(title);
  const kronoStatus: TaskStatus | undefined =
    rawStatus && ['todo', 'in_progress', 'waiting', 'in_review', 'done'].includes(rawStatus)
      ? (rawStatus as TaskStatus)
      : stdStatus === 'COMPLETED' || percentComplete >= 100
      ? 'done'
      : prefixStatus?.status;

  const completedAtRaw = (current['X-KRONOTASK-COMPLETED-AT']?.value || '').trim();
  const completedProp = current.COMPLETED
    ? parseIcsDateValue(current.COMPLETED.value, current.COMPLETED.params)?.date.toISOString()
    : undefined;
  const completedAt =
    completedAtRaw ||
    completedProp ||
    (kronoStatus === 'done' && !prefixStatus ? new Date().toISOString() : undefined);

  const outcomeRaw = (current['X-KRONOTASK-OUTCOME']?.value || '').trim();
  const completionOutcome: 'completed' | 'missed' | undefined =
    outcomeRaw === 'missed'
      ? 'missed'
      : outcomeRaw === 'completed' || kronoStatus === 'done'
      ? 'completed'
      : undefined;

  const priority = unescapeIcsText(current['X-KRONOTASK-PRIORITY']?.value || '') || undefined;
  const type = unescapeIcsText(current['X-KRONOTASK-TYPE']?.value || '') || undefined;
  let tags: string[] | undefined;
  if (current['X-KRONOTASK-TAGS']?.value) {
    try {
      const parsedTags = JSON.parse(unescapeIcsText(current['X-KRONOTASK-TAGS'].value));
      if (Array.isArray(parsedTags)) {
        tags = parsedTags.map((s) => String(s)).filter(Boolean);
      }
    } catch {
      // ignore invalid tags
    }
  }

  if (prefixStatus?.kind === 'followup') {
    const mergedTags = Array.isArray(tags) ? [...tags] : [];
    if (!mergedTags.some((t) => t.toLowerCase() === 'seguimiento')) {
      mergedTags.push('Seguimiento');
    }
    tags = mergedTags;
  }

  return {
    title,
    description: descParts.join('\n\n'),
    meetingUrl,
    location: location || undefined,
    organizer: organizer || undefined,
    originBoardId,
    originBoardName,
    kronoStatus,
    completedAt: completedAt ?? null,
    completionOutcome: completionOutcome ?? null,
    priority,
    type,
    tags,
    assignee,
    dependsOnPerson,
  };
}

function parseIcsDurationMs(raw?: string): number | null {
  if (!raw) return null;
  const match = raw
    .trim()
    .toUpperCase()
    .match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match || match[1] === '-') return null;
  const weeks = Number(match[2] || 0);
  const days = Number(match[3] || 0);
  const hours = Number(match[4] || 0);
  const mins = Number(match[5] || 0);
  const secs = Number(match[6] || 0);
  const totalMs =
    ((weeks * 7 + days) * 86400 + hours * 3600 + mins * 60 + secs) * 1000;
  return totalMs > 0 ? totalMs : null;
}

function parseStartAndEnd(current: Record<string, RawIcsProp>): {
  startDate: Date;
  endDate: Date;
  isAllDay: boolean;
  timezone?: string;
} | null {
  const dtStartRaw = current.DTSTART;
  const dueRaw = current.DUE;

  if (!dtStartRaw && dueRaw) {
    const dueParsed = parseIcsDateValue(dueRaw.value, dueRaw.params);
    if (!dueParsed) return null;
    if (dueParsed.isAllDay) {
      return {
        startDate: dueParsed.date,
        endDate: new Date(
          dueParsed.date.getFullYear(),
          dueParsed.date.getMonth(),
          dueParsed.date.getDate(),
          21,
          0,
          0
        ),
        isAllDay: true,
        timezone: dueParsed.timezone,
      };
    }
    return {
      startDate: new Date(dueParsed.date.getTime() - 60 * 60 * 1000),
      endDate: dueParsed.date,
      isAllDay: false,
      timezone: dueParsed.timezone,
    };
  }

  if (!dtStartRaw) return null;
  const startParsed = parseIcsDateValue(dtStartRaw.value, dtStartRaw.params);
  if (!startParsed) return null;

  let endDate: Date;
  const endProp = current.DTEND || current.DUE;
  const durationMs = !endProp ? parseIcsDurationMs(current.DURATION?.value) : null;
  if (endProp) {
    const endParsed = parseIcsDateValue(endProp.value, endProp.params);
    if (endParsed) {
      if (startParsed.isAllDay && endParsed.isAllDay) {
        // RFC 5545 DTEND for VALUE=DATE is exclusive (next day); map inclusive last day end to 21:00 DST-safe
        endDate = new Date(
          endParsed.date.getFullYear(),
          endParsed.date.getMonth(),
          endParsed.date.getDate() - 1,
          21,
          0,
          0
        );
      } else {
        endDate = startParsed.isAllDay
          ? new Date(endParsed.date.getTime() - 60 * 1000)
          : endParsed.date;
      }
    } else {
      endDate = startParsed.isAllDay
        ? new Date(startParsed.date.getFullYear(), startParsed.date.getMonth(), startParsed.date.getDate(), 21, 0, 0)
        : new Date(startParsed.date.getTime() + 60 * 60 * 1000);
    }
  } else if (durationMs !== null) {
    if (startParsed.isAllDay) {
      const spanDays = Math.max(1, Math.round(durationMs / 86_400_000));
      endDate = new Date(
        startParsed.date.getFullYear(),
        startParsed.date.getMonth(),
        startParsed.date.getDate() + spanDays - 1,
        21,
        0,
        0
      );
    } else {
      endDate = new Date(startParsed.date.getTime() + durationMs);
    }
  } else {
    endDate = startParsed.isAllDay
      ? new Date(startParsed.date.getFullYear(), startParsed.date.getMonth(), startParsed.date.getDate(), 21, 0, 0)
      : new Date(startParsed.date.getTime() + 60 * 60 * 1000);
  }

  if (endDate.getTime() <= startParsed.date.getTime()) {
    endDate = startParsed.isAllDay
      ? new Date(startParsed.date.getFullYear(), startParsed.date.getMonth(), startParsed.date.getDate(), 21, 0, 0)
      : new Date(startParsed.date.getTime() + 30 * 60 * 1000);
  }

  return { startDate: startParsed.date, endDate, isAllDay: startParsed.isAllDay, timezone: startParsed.timezone };
}

export interface ParseIcsOptions {
  alwaysIncludeEventIds?: Set<string>;
}

export function parseIcsContentDetailed(
  icsRaw: string,
  calendarName: string,
  windowStartMs: number,
  windowEndMs: number,
  options?: ParseIcsOptions
): ParsedIcsResult {
  const lines = unfoldIcsLines(icsRaw);
  const rawEvents: RawVEvent[] = [];
  let calTitle = calendarName;

  let inBlock: 'VEVENT' | 'VTODO' | null = null;
  let current: RawVEvent = { props: {}, exdates: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!inBlock && trimmed.toUpperCase().startsWith('X-WR-CALNAME:')) {
      const nameVal = unescapeIcsText(trimmed.slice('X-WR-CALNAME:'.length));
      if (nameVal) calTitle = nameVal;
      continue;
    }

    const upperTrimmed = trimmed.toUpperCase();
    if (upperTrimmed === 'BEGIN:VEVENT' || upperTrimmed === 'BEGIN:VTODO') {
      inBlock = upperTrimmed === 'BEGIN:VTODO' ? 'VTODO' : 'VEVENT';
      current = { props: {}, exdates: [], rdates: [] };
      continue;
    }

    if (
      (inBlock === 'VEVENT' && upperTrimmed === 'END:VEVENT') ||
      (inBlock === 'VTODO' && upperTrimmed === 'END:VTODO')
    ) {
      inBlock = null;
      rawEvents.push(current);
      continue;
    }

    if (!inBlock) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyAndParams = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = keyAndParams.indexOf(';');
    const propName = (semiIdx >= 0 ? keyAndParams.slice(0, semiIdx) : keyAndParams).toUpperCase();
    const params = semiIdx >= 0 ? keyAndParams.slice(semiIdx + 1) : '';

    if (propName === 'EXDATE') {
      current.exdates.push({ value, params });
    } else if (propName === 'RDATE') {
      current.rdates = current.rdates || [];
      current.rdates.push({ value, params });
    } else if (propName === 'CATEGORIES' && current.props.CATEGORIES) {
      current.props.CATEGORIES = {
        value: `${current.props.CATEGORIES.value},${value}`,
        params: current.props.CATEGORIES.params || params,
      };
    } else {
      current.props[propName] = { value, params };
    }
  }

  const events: ParsedIcsEvent[] = [];
  const cancelledEventIdSet = new Set<string>();
  const cancelledUidPrefixSet = new Set<string>();

  interface OverrideEntry {
    rawRecId: string;
    recMs: number;
    recOccDateTag: string;
    recLocalDate: string;
    isAllDay: boolean;
    cancelled: boolean;
    raw: RawVEvent;
  }

  const overridesByUid = new Map<string, OverrideEntry[]>();
  const regularAndMasterEvents: RawVEvent[] = [];

  // Pass 1: separate RECURRENCE-ID overrides from master / single events
  for (const raw of rawEvents) {
    const recProp = raw.props['RECURRENCE-ID'];
    const uidRaw = raw.props.UID?.value?.trim();
    if (recProp && uidRaw) {
      const recParsed = parseIcsDateValue(recProp.value, recProp.params);
      if (recParsed) {
        const status = raw.props.STATUS?.value?.toUpperCase().trim() || '';
        const summaryTitle = unescapeIcsText(raw.props.SUMMARY?.value || '');
        const isCancelled = status === 'CANCELLED' || isCancelledEventTitle(summaryTitle);
        const recOccDateTag = recParsed.isAllDay
          ? localYmd(recParsed.date)
          : recParsed.date.toISOString().slice(0, 10);
        const list = overridesByUid.get(uidRaw) || [];
        list.push({
          rawRecId: recProp.value.trim(),
          recMs: recParsed.date.getTime(),
          recOccDateTag,
          recLocalDate: localYmd(recParsed.date),
          isAllDay: recParsed.isAllDay,
          cancelled: isCancelled,
          raw,
        });
        overridesByUid.set(uidRaw, list);
        if (isCancelled) {
          cancelledEventIdSet.add(`${uidRaw}::${recOccDateTag}`);
          cancelledEventIdSet.add(`${uidRaw}::${recProp.value.trim()}`);
        }
        continue;
      }
    }
    regularAndMasterEvents.push(raw);
  }

  // Pass 2: process master / single events
  for (const raw of regularAndMasterEvents) {
    const { props, exdates } = raw;
    const status = props.STATUS?.value?.toUpperCase().trim() || '';
    const summaryTitle = unescapeIcsText(props.SUMMARY?.value || '');
    const isCancelled = status === 'CANCELLED' || isCancelledEventTitle(summaryTitle);
    const dtInfo = parseStartAndEnd(props);
    const baseUid = (
      props.UID?.value ||
      (dtInfo ? `${dtInfo.startDate.toISOString()}-${props.SUMMARY?.value || ''}` : props.SUMMARY?.value || '')
    ).trim();

    if (isCancelled) {
      if (baseUid) {
        if (props.RRULE) {
          cancelledUidPrefixSet.add(`${baseUid}::`);
        } else {
          cancelledEventIdSet.add(baseUid);
        }
      }
      continue;
    }

    if (!dtInfo) continue;

    const { startDate, endDate, isAllDay, timezone } = dtInfo;
    const durationMs = endDate.getTime() - startDate.getTime();
    const fields = extractCommonEventFields(props);
    const rrule = props.RRULE ? parseRRule(props.RRULE.value) : null;

    if (rrule) {
      // Collect EXDATE exclusions
      const excludedEntries: { ms: number; dateTag: string; localDate: string; isAllDay: boolean }[] = [];
      for (const ex of exdates) {
        const parts = ex.value.split(',').map((s) => s.trim()).filter(Boolean);
        for (const p of parts) {
          const parsedEx = parseIcsDateValue(p, ex.params);
          if (parsedEx) {
            const dateTag = parsedEx.isAllDay
              ? localYmd(parsedEx.date)
              : parsedEx.date.toISOString().slice(0, 10);
            excludedEntries.push({
              ms: parsedEx.date.getTime(),
              dateTag,
              localDate: localYmd(parsedEx.date),
              isAllDay: parsedEx.isAllDay,
            });
            cancelledEventIdSet.add(`${baseUid}::${dateTag}`);
          }
        }
      }

      const uidOverrides = overridesByUid.get(baseUid) || [];
      const masterDayOfMonth = startDate.getDate();
      const masterMonth = startDate.getMonth();
      const masterHour = isAllDay ? 9 : startDate.getHours();
      const masterMinute = isAllDay ? 0 : startDate.getMinutes();
      const masterSecond = isAllDay ? 0 : startDate.getSeconds();
      const masterMs = isAllDay ? 0 : startDate.getMilliseconds();
      const hardMaxCount = rrule.count ? Math.min(rrule.count, 500) : 400;
      const makeLocalWallDate = (y: number, m: number, d: number) =>
        new Date(y, m, d, masterHour, masterMinute, masterSecond, masterMs);

      const applyBySetPos = (candidates: Date[], bySetPos?: number[]): Date[] => {
        if (!bySetPos || bySetPos.length === 0 || candidates.length === 0) return candidates;
        const selected: Date[] = [];
        for (const pos of bySetPos) {
          const idx = pos > 0 ? pos - 1 : candidates.length + pos;
          if (idx >= 0 && idx < candidates.length) {
            selected.push(candidates[idx]);
          }
        }
        return selected.sort((a, b) => a.getTime() - b.getTime());
      };

      const expandMonthDays = (targetYear: number, targetMonth: number): Date[] => {
        const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
        const dayNumbers = new Set<number>();

        if (rrule.byMonthDay && rrule.byMonthDay.length > 0) {
          for (const md of rrule.byMonthDay) {
            const resolved = md > 0 ? md : lastDay + md + 1;
            if (resolved >= 1 && resolved <= lastDay) {
              dayNumbers.add(resolved);
            }
          }
        } else if (rrule.byDayRules && rrule.byDayRules.length > 0) {
          for (const rule of rrule.byDayRules) {
            const matching: number[] = [];
            for (let dayNum = 1; dayNum <= lastDay; dayNum++) {
              if (new Date(targetYear, targetMonth, dayNum).getDay() === rule.day) {
                matching.push(dayNum);
              }
            }
            if (rule.ordinal !== undefined) {
              const idx = rule.ordinal > 0 ? rule.ordinal - 1 : matching.length + rule.ordinal;
              if (idx >= 0 && idx < matching.length) {
                dayNumbers.add(matching[idx]);
              }
            } else {
              matching.forEach((d) => dayNumbers.add(d));
            }
          }
        } else {
          dayNumbers.add(Math.min(masterDayOfMonth, lastDay));
        }

        let sortedDates = Array.from(dayNumbers)
          .sort((a, b) => a - b)
          .map((d) => makeLocalWallDate(targetYear, targetMonth, d));
        if (rrule.byDayRules && rrule.byDayRules.length > 0 && rrule.byMonthDay && rrule.byMonthDay.length > 0) {
          const allowedDays = new Set(rrule.byDayRules.map((r) => r.day));
          sortedDates = sortedDates.filter((d) => allowedDays.has(d.getDay()));
        }
        return applyBySetPos(sortedDates, rrule.bySetPos);
      };

      const occurrenceDates: Date[] = [];
      if (rrule.freq === 'WEEKLY' && rrule.byDay && rrule.byDay.length > 0) {
        const weekDaySet = new Set(rrule.byDay);
        const wkst = rrule.wkst ?? 1; // RFC 5545 default WKST=MO
        const startDayOffset = (startDate.getDay() - wkst + 7) % 7;
        const weekStartAnchor = makeLocalWallDate(
          startDate.getFullYear(),
          startDate.getMonth(),
          startDate.getDate() - startDayOffset
        );
        for (let w = 0; w < 200 && occurrenceDates.length < hardMaxCount; w++) {
          for (let dOffset = 0; dOffset < 7 && occurrenceDates.length < hardMaxCount; dOffset++) {
            const cand = makeLocalWallDate(
              weekStartAnchor.getFullYear(),
              weekStartAnchor.getMonth(),
              weekStartAnchor.getDate() + w * rrule.interval * 7 + dOffset
            );
            if (cand.getTime() < startDate.getTime()) continue;
            if (cand.getTime() > windowEndMs || (rrule.until && cand.getTime() > rrule.until.getTime())) {
              w = 9999;
              break;
            }
            if (weekDaySet.has(cand.getDay())) {
              occurrenceDates.push(cand);
            }
          }
        }
      } else if (rrule.freq === 'DAILY' && rrule.byDay && rrule.byDay.length > 0) {
        const daySet = new Set(rrule.byDay);
        for (let step = 0; step < 1500 && occurrenceDates.length < hardMaxCount; step++) {
          const cand = makeLocalWallDate(
            startDate.getFullYear(),
            startDate.getMonth(),
            startDate.getDate() + step * rrule.interval
          );
          const ms = cand.getTime();
          if (ms > windowEndMs) break;
          if (rrule.until && ms > rrule.until.getTime()) break;
          if (daySet.has(cand.getDay())) {
            occurrenceDates.push(cand);
          }
        }
      } else if (
        rrule.freq === 'MONTHLY' &&
        ((rrule.byDayRules && rrule.byDayRules.length > 0) ||
          (rrule.byMonthDay && rrule.byMonthDay.length > 0) ||
          (rrule.bySetPos && rrule.bySetPos.length > 0))
      ) {
        for (let mStep = 0; mStep < 240 && occurrenceDates.length < hardMaxCount; mStep++) {
          const totalMonths = masterMonth + mStep * rrule.interval;
          const targetYear = startDate.getFullYear() + Math.floor(totalMonths / 12);
          const targetMonth = ((totalMonths % 12) + 12) % 12;
          if (rrule.byMonth && !rrule.byMonth.includes(targetMonth + 1)) continue;
          const candidates = expandMonthDays(targetYear, targetMonth);
          for (const cand of candidates) {
            if (cand.getTime() < startDate.getTime()) continue;
            if (cand.getTime() > windowEndMs || (rrule.until && cand.getTime() > rrule.until.getTime())) {
              mStep = 9999;
              break;
            }
            occurrenceDates.push(cand);
            if (occurrenceDates.length >= hardMaxCount) break;
          }
        }
      } else if (
        rrule.freq === 'YEARLY' &&
        ((rrule.byMonth && rrule.byMonth.length > 0) ||
          (rrule.byDayRules && rrule.byDayRules.length > 0) ||
          (rrule.byMonthDay && rrule.byMonthDay.length > 0))
      ) {
        const months = rrule.byMonth ? [...rrule.byMonth].sort((a, b) => a - b) : [masterMonth + 1];
        for (let yStep = 0; yStep < 60 && occurrenceDates.length < hardMaxCount; yStep++) {
          const targetYear = startDate.getFullYear() + yStep * rrule.interval;
          const yearCandidates: Date[] = [];
          for (const month1Based of months) {
            yearCandidates.push(...expandMonthDays(targetYear, month1Based - 1));
          }
          const finalCandidates = applyBySetPos(yearCandidates, rrule.bySetPos);
          for (const cand of finalCandidates) {
            if (cand.getTime() < startDate.getTime()) continue;
            if (cand.getTime() > windowEndMs || (rrule.until && cand.getTime() > rrule.until.getTime())) {
              yStep = 9999;
              break;
            }
            occurrenceDates.push(cand);
            if (occurrenceDates.length >= hardMaxCount) break;
          }
        }
      } else {
        for (let idx = 0; idx < hardMaxCount; idx++) {
          let cand: Date;
          if (rrule.freq === 'DAILY') {
            cand = makeLocalWallDate(
              startDate.getFullYear(),
              startDate.getMonth(),
              startDate.getDate() + idx * rrule.interval
            );
          } else if (rrule.freq === 'WEEKLY') {
            cand = makeLocalWallDate(
              startDate.getFullYear(),
              startDate.getMonth(),
              startDate.getDate() + idx * rrule.interval * 7
            );
          } else if (rrule.freq === 'MONTHLY') {
            const totalMonths = masterMonth + idx * rrule.interval;
            const targetYear = startDate.getFullYear() + Math.floor(totalMonths / 12);
            const targetMonth = ((totalMonths % 12) + 12) % 12;
            const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
            cand = makeLocalWallDate(targetYear, targetMonth, Math.min(masterDayOfMonth, lastDay));
          } else {
            const targetYear = startDate.getFullYear() + idx * rrule.interval;
            const lastDay = new Date(targetYear, masterMonth + 1, 0).getDate();
            cand = makeLocalWallDate(targetYear, masterMonth, Math.min(masterDayOfMonth, lastDay));
          }
          const ms = cand.getTime();
          if (ms > windowEndMs) break;
          if (rrule.until && ms > rrule.until.getTime()) break;
          occurrenceDates.push(cand);
        }
      }

      // Merge RFC 5545 RDATE extra occurrences (deduplicated)
      if (raw.rdates && raw.rdates.length > 0) {
        const seenMs = new Set(occurrenceDates.map((d) => d.getTime()));
        for (const rd of raw.rdates) {
          for (const part of rd.value.split(',').map((s) => s.trim()).filter(Boolean)) {
            const parsedRd = parseIcsDateValue(part, rd.params);
            if (!parsedRd) continue;
            const rdMs = parsedRd.date.getTime();
            if (rdMs <= windowEndMs && !seenMs.has(rdMs)) {
              seenMs.add(rdMs);
              occurrenceDates.push(parsedRd.date);
            }
          }
        }
        occurrenceDates.sort((a, b) => a.getTime() - b.getTime());
      }

      for (const occStart of occurrenceDates) {
        const ms = occStart.getTime();
        const occLocalDate = localYmd(occStart);
        const occDateTag = isAllDay ? occLocalDate : occStart.toISOString().slice(0, 10);

        const isExcludedByExdate = excludedEntries.some(
          (ex) =>
            Math.abs(ex.ms - ms) <= 120_000 ||
            ((ex.isAllDay || isAllDay) && (ex.dateTag === occDateTag || ex.localDate === occLocalDate))
        );

        const hasOverride = uidOverrides.some(
          (ov) =>
            Math.abs(ov.recMs - ms) <= 120_000 ||
            ov.recOccDateTag === occDateTag ||
            ((ov.isAllDay || isAllDay) && ov.recLocalDate === occLocalDate)
        );

        const occEndMs = ms + durationMs;
        const occExternalId = `${baseUid}::${occDateTag}`;
        const isFollowUp = detectTitleStatusPrefix(fields.title)?.kind === 'followup';
        const isKnownOcc = Boolean(options?.alwaysIncludeEventIds?.has(occExternalId));
        if (!isExcludedByExdate && !hasOverride && (isFollowUp || isKnownOcc || occEndMs >= windowStartMs)) {
          const occEndIso = new Date(occEndMs).toISOString();
          events.push({
            externalEventId: occExternalId,
            ...fields,
            completedAt:
              fields.kronoStatus === 'done' ? fields.completedAt || occEndIso : null,
            startDate: new Date(ms).toISOString(),
            endDate: occEndIso,
            isAllDay: isAllDay || undefined,
            timezone,
            calendarName: calTitle,
          });
        }
      }
    } else {
      const ms = startDate.getTime();
      const endMs = endDate.getTime();
      const isFollowUp = detectTitleStatusPrefix(fields.title)?.kind === 'followup';
      const isKnownSingle = Boolean(options?.alwaysIncludeEventIds?.has(baseUid));
      if (isFollowUp || isKnownSingle || (endMs >= windowStartMs && ms <= windowEndMs)) {
        const endIso = endDate.toISOString();
        events.push({
          externalEventId: baseUid,
          ...fields,
          completedAt:
            fields.kronoStatus === 'done' ? fields.completedAt || endIso : null,
          startDate: startDate.toISOString(),
          endDate: endIso,
          isAllDay: isAllDay || undefined,
          timezone,
          calendarName: calTitle,
        });
      }
    }
  }

  // Pass 3: emit active RECURRENCE-ID overrides using deterministic `${baseUid}::${recOccDateTag}` IDs
  for (const [uid, list] of overridesByUid.entries()) {
    for (const ov of list) {
      if (ov.cancelled) continue;
      const dtInfo = parseStartAndEnd(ov.raw.props);
      if (!dtInfo) continue;

      const ms = dtInfo.startDate.getTime();
      const endMs = dtInfo.endDate.getTime();
      const fields = extractCommonEventFields(ov.raw.props);
      const ovExternalId = `${uid}::${ov.recOccDateTag}`;
      const isFollowUp = detectTitleStatusPrefix(fields.title)?.kind === 'followup';
      const isKnownOv = Boolean(options?.alwaysIncludeEventIds?.has(ovExternalId));
      if (isFollowUp || isKnownOv || (endMs >= windowStartMs && ms <= windowEndMs)) {
        const endIso = dtInfo.endDate.toISOString();
        events.push({
          externalEventId: ovExternalId,
          ...fields,
          completedAt:
            fields.kronoStatus === 'done' ? fields.completedAt || endIso : null,
          startDate: dtInfo.startDate.toISOString(),
          endDate: endIso,
          isAllDay: dtInfo.isAllDay || undefined,
          timezone: dtInfo.timezone,
          calendarName: calTitle,
        });
      }
    }
  }

  const originBoardMap = new Map<string, DetectedOriginBoard>();
  for (const ev of events) {
    const bName = ev.originBoardName?.trim();
    if (!bName) continue;
    const bId = ev.originBoardId?.trim() || `origin-${bName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const existing = originBoardMap.get(bId);
    if (existing) {
      existing.count += 1;
    } else {
      originBoardMap.set(bId, { id: bId, name: bName, count: 1 });
    }
  }

  return {
    events,
    cancelledEventIds: Array.from(cancelledEventIdSet),
    cancelledUidPrefixes: Array.from(cancelledUidPrefixSet),
    calendarName: calTitle,
    originBoards: Array.from(originBoardMap.values()),
  };
}

export function parseIcsContent(
  icsRaw: string,
  calendarName: string,
  windowStartMs: number,
  windowEndMs: number
): ParsedIcsEvent[] {
  return parseIcsContentDetailed(icsRaw, calendarName, windowStartMs, windowEndMs).events;
}

// ============================================================================
// RFC 5545 .ICS EXPORT (Active Board / Master Feed & Full Lossless Backup)
// ============================================================================

function escapeIcsText(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsUtc(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  const safe = isNaN(d.getTime()) ? new Date() : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${safe.getUTCFullYear()}` +
    `${pad(safe.getUTCMonth() + 1)}` +
    `${pad(safe.getUTCDate())}T` +
    `${pad(safe.getUTCHours())}` +
    `${pad(safe.getUTCMinutes())}` +
    `${pad(safe.getUTCSeconds())}Z`
  );
}

function foldIcsLine(line: string): string {
  if (line.length <= 74) return line;
  const chunks: string[] = [];
  let remaining = line;
  chunks.push(remaining.slice(0, 74));
  remaining = remaining.slice(74);
  while (remaining.length > 0) {
    chunks.push(' ' + remaining.slice(0, 73));
    remaining = remaining.slice(73);
  }
  return chunks.join('\r\n');
}

function encodeUtf8Base64(obj: unknown): string {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodeUtf8Base64<T = unknown>(b64: string): T | null {
  try {
    const clean = b64.trim().replace(/\s+/g, '');
    if (!clean) return null;
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function formatStandardRRule(rule?: RecurrenceRule): string | null {
  if (!rule?.enabled) return null;
  let freq: string | null = null;
  const interval = Math.max(1, Math.round(rule.interval || 1));

  if (rule.unit === 'days' || rule.unit === 'workdays') freq = 'DAILY';
  else if (rule.unit === 'weeks') freq = 'WEEKLY';
  else if (rule.unit === 'months') freq = 'MONTHLY';
  else if (rule.unit === 'years') freq = 'YEARLY';
  else if (rule.unit === 'hours') {
    freq = 'HOURLY';
  }
  if (!freq) return null;

  const dayMap = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const parts = [`FREQ=${freq}`];
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (rule.wkst !== undefined && dayMap[rule.wkst]) {
    parts.push(`WKST=${dayMap[rule.wkst]}`);
  }
  if (rule.byMonth && rule.byMonth.length > 0 && freq === 'YEARLY') {
    parts.push(`BYMONTH=${rule.byMonth.join(',')}`);
  }
  if (rule.byMonthDay && rule.byMonthDay.length > 0 && (freq === 'MONTHLY' || freq === 'YEARLY')) {
    parts.push(`BYMONTHDAY=${rule.byMonthDay.join(',')}`);
  }
  if (rule.weekDays && rule.weekDays.length > 0 && (freq === 'WEEKLY' || freq === 'DAILY' || freq === 'MONTHLY')) {
    const byDay = rule.weekDays.map((d) => dayMap[d]).filter(Boolean);
    if (byDay.length > 0) parts.push(`BYDAY=${byDay.join(',')}`);
  } else if (rule.unit === 'workdays') {
    parts.push('BYDAY=MO,TU,WE,TH,FR');
  }
  if (rule.bySetPos && rule.bySetPos.length > 0) {
    parts.push(`BYSETPOS=${rule.bySetPos.join(',')}`);
  }
  if (rule.endCondition === 'count' && rule.repeatCount && rule.repeatCount > 0) {
    parts.push(`COUNT=${Math.round(rule.repeatCount)}`);
  } else if (rule.endCondition === 'until_date' && rule.repeatUntilDate) {
    parts.push(`UNTIL=${toIcsUtc(rule.repeatUntilDate)}`);
  }
  return parts.join(';');
}

export interface ExportIcsOptions {
  calendarName: string;
  includeCompleted?: boolean;
  scope?: 'board' | 'master' | 'backup';
  boards?: Board[];
  tags?: CustomTag[];
  types?: CustomTypeDefinition[];
  priorities?: CustomPriorityDefinition[];
  extraConfig?: Record<string, unknown>;
}

export function exportTasksToIcs(tasks: TaskItem[], options: ExportIcsOptions): string {
  const {
    calendarName,
    includeCompleted = false,
    scope = 'board',
    boards = [],
    tags,
    types,
    priorities,
    extraConfig,
  } = options;

  const boardMap = new Map<string, Board>(boards.map((b) => [b.id, b]));
  const filteredTasks = includeCompleted
    ? tasks
    : tasks.filter((t) => t.status !== 'done');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Taskings//iCalendar Export 1.0//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName || 'Taskings')}`,
    `X-KRONOTASK-SCOPE:${scope}`,
    `X-KRONOTASK-EXPORTED-AT:${new Date().toISOString()}`,
  ];

  if (boards.length > 0) {
    lines.push(`X-KRONOTASK-BOARDS:${encodeUtf8Base64(boards)}`);
  }

  if (includeCompleted && (tags || types || priorities || extraConfig)) {
    lines.push(
      `X-KRONOTASK-TAXONOMY:${encodeUtf8Base64({
        tags,
        types,
        priorities,
        extraConfig,
      })}`
    );
  }

  const nowStamp = toIcsUtc(new Date());

  for (const task of filteredTasks) {
    const startMs = new Date(task.startDate).getTime();
    const endMs = new Date(task.endDate).getTime();
    const safeStart = isNaN(startMs) ? new Date() : new Date(startMs);
    const safeEnd =
      isNaN(endMs) || endMs <= safeStart.getTime()
        ? new Date(safeStart.getTime() + 30 * 60 * 1000)
        : new Date(endMs);

    const originBoard = boardMap.get(task.boardId);
    const originBoardName =
      task.sharedOriginBoardName ||
      originBoard?.name ||
      (task.boardId === 'board-work' ? 'Trabajo' : 'General');

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeIcsText(task.id)}@kronotask.app`);
    lines.push(`DTSTAMP:${nowStamp}`);
    if (task.isAllDay) {
      const startKey = toDateKeyInTimeZone(safeStart, task.timezone);
      const rawEndKey = toDateKeyInTimeZone(safeEnd, task.timezone);
      const inclusiveEndKey = rawEndKey >= startKey ? rawEndKey : startKey;
      lines.push(`DTSTART;VALUE=DATE:${startKey.replace(/-/g, '')}`);
      lines.push(`DTEND;VALUE=DATE:${shiftDateKey(inclusiveEndKey, 1).replace(/-/g, '')}`);
      lines.push('X-KRONOTASK-ALLDAY:true');
    } else {
      lines.push(`DTSTART:${toIcsUtc(safeStart)}`);
      lines.push(`DTEND:${toIcsUtc(safeEnd)}`);
    }
    if (task.timezone) {
      lines.push(`X-KRONOTASK-TZ:${escapeIcsText(task.timezone)}`);
    }
    lines.push(`SUMMARY:${escapeIcsText(task.title)}`);
    if (task.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(task.description)}`);
    }
    if (task.meetingUrl) {
      const cleanedMeetingUrl = task.meetingUrl.replace(/[\r\n]+/g, '').trim();
      if (/^https?:\/\//i.test(cleanedMeetingUrl)) {
        lines.push(`URL:${cleanedMeetingUrl}`);
      }
    }
    if (task.status === 'done') {
      lines.push('STATUS:COMPLETED');
      if (task.completedAt) {
        lines.push(`COMPLETED:${toIcsUtc(task.completedAt)}`);
      }
    } else {
      lines.push('STATUS:CONFIRMED');
    }

    const trimmedAssignee = task.assignee?.trim();
    if (trimmedAssignee) {
      lines.push(
        `CATEGORIES:${escapeIcsText(originBoardName)},${escapeIcsText(`Asignado: ${trimmedAssignee}`)}`
      );
      lines.push(`X-KRONOTASK-ASSIGNEE:${escapeIcsText(trimmedAssignee)}`);
    } else {
      lines.push(`CATEGORIES:${escapeIcsText(originBoardName)}`);
    }
    const trimmedDependsOn = task.dependsOnPerson?.trim();
    if (trimmedDependsOn) {
      lines.push(`X-KRONOTASK-DEPENDS-ON:${escapeIcsText(trimmedDependsOn)}`);
    }
    lines.push(`X-KRONOTASK-TASK-ID:${escapeIcsText(task.id)}`);
    lines.push(`X-KRONOTASK-BOARD-ID:${escapeIcsText(task.boardId || 'board-work')}`);
    lines.push(`X-KRONOTASK-BOARD-NAME:${escapeIcsText(originBoardName)}`);
    lines.push(`X-KRONOTASK-STATUS:${task.status}`);
    if (task.completionOutcome) {
      lines.push(`X-KRONOTASK-OUTCOME:${task.completionOutcome}`);
    }
    if (task.completedAt) {
      lines.push(`X-KRONOTASK-COMPLETED-AT:${task.completedAt}`);
    }
    lines.push(`X-KRONOTASK-PRIORITY:${escapeIcsText(task.priority || 'media')}`);
    lines.push(`X-KRONOTASK-TYPE:${escapeIcsText(task.type || 'tarea')}`);
    if (task.tags && task.tags.length > 0) {
      lines.push(`X-KRONOTASK-TAGS:${escapeIcsText(JSON.stringify(task.tags))}`);
    }

    // Standard RRULE only when task isn't an already-expanded series occurrence (prevents duplicate events)
    if (task.recurrence?.enabled && !task.recurrenceSeriesId) {
      const rrule = formatStandardRRule(task.recurrence);
      if (rrule) lines.push(`RRULE:${rrule}`);
    }

    if (includeCompleted) {
      const extrasPayload: {
        recurrence?: RecurrenceRule;
        recurrenceSeriesId?: string;
        recurrenceIndex?: number;
        recurrenceTotal?: number;
        waitingSince?: string | null;
        waitingDays?: number;
        frictionPoints?: number;
        reminders?: TaskReminder[];
        notificationConfig?: TaskNotificationConfig;
        isAllDay?: boolean;
        timezone?: string;
        createdAt?: string;
        updatedAt?: string;
      } = {};
      if (task.recurrence) extrasPayload.recurrence = task.recurrence;
      if (task.recurrenceSeriesId) extrasPayload.recurrenceSeriesId = task.recurrenceSeriesId;
      if (typeof task.recurrenceIndex === 'number') extrasPayload.recurrenceIndex = task.recurrenceIndex;
      if (typeof task.recurrenceTotal === 'number') extrasPayload.recurrenceTotal = task.recurrenceTotal;
      if (task.waitingSince) extrasPayload.waitingSince = task.waitingSince;
      if (typeof task.waitingDays === 'number') extrasPayload.waitingDays = task.waitingDays;
      if (typeof task.frictionPoints === 'number' && task.frictionPoints > 0) {
        extrasPayload.frictionPoints = task.frictionPoints;
      }
      if (task.reminders && task.reminders.length > 0) extrasPayload.reminders = task.reminders;
      if (task.notificationConfig) extrasPayload.notificationConfig = task.notificationConfig;
      if (task.isAllDay) extrasPayload.isAllDay = true;
      if (task.timezone) extrasPayload.timezone = task.timezone;
      if (task.createdAt) extrasPayload.createdAt = task.createdAt;
      if (task.updatedAt) extrasPayload.updatedAt = task.updatedAt;

      if (Object.keys(extrasPayload).length > 0) {
        lines.push(`X-KRONOTASK-EXTRAS:${encodeUtf8Base64(extrasPayload)}`);
      }
    }

    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function triggerIcsDownload(
  icsContent: string,
  filename: string,
  options?: { share?: boolean }
): Promise<ExportDownloadResult> {
  const safeName = filename.toLowerCase().endsWith('.ics') ? filename : `${filename}.ics`;
  return exportTextFile(icsContent, safeName, 'text/calendar;charset=utf-8', options);
}

export interface ParsedIcsBackupPayload {
  format: 'kronotask-board-v1' | 'kronotask-multi-v1';
  exportedAt: string;
  board?: Board;
  boards: Board[];
  tasks: TaskItem[];
  tags?: CustomTag[];
  types?: CustomTypeDefinition[];
  priorities?: CustomPriorityDefinition[];
  extraConfig?: Record<string, any>;
}

/**
 * Parses ANY .ics file (full KronoTask backup including completed tasks & metadata,
 * or standard external .ics calendar) without date-window truncation.
 */
export function parseIcsToFullBackupPackage(
  icsRaw: string,
  fallbackBoardName = 'Calendario Importado'
): ParsedIcsBackupPayload {
  const lines = unfoldIcsLines(icsRaw);
  let calTitle = fallbackBoardName;
  let embeddedBoards: Board[] | null = null;
  let embeddedTaxonomy: {
    tags?: CustomTag[];
    types?: CustomTypeDefinition[];
    priorities?: CustomPriorityDefinition[];
    extraConfig?: Record<string, any>;
  } | null = null;

  const rawEvents: RawVEvent[] = [];
  let inBlock: 'VEVENT' | 'VTODO' | null = null;
  let current: RawVEvent = { props: {}, exdates: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!inBlock) {
      const upper = trimmed.toUpperCase();
      if (upper.startsWith('X-WR-CALNAME:')) {
        const val = unescapeIcsText(trimmed.slice('X-WR-CALNAME:'.length));
        if (val) calTitle = val;
        continue;
      }
      if (upper.startsWith('X-KRONOTASK-BOARDS:')) {
        const parsed = decodeUtf8Base64<Board[]>(trimmed.slice('X-KRONOTASK-BOARDS:'.length));
        if (Array.isArray(parsed) && parsed.length > 0) {
          embeddedBoards = parsed;
        }
        continue;
      }
      if (upper.startsWith('X-KRONOTASK-TAXONOMY:')) {
        const parsedTax = decodeUtf8Base64<{
          tags?: CustomTag[];
          types?: CustomTypeDefinition[];
          priorities?: CustomPriorityDefinition[];
          extraConfig?: Record<string, any>;
        }>(trimmed.slice('X-KRONOTASK-TAXONOMY:'.length));
        if (parsedTax && typeof parsedTax === 'object') {
          embeddedTaxonomy = parsedTax;
        }
        continue;
      }
    }

    const upperBlock = trimmed.toUpperCase();
    if (upperBlock === 'BEGIN:VEVENT' || upperBlock === 'BEGIN:VTODO') {
      inBlock = upperBlock === 'BEGIN:VTODO' ? 'VTODO' : 'VEVENT';
      current = { props: {}, exdates: [] };
      continue;
    }

    if (
      (inBlock === 'VEVENT' && upperBlock === 'END:VEVENT') ||
      (inBlock === 'VTODO' && upperBlock === 'END:VTODO')
    ) {
      inBlock = null;
      rawEvents.push(current);
      continue;
    }

    if (!inBlock) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyAndParams = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = keyAndParams.indexOf(';');
    const propName = (semiIdx >= 0 ? keyAndParams.slice(0, semiIdx) : keyAndParams).toUpperCase();
    const params = semiIdx >= 0 ? keyAndParams.slice(semiIdx + 1) : '';

    if (propName === 'EXDATE') {
      current.exdates.push({ value, params });
    } else if (propName === 'CATEGORIES' && current.props.CATEGORIES) {
      current.props.CATEGORIES = {
        value: `${current.props.CATEGORIES.value},${value}`,
        params: current.props.CATEGORIES.params || params,
      };
    } else {
      current.props[propName] = { value, params };
    }
  }

  const nowIso = new Date().toISOString();
  const discoveredBoardsMap = new Map<string, Board>();
  if (embeddedBoards) {
    embeddedBoards.forEach((b) => {
      if (b?.id && b?.name) {
        discoveredBoardsMap.set(b.id, b);
      }
    });
  }

  const palette = ['#2563eb', '#0d9488', '#6366f1', '#d97706', '#059669', '#e11d48'];
  let paletteIdx = 0;

  const tasks: TaskItem[] = [];

  rawEvents.forEach((raw, idx) => {
    const statusProp = (raw.props.STATUS?.value || '').trim().toUpperCase();
    const summaryTitle = unescapeIcsText(raw.props.SUMMARY?.value || '');
    if (statusProp === 'CANCELLED' || isCancelledEventTitle(summaryTitle)) return;

    const dtInfo = parseStartAndEnd(raw.props);
    if (!dtInfo) return;

    const fields = extractCommonEventFields(raw.props);
    const extrasRaw = raw.props['X-KRONOTASK-EXTRAS']?.value;
    const extras = extrasRaw
      ? decodeUtf8Base64<{
          recurrence?: RecurrenceRule;
          recurrenceSeriesId?: string;
          recurrenceIndex?: number;
          recurrenceTotal?: number;
          waitingSince?: string | null;
          waitingDays?: number;
          frictionPoints?: number;
          reminders?: TaskReminder[];
          notificationConfig?: TaskNotificationConfig;
          isAllDay?: boolean;
          timezone?: string;
          createdAt?: string;
          updatedAt?: string;
        }>(extrasRaw)
      : null;

    const rawAllDay = (raw.props['X-KRONOTASK-ALLDAY']?.value || '').trim().toLowerCase() === 'true';
    const rawTz = unescapeIcsText(raw.props['X-KRONOTASK-TZ']?.value || '').trim() || undefined;
    const isAllDay = extras?.isAllDay ?? (rawAllDay || dtInfo.isAllDay || undefined);
    const timezone = extras?.timezone || rawTz || dtInfo.timezone;

    const rawTaskId = unescapeIcsText(raw.props['X-KRONOTASK-TASK-ID']?.value || '');
    const uidRaw = (raw.props.UID?.value || '').replace(/@kronotask\.app$/i, '').trim();
    const taskId = rawTaskId || uidRaw || `task-ics-${Date.now()}-${idx}`;

    const rawBoardId = fields.originBoardId;
    const rawBoardName = fields.originBoardName || calTitle || fallbackBoardName;
    const boardKey =
      rawBoardId ||
      `board-imp-${rawBoardName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28) || 'main'}`;

    if (!discoveredBoardsMap.has(boardKey)) {
      const color = palette[paletteIdx % palette.length];
      paletteIdx += 1;
      discoveredBoardsMap.set(boardKey, {
        id: boardKey,
        name: rawBoardName,
        description: 'Tablero restaurado desde archivo .ics',
        color,
        includeInMaster: true,
        createdAt: nowIso,
      });
    }

    const status: TaskStatus = fields.kronoStatus || (statusProp === 'COMPLETED' ? 'done' : 'todo');

    tasks.push({
      id: taskId,
      boardId: boardKey,
      title: fields.title,
      description: fields.description,
      status,
      waitingSince: extras?.waitingSince ?? null,
      waitingDays: extras?.waitingDays,
      frictionPoints: extras?.frictionPoints,
      startDate: dtInfo.startDate.toISOString(),
      endDate: dtInfo.endDate.toISOString(),
      isAllDay,
      timezone,
      completedAt: status === 'done' ? fields.completedAt || dtInfo.endDate.toISOString() : null,
      completionOutcome:
        status === 'done' ? fields.completionOutcome || 'completed' : null,
      priority: fields.priority || 'media',
      type: fields.type || 'tarea',
      tags: fields.tags || [],
      assignee: fields.assignee,
      dependsOnPerson: fields.dependsOnPerson,
      recurrence: extras?.recurrence,
      recurrenceSeriesId: extras?.recurrenceSeriesId,
      recurrenceIndex: extras?.recurrenceIndex,
      recurrenceTotal: extras?.recurrenceTotal,
      attachments: [],
      comments: [],
      reminders: extras?.reminders || [],
      notificationConfig: extras?.notificationConfig,
      meetingUrl: fields.meetingUrl,
      createdAt: extras?.createdAt || nowIso,
      updatedAt: extras?.updatedAt || nowIso,
    });
  });

  const boardsList = Array.from(discoveredBoardsMap.values());
  if (boardsList.length === 0) {
    boardsList.push({
      id: `board-imp-${Date.now()}`,
      name: calTitle || fallbackBoardName,
      description: 'Tablero importado desde .ics',
      color: '#2563eb',
      includeInMaster: true,
      createdAt: nowIso,
    });
  }

  return {
    format: boardsList.length > 1 ? 'kronotask-multi-v1' : 'kronotask-board-v1',
    exportedAt: nowIso,
    board: boardsList[0],
    boards: boardsList,
    tasks,
    tags: embeddedTaxonomy?.tags,
    types: embeddedTaxonomy?.types,
    priorities: embeddedTaxonomy?.priorities,
    extraConfig: embeddedTaxonomy?.extraConfig,
  };
}


