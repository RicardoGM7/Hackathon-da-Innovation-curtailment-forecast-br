"""
Avaliação Final Unificada (100% Solar = 90 ativos | 100% Eólica = 181 ativos).

Executa com rigor anti-vazamento (embargo de 7 dias, split limpo de 4 blocos):
1. Walk-Forward nas 4 estações do ano (Verão, Outono, Inverno, Primavera):
   - 0_Baseline_Med7d
   - A_LGBM_ONS            (Marco Zero ONS + vizinhança + calendário)
   - C_LGBM_ClimaECMWF     (ONS + Clima Previsto ECMWF D+h + Potência Oficial)
   - C_LogReg_ClimaECMWF   (Regressão Logística + Clima ECMWF, Platt em Val_Cal)
   - C_Ensemble_LGBM_LogReg (combinação ótima w*p_lgb + (1-w)*p_lr escolhida
                             EXCLUSIVAMENTE em Val_Cal, nunca no Teste!)
2. Holdout Final de 4 blocos (Teste: 08/08/2026 a 23/11/2026):
   - Tarefa 1A: Houve Corte (> 0 MWh)
   - Tarefa 1B: Corte Severo (>= 20% da geração de referência) — por horizonte D+1..D+7 e por usina
   - Tarefa 2:  Volume em MWh/dia (2 Etapas, volume único em D+1 sem somar 7x)
   - Tarefa 3:  Causa Provável (ENE / CNF / REL) com decaimento temporal 90d + prior Val_Cal
   - SHAP:      Top 15 global + 1 exemplo concreto de explicação individual (usina-dia)
   - Figuras prontas para o pitch em reports/figures/.

Uso:
    python -m src.models.run_final_evaluation --fonte SOLAR
    python -m src.models.run_final_evaluation --fonte EOLICA
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import lightgbm as lgb
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import shap
from scipy.special import logit
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    classification_report,
    confusion_matrix,
    log_loss,
    mean_absolute_error,
    precision_recall_curve,
    precision_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
REPORTS = ROOT / "reports"
FIG_DIR = REPORTS / "figures"

SEED = 42

CAT_COLS = ["id_ons", "id_subsistema", "id_estado", "id_pontoconexao", "ult_causa_conhecida"]

NUM_ONS = [
    "horizonte", "eh_conjunto",
    "ult_houve_corte", "ult_corte_severo_20", "ult_corte_mwh", "ult_frac_corte", "ult_ref_mwh",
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
    "frac_corte_fds_28d", "frac_corte_util_28d", "frac_corte_tipo_dia_28d",
    "alvo_dow", "alvo_eh_fds", "alvo_eh_domingo", "alvo_eh_feriado", "alvo_eh_fds_ou_feriado",
    "alvo_mes", "alvo_mes_sin", "alvo_mes_cos", "alvo_dia_ano_sin", "alvo_dia_ano_cos",
]

NUM_CLIMA = [
    "potencia_instalada_mw", "n_usinas_no_conjunto",
    "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
    "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    "sub_rad_prev_kwh", "sub_nuvem_prev_pct", "sub_vento100m_prev_ms", "sub_vento100m_cubo_prev",
    "potencial_solar_proxy_mwh", "potencial_eolico_proxy", "rad_vs_ref_hist", "vento_vs_ref_hist",
]


def prepare_lgb(num_cols: list[str], *dfs: pd.DataFrame) -> list[pd.DataFrame]:
    feat_cols = num_cols + CAT_COLS
    tr_cats = {col: pd.CategoricalDtype(categories=dfs[0][col].astype(str).unique()) for col in CAT_COLS}
    out = []
    for d in dfs:
        X = d[feat_cols].copy()
        for col, dtype in tr_cats.items():
            s = X[col].astype(str)
            X[col] = s.where(s.isin(dtype.categories), np.nan).astype(dtype)
        out.append(X)
    return out


def calibrate_platt(p_cal: np.ndarray, y_cal: np.ndarray, p_test: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    eps = 1e-6
    z_cal = logit(np.clip(p_cal, eps, 1 - eps)).reshape(-1, 1)
    z_test = logit(np.clip(p_test, eps, 1 - eps)).reshape(-1, 1)
    lr = LogisticRegression(C=1e4)
    lr.fit(z_cal, y_cal)
    return lr.predict_proba(z_cal)[:, 1], lr.predict_proba(z_test)[:, 1]


def eval_binary_probs(y_cal: np.ndarray, p_cal: np.ndarray, y_te: np.ndarray, p_te: np.ndarray, target_recall: float = 0.70) -> dict:
    p_cal = np.clip(p_cal, 0.0, 1.0)
    p_te = np.clip(p_te, 0.0, 1.0)

    prec_v, rec_v, thr_v = precision_recall_curve(y_cal, p_cal)
    valid_v = np.where(rec_v[:-1] >= target_recall)[0]
    thr = float(thr_v[valid_v[-1]]) if len(valid_v) > 0 else 0.5

    y_hat = (p_te >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_te, y_hat, labels=[0, 1]).ravel()

    prec_t, rec_t, _ = precision_recall_curve(y_te, p_te)
    valid_t = np.where(rec_t >= target_recall)[0]
    prec_exact = float(prec_t[valid_t[-1]]) if len(valid_t) > 0 else 0.0

    return {
        "pr_auc": round(float(average_precision_score(y_te, p_te)), 4),
        "brier": round(float(brier_score_loss(y_te, p_te)), 4),
        "prob_med": round(float(p_te.mean()), 4),
        "taxa_real": round(float(y_te.mean()), 4),
        "prec_r70_exata": round(prec_exact, 4),
        "limiar_val": round(thr, 4),
        "prec_oper": round(float(precision_score(y_te, y_hat, zero_division=0)), 4),
        "rec_oper": round(float(recall_score(y_te, y_hat, zero_division=0)), 4),
        "fp_oper": int(fp),
        "fn_oper": int(fn),
    }


def choose_ensemble_weight(y_cal: np.ndarray, p_lgb_cal: np.ndarray, p_lr_cal: np.ndarray) -> float:
    """Escolhe peso w in [0, 1] EXCLUSIVAMENTE em Val_Cal maximizando PR-AUC."""
    best_w, best_ap = 0.5, -1.0
    for w in np.linspace(0.0, 1.0, 21):
        p_mix = w * p_lgb_cal + (1.0 - w) * p_lr_cal
        ap = float(average_precision_score(y_cal, p_mix))
        if ap > best_ap:
            best_ap = ap
            best_w = float(w)
    return round(best_w, 2)


def fit_lgb_bin(X_tr, y_tr, X_es, y_es, X_cal, y_cal, X_te):
    clf = lgb.LGBMClassifier(
        objective="binary", n_estimators=1000, learning_rate=0.04, num_leaves=31, min_child_samples=80,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    clf.fit(X_tr, y_tr, eval_set=[(X_es, y_es)], eval_metric="binary_logloss", callbacks=[lgb.early_stopping(50, verbose=False)])
    p_cal, p_te = calibrate_platt(clf.predict_proba(X_cal)[:, 1], y_cal, clf.predict_proba(X_te)[:, 1])
    return clf, p_cal, p_te


def fit_logreg_bin(num_cols: list[str], tr: pd.DataFrame, y_tr: np.ndarray, va_cal: pd.DataFrame, y_cal: np.ndarray, te: pd.DataFrame):
    pre = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), num_cols),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    pipe = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=200, C=0.5, random_state=SEED))])
    pipe.fit(tr[num_cols + CAT_COLS], y_tr)
    p_cal_raw = pipe.predict_proba(va_cal[num_cols + CAT_COLS])[:, 1]
    p_te_raw = pipe.predict_proba(te[num_cols + CAT_COLS])[:, 1]
    p_cal, p_te = calibrate_platt(p_cal_raw, y_cal, p_te_raw)
    return p_cal, p_te


def fit_volume_2stage(X_tr, X_es, X_te, tr: pd.DataFrame, va_es: pd.DataFrame, te: pd.DataFrame, p_te_houve: np.ndarray) -> tuple[dict, np.ndarray]:
    y_tr, y_es, y_te = tr["y_corte_mwh"].to_numpy(float), va_es["y_corte_mwh"].to_numpy(float), te["y_corte_mwh"].to_numpy(float)
    m_pos_tr, m_pos_es = y_tr > 0.0, y_es > 0.0
    reg = lgb.LGBMRegressor(
        objective="regression_l1", n_estimators=900, learning_rate=0.04, num_leaves=31, min_child_samples=60,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    reg.fit(X_tr.iloc[m_pos_tr], y_tr[m_pos_tr], eval_set=[(X_es.iloc[m_pos_es], y_es[m_pos_es])], eval_metric="l1", callbacks=[lgb.early_stopping(50, verbose=False)])
    pred = np.clip(p_te_houve, 0.0, 1.0) * np.clip(reg.predict(X_te), 0.0, None)
    m_d1 = te["horizonte"].to_numpy() == 1
    err_d1_pct = (pred[m_d1].sum() - y_te[m_d1].sum()) / max(y_te[m_d1].sum(), 1.0) * 100.0
    metrics = {
        "mae_mwh": round(float(mean_absolute_error(y_te, pred)), 2),
        "rmse_mwh": round(float(root_mean_squared_error(y_te, pred)), 2),
        "mwh_real_d1": round(float(y_te[m_d1].sum()), 1),
        "mwh_prev_d1": round(float(pred[m_d1].sum()), 1),
        "erro_d1_pct": round(float(err_d1_pct), 2),
    }
    return metrics, pred


def run_walk_forward(df: pd.DataFrame, fonte: str) -> pd.DataFrame:
    print(f"\n{'='*105}")
    print(f"[{fonte}] 1. WALK-FORWARD NAS 4 ESTAÇÕES (100% ATIVOS | ONS vs CLIMA ECMWF vs ENSEMBLE)")
    print(f"{'='*105}")

    emb = pd.Timedelta(days=7)
    folds = [
        ("F1 Verão (Dez/25-Fev/26)", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
        ("F2 Outono (Mar-Mai/26)", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
        ("F3 Inverno (Jun-Ago/26)", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
        ("F4 Primavera (Set-Nov/26)", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
    ]

    num_all = NUM_ONS + NUM_CLIMA
    rows = []
    for fname, tr_e, es_e, cal_e, te_e in folds:
        tr_end = pd.Timestamp(tr_e)
        es_start, es_end = tr_end + emb + pd.Timedelta(days=1), pd.Timestamp(es_e)
        cal_start, cal_end = es_end + emb + pd.Timedelta(days=1), pd.Timestamp(cal_e)
        te_start, te_end = cal_end + emb + pd.Timedelta(days=1), pd.Timestamp(te_e)

        tr = df[df["data_alvo"] <= tr_end].reset_index(drop=True)
        va_es = df[(df["data_alvo"] >= es_start) & (df["data_alvo"] <= es_end)].reset_index(drop=True)
        va_cal = df[(df["data_alvo"] >= cal_start) & (df["data_alvo"] <= cal_end)].reset_index(drop=True)
        te = df[(df["data_alvo"] >= te_start) & (df["data_alvo"] <= te_end)].reset_index(drop=True)

        assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all()
        assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all()
        assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all()

        y_tr_s, y_es_s, y_cal_s, y_te_s = (
            tr["y_corte_severo_20"].to_numpy(int),
            va_es["y_corte_severo_20"].to_numpy(int),
            va_cal["y_corte_severo_20"].to_numpy(int),
            te["y_corte_severo_20"].to_numpy(int),
        )
        y_tr_h, y_es_h, y_cal_h = (
            tr["y_houve_corte"].to_numpy(int),
            va_es["y_houve_corte"].to_numpy(int),
            va_cal["y_houve_corte"].to_numpy(int),
        )

        # 0. Baseline Média 7d
        m_b = eval_binary_probs(y_cal_s, va_cal["taxa_severo_7d"].to_numpy(float), y_te_s, te["taxa_severo_7d"].to_numpy(float))
        mae_b = round(float(mean_absolute_error(te["y_corte_mwh"], te["corte_mwh_med_7d"])), 2)
        rows.append({"Fold": fname, "Modelo": "0_Baseline_Med7d", "w_LGB": None, **m_b, "mae_mwh": mae_b})

        # A. LightGBM ONS (Marco Zero)
        Xa_tr, Xa_es, Xa_cal, Xa_te = prepare_lgb(NUM_ONS, tr, va_es, va_cal, te)
        _, pa_cal, pa_te = fit_lgb_bin(Xa_tr, y_tr_s, Xa_es, y_es_s, Xa_cal, y_cal_s, Xa_te)
        _, _, pa_h_te = fit_lgb_bin(Xa_tr, y_tr_h, Xa_es, y_es_h, Xa_cal, y_cal_h, Xa_te)
        va_m, _ = fit_volume_2stage(Xa_tr, Xa_es, Xa_te, tr, va_es, te, pa_h_te)
        m_a = eval_binary_probs(y_cal_s, pa_cal, y_te_s, pa_te)
        rows.append({"Fold": fname, "Modelo": "A_LGBM_ONS", "w_LGB": 1.0, **m_a, "mae_mwh": va_m["mae_mwh"]})

        # C. LightGBM + Clima ECMWF
        Xc_tr, Xc_es, Xc_cal, Xc_te = prepare_lgb(num_all, tr, va_es, va_cal, te)
        _, pc_cal, pc_te = fit_lgb_bin(Xc_tr, y_tr_s, Xc_es, y_es_s, Xc_cal, y_cal_s, Xc_te)
        _, _, pc_h_te = fit_lgb_bin(Xc_tr, y_tr_h, Xc_es, y_es_h, Xc_cal, y_cal_h, Xc_te)
        vc_m, _ = fit_volume_2stage(Xc_tr, Xc_es, Xc_te, tr, va_es, te, pc_h_te)
        m_c = eval_binary_probs(y_cal_s, pc_cal, y_te_s, pc_te)
        rows.append({"Fold": fname, "Modelo": "C_LGBM_ClimaECMWF", "w_LGB": 1.0, **m_c, "mae_mwh": vc_m["mae_mwh"]})

        # C. Regressão Logística + Clima ECMWF
        plr_cal, plr_te = fit_logreg_bin(num_all, tr, y_tr_s, va_cal, y_cal_s, te)
        m_lr = eval_binary_probs(y_cal_s, plr_cal, y_te_s, plr_te)
        rows.append({"Fold": fname, "Modelo": "C_LogReg_ClimaECMWF", "w_LGB": 0.0, **m_lr, "mae_mwh": None})

        # C. Ensemble (peso w escolhido EXCLUSIVAMENTE em Val_Cal!)
        w = choose_ensemble_weight(y_cal_s, pc_cal, plr_cal)
        pe_cal = w * pc_cal + (1.0 - w) * plr_cal
        pe_te = w * pc_te + (1.0 - w) * plr_te
        m_e = eval_binary_probs(y_cal_s, pe_cal, y_te_s, pe_te)
        rows.append({"Fold": fname, "Modelo": "C_Ensemble_LGBM_LogReg", "w_LGB": w, **m_e, "mae_mwh": vc_m["mae_mwh"]})

    df_wf = pd.DataFrame(rows)
    cols_show = ["Fold", "Modelo", "w_LGB", "pr_auc", "prec_r70_exata", "prec_oper", "rec_oper", "fp_oper", "brier", "mae_mwh"]
    print(df_wf[cols_show].to_string(index=False))

    avg = (
        df_wf.groupby("Modelo", sort=True)
        .agg(
            PR_AUC_med=("pr_auc", "mean"),
            Prec_R70_Exata_med=("prec_r70_exata", "mean"),
            Prec_Oper_med=("prec_oper", "mean"),
            Rec_Oper_med=("rec_oper", "mean"),
            FP_Oper_total=("fp_oper", "sum"),
            Brier_med=("brier", "mean"),
            MAE_MWh_med=("mae_mwh", "mean"),
        )
        .round(4)
    )
    print(f"\n--- [{fonte}] MÉDIA NOS 4 TRIMESTRES (WALK-FORWARD) ---")
    print(avg.to_string())
    return df_wf


def run_holdout_full(df: pd.DataFrame, fonte: str) -> tuple[dict, lgb.LGBMClassifier, pd.DataFrame, pd.DataFrame]:
    print(f"\n{'='*105}")
    print(f"[{fonte}] 2. HOLDOUT FINAL 4 BLOCOS (Teste: 08/08/2026 a 23/11/2026)")
    print(f"{'='*105}")

    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all()
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all()
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all()

    num_all = NUM_ONS + NUM_CLIMA
    Xa_tr, Xa_es, Xa_cal, Xa_te = prepare_lgb(NUM_ONS, tr, va_es, va_cal, te)
    Xc_tr, Xc_es, Xc_cal, Xc_te = prepare_lgb(num_all, tr, va_es, va_cal, te)

    # Tarefa 1A (Houve Corte > 0) e 1B (Corte Severo >= 20%)
    out_tasks: dict = {}
    clf_sev_c = None
    p_te_houve_c = None
    p_te_sev_ens = None

    for tkey, tcol, b7_col, tlabel in [
        ("houve_corte", "y_houve_corte", "taxa_corte_7d", "Houve Corte (>0 MWh)"),
        ("corte_severo_20", "y_corte_severo_20", "taxa_severo_7d", "Corte Severo (>=20% ref.)"),
    ]:
        y_tr, y_es, y_cal, y_te = (
            tr[tcol].to_numpy(int), va_es[tcol].to_numpy(int), va_cal[tcol].to_numpy(int), te[tcol].to_numpy(int)
        )
        t_rows = []
        t_rows.append({"Modelo": "0_Baseline_Med7d", "w_LGB": None, **eval_binary_probs(y_cal, va_cal[b7_col].to_numpy(float), y_te, te[b7_col].to_numpy(float))})

        _, pa_cal, pa_te = fit_lgb_bin(Xa_tr, y_tr, Xa_es, y_es, Xa_cal, y_cal, Xa_te)
        t_rows.append({"Modelo": "A_LGBM_ONS", "w_LGB": 1.0, **eval_binary_probs(y_cal, pa_cal, y_te, pa_te)})

        clf_c, pc_cal, pc_te = fit_lgb_bin(Xc_tr, y_tr, Xc_es, y_es, Xc_cal, y_cal, Xc_te)
        t_rows.append({"Modelo": "C_LGBM_ClimaECMWF", "w_LGB": 1.0, **eval_binary_probs(y_cal, pc_cal, y_te, pc_te)})

        plr_cal, plr_te = fit_logreg_bin(num_all, tr, y_tr, va_cal, y_cal, te)
        t_rows.append({"Modelo": "C_LogReg_ClimaECMWF", "w_LGB": 0.0, **eval_binary_probs(y_cal, plr_cal, y_te, plr_te)})

        w = choose_ensemble_weight(y_cal, pc_cal, plr_cal)
        pe_cal, pe_te = w * pc_cal + (1.0 - w) * plr_cal, w * pc_te + (1.0 - w) * plr_te
        t_rows.append({"Modelo": "C_Ensemble_LGBM_LogReg", "w_LGB": w, **eval_binary_probs(y_cal, pe_cal, y_te, pe_te)})

        print(f"\n--- [{fonte}] {tlabel} (Taxa real Teste = {y_te.mean()*100:.1f}%) ---")
        print(pd.DataFrame(t_rows)[["Modelo", "w_LGB", "pr_auc", "prec_r70_exata", "prec_oper", "rec_oper", "fp_oper", "brier", "prob_med"]].to_string(index=False))

        # Por horizonte D+1..D+7 (Ensemble)
        by_h = []
        for h in range(1, 8):
            mh = te["horizonte"].to_numpy() == h
            by_h.append(
                {
                    "Horizonte": f"D+{h}",
                    "PR_AUC_Base7d": round(float(average_precision_score(y_te[mh], te[b7_col].to_numpy(float)[mh])), 4),
                    "PR_AUC_Ens": round(float(average_precision_score(y_te[mh], pe_te[mh])), 4),
                    "Brier_Ens": round(float(brier_score_loss(y_te[mh], np.clip(pe_te[mh], 0, 1))), 4),
                }
            )
        out_tasks[tkey] = {"results": t_rows, "by_horizon": by_h}

        if tkey == "houve_corte":
            p_te_houve_a = pa_te
            p_te_houve_c = pe_te
        else:
            clf_sev_c = clf_c
            p_te_sev_ens = pe_te

    # Tarefa 2: Volume MWh
    vol_rows = []
    m_d1 = te["horizonte"].to_numpy() == 1
    y_te_v = te["y_corte_mwh"].to_numpy(float)
    b7_v = te["corte_mwh_med_7d"].to_numpy(float)
    vol_rows.append(
        {
            "Modelo": "0_Baseline_Med7d",
            "mae_mwh": round(float(mean_absolute_error(y_te_v, b7_v)), 2),
            "rmse_mwh": round(float(root_mean_squared_error(y_te_v, b7_v)), 2),
            "mwh_real_d1": round(float(y_te_v[m_d1].sum()), 1),
            "mwh_prev_d1": round(float(b7_v[m_d1].sum()), 1),
            "erro_d1_pct": round(float((b7_v[m_d1].sum() - y_te_v[m_d1].sum()) / y_te_v[m_d1].sum() * 100), 2),
        }
    )
    va_m, _ = fit_volume_2stage(Xa_tr, Xa_es, Xa_te, tr, va_es, te, p_te_houve_a)
    vol_rows.append({"Modelo": "A_LGBM_2Etapas_ONS", **va_m})
    vc_m, pred_vol_c = fit_volume_2stage(Xc_tr, Xc_es, Xc_te, tr, va_es, te, p_te_houve_c)
    vol_rows.append({"Modelo": "C_LGBM_2Etapas_ClimaECMWF", **vc_m})

    print(f"\n--- [{fonte}] Volume Cortado em MWh/dia (Volume real único D+1 = {y_te_v[m_d1].sum()/1e6:.2f} TWh) ---")
    print(pd.DataFrame(vol_rows).to_string(index=False))

    # Tarefa 3: Causa Provável (ENE / CNF / REL)
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}
    m_tr = tr["y_causa_dia"].isin(classes).to_numpy()
    m_es = va_es["y_causa_dia"].isin(classes).to_numpy()
    m_cal = va_cal["y_causa_dia"].isin(classes).to_numpy()
    m_te = te["y_causa_dia"].isin(classes).to_numpy()

    y_tr_c = tr.loc[m_tr, "y_causa_dia"].map(c2i).to_numpy()
    y_es_c = va_es.loc[m_es, "y_causa_dia"].map(c2i).to_numpy()
    y_cal_c = va_cal.loc[m_cal, "y_causa_dia"].map(c2i).to_numpy()
    y_te_c = te.loc[m_te, "y_causa_dia"].map(c2i).to_numpy()

    dist_te = {classes[i]: f"{(y_te_c == i).mean()*100:.1f}%" for i in range(3)}
    prior_cal = np.clip(np.bincount(y_cal_c, minlength=3) / len(y_cal_c), 1e-4, 1.0)
    age_days = (tr.loc[m_tr, "data_alvo"].max() - tr.loc[m_tr, "data_alvo"]).dt.days.to_numpy(float)
    w_tr_90 = np.power(0.5, age_days / 90.0)
    w_tr_90 /= w_tr_90.mean()
    prior_tr_w = np.array([w_tr_90[y_tr_c == c].sum() for c in range(3)]) / w_tr_90.sum()
    ratio = prior_cal / np.clip(prior_tr_w, 1e-4, 1.0)

    b_te = te.loc[m_te, "ult_causa_conhecida"].where(te.loc[m_te, "ult_causa_conhecida"].isin(classes), "ENE").map(c2i).to_numpy()
    rep_b = classification_report(y_te_c, b_te, target_names=classes, output_dict=True, zero_division=0)
    cause_rows = [
        {
            "Modelo": "0_Baseline_UltimaCausa",
            "LogLoss_Cal": None,
            "MacroF1": round(float(rep_b["macro avg"]["f1-score"]), 4),
            "WeightedF1": round(float(rep_b["weighted avg"]["f1-score"]), 4),
            "ENE_F1": round(float(rep_b["ENE"]["f1-score"]), 4),
            "CNF_F1": round(float(rep_b["CNF"]["f1-score"]), 4),
            "REL_F1": round(float(rep_b["REL"]["f1-score"]), 4),
        }
    ]
    cm_c = None
    for lbl, X_tr_m, X_es_m, X_te_m in [
        ("A_LGBM_Causa_ONS (decai 90d)", Xa_tr, Xa_es, Xa_te),
        ("C_LGBM_Causa_ClimaECMWF (decai 90d)", Xc_tr, Xc_es, Xc_te),
    ]:
        clf_m = lgb.LGBMClassifier(
            objective="multiclass", num_class=3, n_estimators=800, learning_rate=0.04, num_leaves=31,
            min_child_samples=60, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
            reg_alpha=1.0, reg_lambda=5.0, random_state=SEED, n_jobs=-1, verbosity=-1,
        )
        clf_m.fit(
            X_tr_m.iloc[m_tr], y_tr_c, sample_weight=w_tr_90,
            eval_set=[(X_es_m.iloc[m_es], y_es_c)], eval_metric="multi_logloss",
            callbacks=[lgb.early_stopping(50, verbose=False)],
        )
        p_raw = clf_m.predict_proba(X_te_m.iloc[m_te])
        p_adj = p_raw * ratio
        p_adj /= p_adj.sum(axis=1, keepdims=True)
        rep = classification_report(y_te_c, p_raw.argmax(axis=1), target_names=classes, output_dict=True, zero_division=0)
        if "Clima" in lbl:
            cm_c = confusion_matrix(y_te_c, p_raw.argmax(axis=1), labels=[0, 1, 2]).tolist()
        cause_rows.append(
            {
                "Modelo": lbl,
                "LogLoss_Cal": round(float(log_loss(y_te_c, p_adj, labels=[0, 1, 2])), 4),
                "MacroF1": round(float(rep["macro avg"]["f1-score"]), 4),
                "WeightedF1": round(float(rep["weighted avg"]["f1-score"]), 4),
                "ENE_F1": round(float(rep["ENE"]["f1-score"]), 4),
                "CNF_F1": round(float(rep["CNF"]["f1-score"]), 4),
                "REL_F1": round(float(rep["REL"]["f1-score"]), 4),
            }
        )

    print(f"\n--- [{fonte}] Causa Provável (Dist. Teste: {dist_te}) ---")
    print(pd.DataFrame(cause_rows).to_string(index=False))

    # Exemplo individual concreto no Teste (alta probabilidade real em D+1) para ilustrar o painel
    te_out = te[["id_ons", "nom_usina", "id_estado", "data_emissao", "data_alvo", "horizonte", "y_corte_severo_20", "y_corte_mwh", "y_causa_dia"]].copy()
    te_out["p_severo_ens"] = p_te_sev_ens
    te_out["mwh_prev"] = pred_vol_c

    return (
        {
            "houve_corte": out_tasks["houve_corte"],
            "corte_severo_20": out_tasks["corte_severo_20"],
            "volume_mwh": vol_rows,
            "causa": {"dist_teste": dist_te, "results": cause_rows, "confusion_matrix_clima": cm_c},
        },
        clf_sev_c,
        Xc_te,
        te_out,
    )


def generate_figures_and_shap(fonte: str, df_wf: pd.DataFrame, clf_c: lgb.LGBMClassifier, X_te: pd.DataFrame, te_out: pd.DataFrame) -> dict:
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"figure.dpi": 140, "axes.grid": True, "grid.alpha": 0.3})

    # Gráfico de Ablação nas 4 estações
    fig, axes = plt.subplots(1, 3, figsize=(15, 4.7))
    f_list = df_wf["Fold"].unique()
    short_f = ["Verão\n(Dez-Fev)", "Outono\n(Mar-Mai)", "Inverno\n(Jun-Ago)", "Primavera\n(Set-Nov)"]
    fx = np.arange(len(f_list))

    styles_cls = [
        ("0_Baseline_Med7d", "Baseline 7d", "#94a3b8", "o--"),
        ("A_LGBM_ONS", "A: LightGBM (ONS)", "#2563eb", "s-"),
        ("C_LGBM_ClimaECMWF", "C: LightGBM (+ECMWF)", "#16a34a", "D-"),
        ("C_Ensemble_LGBM_LogReg", "C: Ensemble (LGBM+LogReg)", "#7c3aed", "^-"),
    ]
    for col, title, ylabel, ax in [
        ("pr_auc", "PR-AUC (Corte Severo >=20%)", "PR-AUC (maior = melhor)", axes[0]),
        ("prec_r70_exata", "Precisão com Recall = 70%", "Precisão @ Recall=70%", axes[1]),
    ]:
        for mname, lbl, color, fmt in styles_cls:
            vals = df_wf[df_wf["Modelo"] == mname].set_index("Fold").loc[f_list, col].to_numpy()
            ax.plot(fx, vals, fmt, color=color, linewidth=2.1, markersize=5.5, label=lbl)
        ax.set_xticks(fx)
        ax.set_xticklabels(short_f)
        ax.set_title(title, fontsize=10.5, fontweight="bold")
        ax.set_ylabel(ylabel)
        ax.legend(fontsize=8)

    for mname, lbl, color, fmt in [
        ("0_Baseline_Med7d", "Baseline 7d", "#94a3b8", "o--"),
        ("A_LGBM_ONS", "A: LightGBM 2 Etapas (ONS)", "#2563eb", "s-"),
        ("C_LGBM_ClimaECMWF", "C: LightGBM 2 Etapas (+ECMWF)", "#16a34a", "D-"),
    ]:
        vals = df_wf[df_wf["Modelo"] == mname].set_index("Fold").loc[f_list, "mae_mwh"].to_numpy()
        axes[2].plot(fx, vals, fmt, color=color, linewidth=2.1, markersize=5.5, label=lbl)
    axes[2].set_xticks(fx)
    axes[2].set_xticklabels(short_f)
    axes[2].set_title("Erro de Volume (MWh/dia)", fontsize=10.5, fontweight="bold")
    axes[2].set_ylabel("MAE MWh (menor = melhor)")
    axes[2].legend(fontsize=8)

    fig.suptitle(f"Ablação 100% {fonte} nas 4 Estações — ONS vs Clima Previsto ECMWF vs Ensemble", fontweight="bold")
    fig.tight_layout()
    fig_abl = "06_ablacao_ons_carga_clima.png" if fonte == "SOLAR" else "08_eolica_ablacao_4_estacoes.png"
    fig.savefig(FIG_DIR / fig_abl)
    plt.close(fig)

    # SHAP global + exemplo individual concreto de 1 alerta real em D+1
    rng = np.random.default_rng(SEED)
    idx = rng.choice(len(X_te), size=min(3000, len(X_te)), replace=False)
    X_s = X_te.iloc[idx]
    explainer = shap.TreeExplainer(clf_c)
    sv = explainer.shap_values(X_s)
    if isinstance(sv, list):
        sv = sv[1]
    elif sv.ndim == 3:
        sv = sv[:, :, 1]

    top_df = (
        pd.DataFrame({"feature": X_s.columns, "mean_abs_shap": np.abs(sv).mean(axis=0)})
        .sort_values("mean_abs_shap", ascending=False)
        .head(15)
    )
    print(f"\n[{fonte}] Top 10 features SHAP (ONS + Clima ECMWF):")
    print(top_df.head(10).round(4).to_string(index=False))

    fig, ax = plt.subplots(figsize=(10, 5.8))
    top_rev = top_df.iloc[::-1]
    colors = ["#16a34a" if f in NUM_CLIMA else "#2563eb" for f in top_rev["feature"]]
    ax.barh(top_rev["feature"], top_rev["mean_abs_shap"], color=colors, alpha=0.88)
    ax.set_xlabel("Importância média |SHAP| (impacto no risco de corte severo)")
    ax.set_title(f"Top 15 Features SHAP — 100% {fonte} (Azul=ONS/Calendário | Verde=Clima ECMWF)")
    fig.tight_layout()
    fig_shap = "07_shap_modelo_completo.png" if fonte == "SOLAR" else "09_eolica_shap_top15.png"
    fig.savefig(FIG_DIR / fig_shap)
    plt.close(fig)

    # Exemplo individual concreto (1 previsão D+1 de alto risco que realmente aconteceu!)
    cand = te_out[(te_out["horizonte"] == 1) & (te_out["y_corte_severo_20"] == 1) & (te_out["p_severo_ens"] >= 0.80)]
    ex_dict = {}
    if len(cand) > 0:
        ex_i = int(cand.sort_values("y_corte_mwh", ascending=False).index[0])
        sv_one = explainer.shap_values(X_te.iloc[[ex_i]])
        if isinstance(sv_one, list):
            sv_one = sv_one[1][0]
        elif sv_one.ndim == 3:
            sv_one = sv_one[0, :, 1]
        else:
            sv_one = sv_one[0]
        contrib = (
            pd.DataFrame({"feature": X_te.columns, "valor": X_te.iloc[ex_i].values, "shap": sv_one})
            .assign(abs_s=lambda d: d["shap"].abs())
            .sort_values("abs_s", ascending=False)
            .head(6)
        )
        row_meta = te_out.loc[ex_i]
        ex_dict = {
            "id_ons": str(row_meta["id_ons"]),
            "nom_usina": str(row_meta["nom_usina"]),
            "estado": str(row_meta["id_estado"]),
            "data_emissao": str(pd.Timestamp(row_meta["data_emissao"]).date()),
            "data_alvo": str(pd.Timestamp(row_meta["data_alvo"]).date()),
            "horizonte": int(row_meta["horizonte"]),
            "prob_severo_prevista": round(float(row_meta["p_severo_ens"]), 3),
            "mwh_previsto": round(float(row_meta["mwh_prev"]), 1),
            "mwh_real": round(float(row_meta["y_corte_mwh"]), 1),
            "causa_real": str(row_meta["y_causa_dia"]),
            "top6_fatores_shap": [
                {"feature": str(r["feature"]), "valor": str(r["valor"]), "impacto_shap": round(float(r["shap"]), 4)}
                for _, r in contrib.iterrows()
            ],
        }
        print(f"\n[{fonte}] Exemplo individual de explicação SHAP (para ilustrar o painel):")
        print(f"  {ex_dict['nom_usina']} ({ex_dict['estado']}) | D+1 para {ex_dict['data_alvo']} | Risco={ex_dict['prob_severo_prevista']*100:.1f}% | Prev={ex_dict['mwh_previsto']} MWh (Real={ex_dict['mwh_real']} MWh, {ex_dict['causa_real']})")
        for item in ex_dict["top6_fatores_shap"]:
            sinal = "+" if item["impacto_shap"] > 0 else ""
            print(f"    {item['feature']:<28} valor={item['valor']:<12} impacto={sinal}{item['impacto_shap']:.3f}")

    return {"shap_top15": top_df.round(5).to_dict(orient="records"), "exemplo_individual_shap": ex_dict}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fonte", required=True, choices=["SOLAR", "EOLICA"])
    args = parser.parse_args()
    fonte = args.fonte

    path = PROCESSED / f"{fonte.lower()}_horizon_final.parquet"
    print(f"Carregando {path}...")
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    df_wf = run_walk_forward(df, fonte)
    ho_res, clf_c, X_te, te_out = run_holdout_full(df, fonte)
    shap_res = generate_figures_and_shap(fonte, df_wf, clf_c, X_te, te_out)

    REPORTS.mkdir(parents=True, exist_ok=True)
    out_json = REPORTS / f"final_{fonte.lower()}_summary.json"
    avg_wf = (
        df_wf.groupby("Modelo", sort=True)
        .agg(
            PR_AUC_med=("pr_auc", "mean"),
            Prec_R70_Exata_med=("prec_r70_exata", "mean"),
            Prec_Oper_med=("prec_oper", "mean"),
            Rec_Oper_med=("rec_oper", "mean"),
            FP_Oper_total=("fp_oper", "sum"),
            Brier_med=("brier", "mean"),
            MAE_MWh_med=("mae_mwh", "mean"),
        )
        .round(4)
        .reset_index()
        .to_dict(orient="records")
    )
    out_json.write_text(
        json.dumps(
            {
                "fonte": fonte,
                "n_ativos": int(df["id_ons"].nunique()),
                "n_linhas": int(len(df)),
                "walk_forward_folds": df_wf.to_dict(orient="records"),
                "walk_forward_media": avg_wf,
                "holdout_final": ho_res,
                **shap_res,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"\n[{fonte}] Relatório final salvo em: {out_json}")


if __name__ == "__main__":
    main()
