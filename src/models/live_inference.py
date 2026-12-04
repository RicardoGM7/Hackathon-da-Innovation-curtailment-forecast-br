"""
Inferência Diária Rápida Sem Re-treino (Modelo V4 Salvo em Disco) — FullIA Energy.

Projetado para hospedagem online (Render / Railway / VPS) com baixo uso de RAM e execução
em ~5 a 10 segundos por dia, sem depender das bases históricas de treino (`data/processed/`):

  1. `--train-bundle`: treina o Ensemble Oficial V4 uma única vez e salva em `data/serving/`:
       - `v4_inference_bundle.joblib` (modelos LightGBM + LogReg + Platt + Volume + Causa OvR)
       - `recent_daily_solar.parquet` e `recent_daily_eolica.parquet` (últimos 150 dias ONS)
       - `ativos_cadastro_min.parquet` (cadastro mínimo com coordenadas ANEEL SIGA e clusters)
  2. Execução diária automática (`run_fast_daily_update`):
       - Baixa os arquivos mais recentes (mês anterior e atual) da ONS (com fallback seguro);
       - Anexa automaticamente o observado real da ONS nos dias anteriores do Replay;
       - Consulta Open-Meteo ECMWF ao vivo para Hoje (`D+0`) até `D+7` (8 dias);
       - Gera previsões + TreeSHAP real com o bundle salvo (~2s, ZERO re-treino);
       - Grava `data/serving/previsoes_v4.parquet` de forma atômica.

Uso:
    python -m src.models.live_inference --train-bundle
    python -m src.models.live_inference --date 2026-12-01 --force
"""

from __future__ import annotations

import argparse
import json
import os
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.special import logit
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from src.features.build_features_solar import FERIADOS_BR
from src.features.build_final_datasets import build_ons_snapshots_clean
from src.models.run_final_evaluation import CAT_COLS, SEED, choose_ensemble_weight, prepare_lgb
from src.models.run_live_forecast import (
    FONTE_DISPLAY,
    INTERIM,
    PROCESSED,
    SERVING,
    TIMEZONE,
    aggregate_ons_files_to_daily,
    attach_real_ons_observed,
    build_updated_daily,
    download_latest_ons_months,
    fetch_open_meteo_range,
)
from src.models.run_round1_ablation import NUM_R1_ALL, decay_weights
from src.models.shap_formatter import extract_top_shap_drivers_json

warnings.filterwarnings("ignore")

BUNDLE_PATH = SERVING / "v4_inference_bundle.joblib"
CAD_MIN_PATH = SERVING / "ativos_cadastro_min.parquet"
RECENT_DAILY_PATHS = {
    "SOLAR": SERVING / "recent_daily_solar.parquet",
    "EOLICA": SERVING / "recent_daily_eolica.parquet",
}
RECENT_KEEP_DAYS = 150
MAX_SERVING_EMISSION_DATES = 120
PLATT_EPS = 1e-6


def _fit_platt(p_cal: np.ndarray, y_cal: np.ndarray) -> tuple[LogisticRegression, np.ndarray]:
    z_cal = logit(np.clip(p_cal, PLATT_EPS, 1.0 - PLATT_EPS)).reshape(-1, 1)
    lr = LogisticRegression(C=1e4)
    lr.fit(z_cal, y_cal)
    return lr, lr.predict_proba(z_cal)[:, 1]


def _apply_platt(calibrator: LogisticRegression, p_raw: np.ndarray) -> np.ndarray:
    z = logit(np.clip(p_raw, PLATT_EPS, 1.0 - PLATT_EPS)).reshape(-1, 1)
    return calibrator.predict_proba(z)[:, 1]


