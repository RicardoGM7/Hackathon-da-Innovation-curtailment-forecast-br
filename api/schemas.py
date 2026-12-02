"""Modelos Pydantic compatíveis com o contrato R1 do front-end (`web/src/api/types.ts`)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    fonte_dados: Literal["real", "demo"]
    n_ativos: int
    aviso: str


class DatasResponse(BaseModel):
    datas: list[str]
    primeira: str
    ultima: str


class AtivoInfo(BaseModel):
    id_ons: str
    nome: str
    fonte: str
    estado: str
    subsistema: str
    latitude: float
    longitude: float
    potencia_mw: float


class PortfolioAtivoItem(BaseModel):
    ativo: AtivoInfo
    risco_severo: list[float]
    mwh_previsto: list[float]
    alerta: list[bool]


class PortfolioResponse(BaseModel):
    horizontes: list[int]
    total_mwh_por_horizonte: list[float]
    total_perda_estimada_reais: float | None
    ativos: list[PortfolioAtivoItem]


class CausasDistribuicao(BaseModel):
    ENE: float
    CNF: float
    REL: float


class ObservadoInfo(BaseModel):
    houve_corte: bool
    corte_severo: bool
    mwh: float
    causa: str | None


class ShapDriver(BaseModel):
    rotulo: str
    impacto: float


class PrevisaoDia(BaseModel):
    data_alvo: str
    horizonte: int = Field(ge=0, le=7)
    prob_corte: float = Field(ge=0.0, le=1.0)
    prob_corte_severo: float = Field(ge=0.0, le=1.0)
    alerta: bool
    mwh_previsto: float = Field(ge=0.0)
    perda_estimada_reais: float | None
    causas: CausasDistribuicao
    causa_provavel: str
    observado: ObservadoInfo | None
    drivers: list[ShapDriver] | None = None


class PrevisaoResponse(BaseModel):
    ativo: AtivoInfo
    total_mwh_previsto: float
    total_perda_estimada_reais: float | None
    dias: list[PrevisaoDia]


class ChatContext(BaseModel):
    data_emissao: str | None = None
    horizonte_index: int = Field(default=0, ge=0, le=7)
    fonte_filter: str | None = None
    regiao_filter: str | None = None
    preco_mwh: float | None = None
    focused_plant_id: str | None = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    interaction_id: str | None = None
    context: ChatContext | None = None
