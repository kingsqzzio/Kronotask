export interface ParsedIcsEvent {
  externalEventId: string;
  title: string;
  description: string;
  startDate: string;
  endDate: string;
  meetingUrl?: string;
  location?: string;
  organizer?: string;
  calendarName: string;
}

export interface ParsedIcsResult {
  events: ParsedIcsEvent[];
  cancelledEventIds: string[];
  cancelledUidPrefixes: string[];
  calendarName: string;
}

interface RawIcsProp {
  value: string;
  params: string;
}

interface RawVEvent {
  props: Record<string, RawIcsProp>;
  exdates: RawIcsProp[];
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

const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'UTC': 'UTC',
  'Coordinated Universal Time': 'UTC',
  'GMT Standard Time': 'Europe/London',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'Central Europe Standard Time': 'Europe/Budapest',
  'SA Western Standard Time': 'America/Caracas',
  'Venezuela Standard Time': 'America/Caracas',
  'SA Pacific Standard Time': 'America/Bogota',
  'SA Eastern Standard Time': 'America/Cayenne',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'Pacific SA Standard Time': 'America/Santiago',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Central Standard Time': 'America/Chicago',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Central America Standard Time': 'America/Guatemala',
  'Mountain Standard Time': 'America/Denver',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Atlantic Standard Time': 'America/Halifax',
};

function resolveIanaTimeZone(tzRaw: string): string {
  const cleaned = tzRaw.replace(/^"|"$/g, '').trim();
  if (!cleaned) return '';
  if (WINDOWS_TO_IANA_TZ[cleaned]) return WINDOWS_TO_IANA_TZ[cleaned];
  return cleaned;
}

function parseIcsDateValue(rawValue: string, paramsStr: string): { date: Date; isAllDay: boolean } | null {
  const value = rawValue.trim();
  const isAllDay = paramsStr.toUpperCase().includes('VALUE=DATE') && !paramsStr.toUpperCase().includes('VALUE=DATE-TIME');

  // Format: YYYYMMDD
  if (/^\d{8}$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6)) - 1;
    const day = Number(value.slice(6, 8));
    return { date: new Date(year, month, day, 9, 0, 0), isAllDay: true };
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
    return { date: new Date(Date.UTC(year, month, day, hour, minute, second)), isAllDay: false };
  }

  // Check TZID parameter if present
  const tzMatch = paramsStr.match(/TZID=([^;:]+)/i);
  const tzResolved = tzMatch ? resolveIanaTimeZone(tzMatch[1]) : '';
  const localApprox = new Date(year, month, day, hour, minute, second);

  if (tzResolved) {
    try {
      const utcGuess = Date.UTC(year, month, day, hour, minute, second);
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tzResolved,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      const parts = formatter.formatToParts(new Date(utcGuess));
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
      const offsetMs = tzAsUtc - utcGuess;
      return { date: new Date(utcGuess - offsetMs), isAllDay: false };
    } catch {
      // Fallback to local time if TZ name isn't recognized
    }
  }

  return { date: localApprox, isAllDay };
}

