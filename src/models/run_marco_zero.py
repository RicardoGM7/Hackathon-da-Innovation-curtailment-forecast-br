"""
Pipeline de Avaliação Rigorosa (v2 — Pegadinhas Corrigidas) — Curtailment Solar (D+1 a D+7).

Correções implementadas em relação à v1:
1. Fim do "uso triplo" da Validação:
   - Split temporal em 4 blocos com embargos automáticos de (7 + lag_pub) dias:
       * Treino:      <= 2026-01-31
       * Val_ES:      early stopping do LightGBM (2026-02-08+ a 2026-04-30)
       * Val_Cal:     calibração (Platt vs Isotônica) e escolha congelada de limiares (2026-05-08+ a 2026-07-31)
       * Teste Final: 100% intocado (2026-08-08+ a 2026-11-23)
2. Volume em MWh sem inflação 7x:
   - Reporta MWh real vs previsto em D+1 (volume único real do trimestre, ~5,19 TWh),
     além de MAE/RMSE e erro agregado %.
3. Causa Provável (ENE / CNF / REL) com Decaimento Temporal Exponencial:
   - Combate concept drift dando mais peso a meses recentes; half-life escolhido
     em val_cal (nunca no teste).
4. Validação Walk-Forward de 4 folds trimestrais (4 estações do ano).
5. Análise de sensibilidade ao atraso real de publicação do ONS:
   - lag_pub = 0 (Operadora com SCADA em tempo real) vs
   - lag_pub = 2 (Comercializadora/Investidor usando o portal aberto do ONS).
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
from sklearn.calibration import calibration_curve
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    classification_report,
    confusion_matrix,
    f1_score,
    log_loss,
    mean_absolute_error,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    root_mean_squared_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
PROCESSED_DIR = ROOT / "data" / "processed"
DAILY_PATH = ROOT / "data" / "interim" / "solar_daily.parquet"
REPORTS_DIR = ROOT / "reports"
FIG_DIR = REPORTS_DIR / "figures"

SEED = 42

CAT_COLS = ["id_ons", "id_subsistema", "id_estado", "id_pontoconexao", "ult_causa_conhecida"]

NUM_COLS = [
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


def make_four_way_split(df: pd.DataFrame, lag_pub: int) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """
    Divide o dataset em 4 blocos estritamente temporais com embargo automático de (7 + lag_pub) dias,
    garantindo zero sobreposição entre data_alvo de um bloco e data_ult_ons do bloco seguinte.
    """
    embargo = pd.Timedelta(days=7 + lag_pub)
    train_end = pd.Timestamp("2026-01-31")
    val_es_start = train_end + embargo + pd.Timedelta(days=1)
    val_es_end = pd.Timestamp("2026-04-30")
    val_cal_start = val_es_end + embargo + pd.Timedelta(days=1)
    val_cal_end = pd.Timestamp("2026-07-31")
    test_start = val_cal_end + embargo + pd.Timedelta(days=1)

    tr = df[df["data_alvo"] <= train_end].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= val_es_start) & (df["data_alvo"] <= val_es_end)].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= val_cal_start) & (df["data_alvo"] <= val_cal_end)].reset_index(drop=True)
    te = df[df["data_alvo"] >= test_start].reset_index(drop=True)

    # Garantias matemáticas de zero vazamento entre todos os blocos
    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all(), "Vazamento Treino -> Val_ES!"
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all(), "Vazamento Val_ES -> Val_Cal!"
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all(), "Vazamento Val_Cal -> Teste!"

    return tr, va_es, va_cal, te


def prepare_lgb_frames(*dfs: pd.DataFrame) -> list[pd.DataFrame]:
    """Prepara features categóricas usando APENAS categorias vistas no primeiro DataFrame (treino)."""
    feat_cols = NUM_COLS + CAT_COLS
    tr_cats = {col: pd.CategoricalDtype(categories=dfs[0][col].astype(str).unique()) for col in CAT_COLS}
    out = []
    for d in dfs:
        X = d[feat_cols].copy()
        for col, dtype in tr_cats.items():
            s = X[col].astype(str)
            X[col] = s.where(s.isin(dtype.categories), np.nan).astype(dtype)
        out.append(X)
    return out


def time_decay_weights(dates: pd.Series, half_life_days: float | None) -> np.ndarray | None:
    if half_life_days is None:
        return None
    max_d = dates.max()
    age_days = (max_d - dates).dt.days.to_numpy(dtype=float)
    w = np.power(0.5, age_days / half_life_days)
    # Normaliza para média 1.0 (mantém escala dos hiperparâmetros de regularização)
    return w / w.mean()


def select_threshold_for_recall(y_val: np.ndarray, p_val: np.ndarray, target_recall: float = 0.70) -> float:
    prec, rec, thr = precision_recall_curve(y_val, p_val)
    valid = np.where(rec[:-1] >= target_recall)[0]
    if len(valid) == 0:
        return 0.5
    return float(thr[valid[-1]])


def select_threshold_for_precision(y_val: np.ndarray, p_val: np.ndarray, target_precision: float = 0.70) -> float:
    prec, rec, thr = precision_recall_curve(y_val, p_val)
    valid = np.where(prec[:-1] >= target_precision)[0]
    if len(valid) == 0:
        return float(thr[-1]) if len(thr) > 0 else 0.99
    best_i = valid[np.argmax(rec[valid])]
    return float(thr[best_i])


def eval_at_threshold(y_true: np.ndarray, p_pred: np.ndarray, thr: float) -> dict:
    y_hat = (p_pred >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_hat, labels=[0, 1]).ravel()
    return {
        "limiar": round(float(thr), 4),
        "precisao": round(float(precision_score(y_true, y_hat, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_hat, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_hat, zero_division=0)), 4),
        "TN": int(tn),
        "FP": int(fp),
        "FN": int(fn),
        "TP": int(tp),
    }


def eval_binary_model(
    name: str,
    y_cal: np.ndarray,
    p_cal: np.ndarray,
    y_test: np.ndarray,
    p_test: np.ndarray,
    prec_targets: tuple[float, ...],
) -> dict:
    p_cal_c = np.clip(p_cal, 0.0, 1.0)
    p_test_c = np.clip(p_test, 0.0, 1.0)

    res = {
        "modelo": name,
        "pr_auc_val_cal": round(float(average_precision_score(y_cal, p_cal_c)), 4),
        "pr_auc_test": round(float(average_precision_score(y_test, p_test_c)), 4),
        "roc_auc_test": round(float(roc_auc_score(y_test, p_test_c)), 4),
        "brier_val_cal": round(float(brier_score_loss(y_cal, p_cal_c)), 4),
        "brier_test": round(float(brier_score_loss(y_test, p_test_c)), 4),
        "prob_media_test": round(float(p_test_c.mean()), 4),
        "taxa_real_test": round(float(y_test.mean()), 4),
    }

    thr_r70 = select_threshold_for_recall(y_cal, p_cal_c, target_recall=0.70)
    res["recall_fixo_70"] = eval_at_threshold(y_test, p_test_c, thr_r70)

    for pt in prec_targets:
        thr_p = select_threshold_for_precision(y_cal, p_cal_c, target_precision=pt)
        res[f"prec_fixa_{int(pt * 100)}"] = eval_at_threshold(y_test, p_test_c, thr_p)

    return res


def calibrate_platt(p_cal: np.ndarray, y_cal: np.ndarray, p_test: np.ndarray):
    """Calibração Platt (sigmoide no logit): estritamente monotônica, preserva PR-AUC."""
    eps = 1e-6
    z_cal = logit(np.clip(p_cal, eps, 1 - eps)).reshape(-1, 1)
    z_test = logit(np.clip(p_test, eps, 1 - eps)).reshape(-1, 1)
    lr = LogisticRegression(C=1e4)
    lr.fit(z_cal, y_cal)
    return lr.predict_proba(z_cal)[:, 1], lr.predict_proba(z_test)[:, 1]


def calibrate_isotonic(p_cal: np.ndarray, y_cal: np.ndarray, p_test: np.ndarray):
    iso = IsotonicRegression(out_of_bounds="clip")
    iso.fit(p_cal, y_cal)
    return iso.transform(p_cal), iso.transform(p_test)


def train_logreg(tr_df: pd.DataFrame, y_tr: np.ndarray, va_cal_df: pd.DataFrame, te_df: pd.DataFrame):
    pre = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), NUM_COLS),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    clf = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=300, C=0.5, random_state=SEED))])
    clf.fit(tr_df[NUM_COLS + CAT_COLS], y_tr)
    return (
        clf.predict_proba(va_cal_df[NUM_COLS + CAT_COLS])[:, 1],
        clf.predict_proba(te_df[NUM_COLS + CAT_COLS])[:, 1],
    )


def train_lgb_binary(
    X_tr: pd.DataFrame,
    y_tr: np.ndarray,
    X_es: pd.DataFrame,
    y_es: np.ndarray,
    X_cal: pd.DataFrame,
    X_te: pd.DataFrame,
    strategy: str = "natural",
):
    X_fit, y_fit = X_tr, y_tr
    extra_params: dict = {}

    if strategy == "balanced":
        extra_params["class_weight"] = "balanced"
    elif strategy == "undersample":
        rng = np.random.default_rng(SEED)
        idx_0 = np.where(y_tr == 0)[0]
        idx_1 = np.where(y_tr == 1)[0]
        n_min = min(len(idx_0), len(idx_1))
        sel_0 = rng.choice(idx_0, size=n_min, replace=False) if len(idx_0) > n_min else idx_0
        sel_1 = rng.choice(idx_1, size=n_min, replace=False) if len(idx_1) > n_min else idx_1
        sel = np.sort(np.concatenate([sel_0, sel_1]))
        X_fit, y_fit = X_tr.iloc[sel], y_tr[sel]

    model = lgb.LGBMClassifier(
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
        **extra_params,
    )
    model.fit(
        X_fit,
        y_fit,
        eval_set=[(X_es, y_es)],
        eval_metric="binary_logloss",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    return model, model.predict_proba(X_cal)[:, 1], model.predict_proba(X_te)[:, 1]


def run_binary_suite(
    target_col: str,
    target_label: str,
    b_ontem_col: str,
    b_7d_col: str,
    prec_targets: tuple[float, ...],
    tr_df: pd.DataFrame,
    va_es_df: pd.DataFrame,
    va_cal_df: pd.DataFrame,
    te_df: pd.DataFrame,
    X_tr: pd.DataFrame,
    X_es: pd.DataFrame,
    X_cal: pd.DataFrame,
    X_te: pd.DataFrame,
    verbose: bool = True,
):
    y_tr = tr_df[target_col].to_numpy(dtype=int)
    y_es = va_es_df[target_col].to_numpy(dtype=int)
    y_cal = va_cal_df[target_col].to_numpy(dtype=int)
    y_te = te_df[target_col].to_numpy(dtype=int)

    results = []
    preds_test: dict[str, np.ndarray] = {}

    # 1 & 2. Baselines
    p_cal_ont, p_te_ont = va_cal_df[b_ontem_col].to_numpy(float), te_df[b_ontem_col].to_numpy(float)
    results.append(eval_binary_model("Baseline: Igual a ontem", y_cal, p_cal_ont, y_te, p_te_ont, prec_targets))
    preds_test["Baseline: Igual a ontem"] = p_te_ont

    p_cal_7d, p_te_7d = va_cal_df[b_7d_col].to_numpy(float), te_df[b_7d_col].to_numpy(float)
    results.append(eval_binary_model("Baseline: Média 7 dias", y_cal, p_cal_7d, y_te, p_te_7d, prec_targets))
    preds_test["Baseline: Média 7 dias"] = p_te_7d

    # 3. Regressão Logística
    p_cal_lr, p_te_lr = train_logreg(tr_df, y_tr, va_cal_df, te_df)
    results.append(eval_binary_model("Regressão Logística", y_cal, p_cal_lr, y_te, p_te_lr, prec_targets))
    preds_test["Regressão Logística"] = p_te_lr

    # 4. LightGBM Natural
    lgb_nat, p_cal_nat, p_te_nat = train_lgb_binary(X_tr, y_tr, X_es, y_es, X_cal, X_te, strategy="natural")
    results.append(eval_binary_model("LightGBM (natural)", y_cal, p_cal_nat, y_te, p_te_nat, prec_targets))
    preds_test["LightGBM (natural)"] = p_te_nat

    # 5. LightGBM Peso Classe
    _, p_cal_bal, p_te_bal = train_lgb_binary(X_tr, y_tr, X_es, y_es, X_cal, X_te, strategy="balanced")
    results.append(eval_binary_model("LightGBM (peso classe)", y_cal, p_cal_bal, y_te, p_te_bal, prec_targets))
    preds_test["LightGBM (peso classe)"] = p_te_bal

    # 6. LightGBM Subamostragem
    _, p_cal_und, p_te_und = train_lgb_binary(X_tr, y_tr, X_es, y_es, X_cal, X_te, strategy="undersample")
    results.append(eval_binary_model("LightGBM (subamostragem)", y_cal, p_cal_und, y_te, p_te_und, prec_targets))
    preds_test["LightGBM (subamostragem)"] = p_te_und

    # 7. LightGBM Calibrado — Platt Scaling (ajustado em val_cal, preserva PR-AUC!)
    p_cal_platt, p_te_platt = calibrate_platt(p_cal_nat, y_cal, p_te_nat)
    results.append(eval_binary_model("LightGBM (Platt val_cal)", y_cal, p_cal_platt, y_te, p_te_platt, prec_targets))
    preds_test["LightGBM (Platt val_cal)"] = p_te_platt

    # 8. LightGBM Calibrado — Isotônica (ajustada em val_cal)
    p_cal_iso, p_te_iso = calibrate_isotonic(p_cal_nat, y_cal, p_te_nat)
    results.append(eval_binary_model("LightGBM (Isotônica val_cal)", y_cal, p_cal_iso, y_te, p_te_iso, prec_targets))
    preds_test["LightGBM (Isotônica val_cal)"] = p_te_iso

    p_key = f"prec_fixa_{int(prec_targets[0] * 100)}"
    if verbose:
        print("\n" + "=" * 92)
        print(f"TAREFA 1 — {target_label} ({target_col})")
        print(
            f"Taxa pos — Treino: {y_tr.mean()*100:.1f}% | Val_ES: {y_es.mean()*100:.1f}% | "
            f"Val_Cal: {y_cal.mean()*100:.1f}% | Teste: {y_te.mean()*100:.1f}%"
        )
        print("=" * 92)
        rows = []
        for r in results:
            r70, pf = r["recall_fixo_70"], r[p_key]
            rows.append(
                {
                    "Modelo": r["modelo"],
                    "PR-AUC": r["pr_auc_test"],
                    "Brier": r["brier_test"],
                    "ProbMed": r["prob_media_test"],
                    "R70_Prec": r70["precisao"],
                    "R70_Rec": r70["recall"],
                    "R70_FP": r70["FP"],
                    f"P{int(prec_targets[0]*100)}_Prec": pf["precisao"],
                    f"P{int(prec_targets[0]*100)}_Rec": pf["recall"],
                    f"P{int(prec_targets[0]*100)}_FP": pf["FP"],
                }
            )
        print(pd.DataFrame(rows).to_string(index=False))

    # Segmentação por horizonte (usando Platt calibrado)
    thr_use = results[6][p_key]["limiar"]
    seg_h = []
    for h in range(1, 8):
        m = te_df["horizonte"].to_numpy() == h
        yh, ph_lgb, ph_b7 = y_te[m], p_te_platt[m], p_te_7d[m]
        ev = eval_at_threshold(yh, ph_lgb, thr_use)
        seg_h.append(
            {
                "Horizonte": f"D+{h}",
                "PR_AUC_Base7d": round(float(average_precision_score(yh, ph_b7)), 4),
                "PR_AUC_LGB": round(float(average_precision_score(yh, ph_lgb)), 4),
                "Brier_Base7d": round(float(brier_score_loss(yh, np.clip(ph_b7, 0, 1))), 4),
                "Brier_LGB": round(float(brier_score_loss(yh, np.clip(ph_lgb, 0, 1))), 4),
                "Prec_LGB": ev["precisao"],
                "Rec_LGB": ev["recall"],
                "FP_LGB": ev["FP"],
            }
        )

    # Por usina
    plant_rows = []
    tmp = pd.DataFrame({"id_ons": te_df["id_ons"].values, "y": y_te, "p": p_te_platt})
    for uid, grp in tmp.groupby("id_ons"):
        n_pos = int(grp["y"].sum())
        n_neg = len(grp) - n_pos
        pr_u = float(average_precision_score(grp["y"], grp["p"])) if (n_pos > 0 and n_neg > 0) else np.nan
        plant_rows.append({"id_ons": uid, "pr_auc": pr_u, "brier": float(brier_score_loss(grp["y"], grp["p"]))})
    df_plant = pd.DataFrame(plant_rows)
    valid_pr = df_plant["pr_auc"].dropna()

    return {
        "results": results,
        "by_horizon": seg_h,
        "plant_summary": {
            "n_usinas": int(len(df_plant)),
            "pr_auc_mediana": round(float(valid_pr.median()), 4),
            "pr_auc_p25": round(float(valid_pr.quantile(0.25)), 4),
            "pr_auc_p75": round(float(valid_pr.quantile(0.75)), 4),
            "brier_mediana": round(float(df_plant["brier"].median()), 4),
        },
        "lgb_model": lgb_nat,
        "preds_test": preds_test,
        "p_test_platt": p_te_platt,
    }


def run_volume_suite(
    tr_df: pd.DataFrame,
    va_es_df: pd.DataFrame,
    te_df: pd.DataFrame,
    X_tr: pd.DataFrame,
    X_es: pd.DataFrame,
    X_te: pd.DataFrame,
    p_te_houve_platt: np.ndarray,
    verbose: bool = True,
):
    y_tr = tr_df["y_corte_mwh"].to_numpy(float)
    y_es = va_es_df["y_corte_mwh"].to_numpy(float)
    y_te = te_df["y_corte_mwh"].to_numpy(float)
    m_d1 = te_df["horizonte"].to_numpy() == 1

    def eval_reg(name: str, y_hat: np.ndarray) -> dict:
        y_hat = np.clip(y_hat, 0.0, None)
        err_total_pct = (y_hat.sum() - y_te.sum()) / y_te.sum() * 100.0
        err_d1_pct = (y_hat[m_d1].sum() - y_te[m_d1].sum()) / y_te[m_d1].sum() * 100.0
        return {
            "modelo": name,
            "mae_mwh": round(float(mean_absolute_error(y_te, y_hat)), 2),
            "rmse_mwh": round(float(root_mean_squared_error(y_te, y_hat)), 2),
            "mwh_real_d1": round(float(y_te[m_d1].sum()), 1),
            "mwh_prev_d1": round(float(y_hat[m_d1].sum()), 1),
            "erro_d1_pct": round(float(err_d1_pct), 2),
            "erro_medio_7h_pct": round(float(err_total_pct), 2),
        }

    pred_ont = te_df["ult_corte_mwh"].to_numpy(float)
    pred_7d = te_df["corte_mwh_med_7d"].to_numpy(float)

    lgb_tw = lgb.LGBMRegressor(
        objective="tweedie", tweedie_variance_power=1.3,
        n_estimators=1000, learning_rate=0.04, num_leaves=31, min_child_samples=80,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    lgb_tw.fit(X_tr, y_tr, eval_set=[(X_es, y_es)], eval_metric="l1", callbacks=[lgb.early_stopping(50, verbose=False)])
    pred_tw = np.clip(lgb_tw.predict(X_te), 0.0, None)

    m_pos_tr, m_pos_es = y_tr > 0.0, y_es > 0.0
    lgb_pos = lgb.LGBMRegressor(
        objective="regression_l1",
        n_estimators=1000, learning_rate=0.04, num_leaves=31, min_child_samples=60,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    lgb_pos.fit(
        X_tr.iloc[m_pos_tr], y_tr[m_pos_tr],
        eval_set=[(X_es.iloc[m_pos_es], y_es[m_pos_es])],
        eval_metric="l1",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    pred_2stage = np.clip(p_te_houve_platt, 0.0, 1.0) * np.clip(lgb_pos.predict(X_te), 0.0, None)

    results = [
        eval_reg("Baseline: Igual a ontem", pred_ont),
        eval_reg("Baseline: Média 7 dias", pred_7d),
        eval_reg("LightGBM (Tweedie p=1.3)", pred_tw),
        eval_reg("LightGBM (2 Etapas: P x Vol|corte)", pred_2stage),
    ]

    by_h = []
    for h in range(1, 8):
        m = te_df["horizonte"].to_numpy() == h
        by_h.append(
            {
                "Horizonte": f"D+{h}",
                "MAE_Ontem": round(float(mean_absolute_error(y_te[m], pred_ont[m])), 2),
                "MAE_Med7d": round(float(mean_absolute_error(y_te[m], pred_7d[m])), 2),
                "MAE_Tweedie": round(float(mean_absolute_error(y_te[m], pred_tw[m])), 2),
                "MAE_2Etapas": round(float(mean_absolute_error(y_te[m], pred_2stage[m])), 2),
            }
        )

    if verbose:
        print("\n" + "=" * 92)
        print("TAREFA 2 — VOLUME CORTADO EM MWh/DIA (MWh real único no período em D+1, sem somar 7x)")
        print("=" * 92)
        print(pd.DataFrame(results).to_string(index=False))

    return {"results": results, "by_horizon": by_h}


def run_cause_suite(
    tr_df: pd.DataFrame,
    va_es_df: pd.DataFrame,
    va_cal_df: pd.DataFrame,
    te_df: pd.DataFrame,
    X_tr: pd.DataFrame,
    X_es: pd.DataFrame,
    X_cal: pd.DataFrame,
    X_te: pd.DataFrame,
    verbose: bool = True,
):
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}

    m_tr = tr_df["y_causa_dia"].isin(classes).to_numpy()
    m_es = va_es_df["y_causa_dia"].isin(classes).to_numpy()
    m_cal = va_cal_df["y_causa_dia"].isin(classes).to_numpy()
    m_te = te_df["y_causa_dia"].isin(classes).to_numpy()

    y_tr = tr_df.loc[m_tr, "y_causa_dia"].map(c2i).to_numpy()
    y_es = va_es_df.loc[m_es, "y_causa_dia"].map(c2i).to_numpy()
    y_cal = va_cal_df.loc[m_cal, "y_causa_dia"].map(c2i).to_numpy()
    y_te = te_df.loc[m_te, "y_causa_dia"].map(c2i).to_numpy()

    # Para treinar o modelo de causa com histórico mais recente disponível antes de val_cal,
    # usamos tr + va_es para treino? NÃO — mantemos tr estrito para early stopping em va_es,
    # e testamos decaimento temporal (half-life) + reajuste de prior bayesiano em val_cal!
    def summarize(label: str, y_hat_cal: np.ndarray, y_hat_te: np.ndarray, probs_te: np.ndarray | None) -> dict:
        rep_te = classification_report(y_te, y_hat_te, target_names=classes, output_dict=True, zero_division=0)
        rep_cal = classification_report(y_cal, y_hat_cal, target_names=classes, output_dict=True, zero_division=0)
        return {
            "modelo": label,
            "macro_f1_val_cal": round(float(rep_cal["macro avg"]["f1-score"]), 4),
            "macro_f1_test": round(float(rep_te["macro avg"]["f1-score"]), 4),
            "weighted_f1_test": round(float(rep_te["weighted avg"]["f1-score"]), 4),
            "log_loss_test": round(float(log_loss(y_te, probs_te, labels=[0, 1, 2])), 4) if probs_te is not None else None,
            "ENE_f1": round(float(rep_te["ENE"]["f1-score"]), 4),
            "CNF_f1": round(float(rep_te["CNF"]["f1-score"]), 4),
            "REL_f1": round(float(rep_te["REL"]["f1-score"]), 4),
            "REL_prec": round(float(rep_te["REL"]["precision"]), 4),
            "REL_rec": round(float(rep_te["REL"]["recall"]), 4),
        }

    # Baseline: última causa conhecida
    b_cal = va_cal_df.loc[m_cal, "ult_causa_conhecida"].where(va_cal_df.loc[m_cal, "ult_causa_conhecida"].isin(classes), "ENE").map(c2i).to_numpy()
    b_te = te_df.loc[m_te, "ult_causa_conhecida"].where(te_df.loc[m_te, "ult_causa_conhecida"].isin(classes), "ENE").map(c2i).to_numpy()

    results = [summarize("Baseline: Última causa", b_cal, b_te, None)]

    # Combina tr + va_es para testar decaimento temporal com early stopping? Melhor: treina em tr, ES em va_es,
    # e também testa re-treino com decaimento incluindo tr+va_es (número de árvores fixado pelo melhor ES)
    # para capturar a mudança de regime de mar-abr/2026 sem tocar em val_cal nem test!
    best_cm = None
    best_val_f1 = -1.0
    best_label = ""

    # Prior real no bloco mais recente antes do teste (val_cal) para ajuste de prior shift (Saerens et al.)
    prior_cal = np.bincount(y_cal, minlength=3) / len(y_cal)
    prior_cal = np.clip(prior_cal, 1e-4, 1.0)

    for hl in (None, 180, 90, 45):
        w_tr = time_decay_weights(tr_df.loc[m_tr, "data_alvo"], hl)
        clf = lgb.LGBMClassifier(
            objective="multiclass", num_class=3,
            n_estimators=800, learning_rate=0.04, num_leaves=31, min_child_samples=60,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
            random_state=SEED, n_jobs=-1, verbosity=-1,
        )
        clf.fit(
            X_tr.iloc[m_tr], y_tr,
            sample_weight=w_tr,
            eval_set=[(X_es.iloc[m_es], y_es)],
            eval_metric="multi_logloss",
            callbacks=[lgb.early_stopping(50, verbose=False)],
        )
        p_cal = clf.predict_proba(X_cal.iloc[m_cal])
        p_te = clf.predict_proba(X_te.iloc[m_te])

        lbl = f"LGBM (sem decaimento)" if hl is None else f"LGBM (decaimento {hl}d)"
        row = summarize(lbl, p_cal.argmax(axis=1), p_te.argmax(axis=1), p_te)
        results.append(row)

        # Ajuste bayesiano de prior shift usando APENAS a razão (prior_val_cal / prior_treino_efetivo)
        if w_tr is None:
            prior_tr = np.bincount(y_tr, minlength=3) / len(y_tr)
        else:
            prior_tr = np.array([w_tr[y_tr == c].sum() for c in range(3)]) / w_tr.sum()
        ratio = prior_cal / np.clip(prior_tr, 1e-4, 1.0)

        p_cal_adj = p_cal * ratio
        p_cal_adj /= p_cal_adj.sum(axis=1, keepdims=True)
        p_te_adj = p_te * ratio
        p_te_adj /= p_te_adj.sum(axis=1, keepdims=True)

        lbl_adj = f"{lbl} + prior val_cal"
        row_adj = summarize(lbl_adj, p_cal_adj.argmax(axis=1), p_te_adj.argmax(axis=1), p_te_adj)
        results.append(row_adj)

        if row_adj["macro_f1_val_cal"] > best_val_f1:
            best_val_f1 = row_adj["macro_f1_val_cal"]
            best_cm = confusion_matrix(y_te, p_te_adj.argmax(axis=1), labels=[0, 1, 2]).tolist()
            best_label = lbl_adj

    # Também testa o melhor half-life incluindo va_es no treino final (até 30/04/2026) com n_estimators fixo
    # (mantendo val_cal 100% intocado para seleção e prior, e teste 100% intocado!)
    tr_plus = pd.concat([tr_df.loc[m_tr], va_es_df.loc[m_es]], ignore_index=True)
    X_tr_plus = pd.concat([X_tr.iloc[m_tr], X_es.iloc[m_es]], ignore_index=True)
    y_tr_plus = np.concatenate([y_tr, y_es])
    w_plus = time_decay_weights(tr_plus["data_alvo"], 60)
    clf_recent = lgb.LGBMClassifier(
        objective="multiclass", num_class=3,
        n_estimators=220, learning_rate=0.04, num_leaves=31, min_child_samples=60,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    clf_recent.fit(X_tr_plus, y_tr_plus, sample_weight=w_plus)
    p_cal_r = clf_recent.predict_proba(X_cal.iloc[m_cal])
    p_te_r = clf_recent.predict_proba(X_te.iloc[m_te])
    prior_tr_p = np.array([w_plus[y_tr_plus == c].sum() for c in range(3)]) / w_plus.sum()
    ratio_p = prior_cal / np.clip(prior_tr_p, 1e-4, 1.0)
    p_cal_r_adj = (p_cal_r * ratio_p)
    p_cal_r_adj /= p_cal_r_adj.sum(axis=1, keepdims=True)
    p_te_r_adj = (p_te_r * ratio_p)
    p_te_r_adj /= p_te_r_adj.sum(axis=1, keepdims=True)

    row_rec = summarize("LGBM (tr+val_es, decai 60d + prior)", p_cal_r_adj.argmax(axis=1), p_te_r_adj.argmax(axis=1), p_te_r_adj)
    results.append(row_rec)
    if row_rec["macro_f1_val_cal"] > best_val_f1:
        best_val_f1 = row_rec["macro_f1_val_cal"]
        best_cm = confusion_matrix(y_te, p_te_r_adj.argmax(axis=1), labels=[0, 1, 2]).tolist()
        best_label = row_rec["modelo"]

    if verbose:
        print("\n" + "=" * 92)
        print("TAREFA 3 — CAUSA PROVÁVEL (ENE / CNF / REL) COM DECAIMENTO TEMPORAL + PRIOR VAL_CAL")
        print("=" * 92)
        print(pd.DataFrame(results).to_string(index=False))
        print(f"\nMelhor modelo escolhido em val_cal: {best_label}")
        print(pd.DataFrame(best_cm, index=[f"Real_{c}" for c in classes], columns=[f"Prev_{c}" for c in classes]))

    return {
        "results": results,
        "best_by_val_cal": best_label,
        "confusion_matrix_best": {"classes": classes, "matrix": best_cm},
    }


def run_walk_forward(df: pd.DataFrame, lag_pub: int = 0) -> list[dict]:
    """Validação Walk-Forward em 4 trimestres cobrindo todas as estações (dez/25 a nov/26)."""
    print("\n" + "=" * 92)
    print(f"VALIDAÇÃO WALK-FORWARD (4 FOLDS TRIMESTRAIS | lag_pub={lag_pub})")
    print("=" * 92)

    emb = pd.Timedelta(days=7 + lag_pub)
    folds_spec = [
        ("Fold 1 (Verão: Dez/25–Fev/26)", "2025-08-31", "2025-11-30", "2026-02-28"),
        ("Fold 2 (Outono: Mar–Mai/26)", "2025-11-30", "2026-02-28", "2026-05-31"),
        ("Fold 3 (Inverno: Jun–Ago/26)", "2026-02-28", "2026-05-31", "2026-08-31"),
        ("Fold 4 (Primavera: Set–Nov/26)", "2026-05-31", "2026-08-31", "2026-11-23"),
    ]

    wf_rows = []
    for name, tr_end_s, val_end_s, te_end_s in folds_spec:
        tr_end = pd.Timestamp(tr_end_s)
        val_start = tr_end + emb + pd.Timedelta(days=1)
        val_end = pd.Timestamp(val_end_s)
        te_start = val_end + emb + pd.Timedelta(days=1)
        te_end = pd.Timestamp(te_end_s)

        tr = df[df["data_alvo"] <= tr_end].reset_index(drop=True)
        va = df[(df["data_alvo"] >= val_start) & (df["data_alvo"] <= val_end)].reset_index(drop=True)
        te = df[(df["data_alvo"] >= te_start) & (df["data_alvo"] <= te_end)].reset_index(drop=True)

        assert (va["data_ult_ons"] > tr["data_alvo"].max()).all()
        assert (te["data_ult_ons"] > va["data_alvo"].max()).all()

        X_tr, X_va, X_te = prepare_lgb_frames(tr, va, te)

        # Corte Severo (>=20%): Baseline 7d vs LightGBM Platt
        y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
        y_va_s = va["y_corte_severo_20"].to_numpy(int)
        y_te_s = te["y_corte_severo_20"].to_numpy(int)

        clf_s = lgb.LGBMClassifier(
            objective="binary", n_estimators=800, learning_rate=0.04, num_leaves=31, min_child_samples=80,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
            random_state=SEED, n_jobs=-1, verbosity=-1,
        )
        clf_s.fit(X_tr, y_tr_s, eval_set=[(X_va, y_va_s)], eval_metric="binary_logloss", callbacks=[lgb.early_stopping(50, verbose=False)])
        p_te_s = clf_s.predict_proba(X_te)[:, 1]
        p_b7_s = te["taxa_severo_7d"].to_numpy(float)

        # Volume MWh: Baseline 7d vs LightGBM Tweedie
        y_tr_v = tr["y_corte_mwh"].to_numpy(float)
        y_va_v = va["y_corte_mwh"].to_numpy(float)
        y_te_v = te["y_corte_mwh"].to_numpy(float)
        reg_v = lgb.LGBMRegressor(
            objective="tweedie", tweedie_variance_power=1.3,
            n_estimators=800, learning_rate=0.04, num_leaves=31, min_child_samples=80,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
            random_state=SEED, n_jobs=-1, verbosity=-1,
        )
        reg_v.fit(X_tr, y_tr_v, eval_set=[(X_va, y_va_v)], eval_metric="l1", callbacks=[lgb.early_stopping(50, verbose=False)])
        pred_v = np.clip(reg_v.predict(X_te), 0.0, None)
        pred_b7_v = te["corte_mwh_med_7d"].to_numpy(float)

        wf_rows.append(
            {
                "Fold": name,
                "n_teste": int(len(te)),
                "Taxa_Sev_Real": round(float(y_te_s.mean()), 3),
                "PR_AUC_Base7d": round(float(average_precision_score(y_te_s, p_b7_s)), 4),
                "PR_AUC_LGB": round(float(average_precision_score(y_te_s, p_te_s)), 4),
                "Ganho_PR_pp": round(float((average_precision_score(y_te_s, p_te_s) - average_precision_score(y_te_s, p_b7_s)) * 100), 2),
                "Brier_LGB": round(float(brier_score_loss(y_te_s, p_te_s)), 4),
                "MAE_Base7d": round(float(mean_absolute_error(y_te_v, pred_b7_v)), 2),
                "MAE_LGB": round(float(mean_absolute_error(y_te_v, pred_v)), 2),
                "Reducao_MAE_pct": round(float((1 - mean_absolute_error(y_te_v, pred_v) / mean_absolute_error(y_te_v, pred_b7_v)) * 100), 2),
            }
        )

    df_wf = pd.DataFrame(wf_rows)
    print(df_wf.to_string(index=False))
    print(
        f"Média nos 4 trimestres -> Ganho PR-AUC: +{df_wf['Ganho_PR_pp'].mean():.2f} p.p. | "
        f"Redução MAE: -{df_wf['Reducao_MAE_pct'].mean():.2f}%"
    )
    return wf_rows


def generate_figures(
    daily_df: pd.DataFrame,
    sev_out: dict,
    vol_out: dict,
    wf_rows: list[dict],
    lag_comp: dict,
    te_df: pd.DataFrame,
    X_te: pd.DataFrame,
) -> list[dict]:
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"figure.dpi": 140, "axes.grid": True, "grid.alpha": 0.3})

    # Fig 1: Evolução mensal
    d = daily_df.copy()
    d["ano_mes"] = pd.to_datetime(d["data"]).dt.to_period("M").astype(str)
    m = d.groupby("ano_mes", as_index=False).agg(
        corte_gwh=("corte_mwh", lambda s: s.sum() / 1000.0),
        taxa_corte=("houve_corte", lambda s: s.mean() * 100.0),
        taxa_severo=("corte_severo_20", lambda s: s.mean() * 100.0),
    )
    fig, ax1 = plt.subplots(figsize=(11, 4.8))
    x = np.arange(len(m))
    ax1.bar(x, m["corte_gwh"], color="#2563eb", alpha=0.8, label="Energia cortada (GWh/mês)")
    ax1.set_ylabel("Energia cortada (GWh / mês)", color="#1d4ed8", fontweight="bold")
    ax1.set_xticks(x[::2])
    ax1.set_xticklabels(m["ano_mes"].iloc[::2], rotation=45, ha="right")
    ax2 = ax1.twinx()
    ax2.plot(x, m["taxa_corte"], color="#ea580c", marker="o", linewidth=2, markersize=4, label="% usina-dias com corte (>0)")
    ax2.plot(x, m["taxa_severo"], color="#dc2626", marker="s", linestyle="--", linewidth=2, markersize=4, label="% corte severo (>=20%)")
    ax2.set_ylabel("% de usina-dias afetados", color="#b91c1c", fontweight="bold")
    ax2.set_ylim(0, 105)
    ax1.set_title("Evolução do Curtailment Solar no SIN (Abr/2024 – Nov/2026 | Dados ONS)")
    l1, lb1 = ax1.get_legend_handles_labels()
    l2, lb2 = ax2.get_legend_handles_labels()
    ax1.legend(l1 + l2, lb1 + lb2, loc="upper left", frameon=True, fontsize=8.5)
    fig.tight_layout()
    fig.savefig(FIG_DIR / "01_curtailment_evolucao_mensal.png")
    plt.close(fig)

    # Fig 2: PR Curve + Calibração (Split 4 blocos limpo: Platt vs Natural vs Peso)
    y_te_sev = te_df["y_corte_severo_20"].to_numpy(int)
    preds = sev_out["preds_test"]
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4.8))
    for name, color, ls in [
        ("Baseline: Média 7 dias", "#64748b", "--"),
        ("Regressão Logística", "#0891b2", "-."),
        ("LightGBM (natural)", "#2563eb", "-"),
        ("LightGBM (peso classe)", "#dc2626", ":"),
        ("LightGBM (Platt val_cal)", "#16a34a", "-"),
    ]:
        p = np.clip(preds[name], 0.0, 1.0)
        prec, rec, _ = precision_recall_curve(y_te_sev, p)
        ap = average_precision_score(y_te_sev, p)
        ax1.plot(rec, prec, label=f"{name} (PR-AUC={ap:.3f})", color=color, linestyle=ls, linewidth=2)
        pt, pp = calibration_curve(y_te_sev, p, n_bins=10, strategy="quantile")
        br = brier_score_loss(y_te_sev, p)
        ax2.plot(pp, pt, marker="o", label=f"{name} (Brier={br:.3f})", color=color, linestyle=ls, linewidth=1.8)
    ax1.axhline(y_te_sev.mean(), color="black", linestyle=":", alpha=0.5, label=f"Taxa base ({y_te_sev.mean():.2f})")
    ax1.set_xlabel("Recall")
    ax1.set_ylabel("Precisão")
    ax1.set_title("Curva Precisão-Recall — Corte Severo (>=20%)")
    ax1.legend(loc="lower left", fontsize=8)
    ax2.plot([0, 1], [0, 1], "k--", alpha=0.6, label="Calibração perfeita")
    ax2.set_xlabel("Probabilidade prevista")
    ax2.set_ylabel("Frequência observada")
    ax2.set_title("Calibração (Val_Cal dedicada — Platt vs Pesos)")
    ax2.legend(loc="upper left", fontsize=8)
    fig.tight_layout()
    fig.savefig(FIG_DIR / "02_calibracao_e_pr_curve.png")
    plt.close(fig)

    # Fig 3: Desempenho por horizonte D+1..D+7
    df_hs = pd.DataFrame(sev_out["by_horizon"])
    df_hv = pd.DataFrame(vol_out["by_horizon"])
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4.5))
    hx = np.arange(1, 8)
    ax1.plot(hx, df_hs["PR_AUC_Base7d"], "o--", color="#64748b", linewidth=2, label="Baseline: Média 7 dias")
    ax1.plot(hx, df_hs["PR_AUC_LGB"], "s-", color="#2563eb", linewidth=2.2, label="LightGBM (Platt val_cal)")
    ax1.set_xticks(hx)
    ax1.set_xticklabels([f"D+{h}" for h in hx])
    ax1.set_ylabel("PR-AUC (Teste)")
    ax1.set_title("Risco de Corte Severo (>=20%) por Horizonte")
    ax1.legend()
    ax2.plot(hx, df_hv["MAE_Ontem"], "o:", color="#94a3b8", linewidth=1.8, label="Baseline: Igual a ontem")
    ax2.plot(hx, df_hv["MAE_Med7d"], "o--", color="#64748b", linewidth=2, label="Baseline: Média 7 dias")
    ax2.plot(hx, df_hv["MAE_Tweedie"], "s-", color="#2563eb", linewidth=2.2, label="LightGBM (Tweedie)")
    ax2.plot(hx, df_hv["MAE_2Etapas"], "^-", color="#16a34a", linewidth=2.2, label="LightGBM (2 Etapas)")
    ax2.set_xticks(hx)
    ax2.set_xticklabels([f"D+{h}" for h in hx])
    ax2.set_ylabel("MAE (MWh / usina-dia)")
    ax2.set_title("Erro de Volume (MWh) por Horizonte")
    ax2.legend(fontsize=8.5)
    fig.tight_layout()
    fig.savefig(FIG_DIR / "03_desempenho_por_horizonte.png")
    plt.close(fig)

    # Fig 4: SHAP Top 15
    rng = np.random.default_rng(SEED)
    sample_idx = rng.choice(len(X_te), size=min(3000, len(X_te)), replace=False)
    X_sample = X_te.iloc[sample_idx]
    explainer = shap.TreeExplainer(sev_out["lgb_model"])
    shap_vals = explainer.shap_values(X_sample)
    if isinstance(shap_vals, list):
        shap_vals = shap_vals[1]
    elif shap_vals.ndim == 3:
        shap_vals = shap_vals[:, :, 1]
    top_df = (
        pd.DataFrame({"feature": X_sample.columns, "mean_abs_shap": np.abs(shap_vals).mean(axis=0)})
        .sort_values("mean_abs_shap", ascending=False)
        .head(15)
    )
    fig, ax = plt.subplots(figsize=(9.5, 5.5))
    top_rev = top_df.iloc[::-1]
    ax.barh(top_rev["feature"], top_rev["mean_abs_shap"], color="#2563eb", alpha=0.85)
    ax.set_xlabel("Importância média |SHAP| (log-odds)")
    ax.set_title("Top 15 Features — LightGBM Corte Severo (SHAP no Teste)")
    fig.tight_layout()
    fig.savefig(FIG_DIR / "04_shap_top15_features.png")
    plt.close(fig)

    # Fig 5: Walk-Forward nos 4 trimestres + Sensibilidade Lag 0 vs Lag 2
    df_wf = pd.DataFrame(wf_rows)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.5, 4.6))
    fx = np.arange(len(df_wf))
    w = 0.35
    ax1.bar(fx - w / 2, df_wf["PR_AUC_Base7d"], width=w, color="#94a3b8", label="Baseline: Média 7 dias")
    ax1.bar(fx + w / 2, df_wf["PR_AUC_LGB"], width=w, color="#2563eb", label="LightGBM")
    ax1.set_xticks(fx)
    ax1.set_xticklabels(["Verão\n(Dez-Fev)", "Outono\n(Mar-Mai)", "Inverno\n(Jun-Ago)", "Primavera\n(Set-Nov)"])
    ax1.set_ylim(0, 1.0)
    ax1.set_ylabel("PR-AUC (Corte Severo >=20%)")
    ax1.set_title("Walk-Forward nas 4 Estações do Ano")
    ax1.legend()

    metrics_lbl = ["PR-AUC\nSevero", "PR-AUC\nHouve Corte", "MAE Vol.\n(x100 MWh)"]
    v0 = [
        lag_comp["lag_0"]["pr_auc_severo"],
        lag_comp["lag_0"]["pr_auc_houve"],
        lag_comp["lag_0"]["mae_2etapas"] / 100.0,
    ]
    v2 = [
        lag_comp["lag_2"]["pr_auc_severo"],
        lag_comp["lag_2"]["pr_auc_houve"],
        lag_comp["lag_2"]["mae_2etapas"] / 100.0,
    ]
    lx = np.arange(len(metrics_lbl))
    ax2.bar(lx - w / 2, v0, width=w, color="#16a34a", label="Lag 0d (Operadora / SCADA)")
    ax2.bar(lx + w / 2, v2, width=w, color="#ea580c", label="Lag 2d (Portal Aberto ONS)")
    ax2.set_xticks(lx)
    ax2.set_xticklabels(metrics_lbl)
    ax2.set_title("Sensibilidade ao Atraso de Publicação do ONS")
    ax2.legend()
    fig.tight_layout()
    fig.savefig(FIG_DIR / "05_walk_forward_e_lag_ons.png")
    plt.close(fig)

    return top_df.round(5).to_dict(orient="records")


def evaluate_lag_scenario(lag_pub: int, verbose: bool = True) -> dict:
    suffix = "" if lag_pub == 0 else f"_lag{lag_pub}"
    path = PROCESSED_DIR / f"solar_horizon_features{suffix}.parquet"
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    tr_df, va_es_df, va_cal_df, te_df = make_four_way_split(df, lag_pub=lag_pub)
    if verbose:
        print(f"\n=== DIVISÃO TEMPORAL 4 BLOCOS (lag_pub={lag_pub}d | embargo={7+lag_pub}d) ===")
        for lbl, d in [("Treino", tr_df), ("Val_ES", va_es_df), ("Val_Cal", va_cal_df), ("Teste", te_df)]:
            print(f"  {lbl:<8}: {d['data_alvo'].min().date()} a {d['data_alvo'].max().date()} | {len(d):,} linhas")

    X_tr, X_es, X_cal, X_te = prepare_lgb_frames(tr_df, va_es_df, va_cal_df, te_df)

    out_houve = run_binary_suite(
        "y_houve_corte", "Houve Corte (> 0 MWh)", "ult_houve_corte", "taxa_corte_7d", (0.90, 0.70),
        tr_df, va_es_df, va_cal_df, te_df, X_tr, X_es, X_cal, X_te, verbose=verbose,
    )
    out_sev = run_binary_suite(
        "y_corte_severo_20", "Corte Severo (>= 20% da ref.)", "ult_corte_severo_20", "taxa_severo_7d", (0.70, 0.80),
        tr_df, va_es_df, va_cal_df, te_df, X_tr, X_es, X_cal, X_te, verbose=verbose,
    )
    out_vol = run_volume_suite(
        tr_df, va_es_df, te_df, X_tr, X_es, X_te, out_houve["p_test_platt"], verbose=verbose,
    )
    out_cause = run_cause_suite(
        tr_df, va_es_df, va_cal_df, te_df, X_tr, X_es, X_cal, X_te, verbose=verbose,
    )

    return {
        "df": df,
        "te_df": te_df,
        "X_te": X_te,
        "split": {
            "train": [str(tr_df["data_alvo"].min().date()), str(tr_df["data_alvo"].max().date()), int(len(tr_df))],
            "val_es": [str(va_es_df["data_alvo"].min().date()), str(va_es_df["data_alvo"].max().date()), int(len(va_es_df))],
            "val_cal": [str(va_cal_df["data_alvo"].min().date()), str(va_cal_df["data_alvo"].max().date()), int(len(va_cal_df))],
            "test": [str(te_df["data_alvo"].min().date()), str(te_df["data_alvo"].max().date()), int(len(te_df))],
        },
        "houve": out_houve,
        "severo": out_sev,
        "volume": out_vol,
        "causa": out_cause,
    }


def main() -> None:
    daily_df = pd.read_parquet(DAILY_PATH)

    # 1. Avaliação completa — Cenário Operadora (lag_pub = 0)
    res0 = evaluate_lag_scenario(lag_pub=0, verbose=True)

    # 2. Walk-Forward nos 4 trimestres (lag_pub = 0)
    wf_rows = run_walk_forward(res0["df"], lag_pub=0)

    # 3. Sensibilidade — Cenário Comercializadora / Portal Aberto ONS (lag_pub = 2)
    print("\n" + "=" * 92)
    print("SENSIBILIDADE AO ATRASO DE PUBLICAÇÃO DO ONS (lag_pub = 2 dias)")
    print("=" * 92)
    res2 = evaluate_lag_scenario(lag_pub=2, verbose=False)

    def pick(res: dict) -> dict:
        lgb_sev = next(r for r in res["severo"]["results"] if r["modelo"] == "LightGBM (Platt val_cal)")
        lgb_h = next(r for r in res["houve"]["results"] if r["modelo"] == "LightGBM (Platt val_cal)")
        lgb_v = next(r for r in res["volume"]["results"] if "2 Etapas" in r["modelo"])
        best_c_name = res["causa"]["best_by_val_cal"]
        lgb_c = next(r for r in res["causa"]["results"] if r["modelo"] == best_c_name)
        return {
            "pr_auc_houve": lgb_h["pr_auc_test"],
            "brier_houve": lgb_h["brier_test"],
            "pr_auc_severo": lgb_sev["pr_auc_test"],
            "brier_severo": lgb_sev["brier_test"],
            "mae_2etapas": lgb_v["mae_mwh"],
            "causa_macro_f1": lgb_c["macro_f1_test"],
        }

    lag_comp = {"lag_0": pick(res0), "lag_2": pick(res2)}
    print(pd.DataFrame(lag_comp).T.to_string())

    # 4. Figuras e SHAP
    top_shap = generate_figures(daily_df, res0["severo"], res0["volume"], wf_rows, lag_comp, res0["te_df"], res0["X_te"])

    # 5. Salvar resumo JSON limpo
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    summary = {
        "versao": "v2_pegadinhas_corrigidas",
        "split_lag0": res0["split"],
        "tarefa_1a_houve_corte": {
            "results": res0["houve"]["results"],
            "by_horizon": res0["houve"]["by_horizon"],
            "plant_summary": res0["houve"]["plant_summary"],
        },
        "tarefa_1b_corte_severo_20": {
            "results": res0["severo"]["results"],
            "by_horizon": res0["severo"]["by_horizon"],
            "plant_summary": res0["severo"]["plant_summary"],
        },
        "tarefa_2_volume_mwh": res0["volume"],
        "tarefa_3_causa": res0["causa"],
        "walk_forward_4_trimestres": wf_rows,
        "sensibilidade_lag_ons": lag_comp,
        "shap_top15_corte_severo": top_shap,
    }
    out_json = REPORTS_DIR / "marco_zero_summary.json"
    out_json.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\nResumo v2 salvo em: {out_json}")
    print(f"5 figuras salvas em: {FIG_DIR}")


if __name__ == "__main__":
    main()