def _fit_lgb_with_calibrator(
    X_tr: pd.DataFrame,
    y_tr: np.ndarray,
    X_es: pd.DataFrame,
    y_es: np.ndarray,
    X_cal: pd.DataFrame,
    y_cal: np.ndarray,
    sample_weight: np.ndarray | None = None,
) -> tuple[lgb.LGBMClassifier, LogisticRegression, np.ndarray]:
    clf = lgb.LGBMClassifier(
        objective="binary",
        n_estimators=1000,
        learning_rate=0.04,
        num_leaves=31,
        min_child_samples=80,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_alpha=1.0,
        reg_lambda=5.0,
        random_state=SEED,
        n_jobs=-1,
        verbosity=-1,
    )
    clf.fit(
        X_tr,
        y_tr,
        sample_weight=sample_weight,
        eval_set=[(X_es, y_es)],
        eval_metric="binary_logloss",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    calibrator, p_cal = _fit_platt(clf.predict_proba(X_cal)[:, 1], y_cal)
    return clf, calibrator, p_cal


def _fit_logreg_with_calibrator(
    num_cols: list[str],
    tr: pd.DataFrame,
    y_tr: np.ndarray,
    va_cal: pd.DataFrame,
    y_cal: np.ndarray,
    sample_weight: np.ndarray | None = None,
) -> tuple[Pipeline, LogisticRegression, np.ndarray]:
    pre = ColumnTransformer(
        transformers=[
            (
                "num",
                Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]),
                num_cols,
            ),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    pipe = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=200, C=0.5, random_state=SEED))])
    fit_kwargs = {"lr__sample_weight": sample_weight} if sample_weight is not None else {}
    pipe.fit(tr[num_cols + CAT_COLS], y_tr, **fit_kwargs)
    calibrator, p_cal = _fit_platt(pipe.predict_proba(va_cal[num_cols + CAT_COLS])[:, 1], y_cal)
    return pipe, calibrator, p_cal


def _choose_threshold_r70(y_cal: np.ndarray, p_cal: np.ndarray) -> float:
    _, rc, th = precision_recall_curve(y_cal, p_cal)
    mask = rc[:-1] >= 0.70
    if mask.any():
        return float(th[mask][-1])
    return 0.5


def _prepare_lgb_from_categories(
    num_cols: list[str], cat_categories: dict[str, list[str]], df: pd.DataFrame
) -> pd.DataFrame:
    feat_cols = num_cols + CAT_COLS
    X = df[feat_cols].copy()
    for col, cats in cat_categories.items():
        dtype = pd.CategoricalDtype(categories=cats)
        s = X[col].astype(str)
        X[col] = s.where(s.isin(dtype.categories), np.nan).astype(dtype)
    return X


