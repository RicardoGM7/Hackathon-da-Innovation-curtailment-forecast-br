import { Pause, Play } from 'lucide-react';
import { formatShortDateBr, getWeekdayPtBr, resolveHorizonDate } from '../utils/dates';
import { clampHorizonIndex, formatHorizonLabel } from '../utils/map';

export const TIMELINE_INTERVAL_MS = 1200;
const DEFAULT_HORIZONTES: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

export interface TimelinePlayButtonProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  prefersReducedMotion: boolean;
  className?: string;
  testId?: string;
}

export function TimelinePlayButton({
  isPlaying,
  onTogglePlay,
  prefersReducedMotion,
  className = '',
  testId,
}: TimelinePlayButtonProps) {
  const playLabel = prefersReducedMotion
    ? 'Reproduzir linha do tempo (desativado por movimento reduzido)'
    : isPlaying
      ? 'Pausar linha do tempo'
      : 'Reproduzir linha do tempo';

  return (
    <button
      type="button"
      onClick={onTogglePlay}
      disabled={prefersReducedMotion}
      aria-disabled={prefersReducedMotion}
      aria-label={playLabel}
      title={playLabel}
      data-testid={testId}
      className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full transition ${
        prefersReducedMotion
          ? 'bg-slate-200 text-slate-400 border border-slate-300 cursor-not-allowed dark:bg-slate-800/80 dark:text-slate-500 dark:border-slate-500/30'
          : 'bg-sky-500 text-white shadow-lg shadow-sky-500/30 hover:bg-sky-600 dark:bg-cyan-400 dark:text-slate-950 dark:shadow-[0_0_18px_rgba(34,211,238,0.45)] dark:hover:bg-cyan-300'
      } ${className}`}
    >
      {isPlaying && !prefersReducedMotion ? (
        <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
      ) : (
        <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
      )}
    </button>
  );
}

export interface TimelineBarProps {
  horizonIndex: number;
  onSelectHorizon: (index: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  prefersReducedMotion: boolean;
  dataEmissao: string | null;
  selectedPlantDias?: ReadonlyArray<{ horizonte: number; data_alvo: string }>;
  horizontes?: readonly number[];
  compactMobile?: boolean;
  unselectAll?: boolean;
}

export function TimelineBar({
  horizonIndex,
  onSelectHorizon,
  isPlaying,
  onTogglePlay,
  prefersReducedMotion,
  dataEmissao,
  selectedPlantDias,
  horizontes = DEFAULT_HORIZONTES,
  compactMobile = false,
  unselectAll = false,
}: TimelineBarProps) {
  const safeHorizontes = horizontes.length > 0 ? horizontes : DEFAULT_HORIZONTES;
  const activeIndex = unselectAll ? -1 : clampHorizonIndex(horizonIndex, safeHorizontes.length);
  const isEightDays = safeHorizontes.length >= 8;

  if (compactMobile) {
    return (
      <nav
        aria-label={
          isEightDays
            ? 'Linha do tempo de previsão (Hoje a D+7)'
            : 'Linha do tempo de previsão (D+1 a D+7)'
        }
        data-testid="mobile-timeline-bar"
        className={`glass-pill grid w-full ${
          isEightDays ? 'grid-cols-8 px-1' : 'grid-cols-7 px-1.5'
        } gap-0.5 rounded-2xl py-1`}
      >
        {safeHorizontes.map((horizonte, idx) => {
          const isoDate = resolveHorizonDate(
            horizonte,
            dataEmissao,
            selectedPlantDias,
          );
          const weekday = isoDate ? getWeekdayPtBr(isoDate) : '';
          const shortDate = isoDate ? formatShortDateBr(isoDate) : '';
          const isActive = idx === activeIndex;
          const label = formatHorizonLabel(horizonte);

          return (
            <button
              key={horizonte}
              type="button"
              aria-pressed={isActive}
              aria-label={
                weekday
                  ? `Horizonte ${label}, ${weekday}${shortDate ? ` ${shortDate}` : ''}`
                  : `Horizonte ${label}`
              }
              onClick={() => onSelectHorizon(idx)}
              className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-[2px] rounded-xl border px-0.5 py-1 text-center transition ${
                isActive
                  ? 'border-sky-500 bg-sky-500 text-white shadow-sm shadow-sky-500/30 dark:border-red-400/75 dark:bg-red-400/20 dark:text-red-200 dark:shadow-[0_0_12px_rgba(248,113,113,0.22)]'
                  : 'border-transparent bg-transparent text-slate-700 hover:bg-slate-100/90 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-slate-800/50 dark:hover:text-white'
              }`}
            >
              <span
                className={`${
                  isEightDays ? 'text-[10px]' : 'text-[11px]'
                } font-bold leading-none`}
              >
                {label}
              </span>
              <span
                className={`${
                  isEightDays ? 'text-[8.5px]' : 'text-[9px]'
                } font-medium leading-none ${
                  isActive
                    ? 'text-sky-50 dark:text-red-200/95'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {weekday || '—'}
              </span>
              {shortDate && (
                <span
                  className={`${
                    isEightDays ? 'text-[8.5px]' : 'text-[9px]'
                  } leading-none tabular-nums ${
                    isActive
                      ? 'text-sky-100/95 dark:text-red-200/80'
                      : 'text-slate-400 dark:text-slate-400'
                  }`}
                >
                  {shortDate}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <nav
      aria-label={
        isEightDays
          ? 'Linha do tempo de previsão (Hoje a D+7)'
          : 'Linha do tempo de previsão (D+1 a D+7)'
      }
      className="glass-pill no-scrollbar flex items-center gap-1.5 sm:gap-2 rounded-full px-2 py-1.5 max-w-full overflow-x-auto"
    >
      <TimelinePlayButton
        isPlaying={isPlaying}
        onTogglePlay={onTogglePlay}
        prefersReducedMotion={prefersReducedMotion}
      />

      <div className="flex items-center gap-1 sm:gap-1.5">
        {safeHorizontes.map((horizonte, idx) => {
          const isoDate = resolveHorizonDate(
            horizonte,
            dataEmissao,
            selectedPlantDias,
          );
          const weekday = isoDate ? getWeekdayPtBr(isoDate) : '';
          const shortDate = isoDate ? formatShortDateBr(isoDate) : '';
          const subLabel =
            weekday && shortDate ? `${weekday} · ${shortDate}` : weekday || '—';
          const isActive = idx === activeIndex;
          const label = formatHorizonLabel(horizonte);

          return (
            <button
              key={horizonte}
              type="button"
              aria-pressed={isActive}
              aria-label={
                weekday
                  ? `Horizonte ${label}, ${weekday}${shortDate ? ` ${shortDate}` : ''}`
                  : `Horizonte ${label}`
              }
              onClick={() => onSelectHorizon(idx)}
              className={`flex min-h-[44px] min-w-[54px] ${
                isEightDays ? 'sm:min-w-[58px]' : 'sm:min-w-[64px]'
              } shrink-0 flex-col items-center justify-center rounded-xl border px-2 py-1 text-center transition ${
                isActive
                  ? 'border-sky-500 bg-sky-500 text-white shadow-sm shadow-sky-500/30 dark:border-red-400/75 dark:bg-red-400/20 dark:text-red-200 dark:shadow-[0_0_14px_rgba(248,113,113,0.22)]'
                  : 'border-transparent bg-transparent text-slate-700 hover:border-slate-900/10 hover:bg-slate-100/90 hover:text-slate-950 dark:text-slate-300 dark:hover:border-slate-400/25 dark:hover:bg-slate-800/50 dark:hover:text-white'
              }`}
            >
              <span className="text-xs font-bold leading-tight">{label}</span>
              <span
                className={`text-[10px] leading-tight whitespace-nowrap ${
                  isActive
                    ? 'text-sky-50 font-medium dark:text-red-200/90'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {subLabel}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
