import { useMemo } from 'react';
import { FilterX, X } from 'lucide-react';
import type { PortfolioAtivoItem } from '../api/types';
import { getRiskStyle } from '../constants/colors';
import { normalizeFonte, sortTopRiscos } from '../utils/filters';
import { formatMwh, formatPercent } from '../utils/format';
import { clampHorizonIndex, formatHorizonLabel } from '../utils/map';

export interface TopRiscosListProps {
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  horizontes?: readonly number[];
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
  isLoading?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
  onCollapse?: () => void;
  maxItems?: number;
  className?: string;
}

function formatFonteLabel(fonte: string): string {
  const normalized = normalizeFonte(fonte);
  if (normalized === 'SOLAR') return 'Solar';
  if (normalized === 'EOLICA') return 'Eólica';
  return fonte;
}

export function TopRiscosList({
  ativos,
  horizonIndex,
  horizontes,
  selectedPlantId,
  onSelectPlant,
  isLoading = false,
  hasActiveFilters = false,
  onClearFilters,
  onCollapse,
  maxItems,
  className = '',
}: TopRiscosListProps) {
  const count = Math.max(7, horizontes?.length ?? 0, ativos[0]?.risco_severo.length ?? 0);
  const safeHorizon = clampHorizonIndex(horizonIndex, count);
  const horizonNum = horizontes?.[safeHorizon] ?? safeHorizon + 1;
  const horizonBadgeLabel = formatHorizonLabel(horizonNum);

  const sortedAtivos = useMemo(
    () => sortTopRiscos(ativos, safeHorizon),
    [ativos, safeHorizon],
  );

  const visibleAtivos =
    maxItems && maxItems > 0 ? sortedAtivos.slice(0, maxItems) : sortedAtivos;

  const showLoadingSkeleton = isLoading && ativos.length === 0;
  const showEmptyState = !isLoading && visibleAtivos.length === 0;

  return (
    <section
      aria-label="Lista Top Riscos"
      className={`glass-card flex flex-col rounded-2xl p-3 space-y-2 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
          Top Riscos (7d) · {ativos.length} usinas
        </h2>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="rounded-md border border-slate-900/10 bg-slate-100/90 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:border-slate-400/20 dark:bg-slate-900/60 dark:text-slate-300">
            {horizonBadgeLabel}
          </span>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Fechar lista de ranking"
              title="Fechar ranking"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-900/10 bg-white/80 text-slate-500 transition hover:border-sky-500/40 hover:text-sky-600 dark:border-slate-400/20 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-cyan-400/40 dark:hover:text-cyan-200"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {showLoadingSkeleton && (
        <div
          role="status"
          aria-label="Carregando lista Top Riscos"
          className="space-y-1.5 animate-pulse"
        >
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-[58px] rounded-xl border border-slate-900/5 bg-slate-200/70 dark:border-slate-400/10 dark:bg-slate-800/65"
            />
          ))}
        </div>
      )}

      {showEmptyState && (
        <div className="rounded-xl border border-slate-900/10 bg-slate-50/80 p-4 text-center space-y-2.5 dark:border-slate-400/15 dark:bg-slate-950/45">
          <div className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-900/10 bg-white text-slate-500 dark:border-slate-400/20 dark:bg-slate-900/70 dark:text-slate-300">
            <FilterX className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {hasActiveFilters
              ? 'Nenhuma usina encontrada para os filtros aplicados.'
              : 'Nenhuma usina disponível nesta emissão.'}
          </p>
          {hasActiveFilters && onClearFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 text-xs font-semibold text-sky-700 transition hover:bg-sky-500/20 dark:border-cyan-400/45 dark:bg-cyan-400/15 dark:text-cyan-200 dark:hover:bg-cyan-400/25 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2"
            >
              Limpar filtros
            </button>
          )}
        </div>
      )}

      {!showLoadingSkeleton && visibleAtivos.length > 0 && (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
          {visibleAtivos.map((item) => {
            const rawRisk = item.risco_severo[safeHorizon];
            const hasFiniteRisk =
              typeof rawRisk === 'number' && Number.isFinite(rawRisk);
            const safeRisk = hasFiniteRisk ? rawRisk : 0;

            const rawMwh = item.mwh_previsto[safeHorizon];
            const hasFiniteMwh =
              typeof rawMwh === 'number' && Number.isFinite(rawMwh);

            const riskStyle = getRiskStyle(safeRisk);
            const riskPct = hasFiniteRisk ? formatPercent(safeRisk) : '—';
            const fonteLabel = formatFonteLabel(item.ativo.fonte);
            const mwhLabel = hasFiniteMwh ? formatMwh(rawMwh) : '—';
            const isSelected = item.ativo.id_ons === selectedPlantId;

            const clampedRisk = hasFiniteRisk
              ? Math.min(1, Math.max(0, safeRisk))
              : 0;
            const barPct =
              clampedRisk > 0 ? Math.max(2, Math.round(clampedRisk * 100)) : 0;

            return (
              <button
                key={item.ativo.id_ons}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${item.ativo.nome}, ${item.ativo.estado}, ${fonteLabel}, ${mwhLabel}, risco severo ${riskPct}`}
                onClick={() => onSelectPlant(item.ativo.id_ons)}
                className={`min-h-[44px] w-full rounded-xl border px-3 py-2 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2 ${
                  isSelected
                    ? 'border-sky-500/70 bg-sky-50/95 text-slate-950 shadow-xs dark:border-cyan-400/65 dark:bg-cyan-400/15 dark:text-white'
                    : 'border-slate-900/8 bg-white/75 text-slate-800 hover:border-slate-900/20 hover:bg-white dark:border-slate-400/15 dark:bg-slate-950/45 dark:text-slate-200 dark:hover:border-slate-400/35 dark:hover:bg-slate-900/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                      {item.ativo.nome}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {item.ativo.estado} · {fonteLabel} · {mwhLabel}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums ${riskStyle.bgClass} ${riskStyle.borderClass} ${riskStyle.textClass}`}
                  >
                    {riskPct}
                  </span>
                </div>

                <div
                  className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800/80"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${riskStyle.barBgClass}`}
                    style={{ width: `${barPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