def _train_source_bundle(fonte: str, hist_df: pd.DataFrame) -> dict[str, Any]:
    """Treina e empacota todos os artefatos V4 de uma fonte para inferência instantânea."""
    tr = hist_df[hist_df["data_alvo"] <= pd.Timestamp("2026-06-30")].reset_index(drop=True)
    va_es = hist_df[
        (hist_df["data_alvo"] >= pd.Timestamp("2026-07-08"))
        & (hist_df["data_alvo"] <= pd.Timestamp("2026-09-15"))
    ].reset_index(drop=True)
    va_cal = hist_df[hist_df["data_alvo"] >= pd.Timestamp("2026-09-23")].reset_index(drop=True)

    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all(), "Vazamento Treino -> Val_ES"
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all(), "Vazamento Val_ES -> Val_Cal"

    y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
    y_es_s = va_es["y_corte_severo_20"].to_numpy(int)
    y_cal_s = va_cal["y_corte_severo_20"].to_numpy(int)

    y_tr_h = tr["y_houve_corte"].to_numpy(int)
    y_es_h = va_es["y_houve_corte"].to_numpy(int)
    y_cal_h = va_cal["y_houve_corte"].to_numpy(int)

    cat_categories = {col: tr[col].astype(str).unique().tolist() for col in CAT_COLS}
    Xr1_tr, Xr1_es, Xr1_cal = prepare_lgb(NUM_R1_ALL, tr, va_es, va_cal)

    # 1. LightGBM + decaimento ótimo em Val_Cal
    best_hl = None
    best_clf, best_platt, best_pdec_cal = _fit_lgb_with_calibrator(
        Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, None
    )
    best_ap_cal = float(average_precision_score(y_cal_s, best_pdec_cal))

    for hl in (365.0, 180.0, 120.0):
        w_tr = decay_weights(tr["data_alvo"], hl)
        c_tmp, pl_tmp, pc_tmp = _fit_lgb_with_calibrator(
            Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, w_tr
        )
        ap_c = float(average_precision_score(y_cal_s, pc_tmp))
        if ap_c > best_ap_cal:
            best_ap_cal = ap_c
            best_hl = hl
            best_clf, best_platt, best_pdec_cal = c_tmp, pl_tmp, pc_tmp

    # 2. Top-K features ótimo em Val_Cal
    gains = best_clf.booster_.feature_importance(importance_type="gain")
    feat_rank = pd.Series(gains, index=Xr1_tr.columns).sort_values(ascending=False)
    num_rank = [f for f in feat_rank.index if f not in CAT_COLS]

    best_k = len(NUM_R1_ALL)
    best_ap_k = best_ap_cal
    best_pk_cal = best_pdec_cal
    best_num_cols = list(NUM_R1_ALL)
    best_clf_k = best_clf
    best_platt_k = best_platt
    w_tr_best = decay_weights(tr["data_alvo"], best_hl)

    for k in (35, 55):
        cand_num = num_rank[:k]
        Xk_tr, Xk_es, Xk_cal = prepare_lgb(cand_num, tr, va_es, va_cal)
        clf_k, pl_k, pck = _fit_lgb_with_calibrator(
            Xk_tr, y_tr_s, Xk_es, y_es_s, Xk_cal, y_cal_s, w_tr_best
        )
        ap_k = float(average_precision_score(y_cal_s, pck))
        if ap_k > best_ap_k:
            best_ap_k = ap_k
            best_k = k
            best_pk_cal = pck
            best_num_cols = list(cand_num)
            best_clf_k = clf_k
            best_platt_k = pl_k

    # 3. LogReg + Ensemble ótimo em Val_Cal
    best_hl_lr = None
    best_pipe_lr, best_platt_lr, plr_cal_best = _fit_logreg_with_calibrator(
        best_num_cols, tr, y_tr_s, va_cal, y_cal_s, None
    )
    best_ap_lr = float(average_precision_score(y_cal_s, plr_cal_best))
    for hl_lr in (365.0, 180.0):
        pipe_l, pl_l, pc_l = _fit_logreg_with_calibrator(
            best_num_cols, tr, y_tr_s, va_cal, y_cal_s, decay_weights(tr["data_alvo"], hl_lr)
        )
        ap_l = float(average_precision_score(y_cal_s, pc_l))
        if ap_l > best_ap_lr:
            best_ap_lr = ap_l
            best_hl_lr = hl_lr
            best_pipe_lr, best_platt_lr, plr_cal_best = pipe_l, pl_l, pc_l

    w_ens = float(choose_ensemble_weight(y_cal_s, best_pk_cal, plr_cal_best))
    pens_cal = w_ens * best_pk_cal + (1.0 - w_ens) * plr_cal_best
    limiar_val = _choose_threshold_r70(y_cal_s, pens_cal)

    # 4. Volume 2 Etapas (Houve corte + Regressor L1 positivo)
    clf_houve, platt_houve, _ = _fit_lgb_with_calibrator(
        Xr1_tr, y_tr_h, Xr1_es, y_es_h, Xr1_cal, y_cal_h, w_tr_best
    )
    y_tr_mwh = tr["y_corte_mwh"].to_numpy(float)
    y_es_mwh = va_es["y_corte_mwh"].to_numpy(float)
    m_pos_tr, m_pos_es = y_tr_mwh > 0.0, y_es_mwh > 0.0
    w_pos = decay_weights(tr.loc[m_pos_tr, "data_alvo"], best_hl)
    reg_mwh = lgb.LGBMRegressor(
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
    reg_mwh.fit(
        Xr1_tr.iloc[m_pos_tr],
        y_tr_mwh[m_pos_tr],
        sample_weight=w_pos,
        eval_set=[(Xr1_es.iloc[m_pos_es], y_es_mwh[m_pos_es])],
        eval_metric="l1",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )

    # 5. Causa Provável One-vs-Rest (ENE / CNF / REL)
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}

    def filt_c(d: pd.DataFrame) -> pd.DataFrame:
        return d[(d["y_corte_mwh"] > 0) & (d["y_causa_dia"].isin(classes))].reset_index(drop=True)

    tr_c, es_c, cal_c = filt_c(tr), filt_c(va_es), filt_c(va_cal)
    cat_categories_causa = {col: tr_c[col].astype(str).unique().tolist() for col in CAT_COLS}
    y_tr_c = tr_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_es_c = es_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_cal_c = cal_c["y_causa_dia"].map(c2i).to_numpy(int)
    Xc_tr, Xc_es, Xc_cal = prepare_lgb(NUM_R1_ALL, tr_c, es_c, cal_c)
    w90 = decay_weights(tr_c["data_alvo"], 90.0)

    cause_models = []
    for idx in range(3):
        clf_c, pl_c, _ = _fit_lgb_with_calibrator(
            Xc_tr,
            (y_tr_c == idx).astype(int),
            Xc_es,
            (y_es_c == idx).astype(int),
            Xc_cal,
            (y_cal_c == idx).astype(int),
            w90,
        )
        cause_models.append((clf_c, pl_c))

    print(
        f"  [{fonte}] Bundle treinado: w={w_ens:.2f} | K={best_k} | hl={best_hl}/{best_hl_lr} | "
        f"limiar={limiar_val:.3f} | Val_Cal AP={best_ap_k:.4f}",
        flush=True,
    )

    return {
        "fonte": fonte,
        "best_num_cols": best_num_cols,
        "num_all": list(NUM_R1_ALL),
        "cat_categories": cat_categories,
        "clf_severe": best_clf_k,
        "platt_severe_lgb": best_platt_k,
        "pipe_severe_lr": best_pipe_lr,
        "platt_severe_lr": best_platt_lr,
        "w_ens": w_ens,
        "limiar_val": limiar_val,
        "clf_houve": clf_houve,
        "platt_houve": platt_houve,
        "reg_mwh": reg_mwh,
        "cat_categories_causa": cat_categories_causa,
        "cause_models": cause_models,
    }


