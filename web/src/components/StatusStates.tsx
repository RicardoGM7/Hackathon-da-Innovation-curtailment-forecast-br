import { AlertTriangle, FilterX, Loader2, MapPin, RefreshCw } from 'lucide-react';
import type { PortfolioAtivoItem } from '../api/types';
import { getRiskStyle } from '../constants/colors';
import { formatMwh, formatPercent } from '../utils/format';
import { clampHorizonIndex } from '../utils/map';

export function ControlsSkeleton() {
  return (
    <div
      aria-label="Carregando controles e indicadores"
      className="space-y-2.5 animate-pulse"
    >
      <div className="flex items-center gap-2">
        <div className="h-11 w-40 rounded-xl bg-slate-200/80 dark:bg-slate-800/70" />
        <div className="h-11 flex-1 rounded-xl bg-slate-200/80 dark:bg-slate-800/70" />
      </div>
      <div className="flex gap-1.5">
        <div className="h-10 w-20 rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
        <div className="h-10 w-20 rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
        <div className="h-10 w-20 rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
        <div className="h-10 w-24 rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
      </div>
      <div className="glass-card grid grid-cols-3 gap-2 rounded-2xl p-3">
        <div className="h-11 rounded-lg bg-slate-200/75 dark:bg-slate-800/60" />
        <div className="h-11 rounded-lg bg-slate-200/75 dark:bg-slate-800/60" />
        <div className="h-11 rounded-lg bg-slate-200/75 dark:bg-slate-800/60" />
      </div>
    </div>
  );
}

export function MapLoadingOverlay() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
    >
      <div className="glass-pill inline-flex items-center gap-2.5 rounded-full px-4 py-2.5 text-xs sm:text-sm font-medium text-sky-700 dark:text-cyan-200 shadow-xl">
        <Loader2 className="h-4 w-4 animate-spin text-sky-600 dark:text-cyan-300" aria-hidden="true" />
        <span>Carregando previsão das usinas...</span>
      </div>
    </div>
  );
}

export interface ApiErrorBannerProps {
  message: string;
  onRetry: () => void;
}

export function ApiErrorBanner({ message, onRetry }: ApiErrorBannerProps) {
  return (
    <div
      role="alert"
      className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border-red-500/35 bg-red-50/95 px-4 py-3 text-xs sm:text-sm text-red-900 dark:border-red-400/45 dark:bg-red-950/55 dark:text-red-100"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-semibold text-red-800 dark:text-red-200">
            Não foi possível carregar os dados da API
          </p>
          <p className="truncate text-xs text-red-700/85 dark:text-red-200/80">
            {message}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border border-red-500/35 bg-red-500/15 px-4 text-xs font-semibold text-red-800 transition hover:bg-red-500/25 dark:border-red-300/40 dark:bg-red-500/20 dark:text-red-100 dark:hover:bg-red-500/35"
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        <span>Tentar de novo</span>
      </button>
    </div>
  );
}

export interface EmptyFilterStateProps {
  hasActiveFilters: boolean;
  onClearFilters: () => void;
}

export function EmptyFilterState({
  hasActiveFilters,
  onClearFilters,
}: EmptyFilterStateProps) {
  return (
    <div className="pointer-events-auto flex items-center justify-center p-4">
      <div className="glass-card max-w-sm rounded-2xl p-5 text-center space-y-3 shadow-2xl">
        <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-900/10 bg-slate-100 text-slate-600 dark:border-slate-400/25 dark:bg-slate-900/80 dark:text-slate-300">
          <FilterX className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Nenhuma usina encontrada
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {hasActiveFilters
              ? 'Os filtros aplicados não retornaram usinas nesta emissão.'
              : 'Não há usinas disponíveis para a data de emissão selecionada.'}
          </p>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onClearFilters}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-sky-500/40 bg-sky-500/12 px-4 text-xs font-semibold text-sky-700 transition hover:bg-sky-500/20 dark:border-cyan-400/45 dark:bg-cyan-400/15 dark:text-cyan-200 dark:hover:bg-cyan-400/25"
          >
            Limpar filtros
          </button>
        )}
      </div>
    </div>
  );
}

export interface WebGlFallbackStateProps {
  reason?: string | null;
  ativos: readonly PortfolioAtivoItem[];
  horizonIndex: number;
  selectedPlantId: string | null;
  onSelectPlant: (idOns: string) => void;
}

export function WebGlFallbackState({
  reason,
  ativos,
  horizonIndex,
  selectedPlantId,
  onSelectPlant,
}: WebGlFallbackStateProps) {
  const safeHorizon = clampHorizonIndex(horizonIndex);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-4 p-4 text-center">
      <div className="glass-card max-w-md rounded-2xl p-5 space-y-3">
        <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-amber-500/35 bg-amber-500/15 text-amber-600 dark:border-amber-400/35 dark:text-amber-300">
          <MapPin className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Mapa 2.5D indisponível neste ambiente
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {reason ||
              'Aceleração WebGL não foi inicializada. Você ainda pode consultar as usinas abaixo.'}
          </p>
        </div>

        {ativos.length > 0 && (
          <div className="max-h-48 space-y-1.5 overflow-y-auto pt-1 text-left">
            {ativos.slice(0, 8).map((item) => {
              const risk = item.risco_severo[safeHorizon] ?? 0;
              const mwh = item.mwh_previsto[safeHorizon] ?? 0;
              const riskStyle = getRiskStyle(risk);
              const isSelected = item.ativo.id_ons === selectedPlantId;

              return (
                <button
                  key={item.ativo.id_ons}
                  type="button"
                  onClick={() => onSelectPlant(item.ativo.id_ons)}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                    isSelected
                      ? 'border-sky-500/60 bg-sky-500/12 text-slate-950 dark:border-cyan-400/60 dark:bg-cyan-400/15 dark:text-white'
                      : 'border-slate-900/10 bg-white/80 text-slate-800 hover:border-slate-900/25 dark:border-slate-400/15 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:border-slate-400/35'
                  }`}
                >
                  <span className="truncate font-medium">{item.ativo.nome}</span>
                  <span className={`shrink-0 font-semibold ${riskStyle.textClass}`}>
                    {formatMwh(mwh)} · {formatPercent(risk)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
