"""Armazenamento em memória de alta velocidade para as previsões reais V4."""

from __future__ import annotations

import gc
import json
import math
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from api.schemas import (
    AtivoInfo,
    CausasDistribuicao,
    DatasResponse,
    HealthResponse,
    ObservadoInfo,
    PortfolioAtivoItem,
    PortfolioResponse,
    PrevisaoDia,
    PrevisaoResponse,
    ShapDriver,
)

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SERVING_DIR = ROOT / "data" / "serving"


def normalize_text(value: str | None) -> str:
    if value is None:
        return ""
    decomposed = unicodedata.normalize("NFD", str(value))
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return stripped.strip().lower()


def parse_positive_price(raw_price: str | float | int | None) -> float | None:
    if raw_price is None:
        return None
    if isinstance(raw_price, str):
        trimmed = raw_price.strip()
        if not trimmed:
            return None
        try:
            val = float(trimmed)
        except ValueError:
            return None
    else:
        try:
            val = float(raw_price)
        except (TypeError, ValueError):
            return None
    if not math.isfinite(val) or val <= 0.0:
        return None
    return val


def parse_limit(raw_limit: str | int | None, default: int = 500) -> int:
    if raw_limit is None:
        return default
    try:
        val = int(float(str(raw_limit).strip()))
    except (TypeError, ValueError):
        return default
    if val <= 0:
        return default
    return min(val, 5000)


def _normalize_causes(p_ene: float, p_cnf: float, p_rel: float) -> tuple[CausasDistribuicao, str]:
    raw = [
        max(0.0, float(p_ene) if math.isfinite(p_ene) else 0.0),
        max(0.0, float(p_cnf) if math.isfinite(p_cnf) else 0.0),
        max(0.0, float(p_rel) if math.isfinite(p_rel) else 0.0),
    ]
    total = sum(raw)
    if total <= 0.0:
        dist = CausasDistribuicao(ENE=0.34, CNF=0.33, REL=0.33)
        return dist, "ENE"

    norm = [v / total for v in raw]
    # Arredondamento em centésimos preservando soma exata = 1.00 (largest remainder)
    scaled = [v * 100.0 for v in norm]
    floored = [math.floor(x) for x in scaled]
    rem = 100 - sum(floored)
    order = sorted(range(3), key=lambda idx: (scaled[idx] - floored[idx]), reverse=True)
    for idx in order[:rem]:
        floored[idx] += 1

    ene = round(floored[0] / 100.0, 2)
    cnf = round(floored[1] / 100.0, 2)
    rel = round(floored[2] / 100.0, 2)

    keys = ("ENE", "CNF", "REL")
    best_idx = max(range(3), key=lambda idx: (floored[idx], norm[idx]))
    return CausasDistribuicao(ENE=ene, CNF=cnf, REL=rel), keys[best_idx]


def _parse_drivers(raw_json: Any) -> list[ShapDriver] | None:
    if raw_json is None or (isinstance(raw_json, float) and math.isnan(raw_json)):
        return None
    if isinstance(raw_json, str):
        text = raw_json.strip()
        if not text:
            return None
        try:
            items = json.loads(text)
        except json.JSONDecodeError:
            return None
    elif isinstance(raw_json, list):
        items = raw_json
    else:
        return None

    if not isinstance(items, list) or not items:
        return None

    drivers: list[ShapDriver] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        rotulo = str(item.get("rotulo", "")).strip()
        try:
            impacto = float(item.get("impacto", 0.0))
        except (TypeError, ValueError):
            continue
        if rotulo and math.isfinite(impacto):
            drivers.append(ShapDriver(rotulo=rotulo, impacto=round(impacto, 2)))
    return drivers or None


@dataclass(frozen=True)
class _PortfolioEntry:
    ativo: AtivoInfo
    fonte_norm: str
    risco_severo: tuple[float, ...]
    mwh_previsto: tuple[float, ...]
    alerta: tuple[bool, ...]
    row_start: int
    row_len: int