def train_and_save_bundle() -> None:
    """Treina o bundle V4 uma única vez e salva artefatos leves em `data/serving/` para produção."""
    SERVING.mkdir(parents=True, exist_ok=True)
    print("=== EXPORTANDO BUNDLE DE INFERÊNCIA RÁPIDA V4 (SEM RE-TREINO EM PRODUÇÃO) ===", flush=True)

    sources_bundle: dict[str, Any] = {}
    for fonte in ("SOLAR", "EOLICA"):
        print(f"\n[{fonte}] Carregando histórico de treino oficial...", flush=True)
        hist_df = pd.read_parquet(PROCESSED / f"{fonte.lower()}_horizon_r1.parquet")
        for col in ("data_ult_ons", "data_emissao", "data_alvo"):
            hist_df[col] = pd.to_datetime(hist_df[col])
        sources_bundle[fonte] = _train_source_bundle(fonte, hist_df)

    bundle = {
        "version": "v4-live-bundle-1",
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "sources": sources_bundle,
    }
    tmp_bundle = BUNDLE_PATH.with_suffix(".joblib.tmp")
    joblib.dump(bundle, tmp_bundle, compress=3)
    os.replace(tmp_bundle, BUNDLE_PATH)
    print(
        f"\n[OK] Bundle salvo em {BUNDLE_PATH} ({BUNDLE_PATH.stat().st_size / 1e6:.2f} MB)",
        flush=True,
    )

    # Salva cadastro mínimo com coordenadas ANEEL SIGA e clusters climáticos
    cad = pd.read_parquet(INTERIM / "ativos_cadastro.parquet")
    cad["id_ons"] = cad["id_ons"].astype(str).str.strip()
    keep_cad_cols = [
        c
        for c in (
            "id_ons",
            "nom_usina",
            "fonte",
            "id_estado",
            "id_subsistema",
            "latitude",
            "longitude",
            "potencia_instalada_mw",
            "n_usinas_no_conjunto",
            "cluster_clima_id",
            "lat_cluster",
            "lon_cluster",
        )
        if c in cad.columns
    ]
    cad[keep_cad_cols].to_parquet(CAD_MIN_PATH, index=False, compression="snappy")

    # Salva histórico recente compacto (últimos 150 dias) para produção sem depender de data/interim
    today_brt = pd.Timestamp.now(tz=TIMEZONE).normalize().tz_localize(None)
    cutoff_tomorrow = today_brt + pd.Timedelta(days=1)
    for fonte in ("SOLAR", "EOLICA"):
        daily = build_updated_daily(fonte, cutoff_tomorrow, reuse_local=True)
        min_keep = daily["data"].max() - pd.Timedelta(days=RECENT_KEEP_DAYS)
        recent = daily[daily["data"] >= min_keep].reset_index(drop=True)
        recent.to_parquet(RECENT_DAILY_PATHS[fonte], index=False, compression="snappy")
        print(
            f"  [{fonte}] Base diária compacta salva: {recent['data'].min().date()} -> "
            f"{recent['data'].max().date()} ({len(recent):,} linhas, "
            f"{RECENT_DAILY_PATHS[fonte].stat().st_size / 1e6:.2f} MB)",
            flush=True,
        )


