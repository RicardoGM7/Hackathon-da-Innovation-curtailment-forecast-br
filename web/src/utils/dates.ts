export const PT_BR_WEEKDAYS_SHORT = [
  'Dom',
  'Seg',
  'Ter',
  'Qua',
  'Qui',
  'Sex',
  'Sáb',
] as const;

export interface ParsedIsoDate {
  year: number;
  month: number;
  day: number;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

function toUtcNoonDate(parsed: ParsedIsoDate): Date | null {
  if (parsed.month < 1 || parsed.month > 12 || parsed.day < 1 || parsed.day > 31) {
    return null;
  }
  const date = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0),
  );
  if (
    date.getUTCFullYear() !== parsed.year ||
    date.getUTCMonth() !== parsed.month - 1 ||
    date.getUTCDate() !== parsed.day
  ) {
    return null;
  }
  return date;
}

export function parseIsoDate(isoDate: string): ParsedIsoDate | null {
  if (typeof isoDate !== 'string') {
    return null;
  }
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const parsed: ParsedIsoDate = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  return toUtcNoonDate(parsed) ? parsed : null;
}

export function getWeekdayPtBr(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) {
    return '';
  }
  const utcNoon = toUtcNoonDate(parsed);
  if (!utcNoon) {
    return '';
  }
  return PT_BR_WEEKDAYS_SHORT[utcNoon.getUTCDay()] ?? '';
}

export function formatShortDateBr(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) {
    return '';
  }
  const dd = String(parsed.day).padStart(2, '0');
  const mm = String(parsed.month).padStart(2, '0');
  return `${dd}/${mm}`;
}

export function formatDateBr(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) {
    return '';
  }
  const dd = String(parsed.day).padStart(2, '0');
  const mm = String(parsed.month).padStart(2, '0');
  const yyyy = String(parsed.year).padStart(4, '0');
  return `${dd}/${mm}/${yyyy}`;
}

export function addDaysIso(isoDate: string, days: number): string | null {
  if (!Number.isInteger(days)) {
    return null;
  }
  const parsed = parseIsoDate(isoDate);
  if (!parsed) {
    return null;
  }
  const shifted = new Date(
    Date.UTC(parsed.year, parsed.month - 1, parsed.day + days, 12, 0, 0),
  );
  const yyyy = String(shifted.getUTCFullYear()).padStart(4, '0');
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function resolveHorizonDate(
  horizonte: number,
  dataEmissao?: string | null,
  dias?: ReadonlyArray<{ horizonte: number; data_alvo: string }>,
): string | null {
  const fromDias = dias?.find((d) => d.horizonte === horizonte)?.data_alvo;
  if (fromDias && parseIsoDate(fromDias)) {
    return fromDias;
  }
  if (dataEmissao) {
    return addDaysIso(dataEmissao, horizonte);
  }
  return null;
}
