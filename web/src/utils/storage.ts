export const PRICE_STORAGE_KEY = 'fullia.preco_mwh';

const VALID_PRICE_INPUT_RE = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
const PT_BR_THOUSANDS_PRICE_RE = /^\d{1,3}(?:\.\d{3})+,\d*$/;

/**
 * Parses a user-entered or persisted R$/MWh string.
 * Supports dot (`.`) and Brazilian comma (`,`) decimal separators,
 * as well as unambiguous pt-BR thousands + comma decimal strings (e.g., `"1.200,50"`).
 * Returns `null` for empty, non-numeric, `NaN`, `Infinity`, or non-positive (`<= 0`) inputs.
 */
export function parsePriceInput(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let normalized: string;
  if (PT_BR_THOUSANDS_PRICE_RE.test(trimmed)) {
    normalized = trimmed.replace(/\./g, '').replace(',', '.');
  } else if (VALID_PRICE_INPUT_RE.test(trimmed)) {
    normalized = trimmed.replace(',', '.');
  } else {
    return null;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

/**
 * Loads the persisted adopted price (R$/MWh) from `localStorage`.
 * Returns `null` when missing, invalid, or when `localStorage` is unavailable.
 * Never falls back to a default price.
 */
export function loadStoredPrice(): number | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(PRICE_STORAGE_KEY);
    return parsePriceInput(raw);
  } catch {
    return null;
  }
}

/**
 * Persists a positive finite price (R$/MWh) to `localStorage`,
 * or removes the key when `priceMwh` is `null` or `<= 0`.
 */
export function saveStoredPrice(priceMwh: number | null): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (priceMwh === null || !Number.isFinite(priceMwh) || priceMwh <= 0) {
      window.localStorage.removeItem(PRICE_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(PRICE_STORAGE_KEY, String(priceMwh));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
