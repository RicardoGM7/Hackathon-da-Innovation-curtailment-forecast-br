"""
Pipeline de Previsão ao Vivo ("Hoje" — Modo Produção) — FullIA Energy (Modelo Oficial V4).

Sem alterar as bases históricas de benchmark/Holdout (`data/processed/*_horizon_r1.parquet`),
este script:
  1. Baixa os arquivos mais recentes (mês anterior e atual) de Constrained-off Solar e Eólica
     do portal aberto do ONS para `data/raw/ons_live/`.
  2. Atualiza em memória o histórico diário até a última data disponível do ONS (`data_ult_ons`,
     tipicamente ontem D-1).
  3. Consulta ao vivo a previsão meteorológica ECMWF (`ecmwf_ifs025`, fuso `America/Sao_Paulo`,
     vento em `m/s`) via Open-Meteo Forecast API para os 99 clusters geográficos (`D+1..D+7`).
  4. Monta exatamente as 129 features numéricas + 5 categóricas do modelo oficial V4 (zero vazamento).
  5. Treina o Ensemble V4 (LightGBM + LogReg + Volume 2 Etapas + Causa OvR + TreeSHAP Real)
     usando o histórico limpo mais recente (com embargos de 7 dias) e gera a previsão para HOJE.
  6. Salva `data/serving/live_forecast_latest.parquet` e mescla na base `data/serving/previsoes_v4.parquet`
     mantendo todo o histórico de replay (com `has_observado=True`) e marcando os dias futuros
     de hoje com `has_observado=False` (`observado=null` na API).

Uso:
    python -m src.models.run_live_forecast
    python -m src.models.run_live_forecast --date 2026-12-01
"""

from __future__ import annotations

import argparse
import json
import re
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import requests
from sklearn.metrics import average_precision_score, precision_recall_curve

from src.features.build_features_solar import FERIADOS_BR
from src.features.build_final_datasets import build_ons_snapshots_clean
from src.models.run_final_evaluation import (
    CAT_COLS,
    SEED,
    choose_ensemble_weight,
    prepare_lgb,
)
from src.models.run_round1_ablation import (
    NUM_R1_ALL,
    decay_weights,
    fit_lgb_weighted,
    fit_logreg_weighted,
)
from src.models.shap_formatter import extract_top_shap_drivers_json

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
RAW_LIVE_DIR = ROOT / "data" / "raw" / "ons_live"
INTERIM = ROOT / "data" / "interim"
PROCESSED = ROOT / "data" / "processed"
SERVING = ROOT / "data" / "serving"

CKAN_PACKAGE_SHOW = "https://dados.ons.org.br/api/3/action/package_show"
OPEN_METEO_LIVE_URL = "https://api.open-meteo.com/v1/forecast"
WEATHER_MODEL = "ecmwf_ifs025"
TIMEZONE = "America/Sao_Paulo"

ONS_PACKAGES = {
    "SOLAR": "restricao_coff_fotovoltaica",
    "EOLICA": "restricao_coff_eolica_usi",
}

FONTE_DISPLAY = {
    "SOLAR": "Solar",
    "EOLICA": "Eólica",
}

