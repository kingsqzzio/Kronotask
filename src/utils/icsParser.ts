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
      // Compute offset for target IANA timezone when supported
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

export function parseIcsContent(
  icsRaw: string,
  calendarName: string,
  windowStartMs: number,
  windowEndMs: number
): ParsedIcsEvent[] {
  const lines = unfoldIcsLines(icsRaw);
  const events: ParsedIcsEvent[] = [];

  let inEvent = false;
  let current: Record<string, { value: string; params: string }> = {};
  let calTitle = calendarName;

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
      current = {};
      continue;
    }

    if (trimmed.toUpperCase() === 'END:VEVENT') {
      inEvent = false;
      const status = current.STATUS?.value?.toUpperCase() || '';
      if (status === 'CANCELLED') continue;

      const dtStartRaw = current.DTSTART;
      if (!dtStartRaw) continue;
      const startParsed = parseIcsDateValue(dtStartRaw.value, dtStartRaw.params);
      if (!startParsed) continue;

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

      const durationMs = endDate.getTime() - startParsed.date.getTime();
      const baseUid = (current.UID?.value || `${startParsed.date.toISOString()}-${current.SUMMARY?.value || ''}`).trim();
      const recurrenceId = current['RECURRENCE-ID']?.value?.trim() || '';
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
      const description = descParts.join('\n\n');

      const rrule = current.RRULE ? parseRRule(current.RRULE.value) : null;
      if (rrule && !recurrenceId) {
        let cursorStart = new Date(startParsed.date.getTime());
        const hardMaxCount = Math.min(rrule.count || 60, 60);
        for (let idx = 0; idx < hardMaxCount; idx++) {
          const ms = cursorStart.getTime();
          if (ms > windowEndMs) break;
          if (rrule.until && ms > rrule.until.getTime()) break;

          const occEndMs = ms + durationMs;
          if (occEndMs >= windowStartMs) {
            const occDateTag = cursorStart.toISOString().slice(0, 10);
            events.push({
              externalEventId: `${baseUid}::${occDateTag}`,
              title,
              description,
              startDate: new Date(ms).toISOString(),
              endDate: new Date(occEndMs).toISOString(),
              meetingUrl,
              location: location || undefined,
              organizer: organizer || undefined,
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
        const ms = startParsed.date.getTime();
        const endMs = endDate.getTime();
        if (endMs >= windowStartMs && ms <= windowEndMs) {
          events.push({
            externalEventId: recurrenceId ? `${baseUid}::${recurrenceId}` : baseUid,
            title,
            description,
            startDate: startParsed.date.toISOString(),
            endDate: endDate.toISOString(),
            meetingUrl,
            location: location || undefined,
            organizer: organizer || undefined,
            calendarName: calTitle,
          });
        }
      }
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

    current[propName] = { value, params };
  }

  return events;
}
