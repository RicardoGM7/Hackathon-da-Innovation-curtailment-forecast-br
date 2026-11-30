"""
Constrói as features adicionais da RODADA 1 (100% dados já em disco, ZERO vazamento)
sem alterar os arquivos `*_horizon_final.parquet` existentes:

Novas features:
1. Clima regional PONDERADO pela Potência Instalada real (MW) de cada parque:
   - sub_sol_mw_rad_prev      : soma(MW_i * rad_kwh_m2_i) das solares do subsistema
   - sub_sol_rad_pond_mw      : média ponderada por MW da irradiação solar no subsistema
   - sub_eol_mw_v3_prev       : soma(MW_i * vento100m_cubo_i) das eólicas do subsistema
   - sub_eol_vento_pond_mw    : média ponderada por MW do vento 100m nas eólicas do subsistema
   - sin_sol_mw_rad_prev      : oferta solar ponderada prevista no SIN inteiro
   - sin_eol_mw_v3_prev       : oferta eólica ponderada prevista no SIN inteiro
   - sin_renovavel_idx_prev   : índice combinado oferta solar + eólica prevista no SIN
2. Cruzamento histórico Solar <-> Eólica no mesmo subsistema (estritamente <= data_ult_ons):
   - cross_ult_frac_corte     : fração média de corte da OUTRA fonte no subsistema em data_ult_ons
   - cross_frac_med_7d        : média móvel 7d da fração de corte da outra fonte
   - cross_frac_med_14d       : média móvel 14d da fração de corte da outra fonte
   - cross_taxa_severo_7d     : taxa 7d de corte severo (>=20%) da outra fonte
   - cross_corte_gwh_7d       : volume médio diário (GWh) cortado pela outra fonte nos últimos 7d
3. Janela estrutural de 60 dias da própria usina (estritamente <= data_ult_ons):
   - frac_corte_med_60d, taxa_severo_60d, corte_mwh_med_60d
   - tendencia_frac_7_60 = frac_corte_med_7d - frac_corte_med_60d

Saídas:
  - data/processed/solar_horizon_r1.parquet
  - data/processed/eolica_horizon_r1.parquet
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
INTERIM = ROOT / "data" / "interim"
PROCESSED = ROOT / "data" / "processed"
CLIMA_PATH = ROOT / "data" / "raw" / "clima_open_meteo" / "clima_previsto_diario_ecmwf.parquet"
CADASTRO_PATH = INTERIM / "ativos_cadastro.parquet"


def build_mw_weighted_climate() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Calcula oferta climática prevista ponderada pela potência instalada real (MW) por subsistema e SIN."""
    cad = pd.read_parquet(CADASTRO_PATH)[["id_ons", "fonte", "id_subsistema", "cluster_clima_id", "potencia_instalada_mw"]]
    clima = pd.read_parquet(
        CLIMA_PATH,
        columns=["cluster_clima_id", "data_alvo", "horizonte", "rad_kwh_m2", "vento100m_med_ms", "vento100m_cubo_med"],
    )
    clima["data_alvo"] = pd.to_datetime(clima["data_alvo"])
    clima["horizonte"] = clima["horizonte"].astype(np.int8)

    # Potência total por (fonte, id_subsistema, cluster_clima_id)
    cl_mw = (
        cad.groupby(["fonte", "id_subsistema", "cluster_clima_id"], as_index=False)["potencia_instalada_mw"]
        .sum()
    )

    def agg_source(fonte: str, prefix: str) -> tuple[pd.DataFrame, pd.DataFrame]:
        sub_mw = cl_mw[cl_mw["fonte"] == fonte]
        m = clima.merge(sub_mw, on="cluster_clima_id", how="inner")
        m["mw_rad"] = m["potencia_instalada_mw"] * m["rad_kwh_m2"]
        m["mw_v"] = m["potencia_instalada_mw"] * m["vento100m_med_ms"]
        m["mw_v3"] = m["potencia_instalada_mw"] * m["vento100m_cubo_med"]

        by_sub = (
            m.groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
            .agg(
                tot_mw=("potencia_instalada_mw", "sum"),
                mw_rad=("mw_rad", "sum"),
                mw_v=("mw_v", "sum"),
                mw_v3=("mw_v3", "sum"),
            )
        )
        by_sub[f"sub_{prefix}_mw_rad_prev"] = (by_sub["mw_rad"] / 1000.0).astype(np.float32)  # GWh-proxy
        by_sub[f"sub_{prefix}_rad_pond_mw"] = (by_sub["mw_rad"] / np.maximum(by_sub["tot_mw"], 1.0)).astype(np.float32)
        by_sub[f"sub_{prefix}_vento_pond_mw"] = (by_sub["mw_v"] / np.maximum(by_sub["tot_mw"], 1.0)).astype(np.float32)
        by_sub[f"sub_{prefix}_mw_v3_prev"] = (by_sub["mw_v3"] / 1e6).astype(np.float32)

        by_sin = (
            m.groupby(["data_alvo", "horizonte"], as_index=False)
            .agg(
                sin_tot_mw=("potencia_instalada_mw", "sum"),
                sin_mw_rad=("mw_rad", "sum"),
                sin_mw_v=("mw_v", "sum"),
                sin_mw_v3=("mw_v3", "sum"),
            )
        )
        by_sin[f"sin_{prefix}_mw_rad_prev"] = (by_sin["sin_mw_rad"] / 1000.0).astype(np.float32)
        by_sin[f"sin_{prefix}_vento_pond_mw"] = (by_sin["sin_mw_v"] / np.maximum(by_sin["sin_tot_mw"], 1.0)).astype(np.float32)
        by_sin[f"sin_{prefix}_mw_v3_prev"] = (by_sin["sin_mw_v3"] / 1e6).astype(np.float32)

        return (
            by_sub[
                ["id_subsistema", "data_alvo", "horizonte", f"sub_{prefix}_mw_rad_prev", f"sub_{prefix}_rad_pond_mw", f"sub_{prefix}_vento_pond_mw", f"sub_{prefix}_mw_v3_prev"]
            ],
            by_sin[
                ["data_alvo", "horizonte", f"sin_{prefix}_mw_rad_prev", f"sin_{prefix}_vento_pond_mw", f"sin_{prefix}_mw_v3_prev"]
            ],
        )

    sub_sol, sin_sol = agg_source("SOLAR", "sol")
    sub_eol, sin_eol = agg_source("EOLICA", "eol")

    # Todos os subsistemas x datas x horizontes (preenchendo com 0 quando um subsistema não tem Solar ou Eólica, ex.: S/N sem solar)
    all_subs = pd.DataFrame({"id_subsistema": ["N", "NE", "S", "SE"]})
    dates_h = sin_eol[["data_alvo", "horizonte"]].drop_duplicates()
    grid = all_subs.merge(dates_h, how="cross")
    sub_all = (
        grid.merge(sub_sol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
        .merge(sub_eol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
        .fillna(0.0)
    )
    sin_all = sin_sol.merge(sin_eol, on=["data_alvo", "horizonte"], how="inner")
    # Índice combinado adimensional (escala comparável sem olhar estatísticas futuras!)
    sin_all["sin_renovavel_idx_prev"] = (
        sin_all["sin_sol_mw_rad_prev"] / 100.0 + sin_all["sin_eol_mw_v3_prev"] / 10.0
    ).astype(np.float32)

    return sub_all, sin_all


def build_cross_source_history(other_daily_path: Path) -> pd.DataFrame:
    """Calcula histórico de cortes da OUTRA fonte por subsistema (estritamente <= data_ult_ons)."""
    d = pd.read_parquet(other_daily_path, columns=["id_subsistema", "data", "frac_corte", "corte_severo_20", "corte_mwh"])
    d["data"] = pd.to_datetime(d["data"])

    sub = (
        d.groupby(["id_subsistema", "data"], as_index=False)
        .agg(
            cross_ult_frac_corte=("frac_corte", "mean"),
            cross_ult_severo=("corte_severo_20", "mean"),
            cross_ult_gwh=("corte_mwh", lambda s: s.sum() / 1000.0),
        )
        .sort_values(["id_subsistema", "data"])
        .reset_index(drop=True)
    )
    g = sub.groupby("id_subsistema", sort=False)
    sub["cross_frac_med_7d"] = g["cross_ult_frac_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    sub["cross_frac_med_14d"] = g["cross_ult_frac_corte"].transform(lambda s: s.rolling(14, min_periods=1).mean()).astype(np.float32)
    sub["cross_taxa_severo_7d"] = g["cross_ult_severo"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    sub["cross_corte_gwh_7d"] = g["cross_ult_gwh"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    sub["cross_ult_frac_corte"] = sub["cross_ult_frac_corte"].astype(np.float32)

    return sub.rename(columns={"data": "data_ult_ons"})[
        [
            "id_subsistema", "data_ult_ons",
            "cross_ult_frac_corte", "cross_frac_med_7d", "cross_frac_med_14d",
            "cross_taxa_severo_7d", "cross_corte_gwh_7d",
        ]
    ]


def build_own_60d_history(own_daily_path: Path) -> pd.DataFrame:
    """Calcula patamar estrutural de 60 dias da própria usina (estritamente <= data_ult_ons)."""
    d = pd.read_parquet(own_daily_path, columns=["id_ons", "data", "frac_corte", "corte_severo_20", "corte_mwh"]).sort_values(["id_ons", "data"])
    d["data"] = pd.to_datetime(d["data"])
    g = d.groupby("id_ons", sort=False)
    out = pd.DataFrame(
        {
            "id_ons": d["id_ons"].values,
            "data_ult_ons": d["data"].values,
            "frac_corte_med_60d": g["frac_corte"].transform(lambda s: s.rolling(60, min_periods=1).mean()).astype(np.float32).values,
            "taxa_severo_60d": g["corte_severo_20"].transform(lambda s: s.rolling(60, min_periods=1).mean()).astype(np.float32).values,
            "corte_mwh_med_60d": g["corte_mwh"].transform(lambda s: s.rolling(60, min_periods=1).mean()).astype(np.float32).values,
        }
    )
    return out


def enrich_source(fonte: str, sub_clim: pd.DataFrame, sin_clim: pd.DataFrame) -> None:
    src_low = fonte.lower()
    other_low = "eolica" if fonte == "SOLAR" else "solar"

    base_path = PROCESSED / f"{src_low}_horizon_final.parquet"
    out_path = PROCESSED / f"{src_low}_horizon_r1.parquet"
    print(f"\n=== ENRIQUECENDO RODADA 1 ({fonte}) ===")

    df = pd.read_parquet(base_path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    # 1) Clima ponderado por MW (subsistema e SIN) em (data_alvo, horizonte)
    df = df.merge(sub_clim, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
    df = df.merge(sin_clim, on=["data_alvo", "horizonte"], how="left")

    # 2) Cruzamento histórico da OUTRA fonte no mesmo subsistema (estritamente em data_ult_ons!)
    cross_df = build_cross_source_history(INTERIM / f"{other_low}_daily.parquet")
    df = df.merge(cross_df, on=["id_subsistema", "data_ult_ons"], how="left")
    # Se algum subsistema não tem a outra fonte (ex.: Sul/Norte não têm Solar), preenche com 0.0
    for c in ("cross_ult_frac_corte", "cross_frac_med_7d", "cross_frac_med_14d", "cross_taxa_severo_7d", "cross_corte_gwh_7d"):
        df[c] = df[c].fillna(0.0).astype(np.float32)

    # 3) Histórico estrutural 60d da própria usina (estritamente em data_ult_ons!)
    h60 = build_own_60d_history(INTERIM / f"{src_low}_daily.parquet")
    df = df.merge(h60, on=["id_ons", "data_ult_ons"], how="left")
    df["tendencia_frac_7_60"] = (df["frac_corte_med_7d"] - df["frac_corte_med_60d"]).astype(np.float32)

    # Assertions anti-vazamento e cobertura
    assert (df["data_ult_ons"] <= df["data_emissao"]).all()
    assert (df["data_emissao"] < df["data_alvo"]).all()
    assert df["sub_eol_vento_pond_mw"].notna().all()
    assert df["sin_renovavel_idx_prev"].notna().all()
    assert df["frac_corte_med_60d"].notna().all()

    df.to_parquet(out_path, index=False)
    print(f"  [OK] {out_path.name}: {len(df):,} linhas x {df.shape[1]} colunas (0% nulos nas novas features)")


def main() -> None:
    print("Calculando clima regional ponderado por Potência Instalada (MW)...")
    sub_clim, sin_clim = build_mw_weighted_climate()
    enrich_source("SOLAR", sub_clim, sin_clim)
    enrich_source("EOLICA", sub_clim, sin_clim)


if __name__ == "__main__":
    main()
