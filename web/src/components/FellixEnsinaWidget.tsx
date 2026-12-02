import { useEffect, useRef } from 'react';
import { ChevronDown, ChevronRight, MonitorPlay } from 'lucide-react';

export interface FellixEnsinaWidgetProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  onClose?: () => void;
  videoSrc?: string;
  isMobile?: boolean;
  className?: string;
}

export function FellixEnsinaWidget({
  isOpen,
  onToggleOpen,
  onClose,
  videoSrc = '/FulliaEnergyExplainer.mp4',
  isMobile = false,
  className = '',
}: FellixEnsinaWidgetProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isOpen && videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
  }, [isOpen]);

  // Minimized trigger: compact circular FAB on mobile, full pill on desktop
  if (!isOpen) {
    if (isMobile) {
      return (
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label="Abrir Briefing Operacional (vídeo explicativo)"
          title="Briefing Operacional"
          aria-expanded={false}
          data-testid="fellix-ensina-minimized-pill"
          className={`inline-flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-slate-300/85 bg-slate-100/95 text-emerald-600 shadow-lg backdrop-blur-md transition hover:border-emerald-500/60 hover:scale-[1.04] dark:border-emerald-400/45 dark:bg-[#091326]/95 dark:text-emerald-400 dark:hover:border-emerald-300/80 focus-visible:outline-2 focus-visible:outline-emerald-500 focus-visible:outline-offset-2 ${className}`}
        >
          <MonitorPlay className="h-5 w-5" aria-hidden="true" />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={onToggleOpen}
        aria-label="Abrir Briefing Operacional (vídeo explicativo)"
        aria-expanded={false}
        data-testid="fellix-ensina-minimized-pill"
        className={`glass-card group inline-flex items-center gap-2.5 rounded-full py-2 pl-2.5 pr-4 text-left shadow-lg transition hover:border-emerald-500/45 hover:shadow-xl dark:hover:border-emerald-400/45 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-2 ${className}`}
      >
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100/90 text-slate-600 transition group-hover:bg-emerald-50 group-hover:text-emerald-700 dark:bg-slate-800/80 dark:text-slate-300 dark:group-hover:bg-emerald-400/15 dark:group-hover:text-emerald-200"
        >
          <ChevronRight className="h-4 w-4" />
        </span>

        <span
          aria-hidden="true"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200/90 text-emerald-600 shadow-xs ring-1 ring-slate-300/80 dark:bg-[#091326] dark:text-emerald-400 dark:ring-emerald-400/25"
        >
          <MonitorPlay className="h-4.5 w-4.5" />
        </span>

        <span className="flex flex-col leading-tight">
          <span className="text-xs font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Briefing Operacional
          </span>
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            Vídeo explicativo
          </span>
        </span>
      </button>
    );
  }

  return (
    <section
      aria-label="Briefing Operacional — Vídeo explicativo do FullIA Energy"
      data-testid="fellix-ensina-panel"
      className={`glass-card flex flex-col overflow-hidden rounded-2xl shadow-2xl ${
        isMobile ? 'mx-auto w-[min(82vw,300px)]' : 'w-[236px] xl:w-[256px]'
      } ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-900/8 px-3 py-2 dark:border-slate-400/15">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200/90 text-emerald-600 shadow-xs ring-1 ring-slate-300/80 dark:bg-[#091326] dark:text-emerald-400 dark:ring-emerald-400/25"
          >
            <MonitorPlay className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0 leading-tight">
            <h2 className="truncate text-xs font-bold tracking-tight text-slate-900 dark:text-slate-50">
              Briefing Operacional
            </h2>
            <p className="truncate text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              Vídeo explicativo
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose ?? onToggleOpen}
          aria-label="Minimizar Briefing Operacional"
          title="Minimizar"
          data-testid="fellix-ensina-minimize-button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100/90 text-slate-600 transition hover:bg-sky-50 hover:text-sky-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-cyan-400/15 dark:hover:text-cyan-200"
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Full-bleed Vertical 9:16 Video Player (no black bars) */}
      <div className="relative w-full aspect-[9/16] max-h-[calc(100dvh-295px)] overflow-hidden">
        <video
          ref={videoRef}
          src={videoSrc}
          controls
          playsInline
          preload="metadata"
          aria-label="Vídeo explicativo sobre o impacto do FullIA Energy"
          className="block h-full w-full object-cover [&:fullscreen]:bg-black [&:fullscreen]:object-contain [&:-webkit-full-screen]:bg-black [&:-webkit-full-screen]:object-contain"
        />
      </div>
    </section>
  );
}