def _update_recent_daily_fast(
    fonte: str, emission_date: pd.Timestamp, skip_download: bool = False
) -> pd.DataFrame:
    """Atualiza `data/serving/recent_daily_{fonte}.parquet` com o mês atual/anterior da ONS."""
    recent_path = RECENT_DAILY_PATHS[fonte]
    if recent_path.exists():
        base_daily = pd.read_parquet(recent_path)
    else:
        base_daily = pd.read_parquet(INTERIM / f"{fonte.lower()}_daily.parquet")
    base_daily["data"] = pd.to_datetime(base_daily["data"])

    live_files: list[Path] = []
    if not skip_download:
        try:
            live_files = download_latest_ons_months(fonte, emission_date)
        except Exception as exc:
            print(f"  [{fonte}] Aviso ONS download ({exc}); usando cache local.", flush=True)

    if not live_files:
        from src.models.run_live_forecast import RAW_LIVE_DIR

        local_dir = RAW_LIVE_DIR / fonte.lower()
        if local_dir.exists():
            live_files = sorted(local_dir.glob("*.parquet"))

    if live_files:
        recent_new = aggregate_ons_files_to_daily(live_files)
        min_new = recent_new["data"].min()
        merged = pd.concat(
            [base_daily[base_daily["data"] < min_new], recent_new],
            ignore_index=True,
        )
    else:
        merged = base_daily.copy()

    merged = (
        merged.drop_duplicates(subset=["id_ons", "data"], keep="last")
        .sort_values(["id_ons", "data"])
        .reset_index(drop=True)
    )
    min_keep = merged["data"].max() - pd.Timedelta(days=RECENT_KEEP_DAYS)
    trimmed = merged[merged["data"] >= min_keep].reset_index(drop=True)
    tmp_path = recent_path.with_suffix(".parquet.tmp")
    trimmed.to_parquet(tmp_path, index=False, compression="snappy")
    os.replace(tmp_path, recent_path)
    return trimmed


