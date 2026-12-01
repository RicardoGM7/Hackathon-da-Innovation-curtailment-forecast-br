import type { PortfolioAtivoItem } from '../api/types';
import { getRiskColor, getRiskRgb } from '../constants/colors';
import {
  computeEstimatedLossReais,
  formatCompactBrl,
  formatMwh,
  formatPercent,
} from './format';

export const CARTO_DARK_MATTER_STYLE =
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

export const BRAZIL_INITIAL_VIEW = {
  center: [-51.5, -14.5] as [number, number],
  zoom: 3.7,
  pitch: 42,
  bearing: -8,
} as const;

export const PLANT_FLY_TO = {
  zoom: 7.4,
  pitch: 52,
  bearing: -12,
  duration: 900,
} as const;

export const MAX_COLUMN_ELEVATION_METERS = 420_000;
export const MIN_POSITIVE_COLUMN_ELEVATION_METERS = 14_000;
export const TIMELINE_HORIZON_COUNT = 7;

export interface HoverTooltipData {
  idOns: string;
  nome: string;
  fonte: string;
  estado: string;
  subsistema: string;
  risco: number;
  riskPct: string;
  riskColor: string;
  mwhLabel: string;
  lossLabel: string;
  hasPrice: boolean;
  alerta: boolean;
}

export function clampHorizonIndex(horizonIndex: number): number {
  if (!Number.isFinite(horizonIndex)) {
    return 0;
  }
  return Math.min(TIMELINE_HORIZON_COUNT - 1, Math.max(0, Math.trunc(horizonIndex)));
}

export function nextHorizonIndex(current: number): number {
  return (clampHorizonIndex(current) + 1) % TIMELINE_HORIZON_COUNT;
}

export function computeMaxHorizonMwh(
  ativos: readonly PortfolioAtivoItem[],
  horizonIndex: number,
): number {
  const h = clampHorizonIndex(horizonIndex);
  let max = 0;
  for (const item of ativos) {
    const val = item.mwh_previsto[h];
    if (typeof val === 'number' && Number.isFinite(val) && val > max) {
      max = val;
    }
  }
  return max;
}

export function computeColumnElevation(mwh: number, maxMwh: number): number {
  if (!Number.isFinite(mwh) || mwh <= 0 || !Number.isFinite(maxMwh) || maxMwh <= 0) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, mwh / maxMwh));
  return Math.max(
    MIN_POSITIVE_COLUMN_ELEVATION_METERS,
    ratio * MAX_COLUMN_ELEVATION_METERS,
  );
}

export function buildColumnFillColor(
  riscoSevero: number,
  isSelected: boolean,
  hasSelection: boolean,
): [number, number, number, number] {
  const [r, g, b] = getRiskRgb(riscoSevero);
  if (isSelected) {
    return [r, g, b, 255];
  }
  if (hasSelection) {
    return [r, g, b, 135];
  }
  return [r, g, b, 228];
}

export function getHoverTooltipData(
  item: PortfolioAtivoItem,
  horizonIndex: number,
  precoMwh: number | null,
): HoverTooltipData {
  const h = clampHorizonIndex(horizonIndex);
  const rawRisk = item.risco_severo[h];
  const risco = typeof rawRisk === 'number' && Number.isFinite(rawRisk) ? rawRisk : 0;
  const rawMwh = item.mwh_previsto[h];
  const mwh = typeof rawMwh === 'number' && Number.isFinite(rawMwh) ? rawMwh : 0;
  const hasPrice =
    typeof precoMwh === 'number' && Number.isFinite(precoMwh) && precoMwh > 0;
  const loss = computeEstimatedLossReais(mwh, hasPrice ? precoMwh : null);

  return {
    idOns: item.ativo.id_ons,
    nome: item.ativo.nome,
    fonte: item.ativo.fonte,
    estado: item.ativo.estado,
    subsistema: item.ativo.subsistema,
    risco,
    riskPct: formatPercent(risco),
    riskColor: getRiskColor(risco),
    mwhLabel: formatMwh(mwh),
    lossLabel: formatCompactBrl(loss),
    hasPrice,
    alerta: item.alerta[h] === true,
  };
}
