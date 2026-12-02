import { useEffect, useRef, type RefObject } from 'react';
import { Info, ShieldAlert, X } from 'lucide-react';
import type { HealthResponse } from '../api/types';
import { CAUSE_STYLES, RISK_STYLES } from '../constants/colors';

export interface InfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  health?: HealthResponse;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}

export interface AttributionFooterProps {
  health?: HealthResponse;
  className?: string;
}

export function AttributionFooter({
  health,
  className = '',
}: AttributionFooterProps) {
  return (
    <footer
      className={`text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 space-y-1 ${className}`}
    >
      {health?.aviso && (
        <p className="text-slate-600 dark:text-slate-300/90">{health.aviso}</p>
      )}
      <p className="font-medium text-slate-700 dark:text-slate-300">
        Dados: ONS (CC BY 4.0)
      </p>
      <p>
        Apoio ao planejamento; não interfere na operação do sistema elétrico.
      </p>
    </footer>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container || typeof container.querySelectorAll !== 'function') {
    return [];
  }
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      el.getAttribute('aria-hidden') !== 'true' &&
      !el.hasAttribute('disabled') &&
      el.tabIndex !== -1,
  );
}

export function InfoModal({
  isOpen,
  onClose,
  health,
  returnFocusTo,
}: InfoModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const previousFocusRef = useRef<{ focus?: () => void } | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (!wasOpenRef.current && typeof document !== 'undefined') {
        previousFocusRef.current = document.activeElement as
          | { focus?: () => void }
          | null;
      }
      wasOpenRef.current = true;
      if (closeButtonRef.current) {
        closeButtonRef.current.focus();
      } else {
        const focusables = getFocusableElements(dialogRef.current);
        (focusables[0] ?? dialogRef.current)?.focus?.();
      }
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const restoreTarget = returnFocusTo?.current ?? previousFocusRef.current;
      previousFocusRef.current = null;
      restoreTarget?.focus?.();
    }
  }, [isOpen, returnFocusTo]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab') {
        const dialog = dialogRef.current;
        if (!dialog) {
          return;
        }
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active =
          typeof document !== 'undefined' ? document.activeElement : null;
        const isInside =
          typeof dialog.contains === 'function'
            ? dialog.contains(active)
            : focusables.includes(active as HTMLElement);

        if (event.shiftKey) {
          if (!isInside || active === first) {
            event.preventDefault();
            last.focus();
          }
        } else if (!isInside || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-slate-950/75"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-modal-title"
        tabIndex={-1}
        className="glass-card animate-modal-in w-full max-w-lg rounded-2xl p-5 sm:p-6 text-slate-900 dark:text-slate-100 shadow-2xl max-h-[90dvh] overflow-y-auto space-y-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/12 text-sky-600 dark:border-cyan-400/35 dark:bg-cyan-400/15 dark:text-cyan-300">
              <Info className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="info-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-50"
              >
                Sobre o FullIA Energy
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Previsão probabilística de curtailment (D+1 a D+7)
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de informações"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-900/12 bg-slate-50 text-slate-600 transition hover:border-sky-500/40 hover:text-slate-950 dark:border-slate-400/20 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:border-cyan-400/40 dark:hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <section className="rounded-xl border border-slate-900/10 bg-slate-50/90 p-3.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:border-slate-400/15 dark:bg-slate-950/50 dark:text-slate-300">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
            <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0" aria-hidden="true" />
            <span>Aviso e Governança</span>
          </div>
          {health?.aviso ? (
            <p
              className={
                health.fonte_dados === 'demo'
                  ? 'text-amber-800 dark:text-amber-200/95'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              {health.aviso}
            </p>
          ) : (
            <p className="text-slate-600 dark:text-slate-300">
              Os valores monetários em R$ são estimativas calculadas com base no preço adotado pelo usuário.
            </p>
          )}
          <p>
            <strong className="text-slate-900 dark:text-slate-100">Dados: ONS (CC BY 4.0)</strong>
          </p>
          <p className="text-slate-600 dark:text-slate-300">
            Apoio ao planejamento; não interfere na operação do sistema elétrico
          </p>
        </section>

        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Faixas de risco severo
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className={`rounded-xl border p-2.5 ${RISK_STYLES.low.bgClass} ${RISK_STYLES.low.borderClass}`}>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${RISK_STYLES.low.barBgClass}`}
                  aria-hidden="true"
                />
                <span className={`font-semibold ${RISK_STYLES.low.textClass}`}>
                  &lt; 40% ({RISK_STYLES.low.label})
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                Baixa probabilidade de corte severo
              </p>
            </div>
            <div className={`rounded-xl border p-2.5 ${RISK_STYLES.medium.bgClass} ${RISK_STYLES.medium.borderClass}`}>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${RISK_STYLES.medium.barBgClass}`}
                  aria-hidden="true"
                />
                <span className={`font-semibold ${RISK_STYLES.medium.textClass}`}>
                  40% a &lt;70% ({RISK_STYLES.medium.label})
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                Atenção para restrição operacional
              </p>
            </div>
            <div className={`rounded-xl border p-2.5 ${RISK_STYLES.high.bgClass} ${RISK_STYLES.high.borderClass}`}>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${RISK_STYLES.high.barBgClass}`}
                  aria-hidden="true"
                />
                <span className={`font-semibold ${RISK_STYLES.high.textClass}`}>
                  ≥ 70% ({RISK_STYLES.high.label})
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
                Risco elevado de curtailment severo
              </p>
            </div>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Causas de restrição (ONS)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            {Object.values(CAUSE_STYLES).map((cause) => (
              <div
                key={cause.code}
                className="rounded-xl border border-slate-900/10 bg-slate-50 p-2.5 flex items-center gap-2 dark:border-slate-400/15 dark:bg-slate-900/60"
              >
                <span
                  className={`h-3 w-3 shrink-0 rounded-sm ${cause.bgClass}`}
                  aria-hidden="true"
                />
                <div>
                  <p className={`font-semibold ${cause.textClass}`}>
                    {cause.code}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {cause.label}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-sky-500/40 bg-sky-500/12 px-5 text-sm font-medium text-sky-700 transition hover:bg-sky-500/20 dark:border-cyan-400/40 dark:bg-cyan-400/15 dark:text-cyan-200 dark:hover:bg-cyan-400/25"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
