export interface HealthResponse {
  fonte_dados: 'real' | 'demo';
  n_ativos: number;
  aviso: string;
}

export interface DatasResponse {
  datas: string[];
  primeira: string;
  ultima: string;
}

export interface AtivoInfo {
  id_ons: string;
  nome: string;
  fonte: string;
  estado: string;
  subsistema: string;
  latitude: number;
  longitude: number;
  potencia_mw: number;
}

export interface PortfolioAtivoItem {
  ativo: AtivoInfo;
  risco_severo: number[];
  mwh_previsto: number[];
  alerta: boolean[];
}

export interface PortfolioResponse {
  horizontes: number[];
  total_mwh_por_horizonte: number[];
  total_perda_estimada_reais: number | null;
  ativos: PortfolioAtivoItem[];
}

export interface CausasDistribuicao {
  ENE: number;
  CNF: number;
  REL: number;
}

export interface ObservadoInfo {
  houve_corte: boolean;
  corte_severo: boolean;
  mwh: number;
  causa: string | null;
}

export interface ShapDriver {
  rotulo: string;
  impacto: number;
}

export interface PrevisaoDia {
  data_alvo: string;
  horizonte: number;
  prob_corte: number;
  prob_corte_severo: number;
  alerta: boolean;
  mwh_previsto: number;
  perda_estimada_reais: number | null;
  causas: CausasDistribuicao;
  causa_provavel: string;
  observado: ObservadoInfo | null;
  drivers?: ShapDriver[] | null;
}

export interface PrevisaoResponse {
  ativo: AtivoInfo;
  total_mwh_previsto: number;
  total_perda_estimada_reais: number | null;
  dias: PrevisaoDia[];
}

export interface PortfolioParams {
  data_emissao?: string;
  fonte?: string;
  preco_mwh?: number | null;
  limite?: number;
}

export interface PrevisaoParams {
  data_emissao?: string;
  preco_mwh?: number | null;
}

export interface ChatContextPayload {
  data_emissao?: string | null;
  horizonte_index: number;
  fonte_filter?: string | null;
  regiao_filter?: string | null;
  preco_mwh?: number | null;
  focused_plant_id?: string | null;
}

export interface ChatRequestPayload {
  message: string;
  interaction_id?: string | null;
  context?: ChatContextPayload;
}
