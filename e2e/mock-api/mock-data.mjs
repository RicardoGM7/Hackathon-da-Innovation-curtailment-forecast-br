/**
 * Deterministic R1-contract mock dataset and profile generator for FullIA Energy.
 * Single source of truth used by both `/portfolio` and `/previsao/{id_ons}`.
 */

export const DEFAULT_AVISO =
  'Previsões baseadas em dados históricos do ONS (CC BY 4.0). Ferramenta de apoio ao planejamento; não interfere na operação do sistema elétrico.';

export const BASE_EMISSION_DATES = ['2026-11-18', '2026-11-20', '2026-11-23'];

export const VALID_PROFILES = [
  'default',
  'all-null-observado',
  'large-270',
  'zero-alerts',
  'timezone-edge',
  'single-date',
  'risk-extremes',
];

export const BASE_PLANTS = [
  {
    id_ons: 'CJU_MGAR2',
    nome: 'Conj. Arinos 2 500 kV',
    fonte: 'Solar',
    estado: 'MG',
    subsistema: 'SE',
    latitude: -15.915,
    longitude: -46.105,
    potencia_mw: 360,
    // Spans >=0.70, 0.40..0.69, <0.40 across D+1..D+7
    baseRisco: [0.78, 0.74, 0.70, 0.69, 0.52, 0.40, 0.39],
    baseMwh: [420.5, 395.0, 360.2, 340.0, 255.4, 190.8, 165.0],
    // D+1 ENE-dominant, D+3 REL-dominant (covers pairwise P19)
    causesPctByHorizon: [
      { ENE: 62, CNF: 25, REL: 13 },
      { ENE: 48, CNF: 30, REL: 22 },
      { ENE: 18, CNF: 22, REL: 60 },
      { ENE: 35, CNF: 45, REL: 20 },
      { ENE: 50, CNF: 30, REL: 20 },
      { ENE: 40, CNF: 35, REL: 25 },
      { ENE: 55, CNF: 25, REL: 20 },
    ],
  },
  {
    id_ons: 'CJU_BAJUA',
    nome: 'Conj. Juazeiro Solar',
    fonte: 'Solar',
    estado: 'BA',
    subsistema: 'NE',
    latitude: -9.438,
    longitude: -40.503,
    potencia_mw: 280,
    // Exact 0.70 at D+1; overtakes CJU_MGAR2 at D+6 (0.81 > 0.40)
    baseRisco: [0.70, 0.68, 0.73, 0.75, 0.77, 0.81, 0.64],
    baseMwh: [310.0, 298.5, 334.0, 352.0, 368.4, 390.2, 275.0],
    causesPctByHorizon: [
      { ENE: 58, CNF: 27, REL: 15 },
      { ENE: 52, CNF: 28, REL: 20 },
      { ENE: 60, CNF: 25, REL: 15 },
      { ENE: 45, CNF: 35, REL: 20 },
      { ENE: 40, CNF: 40, REL: 20 },
      { ENE: 65, CNF: 20, REL: 15 },
      { ENE: 50, CNF: 30, REL: 20 },
    ],
  },
  {
    id_ons: 'CJU_RNJCM',
    nome: 'Conj. João Câmara III',
    fonte: 'Eólica',
    estado: 'RN',
    subsistema: 'NE',
    latitude: -5.537,
    longitude: -35.819,
    potencia_mw: 310,
    // Exact 0.69 boundary at D+1
    baseRisco: [0.69, 0.72, 0.66, 0.58, 0.49, 0.44, 0.36],
    baseMwh: [290.4, 318.0, 275.6, 240.0, 205.2, 184.0, 142.5],
    // CNF-dominant
    causesPctByHorizon: [
      { ENE: 27, CNF: 58, REL: 15 },
      { ENE: 22, CNF: 61, REL: 17 },
      { ENE: 30, CNF: 52, REL: 18 },
      { ENE: 25, CNF: 55, REL: 20 },
      { ENE: 28, CNF: 50, REL: 22 },
      { ENE: 32, CNF: 48, REL: 20 },
      { ENE: 35, CNF: 45, REL: 20 },
    ],
  },
  {
    id_ons: 'CJU_PIPIN',
    nome: 'Conj. Lagoa dos Ventos',
    fonte: 'Eólica',
    estado: 'PI',
    subsistema: 'NE',
    latitude: -8.284,
    longitude: -41.092,
    potencia_mw: 716,
    baseRisco: [0.54, 0.59, 0.63, 0.71, 0.68, 0.51, 0.42],
    baseMwh: [512.0, 548.5, 590.0, 640.3, 610.0, 480.2, 395.0],
    // REL-dominant
    causesPctByHorizon: [
      { ENE: 20, CNF: 25, REL: 55 },
      { ENE: 18, CNF: 24, REL: 58 },
      { ENE: 22, CNF: 20, REL: 58 },
      { ENE: 15, CNF: 25, REL: 60 },
      { ENE: 25, CNF: 25, REL: 50 },
      { ENE: 26, CNF: 29, REL: 45 },
      { ENE: 30, CNF: 30, REL: 40 },
    ],
  },
  {
    id_ons: 'CJU_RSSVP',
    nome: 'Conj. Santa Vitória do Palmar',
    fonte: 'Eólica',
    estado: 'RS',
    subsistema: 'S',
    latitude: -33.518,
    longitude: -53.368,
    potencia_mw: 420,
    // Exact 0.40 boundary at D+1
    baseRisco: [0.40, 0.46, 0.52, 0.48, 0.37, 0.31, 0.28],
    baseMwh: [185.0, 210.4, 244.0, 220.8, 165.0, 140.5, 122.0],
    causesPctByHorizon: [
      { ENE: 30, CNF: 50, REL: 20 },
      { ENE: 32, CNF: 48, REL: 20 },
      { ENE: 28, CNF: 52, REL: 20 },
      { ENE: 35, CNF: 45, REL: 20 },
      { ENE: 40, CNF: 40, REL: 20 },
      { ENE: 38, CNF: 42, REL: 20 },
      { ENE: 34, CNF: 46, REL: 20 },
    ],
  },
  {
    id_ons: 'CJU_MAPLM',
    nome: 'Conj. Paulino Neves',
    fonte: 'Eólica',
    estado: 'MA',
    subsistema: 'N',
    latitude: -2.724,
    longitude: -42.548,
    potencia_mw: 240,
    // Exact 0.39 boundary at D+1
    baseRisco: [0.39, 0.35, 0.42, 0.38, 0.30, 0.27, 0.22],
    baseMwh: [110.2, 98.0, 126.4, 105.0, 84.5, 76.0, 62.4],
    causesPctByHorizon: [
      { ENE: 45, CNF: 35, REL: 20 },
      { ENE: 42, CNF: 38, REL: 20 },
      { ENE: 48, CNF: 32, REL: 20 },
      { ENE: 44, CNF: 36, REL: 20 },
      { ENE: 40, CNF: 40, REL: 20 },
      { ENE: 46, CNF: 34, REL: 20 },
      { ENE: 50, CNF: 30, REL: 20 },
    ],
  },
  {
    id_ons: 'CJU_CEQXD',
    nome: 'Conj. Quixeré Solar',
    fonte: 'Solar',
    estado: 'CE',
    subsistema: 'NE',
    latitude: -5.074,
    longitude: -37.988,
    potencia_mw: 195,
    baseRisco: [0.24, 0.29, 0.33, 0.36, 0.28, 0.21, 0.17],
    baseMwh: [68.4, 82.0, 95.6, 102.0, 78.5, 58.0, 44.2],
    causesPctByHorizon: [
      { ENE: 55, CNF: 30, REL: 15 },
      { ENE: 52, CNF: 33, REL: 15 },
      { ENE: 50, CNF: 35, REL: 15 },
      { ENE: 48, CNF: 37, REL: 15 },
      { ENE: 54, CNF: 31, REL: 15 },
      { ENE: 56, CNF: 29, REL: 15 },
      { ENE: 58, CNF: 27, REL: 15 },
    ],
  },
  {
    id_ons: 'CJU_SCAGD',
    nome: 'Conj. Água Doce',
    fonte: 'Eólica',
    estado: 'SC',
    subsistema: 'S',
    latitude: -26.998,
    longitude: -51.554,
    potencia_mw: 180,
    baseRisco: [0.19, 0.22, 0.25, 0.20, 0.16, 0.14, 0.11],
    baseMwh: [42.0, 48.5, 55.0, 44.0, 36.2, 31.0, 24.8],
    causesPctByHorizon: [
      { ENE: 25, CNF: 55, REL: 20 },
      { ENE: 24, CNF: 56, REL: 20 },
      { ENE: 26, CNF: 54, REL: 20 },
      { ENE: 28, CNF: 52, REL: 20 },
      { ENE: 30, CNF: 50, REL: 20 },
      { ENE: 32, CNF: 48, REL: 20 },
      { ENE: 34, CNF: 46, REL: 20 },
    ],
  },
];

