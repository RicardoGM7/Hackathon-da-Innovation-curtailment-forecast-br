import { Calendar } from 'lucide-react';
import { formatDateBr } from '../utils/dates';
import type { FonteFilter, HorizonKpis, RegiaoFilter } from '../utils/filters';
import { formatCompactBrl, formatGwhFromMwh, formatNumberPtBr } from '../utils/format';
import { clampHorizonIndex } from '../utils/map';

export interface ControlsBarProps {
  datas: readonly string[];
  ultimaData?: string;
  selectedDate: string | null;
  onSelectDate: (isoDate: string) => void;
  isDatasLoading?: boolean;
  fonteFilter: FonteFilter;
  regiaoFilter: RegiaoFilter;
  availableRegioes: ReadonlyArray<{ code: string; label: string }>;
  onChangeFonte: (fonte: FonteFilter) => void;
  onChangeRegiao: (regiao: RegiaoFilter) => void;
  onResetFilters: () => void;
  kpis: HorizonKpis;
  horizonIndex: number;
  priceMwh: number | null;
  isPortfolioLoading?: boolean;
  onFocusPriceInput?: () => void;
}

export function ControlsBar({
  datas,
  ultimaData,
  selectedDate,
  onSelectDate,
  isDatasLoading = false,
  fonteFilter,
  regiaoFilter,
  availableRegioes,
  onChangeFonte,
  onChangeRegiao,
  onResetFilters,
  kpis,
  horizonIndex,
  priceMwh,
  isPortfolioLoading = false,
  onFocusPriceInput,
}: ControlsBarProps) {
  const safeHorizon = clampHorizonIndex(horizonIndex);
  const currentDateValue = selectedDate ?? ultimaData ?? datas[datas.length - 1] ?? '';
  const isTodasActive = fonteFilter === 'TODAS' && regiaoFilter === 'TODAS';

  const hasValidPrice =
    typeof priceMwh === 'number' && Number.isFinite(priceMwh) && priceMwh > 0;
  const formattedPrice = hasValidPrice
    ? formatNumberPtBr(priceMwh, Number.isInteger(priceMwh) ? 0 : 2)
    : null;

  return (
    <section
      aria-label="Controles de data, filtros e indicadores"
      className="space-y-2.5"
    >
      {/* Replay Date Selector + Filter Chips */}
      <div className="flex flex-col gap-2 lg:gap-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label
            htmlFor="replay-date-select"
            className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-300 whitespace-nowrap"
          >
            <Calendar className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            <span>Data de emissão (replay)</span>
          </label>
          <select
            id="replay-date-select"
            aria-label="Data de emissão (replay)"
            disabled={isDatasLoading || datas.length === 0}
            value={currentDateValue}
            onChange={(event) => onSelectDate(event.target.value)}
            className="min-h-[44px] min-w-0 max-w-full flex-1 basis-[165px] rounded-xl border border-slate-400/20 bg-slate-950/75 px-3 text-xs sm:text-sm font-medium text-slate-100 focus:border-cyan-400/60 focus:outline-none disabled:opacity-60"
          >
            {datas.length === 0 ? (
              <option value="">
                {isDatasLoading ? 'Carregando datas...' : 'Sem datas disponíveis'}
              </option>
            ) : (
              datas.map((iso) => (
                <option key={iso} value={iso} className="bg-slate-900 text-slate-100">
                  {formatDateBr(iso) || iso}
                  {ultimaData && iso === ultimaData ? ' (última)' : ''}
                </option>
              ))
            )}
          </select>
        </div>

        {/* Client-side Filter Chips */}
        <div
          role="group"
          aria-label="Filtros de fonte e região"
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:flex-wrap lg:overflow-visible"
        >
          <button
            type="button"
            aria-pressed={isTodasActive}
            onClick={onResetFilters}
            className={`min-h-[44px] shrink-0 rounded-full border px-4 text-xs font-semibold transition ${
              isTodasActive
                ? 'border-cyan-400/70 bg-cyan-400/20 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                : 'border-slate-400/20 bg-slate-900/65 text-slate-300 hover:border-slate-400/40 hover:text-white'
            }`}
          >
            Todas
          </button>

          <button
            type="button"
            aria-pressed={fonteFilter === 'SOLAR'}
            onClick={() =>
              onChangeFonte(fonteFilter === 'SOLAR' ? 'TODAS' : 'SOLAR')
            }
            className={`min-h-[44px] shrink-0 rounded-full border px-4 text-xs font-semibold transition ${
              fonteFilter === 'SOLAR'
                ? 'border-cyan-400/70 bg-cyan-400/20 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                : 'border-slate-400/20 bg-slate-900/65 text-slate-300 hover:border-slate-400/40 hover:text-white'
            }`}
          >
            Solar
          </button>

          <button
            type="button"
            aria-pressed={fonteFilter === 'EOLICA'}
            onClick={() =>
              onChangeFonte(fonteFilter === 'EOLICA' ? 'TODAS' : 'EOLICA')
            }
            className={`min-h-[44px] shrink-0 rounded-full border px-4 text-xs font-semibold transition ${
              fonteFilter === 'EOLICA'
                ? 'border-cyan-400/70 bg-cyan-400/20 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                : 'border-slate-400/20 bg-slate-900/65 text-slate-300 hover:border-slate-400/40 hover:text-white'
            }`}
          >
            Eólica
          </button>

          {availableRegioes.map((reg) => {
            const isSelected = regiaoFilter === reg.code;
            return (
              <button
                key={reg.code}
                type="button"
                aria-pressed={isSelected}
                onClick={() =>
                  onChangeRegiao(isSelected ? 'TODAS' : (reg.code as RegiaoFilter))
                }
                className={`min-h-[44px] shrink-0 rounded-full border px-4 text-xs font-semibold transition ${
                  isSelected
                    ? 'border-cyan-400/70 bg-cyan-400/20 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                    : 'border-slate-400/20 bg-slate-900/65 text-slate-300 hover:border-slate-400/40 hover:text-white'
                }`}
              >
                {reg.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-Column Glass KPI Strip */}
      <div
        aria-label={`Indicadores do horizonte D+${safeHorizon + 1}`}
        className="glass-card grid grid-cols-3 divide-x divide-slate-400/15 rounded-2xl px-2 py-2.5 sm:px-3"
      >
        {/* Alertas */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          <div className="flex items-baseline gap-1">
            <span className="text-base sm:text-lg font-bold tabular-nums text-red-400">
              {isPortfolioLoading ? '—' : kpis.alertCount}
            </span>
            <span className="text-xs sm:text-sm font-semibold text-slate-100">
              Alertas
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            D+{safeHorizon + 1} · {kpis.assetCount} usinas
          </span>
        </div>

        {/* Volume (GWh) */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          <span className="text-base sm:text-lg font-bold tabular-nums text-slate-50">
            {isPortfolioLoading ? '—' : formatGwhFromMwh(kpis.totalMwh)}
          </span>
          <span className="text-[11px] text-slate-400">
            Corte previsto
          </span>
        </div>

        {/* Impacto (estimativa R$) */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          {hasValidPrice ? (
            <>
              <span className="text-base sm:text-lg font-bold tabular-nums text-cyan-300">
                {isPortfolioLoading
                  ? '—'
                  : formatCompactBrl(kpis.estimatedLossReais)}
              </span>
              <span className="text-[11px] font-medium text-slate-300">
                Impacto (estimativa)
              </span>
              <span className="text-[10px] text-slate-400 leading-tight">
                Preço adotado: R$ {formattedPrice}/MWh
              </span>
            </>
          ) : (
            <>
              {onFocusPriceInput ? (
                <button
                  type="button"
                  onClick={onFocusPriceInput}
                  className="min-h-[44px] rounded-lg px-1.5 text-xs sm:text-sm font-semibold text-amber-300 underline decoration-amber-300/50 underline-offset-2 transition hover:text-amber-200"
                >
                  informe o preço
                </button>
              ) : (
                <span className="text-xs sm:text-sm font-semibold text-amber-300">
                  informe o preço
                </span>
              )}
              <span className="text-[11px] text-slate-400">
                Impacto (estimativa)
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