def _build_live_8day_features(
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
    """Constrói features V4 para Hoje (horizonte=0) + D+1..D+7 (horizonte=1..7) com zero vazamento."""
    own_past = own_daily[own_daily["data"] < emission_date].copy()
    other_past = other_daily[other_daily["data"] < emission_date].copy()

    snaps = build_ons_snapshots_clean(own_past)

    d60 = own_past[["id_ons", "data", "frac_corte", "corte_severo_20", "corte_mwh"]].sort_values(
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
        other_past.groupby(["id_subsistema", "data"], as_index=False)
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

    max_ons_date = snaps["data_ult_ons"].max()
    latest = (
        snaps.sort_values(["id_ons", "data_ult_ons"])
        .groupby("id_ons", as_index=False)
        .last()
    )
    latest = latest[
        (latest["data_ult_ons"] >= max_ons_date - pd.Timedelta(days=14))
        & (latest["dias_hist_usina"] >= 14)
    ].copy()

    cad_src = cad[cad["fonte"] == fonte][
        ["id_ons", "potencia_instalada_mw", "n_usinas_no_conjunto", "cluster_clima_id"]
    ].drop_duplicates("id_ons")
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

    # Expande para 8 horizontes: 0 (Hoje) + 1..7 (D+1..D+7)
    frames = []
    for h in range(0, 8):
        part = latest.copy()
        part["horizonte_out"] = np.int8(h)
        # Modelo foi treinado com horizonte em 1..7; Hoje (D+0) está a 1 dia de data_ult_ons -> horizonte=1
        part["horizonte"] = np.int8(max(1, h))
        part["data_alvo"] = emission_date + pd.Timedelta(days=h)
        frames.append(part)
    full = pd.concat(frames, ignore_index=True)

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
    assert (full["data_emissao"] <= full["data_alvo"]).all(), "Vazamento data_emissao > data_alvo!"
    assert full["rad_kwh_m2"].notna().all(), f"Nulos em rad_kwh_m2 ({fonte})!"
    assert full["vento100m_med_ms"].notna().all(), f"Nulos em vento100m_med_ms ({fonte})!"

    return full.reset_index(drop=True)


def predict_with_bundle(src_bundle: dict[str, Any], feats_df: pd.DataFrame) -> pd.DataFrame:
    """Executa inferência instantânea (~1s) com o bundle V4 salvo em disco (sem re-treino)."""
    num_all: list[str] = src_bundle["num_all"]
    best_num_cols: list[str] = src_bundle["best_num_cols"]
    cat_categories: dict[str, list[str]] = src_bundle["cat_categories"]

    Xr1 = _prepare_lgb_from_categories(num_all, cat_categories, feats_df)
    Xk = _prepare_lgb_from_categories(best_num_cols, cat_categories, feats_df)

    p_lgb_raw = src_bundle["clf_severe"].predict_proba(Xk)[:, 1]
    p_lgb = _apply_platt(src_bundle["platt_severe_lgb"], p_lgb_raw)

    p_lr_raw = src_bundle["pipe_severe_lr"].predict_proba(feats_df[best_num_cols + CAT_COLS])[:, 1]
    p_lr = _apply_platt(src_bundle["platt_severe_lr"], p_lr_raw)

    w_ens = float(src_bundle["w_ens"])
    limiar_val = float(src_bundle["limiar_val"])
    pens = w_ens * p_lgb + (1.0 - w_ens) * p_lr

    p_houve_raw = src_bundle["clf_houve"].predict_proba(Xr1)[:, 1]
    p_houve = _apply_platt(src_bundle["platt_houve"], p_houve_raw)
    pred_mwh = np.clip(p_houve, 0.0, 1.0) * np.clip(src_bundle["reg_mwh"].predict(Xr1), 0.0, None)

    Xc = _prepare_lgb_from_categories(num_all, src_bundle["cat_categories_causa"], feats_df)
    probs_c = np.zeros((len(feats_df), 3), dtype=float)
    for idx, (clf_c, pl_c) in enumerate(src_bundle["cause_models"]):
        probs_c[:, idx] = _apply_platt(pl_c, clf_c.predict_proba(Xc)[:, 1])
    probs_norm = probs_c / np.clip(probs_c.sum(axis=1, keepdims=True), 1e-9, None)

    shap_json = extract_top_shap_drivers_json(src_bundle["clf_severe"], Xk, feats_df, top_n=4)

    hor_col = "horizonte_out" if "horizonte_out" in feats_df.columns else "horizonte"
    return pd.DataFrame(
        {
            "id_ons": feats_df["id_ons"].astype(str).str.strip(),
            "data_emissao": feats_df["data_emissao"].dt.strftime("%Y-%m-%d"),
            "data_alvo": feats_df["data_alvo"].dt.strftime("%Y-%m-%d"),
            "horizonte": feats_df[hor_col].astype(int),
            "prob_houve_corte": np.clip(p_houve, 0.0, 1.0).astype(np.float32),
            "prob_corte_severo_20": np.clip(pens, 0.0, 1.0).astype(np.float32),
            "alerta_operacional": (pens >= limiar_val).astype(np.int8),
            "mwh_previsto": np.clip(pred_mwh, 0.0, None).astype(np.float32),
            "prob_causa_ENE": probs_norm[:, 0].astype(np.float32),
            "prob_causa_CNF": probs_norm[:, 1].astype(np.float32),
            "prob_causa_REL": probs_norm[:, 2].astype(np.float32),
            "y_houve_corte": np.int8(0),
            "y_corte_severo_20": np.int8(0),
            "y_corte_mwh": np.float32(0.0),
            "y_causa_dia": pd.Series([None] * len(feats_df), dtype="object"),
            "shap_drivers_json": shap_json,
            "has_observado": np.zeros(len(feats_df), dtype=bool),
        }
    )


def _atomic_write_serving(
    new_live_df: pd.DataFrame,
    cad: pd.DataFrame,
    daily_all: pd.DataFrame,
) -> dict[str, Any]:
    """Mescla nova previsão de hoje, atualiza observado real da ONS em dias passados e grava atomicamente."""
    preds_path = SERVING / "previsoes_v4.parquet"
    ativos_path = SERVING / "ativos.parquet"

    if preds_path.exists():
        hist_srv = pd.read_parquet(preds_path)
        if "has_observado" not in hist_srv.columns:
            hist_srv["has_observado"] = True
        live_dates = set(new_live_df["data_emissao"].unique())
        hist_srv = hist_srv[~hist_srv["data_emissao"].isin(live_dates)].copy()

        # Preenche observado real da ONS em qualquer linha histórica ainda sem observado
        missing_obs_mask = ~hist_srv["has_observado"].astype(bool)
        if missing_obs_mask.any() and not daily_all.empty:
            updated_missing = attach_real_ons_observed(hist_srv[missing_obs_mask].copy(), daily_all)
            hist_srv = pd.concat([hist_srv[~missing_obs_mask], updated_missing], ignore_index=True)

        combined = pd.concat([hist_srv, new_live_df], ignore_index=True)
    else:
        combined = new_live_df.copy()

    # Mantém janela móvel fixa das últimas N datas de emissão para limitar disco e RAM em produção
    all_emission_dates = sorted(combined["data_emissao"].unique().tolist())
    if len(all_emission_dates) > MAX_SERVING_EMISSION_DATES:
        keep_dates = set(all_emission_dates[-MAX_SERVING_EMISSION_DATES:])
        combined = combined[combined["data_emissao"].isin(keep_dates)].copy()

    combined = combined.sort_values(
        ["data_emissao", "id_ons", "horizonte"], ascending=[True, True, True]
    ).reset_index(drop=True)

    tmp_preds = preds_path.with_suffix(".parquet.tmp")
    combined.to_parquet(tmp_preds, index=False, compression="snappy")
    os.replace(tmp_preds, preds_path)

    tmp_live = (SERVING / "live_forecast_latest.parquet").with_suffix(".parquet.tmp")
    new_live_df.to_parquet(tmp_live, index=False, compression="snappy")
    os.replace(tmp_live, SERVING / "live_forecast_latest.parquet")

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
    tmp_ativos = ativos_path.with_suffix(".parquet.tmp")
    ativos_out.to_parquet(tmp_ativos, index=False, compression="snappy")
    os.replace(tmp_ativos, ativos_path)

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
            "inclui_hoje_d0": True,
        }
    )
    tmp_meta = meta_path.with_suffix(".json.tmp")
    tmp_meta.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp_meta, meta_path)
    return meta


