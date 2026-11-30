"""
Constrói o dataset de previsão multi-horizonte (D+1 a D+7) sem vazamento de dados
a partir de data/interim/solar_daily.parquet.

Arquitetura preparada para dados externos (Carga e Clima):
- Separa explicitamente três datas em cada linha:
    * `data_emissao`: dia D em que a previsão é emitida (onde o clima previsto
      do Open-Meteo entra no futuro).
    * `data_ult_ons`: `data_emissao - lag_pub`, último dia fechado do ONS
      disponível no momento da emissão:
        - `lag_pub = 0`: cenário Operadora/Geradora (SCADA em tempo real)
        - `lag_pub = 2`: cenário Comercializadora/Investidor (portal aberto ONS)
    * `data_alvo`: `data_emissao + horizonte` (com horizonte em 1..7).
- TODAS as features de histórico, vizinhança no ponto de conexão e contexto
  regional usam EXCLUSIVAMENTE observações com data <= `data_ult_ons`.
- As únicas variáveis referentes a `data_alvo` são atributos de calendário
  conhecidos antecipadamente e o próprio horizonte.

Uso:
    python src/features/build_features_solar.py --lag-pub 0
    python src/features/build_features_solar.py --lag-pub 2
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
IN_PATH = ROOT / "data" / "interim" / "solar_daily.parquet"
PROCESSED_DIR = ROOT / "data" / "processed"

FERIADOS_BR = pd.to_datetime(
    [
        # 2024
        "2024-01-01", "2024-02-12", "2024-02-13", "2024-03-29", "2024-04-21",
        "2024-05-01", "2024-05-30", "2024-09-07", "2024-10-12", "2024-11-02",
        "2024-11-15", "2024-11-20", "2024-12-25",
        # 2025
        "2025-01-01", "2025-03-03", "2025-03-04", "2025-04-18", "2025-04-21",
        "2025-05-01", "2025-06-19", "2025-09-07", "2025-10-12", "2025-11-02",
        "2025-11-15", "2025-11-20", "2025-12-25",
        # 2026
        "2026-01-01", "2026-02-16", "2026-02-17", "2026-04-03", "2026-04-21",
        "2026-05-01", "2026-06-04", "2026-09-07", "2026-10-12", "2026-11-02",
        "2026-11-15", "2026-11-20", "2026-12-25",
    ]
)


def compute_consecutive_streak(series: pd.Series) -> pd.Series:
    """Conta dias consecutivos com valor == 1 terminando em cada dia."""
    arr = series.to_numpy(dtype=np.int8)
    out = np.zeros(len(arr), dtype=np.int16)
    streak = 0
    for i, v in enumerate(arr):
        streak = streak + 1 if v == 1 else 0
        out[i] = streak
    return pd.Series(out, index=series.index)


def compute_days_since_last(series: pd.Series) -> pd.Series:
    """Dias desde o último evento == 1 (0 se ocorreu hoje; 999 se ainda não ocorreu)."""
    arr = series.to_numpy(dtype=np.int8)
    out = np.full(len(arr), 999, dtype=np.int16)
    days = -1
    for i, v in enumerate(arr):
        if v == 1:
            days = 0
        elif days >= 0:
            days += 1
        out[i] = days if days >= 0 else 999
    return pd.Series(out, index=series.index)


def build_ons_snapshots(daily: pd.DataFrame) -> pd.DataFrame:
    """Calcula todas as features disponíveis no fechamento de cada `data_ult_ons`."""
    df = daily.sort_values(["id_ons", "data"]).reset_index(drop=True).copy()

    df["is_ene"] = (df["causa_dia"] == "ENE").astype(np.int8)
    df["is_cnf"] = (df["causa_dia"] == "CNF").astype(np.int8)
    df["is_rel"] = (df["causa_dia"] == "REL").astype(np.int8)
    df["dow_ons"] = df["data"].dt.day_of_week
    df["eh_fds_ons"] = (df["dow_ons"] >= 5).astype(np.int8)

    # 1) Vizinhança no mesmo ponto de conexão (excluindo a própria usina!)
    pc_day = (
        df.groupby(["id_pontoconexao", "data"], as_index=False)
        .agg(
            pc_n=("id_ons", "count"),
            pc_sum_frac=("frac_corte", "sum"),
            pc_sum_houve=("houve_corte", "sum"),
            pc_sum_severo=("corte_severo_20", "sum"),
            pc_sum_ene=("is_ene", "sum"),
            pc_sum_cnf=("is_cnf", "sum"),
            pc_sum_rel=("is_rel", "sum"),
        )
    )
    df = df.merge(pc_day, on=["id_pontoconexao", "data"], how="left")

    df["viz_n_outras"] = (df["pc_n"] - 1).astype(np.int16)
    has_nb = df["viz_n_outras"] > 0
    denom = np.maximum(df["viz_n_outras"], 1)
    df["viz_ult_frac_corte"] = np.where(has_nb, (df["pc_sum_frac"] - df["frac_corte"]) / denom, np.nan)
    df["viz_ult_taxa_corte"] = np.where(has_nb, (df["pc_sum_houve"] - df["houve_corte"]) / denom, np.nan)
    df["viz_ult_taxa_severo"] = np.where(has_nb, (df["pc_sum_severo"] - df["corte_severo_20"]) / denom, np.nan)
    df["viz_ult_ene"] = np.where(has_nb, (df["pc_sum_ene"] - df["is_ene"]) / denom, np.nan)
    df["viz_ult_cnf"] = np.where(has_nb, (df["pc_sum_cnf"] - df["is_cnf"]) / denom, np.nan)
    df["viz_ult_rel"] = np.where(has_nb, (df["pc_sum_rel"] - df["is_rel"]) / denom, np.nan)

    # 2) Contexto diário do subsistema e estado (estritamente <= data_ult_ons)
    sub_day = (
        df.groupby(["id_subsistema", "data"], as_index=False)
        .agg(
            sub_ult_frac_corte=("frac_corte", "mean"),
            sub_ult_taxa_corte=("houve_corte", "mean"),
            sub_ult_taxa_severo=("corte_severo_20", "mean"),
            sub_ult_ene=("is_ene", "mean"),
            sub_ult_cnf=("is_cnf", "mean"),
            sub_ult_rel=("is_rel", "mean"),
        )
        .sort_values(["id_subsistema", "data"])
    )
    for col in ("sub_ult_frac_corte", "sub_ult_taxa_corte", "sub_ult_taxa_severo"):
        base = col.replace("sub_ult_", "")
        sub_day[f"sub_{base}_med_7d"] = sub_day.groupby("id_subsistema")[col].transform(
            lambda s: s.rolling(7, min_periods=1).mean()
        )
        sub_day[f"sub_{base}_med_14d"] = sub_day.groupby("id_subsistema")[col].transform(
            lambda s: s.rolling(14, min_periods=1).mean()
        )
    for c in ("ene", "cnf", "rel"):
        for w in (7, 14, 30):
            sub_day[f"sub_prop_{c}_{w}d"] = sub_day.groupby("id_subsistema")[f"sub_ult_{c}"].transform(
                lambda s: s.rolling(w, min_periods=1).mean()
            )

    est_day = (
        df.groupby(["id_estado", "data"], as_index=False)
        .agg(est_ult_frac_corte=("frac_corte", "mean"))
        .sort_values(["id_estado", "data"])
    )
    est_day["est_frac_corte_med_7d"] = est_day.groupby("id_estado")["est_ult_frac_corte"].transform(
        lambda s: s.rolling(7, min_periods=1).mean()
    )

    df = df.merge(sub_day, on=["id_subsistema", "data"], how="left")
    df = df.merge(est_day, on=["id_estado", "data"], how="left")

    # 3) Histórico por usina até data_ult_ons
    g = df.groupby("id_ons", sort=False)

    df["ult_houve_corte"] = df["houve_corte"].astype(np.float32)
    df["ult_corte_severo_20"] = df["corte_severo_20"].astype(np.float32)
    df["ult_corte_mwh"] = df["corte_mwh"].astype(np.float32)
    df["ult_frac_corte"] = df["frac_corte"].astype(np.float32)
    df["ult_ref_mwh"] = df["ref_mwh"].astype(np.float32)

    causa_real = df["causa_dia"].where(df["causa_dia"].isin(["ENE", "CNF", "REL"]))
    df["ult_causa_conhecida"] = causa_real.groupby(df["id_ons"]).ffill().fillna("DESCONHECIDA")

    for w in (7, 14, 30):
        df[f"taxa_corte_{w}d"] = g["houve_corte"].transform(lambda s: s.rolling(w, min_periods=1).mean())
        df[f"taxa_severo_{w}d"] = g["corte_severo_20"].transform(lambda s: s.rolling(w, min_periods=1).mean())
        df[f"corte_mwh_med_{w}d"] = g["corte_mwh"].transform(lambda s: s.rolling(w, min_periods=1).mean())
        df[f"frac_corte_med_{w}d"] = g["frac_corte"].transform(lambda s: s.rolling(w, min_periods=1).mean())
        for c in ("ene", "cnf", "rel"):
            df[f"prop_{c}_{w}d"] = g[f"is_{c}"].transform(lambda s: s.rolling(w, min_periods=1).mean())

    df["corte_mwh_std_7d"] = g["corte_mwh"].transform(lambda s: s.rolling(7, min_periods=2).std()).fillna(0.0)
    df["frac_corte_std_7d"] = g["frac_corte"].transform(lambda s: s.rolling(7, min_periods=2).std()).fillna(0.0)
    df["corte_mwh_max_7d"] = g["corte_mwh"].transform(lambda s: s.rolling(7, min_periods=1).max())
    df["ref_mwh_med_7d"] = g["ref_mwh"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    df["ref_mwh_med_30d"] = g["ref_mwh"].transform(lambda s: s.rolling(30, min_periods=1).mean())
    df["cap_proxy_mw"] = g["disp_max_mw"].transform(lambda s: s.rolling(30, min_periods=1).median())

    df["tendencia_frac_7_30"] = df["frac_corte_med_7d"] - df["frac_corte_med_30d"]
    df["tendencia_mwh_7_30"] = df["corte_mwh_med_7d"] - df["corte_mwh_med_30d"]

    # Sequência consecutiva e recência (geral + por causa!)
    df["dias_consec_corte"] = g["houve_corte"].transform(compute_consecutive_streak)
    df["dias_consec_severo"] = g["corte_severo_20"].transform(compute_consecutive_streak)
    df["dias_desde_ult_corte"] = g["houve_corte"].transform(compute_days_since_last)
    for c in ("ene", "cnf", "rel"):
        df[f"dias_consec_{c}"] = g[f"is_{c}"].transform(compute_consecutive_streak)
        df[f"dias_desde_ult_{c}"] = g[f"is_{c}"].transform(compute_days_since_last)

    # Janelas móveis da vizinhança no ponto de conexão
    df["viz_frac_corte_med_7d"] = g["viz_ult_frac_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    df["viz_taxa_corte_7d"] = g["viz_ult_taxa_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    df["viz_taxa_severo_7d"] = g["viz_ult_taxa_severo"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    for c in ("ene", "cnf", "rel"):
        df[f"viz_prop_{c}_7d"] = g[f"viz_ult_{c}"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    df["viz_prop_rel_14d"] = g["viz_ult_rel"].transform(lambda s: s.rolling(14, min_periods=1).mean())

    # Histórico separado por dias úteis vs fins de semana (últimos 28 dias)
    df["frac_fds_only"] = np.where(df["eh_fds_ons"] == 1, df["frac_corte"], np.nan)
    df["frac_util_only"] = np.where(df["eh_fds_ons"] == 0, df["frac_corte"], np.nan)
    df["frac_corte_fds_28d"] = g["frac_fds_only"].transform(lambda s: s.rolling(28, min_periods=1).mean())
    df["frac_corte_util_28d"] = g["frac_util_only"].transform(lambda s: s.rolling(28, min_periods=1).mean())

    df["dias_hist_usina"] = g.cumcount() + 1

    keep_cols = [
        "id_ons", "data", "nom_usina", "id_subsistema", "id_estado",
        "id_pontoconexao", "eh_conjunto", "dias_hist_usina",
        "ult_houve_corte", "ult_corte_severo_20", "ult_corte_mwh", "ult_frac_corte",
        "ult_ref_mwh", "ult_causa_conhecida",
        "taxa_corte_7d", "taxa_corte_14d", "taxa_corte_30d",
        "taxa_severo_7d", "taxa_severo_14d", "taxa_severo_30d",
        "corte_mwh_med_7d", "corte_mwh_med_14d", "corte_mwh_med_30d",
        "corte_mwh_std_7d", "corte_mwh_max_7d",
        "frac_corte_med_7d", "frac_corte_med_14d", "frac_corte_med_30d", "frac_corte_std_7d",
        "ref_mwh_med_7d", "ref_mwh_med_30d", "cap_proxy_mw",
        "tendencia_frac_7_30", "tendencia_mwh_7_30",
        "prop_ene_7d", "prop_cnf_7d", "prop_rel_7d",
        "prop_ene_14d", "prop_cnf_14d", "prop_rel_14d",
        "prop_ene_30d", "prop_cnf_30d", "prop_rel_30d",
        "dias_consec_corte", "dias_consec_severo", "dias_desde_ult_corte",
        "dias_consec_ene", "dias_consec_cnf", "dias_consec_rel",
        "dias_desde_ult_ene", "dias_desde_ult_cnf", "dias_desde_ult_rel",
        "viz_n_outras", "viz_ult_frac_corte", "viz_ult_taxa_corte",
        "viz_frac_corte_med_7d", "viz_taxa_corte_7d", "viz_taxa_severo_7d",
        "viz_prop_ene_7d", "viz_prop_cnf_7d", "viz_prop_rel_7d", "viz_prop_rel_14d",
        "sub_ult_frac_corte", "sub_ult_taxa_corte", "sub_ult_taxa_severo",
        "sub_frac_corte_med_7d", "sub_taxa_corte_med_7d", "sub_taxa_severo_med_7d",
        "sub_frac_corte_med_14d", "sub_taxa_corte_med_14d", "sub_taxa_severo_med_14d",
        "sub_prop_ene_7d", "sub_prop_cnf_7d", "sub_prop_rel_7d",
        "sub_prop_ene_14d", "sub_prop_cnf_14d", "sub_prop_rel_14d",
        "sub_prop_ene_30d", "sub_prop_cnf_30d", "sub_prop_rel_30d",
        "est_ult_frac_corte", "est_frac_corte_med_7d",
        "frac_corte_fds_28d", "frac_corte_util_28d",
    ]
    return df[keep_cols].rename(columns={"data": "data_ult_ons"})


def build_horizon_dataset(lag_pub: int = 0) -> pd.DataFrame:
    daily = pd.read_parquet(IN_PATH)
    daily["data"] = pd.to_datetime(daily["data"])

    print(f"Construindo features multi-horizonte (lag_pub={lag_pub} dia(s))...")
    snapshots = build_ons_snapshots(daily)
    snapshots["data_emissao"] = snapshots["data_ult_ons"] + pd.Timedelta(days=lag_pub)
    snapshots["lag_pub"] = np.int8(lag_pub)

    targets = daily[
        ["id_ons", "data", "houve_corte", "corte_severo_20", "corte_mwh", "frac_corte", "ref_mwh", "causa_dia"]
    ].rename(
        columns={
            "data": "data_alvo",
            "houve_corte": "y_houve_corte",
            "corte_severo_20": "y_corte_severo_20",
            "corte_mwh": "y_corte_mwh",
            "frac_corte": "y_frac_corte",
            "ref_mwh": "y_ref_mwh",
            "causa_dia": "y_causa_dia",
        }
    )

    frames = []
    for h in range(1, 8):
        s = snapshots.copy()
        s["horizonte"] = np.int8(h)
        s["data_alvo"] = s["data_emissao"] + pd.Timedelta(days=h)
        merged = s.merge(targets, on=["id_ons", "data_alvo"], how="inner")
        frames.append(merged)

    full = pd.concat(frames, ignore_index=True)

    # Verificações anti-vazamento obrigatórias
    assert ((full["data_alvo"] - full["data_emissao"]).dt.days == full["horizonte"]).all()
    assert ((full["data_emissao"] - full["data_ult_ons"]).dt.days == lag_pub).all()
    assert (full["data_ult_ons"] <= full["data_emissao"]).all()
    assert (full["data_emissao"] < full["data_alvo"]).all()

    # Features de calendário da data_alvo (100% conhecidas antecipadamente)
    full["alvo_dow"] = full["data_alvo"].dt.day_of_week.astype(np.int8)
    full["alvo_eh_fds"] = (full["alvo_dow"] >= 5).astype(np.int8)
    full["alvo_eh_domingo"] = (full["alvo_dow"] == 6).astype(np.int8)
    full["alvo_eh_feriado"] = full["data_alvo"].isin(FERIADOS_BR).astype(np.int8)
    full["alvo_eh_fds_ou_feriado"] = ((full["alvo_eh_fds"] == 1) | (full["alvo_eh_feriado"] == 1)).astype(np.int8)
    full["alvo_mes"] = full["data_alvo"].dt.month.astype(np.int8)
    full["alvo_mes_sin"] = np.sin(2 * np.pi * full["alvo_mes"] / 12.0).astype(np.float32)
    full["alvo_mes_cos"] = np.cos(2 * np.pi * full["alvo_mes"] / 12.0).astype(np.float32)
    dia_ano = full["data_alvo"].dt.day_of_year
    full["alvo_dia_ano_sin"] = np.sin(2 * np.pi * dia_ano / 365.25).astype(np.float32)
    full["alvo_dia_ano_cos"] = np.cos(2 * np.pi * dia_ano / 365.25).astype(np.float32)

    full["frac_corte_tipo_dia_28d"] = np.where(
        full["alvo_eh_fds_ou_feriado"] == 1,
        full["frac_corte_fds_28d"],
        full["frac_corte_util_28d"],
    )

    # Remove período de aquecimento inicial (< 14 dias de histórico da usina)
    full = full[full["dias_hist_usina"] >= 14].reset_index(drop=True)

    suffix = "" if lag_pub == 0 else f"_lag{lag_pub}"
    out_path = PROCESSED_DIR / f"solar_horizon_features{suffix}.parquet"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    full.to_parquet(out_path, index=False)

    print(f"  Salvo em: {out_path} | {full.shape[0]:,} linhas x {full.shape[1]} colunas")
    print(f"  Período data_alvo: {full['data_alvo'].min().date()} até {full['data_alvo'].max().date()}")
    return full


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lag-pub", type=int, default=0, help="Atraso de publicação do ONS em dias (0=SCADA, 2=portal)")
    args = parser.parse_args()
    build_horizon_dataset(lag_pub=args.lag_pub)


if __name__ == "__main__":
    main()
