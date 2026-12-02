import {
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

export type BottomSheetState = 'peek' | 'expanded';

export interface BottomSheetProps {
  state: BottomSheetState;
  onStateChange: (next: BottomSheetState) => void;
  title: string;
  prefersReducedMotion?: boolean;
  peekSummary?: ReactNode;
  overlay?: boolean;
  children: ReactNode;
  className?: string;
}

const DRAG_SNAP_THRESHOLD_PX = 36;
const CLICK_DRAG_TOLERANCE_PX = 8;
const OVERLAY_PEEK_HEIGHT_PX = 88;
const NON_OVERLAY_PEEK_HEIGHT_PX = 156;
const OVERLAY_EXPANDED_VH_RATIO = 0.76;

export function BottomSheet({
  state,
  onStateChange,
  title,
  prefersReducedMotion = false,
  peekSummary,
  overlay = false,
  children,
  className = '',
}: BottomSheetProps) {
  const isExpanded = state === 'expanded';
  const [liveHeightPx, setLiveHeightPx] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const sheetRef = useRef<HTMLElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartHeightRef = useRef<number>(OVERLAY_PEEK_HEIGHT_PX);
  const pointerIdRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);

  const getMaxHeightPx = () => {
    const vh =
      typeof window !== 'undefined' && window.innerHeight > 0
        ? window.innerHeight
        : 800;
    return Math.round(vh * OVERLAY_EXPANDED_VH_RATIO);
  };

  const getMinHeightPx = () =>
    overlay ? OVERLAY_PEEK_HEIGHT_PX : NON_OVERLAY_PEEK_HEIGHT_PX;

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    dragStartYRef.current = event.clientY;
    pointerIdRef.current = event.pointerId;
    suppressClickRef.current = false;

    const measured = sheetRef.current?.getBoundingClientRect().height;
    dragStartHeightRef.current =
      measured && measured > 0
        ? measured
        : isExpanded
          ? getMaxHeightPx()
          : getMinHeightPx();

    setIsDragging(true);
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors in synthetic test environments
      }
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) {
      return;
    }
    const rawDelta = event.clientY - dragStartYRef.current;
    if (Math.abs(rawDelta) >= CLICK_DRAG_TOLERANCE_PX) {
      suppressClickRef.current = true;
    }
    // Expand/shrink height linearly from the bottom edge (never detaches from bottom-0)
    const minH = getMinHeightPx();
    const maxH = Math.max(minH + 100, getMaxHeightPx());
    const nextHeight = Math.max(
      minH,
      Math.min(maxH, dragStartHeightRef.current - rawDelta),
    );
    setLiveHeightPx(Math.round(nextHeight));
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragStartYRef.current === null) {
      return;
    }
    const deltaY = event.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (
      pointerIdRef.current !== null &&
      typeof event.currentTarget.releasePointerCapture === 'function'
    ) {
      try {
        event.currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // Ignore release errors
      }
    }
    pointerIdRef.current = null;
    setIsDragging(false);
    setLiveHeightPx(null);

    if (deltaY <= -DRAG_SNAP_THRESHOLD_PX) {
      onStateChange('expanded');
    } else if (deltaY >= DRAG_SNAP_THRESHOLD_PX) {
      onStateChange('peek');
    }
  };

  const handleToggleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onStateChange(isExpanded ? 'peek' : 'expanded');
  };

  const toggleLabel = isExpanded
    ? `Recolher painel ${title}`
    : `Expandir painel ${title}`;

  return (
    <section
      ref={sheetRef}
      role="region"
      aria-label={title}
      data-sheet-state={state}
      style={
        liveHeightPx !== null
          ? { height: `${liveHeightPx}px` }
          : undefined
      }
      className={`glass-sheet ${
        overlay
          ? 'fixed inset-x-0 bottom-0 z-[25]'
          : 'relative z-20'
      } flex w-full flex-col rounded-t-3xl shadow-[0_-12px_36px_rgba(15,23,42,0.16)] dark:shadow-[0_-14px_40px_rgba(2,6,23,0.75)] md:mx-auto md:max-w-3xl md:border-x md:border-slate-900/10 dark:md:border-slate-400/20 ${
        overlay
          ? isExpanded
            ? 'h-[76dvh]'
            : liveHeightPx !== null
              ? 'h-[88px]'
              : 'h-[88px] overflow-hidden'
          : isExpanded
            ? 'flex-1 min-h-0'
            : 'h-[156px] md:h-[204px] shrink-0'
      } ${
        !isDragging && !prefersReducedMotion
          ? 'transition-[height,transform] duration-250 ease-out'
          : ''
      } ${className}`}
    >
      {/* Draggable + Clickable Handle */}
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-label={toggleLabel}
        onClick={handleToggleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className="flex min-h-[44px] w-full shrink-0 touch-none flex-col items-center justify-center gap-1 rounded-t-3xl px-4 pt-2 pb-1 text-slate-600 transition hover:text-sky-600 dark:text-slate-300 dark:hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-sky-500 focus-visible:outline-offset-[-2px] cursor-grab active:cursor-grabbing"
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-11 rounded-full bg-slate-400/50"
        />
        {peekSummary && !isExpanded ? (
          <div className="w-full pt-0.5">{peekSummary}</div>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {isExpanded ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Recolher</span>
              </>
            ) : (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Expandir</span>
              </>
            )}
          </span>
        )}
      </button>

      {/* Scrollable Sheet Body */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-4 md:px-4 space-y-3 ${
          overlay && !isExpanded ? 'pt-0.5' : 'pt-1'
        }`}
      >
        {children}
      </div>
    </section>
  );
}
