import { getWeekdayPtBr } from '../utils/dates';
import { normalizeFonte, normalizeSubsistema } from '../utils/filters';

export interface ShapDriver {
  rotulo: string;
  impacto: number;
}

export interface MockShapParams {
  idOns: string;
  fonte: string;
  subsistema?: string;
  horizonte: number;
  probCorteSevero?: number;
  dataAlvo?: string;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function roundImpact(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getMockShapDrivers(params: MockShapParams): ShapDriver[] {
  const {
    idOns,
    fonte,
    subsistema = 'NE',
    horizonte,
    probCorteSevero = 0.75,
    dataAlvo,
  } = params;

  const seed = hashSeed(`${idOns}|${horizonte}|${dataAlvo ?? ''}`);
  const normFonte = normalizeFonte(fonte);
  const normSub = normalizeSubsistema(subsistema || 'NE') || 'NE';
  const weekday = dataAlvo ? getWeekdayPtBr(dataAlvo) : '';

  // Specific domain examples documented in docs/pitch_notas.md (lines 181-183)
  if (idOns === 'CJU_MGARN' && probCorteSevero >= 0.7) {
    return [
      { rotulo: 'Padrão de fim de semana', impacto: 1.3 },
      { rotulo: weekday === 'Dom' ? 'Domingo / baixa carga' : 'Baixa carga no subsistema', impacto: 0.5 },
      { rotulo: '9 dias seguidos de corte', impacto: 0.09 },
    ];
  }

  if (idOns === 'CJU_RSSVPA' && probCorteSevero >= 0.7) {
    return [
      { rotulo: 'Histórico recente 7d = 100%', impacto: 0.53 },
      { rotulo: 'Vento previsto a 100 m = 9,3 m/s', impacto: 0.43 },
      { rotulo: 'Corte severo no dia anterior', impacto: 0.24 },
    ];
  }

  const windSpeedTenths = 78 + (seed % 34); // 7.8 .. 11.1 m/s
  const windStr = (windSpeedTenths / 10).toFixed(1).replace('.', ',');
  const streakDays = 3 + (seed % 8); // 3 .. 10 dias
  const recentRatePct = 55 + (seed % 41); // 55 .. 95%

  if (probCorteSevero < 0.4) {
    const protective: ShapDriver[] =
      normFonte === 'SOLAR'
        ? [
            { rotulo: 'Carga regional absorvendo geração', impacto: roundImpact(-0.42 - (seed % 15) * 0.01) },
            { rotulo: `Vento moderado em ${normSub} (${(4.2 + (seed % 18) * 0.1).toFixed(1).replace('.', ',')} m/s)`, impacto: roundImpact(-0.26 - (seed % 10) * 0.01) },
            { rotulo: 'Baixa recorrência de corte nos últimos 7d', impacto: roundImpact(-0.18 - (seed % 8) * 0.01) },
            { rotulo: 'Padrão histórico 28d no dia da semana', impacto: roundImpact(0.08 + (seed % 6) * 0.01) },
          ]
        : [
            { rotulo: 'Vento a 100 m abaixo da faixa crítica', impacto: roundImpact(-0.39 - (seed % 14) * 0.01) },
            { rotulo: 'Escoamento estável no ponto de conexão', impacto: roundImpact(-0.24 - (seed % 10) * 0.01) },
            { rotulo: 'Sem corte severo no dia anterior', impacto: roundImpact(-0.16 - (seed % 7) * 0.01) },
            { rotulo: 'Sazonalidade mensal da região', impacto: roundImpact(0.07 + (seed % 5) * 0.01) },
          ];
    return protective.sort((a, b) => Math.abs(b.impacto) - Math.abs(a.impacto));
  }

  const scale = probCorteSevero >= 0.7 ? 1.0 : 0.65;

  const calendarLabel =
    weekday === 'Dom'
      ? 'Domingo / baixa carga'
      : weekday === 'Sáb'
        ? 'Fim de semana / baixa carga'
        : 'Padrão histórico 28d no dia da semana';

  const drivers: ShapDriver[] =
    normFonte === 'SOLAR'
      ? [
          {
            rotulo: calendarLabel,
            impacto: roundImpact((0.52 + (seed % 25) * 0.01) * scale),
          },
          {
            rotulo: `Vento forte ${normSub} (${windStr} m/s)`,
            impacto: roundImpact((0.38 + ((seed >> 3) % 20) * 0.01) * scale),
          },
          {
            rotulo: `${streakDays} dias seguidos de corte`,
            impacto: roundImpact((0.22 + ((seed >> 6) % 15) * 0.01) * scale),
          },
          {
            rotulo: `Taxa de corte severo 7d (${recentRatePct}%)`,
            impacto: roundImpact((0.14 + ((seed >> 9) % 10) * 0.01) * scale),
          },
        ]
      : [
          {
            rotulo: `Histórico recente 7d elevado (${recentRatePct}%)`,
            impacto: roundImpact((0.48 + (seed % 22) * 0.01) * scale),
          },
          {
            rotulo: `Vento forte a 100 m (${windStr} m/s)`,
            impacto: roundImpact((0.39 + ((seed >> 4) % 18) * 0.01) * scale),
          },
          {
            rotulo: 'Congestionamento no ponto de conexão',
            impacto: roundImpact((0.24 + ((seed >> 7) % 14) * 0.01) * scale),
          },
          {
            rotulo: 'Corte severo no dia anterior',
            impacto: roundImpact((0.15 + ((seed >> 10) % 10) * 0.01) * scale),
          },
        ];

  return drivers.sort((a, b) => Math.abs(b.impacto) - Math.abs(a.impacto));
}
