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

  const chipClass = (active: boolean) =>
    `min-h-[40px] lg:min-h-[36px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition ${
      active
        ? 'border-sky-500 bg-sky-500 text-white shadow-sm shadow-sky-500/25 dark:border-cyan-400/70 dark:bg-cyan-400/20 dark:text-cyan-200 dark:shadow-[0_0_16px_rgba(34,211,238,0.18)]'
        : 'border-slate-900/10 bg-white/90 text-slate-700 hover:border-slate-900/25 hover:text-slate-950 dark:border-slate-400/20 dark:bg-slate-900/65 dark:text-slate-300 dark:hover:border-slate-400/40 dark:hover:text-white'
    }`;

  return (
    <section
      aria-label="Controles de data, filtros e indicadores"
      className="space-y-2"
    >
      {/* Replay Date Selector + Filter Chips inside frosted Daylight card */}
      <div className="glass-card rounded-2xl p-2.5 sm:p-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label
            htmlFor="replay-date-select"
            className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
          >
            <Calendar className="h-3.5 w-3.5 text-sky-600 dark:text-cyan-300" aria-hidden="true" />
            <span>Data de emissão (replay)</span>
          </label>
          <select
            id="replay-date-select"
            aria-label="Data de emissão (replay)"
            disabled={isDatasLoading || datas.length === 0}
            value={currentDateValue}
            onChange={(event) => onSelectDate(event.target.value)}
            className="min-h-[44px] min-w-0 max-w-full flex-1 basis-[165px] rounded-xl border border-slate-900/12 bg-slate-50/90 px-2.5 text-xs sm:text-sm font-medium text-slate-900 focus:border-sky-500/60 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-400/20 dark:bg-slate-950/75 dark:text-slate-100 dark:focus:border-cyan-400/60"
          >
            {datas.length === 0 ? (
              <option value="">
                {isDatasLoading ? 'Carregando datas...' : 'Sem datas disponíveis'}
              </option>
            ) : (
              [...datas].reverse().map((iso) => (
                <option
                  key={iso}
                  value={iso}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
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
            className={chipClass(isTodasActive)}
          >
            Todas
          </button>

          <button
            type="button"
            aria-pressed={fonteFilter === 'SOLAR'}
            onClick={() =>
              onChangeFonte(fonteFilter === 'SOLAR' ? 'TODAS' : 'SOLAR')
            }
            className={chipClass(fonteFilter === 'SOLAR')}
          >
            Solar
          </button>

          <button
            type="button"
            aria-pressed={fonteFilter === 'EOLICA'}
            onClick={() =>
              onChangeFonte(fonteFilter === 'EOLICA' ? 'TODAS' : 'EOLICA')
            }
            className={chipClass(fonteFilter === 'EOLICA')}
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
                className={chipClass(isSelected)}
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
        className="glass-card grid grid-cols-3 divide-x divide-slate-900/10 dark:divide-slate-400/15 rounded-2xl px-2 py-2.5 sm:px-3"
      >
        {/* Alertas */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          <div className="flex items-baseline gap-1">
            <span className="text-base sm:text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
              {isPortfolioLoading ? '—' : kpis.alertCount}
            </span>
            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
              Alertas
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            D+{safeHorizon + 1} · {kpis.assetCount} usinas
          </span>
        </div>

        {/* Volume (GWh) */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          <span className="text-base sm:text-lg font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {isPortfolioLoading ? '—' : formatGwhFromMwh(kpis.totalMwh)}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Corte previsto
          </span>
        </div>

        {/* Impacto (estimativa R$) */}
        <div className="flex flex-col items-center justify-center px-1.5 text-center">
          {hasValidPrice ? (
            <>
              <span className="text-base sm:text-lg font-bold tabular-nums text-sky-700 dark:text-cyan-300">
                {isPortfolioLoading
                  ? '—'
                  : formatCompactBrl(kpis.estimatedLossReais)}
              </span>
              <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                Impacto (estimativa)
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                Preço adotado: R$ {formattedPrice}/MWh
              </span>
            </>
          ) : (
            <>
              {onFocusPriceInput ? (
                <button
                  type="button"
                  onClick={onFocusPriceInput}
                  className="min-h-[44px] rounded-lg px-1.5 text-xs sm:text-sm font-semibold text-amber-700 underline decoration-amber-600/50 underline-offset-2 transition hover:text-amber-800 dark:text-amber-300 dark:decoration-amber-300/50 dark:hover:text-amber-200"
                >
                  informe o preço
                </button>
              ) : (
                <span className="text-xs sm:text-sm font-semibold text-amber-700 dark:text-amber-300">
                  informe o preço
                </span>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Impacto (estimativa)
              </span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