def needs_daily_update(target_date_str: str | None = None) -> bool:
    """Retorna True se `target_date` (hoje BRT) ainda não estiver com previsão 8d (`horizonte=0`) no serving."""
    preds_path = SERVING / "previsoes_v4.parquet"
    if not preds_path.exists():
        return True
    target_str = (
        pd.Timestamp(target_date_str).strftime("%Y-%m-%d")
        if target_date_str
        else pd.Timestamp.now(tz=TIMEZONE).strftime("%Y-%m-%d")
    )
    df_min = pd.read_parquet(preds_path, columns=["data_emissao", "horizonte"])
    today_rows = df_min[df_min["data_emissao"] == target_str]
    if today_rows.empty:
        return True
    # Verifica se já contém Hoje (horizonte == 0) e D+7 (horizonte == 7)
    horizons = set(today_rows["horizonte"].unique().tolist())
    return not (0 in horizons and 7 in horizons)


def run_fast_daily_update(
    target_date_str: str | None = None,
    force: bool = False,
    skip_ons_download: bool = False,
) -> dict[str, Any] | None:
    """Executa atualização rápida diária (~5-10s, sem re-treino) para Hoje (`D+0`) até `D+7`."""
    if not BUNDLE_PATH.exists():
        raise FileNotFoundError(
            f"Bundle V4 não encontrado em {BUNDLE_PATH}. "
            "Execute primeiro: python -m src.models.live_inference --train-bundle"
        )

    if target_date_str:
        emission_date = pd.Timestamp(target_date_str).normalize()
    else:
        emission_date = pd.Timestamp.now(tz=TIMEZONE).normalize().tz_localize(None)
    emission_str = emission_date.strftime("%Y-%m-%d")

    if not force and not needs_daily_update(emission_str):
        print(f"[AUTO-UPDATE] Base já está atualizada para {emission_str} (Hoje + D+1..D+7).", flush=True)
        return None

    t0 = datetime.now(timezone.utc)
    print(f"=== FULLIA FAST DAILY UPDATE ({emission_str} · Hoje + D+1..D+7, sem re-treino) ===", flush=True)

    bundle = joblib.load(BUNDLE_PATH)
    cad_path = CAD_MIN_PATH if CAD_MIN_PATH.exists() else INTERIM / "ativos_cadastro.parquet"
    cad = pd.read_parquet(cad_path)
    cad["id_ons"] = cad["id_ons"].astype(str).str.strip()

    # 1. Atualiza histórico recente ONS (mês anterior e atual)
    daily_solar = _update_recent_daily_fast("SOLAR", emission_date, skip_download=skip_ons_download)
    daily_eolica = _update_recent_daily_fast("EOLICA", emission_date, skip_download=skip_ons_download)

    # 2. Consulta Open-Meteo ECMWF ao vivo para 8 dias: Hoje (D+0) .. D+7
    clima, clima_sub, sub_mw_clim, sin_mw_clim = fetch_open_meteo_range(
        cad,
        emission_date,
        emission_date + pd.Timedelta(days=7),
    )

    # 3. Features + inferência rápida com o bundle salvo
    outputs: list[pd.DataFrame] = []
    for fonte, own_d, other_d in (
        ("SOLAR", daily_solar, daily_eolica),
        ("EOLICA", daily_eolica, daily_solar),
    ):
        feats = _build_live_8day_features(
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
        preds = predict_with_bundle(bundle["sources"][fonte], feats)
        alerts_today = int(((preds["alerta_operacional"] == 1) & (preds["horizonte"] == 0)).sum())
        print(
            f"  [{fonte}] Inferência rápida OK: {preds['id_ons'].nunique()} ativos x 8 dias | "
            f"alertas Hoje={alerts_today}",
            flush=True,
        )
        outputs.append(preds)

    all_live = pd.concat(outputs, ignore_index=True)
    daily_all = pd.concat([daily_solar, daily_eolica], ignore_index=True)
    meta = _atomic_write_serving(all_live, cad, daily_all)

    elapsed = (datetime.now(timezone.utc) - t0).total_seconds()
    print(
        f"[OK] Atualização rápida concluída em {elapsed:.1f}s | "
        f"Datas: {meta['primeira_data']}..{meta['ultima_data']} ({meta['n_datas_emissao']} datas)",
        flush=True,
    )
    return meta


def main() -> None:
    parser = argparse.ArgumentParser(description="Bundle e inferência diária rápida V4 (Hoje + D+1..D+7).")
    parser.add_argument("--train-bundle", action="store_true", help="Treina e salva o bundle V4 em data/serving/.")
    parser.add_argument("--date", default=None, help="Data de emissão YYYY-MM-DD (padrão: hoje em Brasília).")
    parser.add_argument("--force", action="store_true", help="Força atualização mesmo se hoje já existir.")
    parser.add_argument("--skip-ons-download", action="store_true", help="Reutiliza arquivos ONS já locais.")
    args = parser.parse_args()

    if args.train_bundle:
        train_and_save_bundle()
    run_fast_daily_update(
        target_date_str=args.date,
        force=args.force or args.train_bundle,
        skip_ons_download=args.skip_ons_download,
    )


if __name__ == "__main__":
    main()