class ForecastStore:
    """Índice em memória vetorizado com carregamento sub-segundo a partir de `data/serving/`."""

    def __init__(self, serving_dir: Path | str = DEFAULT_SERVING_DIR) -> None:
        self.serving_dir = Path(serving_dir)
        self.ativos_by_id: dict[str, AtivoInfo] = {}
        self.dates: list[str] = []
        self.date_set: set[str] = set()
        self.by_date: dict[str, list[_PortfolioEntry]] = {}
        self.horizontes_by_date: dict[str, list[int]] = {}
        self.row_index: dict[tuple[str, str], tuple[int, int]] = {}
        self._cols: dict[str, np.ndarray] = {}
        self._shap_col: pa.Array | pa.ChunkedArray | None = None
        self._data_alvo_col: pa.Array | pa.ChunkedArray | None = None
        self._causa_col: pa.Array | pa.ChunkedArray | None = None
        self._has_drivers: bool = False
        self._has_obs_flag: bool = False
        self.aviso: str = (
            "Os valores monetários em R$ são estimativas calculadas com base no preço adotado pelo usuário."
        )
        self._load()

    def _load(self) -> None:
        ativos_path = self.serving_dir / "ativos.parquet"
        preds_path = self.serving_dir / "previsoes_v4.parquet"
        if not ativos_path.exists() or not preds_path.exists():
            raise FileNotFoundError(
                f"Base de serving não encontrada em {self.serving_dir}. "
                "Execute antes: python -m src.models.export_serving_dataset"
            )

        ativos_table = pq.read_table(ativos_path)
        for row in ativos_table.to_pylist():
            ativo = AtivoInfo(
                id_ons=sys.intern(str(row["id_ons"])),
                nome=str(row["nome"]),
                fonte=sys.intern(str(row["fonte"])),
                estado=sys.intern(str(row["estado"])),
                subsistema=sys.intern(str(row["subsistema"])),
                latitude=round(float(row["latitude"]), 6),
                longitude=round(float(row["longitude"]), 6),
                potencia_mw=round(float(row["potencia_mw"]), 2),
            )
            self.ativos_by_id[ativo.id_ons] = ativo
        del ativos_table

        schema_names = set(pq.read_schema(preds_path).names)
        self._has_drivers = "shap_drivers_json" in schema_names
        self._has_obs_flag = "has_observado" in schema_names

        read_cols = [
            "id_ons",
            "data_emissao",
            "data_alvo",
            "horizonte",
            "prob_houve_corte",
            "prob_corte_severo_20",
            "alerta_operacional",
            "mwh_previsto",
            "prob_causa_ENE",
            "prob_causa_CNF",
            "prob_causa_REL",
            "y_houve_corte",
            "y_corte_severo_20",
            "y_corte_mwh",
            "y_causa_dia",
        ]
        if self._has_drivers:
            read_cols.append("shap_drivers_json")
        if self._has_obs_flag:
            read_cols.append("has_observado")

        preds_table = pq.read_table(preds_path, columns=read_cols)
        # Garante ordenação por (data_emissao, id_ons, horizonte) em C++ (sem cópia pandas)
        preds_table = preds_table.sort_by(
            [
                ("data_emissao", "ascending"),
                ("id_ons", "ascending"),
                ("horizonte", "ascending"),
            ]
        )

        # Arrays numéricos compactos (float32 / int8) — economia de ~65% de RAM
        float_cols = (
            "prob_houve_corte",
            "prob_corte_severo_20",
            "mwh_previsto",
            "prob_causa_ENE",
            "prob_causa_CNF",
            "prob_causa_REL",
            "y_corte_mwh",
        )
        int_cols = (
            "horizonte",
            "alerta_operacional",
            "y_houve_corte",
            "y_corte_severo_20",
        )
        self._cols = {}
        for c in float_cols:
            self._cols[c] = np.nan_to_num(
                preds_table[c].to_numpy(zero_copy_only=False).astype(np.float32, copy=False),
                nan=0.0,
            )
        for c in int_cols:
            self._cols[c] = np.nan_to_num(
                preds_table[c].to_numpy(zero_copy_only=False), nan=0
            ).astype(np.int8, copy=False)
        if self._has_obs_flag:
            self._cols["has_observado"] = preds_table["has_observado"].to_numpy(
                zero_copy_only=False
            ).astype(np.bool_, copy=False)

        # Mantém colunas de texto grandes diretamente em buffers Arrow compactos (sem criar ~1M de str Python)
        self._data_alvo_col = preds_table["data_alvo"].combine_chunks()
        self._causa_col = preds_table["y_causa_dia"].combine_chunks()
        if self._has_drivers:
            self._shap_col = preds_table["shap_drivers_json"].combine_chunks()
        else:
            self._shap_col = None

        # Para construir o índice de blocos por (data_emissao, id_ons), usa listas efêmeras e descarta ao final
        data_list = preds_table["data_emissao"].to_pylist()
        id_list = preds_table["id_ons"].to_pylist()
        hor_arr = self._cols["horizonte"]
        risco_arr = np.round(
            np.clip(self._cols["prob_corte_severo_20"].astype(np.float64), 0.0, 1.0), 4
        )
        mwh_arr = np.round(
            np.clip(self._cols["mwh_previsto"].astype(np.float64), 0.0, None), 1
        )
        alerta_arr = self._cols["alerta_operacional"] == 1
        n_rows = preds_table.num_rows
        del preds_table

        fonte_norm_cache = {k: normalize_text(v.fonte) for k, v in self.ativos_by_id.items()}
        by_date_temp: dict[str, list[_PortfolioEntry]] = {}

        # Varre blocos contíguos de 7 dias (D+1..D+7) ou 8 dias (Hoje D+0 + D+1..D+7)
        i = 0
        while i < n_rows:
            d_str = sys.intern(str(data_list[i]))
            id_str = sys.intern(str(id_list[i]))
            j = i + 1
            while j < n_rows and data_list[j] == d_str and id_list[j] == id_str:
                j += 1
            block_len = j - i
            is_valid_8 = block_len == 8 and int(hor_arr[i]) == 0 and int(hor_arr[j - 1]) == 7
            is_valid_7 = block_len == 7 and int(hor_arr[i]) == 1 and int(hor_arr[j - 1]) == 7
            if is_valid_8 or is_valid_7:
                ativo = self.ativos_by_id.get(id_str)
                if ativo is not None:
                    entry = _PortfolioEntry(
                        ativo=ativo,
                        fonte_norm=fonte_norm_cache[id_str],
                        risco_severo=tuple(risco_arr[i:j].tolist()),
                        mwh_previsto=tuple(mwh_arr[i:j].tolist()),
                        alerta=tuple(bool(x) for x in alerta_arr[i:j]),
                        row_start=i,
                        row_len=block_len,
                    )
                    by_date_temp.setdefault(d_str, []).append(entry)
                    self.row_index[(d_str, id_str)] = (i, block_len)
            i = j

        del data_list, id_list, risco_arr, mwh_arr, alerta_arr

        self.dates = sorted(by_date_temp.keys())
        self.date_set = set(self.dates)
        for date_str in self.dates:
            entries = by_date_temp[date_str]
            entries.sort(
                key=lambda r: (-r.risco_severo[0], -r.mwh_previsto[0], r.ativo.id_ons)
            )
            self.by_date[date_str] = entries
            first_len = entries[0].row_len if entries else 7
            self.horizontes_by_date[date_str] = (
                [0, 1, 2, 3, 4, 5, 6, 7] if first_len == 8 else [1, 2, 3, 4, 5, 6, 7]
            )

        gc.collect()
        pa.default_memory_pool().release_unused()

    @property
    def primeira_data(self) -> str:
        return self.dates[0] if self.dates else ""

    @property
    def ultima_data(self) -> str:
        return self.dates[-1] if self.dates else ""

    def get_health(self) -> HealthResponse:
        return HealthResponse(
            fonte_dados="real",
            n_ativos=len(self.ativos_by_id),
            aviso=self.aviso,
        )

    def get_datas(self) -> DatasResponse:
        return DatasResponse(
            datas=list(self.dates),
            primeira=self.primeira_data,
            ultima=self.ultima_data,
        )

    def resolve_date(self, data_emissao: str | None) -> str:
        if data_emissao is None or not data_emissao.strip():
            if not self.dates:
                raise KeyError("Nenhuma data de emissão disponível na base.")
            return self.ultima_data
        target = data_emissao.strip()
        if target not in self.date_set:
            raise KeyError(f"Data de emissão não encontrada: {target}")
        return target

    def get_portfolio(
        self,
        data_emissao: str | None = None,
        fonte: str | None = None,
        preco_mwh: str | float | int | None = None,
        limite: str | int | None = 500,
    ) -> PortfolioResponse:
        target_date = self.resolve_date(data_emissao)
        price = parse_positive_price(preco_mwh)
        lim = parse_limit(limite, default=500)
        fonte_norm = normalize_text(fonte)

        records = self.by_date.get(target_date, [])
        if fonte_norm and fonte_norm != "todas":
            records = [r for r in records if r.fonte_norm == fonte_norm]
        records = records[:lim]

        horizontes = self.horizontes_by_date.get(target_date, [1, 2, 3, 4, 5, 6, 7])
        n_h = len(horizontes)
        total_mwh = [0.0] * n_h
        ativos_items: list[PortfolioAtivoItem] = []

        for rec in records:
            for idx in range(min(n_h, len(rec.mwh_previsto))):
                total_mwh[idx] += rec.mwh_previsto[idx]
            ativos_items.append(
                PortfolioAtivoItem(
                    ativo=rec.ativo,
                    risco_severo=list(rec.risco_severo),
                    mwh_previsto=list(rec.mwh_previsto),
                    alerta=list(rec.alerta),
                )
            )

        total_mwh_rounded = [round(v, 1) for v in total_mwh]
        total_perda = (
            round(sum(v * price for v in total_mwh), 2) if price is not None else None
        )

        return PortfolioResponse(
            horizontes=list(horizontes),
            total_mwh_por_horizonte=total_mwh_rounded,
            total_perda_estimada_reais=total_perda,
            ativos=ativos_items,
        )

    def get_previsao(
        self,
        id_ons: str,
        data_emissao: str | None = None,
        preco_mwh: str | float | int | None = None,
    ) -> PrevisaoResponse:
        target_date = self.resolve_date(data_emissao)
        clean_id = id_ons.strip()
        span = self.row_index.get((target_date, clean_id))
        if span is None:
            if clean_id not in self.ativos_by_id:
                raise LookupError(f"Ativo não encontrado: {clean_id}")
            raise LookupError(
                f"Sem previsão disponível para o ativo {clean_id} em {target_date}"
            )

        start, block_len = span
        ativo = self.ativos_by_id[clean_id]
        price = parse_positive_price(preco_mwh)
        cols = self._cols

        dias: list[PrevisaoDia] = []
        total_mwh = 0.0
        total_perda = 0.0

        for idx in range(start, start + block_len):
            prob_corte = round(min(1.0, max(0.0, float(cols["prob_houve_corte"][idx]))), 4)
            prob_sev = round(min(1.0, max(0.0, float(cols["prob_corte_severo_20"][idx]))), 4)
            alerta = bool(int(cols["alerta_operacional"][idx]) == 1)
            mwh = round(max(0.0, float(cols["mwh_previsto"][idx])), 1)
            perda = round(mwh * price, 2) if price is not None else None

            total_mwh += mwh
            if perda is not None:
                total_perda += perda

            causas, causa_provavel = _normalize_causes(
                float(cols["prob_causa_ENE"][idx]),
                float(cols["prob_causa_CNF"][idx]),
                float(cols["prob_causa_REL"][idx]),
            )

            has_obs = bool(cols["has_observado"][idx]) if self._has_obs_flag else True
            if has_obs:
                houve_corte = bool(int(cols["y_houve_corte"][idx]) == 1)
                corte_severo = bool(int(cols["y_corte_severo_20"][idx]) == 1)
                obs_mwh = round(max(0.0, float(cols["y_corte_mwh"][idx])), 1)
                raw_causa = (
                    self._causa_col[idx].as_py() if self._causa_col is not None else None
                )
                obs_causa = (
                    str(raw_causa).strip()
                    if houve_corte
                    and raw_causa is not None
                    and not (isinstance(raw_causa, float) and math.isnan(raw_causa))
                    and str(raw_causa).strip()
                    else None
                )
                observado: ObservadoInfo | None = ObservadoInfo(
                    houve_corte=houve_corte,
                    corte_severo=corte_severo,
                    mwh=obs_mwh,
                    causa=obs_causa,
                )
            else:
                observado = None

            drivers = (
                _parse_drivers(self._shap_col[idx].as_py())
                if self._has_drivers and self._shap_col is not None
                else None
            )

            data_alvo_val = (
                self._data_alvo_col[idx].as_py() if self._data_alvo_col is not None else ""
            )
            dias.append(
                PrevisaoDia(
                    data_alvo=str(data_alvo_val),
                    horizonte=int(cols["horizonte"][idx]),
                    prob_corte=prob_corte,
                    prob_corte_severo=prob_sev,
                    alerta=alerta,
                    mwh_previsto=mwh,
                    perda_estimada_reais=perda,
                    causas=causas,
                    causa_provavel=causa_provavel,
                    observado=observado,
                    drivers=drivers,
                )
            )

        return PrevisaoResponse(
            ativo=ativo,
            total_mwh_previsto=round(total_mwh, 1),
            total_perda_estimada_reais=round(total_perda, 2) if price is not None else None,
            dias=dias,
        )