COLS_NEEDED_ONS = [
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


def download_latest_ons_months(fonte: str, emission_date: pd.Timestamp) -> list[Path]:
    """Baixa os arquivos parquet dos últimos 2 meses (ex.: mês anterior e mês atual) do ONS."""
    pkg_id = ONS_PACKAGES[fonte]
    r = requests.get(CKAN_PACKAGE_SHOW, params={"id": pkg_id}, timeout=30)
    r.raise_for_status()
    resources = r.json()["result"]["resources"]

    # Meses alvo: mês anterior e mês atual de emission_date
    cur_ym = emission_date.strftime("%Y_%m")
    prev_ym = (emission_date.replace(day=1) - pd.Timedelta(days=1)).strftime("%Y_%m")
    target_yms = {prev_ym, cur_ym}

    out_dir = RAW_LIVE_DIR / fonte.lower()
    out_dir.mkdir(parents=True, exist_ok=True)
    downloaded: list[Path] = []

    for res in resources:
        url = str(res.get("url", ""))
        fmt = str(res.get("format", "")).upper()
        if fmt != "PARQUET":
            continue
        fname = url.rstrip("/").split("/")[-1]
        m = re.search(r"(\d{4})_(\d{2})\.parquet$", fname, re.IGNORECASE)
        if not m:
            continue
        ym = f"{m.group(1)}_{m.group(2)}"
        if ym not in target_yms:
            continue

        dest = out_dir / fname
        print(f"  [{fonte}] Baixando ONS atualizado: {fname}...", flush=True)
        with requests.get(url, stream=True, timeout=90) as resp:
            resp.raise_for_status()
            with dest.open("wb") as f:
                for chunk in resp.iter_content(chunk_size=1024 * 256):
                    if chunk:
                        f.write(chunk)
        print(f"  [{fonte}] OK ({dest.stat().st_size / 1e6:.2f} MB)", flush=True)
        downloaded.append(dest)

    return sorted(downloaded)


def aggregate_ons_files_to_daily(files: list[Path]) -> pd.DataFrame:
    """Agrega arquivos semi-horários do ONS para nível usina-dia com as regras oficiais."""
    df = pd.concat([pd.read_parquet(f, columns=COLS_NEEDED_ONS) for f in files], ignore_index=True)
    df["din_instante"] = pd.to_datetime(df["din_instante"])
    df["data"] = df["din_instante"].dt.normalize()

    df["tem_limite"] = df["val_geracaolimitada"].notna().astype(np.int8)
    df["corte_mwh"] = df["val_geracaonaorealizadaapurada"].fillna(0.0).astype(float) * 0.5
    df["ref_mwh"] = df["val_geracaoreferencia"].fillna(0.0).astype(float) * 0.5
    df["ger_mwh"] = df["val_geracao"].fillna(0.0).astype(float) * 0.5

    df["num_minutos_rel"] = df["num_minutos_rel"].fillna(0.0).astype(float)
    df["num_minutos_cnf"] = df["num_minutos_cnf"].fillna(0.0).astype(float)
    df["num_minutos_ene"] = df["num_minutos_ene"].fillna(0.0).astype(float)
    df["num_minutos_restricao"] = df["num_minutos_restricao"].fillna(0.0).astype(float)

    razao_str = df["cod_razaorestricao"].fillna("").astype(str).str.strip().to_numpy()
    missing_cause = (df["corte_mwh"].to_numpy() > 0.0) & (
        ~np.isin(razao_str, ["ENE", "REL", "CNF", "PAR"])
    )
    if missing_cause.any():
        min_mat = df.loc[
            missing_cause, ["num_minutos_ene", "num_minutos_rel", "num_minutos_cnf"]
        ].to_numpy()
        has_min = min_mat.max(axis=1) > 0
        cause_map = np.array(["ENE", "REL", "CNF"])
        recovered = np.where(has_min, cause_map[min_mat.argmax(axis=1)], "")
        razao_str = razao_str.copy()
        razao_str[missing_cause] = recovered

    for cause in ("ENE", "REL", "CNF", "PAR"):
        mask = razao_str == cause
        df[f"corte_mwh_{cause.lower()}"] = np.where(mask, df["corte_mwh"], 0.0)

    origem_str = df["cod_origemrestricao"].fillna("").astype(str).str.strip()
    df["corte_mwh_sis"] = np.where((origem_str == "SIS").to_numpy(), df["corte_mwh"], 0.0)
    df["corte_mwh_loc"] = np.where((origem_str == "LOC").to_numpy(), df["corte_mwh"], 0.0)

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

    daily["frac_corte"] = np.where(
        daily["ref_mwh"] > 0.0,
        np.clip(daily["corte_mwh"] / daily["ref_mwh"], 0.0, 1.0),
        0.0,
    )
    daily["houve_corte"] = (daily["corte_mwh"] > 0.0).astype(np.int8)
    daily["corte_severo_20"] = (daily["frac_corte"] >= 0.20).astype(np.int8)
    daily["eh_conjunto"] = ((daily["ceg"].isna()) | (daily["ceg"] == "-")).astype(np.int8)

    cause_cols = ["corte_mwh_ene", "corte_mwh_rel", "corte_mwh_cnf"]
    cause_names = np.array(["ENE", "REL", "CNF"])
    cause_matrix = daily[cause_cols].to_numpy()
    max_val = cause_matrix.max(axis=1)
    max_idx = cause_matrix.argmax(axis=1)
    daily["causa_dia"] = np.where(max_val > 0.0, cause_names[max_idx], "SEM_CORTE")
    return daily


def build_updated_daily(
    fonte: str, emission_date: pd.Timestamp, reuse_local: bool = False
) -> pd.DataFrame:
    """Mescla o histórico diário local com os arquivos ONS recém-baixados (estritamente < emission_date)."""
    base_path = INTERIM / f"{fonte.lower()}_daily.parquet"
    base_daily = pd.read_parquet(base_path)
    base_daily["data"] = pd.to_datetime(base_daily["data"])

    local_dir = RAW_LIVE_DIR / fonte.lower()
    existing_local = sorted(local_dir.glob("*.parquet")) if local_dir.exists() else []
    if reuse_local and existing_local:
        live_files = existing_local
        print(f"  [{fonte}] Reutilizando {len(live_files)} arquivo(s) ONS local(is) em {local_dir.name}/", flush=True)
    else:
        live_files = download_latest_ons_months(fonte, emission_date)

    if live_files:
        recent_daily = aggregate_ons_files_to_daily(live_files)
        # Apenas dias já encerrados (< emission_date) para manter zero vazamento
        recent_daily = recent_daily[recent_daily["data"] < emission_date].copy()
        min_recent = recent_daily["data"].min()
        merged = pd.concat(
            [
                base_daily[base_daily["data"] < min_recent],
                recent_daily,
            ],
            ignore_index=True,
        )
    else:
        merged = base_daily[base_daily["data"] < emission_date].copy()

    merged = (
        merged.drop_duplicates(subset=["id_ons", "data"], keep="last")
        .sort_values(["id_ons", "data"])
        .reset_index(drop=True)
    )
    print(
        f"  [{fonte}] Histórico diário atualizado: {merged['data'].min().date()} -> "
        f"{merged['data'].max().date()} ({merged['id_ons'].nunique()} ativos)",
        flush=True,
    )
    return merged


def fetch_open_meteo_range(
    cad: pd.DataFrame,
    start_date: pd.Timestamp,
    end_date: pd.Timestamp,
    api_url: str = OPEN_METEO_LIVE_URL,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Busca clima ECMWF horário no Open-Meteo para [start_date, end_date] e agrega por cluster/subsistema/SIN."""
    clusters = (
        cad[["cluster_clima_id", "lat_cluster", "lon_cluster"]]
        .drop_duplicates("cluster_clima_id")
        .sort_values("cluster_clima_id")
        .reset_index(drop=True)
    )
    start_str = start_date.strftime("%Y-%m-%d")
    end_str = end_date.strftime("%Y-%m-%d")

    print(
        f"[CLIMA] Consultando Open-Meteo ECMWF ({len(clusters)} clusters, "
        f"{start_str} a {end_str})...",
        flush=True,
    )

    batch_size = 50
    all_frames: list[pd.DataFrame] = []

    for start_i in range(0, len(clusters), batch_size):
        batch = clusters.iloc[start_i : start_i + batch_size]
        params = {
            "latitude": ",".join(f"{v:.4f}" for v in batch["lat_cluster"]),
            "longitude": ",".join(f"{v:.4f}" for v in batch["lon_cluster"]),
            "hourly": "shortwave_radiation,cloud_cover,wind_speed_100m",
            "models": WEATHER_MODEL,
            "timezone": TIMEZONE,
            "wind_speed_unit": "ms",
            "start_date": start_str,
            "end_date": end_str,
        }

        payload = None
        for attempt in range(1, 5):
            try:
                resp = requests.get(api_url, params=params, timeout=60)
                if resp.status_code == 200:
                    payload = resp.json()
                    break
                print(f"    [HTTP {resp.status_code}] tentativa {attempt}/4...", flush=True)
                time.sleep(4 * attempt)
            except Exception as exc:
                print(f"    [{type(exc).__name__}] tentativa {attempt}/4...", flush=True)
                time.sleep(4 * attempt)
        if payload is None:
            raise RuntimeError(f"Falha ao consultar Open-Meteo API ({start_str}..{end_str}).")

        items = payload if isinstance(payload, list) else [payload]
        for row_meta, loc in zip(batch.itertuples(index=False), items):
            hourly = loc["hourly"]
            times = pd.to_datetime(hourly["time"])
            dates = times.normalize()
            hours = times.hour
            mask_solar = (hours >= 9) & (hours <= 16)

            rad = pd.to_numeric(pd.Series(hourly["shortwave_radiation"]), errors="coerce").to_numpy(dtype=float)
            cld = pd.to_numeric(pd.Series(hourly["cloud_cover"]), errors="coerce").to_numpy(dtype=float)
            wnd = pd.to_numeric(pd.Series(hourly["wind_speed_100m"]), errors="coerce").to_numpy(dtype=float)

            tmp = pd.DataFrame(
                {
                    "data_alvo": dates,
                    "rad": rad,
                    "rad_diurna": np.where(mask_solar, rad, np.nan),
                    "cld_diurna": np.where(mask_solar, cld, np.nan),
                    "wnd": wnd,
                    "wnd_cubo": np.power(np.clip(wnd, 0.0, None), 3),
                }
            )
            agg = (
                tmp.groupby("data_alvo", as_index=False)
                .agg(
                    rad_kwh_m2=("rad", lambda s: s.sum(min_count=1) / 1000.0),
                    rad_pico_wm2=("rad", "max"),
                    rad_diurna_med_wm2=("rad_diurna", "mean"),
                    nuvem_diurna_med_pct=("cld_diurna", "mean"),
                    vento100m_med_ms=("wnd", "mean"),
                    vento100m_max_ms=("wnd", "max"),
                    vento100m_cubo_med=("wnd_cubo", "mean"),
                )
            )
            agg["cluster_clima_id"] = str(row_meta.cluster_clima_id)
            all_frames.append(agg)

    clima = pd.concat(all_frames, ignore_index=True)
    for col in (
        "rad_kwh_m2",
        "rad_pico_wm2",
        "rad_diurna_med_wm2",
        "nuvem_diurna_med_pct",
        "vento100m_med_ms",
        "vento100m_max_ms",
        "vento100m_cubo_med",
    ):
        clima[col] = clima[col].astype(np.float32)

    cad_sub = cad[["id_subsistema", "cluster_clima_id"]].drop_duplicates()
    clima_sub = (
        clima.merge(cad_sub, on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo"], as_index=False)
        .agg(
            sub_rad_prev_kwh=("rad_kwh_m2", "mean"),
            sub_nuvem_prev_pct=("nuvem_diurna_med_pct", "mean"),
            sub_vento100m_prev_ms=("vento100m_med_ms", "mean"),
            sub_vento100m_cubo_prev=("vento100m_cubo_med", "mean"),
        )
    )

    cl_mw = (
        cad.groupby(["fonte", "id_subsistema", "cluster_clima_id"], as_index=False)[
            "potencia_instalada_mw"
        ]
        .sum()
    )

    def agg_source(fonte: str, prefix: str) -> tuple[pd.DataFrame, pd.DataFrame]:
        sub_mw = cl_mw[cl_mw["fonte"] == fonte]
        m = clima.merge(sub_mw, on="cluster_clima_id", how="inner")
        m["mw_rad"] = m["potencia_instalada_mw"] * m["rad_kwh_m2"]
        m["mw_v"] = m["potencia_instalada_mw"] * m["vento100m_med_ms"]
        m["mw_v3"] = m["potencia_instalada_mw"] * m["vento100m_cubo_med"]

        by_sub = m.groupby(["id_subsistema", "data_alvo"], as_index=False).agg(
            tot_mw=("potencia_instalada_mw", "sum"),
            mw_rad=("mw_rad", "sum"),
            mw_v=("mw_v", "sum"),
            mw_v3=("mw_v3", "sum"),
        )
        by_sub[f"sub_{prefix}_mw_rad_prev"] = (by_sub["mw_rad"] / 1000.0).astype(np.float32)
        by_sub[f"sub_{prefix}_rad_pond_mw"] = (
            by_sub["mw_rad"] / np.maximum(by_sub["tot_mw"], 1.0)
        ).astype(np.float32)
        by_sub[f"sub_{prefix}_vento_pond_mw"] = (
            by_sub["mw_v"] / np.maximum(by_sub["tot_mw"], 1.0)
        ).astype(np.float32)
        by_sub[f"sub_{prefix}_mw_v3_prev"] = (by_sub["mw_v3"] / 1e6).astype(np.float32)

        by_sin = m.groupby(["data_alvo"], as_index=False).agg(
            sin_tot_mw=("potencia_instalada_mw", "sum"),
            sin_mw_rad=("mw_rad", "sum"),
            sin_mw_v=("mw_v", "sum"),
            sin_mw_v3=("mw_v3", "sum"),
        )
        by_sin[f"sin_{prefix}_mw_rad_prev"] = (by_sin["sin_mw_rad"] / 1000.0).astype(np.float32)
        by_sin[f"sin_{prefix}_vento_pond_mw"] = (
            by_sin["sin_mw_v"] / np.maximum(by_sin["sin_tot_mw"], 1.0)
        ).astype(np.float32)
        by_sin[f"sin_{prefix}_mw_v3_prev"] = (by_sin["sin_mw_v3"] / 1e6).astype(np.float32)

        return (
            by_sub[
                [
                    "id_subsistema",
                    "data_alvo",
                    f"sub_{prefix}_mw_rad_prev",
                    f"sub_{prefix}_rad_pond_mw",
                    f"sub_{prefix}_vento_pond_mw",
                    f"sub_{prefix}_mw_v3_prev",
                ]
            ],
            by_sin[
                [
                    "data_alvo",
                    f"sin_{prefix}_mw_rad_prev",
                    f"sin_{prefix}_vento_pond_mw",
                    f"sin_{prefix}_mw_v3_prev",
                ]
            ],
        )

    sub_sol, sin_sol = agg_source("SOLAR", "sol")
    sub_eol, sin_eol = agg_source("EOLICA", "eol")

    all_subs = pd.DataFrame({"id_subsistema": ["N", "NE", "S", "SE"]})
    dates_u = sin_eol[["data_alvo"]].drop_duplicates()
    grid = all_subs.merge(dates_u, how="cross")
    sub_mw_clim = (
        grid.merge(sub_sol, on=["id_subsistema", "data_alvo"], how="left")
        .merge(sub_eol, on=["id_subsistema", "data_alvo"], how="left")
        .fillna(0.0)
    )
    sin_mw_clim = sin_sol.merge(sin_eol, on=["data_alvo"], how="inner")
    sin_mw_clim["sin_renovavel_idx_prev"] = (
        sin_mw_clim["sin_sol_mw_rad_prev"] / 100.0 + sin_mw_clim["sin_eol_mw_v3_prev"] / 10.0
    ).astype(np.float32)

    n_nulls = int(clima["rad_kwh_m2"].isna().sum() + clima["vento100m_med_ms"].isna().sum())
    print(f"[CLIMA] OK: {len(clima)} linhas ({len(clusters)} clusters, nulos={n_nulls}).", flush=True)
    return clima, clima_sub, sub_mw_clim, sin_mw_clim


def fetch_live_open_meteo(
    cad: pd.DataFrame, emission_date: pd.Timestamp
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Busca previsão ao vivo ECMWF D+1..D+7 no Open-Meteo para os 99 clusters geográficos."""
    start_d = emission_date + pd.Timedelta(days=1)
    end_d = emission_date + pd.Timedelta(days=7)
    clima, clima_sub, sub_mw_clim, sin_mw_clim = fetch_open_meteo_range(cad, start_d, end_d)
    for frame in (clima, clima_sub, sub_mw_clim, sin_mw_clim):
        frame["horizonte"] = ((frame["data_alvo"] - emission_date).dt.days).astype(np.int8)
    return clima, clima_sub, sub_mw_clim, sin_mw_clim


def build_features_for_emissions(
    fonte: str,
    own_daily: pd.DataFrame,
    other_daily: pd.DataFrame,
    cad: pd.DataFrame,
    clima: pd.DataFrame,
    clima_sub: pd.DataFrame,
    sub_mw_clim: pd.DataFrame,
    sin_mw_clim: pd.DataFrame,
    emission_dates: list[pd.Timestamp],
) -> pd.DataFrame:
    """Constrói exatamente as 129 numéricas + 5 categóricas para 1 ou mais datas de emissão (zero vazamento)."""
    snaps = build_ons_snapshots_clean(own_daily)

    d60 = own_daily[["id_ons", "data", "frac_corte", "corte_severo_20", "corte_mwh"]].sort_values(
        ["id_ons", "data"]
    )
    g60 = d60.groupby("id_ons", sort=False)
    h60 = pd.DataFrame(
        {
            "id_ons": d60["id_ons"].values,
            "data_ult_ons": d60["data"].values,
            "frac_corte_med_60d": g60["frac_corte"]
            .transform(lambda s: s.rolling(60, min_periods=1).mean())
            .astype(np.float32)
            .values,
            "taxa_severo_60d": g60["corte_severo_20"]
            .transform(lambda s: s.rolling(60, min_periods=1).mean())
            .astype(np.float32)
            .values,
            "corte_mwh_med_60d": g60["corte_mwh"]
            .transform(lambda s: s.rolling(60, min_periods=1).mean())
            .astype(np.float32)
            .values,
        }
    )
    snaps = snaps.merge(h60, on=["id_ons", "data_ult_ons"], how="left")
    snaps["tendencia_frac_7_60"] = (
        snaps["frac_corte_med_7d"] - snaps["frac_corte_med_60d"]
    ).astype(np.float32)

    sub_other = (
        other_daily.groupby(["id_subsistema", "data"], as_index=False)
        .agg(
            cross_ult_frac_corte=("frac_corte", "mean"),
            cross_ult_severo=("corte_severo_20", "mean"),
            cross_ult_gwh=("corte_mwh", lambda s: s.sum() / 1000.0),
        )
        .sort_values(["id_subsistema", "data"])
        .reset_index(drop=True)
    )
    go = sub_other.groupby("id_subsistema", sort=False)
    sub_other["cross_frac_med_7d"] = (
        go["cross_ult_frac_corte"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    )
    sub_other["cross_frac_med_14d"] = (
        go["cross_ult_frac_corte"].transform(lambda s: s.rolling(14, min_periods=1).mean()).astype(np.float32)
    )
    sub_other["cross_taxa_severo_7d"] = (
        go["cross_ult_severo"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    )
    sub_other["cross_corte_gwh_7d"] = (
        go["cross_ult_gwh"].transform(lambda s: s.rolling(7, min_periods=1).mean()).astype(np.float32)
    )
    sub_other["cross_ult_frac_corte"] = sub_other["cross_ult_frac_corte"].astype(np.float32)
    cross_df = sub_other.rename(columns={"data": "data_ult_ons"})[
        [
            "id_subsistema",
            "data_ult_ons",
            "cross_ult_frac_corte",
            "cross_frac_med_7d",
            "cross_frac_med_14d",
            "cross_taxa_severo_7d",
            "cross_corte_gwh_7d",
        ]
    ]

    cad_src = cad[cad["fonte"] == fonte][
        ["id_ons", "potencia_instalada_mw", "n_usinas_no_conjunto", "cluster_clima_id"]
    ].drop_duplicates("id_ons")

    snaps = snaps.sort_values(["id_ons", "data_ult_ons"])
    emission_frames: list[pd.DataFrame] = []

    for emission_date in emission_dates:
        # Estritamente < emission_date (zero vazamento para cada dia de replay)
        sub_snaps = snaps[snaps["data_ult_ons"] < emission_date]
        if sub_snaps.empty:
            continue
        max_ons_date = sub_snaps["data_ult_ons"].max()
        latest = sub_snaps.groupby("id_ons", as_index=False).last()
        latest = latest[
            (latest["data_ult_ons"] >= max_ons_date - pd.Timedelta(days=14))
            & (latest["dias_hist_usina"] >= 14)
        ].copy()
        latest = latest.merge(cad_src, on="id_ons", how="inner")
        latest = latest.merge(cross_df, on=["id_subsistema", "data_ult_ons"], how="left")
        for c in (
            "cross_ult_frac_corte",
            "cross_frac_med_7d",
            "cross_frac_med_14d",
            "cross_taxa_severo_7d",
            "cross_corte_gwh_7d",
        ):
            latest[c] = latest[c].fillna(0.0).astype(np.float32)

        latest["data_emissao"] = emission_date
        for h in range(1, 8):
            part = latest.copy()
            part["horizonte"] = np.int8(h)
            part["data_alvo"] = emission_date + pd.Timedelta(days=h)
            emission_frames.append(part)

    full = pd.concat(emission_frames, ignore_index=True)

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
            "frac_corte_tipo_dia_28d": np.where(
                alvo_eh_off == 1, full["frac_corte_fds_28d"], full["frac_corte_util_28d"]
            ).astype(np.float32),
        },
        index=full.index,
    )
    full = pd.concat([full, cal_df], axis=1)

    clima_cols = [
        "cluster_clima_id",
        "data_alvo",
        "rad_kwh_m2",
        "rad_pico_wm2",
        "rad_diurna_med_wm2",
        "nuvem_diurna_med_pct",
        "vento100m_med_ms",
        "vento100m_max_ms",
        "vento100m_cubo_med",
    ]
    full = full.merge(
        clima[clima_cols].drop_duplicates(["cluster_clima_id", "data_alvo"]),
        on=["cluster_clima_id", "data_alvo"],
        how="left",
    )
    full = full.merge(
        clima_sub.drop(columns=["horizonte"], errors="ignore").drop_duplicates(["id_subsistema", "data_alvo"]),
        on=["id_subsistema", "data_alvo"],
        how="left",
    )
    full = full.merge(
        sub_mw_clim.drop(columns=["horizonte"], errors="ignore").drop_duplicates(["id_subsistema", "data_alvo"]),
        on=["id_subsistema", "data_alvo"],
        how="left",
    )
    full = full.merge(
        sin_mw_clim.drop(columns=["horizonte"], errors="ignore").drop_duplicates(["data_alvo"]),
        on=["data_alvo"],
        how="left",
    )

    full["potencial_solar_proxy_mwh"] = (full["potencia_instalada_mw"] * full["rad_kwh_m2"]).astype(np.float32)
    full["potencial_eolico_proxy"] = (full["potencia_instalada_mw"] * full["vento100m_cubo_med"]).astype(np.float32)
    full["rad_vs_ref_hist"] = (
        full["potencial_solar_proxy_mwh"] / np.maximum(full["ref_mwh_med_30d"], 1.0)
    ).astype(np.float32)
    full["vento_vs_ref_hist"] = (
        full["potencial_eolico_proxy"] / np.maximum(full["ref_mwh_med_30d"], 1.0)
    ).astype(np.float32)

    assert (full["data_ult_ons"] < full["data_emissao"]).all(), "Vazamento data_ult_ons >= data_emissao!"
    assert (full["data_emissao"] < full["data_alvo"]).all(), "Vazamento data_emissao >= data_alvo!"
    assert full["rad_kwh_m2"].notna().all(), f"Nulos em rad_kwh_m2 ({fonte})!"
    assert full["vento100m_med_ms"].notna().all(), f"Nulos em vento100m_med_ms ({fonte})!"

    missing_cols = [c for c in NUM_R1_ALL + CAT_COLS if c not in full.columns]
    if missing_cols:
        raise ValueError(f"Colunas faltando no dataset ({fonte}): {missing_cols}")

    return full.reset_index(drop=True)


def build_live_features_for_source(
    fonte: str,
    own_daily: pd.DataFrame,
    other_daily: pd.DataFrame,
    cad: pd.DataFrame,
    clima: pd.DataFrame,
    clima_sub: pd.DataFrame,
    sub_mw_clim: pd.DataFrame,
    sin_mw_clim: pd.DataFrame,
    emission_date: pd.Timestamp,
) -> pd.DataFrame:
    """Constrói exatamente as 129 numéricas + 5 categóricas para a emissão de hoje (D+1..D+7)."""
    return build_features_for_emissions(
        fonte,
        own_daily,
        other_daily,
        cad,
        clima,
        clima_sub,
        sub_mw_clim,
        sin_mw_clim,
        [emission_date],
    )


def _choose_threshold_r70(y_cal: np.ndarray, p_cal: np.ndarray) -> float:
    """Seleciona em Val_Cal o maior limiar que garante Recall >= 70% (idêntico a eval_binary_probs)."""
    pr, rc, th = precision_recall_curve(y_cal, p_cal)
    mask = rc[:-1] >= 0.70
    if mask.any():
        return float(th[mask][-1])
    return 0.5


def predict_v4_live(
    fonte: str,
    hist_df: pd.DataFrame,
    live_df: pd.DataFrame,
    val_cal_max_date: pd.Timestamp | None = None,
) -> pd.DataFrame:
    """Treina o Ensemble Oficial V4 no histórico limpo mais recente e prediz (com TreeSHAP e embargo estrito)."""
    # Split temporal mais recente com embargos estritos de 7+ dias
    tr = hist_df[hist_df["data_alvo"] <= pd.Timestamp("2026-06-30")].reset_index(drop=True)
    va_es = hist_df[
        (hist_df["data_alvo"] >= pd.Timestamp("2026-07-08"))
        & (hist_df["data_alvo"] <= pd.Timestamp("2026-09-15"))
    ].reset_index(drop=True)
    va_cal_mask = hist_df["data_alvo"] >= pd.Timestamp("2026-09-23")
    if val_cal_max_date is not None:
        va_cal_mask = va_cal_mask & (hist_df["data_alvo"] <= val_cal_max_date)
    va_cal = hist_df[va_cal_mask].reset_index(drop=True)

    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all(), "Vazamento Treino -> Val_ES"
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all(), "Vazamento Val_ES -> Val_Cal"
    assert (live_df["data_ult_ons"] > va_cal["data_alvo"].max()).all(), "Vazamento Val_Cal -> Inferência"

    y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
    y_es_s = va_es["y_corte_severo_20"].to_numpy(int)
    y_cal_s = va_cal["y_corte_severo_20"].to_numpy(int)

    y_tr_h = tr["y_houve_corte"].to_numpy(int)
    y_es_h = va_es["y_houve_corte"].to_numpy(int)
    y_cal_h = va_cal["y_houve_corte"].to_numpy(int)

    Xr1_tr, Xr1_es, Xr1_cal, Xr1_live = prepare_lgb(NUM_R1_ALL, tr, va_es, va_cal, live_df)

    # 1. LightGBM + decaimento escolhido em Val_Cal
    best_hl = None
    best_clf, best_pdec_cal, best_pdec_live = fit_lgb_weighted(
        Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_live, None
    )
    best_ap_cal = float(average_precision_score(y_cal_s, best_pdec_cal))

    for hl in (365.0, 180.0, 120.0):
        w_tr = decay_weights(tr["data_alvo"], hl)
        c_tmp, pc_tmp, pt_tmp = fit_lgb_weighted(
            Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_live, w_tr
        )
        ap_c = float(average_precision_score(y_cal_s, pc_tmp))
        if ap_c > best_ap_cal:
            best_ap_cal = ap_c
            best_hl = hl
            best_clf, best_pdec_cal, best_pdec_live = c_tmp, pc_tmp, pt_tmp

    # 2. Top-K features escolhido em Val_Cal
    gains = best_clf.booster_.feature_importance(importance_type="gain")
    feat_rank = pd.Series(gains, index=Xr1_tr.columns).sort_values(ascending=False)
    num_rank = [f for f in feat_rank.index if f not in CAT_COLS]

    best_k = len(NUM_R1_ALL)
    best_ap_k = best_ap_cal
    best_pk_cal, best_pk_live = best_pdec_cal, best_pdec_live
    best_num_cols = NUM_R1_ALL
    best_clf_k = best_clf
    best_X_live = Xr1_live
    w_tr_best = decay_weights(tr["data_alvo"], best_hl)

    for k in (35, 55):
        cand_num = num_rank[:k]
        Xk_tr, Xk_es, Xk_cal, Xk_live = prepare_lgb(cand_num, tr, va_es, va_cal, live_df)
        clf_k, pck, ptk = fit_lgb_weighted(
            Xk_tr, y_tr_s, Xk_es, y_es_s, Xk_cal, y_cal_s, Xk_live, w_tr_best
        )
        ap_k = float(average_precision_score(y_cal_s, pck))
        if ap_k > best_ap_k:
            best_ap_k = ap_k
            best_k = k
            best_pk_cal, best_pk_live = pck, ptk
            best_num_cols = cand_num
            best_clf_k = clf_k
            best_X_live = Xk_live

    # 3. Regressão Logística + Ensemble escolhido em Val_Cal
    best_hl_lr = None
    plr_cal_best, plr_live_best = fit_logreg_weighted(
        best_num_cols, tr, y_tr_s, va_cal, y_cal_s, live_df, None
    )
    best_ap_lr = float(average_precision_score(y_cal_s, plr_cal_best))
    for hl_lr in (365.0, 180.0):
        pc_l, pt_l = fit_logreg_weighted(
            best_num_cols, tr, y_tr_s, va_cal, y_cal_s, live_df, decay_weights(tr["data_alvo"], hl_lr)
        )
        ap_l = float(average_precision_score(y_cal_s, pc_l))
        if ap_l > best_ap_lr:
            best_ap_lr = ap_l
            best_hl_lr = hl_lr
            plr_cal_best, plr_live_best = pc_l, pt_l

    w_ens = choose_ensemble_weight(y_cal_s, best_pk_cal, plr_cal_best)
    pens_cal = w_ens * best_pk_cal + (1.0 - w_ens) * plr_cal_best
    pens_live = w_ens * best_pk_live + (1.0 - w_ens) * plr_live_best
    limiar_val = _choose_threshold_r70(y_cal_s, pens_cal)

    # 4. Volume MWh em 2 Etapas
    _, _, pr1_h_live = fit_lgb_weighted(
        Xr1_tr, y_tr_h, Xr1_es, y_es_h, Xr1_cal, y_cal_h, Xr1_live, w_tr_best
    )
    y_tr_mwh = tr["y_corte_mwh"].to_numpy(float)
    y_es_mwh = va_es["y_corte_mwh"].to_numpy(float)
    m_pos_tr, m_pos_es = y_tr_mwh > 0.0, y_es_mwh > 0.0
    w_pos = decay_weights(tr.loc[m_pos_tr, "data_alvo"], best_hl)
    reg = lgb.LGBMRegressor(
        objective="regression_l1",
        n_estimators=900,
        learning_rate=0.04,
        num_leaves=31,
        min_child_samples=60,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_alpha=1.0,
        reg_lambda=5.0,
        random_state=SEED,
        n_jobs=-1,
        verbosity=-1,
    )
    reg.fit(
        Xr1_tr.iloc[m_pos_tr],
        y_tr_mwh[m_pos_tr],
        sample_weight=w_pos,
        eval_set=[(Xr1_es.iloc[m_pos_es], y_es_mwh[m_pos_es])],
        eval_metric="l1",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    pred_mwh_live = np.clip(pr1_h_live, 0.0, 1.0) * np.clip(reg.predict(Xr1_live), 0.0, None)

    # 5. Causa Provável One-vs-Rest (ENE / CNF / REL)
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}

    def filt_c(d: pd.DataFrame) -> pd.DataFrame:
        return d[(d["y_corte_mwh"] > 0) & (d["y_causa_dia"].isin(classes))].reset_index(drop=True)

    tr_c, es_c, cal_c = filt_c(tr), filt_c(va_es), filt_c(va_cal)
    y_tr_c = tr_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_es_c = es_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_cal_c = cal_c["y_causa_dia"].map(c2i).to_numpy(int)
    Xc_tr, Xc_es, Xc_cal, Xc_live = prepare_lgb(NUM_R1_ALL, tr_c, es_c, cal_c, live_df)
    w90 = decay_weights(tr_c["data_alvo"], 90.0)

    probs_live_c = np.zeros((len(live_df), 3), dtype=float)
    for _, idx in c2i.items():
        _, _, pt = fit_lgb_weighted(
            Xc_tr,
            (y_tr_c == idx).astype(int),
            Xc_es,
            (y_es_c == idx).astype(int),
            Xc_cal,
            (y_cal_c == idx).astype(int),
            Xc_live,
            w90,
        )
        probs_live_c[:, idx] = pt
    probs_norm = probs_live_c / np.clip(probs_live_c.sum(axis=1, keepdims=True), 1e-9, None)

    # 6. TreeSHAP real por usina-dia
    shap_json = extract_top_shap_drivers_json(best_clf_k, best_X_live, live_df, top_n=4)

    print(
        f"  [{fonte}] Live V4 pronto: {live_df['id_ons'].nunique()} ativos x 7d | "
        f"config w={w_ens}|K={best_k}|hl={best_hl}/{best_hl_lr} | limiar={limiar_val:.3f} | "
        f"alertas D+1={( (pens_live >= limiar_val) & (live_df['horizonte'].to_numpy() == 1) ).sum()}",
        flush=True,
    )

    out = pd.DataFrame(
        {
            "id_ons": live_df["id_ons"].astype(str).str.strip(),
            "data_emissao": live_df["data_emissao"].dt.strftime("%Y-%m-%d"),
            "data_alvo": live_df["data_alvo"].dt.strftime("%Y-%m-%d"),
            "horizonte": live_df["horizonte"].astype(int),
            "prob_houve_corte": np.clip(pr1_h_live, 0.0, 1.0).astype(np.float32),
            "prob_corte_severo_20": np.clip(pens_live, 0.0, 1.0).astype(np.float32),
            "alerta_operacional": (pens_live >= limiar_val).astype(np.int8),
            "mwh_previsto": np.clip(pred_mwh_live, 0.0, None).astype(np.float32),
            "prob_causa_ENE": probs_norm[:, 0].astype(np.float32),
            "prob_causa_CNF": probs_norm[:, 1].astype(np.float32),
            "prob_causa_REL": probs_norm[:, 2].astype(np.float32),
            "y_houve_corte": np.int8(0),
            "y_corte_severo_20": np.int8(0),
            "y_corte_mwh": np.float32(0.0),
            "y_causa_dia": pd.Series([None] * len(live_df), dtype="object"),
            "shap_drivers_json": shap_json,
            "has_observado": np.zeros(len(live_df), dtype=bool),
        }
    )
    return out


def merge_live_into_serving(
    live_df: pd.DataFrame, cad: pd.DataFrame, is_backfill: bool = False
) -> None:
    """Salva o snapshot (se live) e mescla no `data/serving/previsoes_v4.parquet` + `ativos.parquet`."""
    SERVING.mkdir(parents=True, exist_ok=True)
    if not is_backfill:
        live_path = SERVING / "live_forecast_latest.parquet"
        live_df.to_parquet(live_path, index=False, compression="snappy")

    preds_path = SERVING / "previsoes_v4.parquet"
    ativos_path = SERVING / "ativos.parquet"

    if preds_path.exists():
        hist_srv = pd.read_parquet(preds_path)
        if "has_observado" not in hist_srv.columns:
            hist_srv["has_observado"] = True
        live_dates = set(live_df["data_emissao"].unique())
        hist_srv = hist_srv[~hist_srv["data_emissao"].isin(live_dates)].copy()
        combined = pd.concat([hist_srv, live_df], ignore_index=True)
    else:
        combined = live_df.copy()

    combined = combined.sort_values(
        ["data_emissao", "id_ons", "horizonte"], ascending=[True, True, True]
    ).reset_index(drop=True)
    combined.to_parquet(preds_path, index=False, compression="snappy")

    # Garante que ativos.parquet contenha todos os ativos presentes em combined com coords ANEEL SIGA
    active_ids = set(combined["id_ons"].unique())
    cad_clean = cad.dropna(subset=["latitude", "longitude"]).drop_duplicates("id_ons").copy()
    ativos = cad_clean[cad_clean["id_ons"].isin(active_ids)].copy()
    ativos["fonte"] = (
        ativos["fonte"].astype(str).str.strip().str.upper().map(FONTE_DISPLAY).fillna(ativos["fonte"])
    )
    ativos["nome"] = ativos["nom_usina"].fillna(ativos["id_ons"]).astype(str).str.strip()
    ativos["estado"] = ativos["id_estado"].fillna("").astype(str).str.strip()
    ativos["subsistema"] = ativos["id_subsistema"].fillna("").astype(str).str.strip()
    ativos["latitude"] = ativos["latitude"].astype(float).round(6)
    ativos["longitude"] = ativos["longitude"].astype(float).round(6)
    ativos["potencia_mw"] = ativos["potencia_instalada_mw"].fillna(0.0).astype(float).round(2)

    ativos_out = (
        ativos[
            [
                "id_ons",
                "nome",
                "fonte",
                "estado",
                "subsistema",
                "latitude",
                "longitude",
                "potencia_mw",
            ]
        ]
        .sort_values("id_ons")
        .reset_index(drop=True)
    )
    ativos_out.to_parquet(ativos_path, index=False, compression="snappy")

    dates = sorted(combined["data_emissao"].unique().tolist())
    meta_path = SERVING / "metadata.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    meta.update(
        {
            "ultima_atualizacao_live_utc": datetime.now(timezone.utc).isoformat(),
            "data_emissao_ao_vivo": dates[-1],
            "n_ativos": int(len(ativos_out)),
            "n_datas_emissao": int(len(dates)),
            "primeira_data": dates[0],
            "ultima_data": dates[-1],
            "n_linhas": int(len(combined)),
        }
    )
    meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")

    label = "BACKFILL REPLAY" if is_backfill else "PREVISÃO AO VIVO"
    print(f"\n=== {label} MESCLADO COM SUCESSO ===", flush=True)
    print(f"  Data ao vivo: {meta['data_emissao_ao_vivo']}", flush=True)
    print(f"  Total datas:  {len(dates)} ({dates[0]} .. {dates[-1]})", flush=True)
    print(f"  Ativos:       {len(ativos_out)} | Linhas serving: {len(combined):,}", flush=True)


def run_live_pipeline(emission_date_str: str | None = None) -> None:
    if emission_date_str:
        emission_date = pd.Timestamp(emission_date_str).normalize()
    else:
        emission_date = pd.Timestamp.now(tz=TIMEZONE).normalize().tz_localize(None)

    print(f"=== FULLIA ENERGY — PREVISÃO AO VIVO PARA {emission_date.strftime('%Y-%m-%d')} ===", flush=True)
    cad = pd.read_parquet(INTERIM / "ativos_cadastro.parquet")
    cad["id_ons"] = cad["id_ons"].astype(str).str.strip()

    # 1. Histórico ONS atualizado até ontem
    daily_solar = build_updated_daily("SOLAR", emission_date)
    daily_eolica = build_updated_daily("EOLICA", emission_date)

    # 2. Clima ECMWF ao vivo para D+1..D+7
    clima, clima_sub, sub_mw_clim, sin_mw_clim = fetch_live_open_meteo(cad, emission_date)

    # 3. Features + inferência V4 + TreeSHAP para Solar e Eólica
    live_outputs: list[pd.DataFrame] = []
    for fonte, own_d, other_d in (
        ("SOLAR", daily_solar, daily_eolica),
        ("EOLICA", daily_eolica, daily_solar),
    ):
        print(f"\n[{fonte}] Montando features ao vivo e treinando V4 mais recente...", flush=True)
        live_feats = build_live_features_for_source(
            fonte,
            own_d,
            other_d,
            cad,
            clima,
            clima_sub,
            sub_mw_clim,
            sin_mw_clim,
            emission_date,
        )
        hist_df = pd.read_parquet(PROCESSED / f"{fonte.lower()}_horizon_r1.parquet")
        for col in ("data_ult_ons", "data_emissao", "data_alvo"):
            hist_df[col] = pd.to_datetime(hist_df[col])

        preds_live = predict_v4_live(fonte, hist_df, live_feats)
        live_outputs.append(preds_live)

    all_live = pd.concat(live_outputs, ignore_index=True)
    merge_live_into_serving(all_live, cad)


def attach_real_ons_observed(preds_df: pd.DataFrame, daily_df: pd.DataFrame) -> pd.DataFrame:
    """Anexa os rótulos reais observados da ONS para todos os pares (id_ons, data_alvo) já realizados."""
    obs = daily_df[
        ["id_ons", "data", "houve_corte", "corte_severo_20", "corte_mwh", "causa_dia"]
    ].copy()
    obs["id_ons"] = obs["id_ons"].astype(str).str.strip()
    obs["data_alvo"] = pd.to_datetime(obs["data"]).dt.strftime("%Y-%m-%d")
    obs = obs.drop_duplicates(["id_ons", "data_alvo"], keep="last").rename(
        columns={
            "houve_corte": "_obs_houve",
            "corte_severo_20": "_obs_severo",
            "corte_mwh": "_obs_mwh",
            "causa_dia": "_obs_causa",
        }
    )[["id_ons", "data_alvo", "_obs_houve", "_obs_severo", "_obs_mwh", "_obs_causa"]]

    merged = preds_df.merge(obs, on=["id_ons", "data_alvo"], how="left")
    has_obs = merged["_obs_mwh"].notna()

    merged.loc[has_obs, "y_houve_corte"] = merged.loc[has_obs, "_obs_houve"].astype(np.int8)
    merged.loc[has_obs, "y_corte_severo_20"] = merged.loc[has_obs, "_obs_severo"].astype(np.int8)
    merged.loc[has_obs, "y_corte_mwh"] = merged.loc[has_obs, "_obs_mwh"].astype(np.float32)
    merged.loc[has_obs, "y_causa_dia"] = np.where(
        merged.loc[has_obs, "_obs_houve"].astype(int) == 1,
        merged.loc[has_obs, "_obs_causa"].astype(str),
        None,
    )
    merged["has_observado"] = has_obs.to_numpy(dtype=bool)
    return merged.drop(columns=["_obs_houve", "_obs_severo", "_obs_mwh", "_obs_causa"])


def run_backfill_pipeline(start_date_str: str, end_date_str: str) -> None:
    """Preenche intervalo de replay [start_date, end_date] com previsões V4 + observado real da ONS."""
    start_dt = pd.Timestamp(start_date_str).normalize()
    end_dt = pd.Timestamp(end_date_str).normalize()
    emission_dates = list(pd.date_range(start_dt, end_dt, freq="D"))

    print(
        f"=== FULLIA ENERGY — BACKFILL REPLAY V4 ({start_dt.strftime('%Y-%m-%d')} a "
        f"{end_dt.strftime('%Y-%m-%d')} · {len(emission_dates)} datas) ===",
        flush=True,
    )
    cad = pd.read_parquet(INTERIM / "ativos_cadastro.parquet")
    cad["id_ons"] = cad["id_ons"].astype(str).str.strip()

    # 1. Histórico ONS real completo até end_dt (reutiliza arquivos locais já baixados)
    cutoff_ons = end_dt + pd.Timedelta(days=1)
    daily_solar = build_updated_daily("SOLAR", cutoff_ons, reuse_local=True)
    daily_eolica = build_updated_daily("EOLICA", cutoff_ons, reuse_local=True)

    # 2. Clima ECMWF para todas as datas-alvo [start_dt+1 .. end_dt+7]
    clima, clima_sub, sub_mw_clim, sin_mw_clim = fetch_open_meteo_range(
        cad,
        start_dt + pd.Timedelta(days=1),
        end_dt + pd.Timedelta(days=7),
        api_url="https://historical-forecast-api.open-meteo.com/v1/forecast",
    )

    # 3. Embargo estrito: va_cal termina >= 8 dias antes do primeiro data_ult_ons do backfill
    val_cal_max = start_dt - pd.Timedelta(days=9)
    print(f"[EMBARGO] Val_Cal <= {val_cal_max.date()} | Backfill emissões >= {start_dt.date()}", flush=True)

    outputs: list[pd.DataFrame] = []
    for fonte, own_d, other_d in (
        ("SOLAR", daily_solar, daily_eolica),
        ("EOLICA", daily_eolica, daily_solar),
    ):
        print(f"\n[{fonte}] Montando features de {len(emission_dates)} dias e rodando V4...", flush=True)
        bf_feats = build_features_for_emissions(
            fonte,
            own_d,
            other_d,
            cad,
            clima,
            clima_sub,
            sub_mw_clim,
            sin_mw_clim,
            emission_dates,
        )
        hist_df = pd.read_parquet(PROCESSED / f"{fonte.lower()}_horizon_r1.parquet")
        for col in ("data_ult_ons", "data_emissao", "data_alvo"):
            hist_df[col] = pd.to_datetime(hist_df[col])

        preds_bf = predict_v4_live(fonte, hist_df, bf_feats, val_cal_max_date=val_cal_max)
        preds_bf = attach_real_ons_observed(preds_bf, own_d)
        obs_cnt = int(preds_bf["has_observado"].sum())
        print(
            f"  [{fonte}] Observado real ONS anexado: {obs_cnt:,} / {len(preds_bf):,} linhas "
            f"({obs_cnt / max(len(preds_bf), 1) * 100:.1f}%)",
            flush=True,
        )
        outputs.append(preds_bf)

    all_bf = pd.concat(outputs, ignore_index=True)
    merge_live_into_serving(all_bf, cad, is_backfill=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Executa previsão ao vivo V4 ou backfill de replay.")
    parser.add_argument("--date", default=None, help="Data de emissão YYYY-MM-DD (padrão: hoje em Brasília).")
    parser.add_argument("--backfill-start", default=None, help="Início do backfill de replay (YYYY-MM-DD).")
    parser.add_argument("--backfill-end", default=None, help="Fim do backfill de replay (YYYY-MM-DD).")
    args = parser.parse_args()
    if args.backfill_start and args.backfill_end:
        run_backfill_pipeline(args.backfill_start, args.backfill_end)
    else:
        run_live_pipeline(args.date)


if __name__ == "__main__":
    main()
