import { useState } from 'react';
import { RISK_STYLES } from '../constants/colors';
import type { ShapDriver } from '../api/types';
import { formatNumberPtBr } from '../utils/format';

export interface ShapDriversProps {
  drivers: readonly ShapDriver[];
  title?: string;
  isIllustrative?: boolean;
  className?: string;
}

function formatSignedImpact(value: number): string {
  const absVal = Math.abs(value);
  if (absVal < 0.005) {
    return '0,00';
  }
  const sign = value > 0 ? '+' : '-';
  return `${sign}${formatNumberPtBr(absVal, 2)}`;
}

export function ShapDrivers({
  drivers,
  title = 'O que puxou a previsão de corte?',
  isIllustrative = true,
  className = '',
}: ShapDriversProps) {
  const [showHelp, setShowHelp] = useState(false);

  const sanitized = drivers.map((driver) => {
    const raw = Number.isFinite(driver.impacto) ? driver.impacto : 0;
    return {
      rotulo: driver.rotulo,
      safeImpact: Math.abs(raw) < 0.005 ? 0 : raw,
    };
  });

  const maxAbsImpact = sanitized.reduce(
    (max, item) => Math.max(max, Math.abs(item.safeImpact)),
    0,
  );

  return (
    <section
      aria-label="Fatores que influenciaram a previsão de corte"
      className={`rounded-xl border border-slate-900/10 bg-slate-50/85 p-3 space-y-2.5 dark:border-slate-400/15 dark:bg-slate-950/45 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            {title}
          </h3>
          <button
            type="button"
            onClick={() => setShowHelp((prev) => !prev)}
            aria-expanded={showHelp}
            aria-label="Como ler os fatores da previsão"
            title="Barras à esquerda (azul) reduzem o risco de corte; barras à direita (vermelho/âmbar) aumentam o risco."
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-slate-200/80 text-[10px] font-bold text-slate-600 transition-colors hover:bg-slate-300/80 hover:text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-slate-100"
          >
            ?
          </button>
        </div>
        {isIllustrative && (
          <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-200">
            Ilustrativo
          </span>
        )}
      </div>

      {showHelp && (
        <p className="rounded-lg border border-slate-200/90 bg-white/90 px-2.5 py-1.5 text-[11px] leading-snug text-slate-600 dark:border-slate-700/80 dark:bg-slate-900/80 dark:text-slate-300">
          Barras à esquerda (azul) puxam o risco de corte para baixo; barras à direita
          (vermelho/âmbar) puxam o risco para cima. O número no centro de cada barra mostra o
          peso daquele fator na decisão do modelo.
        </p>
      )}

      {sanitized.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isIllustrative
            ? 'Nenhum fator ilustrativo disponível para este horizonte.'
            : 'Nenhum fator explicativo disponível para este horizonte.'}
        </p>
      ) : (
        <>
          <div
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-slate-200/80 pb-1.5 text-[11px] font-semibold dark:border-slate-800/80"
            aria-hidden="true"
          >
            <span className="text-left text-sky-700 dark:text-cyan-300">
              ← Reduz risco
            </span>
            <span className="h-3 w-px bg-slate-300 dark:bg-slate-600" />
            <span className="text-right text-red-600 dark:text-red-400">
              Aumenta risco →
            </span>
          </div>

          <ul className="space-y-2.5">
            {sanitized.map((driver, idx) => {
              const absVal = Math.abs(driver.safeImpact);
              const rawPct =
                maxAbsImpact > 0 ? Math.round((absVal / maxAbsImpact) * 100) : 0;
              const widthPct =
                absVal > 0 ? Math.max(26, Math.min(100, rawPct)) : 0;

              let barClass = 'bg-slate-500';
              if (driver.safeImpact > 0) {
                if (maxAbsImpact > 0 && driver.safeImpact / maxAbsImpact >= 0.5) {
                  barClass = RISK_STYLES.high.barBgClass;
                } else {
                  barClass = RISK_STYLES.medium.barBgClass;
                }
              } else if (driver.safeImpact < 0) {
                barClass = RISK_STYLES.low.barBgClass;
              }

              const impactLabel = formatSignedImpact(driver.safeImpact);

              return (
                <li
                  key={`${driver.rotulo}-${idx}`}
                  aria-label={`${driver.rotulo}: impacto ${impactLabel}`}
                  className="space-y-1 text-xs"
                >
                  <p className="leading-snug text-slate-700 dark:text-slate-200">
                    {driver.rotulo}
                  </p>
                  <div className="relative flex h-5 w-full items-center overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800/80">
                    {/* Eixo central (0) */}
                    <div
                      className="pointer-events-none absolute inset-y-0 left-1/2 z-10 w-px -translate-x-1/2 bg-slate-400/75 dark:bg-slate-500/75"
                      aria-hidden="true"
                    />

                    {/* Metade esquerda: Reduz risco (negativo) */}
                    <div className="flex h-full w-1/2 justify-end">
                      {driver.safeImpact < 0 && (
                        <div
                          className={`flex h-full items-center justify-center rounded-l-full px-1.5 transition-all ${barClass}`}
                          style={{ width: `${widthPct}%`, minWidth: '2.75rem' }}
                        >
                          <span className="text-[11px] font-semibold leading-none tabular-nums text-black">
                            {impactLabel}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Metade direita: Aumenta risco (positivo) */}
                    <div className="flex h-full w-1/2 justify-start">
                      {driver.safeImpact > 0 && (
                        <div
                          className={`flex h-full items-center justify-center rounded-r-full px-1.5 transition-all ${barClass}`}
                          style={{ width: `${widthPct}%`, minWidth: '2.75rem' }}
                        >
                          <span className="text-[11px] font-semibold leading-none tabular-nums text-black">
                            {impactLabel}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Neutro (0,00) */}
                    {driver.safeImpact === 0 && (
                      <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                        <span
                          data-neutral-bar="true"
                          className="rounded-full bg-slate-200 px-1.5 text-[11px] font-semibold leading-none tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        >
                          {impactLabel}
                        </span>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
