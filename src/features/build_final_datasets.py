"""
Constrói os datasets finais multi-horizonte (D+1 a D+7) sem vazamento para
100% dos ativos Solares (90/90) e 100% dos ativos Eólicos (181/181),
integrando exclusivamente as fontes validadas:
  - Histórico ONS (<= data_ult_ons) + vizinhança no ponto de conexão + contexto regional
  - Calendário brasileiro da data_alvo (ex-ante)
  - Cadastro oficial (potência instalada MW + cluster geográfico)
  - Clima Previsto Histórico ECMWF (ecmwf_ifs025, fuso America/Sao_Paulo, horizonte exato D+h)

Nota: Carga Horária defasada foi excluída com base na ablação nas 4 estações
(onde reduziu PR-AUC e aumentou MAE).

Saídas:
  - data/processed/solar_horizon_final.parquet
  - data/processed/eolica_horizon_final.parquet
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.features.build_features_solar import (
    FERIADOS_BR,
    compute_consecutive_streak,
    compute_days_since_last,
)

ROOT = Path(__file__).resolve().parents[2]
INTERIM = ROOT / "data" / "interim"
PROCESSED = ROOT / "data" / "processed"
CLIMA_PATH = ROOT / "data" / "raw" / "clima_open_meteo" / "clima_previsto_diario_ecmwf.parquet"
CADASTRO_PATH = INTERIM / "ativos_cadastro.parquet"


def build_ons_snapshots_clean(daily: pd.DataFrame) -> pd.DataFrame:
    """Versão otimizada (sem fragmentação e float32) dos snapshots diários até data_ult_ons."""
    df = daily.sort_values(["id_ons", "data"]).reset_index(drop=True).copy()

    is_ene = (df["causa_dia"] == "ENE").astype(np.int8)
    is_cnf = (df["causa_dia"] == "CNF").astype(np.int8)
    is_rel = (df["causa_dia"] == "REL").astype(np.int8)
    eh_fds_ons = (df["data"].dt.day_of_week >= 5).astype(np.int8)

    df["is_ene"] = is_ene
    df["is_cnf"] = is_cnf
    df["is_rel"] = is_rel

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

    viz_n = (df["pc_n"] - 1).astype(np.int16)
    has_nb = viz_n > 0
    denom = np.maximum(viz_n, 1)

    viz_cols = pd.DataFrame(
        {
            "viz_n_outras": viz_n,
            "viz_ult_frac_corte": np.where(has_nb, (df["pc_sum_frac"] - df["frac_corte"]) / denom, np.nan).astype(np.float32),
            "viz_ult_taxa_corte": np.where(has_nb, (df["pc_sum_houve"] - df["houve_corte"]) / denom, np.nan).astype(np.float32),
            "viz_ult_taxa_severo": np.where(has_nb, (df["pc_sum_severo"] - df["corte_severo_20"]) / denom, np.nan).astype(np.float32),
            "viz_ult_ene": np.where(has_nb, (df["pc_sum_ene"] - df["is_ene"]) / denom, np.nan).astype(np.float32),
            "viz_ult_cnf": np.where(has_nb, (df["pc_sum_cnf"] - df["is_cnf"]) / denom, np.nan).astype(np.float32),
            "viz_ult_rel": np.where(has_nb, (df["pc_sum_rel"] - df["is_rel"]) / denom, np.nan).astype(np.float32),
        },
        index=df.index,
    )
    df = pd.concat([df, viz_cols], axis=1)

    # 2) Contexto diário do subsistema e estado (<= data_ult_ons)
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
    sub_new = {}
    gsub = sub_day.groupby("id_subsistema", sort=False)
    for col in ("sub_ult_frac_corte", "sub_ult_taxa_corte", "sub_ult_taxa_severo"):
        base = col.replace("sub_ult_", "")
        sub_new[f"sub_{base}_med_7d"] = gsub[col].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
        sub_new[f"sub_{base}_med_14d"] = gsub[col].transform(lambda s: s.rolling(14, min_periods=1).mean()).astype(np.float32)
    for c in ("ene", "cnf", "rel"):
        for w in (7, 14, 30):
            sub_new[f"sub_prop_{c}_{w}d"] = gsub[f"sub_ult_{c}"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)
    sub_day = pd.concat([sub_day, pd.DataFrame(sub_new, index=sub_day.index)], axis=1)

    est_day = (
        df.groupby(["id_estado", "data"], as_index=False)
        .agg(est_ult_frac_corte=("frac_corte", "mean"))
        .sort_values(["id_estado", "data"])
    )
    est_day["est_frac_corte_med_7d"] = (
        est_day.groupby("id_estado", sort=False)["est_ult_frac_corte"]
        .transform(lambda s: s.rolling(7, min_periods=1).mean())
        .astype(np.float32)
    )

    df = df.merge(sub_day, on=["id_subsistema", "data"], how="left")
    df = df.merge(est_day, on=["id_estado", "data"], how="left")

    # 3) Histórico por usina até data_ult_ons (em dicionário único para zero fragmentação)
    g = df.groupby("id_ons", sort=False)
    new_cols: dict[str, pd.Series | np.ndarray] = {}

    new_cols["ult_houve_corte"] = df["houve_corte"].astype(np.float32)
    new_cols["ult_corte_severo_20"] = df["corte_severo_20"].astype(np.float32)
    new_cols["ult_corte_mwh"] = df["corte_mwh"].astype(np.float32)
    new_cols["ult_frac_corte"] = df["frac_corte"].astype(np.float32)
    new_cols["ult_ref_mwh"] = df["ref_mwh"].astype(np.float32)

    causa_real = df["causa_dia"].where(df["causa_dia"].isin(["ENE", "CNF", "REL"]))
    new_cols["ult_causa_conhecida"] = causa_real.groupby(df["id_ons"]).ffill().fillna("DESCONHECIDA")

    for w in (7, 14, 30):
        new_cols[f"taxa_corte_{w}d"] = g["houve_corte"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)
        new_cols[f"taxa_severo_{w}d"] = g["corte_severo_20"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)
        new_cols[f"corte_mwh_med_{w}d"] = g["corte_mwh"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)
        new_cols[f"frac_corte_med_{w}d"] = g["frac_corte"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)
        for c in ("ene", "cnf", "rel"):
            new_cols[f"prop_{c}_{w}d"] = g[f"is_{c}"].transform(lambda s: s.rolling(w, min_periods=1).mean()).astype(np.float32)

    new_cols["corte_mwh_std_7d"] = g["corte_mwh"].transform(lambda s: s.rolling(7, min_periods=2).std()).fillna(0.0).astype(np.float32)
    new_cols["frac_corte_std_7d"] = g["frac_corte"].transform(lambda s: s.rolling(7, min_periods=2).std()).fillna(0.0).astype(np.float32)
    new_cols["corte_mwh_max_7d"] = g["corte_mwh"].transform(lambda s: s.rolling(7, min_periods=1).max()).astype(np.float32)
    new_cols["ref_mwh_med_7d"] = g["ref_mwh"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    new_cols["ref_mwh_med_30d"] = g["ref_mwh"].transform(lambda s: s.rolling(30, min_periods=1).mean()).astype(np.float32)
    new_cols["cap_proxy_mw"] = g["disp_max_mw"].transform(lambda s: s.rolling(30, min_periods=1).median()).astype(np.float32)

    new_cols["tendencia_frac_7_30"] = (new_cols["frac_corte_med_7d"] - new_cols["frac_corte_med_30d"]).astype(np.float32)
    new_cols["tendencia_mwh_7_30"] = (new_cols["corte_mwh_med_7d"] - new_cols["corte_mwh_med_30d"]).astype(np.float32)

    new_cols["dias_consec_corte"] = g["houve_corte"].transform(compute_consecutive_streak)
    new_cols["dias_consec_severo"] = g["corte_severo_20"].transform(compute_consecutive_streak)
    new_cols["dias_desde_ult_corte"] = g["houve_corte"].transform(compute_days_since_last)
    for c in ("ene", "cnf", "rel"):
        new_cols[f"dias_consec_{c}"] = g[f"is_{c}"].transform(compute_consecutive_streak)
        new_cols[f"dias_desde_ult_{c}"] = g[f"is_{c}"].transform(compute_days_since_last)

    new_cols["viz_frac_corte_med_7d"] = g["viz_ult_frac_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    new_cols["viz_taxa_corte_7d"] = g["viz_ult_taxa_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    new_cols["viz_taxa_severo_7d"] = g["viz_ult_taxa_severo"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    for c in ("ene", "cnf", "rel"):
        new_cols[f"viz_prop_{c}_7d"] = g[f"viz_ult_{c}"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    new_cols["viz_prop_rel_14d"] = g["viz_ult_rel"].transform(lambda s: s.rolling(14, min_periods=1).mean()).astype(np.float32)

    df["_frac_fds"] = np.where(eh_fds_ons == 1, df["frac_corte"], np.nan)
    df["_frac_util"] = np.where(eh_fds_ons == 0, df["frac_corte"], np.nan)
    g2 = df.groupby("id_ons", sort=False)
    new_cols["frac_corte_fds_28d"] = g2["_frac_fds"].transform(lambda s: s.rolling(28, min_periods=1).mean()).astype(np.float32)
    new_cols["frac_corte_util_28d"] = g2["_frac_util"].transform(lambda s: s.rolling(28, min_periods=1).mean()).astype(np.float32)
    new_cols["dias_hist_usina"] = (g.cumcount() + 1).astype(np.int16)

    base_keep = [
        "id_ons", "data", "nom_usina", "id_subsistema", "id_estado", "id_pontoconexao", "eh_conjunto",
        "viz_n_outras", "viz_ult_frac_corte", "viz_ult_taxa_corte",
        "sub_ult_frac_corte", "sub_ult_taxa_corte", "sub_ult_taxa_severo",
        "sub_frac_corte_med_7d", "sub_taxa_corte_med_7d", "sub_taxa_severo_med_7d",
        "sub_frac_corte_med_14d", "sub_taxa_corte_med_14d", "sub_taxa_severo_med_14d",
        "sub_prop_ene_7d", "sub_prop_cnf_7d", "sub_prop_rel_7d",
        "sub_prop_ene_14d", "sub_prop_cnf_14d", "sub_prop_rel_14d",
        "sub_prop_ene_30d", "sub_prop_cnf_30d", "sub_prop_rel_30d",
        "est_ult_frac_corte", "est_frac_corte_med_7d",
    ]
    out = pd.concat([df[base_keep], pd.DataFrame(new_cols, index=df.index)], axis=1)
    return out.rename(columns={"data": "data_ult_ons"})


def build_source_final(fonte: str, daily_path: Path, out_path: Path, clima: pd.DataFrame, clima_sub: pd.DataFrame, cad: pd.DataFrame) -> None:
    print(f"\n=== CONSTRUINDO DATASET FINAL 100% {fonte} ===")
    daily = pd.read_parquet(daily_path)
    daily["data"] = pd.to_datetime(daily["data"])

    snapshots = build_ons_snapshots_clean(daily)
    snapshots["data_emissao"] = snapshots["data_ult_ons"]  # lag_pub = 0 (SCADA)

    # Anexar cadastro oficial (100% cobertura)
    cad_src = cad[cad["fonte"] == fonte][
        ["id_ons", "potencia_instalada_mw", "n_usinas_no_conjunto", "origem_coordenada", "granularidade_coordenada", "cluster_clima_id"]
    ].drop_duplicates("id_ons")
    snapshots = snapshots.merge(cad_src, on="id_ons", how="left")
    assert snapshots["cluster_clima_id"].notna().all(), f"Ativos {fonte} sem cluster_clima_id!"
    assert snapshots["potencia_instalada_mw"].notna().all(), f"Ativos {fonte} sem potencia_instalada_mw!"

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
        frames.append(s.merge(targets, on=["id_ons", "data_alvo"], how="inner"))

    full = pd.concat(frames, ignore_index=True)

    # Assertions anti-vazamento
    assert ((full["data_alvo"] - full["data_emissao"]).dt.days == full["horizonte"]).all()
    assert (full["data_ult_ons"] <= full["data_emissao"]).all()
    assert (full["data_emissao"] < full["data_alvo"]).all()

    # Calendário da data_alvo (100% ex-ante)
    alvo_dow = full["data_alvo"].dt.day_of_week.astype(np.int8)
    alvo_eh_fds = (alvo_dow >= 5).astype(np.int8)
    alvo_eh_feriado = full["data_alvo"].isin(FERIADOS_BR).astype(np.int8)
    alvo_eh_off = ((alvo_eh_fds == 1) | (alvo_eh_feriado == 1)).astype(np.int8)
    alvo_mes = full["data_alvo"].dt.month.astype(np.int8)
    dia_ano = full["data_alvo"].dt.day_of_year

    cal_df = pd.DataFrame(
        {
            "alvo_dow": alvo_dow,
            "alvo_eh_fds": alvo_eh_fds,
            "alvo_eh_domingo": (alvo_dow == 6).astype(np.int8),
            "alvo_eh_feriado": alvo_eh_feriado,
            "alvo_eh_fds_ou_feriado": alvo_eh_off,
            "alvo_mes": alvo_mes,
            "alvo_mes_sin": np.sin(2 * np.pi * alvo_mes / 12.0).astype(np.float32),
            "alvo_mes_cos": np.cos(2 * np.pi * alvo_mes / 12.0).astype(np.float32),
            "alvo_dia_ano_sin": np.sin(2 * np.pi * dia_ano / 365.25).astype(np.float32),
            "alvo_dia_ano_cos": np.cos(2 * np.pi * dia_ano / 365.25).astype(np.float32),
            "frac_corte_tipo_dia_28d": np.where(alvo_eh_off == 1, full["frac_corte_fds_28d"], full["frac_corte_util_28d"]).astype(np.float32),
        },
        index=full.index,
    )
    full = pd.concat([full, cal_df], axis=1)

    # Join exato com Clima Previsto ECMWF (por cluster_clima_id, data_alvo, horizonte)
    clima_cols = [
        "cluster_clima_id", "data_alvo", "horizonte",
        "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
        "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    ]
    full = full.merge(clima[clima_cols], on=["cluster_clima_id", "data_alvo", "horizonte"], how="left")
    full = full.merge(clima_sub, on=["id_subsistema", "data_alvo", "horizonte"], how="left")

    # Interações físicas ex-ante (sem vazamento)
    full["potencial_solar_proxy_mwh"] = (full["potencia_instalada_mw"] * full["rad_kwh_m2"]).astype(np.float32)
    full["potencial_eolico_proxy"] = (full["potencia_instalada_mw"] * full["vento100m_cubo_med"]).astype(np.float32)
    full["rad_vs_ref_hist"] = (full["potencial_solar_proxy_mwh"] / np.maximum(full["ref_mwh_med_30d"], 1.0)).astype(np.float32)
    full["vento_vs_ref_hist"] = (full["potencial_eolico_proxy"] / np.maximum(full["ref_mwh_med_30d"], 1.0)).astype(np.float32)

    # Remove período de aquecimento inicial (< 14 dias de histórico da usina)
    full = full[full["dias_hist_usina"] >= 14].reset_index(drop=True)

    # Garantias finais de cobertura 100%
    assert full["rad_kwh_m2"].notna().all(), f"Nulos em rad_kwh_m2 ({fonte})!"
    assert full["vento100m_med_ms"].notna().all(), f"Nulos em vento100m_med_ms ({fonte})!"
    assert full["sub_vento100m_prev_ms"].notna().all(), f"Nulos em sub_vento100m_prev_ms ({fonte})!"
    assert full["sub_rad_prev_kwh"].notna().all(), f"Nulos em sub_rad_prev_kwh ({fonte})!"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    full.to_parquet(out_path, index=False)
    print(
        f"  [OK] {out_path.name}: {len(full):,} linhas x {full.shape[1]} cols | "
        f"Ativos: {full['id_ons'].nunique()} | Período: {full['data_alvo'].min().date()} -> {full['data_alvo'].max().date()} | "
        f"Nulos rad/vento: 0.00%"
    )


def main() -> None:
    cad = pd.read_parquet(CADASTRO_PATH)
    clima = pd.read_parquet(CLIMA_PATH)
    clima["data_alvo"] = pd.to_datetime(clima["data_alvo"])
    clima["horizonte"] = clima["horizonte"].astype(np.int8)
    for col in ("rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct", "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med"):
        clima[col] = clima[col].astype(np.float32)

    # Clima regional por subsistema (média de todos os clusters do subsistema — garante 0% nulos em N, NE, S, SE!)
    cad_sub = cad[["id_subsistema", "cluster_clima_id"]].drop_duplicates()
    clima_sub = (
        clima.merge(cad_sub, on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(
            sub_rad_prev_kwh=("rad_kwh_m2", "mean"),
            sub_nuvem_prev_pct=("nuvem_diurna_med_pct", "mean"),
            sub_vento100m_prev_ms=("vento100m_med_ms", "mean"),
            sub_vento100m_cubo_prev=("vento100m_cubo_med", "mean"),
        )
    )

    build_source_final("SOLAR", INTERIM / "solar_daily.parquet", PROCESSED / "solar_horizon_final.parquet", clima, clima_sub, cad)
    build_source_final("EOLICA", INTERIM / "eolica_daily.parquet", PROCESSED / "eolica_horizon_final.parquet", clima, clima_sub, cad)


if __name__ == "__main__":
    main()
