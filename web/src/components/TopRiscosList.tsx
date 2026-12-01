import { useMemo } from 'react';
import { FilterX } from 'lucide-react';
import type { PortfolioAtivoItem } from '../api/types';
import { getRiskStyle } from '../constants/colors';
import { normalizeFonte, sortTopRiscos } from '../utils/filters';
import { formatMwh, formatPercent } from '../utils/format';
import { clampHorizonIndex } from '../utils/map';

export interface TopRiscosListProps {
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
  isLoading?: boolean;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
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
  selectedPlantId,
  onSelectPlant,
  isLoading = false,
  hasActiveFilters = false,
  onClearFilters,
  maxItems,
  className = '',
}: TopRiscosListProps) {
  const safeHorizon = clampHorizonIndex(horizonIndex);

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
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
          Top Riscos (7d) · {ativos.length} usinas
        </h2>
        <span className="shrink-0 rounded-md border border-slate-400/20 bg-slate-900/60 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-300">
          D+{safeHorizon + 1}
        </span>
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
              className="h-[58px] rounded-xl border border-slate-400/10 bg-slate-800/65"
            />
          ))}
        </div>
      )}

      {showEmptyState && (
        <div className="rounded-xl border border-slate-400/15 bg-slate-950/45 p-4 text-center space-y-2.5">
          <div className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-400/20 bg-slate-900/70 text-slate-300">
            <FilterX className="h-4 w-4" aria-hidden="true" />
          </div>
          <p className="text-xs text-slate-300">
            {hasActiveFilters
              ? 'Nenhuma usina encontrada para os filtros aplicados.'
              : 'Nenhuma usina disponível nesta emissão.'}
          </p>
          {hasActiveFilters && onClearFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-400/15 px-4 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-400/25 focus-visible:outline-2 focus-visible:outline-cyan-400 focus-visible:outline-offset-2"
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
                className={`min-h-[44px] w-full rounded-xl border px-3 py-2 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-cyan-400 focus-visible:outline-offset-2 ${
                  isSelected
                    ? 'border-cyan-400/65 bg-cyan-400/15 text-white'
                    : 'border-slate-400/15 bg-slate-950/45 text-slate-200 hover:border-slate-400/35 hover:bg-slate-900/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-100">
                      {item.ativo.nome}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">
                      {item.ativo.estado} · {fonteLabel} · {mwhLabel}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold tabular-nums ${riskStyle.bgClass} ${riskStyle.borderClass} ${riskStyle.textClass}`}
                    style={{
                      color: riskStyle.hex,
                      backgroundColor: `rgba(${riskStyle.rgb.join(', ')}, 0.15)`,
                      borderColor: `rgba(${riskStyle.rgb.join(', ')}, 0.45)`,
                    }}
                  >
                    {riskPct}
                  </span>
                </div>

                <div
                  className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800/80"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${riskStyle.barBgClass}`}
                    style={{
                      width: `${barPct}%`,
                      backgroundColor: riskStyle.hex,
                    }}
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
