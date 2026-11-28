const DAY_INITIALS_ES = ['D', 'L', 'M', 'X', 'J', 'V', 'S'] as const;
const MONTHS_SHORT_ES = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
] as const;

export function getSpanishDayInitial(date: Date): string {
  return DAY_INITIALS_ES[date.getDay()] ?? '';
}

/**
 * Formatea una fecha con la inicial del día de la semana en español,
 * por ejemplo: "S 28 nov" (para sábado 28 de noviembre) o "S 28 nov, 14:30".
 */
export function formatShortDateWithDayInitial(
  dateInput?: string | Date | null,
  options?: { includeTime?: boolean; includeYearIfDifferent?: boolean }
): string {
  if (!dateInput) return '';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';

  const initial = getSpanishDayInitial(d);
  const day = d.getDate();
  const month = MONTHS_SHORT_ES[d.getMonth()] ?? '';
  const currentYear = new Date().getFullYear();
  const yearPart =
    options?.includeYearIfDifferent && d.getFullYear() !== currentYear
      ? ` ${d.getFullYear()}`
      : '';

  const base = `${initial} ${day} ${month}${yearPart}`;

  if (options?.includeTime) {
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${base}, ${hh}:${mm}`;
  }

  return base;
}
