export function formatNumberPtBr(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) {
    return '—';
  }
  const formatted = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return formatted.replace(/^-0(,0+)?$/, (_, frac?: string) => `0${frac ?? ''}`);
}

export function formatMwh(mwh: number): string {
  if (!Number.isFinite(mwh)) {
    return '—';
  }
  return `${formatNumberPtBr(mwh, 0)} MWh`;
}

export function formatGwhFromMwh(totalMwh: number): string {
  if (!Number.isFinite(totalMwh)) {
    return '—';
  }
  return `${formatNumberPtBr(totalMwh / 1000, 1)} GWh`;
}

export function formatPercent(prob0to1: number, decimals = 0): string {
  if (!Number.isFinite(prob0to1)) {
    return '—';
  }
  const clamped = Math.min(1, Math.max(0, prob0to1));
  return `${formatNumberPtBr(clamped * 100, decimals)}%`;
}

export function formatMw(mw: number): string {
  if (!Number.isFinite(mw)) {
    return '—';
  }
  return `${formatNumberPtBr(mw, 0)} MW`;
}

export function computeEstimatedLossReais(
  mwh: number,
  precoMwh: number | null | undefined,
): number | null {
  if (
    !Number.isFinite(mwh) ||
    typeof precoMwh !== 'number' ||
    !Number.isFinite(precoMwh) ||
    precoMwh <= 0
  ) {
    return null;
  }
  return mwh * precoMwh;
}

export function formatCompactBrl(reais: number | null | undefined): string {
  if (reais === null || reais === undefined || !Number.isFinite(reais)) {
    return 'informe o preço';
  }
  if (reais <= 0) {
    return 'R$ 0';
  }
  if (reais >= 999_950_000) {
    return `R$ ${formatNumberPtBr(reais / 1_000_000_000, 1)}B`;
  }
  if (reais >= 999_500) {
    return `R$ ${formatNumberPtBr(reais / 1_000_000, 1)}M`;
  }
  if (reais >= 10_000) {
    return `R$ ${formatNumberPtBr(reais / 1_000, 0)} mil`;
  }
  if (reais >= 999.5) {
    return `R$ ${formatNumberPtBr(reais / 1_000, 1)} mil`;
  }
  return `R$ ${formatNumberPtBr(reais, 0)}`;
}
