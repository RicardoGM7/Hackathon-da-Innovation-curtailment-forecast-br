"""
Estudo de Ablação Incremental (Controlado e Sem Vazamento) — Curtailment Solar (D+1 a D+7).

Compara rigorosamente 3 configurações nas MESMAS múltiplas janelas temporais:
  - Config A: Marco Zero (ONS histórico + vizinhança no ponto de conexão + calendário BR)
  - Config B: A + Carga Horária do ONS (ESTRITAMENTE defasada <= data_ult_ons)
  - Config C: B + Clima Previsto Histórico (Open-Meteo ecmwf_ifs025, D+h exato) + Potência Oficial

Avaliação exigida:
1. Walk-Forward em 4 janelas trimestrais (Verão, Outono, Inverno, Primavera — 4 estações!)
   reportando, em CADA janela e na média:
   - PR-AUC
   - Precisão com Recall fixo em 70% (limiar escolhido EXCLUSIVAMENTE na validação do fold!) + FP
   - Brier Score (após Platt Scaling na validação)
   - MAE em MWh/dia (Volume 2 Etapas)
2. Holdout Final de 4 blocos (Treino / Val_ES / Val_Cal / Teste intocado: 08/08 a 23/11/2026)
   com comparação completa incluindo Regressão Logística vs LightGBM (Config C),
   Tarefa 1A (Houve Corte), Tarefa 1B (Corte Severo >=20%), Tarefa 2 (Volume MWh)
   e Tarefa 3 (Causa ENE/CNF/REL), além de SHAP atualizado e figura comparativa.
"""

from __future__ import annotations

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
DATA_PATH = ROOT / "data" / "processed" / "solar_horizon_enriched.parquet"
REPORTS_DIR = ROOT / "reports"
FIG_DIR = REPORTS_DIR / "figures"

SEED = 42

CAT_COLS = ["id_ons", "id_subsistema", "id_estado", "id_pontoconexao", "ult_causa_conhecida"]

