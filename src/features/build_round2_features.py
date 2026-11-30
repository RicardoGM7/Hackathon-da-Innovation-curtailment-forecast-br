"""
Constrói as features da RODADA 2 (V5 Candidata) em cima das bases da Rodada 1 (V4):
  - Previsões históricas de temperatura a 2m (ECMWF `ecmwf_ifs025`, D+1..D+7 exatos)
    nos 8 maiores centros de carga dos 4 subsistemas do SIN (SE, NE, S, N).
  - Proxy de demanda futura de ar-condicionado (`CDD = max(0, temp_max - 24°C)`) por
    subsistema (próprio, SE/CO, NE) e agregado nacional ponderado pela carga do SIN.
  - Anomalia térmica estritamente causal (temperatura prevista em `D+h` menos a média
    recente dos últimos 14 dias encerrados em `data_ult_ons` — ZERO vazamento).
  - Interação física oferta renovável vs. demanda térmica (muito sol/vento + pouco calor
    = máxima pressão de corte energético ENE).

NÃO sobrescreve `*_horizon_final.parquet` nem `*_horizon_r1.parquet`.
Saídas:
  - data/processed/solar_horizon_r2.parquet
  - data/processed/eolica_horizon_r2.parquet
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
TEMP_PATH = ROOT / "data" / "raw" / "clima_open_meteo" / "temp_capitais_prevista_ecmwf.parquet"

PESO_CARGA_SIN = {"SE": 0.60, "NE": 0.20, "S": 0.14, "N": 0.06}

NUM_R2_TEMP = [
    "sub_temp_max_c",
    "sub_temp_tarde_c",
    "sub_cdd_24",
    "sub_temp_anom_14d",
    "se_temp_max_c",
    "se_cdd_24",
    "se_temp_anom_14d",
    "ne_temp_max_c",
    "ne_cdd_24",
    "sin_cdd_24",
    "pressao_oferta_vs_calor_sin",
    "pressao_sub_vs_calor",
]


def build_temp_tables() -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    t = pd.read_parquet(TEMP_PATH)
    t["data_alvo"] = pd.to_datetime(t["data_alvo"])
    t["horizonte"] = t["horizonte"].astype(np.int8)

    # Agregação ponderada por subsistema (data_alvo, horizonte)
    t["w_tmax"] = t["temp_max_c"] * t["peso_sub"]
    t["w_ttarde"] = t["temp_tarde_c"] * t["peso_sub"]
    t["w_cdd"] = t["cdd_24"] * t["peso_sub"]

    sub = (
        t.groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(
            sub_temp_max_c=("w_tmax", "sum"),
            sub_temp_tarde_c=("w_ttarde", "sum"),
            sub_cdd_24=("w_cdd", "sum"),
        )
    )

    # Referência histórica causal por subsistema (usando D+1 encerrado em data_ult_ons, média 14d)
    ref_d1 = (
        sub[sub["horizonte"] == 1][["id_subsistema", "data_alvo", "sub_temp_max_c"]]
        .sort_values(["id_subsistema", "data_alvo"])
        .copy()
    )
    ref_d1["sub_temp_ref_14d"] = (
        ref_d1.groupby("id_subsistema")["sub_temp_max_c"]
        .transform(lambda s: s.rolling(14, min_periods=1).mean())
    )
    ref_sub = ref_d1[["id_subsistema", "data_alvo", "sub_temp_ref_14d"]].rename(
        columns={"data_alvo": "data_ult_ons"}
    )

    # Pivô nacional (SE, NE, S, N) por (data_alvo, horizonte)
    piv_tmax = sub.pivot(index=["data_alvo", "horizonte"], columns="id_subsistema", values="sub_temp_max_c").reset_index()
    piv_cdd = sub.pivot(index=["data_alvo", "horizonte"], columns="id_subsistema", values="sub_cdd_24").reset_index()

    nat = pd.DataFrame(
        {
            "data_alvo": piv_tmax["data_alvo"],
            "horizonte": piv_tmax["horizonte"].astype(np.int8),
            "se_temp_max_c": piv_tmax["SE"].astype(np.float32),
            "ne_temp_max_c": piv_tmax["NE"].astype(np.float32),
            "se_cdd_24": piv_cdd["SE"].astype(np.float32),
            "ne_cdd_24": piv_cdd["NE"].astype(np.float32),
            "sin_cdd_24": (
                PESO_CARGA_SIN["SE"] * piv_cdd["SE"]
                + PESO_CARGA_SIN["NE"] * piv_cdd["NE"]
                + PESO_CARGA_SIN["S"] * piv_cdd["S"]
                + PESO_CARGA_SIN["N"] * piv_cdd["N"]
            ).astype(np.float32),
        }
    )

    ref_se = (
        ref_sub[ref_sub["id_subsistema"] == "SE"][["data_ult_ons", "sub_temp_ref_14d"]]
        .rename(columns={"sub_temp_ref_14d": "se_temp_ref_14d"})
    )

    for col in ("sub_temp_max_c", "sub_temp_tarde_c", "sub_cdd_24"):
        sub[col] = sub[col].astype(np.float32)

    return sub, nat, ref_sub.merge(ref_se, on="data_ult_ons", how="left")


def enrich_source(fonte: str, sub: pd.DataFrame, nat: pd.DataFrame, ref: pd.DataFrame) -> Path:
    in_path = PROCESSED / f"{fonte.lower()}_horizon_r1.parquet"
    df = pd.read_parquet(in_path)
    for c in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[c] = pd.to_datetime(df[c])
    df["horizonte"] = df["horizonte"].astype(np.int8)

    n0 = len(df)
    df = df.merge(sub, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
    df = df.merge(nat, on=["data_alvo", "horizonte"], how="left")
    df = df.merge(ref, on=["id_subsistema", "data_ult_ons"], how="left")
    assert len(df) == n0, f"Merge alterou linhas: {n0} -> {len(df)}"

    # Anomalias térmicas estritamente causais (D+h previsto - média dos últimos 14d até data_ult_ons)
    df["sub_temp_anom_14d"] = (df["sub_temp_max_c"] - df["sub_temp_ref_14d"]).astype(np.float32)
    df["se_temp_anom_14d"] = (df["se_temp_max_c"] - df["se_temp_ref_14d"]).astype(np.float32)
    df = df.drop(columns=["sub_temp_ref_14d", "se_temp_ref_14d"])

    # Interações oferta renovável vs demanda térmica (ar-condicionado)
    df["pressao_oferta_vs_calor_sin"] = (
        df["sin_renovavel_idx_prev"] / (1.0 + np.clip(df["sin_cdd_24"], 0.0, None))
    ).astype(np.float32)

    oferta_sub = (
        df["sub_sol_mw_rad_prev"].fillna(0.0) / 1000.0
        + df["sub_eol_mw_v3_prev"].fillna(0.0) / 100000.0
    )
    df["pressao_sub_vs_calor"] = (
        oferta_sub / (1.0 + np.clip(df["sub_cdd_24"], 0.0, None))
    ).astype(np.float32)

    nulls = df[NUM_R2_TEMP].isna().mean().max() * 100.0
    out_path = PROCESSED / f"{fonte.lower()}_horizon_r2.parquet"
    df.to_parquet(out_path, index=False)
    print(f"[{fonte}] {out_path.name}: {len(df):,} x {df.shape[1]} | max nulos R2 = {nulls:.2f}%")
    return out_path


def main() -> None:
    if not TEMP_PATH.exists():
        raise FileNotFoundError(f"Arquivo de temperatura não encontrado: {TEMP_PATH}")
    sub, nat, ref = build_temp_tables()
    enrich_source("SOLAR", sub, nat, ref)
    enrich_source("EOLICA", sub, nat, ref)


if __name__ == "__main__":
    main()
