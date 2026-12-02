import type { PortfolioAtivoItem } from '../api/types';
import { computeEstimatedLossReais } from './format';

export type FonteFilter = 'TODAS' | 'SOLAR' | 'EOLICA';
export type RegiaoFilter = 'TODAS' | 'NE' | 'SE' | 'S' | 'N' | (string & {});

export interface PortfolioFilters {
  fonte?: FonteFilter;
  regiao?: RegiaoFilter;
  search?: string;
}

export interface HorizonKpis {
  alertCount: number;
  totalMwh: number;
  totalGwh: number;
  estimatedLossReais: number | null;
  assetCount: number;
}

export const SUBSISTEMA_LABELS: Record<string, string> = {
  NE: 'Nordeste',
  SE: 'Sudeste',
  S: 'Sul',
  N: 'Norte',
};

const PREFERRED_SUBSISTEMA_ORDER = ['NE', 'SE', 'S', 'N'] as const;

export function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

export function normalizeFonte(fonte: string): string {
  const token = normalizeToken(fonte);
  if (token === 'SOLAR') return 'SOLAR';
  if (token === 'EOLICA' || token === 'EOLICO') return 'EOLICA';
  return token;
}

export function normalizeSubsistema(subsistema: string): string {
  const token = normalizeToken(subsistema);
  if (token === 'NORDESTE' || token === 'NE') return 'NE';
  if (
    token === 'SUDESTE' ||
    token === 'SUDESTE/CO' ||
    token === 'SE/CO' ||
    token === 'SE'
  ) {
    return 'SE';
  }
  if (token === 'SUL' || token === 'S') return 'S';
  if (token === 'NORTE' || token === 'N') return 'N';
  return token;
}

function clampHorizonIndex(horizonIndex: number, count = 7): number {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 7;
  if (!Number.isFinite(horizonIndex)) return 0;
  return Math.min(safeCount - 1, Math.max(0, Math.trunc(horizonIndex)));
}

function sanitizeSortMetric(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : Number.NEGATIVE_INFINITY;
}

export function filterPortfolioAtivos(
  ativos: readonly PortfolioAtivoItem[],
  filters: PortfolioFilters,
): PortfolioAtivoItem[] {
  const targetFonte =
    filters.fonte && normalizeToken(filters.fonte) !== 'TODAS'
      ? normalizeFonte(filters.fonte)
      : null;

  const targetRegiao =
    filters.regiao && normalizeToken(filters.regiao) !== 'TODAS'
      ? normalizeSubsistema(filters.regiao)
      : null;

  const query = filters.search ? normalizeToken(filters.search) : '';

  return ativos.filter((item) => {
    if (targetFonte && normalizeFonte(item.ativo.fonte) !== targetFonte) {
      return false;
    }
    if (
      targetRegiao &&
      normalizeSubsistema(item.ativo.subsistema) !== targetRegiao
    ) {
      return false;
    }
    if (query) {
      const nome = normalizeToken(item.ativo.nome);
      const idOns = normalizeToken(item.ativo.id_ons);
      const estado = normalizeToken(item.ativo.estado);
      if (
        !nome.includes(query) &&
        !idOns.includes(query) &&
        !estado.includes(query)
      ) {
        return false;
      }
    }
    return true;
  });
}

export function sortTopRiscos(
  ativos: readonly PortfolioAtivoItem[],
  horizonIndex: number,
): PortfolioAtivoItem[] {
  const count = Math.max(7, ativos[0]?.risco_severo.length ?? 0);
  const h = clampHorizonIndex(horizonIndex, count);
  return [...ativos].sort((a, b) => {
    const riskA = sanitizeSortMetric(a.risco_severo[h]);
    const riskB = sanitizeSortMetric(b.risco_severo[h]);
    if (riskB !== riskA) return riskB > riskA ? 1 : -1;

    const mwhA = sanitizeSortMetric(a.mwh_previsto[h]);
    const mwhB = sanitizeSortMetric(b.mwh_previsto[h]);
    if (mwhB !== mwhA) return mwhB > mwhA ? 1 : -1;

    return a.ativo.nome.localeCompare(b.ativo.nome, 'pt-BR');
  });
}

export function computeHorizonKpis(
  ativos: readonly PortfolioAtivoItem[],
  horizonIndex: number,
  precoMwh?: number | null,
): HorizonKpis {
  const count = Math.max(7, ativos[0]?.alerta.length ?? 0);
  const h = clampHorizonIndex(horizonIndex, count);
  let alertCount = 0;
  let totalMwh = 0;

  for (const item of ativos) {
    if (item.alerta[h] === true) {
      alertCount += 1;
    }
    const mwh = item.mwh_previsto[h];
    if (typeof mwh === 'number' && Number.isFinite(mwh)) {
      totalMwh += mwh;
    }
  }

  return {
    alertCount,
    totalMwh,
    totalGwh: totalMwh / 1000,
    estimatedLossReais: computeEstimatedLossReais(totalMwh, precoMwh),
    assetCount: ativos.length,
  };
}

export function getAvailableRegioes(
  ativos: readonly PortfolioAtivoItem[],
): Array<{ code: string; label: string }> {
  const seen = new Set<string>();
  for (const item of ativos) {
    const code = normalizeSubsistema(item.ativo.subsistema);
    if (code) {
      seen.add(code);
    }
  }

  const ordered: string[] = [];
  for (const preferred of PREFERRED_SUBSISTEMA_ORDER) {
    if (seen.has(preferred)) {
      ordered.push(preferred);
      seen.delete(preferred);
    }
  }
  const remaining = [...seen].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  for (const code of remaining) {
    ordered.push(code);
  }

  return ordered.map((code) => ({
    code,
    label: SUBSISTEMA_LABELS[code] ?? code,
  }));
}