export function addDaysUtc(isoDate, days) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function parsePositivePrice(rawPrice) {
  if (rawPrice === null || rawPrice === undefined) return null;
  const trimmed = String(rawPrice).trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function round2(n) {
  return Number(n.toFixed(2));
}

function round1(n) {
  return Number(n.toFixed(1));
}

function clamp01(n) {
  return round2(Math.max(0, Math.min(1, n)));
}

function toCausesObject(pct) {
  const sum = pct.ENE + pct.CNF + pct.REL;
  if (sum === 0) {
    return { ENE: 0, CNF: 0, REL: 0 };
  }
  const ene = round2(pct.ENE / 100);
  const cnf = round2(pct.CNF / 100);
  const rel = round2(1 - ene - cnf);
  return { ENE: ene, CNF: cnf, REL: rel };
}

function maxCauseKey(causes) {
  const entries = [
    ['ENE', causes.ENE],
    ['CNF', causes.CNF],
    ['REL', causes.REL],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

export function getDatesForProfile(profile, datasOverride = null) {
  if (Array.isArray(datasOverride) && datasOverride.length > 0) {
    const sorted = [...datasOverride].sort();
    return {
      datas: [...datasOverride],
      primeira: sorted[0],
      ultima: sorted[sorted.length - 1],
    };
  }
  if (profile === 'single-date') {
    return {
      datas: ['2026-11-23'],
      primeira: '2026-11-23',
      ultima: '2026-11-23',
    };
  }
  if (profile === 'timezone-edge') {
    const datas = ['2024-02-28', '2025-11-01', '2025-12-31', '2026-03-14'];
    return {
      datas,
      primeira: '2024-02-28',
      ultima: '2026-03-14',
    };
  }
  return {
    datas: [...BASE_EMISSION_DATES],
    primeira: BASE_EMISSION_DATES[0],
    ultima: BASE_EMISSION_DATES[BASE_EMISSION_DATES.length - 1],
  };
}

function build270Plants() {
  const plants = [...BASE_PLANTS];
  const regions = [
    { subsistema: 'NE', states: ['BA', 'RN', 'CE', 'PI', 'PE'], lat: -7.5, lon: -39.5, allowSolar: true },
    { subsistema: 'SE', states: ['MG', 'SP'], lat: -17.5, lon: -45.5, allowSolar: true },
    { subsistema: 'S', states: ['RS', 'SC', 'PR'], lat: -29.0, lon: -52.5, allowSolar: false },
    { subsistema: 'N', states: ['MA', 'PA'], lat: -3.2, lon: -44.0, allowSolar: false },
  ];

  for (let i = plants.length; i < 270; i++) {
    const reg = regions[i % regions.length];
    const fonte = reg.allowSolar && i % 2 === 0 ? 'Solar' : 'Eólica';
    const estado = reg.states[i % reg.states.length];
    const id_ons = `CJU_SIM${String(i + 1).padStart(3, '0')}`;
    const base = 0.15 + ((i * 17) % 75) / 100;
    const baseRisco = Array.from({ length: 7 }, (_, h) =>
      clamp01(base + ((h - 3) * 0.03) * (i % 2 === 0 ? 1 : -1))
    );
    const baseMwh = Array.from({ length: 7 }, (_, h) =>
      round1(40 + ((i * 29 + h * 13) % 380))
    );
    plants.push({
      id_ons,
      nome: `Conj. Usina ${estado} ${String(i + 1).padStart(3, '0')}`,
      fonte,
      estado,
      subsistema: reg.subsistema,
      latitude: Number((reg.lat + ((i % 15) - 7) * 0.28).toFixed(3)),
      longitude: Number((reg.lon + (((i * 3) % 15) - 7) * 0.28).toFixed(3)),
      potencia_mw: 80 + ((i * 19) % 320),
      baseRisco,
      baseMwh,
      causesPctByHorizon: Array.from({ length: 7 }, (_, h) => {
        const idx = (i + h) % 3;
        if (idx === 0) return { ENE: 55, CNF: 30, REL: 15 };
        if (idx === 1) return { ENE: 25, CNF: 55, REL: 20 };
        return { ENE: 20, CNF: 25, REL: 55 };
      }),
    });
  }
  return plants;
}

function buildRiskExtremesPlants() {
  const presets = [
    {
      ...BASE_PLANTS[0],
      id_ons: 'CJU_EXT100',
      nome: 'Conj. Extremo 100 Solar',
      baseRisco: [1.0, 0.7, 0.69, 0.4, 0.39, 0.0, 0.85],
      baseMwh: [50000.0, 420.0, 310.0, 220.0, 150.0, 0.0, 410.0],
      causesPctByHorizon: [
        { ENE: 60, CNF: 25, REL: 15 },
        { ENE: 50, CNF: 30, REL: 20 },
        { ENE: 0, CNF: 0, REL: 100 }, // 100% single cause
        { ENE: 40, CNF: 40, REL: 20 },
        { ENE: 35, CNF: 45, REL: 20 },
        { ENE: 0, CNF: 0, REL: 0 }, // 0 MWh & 0 causes edge
        { ENE: 70, CNF: 20, REL: 10 },
      ],
    },
    {
      ...BASE_PLANTS[1],
      id_ons: 'CJU_EXT070',
      nome: 'Conj. Limiar 070 Solar',
      baseRisco: [0.7, 0.72, 0.69, 0.65, 0.55, 0.48, 0.4],
      baseMwh: [320.0, 340.0, 305.0, 280.0, 240.0, 210.0, 180.0],
    },
    {
      ...BASE_PLANTS[2],
      id_ons: 'CJU_EXT069',
      nome: 'Conj. Limiar 069 Eólica',
      baseRisco: [0.69, 0.65, 0.6, 0.55, 0.45, 0.4, 0.39],
      baseMwh: [285.0, 260.0, 235.0, 210.0, 190.0, 170.0, 150.0],
    },
    {
      ...BASE_PLANTS[3],
      id_ons: 'CJU_EXT055A',
      nome: 'Conj. Empate Alfa Eólica',
      baseRisco: [0.55, 0.52, 0.5, 0.48, 0.46, 0.44, 0.42],
      baseMwh: [230.0, 220.0, 210.0, 200.0, 190.0, 180.0, 170.0],
    },
    {
      ...BASE_PLANTS[4],
      id_ons: 'CJU_EXT055B',
      nome: 'Conj. Empate Beta Eólica',
      baseRisco: [0.55, 0.54, 0.51, 0.49, 0.47, 0.45, 0.43],
      baseMwh: [215.0, 205.0, 195.0, 185.0, 175.0, 165.0, 155.0],
    },
    {
      ...BASE_PLANTS[5],
      id_ons: 'CJU_EXT040',
      nome: 'Conj. Limiar 040 Eólica',
      baseRisco: [0.4, 0.42, 0.44, 0.39, 0.35, 0.3, 0.25],
      baseMwh: [160.0, 170.0, 180.0, 150.0, 130.0, 110.0, 90.0],
    },
    {
      ...BASE_PLANTS[6],
      id_ons: 'CJU_EXT039',
      nome: 'Conj. Limiar 039 Solar',
      baseRisco: [0.39, 0.38, 0.36, 0.34, 0.3, 0.26, 0.22],
      baseMwh: [120.0, 115.0, 110.0, 100.0, 90.0, 80.0, 70.0],
    },
    {
      ...BASE_PLANTS[7],
      id_ons: 'CJU_EXT000',
      nome: 'Conj. Zero Corte Eólica',
      baseRisco: [0.0, 0.05, 0.1, 0.08, 0.04, 0.02, 0.0],
      baseMwh: [0.0, 10.0, 15.0, 12.0, 8.0, 5.0, 0.0],
    },
  ];
  return presets;
}

export function getPlantsForProfile(profile) {
  if (profile === 'large-270') return build270Plants();
  if (profile === 'risk-extremes') return buildRiskExtremesPlants();
  return BASE_PLANTS;
}

function dateOffsetForEmission(dataEmissao) {
  if (dataEmissao === '2026-11-18') return -0.06;
  if (dataEmissao === '2026-11-20') return 0.04;
  return 0;
}

function observedCountForDate(profile, dataEmissao) {
  if (profile === 'all-null-observado') return 0;
  if (dataEmissao === '2026-11-18') return 6;
  if (dataEmissao === '2026-11-20') return 5;
  return 3; // 2026-11-23 & others: D+1..D+3 observed, D+4..D+7 null
}

function buildAtivoDto(plant) {
  return {
    id_ons: plant.id_ons,
    nome: plant.nome,
    fonte: plant.fonte,
    estado: plant.estado,
    subsistema: plant.subsistema,
    latitude: plant.latitude,
    longitude: plant.longitude,
    potencia_mw: plant.potencia_mw,
  };
}

function buildPlantDias(plant, profile, dataEmissao, price) {
  const offset = profile === 'risk-extremes' ? 0 : dateOffsetForEmission(dataEmissao);
  const obsCount = observedCountForDate(profile, dataEmissao);

  return Array.from({ length: 7 }, (_, idx) => {
    const horizonte = idx + 1;
    const data_alvo = addDaysUtc(dataEmissao, horizonte);

    let riscoSevero = plant.baseRisco[idx];
    if (profile === 'zero-alerts') {
      riscoSevero = clamp01(Math.min(0.35, riscoSevero * 0.45));
    } else if (offset !== 0) {
      riscoSevero = clamp01(riscoSevero + offset * (idx % 2 === 0 ? 1 : -0.5));
    }

    const probCorte = clamp01(riscoSevero + (riscoSevero > 0 ? 0.14 : 0));
    const alerta = profile === 'zero-alerts' ? false : riscoSevero >= 0.65;

    let mwhPrevisto = plant.baseMwh[idx];
    if (offset !== 0 && mwhPrevisto > 0) {
      mwhPrevisto = round1(Math.max(0, mwhPrevisto * (1 + offset * 1.5)));
    }

    const perda = price !== null ? round2(mwhPrevisto * price) : null;
    const causes = toCausesObject(plant.causesPctByHorizon[idx]);
    const causaProvavel = maxCauseKey(causes);

    let observado = null;
    if (idx < obsCount) {
      // Include explicit mwh: 0 (houve_corte: false) case for CJU_CEQXD D+2 & CJU_SCAGD D+1..D+2 & CJU_EXT000
      const zeroObs =
        plant.id_ons === 'CJU_EXT000' ||
        (plant.id_ons === 'CJU_CEQXD' && idx === 1) ||
        (plant.id_ons === 'CJU_SCAGD' && idx <= 1);
      if (zeroObs) {
        observado = {
          houve_corte: false,
          corte_severo: false,
          mwh: 0,
          causa: null,
        };
      } else {
        const factor = idx === 0 ? 0.94 : idx === 1 ? 1.07 : 0.89;
        observado = {
          houve_corte: true,
          corte_severo: riscoSevero >= 0.65,
          mwh: round1(mwhPrevisto * factor),
          causa: causaProvavel,
        };
      }
    }

    return {
      data_alvo,
      horizonte,
      prob_corte: probCorte,
      prob_corte_severo: riscoSevero,
      alerta,
      mwh_previsto: mwhPrevisto,
      perda_estimada_reais: perda,
      causas: causes,
      causa_provavel: causaProvavel,
      observado,
    };
  });
}

export function buildPrevisaoResponse({
  idOns,
  profile = 'default',
  dataEmissao = null,
  precoMwh = null,
  datasOverride = null,
}) {
  const datesInfo = getDatesForProfile(profile, datasOverride);
  const targetDate = dataEmissao && dataEmissao.trim() !== '' ? dataEmissao.trim() : datesInfo.ultima;
  if (!datesInfo.datas.includes(targetDate)) {
    return { errorStatus: 404, detail: `Data de emissão não encontrada: ${targetDate}` };
  }

  const plants = getPlantsForProfile(profile);
  const plant = plants.find((p) => p.id_ons === idOns);
  if (!plant) {
    return { errorStatus: 404, detail: `Ativo não encontrado: ${idOns}` };
  }

  const price = parsePositivePrice(precoMwh);
  const dias = buildPlantDias(plant, profile, targetDate, price);
  const totalMwh = round1(dias.reduce((acc, d) => acc + d.mwh_previsto, 0));
  const totalPerda =
    price !== null ? round2(dias.reduce((acc, d) => acc + (d.perda_estimada_reais ?? 0), 0)) : null;

  return {
    data: {
      ativo: buildAtivoDto(plant),
      total_mwh_previsto: totalMwh,
      total_perda_estimada_reais: totalPerda,
      dias,
    },
  };
}

export function buildPortfolioResponse({
  profile = 'default',
  dataEmissao = null,
  fonte = null,
  precoMwh = null,
  limite = 500,
  datasOverride = null,
}) {
  const datesInfo = getDatesForProfile(profile, datasOverride);
  const targetDate = dataEmissao && dataEmissao.trim() !== '' ? dataEmissao.trim() : datesInfo.ultima;
  if (!datesInfo.datas.includes(targetDate)) {
    return { errorStatus: 404, detail: `Data de emissão não encontrada: ${targetDate}` };
  }

  const price = parsePositivePrice(precoMwh);
  const parsedLimite = Number.isFinite(Number(limite)) && Number(limite) > 0 ? Math.floor(Number(limite)) : 500;
  const fonteNorm = normalizeText(fonte);

  let plants = getPlantsForProfile(profile);
  if (fonteNorm && fonteNorm !== 'todas') {
    plants = plants.filter((p) => normalizeText(p.fonte) === fonteNorm);
  }
  plants = plants.slice(0, parsedLimite);

  const totalMwhPorHorizonte = [0, 0, 0, 0, 0, 0, 0];
  let totalPerdaSum = 0;

  const ativos = plants.map((plant) => {
    const dias = buildPlantDias(plant, profile, targetDate, price);
    dias.forEach((d, idx) => {
      totalMwhPorHorizonte[idx] += d.mwh_previsto;
      if (d.perda_estimada_reais !== null) {
        totalPerdaSum += d.perda_estimada_reais;
      }
    });

    return {
      ativo: buildAtivoDto(plant),
      risco_severo: dias.map((d) => d.prob_corte_severo),
      mwh_previsto: dias.map((d) => d.mwh_previsto),
      alerta: dias.map((d) => d.alerta),
    };
  });

  return {
    data: {
      horizontes: [1, 2, 3, 4, 5, 6, 7],
      total_mwh_por_horizonte: totalMwhPorHorizonte.map(round1),
      total_perda_estimada_reais: price !== null ? round2(totalPerdaSum) : null,
      ativos,
    },
  };
}