function extractMeetingLink(text: string): string | undefined {
  const match = text.match(/https:\/\/(?:teams\.microsoft\.com|meet\.google\.com|[\w.-]*zoom\.us)\/[^\s<>"')]+/i);
  return match ? match[0] : undefined;
}

function parseRRule(rruleRaw: string): { freq: 'DAILY' | 'WEEKLY' | 'MONTHLY'; interval: number; count?: number; until?: Date } | null {
  const parts: Record<string, string> = {};
  for (const item of rruleRaw.split(';')) {
    const [k, v] = item.split('=');
    if (k && v) parts[k.trim().toUpperCase()] = v.trim();
  }
  const freq = parts.FREQ as 'DAILY' | 'WEEKLY' | 'MONTHLY' | undefined;
  if (!freq || !['DAILY', 'WEEKLY', 'MONTHLY'].includes(freq)) return null;
  const interval = Math.max(1, Number(parts.INTERVAL || '1') || 1);
  const count = parts.COUNT ? Number(parts.COUNT) : undefined;
  const untilParsed = parts.UNTIL ? parseIcsDateValue(parts.UNTIL, '') : null;
  return { freq, interval, count, until: untilParsed?.date };
}

function localYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function extractCommonEventFields(current: Record<string, RawIcsProp>) {
  const title = unescapeIcsText(current.SUMMARY?.value || 'Evento sin título');
  const rawDesc = unescapeIcsText(current.DESCRIPTION?.value || '');
  const location = unescapeIcsText(current.LOCATION?.value || '');
  const teamsUrlProp = current['X-MICROSOFT-SKYPETEAMSMEETINGURL']?.value?.trim();
  const googleConfProp = current['X-GOOGLE-CONFERENCE']?.value?.trim();
  const urlProp = current.URL?.value?.trim();

  const meetingUrl =
    teamsUrlProp ||
    googleConfProp ||
    extractMeetingLink(`${location}\n${rawDesc}`) ||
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
  if (rawDesc) descParts.push(rawDesc);

  return {
    title,
    description: descParts.join('\n\n'),
    meetingUrl,
    location: location || undefined,
    organizer: organizer || undefined,
  };
}

function parseStartAndEnd(current: Record<string, RawIcsProp>): { startDate: Date; endDate: Date; isAllDay: boolean } | null {
  const dtStartRaw = current.DTSTART;
  if (!dtStartRaw) return null;
  const startParsed = parseIcsDateValue(dtStartRaw.value, dtStartRaw.params);
  if (!startParsed) return null;

  let endDate: Date;
  if (current.DTEND) {
    const endParsed = parseIcsDateValue(current.DTEND.value, current.DTEND.params);
    if (endParsed) {
      endDate = startParsed.isAllDay
        ? new Date(endParsed.date.getTime() - 60 * 1000)
        : endParsed.date;
    } else {
      endDate = new Date(startParsed.date.getTime() + 60 * 60 * 1000);
    }
  } else {
    endDate = startParsed.isAllDay
      ? new Date(startParsed.date.getTime() + 12 * 60 * 60 * 1000)
      : new Date(startParsed.date.getTime() + 60 * 60 * 1000);
  }

  if (endDate.getTime() <= startParsed.date.getTime()) {
    endDate = new Date(startParsed.date.getTime() + 30 * 60 * 1000);
  }

  return { startDate: startParsed.date, endDate, isAllDay: startParsed.isAllDay };
}

export function parseIcsContentDetailed(
  icsRaw: string,
  calendarName: string,
  windowStartMs: number,
  windowEndMs: number
): ParsedIcsResult {
  const lines = unfoldIcsLines(icsRaw);
  const rawEvents: RawVEvent[] = [];
  let calTitle = calendarName;

  let inEvent = false;
  let current: RawVEvent = { props: {}, exdates: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (!inEvent && trimmed.toUpperCase().startsWith('X-WR-CALNAME:')) {
      const nameVal = unescapeIcsText(trimmed.slice('X-WR-CALNAME:'.length));
      if (nameVal) calTitle = nameVal;
      continue;
    }

    if (trimmed.toUpperCase() === 'BEGIN:VEVENT') {
      inEvent = true;
      current = { props: {}, exdates: [] };
      continue;
    }

    if (trimmed.toUpperCase() === 'END:VEVENT') {
      inEvent = false;
      rawEvents.push(current);
      continue;
    }

    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const keyAndParams = line.slice(0, colonIdx);
    const value = line.slice(colonIdx + 1);
    const semiIdx = keyAndParams.indexOf(';');
    const propName = (semiIdx >= 0 ? keyAndParams.slice(0, semiIdx) : keyAndParams).toUpperCase();
    const params = semiIdx >= 0 ? keyAndParams.slice(semiIdx + 1) : '';

    if (propName === 'EXDATE') {
      current.exdates.push({ value, params });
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
        const recOccDateTag = recParsed.date.toISOString().slice(0, 10);
        const list = overridesByUid.get(uidRaw) || [];
        list.push({
          rawRecId: recProp.value.trim(),
          recMs: recParsed.date.getTime(),
          recOccDateTag,
          isAllDay: recParsed.isAllDay,
          cancelled: status === 'CANCELLED',
          raw,
        });
        overridesByUid.set(uidRaw, list);
        if (status === 'CANCELLED') {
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
    const dtInfo = parseStartAndEnd(props);
    const baseUid = (
      props.UID?.value ||
      (dtInfo ? `${dtInfo.startDate.toISOString()}-${props.SUMMARY?.value || ''}` : props.SUMMARY?.value || '')
    ).trim();

    if (status === 'CANCELLED') {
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

    const { startDate, endDate, isAllDay } = dtInfo;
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
            const dateTag = parsedEx.date.toISOString().slice(0, 10);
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
      let cursorStart = new Date(startDate.getTime());
      const hardMaxCount = Math.min(rrule.count || 90, 90);

      for (let idx = 0; idx < hardMaxCount; idx++) {
        const ms = cursorStart.getTime();
        if (ms > windowEndMs) break;
        if (rrule.until && ms > rrule.until.getTime()) break;

        const occDateTag = cursorStart.toISOString().slice(0, 10);
        const occLocalDate = localYmd(cursorStart);

        const isExcludedByExdate = excludedEntries.some(
          (ex) =>
            Math.abs(ex.ms - ms) <= 120_000 ||
            ((ex.isAllDay || isAllDay) && (ex.dateTag === occDateTag || ex.localDate === occLocalDate))
        );

        const hasOverride = uidOverrides.some(
          (ov) =>
            Math.abs(ov.recMs - ms) <= 120_000 ||
            ov.recOccDateTag === occDateTag
        );

        const occEndMs = ms + durationMs;
        if (!isExcludedByExdate && !hasOverride && occEndMs >= windowStartMs) {
          events.push({
            externalEventId: `${baseUid}::${occDateTag}`,
            ...fields,
            startDate: new Date(ms).toISOString(),
            endDate: new Date(occEndMs).toISOString(),
            calendarName: calTitle,
          });
        }

        if (rrule.freq === 'DAILY') {
          cursorStart = new Date(cursorStart.getTime() + rrule.interval * 24 * 60 * 60 * 1000);
        } else if (rrule.freq === 'WEEKLY') {
          cursorStart = new Date(cursorStart.getTime() + rrule.interval * 7 * 24 * 60 * 60 * 1000);
        } else {
          const nextM = new Date(cursorStart.getTime());
          nextM.setMonth(nextM.getMonth() + rrule.interval);
          cursorStart = nextM;
        }
      }
    } else {
      const ms = startDate.getTime();
      const endMs = endDate.getTime();
      if (endMs >= windowStartMs && ms <= windowEndMs) {
        events.push({
          externalEventId: baseUid,
          ...fields,
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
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
      if (endMs >= windowStartMs && ms <= windowEndMs) {
        const fields = extractCommonEventFields(ov.raw.props);
        events.push({
          externalEventId: `${uid}::${ov.recOccDateTag}`,
          ...fields,
          startDate: dtInfo.startDate.toISOString(),
          endDate: dtInfo.endDate.toISOString(),
          calendarName: calTitle,
        });
      }
    }
  }

  return {
    events,
    cancelledEventIds: Array.from(cancelledEventIdSet),
    cancelledUidPrefixes: Array.from(cancelledUidPrefixSet),
    calendarName: calTitle,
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