# Bloco A: exatamente as mesmas features do Marco Zero v2
NUM_A = [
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

# Bloco B: Carga Horária do ONS estritamente defasada até data_ult_ons
NUM_CARGA = [
    "ult_carga_med_mw", "ult_carga_diurna_med_mw", "ult_carga_diurna_min_mw", "ult_carga_razao_diurna_ponta",
    "carga_med_7d", "carga_med_30d", "carga_diurna_med_7d", "carga_diurna_med_30d", "carga_diurna_min_7d",
    "carga_tendencia_7_30", "carga_diurna_fds_28d", "carga_diurna_util_28d",
    "carga_min_fds_28d", "carga_min_util_28d", "carga_queda_fds_pct",
    "sin_ult_carga_med_mw", "sin_ult_carga_diurna_mw", "sin_ult_carga_diurna_min_mw",
    "sin_carga_diurna_med_7d", "sin_carga_diurna_med_30d",
    "sin_carga_diurna_fds_28d", "sin_carga_diurna_util_28d",
    "carga_diurna_esperada_mw", "carga_min_esperada_mw", "sin_carga_diurna_esperada_mw", "carga_relativa_esperada",
]

# Bloco C: Clima Previsto (ecmwf_ifs025, D+h exato) + Potência Oficial + Interações Oferta/Carga
NUM_CLIMA = [
    "potencia_instalada_mw", "n_usinas_no_conjunto",
    "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
    "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    "sub_rad_prev_kwh", "sub_nuvem_prev_pct", "sub_vento100m_prev_ms", "sub_vento100m_cubo_prev",
    "potencial_solar_proxy_mwh", "razao_sol_carga_sub", "razao_vento_carga_sub", "razao_sol_sin_carga",
]

CONFIGS = {
    "A_ONS_MarcoZero": NUM_A,
    "B_ONS_mais_Carga": NUM_A + NUM_CARGA,
    "C_ONS_Carga_Clima": NUM_A + NUM_CARGA + NUM_CLIMA,
}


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


def calibrate_platt(p_cal: np.ndarray, y_cal: np.ndarray, p_test: np.ndarray):
    eps = 1e-6
    z_cal = logit(np.clip(p_cal, eps, 1 - eps)).reshape(-1, 1)
    z_test = logit(np.clip(p_test, eps, 1 - eps)).reshape(-1, 1)
    lr = LogisticRegression(C=1e4)
    lr.fit(z_cal, y_cal)
    return lr.predict_proba(z_cal)[:, 1], lr.predict_proba(z_test)[:, 1]


def select_thr_recall(y_val: np.ndarray, p_val: np.ndarray, target_recall: float = 0.70) -> float:
    prec, rec, thr = precision_recall_curve(y_val, p_val)
    valid = np.where(rec[:-1] >= target_recall)[0]
    return float(thr[valid[-1]]) if len(valid) > 0 else 0.5


def eval_at_fixed_recall(y_val: np.ndarray, p_val: np.ndarray, y_test: np.ndarray, p_test: np.ndarray, target_recall: float = 0.70) -> dict:
    """
    Reporta:
    1) Métrica operacional (limiar escolhido na VAL para recall >= 70%, aplicado congelado no TESTE)
    2) Precisão interpolada no ponto exato Recall = 70% da curva PR do teste (para comparação pura de ranking
       sem distorção por deslocamento de taxa base entre val e teste!)
    """
    thr = select_thr_recall(y_val, p_val, target_recall=target_recall)
    y_hat = (p_test >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_test, y_hat, labels=[0, 1]).ravel()

    # Precisão exata no Recall = 70% na curva PR do teste (ranking puro)
    prec_c, rec_c, _ = precision_recall_curve(y_test, p_test)
    valid_r = np.where(rec_c >= target_recall)[0]
    prec_at_r70_exact = float(prec_c[valid_r[-1]]) if len(valid_r) > 0 else 0.0

    return {
        "limiar_val": round(thr, 4),
        "prec_oper_r70": round(float(precision_score(y_test, y_hat, zero_division=0)), 4),
        "rec_oper_r70": round(float(recall_score(y_test, y_hat, zero_division=0)), 4),
        "fp_oper_r70": int(fp),
        "prec_exata_r70": round(prec_at_r70_exact, 4),
    }


def fit_eval_fold(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
    num_cols: list[str],
    target_col: str = "y_corte_severo_20",
) -> tuple[dict, lgb.LGBMClassifier, pd.DataFrame]:
    X_tr, X_es, X_cal, X_te = prepare_lgb(num_cols, tr, va_es, va_cal, te)

    # 1. Classificação Binária (Platt em va_cal)
    y_tr, y_es, y_cal, y_te = (
        tr[target_col].to_numpy(int),
        va_es[target_col].to_numpy(int),
        va_cal[target_col].to_numpy(int),
        te[target_col].to_numpy(int),
    )
    clf = lgb.LGBMClassifier(
        objective="binary", n_estimators=1000, learning_rate=0.04, num_leaves=31, min_child_samples=80,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    clf.fit(X_tr, y_tr, eval_set=[(X_es, y_es)], eval_metric="binary_logloss", callbacks=[lgb.early_stopping(50, verbose=False)])
    p_cal_raw = clf.predict_proba(X_cal)[:, 1]
    p_te_raw = clf.predict_proba(X_te)[:, 1]
    p_cal, p_te = calibrate_platt(p_cal_raw, y_cal, p_te_raw)

    r70 = eval_at_fixed_recall(y_cal, p_cal, y_te, p_te, target_recall=0.70)

    # 2. Volume (2 Etapas: P(houve_corte) * E[MWh | corte > 0])
    yh_tr, yh_es, yh_cal = tr["y_houve_corte"].to_numpy(int), va_es["y_houve_corte"].to_numpy(int), va_cal["y_houve_corte"].to_numpy(int)
    clf_h = lgb.LGBMClassifier(
        objective="binary", n_estimators=800, learning_rate=0.04, num_leaves=31, min_child_samples=80,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    clf_h.fit(X_tr, yh_tr, eval_set=[(X_es, yh_es)], eval_metric="binary_logloss", callbacks=[lgb.early_stopping(50, verbose=False)])
    _, p_te_h = calibrate_platt(clf_h.predict_proba(X_cal)[:, 1], yh_cal, clf_h.predict_proba(X_te)[:, 1])

    yv_tr, yv_es, yv_te = tr["y_corte_mwh"].to_numpy(float), va_es["y_corte_mwh"].to_numpy(float), te["y_corte_mwh"].to_numpy(float)
    m_pos_tr, m_pos_es = yv_tr > 0.0, yv_es > 0.0
    reg_pos = lgb.LGBMRegressor(
        objective="regression_l1", n_estimators=800, learning_rate=0.04, num_leaves=31, min_child_samples=60,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    reg_pos.fit(X_tr.iloc[m_pos_tr], yv_tr[m_pos_tr], eval_set=[(X_es.iloc[m_pos_es], yv_es[m_pos_es])], eval_metric="l1", callbacks=[lgb.early_stopping(50, verbose=False)])
    pred_vol = np.clip(p_te_h, 0.0, 1.0) * np.clip(reg_pos.predict(X_te), 0.0, None)

    metrics = {
        "pr_auc": round(float(average_precision_score(y_te, p_te)), 4),
        "brier": round(float(brier_score_loss(y_te, p_te)), 4),
        "pr_auc_houve": round(float(average_precision_score(te["y_houve_corte"].to_numpy(int), p_te_h)), 4),
        "brier_houve": round(float(brier_score_loss(te["y_houve_corte"].to_numpy(int), p_te_h)), 4),
        "mae_mwh": round(float(mean_absolute_error(yv_te, pred_vol)), 2),
        "rmse_mwh": round(float(root_mean_squared_error(yv_te, pred_vol)), 2),
        **r70,
    }
    return metrics, clf, X_te


def run_walk_forward_ablation(df: pd.DataFrame) -> pd.DataFrame:
    """Walk-Forward nas 4 estações (cada fold com Treino / Val_ES / Val_Cal / Teste e embargos de 7d)."""
    print("\n" + "=" * 100)
    print("1. ABLAÇÃO INCREMENTAL EM WALK-FORWARD (4 JANELAS TRIMESTRAIS — CORTE SEVERO >=20% E VOLUME)")
    print("=" * 100)

    emb = pd.Timedelta(days=7)
    folds = [
        ("F1 Verão (Dez/25-Fev/26)", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
        ("F2 Outono (Mar-Mai/26)", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
        ("F3 Inverno (Jun-Ago/26)", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
        ("F4 Primavera (Set-Nov/26)", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
    ]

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

        # Baseline Média 7d no mesmo fold
        y_cal_s, y_te_s = va_cal["y_corte_severo_20"].to_numpy(int), te["y_corte_severo_20"].to_numpy(int)
        p_cal_b, p_te_b = va_cal["taxa_severo_7d"].to_numpy(float), te["taxa_severo_7d"].to_numpy(float)
        r70_b = eval_at_fixed_recall(y_cal_s, p_cal_b, y_te_s, p_te_b, 0.70)
        rows.append(
            {
                "Fold": fname,
                "Config": "0_Baseline_Med7d",
                "PR_AUC": round(float(average_precision_score(y_te_s, p_te_b)), 4),
                "Prec_R70_Exata": r70_b["prec_exata_r70"],
                "Prec_R70_Oper": r70_b["prec_oper_r70"],
                "Rec_Oper": r70_b["rec_oper_r70"],
                "FP_Oper": r70_b["fp_oper_r70"],
                "Brier": round(float(brier_score_loss(y_te_s, np.clip(p_te_b, 0, 1))), 4),
                "MAE_MWh": round(float(mean_absolute_error(te["y_corte_mwh"], te["corte_mwh_med_7d"])), 2),
            }
        )

        for cname, num_cols in CONFIGS.items():
            m, _, _ = fit_eval_fold(tr, va_es, va_cal, te, num_cols)
            rows.append(
                {
                    "Fold": fname,
                    "Config": cname,
                    "PR_AUC": m["pr_auc"],
                    "Prec_R70_Exata": m["prec_exata_r70"],
                    "Prec_R70_Oper": m["prec_oper_r70"],
                    "Rec_Oper": m["rec_oper_r70"],
                    "FP_Oper": m["fp_oper_r70"],
                    "Brier": m["brier"],
                    "MAE_MWh": m["mae_mwh"],
                }
            )

    df_wf = pd.DataFrame(rows)
    print(df_wf.to_string(index=False))

    print("\n--- MÉDIA NOS 4 TRIMESTRES (WALK-FORWARD) ---")
    avg = (
        df_wf.groupby("Config", sort=True)
        .agg(
            PR_AUC_med=("PR_AUC", "mean"),
            Prec_R70_Exata_med=("Prec_R70_Exata", "mean"),
            Prec_R70_Oper_med=("Prec_R70_Oper", "mean"),
            Rec_Oper_med=("Rec_Oper", "mean"),
            FP_Oper_total=("FP_Oper", "sum"),
            Brier_med=("Brier", "mean"),
            MAE_MWh_med=("MAE_MWh", "mean"),
        )
        .round(4)
    )
    print(avg.to_string())
    return df_wf


def run_holdout_ablation(df: pd.DataFrame) -> tuple[dict, lgb.LGBMClassifier, pd.DataFrame]:
    """Holdout final de 4 blocos (MESMO teste de 08/08 a 23/11/2026) + LogReg vs LGBM + Causa + SHAP."""
    print("\n" + "=" * 100)
    print("2. ABLAÇÃO NO HOLDOUT FINAL 4 BLOCOS (Teste: 08/08/2026 a 23/11/2026)")
    print("=" * 100)

    emb = pd.Timedelta(days=7)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all()
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all()
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all()

    holdout_rows = []
    clf_c = None
    X_te_c = None

    for cname, num_cols in CONFIGS.items():
        m, clf, X_te = fit_eval_fold(tr, va_es, va_cal, te, num_cols)
        holdout_rows.append({"Modelo": f"LightGBM ({cname})", **m})
        if cname == "C_ONS_Carga_Clima":
            clf_c, X_te_c = clf, X_te

    # Regressão Logística com TODAS as features (Config C) para ver distanciamento do LightGBM!
    num_c = CONFIGS["C_ONS_Carga_Clima"]
    pre = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), num_c),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    lr_pipe = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=300, C=0.5, random_state=SEED))])
    lr_pipe.fit(tr[num_c + CAT_COLS], tr["y_corte_severo_20"].to_numpy(int))
    p_cal_lr = lr_pipe.predict_proba(va_cal[num_c + CAT_COLS])[:, 1]
    p_te_lr = lr_pipe.predict_proba(te[num_c + CAT_COLS])[:, 1]
    r70_lr = eval_at_fixed_recall(va_cal["y_corte_severo_20"].to_numpy(int), p_cal_lr, te["y_corte_severo_20"].to_numpy(int), p_te_lr, 0.70)
    holdout_rows.append(
        {
            "Modelo": "Regressão Logística (C_ONS_Carga_Clima)",
            "pr_auc": round(float(average_precision_score(te["y_corte_severo_20"], p_te_lr)), 4),
            "brier": round(float(brier_score_loss(te["y_corte_severo_20"], p_te_lr)), 4),
            "pr_auc_houve": None,
            "brier_houve": None,
            "mae_mwh": None,
            "rmse_mwh": None,
            **r70_lr,
        }
    )

    df_ho = pd.DataFrame(holdout_rows)
    print(
        df_ho[
            ["Modelo", "pr_auc", "prec_exata_r70", "prec_oper_r70", "rec_oper_r70", "fp_oper_r70", "brier", "mae_mwh"]
        ].to_string(index=False)
    )

    # Teste de ablação na Tarefa 3 (Causa: ENE / CNF / REL)
    print("\n--- ABLAÇÃO NA TAREFA 3: CAUSA PROVÁVEL (ENE / CNF / REL) ---")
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

    prior_cal = np.clip(np.bincount(y_cal_c, minlength=3) / len(y_cal_c), 1e-4, 1.0)
    age_days = (tr.loc[m_tr, "data_alvo"].max() - tr.loc[m_tr, "data_alvo"]).dt.days.to_numpy(float)
    w_tr_90 = np.power(0.5, age_days / 90.0)
    w_tr_90 /= w_tr_90.mean()
    prior_tr_w = np.array([w_tr_90[y_tr_c == c].sum() for c in range(3)]) / w_tr_90.sum()
    ratio = prior_cal / np.clip(prior_tr_w, 1e-4, 1.0)

    cause_rows = []
    for cname, num_cols in CONFIGS.items():
        X_tr, X_es, _, X_te = prepare_lgb(num_cols, tr, va_es, va_cal, te)
        clf_m = lgb.LGBMClassifier(
            objective="multiclass", num_class=3, n_estimators=800, learning_rate=0.04, num_leaves=31,
            min_child_samples=60, subsample=0.8, subsample_freq=1, colsample_bytree=0.8,
            reg_alpha=1.0, reg_lambda=5.0, random_state=SEED, n_jobs=-1, verbosity=-1,
        )
        clf_m.fit(
            X_tr.iloc[m_tr], y_tr_c, sample_weight=w_tr_90,
            eval_set=[(X_es.iloc[m_es], y_es_c)], eval_metric="multi_logloss",
            callbacks=[lgb.early_stopping(50, verbose=False)],
        )
        p_raw = clf_m.predict_proba(X_te.iloc[m_te])
        p_adj = p_raw * ratio
        p_adj /= p_adj.sum(axis=1, keepdims=True)
        rep_raw = classification_report(y_te_c, p_raw.argmax(axis=1), target_names=classes, output_dict=True, zero_division=0)
        cause_rows.append(
            {
                "Config": cname,
                "LogLoss_Calibrado": round(float(log_loss(y_te_c, p_adj, labels=[0, 1, 2])), 4),
                "LogLoss_Raw": round(float(log_loss(y_te_c, p_raw, labels=[0, 1, 2])), 4),
                "MacroF1_Raw": round(float(rep_raw["macro avg"]["f1-score"]), 4),
                "CNF_F1_Raw": round(float(rep_raw["CNF"]["f1-score"]), 4),
                "REL_F1_Raw": round(float(rep_raw["REL"]["f1-score"]), 4),
            }
        )
    print(pd.DataFrame(cause_rows).to_string(index=False))

    return {"holdout_binary_vol": holdout_rows, "holdout_cause": cause_rows}, clf_c, X_te_c


def plot_ablation_and_shap(df_wf: pd.DataFrame, clf_c: lgb.LGBMClassifier, X_te_c: pd.DataFrame) -> list[dict]:
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"figure.dpi": 140, "axes.grid": True, "grid.alpha": 0.3})

    # Figura 6: Ablação Walk-Forward (PR-AUC, Precisão@Recall70% e MAE MWh)
    fig, axes = plt.subplots(1, 3, figsize=(14.5, 4.6))
    folds = df_wf["Fold"].unique()
    short_f = ["Verão\n(Dez-Fev)", "Outono\n(Mar-Mai)", "Inverno\n(Jun-Ago)", "Primavera\n(Set-Nov)"]
    fx = np.arange(len(folds))

    styles = [
        ("0_Baseline_Med7d", "Baseline 7d", "#94a3b8", "o--"),
        ("A_ONS_MarcoZero", "A: ONS (Marco Zero)", "#2563eb", "s-"),
        ("B_ONS_mais_Carga", "B: + Carga Horária", "#d97706", "^-"),
        ("C_ONS_Carga_Clima", "C: + Clima (ECMWF)", "#16a34a", "D-"),
    ]
    for col, title, ylabel, ax in [
        ("PR_AUC", "PR-AUC (Corte Severo >=20%)", "PR-AUC (maior = melhor)", axes[0]),
        ("Prec_R70_Exata", "Precisão com Recall = 70%", "Precisão @ Recall=70%", axes[1]),
        ("MAE_MWh", "Erro de Volume (MWh/dia)", "MAE em MWh (menor = melhor)", axes[2]),
    ]:
        for cfg, lbl, color, fmt in styles:
            vals = df_wf[df_wf["Config"] == cfg].set_index("Fold").loc[folds, col].to_numpy()
            ax.plot(fx, vals, fmt, color=color, linewidth=2.1, markersize=5.5, label=lbl)
        ax.set_xticks(fx)
        ax.set_xticklabels(short_f)
        ax.set_title(title, fontsize=10.5, fontweight="bold")
        ax.set_ylabel(ylabel)
        ax.legend(fontsize=8)

    fig.suptitle("Estudo de Ablação Incremental nas 4 Estações (Solar D+1 a D+7 | Sem Vazamento)", fontweight="bold")
    fig.tight_layout()
    fig.savefig(FIG_DIR / "06_ablacao_ons_carga_clima.png")
    plt.close(fig)

    # Figura 7: SHAP Top 15 da Config C (ver se Clima e Carga entram no topo!)
    print("\nCalculando SHAP (TreeExplainer) para Config C (ONS + Carga + Clima)...")
    rng = np.random.default_rng(SEED)
    idx = rng.choice(len(X_te_c), size=min(3000, len(X_te_c)), replace=False)
    X_s = X_te_c.iloc[idx]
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
    print("Top 15 features SHAP (Config C):")
    print(top_df.round(4).to_string(index=False))

    # Colorir por grupo (ONS vs Carga vs Clima) para ficar super didático no pitch!
    def feat_color(f: str) -> str:
        if f in NUM_CLIMA:
            return "#16a34a"  # Verde = Clima / Potência
        if f in NUM_CARGA:
            return "#d97706"  # Laranja = Carga Horária
        return "#2563eb"      # Azul = Histórico ONS / Calendário

    fig, ax = plt.subplots(figsize=(10, 5.8))
    top_rev = top_df.iloc[::-1]
    colors = [feat_color(f) for f in top_rev["feature"]]
    ax.barh(top_rev["feature"], top_rev["mean_abs_shap"], color=colors, alpha=0.88)
    ax.set_xlabel("Importância média |SHAP| (impacto no risco de corte severo)")
    ax.set_title("Top 15 Features SHAP — Modelo Completo (Azul=ONS/Calendário | Laranja=Carga | Verde=Clima ECMWF)")
    fig.tight_layout()
    fig.savefig(FIG_DIR / "07_shap_modelo_completo.png")
    plt.close(fig)

    return top_df.round(5).to_dict(orient="records")


def main() -> None:
    df = pd.read_parquet(DATA_PATH)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    df_wf = run_walk_forward_ablation(df)
    ho_res, clf_c, X_te_c = run_holdout_ablation(df)
    top_shap = plot_ablation_and_shap(df_wf, clf_c, X_te_c)

    out_json = REPORTS_DIR / "ablation_solar_summary.json"
    summary = {
        "walk_forward_4_estacoes": df_wf.to_dict(orient="records"),
        "holdout_final": ho_res,
        "shap_top15_config_c": top_shap,
    }
    out_json.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nResumo da ablação salvo em: {out_json}")
    print(f"Figuras 06 e 07 salvas em: {FIG_DIR}")


if __name__ == "__main__":
    main()
