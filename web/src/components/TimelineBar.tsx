import { Pause, Play } from 'lucide-react';
import { getWeekdayPtBr, resolveHorizonDate } from '../utils/dates';
import { TIMELINE_HORIZON_COUNT, clampHorizonIndex } from '../utils/map';

export const TIMELINE_INTERVAL_MS = 1200;

export interface TimelineBarProps {
  horizonIndex: number;
  onSelectHorizon: (index: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  prefersReducedMotion: boolean;
  dataEmissao: string | null;
  selectedPlantDias?: ReadonlyArray<{ horizonte: number; data_alvo: string }>;
}

export function TimelineBar({
  horizonIndex,
  onSelectHorizon,
  isPlaying,
  onTogglePlay,
  prefersReducedMotion,
  dataEmissao,
  selectedPlantDias,
}: TimelineBarProps) {
  const activeIndex = clampHorizonIndex(horizonIndex);
  const playLabel = prefersReducedMotion
    ? 'Reproduzir linha do tempo (desativado por movimento reduzido)'
    : isPlaying
      ? 'Pausar linha do tempo'
      : 'Reproduzir linha do tempo';

  return (
    <nav
      aria-label="Linha do tempo de previsão (D+1 a D+7)"
      className="glass-pill flex items-center gap-1.5 sm:gap-2 rounded-full px-2 py-1.5 shadow-2xl max-w-full overflow-x-auto"
    >
      <button
        type="button"
        onClick={onTogglePlay}
        disabled={prefersReducedMotion}
        aria-disabled={prefersReducedMotion}
        aria-label={playLabel}
        title={playLabel}
        className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full transition ${
          prefersReducedMotion
            ? 'bg-slate-800/80 text-slate-500 border border-slate-500/30 cursor-not-allowed'
            : 'bg-cyan-400 text-slate-950 shadow-[0_0_18px_rgba(34,211,238,0.45)] hover:bg-cyan-300'
        }`}
      >
        {isPlaying && !prefersReducedMotion ? (
          <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
        ) : (
          <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
        )}
      </button>

      <div className="flex items-center gap-1 sm:gap-1.5">
        {Array.from({ length: TIMELINE_HORIZON_COUNT }, (_, idx) => {
          const horizonte = idx + 1;
          const isoDate = resolveHorizonDate(
            horizonte,
            dataEmissao,
            selectedPlantDias,
          );
          const weekday = isoDate ? getWeekdayPtBr(isoDate) : '';
          const isActive = idx === activeIndex;

          return (
            <button
              key={horizonte}
              type="button"
              aria-pressed={isActive}
              aria-label={
                weekday
                  ? `Horizonte D+${horizonte}, ${weekday}`
                  : `Horizonte D+${horizonte}`
              }
              onClick={() => onSelectHorizon(idx)}
              className={`flex min-h-[44px] min-w-[46px] sm:min-w-[54px] shrink-0 flex-col items-center justify-center rounded-xl border px-2 py-1 text-center transition ${
                isActive
                  ? 'border-red-400/75 bg-red-400/20 text-red-200 shadow-[0_0_14px_rgba(248,113,113,0.22)]'
                  : 'border-transparent bg-transparent text-slate-300 hover:border-slate-400/25 hover:bg-slate-800/50 hover:text-white'
              }`}
            >
              <span className="text-xs font-bold leading-tight">
                D+{horizonte}
              </span>
              <span
                className={`text-[10px] leading-tight ${
                  isActive ? 'text-red-200/90 font-medium' : 'text-slate-400'
                }`}
              >
                {weekday || '—'}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
