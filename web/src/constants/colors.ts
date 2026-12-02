export type RiskTier = 'low' | 'medium' | 'high';

export interface RiskStyle {
  tier: RiskTier;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
  textClass: string;
  bgClass: string;
  borderClass: string;
  barBgClass: string;
}

export type CauseCode = 'ENE' | 'CNF' | 'REL';

export interface CauseStyle {
  code: string;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
  bgClass: string;
  textClass: string;
  onBarTextClass: string;
}

export const RISK_THRESHOLDS = {
  MEDIUM: 0.4,
  HIGH: 0.7,
} as const;

export const RISK_STYLES: Record<RiskTier, RiskStyle> = {
  low: {
    tier: 'low',
    label: 'Baixo',
    hex: '#22D3EE',
    rgb: [34, 211, 238],
    textClass: 'text-sky-700 dark:text-cyan-400',
    bgClass: 'bg-sky-500/12 dark:bg-cyan-400/15',
    borderClass: 'border-sky-500/35 dark:border-cyan-400/40',
    barBgClass: 'bg-sky-500 dark:bg-cyan-400',
  },
  medium: {
    tier: 'medium',
    label: 'Moderado',
    hex: '#FBBF24',
    rgb: [251, 191, 36],
    textClass: 'text-amber-700 dark:text-amber-400',
    bgClass: 'bg-amber-500/12 dark:bg-amber-400/15',
    borderClass: 'border-amber-500/35 dark:border-amber-400/40',
    barBgClass: 'bg-amber-500 dark:bg-amber-400',
  },
  high: {
    tier: 'high',
    label: 'Alto',
    hex: '#F87171',
    rgb: [248, 113, 113],
    textClass: 'text-red-700 dark:text-red-400',
    bgClass: 'bg-red-500/12 dark:bg-red-400/15',
    borderClass: 'border-red-500/35 dark:border-red-400/40',
    barBgClass: 'bg-red-500 dark:bg-red-400',
  },
};

export const CAUSE_STYLES: Record<CauseCode, CauseStyle> = {
  ENE: {
    code: 'ENE',
    label: 'Energética',
    hex: '#FBBF24',
    rgb: [251, 191, 36],
    bgClass: 'bg-amber-400',
    textClass: 'text-amber-700 dark:text-amber-400',
    onBarTextClass: 'text-slate-950',
  },
  CNF: {
    code: 'CNF',
    label: 'Confiabilidade',
    hex: '#3B82F6',
    rgb: [59, 130, 246],
    bgClass: 'bg-blue-500',
    textClass: 'text-blue-700 dark:text-blue-400',
    onBarTextClass: 'text-white',
  },
  REL: {
    code: 'REL',
    label: 'Elétrica (REL)',
    hex: '#8B5CF6',
    rgb: [139, 92, 246],
    bgClass: 'bg-violet-500',
    textClass: 'text-violet-700 dark:text-violet-400',
    onBarTextClass: 'text-white',
  },
};

const FALLBACK_CAUSE_BASE: Omit<CauseStyle, 'code'> = {
  label: 'Outra',
  hex: '#94A3B8',
  rgb: [148, 163, 184],
  bgClass: 'bg-slate-400',
  textClass: 'text-slate-400',
  onBarTextClass: 'text-slate-950',
};

function sanitizeRiskValue(prob: number): number {
  if (!Number.isFinite(prob) || prob < 0) {
    return 0;
  }
  return prob;
}

export function getRiskTier(prob: number): RiskTier {
  const safeProb = sanitizeRiskValue(prob);
  if (safeProb >= RISK_THRESHOLDS.HIGH) {
    return 'high';
  }
  if (safeProb >= RISK_THRESHOLDS.MEDIUM) {
    return 'medium';
  }
  return 'low';
}

export function getRiskStyle(prob: number): RiskStyle {
  return RISK_STYLES[getRiskTier(prob)];
}

export function getRiskColor(prob: number): string {
  return getRiskStyle(prob).hex;
}

export function getRiskRgb(prob: number): readonly [number, number, number] {
  return getRiskStyle(prob).rgb;
}

export function getCauseStyle(causa?: string | null): CauseStyle {
  const normalized = (causa ?? '').trim().toUpperCase();
  if (normalized === 'ENE' || normalized === 'CNF' || normalized === 'REL') {
    return CAUSE_STYLES[normalized];
  }
  return {
    code: normalized || 'OUTRO',
    ...FALLBACK_CAUSE_BASE,
  };
}

export function getCauseColor(causa?: string | null): string {
  return getCauseStyle(causa).hex;
}
