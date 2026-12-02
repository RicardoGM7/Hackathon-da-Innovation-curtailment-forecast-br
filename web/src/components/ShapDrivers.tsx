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
  title = 'Por que a IA alertou? (SHAP)',
  isIllustrative = true,
  className = '',
}: ShapDriversProps) {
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
      aria-label="Explicabilidade da previsão (SHAP)"
      className={`rounded-xl border border-slate-900/10 bg-slate-50/85 p-3 space-y-2.5 dark:border-slate-400/15 dark:bg-slate-950/45 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {title}
        </h3>
        {isIllustrative ? (
          <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-200">
            Ilustrativo
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-sky-500/40 bg-sky-500/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-700 dark:border-cyan-400/45 dark:bg-cyan-400/15 dark:text-cyan-200">
            TreeSHAP Real
          </span>
        )}
      </div>

      {sanitized.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isIllustrative
            ? 'Nenhum fator ilustrativo disponível para este horizonte.'
            : 'Nenhum fator explicativo disponível para este horizonte.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {sanitized.map((driver, idx) => {
            const absVal = Math.abs(driver.safeImpact);
            const rawPct =
              maxAbsImpact > 0 ? Math.round((absVal / maxAbsImpact) * 100) : 0;
            const widthPct =
              absVal > 0 ? Math.max(4, Math.min(100, rawPct)) : 0;

            let barClass = 'bg-slate-500';
            let textClass = 'text-slate-500 dark:text-slate-400';

            if (driver.safeImpact > 0) {
              if (maxAbsImpact > 0 && driver.safeImpact / maxAbsImpact >= 0.5) {
                barClass = RISK_STYLES.high.barBgClass;
                textClass = 'text-red-600 dark:text-red-300';
              } else {
                barClass = RISK_STYLES.medium.barBgClass;
                textClass = 'text-amber-600 dark:text-amber-300';
              }
            } else if (driver.safeImpact < 0) {
              barClass = RISK_STYLES.low.barBgClass;
              textClass = 'text-sky-700 dark:text-cyan-300';
            }

            const impactLabel = formatSignedImpact(driver.safeImpact);

            return (
              <li
                key={`${driver.rotulo}-${idx}`}
                aria-label={`${driver.rotulo}: impacto ${impactLabel}`}
                className="flex items-center gap-2.5 text-xs"
              >
                <span
                  className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200"
                  title={driver.rotulo}
                >
                  {driver.rotulo}
                </span>
                <div
                  className="h-2 w-24 sm:w-28 shrink-0 overflow-hidden rounded-full bg-slate-200/90 dark:bg-slate-800/80"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all ${barClass}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
                <span
                  className={`w-12 shrink-0 text-right font-semibold tabular-nums ${textClass}`}
                >
                  {impactLabel}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
