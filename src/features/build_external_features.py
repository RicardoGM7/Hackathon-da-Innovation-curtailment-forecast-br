"""
Enriquece o dataset solar_horizon_features.parquet (SEM alterá-lo!) com as fontes
externas validadas e salva em data/processed/solar_horizon_enriched.parquet:

Bloco B — Carga Horária do ONS (ESTRITAMENTE DEFASADA <= data_ult_ons):
  * NUNCA utiliza a carga verificada do dia alvo (zero vazamento).
  * Extrai carga média 24h, carga média diurna (09h–16h BRT), carga mínima diurna,
    razão diurna/ponta, médias móveis 7d/30d e proxy de carga esperada para o tipo
    de dia da data_alvo (útil vs fim de semana/feriado) calculada apenas até data_ult_ons.
  * Calcula tanto para o subsistema da usina quanto para o SIN total.

Bloco C — Clima Previsto Histórico (Open-Meteo Previous Runs, modelo fixo ecmwf_ifs025,
          fuso America/Sao_Paulo) + Potência Instalada Oficial (ONS):
  * Join exato por (cluster_clima_id, data_alvo, horizonte), usando exclusivamente a
    previsão emitida `horizonte` dias antes (*_previous_day{h}).
  * Inclui irradiação prevista (kWh/m2, pico e média 09h–16h), nebulosidade diurna,
    vento a 100m (média, máximo e v^3) no cluster e no subsistema (captura competição
    com geração eólica no mesmo subsistema!), além de razões físicas oferta/carga.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
BASE_FEAT_PATH = ROOT / "data" / "processed" / "solar_horizon_features.parquet"
CADASTRO_PATH = ROOT / "data" / "interim" / "ativos_cadastro.parquet"
CLIMA_PATH = RAW / "clima_open_meteo" / "clima_previsto_diario_ecmwf.parquet"
OUT_PATH = ROOT / "data" / "processed" / "solar_horizon_enriched.parquet"


def build_lagged_load_snapshots() -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Constrói snapshots diários de Carga Horária do ONS por subsistema e SIN total.
    Cada linha em `data_ult_ons` contém EXCLUSIVAMENTE carga verificada <= data_ult_ons.
    """
    cc_files = sorted((RAW / "ons_carga").glob("CURVA_CARGA_*.parquet"))
    cc = pd.concat([pd.read_parquet(f) for f in cc_files], ignore_index=True)
    cc["din_instante"] = pd.to_datetime(cc["din_instante"])
    cc["val_cargaenergiahomwmed"] = pd.to_numeric(cc["val_cargaenergiahomwmed"], errors="coerce")
    cc["data"] = cc["din_instante"].dt.normalize()
    cc["hora"] = cc["din_instante"].dt.hour

    assert cc["val_cargaenergiahomwmed"].notna().all(), "Há valores nulos na Curva de Carga Horária!"

    # 1) Agregação diária por subsistema (destacando janela solar 09h–16h BRT!)
    mask_sol = (cc["hora"] >= 9) & (cc["hora"] <= 16)
    cc["carga_solar"] = np.where(mask_sol, cc["val_cargaenergiahomwmed"], np.nan)

    sub = (
        cc.groupby(["id_subsistema", "data"], as_index=False)
        .agg(
            carga_med_mw=("val_cargaenergiahomwmed", "mean"),
            carga_ponta_max_mw=("val_cargaenergiahomwmed", "max"),
            carga_min_mw=("val_cargaenergiahomwmed", "min"),
            carga_diurna_med_mw=("carga_solar", "mean"),
            carga_diurna_min_mw=("carga_solar", "min"),
        )
        .sort_values(["id_subsistema", "data"])
        .reset_index(drop=True)
    )
    sub["carga_razao_diurna_ponta"] = sub["carga_diurna_med_mw"] / np.maximum(sub["carga_ponta_max_mw"], 1.0)
    sub["eh_fds"] = (sub["data"].dt.day_of_week >= 5).astype(np.int8)

    g = sub.groupby("id_subsistema", sort=False)
    sub["carga_med_7d"] = g["carga_med_mw"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    sub["carga_med_30d"] = g["carga_med_mw"].transform(lambda s: s.rolling(30, min_periods=1).mean())
    sub["carga_diurna_med_7d"] = g["carga_diurna_med_mw"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    sub["carga_diurna_med_30d"] = g["carga_diurna_med_mw"].transform(lambda s: s.rolling(30, min_periods=1).mean())
    sub["carga_diurna_min_7d"] = g["carga_diurna_min_mw"].transform(lambda s: s.rolling(7, min_periods=1).mean())
    sub["carga_tendencia_7_30"] = (sub["carga_diurna_med_7d"] - sub["carga_diurna_med_30d"]) / np.maximum(sub["carga_diurna_med_30d"], 1.0)

    # Média histórica dos últimos 28 dias separada por fim de semana vs dia útil (estritamente <= data_ult_ons!)
    sub["c_diu_fds"] = np.where(sub["eh_fds"] == 1, sub["carga_diurna_med_mw"], np.nan)
    sub["c_diu_util"] = np.where(sub["eh_fds"] == 0, sub["carga_diurna_med_mw"], np.nan)
    sub["c_min_fds"] = np.where(sub["eh_fds"] == 1, sub["carga_diurna_min_mw"], np.nan)
    sub["c_min_util"] = np.where(sub["eh_fds"] == 0, sub["carga_diurna_min_mw"], np.nan)

    sub["carga_diurna_fds_28d"] = g["c_diu_fds"].transform(lambda s: s.rolling(28, min_periods=1).mean())
    sub["carga_diurna_util_28d"] = g["c_diu_util"].transform(lambda s: s.rolling(28, min_periods=1).mean())
    sub["carga_min_fds_28d"] = g["c_min_fds"].transform(lambda s: s.rolling(28, min_periods=1).mean())
    sub["carga_min_util_28d"] = g["c_min_util"].transform(lambda s: s.rolling(28, min_periods=1).mean())
    sub["carga_queda_fds_pct"] = (sub["carga_diurna_fds_28d"] - sub["carga_diurna_util_28d"]) / np.maximum(sub["carga_diurna_util_28d"], 1.0)

    sub_out = sub.rename(
        columns={
            "data": "data_ult_ons",
            "carga_med_mw": "ult_carga_med_mw",
            "carga_diurna_med_mw": "ult_carga_diurna_med_mw",
            "carga_diurna_min_mw": "ult_carga_diurna_min_mw",
            "carga_razao_diurna_ponta": "ult_carga_razao_diurna_ponta",
        }
    )[
        [
            "id_subsistema", "data_ult_ons",
            "ult_carga_med_mw", "ult_carga_diurna_med_mw", "ult_carga_diurna_min_mw", "ult_carga_razao_diurna_ponta",
            "carga_med_7d", "carga_med_30d", "carga_diurna_med_7d", "carga_diurna_med_30d", "carga_diurna_min_7d",
            "carga_tendencia_7_30", "carga_diurna_fds_28d", "carga_diurna_util_28d",
            "carga_min_fds_28d", "carga_min_util_28d", "carga_queda_fds_pct",
        ]
    ]

    # 2) Carga agregada do SIN inteiro (soma dos 4 subsistemas em cada hora)
    sin_h = cc.groupby(["data", "hora"], as_index=False)["val_cargaenergiahomwmed"].sum()
    sin_h["carga_solar"] = np.where((sin_h["hora"] >= 9) & (sin_h["hora"] <= 16), sin_h["val_cargaenergiahomwmed"], np.nan)
    sin = (
        sin_h.groupby("data", as_index=False)
        .agg(
            sin_ult_carga_med_mw=("val_cargaenergiahomwmed", "mean"),
            sin_ult_carga_diurna_mw=("carga_solar", "mean"),
            sin_ult_carga_diurna_min_mw=("carga_solar", "min"),
        )
        .sort_values("data")
        .reset_index(drop=True)
    )
    sin["eh_fds"] = (sin["data"].dt.day_of_week >= 5).astype(np.int8)
    sin["sin_carga_diurna_med_7d"] = sin["sin_ult_carga_diurna_mw"].rolling(7, min_periods=1).mean()
    sin["sin_carga_diurna_med_30d"] = sin["sin_ult_carga_diurna_mw"].rolling(30, min_periods=1).mean()
    sin["sin_c_fds"] = np.where(sin["eh_fds"] == 1, sin["sin_ult_carga_diurna_mw"], np.nan)
    sin["sin_c_util"] = np.where(sin["eh_fds"] == 0, sin["sin_ult_carga_diurna_mw"], np.nan)
    sin["sin_carga_diurna_fds_28d"] = sin["sin_c_fds"].rolling(28, min_periods=1).mean()
    sin["sin_carga_diurna_util_28d"] = sin["sin_c_util"].rolling(28, min_periods=1).mean()

    sin_out = sin.rename(columns={"data": "data_ult_ons"})[
        [
            "data_ult_ons", "sin_ult_carga_med_mw", "sin_ult_carga_diurna_mw", "sin_ult_carga_diurna_min_mw",
            "sin_carga_diurna_med_7d", "sin_carga_diurna_med_30d",
            "sin_carga_diurna_fds_28d", "sin_carga_diurna_util_28d",
        ]
    ]
    return sub_out, sin_out


def build_enriched_solar() -> pd.DataFrame:
    print("Carregando Marco Zero solar (inalterado)...")
    df = pd.read_parquet(BASE_FEAT_PATH)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    # 1) Bloco B: Carga Horária Defasada (join ESTRITAMENTE em data_ult_ons!)
    print("Integrando Bloco B: Carga Horária do ONS (defasada até data_ult_ons)...")
    sub_load, sin_load = build_lagged_load_snapshots()
    df = df.merge(sub_load, on=["id_subsistema", "data_ult_ons"], how="left")
    df = df.merge(sin_load, on=["data_ult_ons"], how="left")

    # Proxy ex-ante de carga esperada para o tipo de dia da data_alvo (usando APENAS passado <= data_ult_ons!)
    is_off = df["alvo_eh_fds_ou_feriado"] == 1
    df["carga_diurna_esperada_mw"] = np.where(is_off, df["carga_diurna_fds_28d"], df["carga_diurna_util_28d"])
    df["carga_min_esperada_mw"] = np.where(is_off, df["carga_min_fds_28d"], df["carga_min_util_28d"])
    df["sin_carga_diurna_esperada_mw"] = np.where(is_off, df["sin_carga_diurna_fds_28d"], df["sin_carga_diurna_util_28d"])
    # Razão entre carga esperada do tipo de dia e a média dos últimos 30 dias
    df["carga_relativa_esperada"] = df["carga_diurna_esperada_mw"] / np.maximum(df["carga_diurna_med_30d"], 1.0)

    # 2) Bloco C: Cadastro (Potência Oficial + Cluster) + Clima Previsto (ecmwf_ifs025, D+h exato)
    print("Integrando Bloco C: Cadastro oficial + Clima Previsto (ecmwf_ifs025, D+1..D+7)...")
    cad = pd.read_parquet(CADASTRO_PATH)
    cad_sol = cad[cad["fonte"] == "SOLAR"][
        [
            "id_ons", "potencia_instalada_mw", "n_usinas_no_conjunto",
            "latitude", "longitude", "origem_coordenada", "granularidade_coordenada", "cluster_clima_id",
        ]
    ].drop_duplicates("id_ons")
    df = df.merge(cad_sol, on="id_ons", how="left")
    assert df["cluster_clima_id"].notna().all(), "Algum ativo solar ficou sem cluster_clima_id!"

    clima = pd.read_parquet(CLIMA_PATH)
    clima["data_alvo"] = pd.to_datetime(clima["data_alvo"])
    clima["horizonte"] = clima["horizonte"].astype(np.int8)

    # Clima previsto do próprio cluster da usina para (data_alvo, horizonte)
    clima_cols = [
        "cluster_clima_id", "data_alvo", "horizonte",
        "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
        "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    ]
    df = df.merge(clima[clima_cols], on=["cluster_clima_id", "data_alvo", "horizonte"], how="left")

    # Clima previsto regional (média no subsistema — captura excesso solar + eólico previsto no NE/SE!)
    cad_sub_clusters = cad[["id_subsistema", "fonte", "cluster_clima_id"]].drop_duplicates()
    clima_sub_sol = (
        clima.merge(cad_sub_clusters[cad_sub_clusters["fonte"] == "SOLAR"][["id_subsistema", "cluster_clima_id"]], on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(
            sub_rad_prev_kwh=("rad_kwh_m2", "mean"),
            sub_nuvem_prev_pct=("nuvem_diurna_med_pct", "mean"),
        )
    )
    clima_sub_eol = (
        clima.merge(cad_sub_clusters[cad_sub_clusters["fonte"] == "EOLICA"][["id_subsistema", "cluster_clima_id"]], on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(
            sub_vento100m_prev_ms=("vento100m_med_ms", "mean"),
            sub_vento100m_cubo_prev=("vento100m_cubo_med", "mean"),
        )
    )
    df = df.merge(clima_sub_sol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
    df = df.merge(clima_sub_eol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")

    # Anomalia de irradiação prevista vs média climatológica simples do próprio mês/cluster?
    # CUIDADO: não usar futuro! Usamos anomalia simples vs média móvel 30d da irradiação prevista em D+1?
    # Mais limpo e 100% livre de vazamento: interações físicas diretas oferta prevista vs carga esperada!
    df["potencial_solar_proxy_mwh"] = df["potencia_instalada_mw"] * df["rad_kwh_m2"]
    df["razao_sol_carga_sub"] = df["sub_rad_prev_kwh"] / np.maximum(df["carga_diurna_esperada_mw"] / 1000.0, 1.0)
    df["razao_vento_carga_sub"] = df["sub_vento100m_cubo_prev"] / np.maximum(df["carga_diurna_esperada_mw"] / 1000.0, 1.0)
    df["razao_sol_sin_carga"] = df["sub_rad_prev_kwh"] / np.maximum(df["sin_carga_diurna_esperada_mw"] / 1000.0, 1.0)

    # Garantias de integridade e anti-vazamento
    assert (df["data_ult_ons"] <= df["data_emissao"]).all()
    assert (df["data_emissao"] < df["data_alvo"]).all()
    null_carga = df["ult_carga_diurna_med_mw"].isna().mean() * 100
    null_clima = df["rad_kwh_m2"].isna().mean() * 100
    print(f"  Cobertura Carga Horária: {100 - null_carga:.2f}% | Cobertura Clima Previsto: {100 - null_clima:.2f}%")
    assert null_carga < 0.1, f"Nulos inesperados na carga: {null_carga:.2f}%"
    assert null_clima < 1.0, f"Nulos inesperados no clima: {null_clima:.2f}%"

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(OUT_PATH, index=False)
    print(f"Dataset enriquecido salvo em: {OUT_PATH} ({df.shape[0]:,} linhas x {df.shape[1]} colunas)")
    return df


if __name__ == "__main__":
    build_enriched_solar()
