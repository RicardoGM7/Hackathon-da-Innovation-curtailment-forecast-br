"""
Agrega os arquivos semi-horários de Constrained-off Solar (ONS) para o nível
usina-dia (id_ons x data) e salva em data/interim/solar_daily.parquet.

Decisões documentadas:
- Cada linha original representa um patamar de 30 minutos (0,5 hora).
- val_geracaonaorealizadaapurada (GNRa) vem em MWmed e coincide exatamente com
  max(0, val_geracaoreferencia - val_geracao) nos patamares com limitação.
- Portanto, corte_mwh no patamar = GNRa * 0.5, e o volume diário é a soma dos
  48 patamares do dia.
- Recuperação de causa (auditoria): em raros patamares (3 usina-dias em 66.507),
  cod_razaorestricao vem nulo apesar de GNRa > 0, mas num_minutos_ene/rel/cnf
  está preenchido. Nesses casos, recuperamos a causa a partir da coluna de
  minutos predominante no patamar.
- Causa predominante no dia: causa (ENE, REL, CNF) com maior volume de MWh
  cortado no dia (quando corte_mwh > 0).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RAW_SOLAR_DIR = ROOT / "data" / "raw" / "ons_constrained_off_solar"
OUT_PATH = ROOT / "data" / "interim" / "solar_daily.parquet"


def build_daily_solar() -> pd.DataFrame:
    files = sorted(RAW_SOLAR_DIR.glob("*.parquet"))
    if not files:
        raise FileNotFoundError(f"Nenhum .parquet encontrado em {RAW_SOLAR_DIR}")

    print(f"Lendo {len(files)} arquivos .parquet de {RAW_SOLAR_DIR}...")
    cols_needed = [
        "id_subsistema",
        "id_estado",
        "nom_usina",
        "id_ons",
        "ceg",
        "din_instante",
        "val_geracao",
        "val_geracaolimitada",
        "val_disponibilidade",
        "val_geracaoreferencia",
        "cod_razaorestricao",
        "cod_origemrestricao",
        "id_pontoconexao",
        "nom_pontoconexao",
        "val_geracaonaorealizadaapurada",
        "num_minutos_rel",
        "num_minutos_cnf",
        "num_minutos_ene",
        "num_minutos_restricao",
    ]
    dfs = [pd.read_parquet(f, columns=cols_needed) for f in files]
    df = pd.concat(dfs, ignore_index=True)

    df["din_instante"] = pd.to_datetime(df["din_instante"])
    df["data"] = df["din_instante"].dt.normalize()

    # Energia por patamar semi-horário (MWmed * 0.5 h = MWh)
    df["tem_limite"] = df["val_geracaolimitada"].notna().astype(np.int8)
    df["corte_mwh"] = df["val_geracaonaorealizadaapurada"].fillna(0.0).astype(float) * 0.5
    df["ref_mwh"] = df["val_geracaoreferencia"].fillna(0.0).astype(float) * 0.5
    df["ger_mwh"] = df["val_geracao"].fillna(0.0).astype(float) * 0.5

    df["num_minutos_rel"] = df["num_minutos_rel"].fillna(0.0).astype(float)
    df["num_minutos_cnf"] = df["num_minutos_cnf"].fillna(0.0).astype(float)
    df["num_minutos_ene"] = df["num_minutos_ene"].fillna(0.0).astype(float)
    df["num_minutos_restricao"] = df["num_minutos_restricao"].fillna(0.0).astype(float)

    # Recupera cod_razaorestricao quando ausente usando num_minutos_{ene,rel,cnf}
    razao_str = df["cod_razaorestricao"].fillna("").astype(str).str.strip().to_numpy()
    missing_cause = (df["corte_mwh"].to_numpy() > 0.0) & (~np.isin(razao_str, ["ENE", "REL", "CNF", "PAR"]))
    n_recovered = 0
    if missing_cause.any():
        min_mat = df.loc[missing_cause, ["num_minutos_ene", "num_minutos_rel", "num_minutos_cnf"]].to_numpy()
        has_min = min_mat.max(axis=1) > 0
        cause_map = np.array(["ENE", "REL", "CNF"])
        recovered = np.where(has_min, cause_map[min_mat.argmax(axis=1)], "")
        razao_str = razao_str.copy()
        razao_str[missing_cause] = recovered
        n_recovered = int(has_min.sum())

    for cause in ("ENE", "REL", "CNF", "PAR"):
        mask = razao_str == cause
        df[f"corte_mwh_{cause.lower()}"] = np.where(mask, df["corte_mwh"], 0.0)

    origem_str = df["cod_origemrestricao"].fillna("").astype(str).str.strip()
    df["corte_mwh_sis"] = np.where((origem_str == "SIS").to_numpy(), df["corte_mwh"], 0.0)
    df["corte_mwh_loc"] = np.where((origem_str == "LOC").to_numpy(), df["corte_mwh"], 0.0)

    # Agregação diária por entidade (id_ons) e data
    daily = (
        df.groupby(["id_ons", "data"], as_index=False)
        .agg(
            nom_usina=("nom_usina", "last"),
            id_subsistema=("id_subsistema", "last"),
            id_estado=("id_estado", "last"),
            ceg=("ceg", "last"),
            id_pontoconexao=("id_pontoconexao", "last"),
            nom_pontoconexao=("nom_pontoconexao", "last"),
            patamares=("din_instante", "count"),
            patamares_com_limite=("tem_limite", "sum"),
            disp_max_mw=("val_disponibilidade", "max"),
            disp_media_mw=("val_disponibilidade", "mean"),
            ger_mwh=("ger_mwh", "sum"),
            ref_mwh=("ref_mwh", "sum"),
            corte_mwh=("corte_mwh", "sum"),
            corte_mwh_ene=("corte_mwh_ene", "sum"),
            corte_mwh_rel=("corte_mwh_rel", "sum"),
            corte_mwh_cnf=("corte_mwh_cnf", "sum"),
            corte_mwh_par=("corte_mwh_par", "sum"),
            corte_mwh_sis=("corte_mwh_sis", "sum"),
            corte_mwh_loc=("corte_mwh_loc", "sum"),
            min_rel=("num_minutos_rel", "sum"),
            min_cnf=("num_minutos_cnf", "sum"),
            min_ene=("num_minutos_ene", "sum"),
            min_restricao=("num_minutos_restricao", "sum"),
        )
        .sort_values(["id_ons", "data"])
        .reset_index(drop=True)
    )

    # Alvos derivados
    daily["frac_corte"] = np.where(
        daily["ref_mwh"] > 0.0,
        np.clip(daily["corte_mwh"] / daily["ref_mwh"], 0.0, 1.0),
        0.0,
    )
    daily["houve_corte"] = (daily["corte_mwh"] > 0.0).astype(np.int8)
    daily["corte_severo_20"] = (daily["frac_corte"] >= 0.20).astype(np.int8)
    daily["eh_conjunto"] = ((daily["ceg"].isna()) | (daily["ceg"] == "-")).astype(np.int8)

    # Causa predominante por MWh cortado no dia
    cause_cols = ["corte_mwh_ene", "corte_mwh_rel", "corte_mwh_cnf"]
    cause_names = np.array(["ENE", "REL", "CNF"])
    cause_matrix = daily[cause_cols].to_numpy()
    max_val = cause_matrix.max(axis=1)
    max_idx = cause_matrix.argmax(axis=1)
    daily["causa_dia"] = np.where(max_val > 0.0, cause_names[max_idx], "SEM_CORTE")

    inconsistent = int(((daily["corte_mwh"] > 0.0) & (daily["causa_dia"] == "SEM_CORTE")).sum())
    assert inconsistent == 0, f"Ainda existem {inconsistent} usina-dias com corte > 0 sem causa!"

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    daily.to_parquet(OUT_PATH, index=False)

    print(f"Salvo em: {OUT_PATH}")
    print(f"Patamares com causa recuperada via num_minutos_*: {n_recovered}")
    print(f"Inconsistências (corte > 0 sem causa): {inconsistent}")
    print(f"Dimensões: {daily.shape[0]:,} usina-dias x {daily.shape[1]} colunas")
    print(f"Causas predominantes: {daily['causa_dia'].value_counts().to_dict()}")
    return daily


if __name__ == "__main__":
    build_daily_solar()
