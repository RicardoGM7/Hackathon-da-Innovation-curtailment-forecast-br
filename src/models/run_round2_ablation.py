"""
Ablação Rigorosa da RODADA 2 (Solar e Eólica — 4 Estações Walk-Forward + Holdout Final):
Testa isoladamente e em conjunto os 3 novos blocos sobre a V4 Oficial (Rodada 1):

  1. Temperatura prevista nas 8 capitais / centros de carga (CDD ar-condicionado + anomalia + pressão oferta/calor)
  2. CatBoost (árvores simétricas / oblivious trees) + Ensemble 3 famílias (LightGBM + CatBoost + Reg. Logística)
  3. Detector dedicado One-vs-Rest para a causa rara REL (e CNF / ENE) com limiar calibrado em Val_Cal

Etapas comparadas nas MESMAS janelas (ZERO vazamento — half-life, pesos do Ensemble e limiares escolhidos em Val_Cal):
  - 0_V4_Oficial_LGB      : LightGBM V4 (Rodada 1 — 129 features)
  - 0_V4_Oficial_Ens2     : Ensemble V4 Oficial (LGBM + LogReg — referência atual)
  - 1_R2_V4_CatBoost      : CatBoost nas mesmas features V4 (sem temperatura)
  - 2_R2_V4_Ens3_Cat      : Ensemble 3 famílias (LGBM + CatBoost + LogReg) SEM temperatura
  - 3_R2_Temp_LGB         : LightGBM + 12 features de Temperatura/CDD nos centros de carga
  - 4_R2_Temp_Ens2        : Ensemble 2 famílias (LGBM + LogReg) + Temperatura/CDD
  - 5_R2_Temp_CatBoost    : CatBoost + Temperatura/CDD
  - 6_R2_Temp_Ens3_Final  : Ensemble 3 famílias (LGBM + CatBoost + LogReg) + Temperatura/CDD

Além disso, no Holdout Final avalia:
  - Volume MWh (2 Etapas): V4 vs R2 (+Temperatura)
  - Causa Provável (ENE / CNF / REL): Baseline Última Causa vs Multiclasse argmax vs One-vs-Rest calibrado para REL!

Uso:
    python -m src.models.run_round2_ablation --fonte SOLAR
    python -m src.models.run_round2_ablation --fonte EOLICA
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, Pool
from sklearn.metrics import (
    average_precision_score,
    f1_score,
    log_loss,
    precision_recall_curve,
    precision_score,
    recall_score,
)

from src.features.build_round2_features import NUM_R2_TEMP
from src.models.run_final_evaluation import (
    CAT_COLS,
    SEED,
    calibrate_platt,
    choose_ensemble_weight,
    eval_binary_probs,
    prepare_lgb,
)
from src.models.run_round1_ablation import (
    NUM_R1_ALL,
    decay_weights,
    fit_lgb_weighted,
    fit_logreg_weighted,
    fit_vol_weighted,
)

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
REPORTS = ROOT / "reports"

NUM_R2_ALL = NUM_R1_ALL + NUM_R2_TEMP

WF_FOLDS = [
    ("F1 Verão", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
    ("F2 Outono", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
    ("F3 Inverno", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
    ("F4 Primavera", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
]


def prepare_catboost(num_cols: list[str], *dfs: pd.DataFrame) -> list[pd.DataFrame]:
    feat_cols = num_cols + CAT_COLS
    out = []
    for d in dfs:
        X = d[feat_cols].copy()
        for col in CAT_COLS:
            X[col] = X[col].astype(str).fillna("NA")
        out.append(X)
    return out


def fit_catboost_weighted(
    num_cols: list[str],
    tr: pd.DataFrame,
    y_tr: np.ndarray,
    va_es: pd.DataFrame,
    y_es: np.ndarray,
    va_cal: pd.DataFrame,
    y_cal: np.ndarray,
    te: pd.DataFrame,
    sample_weight: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    X_tr, X_es, X_cal, X_te = prepare_catboost(num_cols, tr, va_es, va_cal, te)
    cat_idx = [X_tr.columns.get_loc(c) for c in CAT_COLS]

    pool_tr = Pool(X_tr, y_tr, cat_features=cat_idx, weight=sample_weight)
    pool_es = Pool(X_es, y_es, cat_features=cat_idx)
    pool_cal = Pool(X_cal, cat_features=cat_idx)
    pool_te = Pool(X_te, cat_features=cat_idx)

    cb = CatBoostClassifier(
        iterations=650,
        learning_rate=0.06,
        depth=6,
        l2_leaf_reg=5.0,
        eval_metric="Logloss",
        random_seed=SEED,
        thread_count=-1,
        verbose=False,
    )
    cb.fit(pool_tr, eval_set=pool_es, early_stopping_rounds=45, verbose=False)
    p_cal, p_te = calibrate_platt(
        cb.predict_proba(pool_cal)[:, 1],
        y_cal,
        cb.predict_proba(pool_te)[:, 1],
    )
    return p_cal, p_te


def choose_ensemble3_weights(
    y_cal: np.ndarray, p_lgb: np.ndarray, p_cat: np.ndarray, p_lr: np.ndarray
) -> tuple[float, float, float]:
    """Escolhe (w_lgb, w_cat, w_lr) somando 1.0 EXCLUSIVAMENTE em Val_Cal maximizando PR-AUC."""
    best_w = (0.5, 0.3, 0.2)
    best_ap = -1.0
    grid = np.linspace(0.0, 1.0, 21)
    for w1 in grid:
        for w2 in grid:
            w3 = 1.0 - w1 - w2
            if w3 < -1e-9:
                continue
            w3 = max(0.0, w3)
            p = w1 * p_lgb + w2 * p_cat + w3 * p_lr
            ap = float(average_precision_score(y_cal, p))
            if ap > best_ap:
                best_ap = ap
                best_w = (round(float(w1), 2), round(float(w2), 2), round(float(w3), 2))
    return best_w


def fit_best_lgb_and_lr(
    num_cols: list[str],
    tr: pd.DataFrame,
    y_tr: np.ndarray,
    va_es: pd.DataFrame,
    y_es: np.ndarray,
    va_cal: pd.DataFrame,
    y_cal: np.ndarray,
    te: pd.DataFrame,
) -> dict:
    """Roda a seleção limpa V4 (half-life em {None, 365, 180} e Top-K em {all, 55}) exclusivamente em Val_Cal."""
    X_tr, X_es, X_cal, X_te = prepare_lgb(num_cols, tr, va_es, va_cal, te)

    best_hl = None
    best_clf, best_pcal, best_pte = fit_lgb_weighted(X_tr, y_tr, X_es, y_es, X_cal, y_cal, X_te, None)
    best_ap = float(average_precision_score(y_cal, best_pcal))

    for hl in (365.0, 180.0):
        w_tr = decay_weights(tr["data_alvo"], hl)
        c_tmp, pc_tmp, pt_tmp = fit_lgb_weighted(X_tr, y_tr, X_es, y_es, X_cal, y_cal, X_te, w_tr)
        ap_c = float(average_precision_score(y_cal, pc_tmp))
        if ap_c > best_ap:
            best_ap = ap_c
            best_hl = hl
            best_clf, best_pcal, best_pte = c_tmp, pc_tmp, pt_tmp

    # Seleção Top-K (all vs 55) escolhida exclusivamente em Val_Cal
    gains = best_clf.booster_.feature_importance(importance_type="gain")
    feat_rank = pd.Series(gains, index=X_tr.columns).sort_values(ascending=False)
    num_rank = [f for f in feat_rank.index if f not in CAT_COLS]

    best_k = len(num_cols)
    best_num = num_cols
    w_tr_best = decay_weights(tr["data_alvo"], best_hl)

    cand_num = num_rank[:55]
    Xk_tr, Xk_es, Xk_cal, Xk_te = prepare_lgb(cand_num, tr, va_es, va_cal, te)
    _, pck, ptk = fit_lgb_weighted(Xk_tr, y_tr, Xk_es, y_es, Xk_cal, y_cal, Xk_te, w_tr_best)
    ap_k = float(average_precision_score(y_cal, pck))
    if ap_k > best_ap:
        best_ap = ap_k
        best_k = 55
        best_pcal, best_pte = pck, ptk
        best_num = cand_num

    # LogReg com half-life em {None, 180} escolhido em Val_Cal
    best_hl_lr = None
    plr_cal, plr_te = fit_logreg_weighted(best_num, tr, y_tr, va_cal, y_cal, te, None)
    best_ap_lr = float(average_precision_score(y_cal, plr_cal))
    for hl_lr in (365.0, 180.0):
        pc_l, pt_l = fit_logreg_weighted(best_num, tr, y_tr, va_cal, y_cal, te, decay_weights(tr["data_alvo"], hl_lr))
        ap_l = float(average_precision_score(y_cal, pc_l))
        if ap_l > best_ap_lr:
            best_ap_lr = ap_l
            best_hl_lr = hl_lr
            plr_cal, plr_te = pc_l, pt_l

    w2 = choose_ensemble_weight(y_cal, best_pcal, plr_cal)
    return {
        "p_lgb_cal": best_pcal,
        "p_lgb_te": best_pte,
        "p_lr_cal": plr_cal,
        "p_lr_te": plr_te,
        "p_ens2_cal": w2 * best_pcal + (1.0 - w2) * plr_cal,
        "p_ens2_te": w2 * best_pte + (1.0 - w2) * plr_te,
        "w2": w2,
        "hl": best_hl,
        "hl_lr": best_hl_lr,
        "k": best_k,
        "best_num": best_num,
        "w_tr_best": w_tr_best,
    }


def eval_split_r2(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
    split_label: str,
    eval_vol: bool = True,
) -> list[dict]:
    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all()
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all()
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all()

    y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
    y_es_s = va_es["y_corte_severo_20"].to_numpy(int)
    y_cal_s = va_cal["y_corte_severo_20"].to_numpy(int)
    y_te_s = te["y_corte_severo_20"].to_numpy(int)

    rows = []

    # --- BLOCO A: Features V4 (sem temperatura) ---
    v4 = fit_best_lgb_and_lr(NUM_R1_ALL, tr, y_tr_s, va_es, y_es_s, va_cal, y_cal_s, te)
    pcb_v4_cal, pcb_v4_te = fit_catboost_weighted(
        v4["best_num"], tr, y_tr_s, va_es, y_es_s, va_cal, y_cal_s, te, sample_weight=v4["w_tr_best"]
    )
    w3_v4 = choose_ensemble3_weights(y_cal_s, v4["p_lgb_cal"], pcb_v4_cal, v4["p_lr_cal"])
    p_ens3_v4_cal = w3_v4[0] * v4["p_lgb_cal"] + w3_v4[1] * pcb_v4_cal + w3_v4[2] * v4["p_lr_cal"]
    p_ens3_v4_te = w3_v4[0] * v4["p_lgb_te"] + w3_v4[1] * pcb_v4_te + w3_v4[2] * v4["p_lr_te"]

    vol_v4 = {"mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None}
    if eval_vol:
        Xv4_tr, Xv4_es, Xv4_cal, Xv4_te = prepare_lgb(NUM_R1_ALL, tr, va_es, va_cal, te)
        _, _, pv4_h_te = fit_lgb_weighted(
            Xv4_tr, tr["y_houve_corte"].to_numpy(int),
            Xv4_es, va_es["y_houve_corte"].to_numpy(int),
            Xv4_cal, va_cal["y_houve_corte"].to_numpy(int),
            Xv4_te, v4["w_tr_best"],
        )
        vol_v4 = fit_vol_weighted(Xv4_tr, Xv4_es, Xv4_te, tr, va_es, te, pv4_h_te, half_life=v4["hl"])

    rows.append({"Fold": split_label, "Etapa": "0_V4_Oficial_LGB", "nota": f"K={v4['k']}|hl={v4['hl']}", **eval_binary_probs(y_cal_s, v4["p_lgb_cal"], y_te_s, v4["p_lgb_te"]), **vol_v4})
    rows.append({"Fold": split_label, "Etapa": "0_V4_Oficial_Ens2", "nota": f"w={v4['w2']}|K={v4['k']}", **eval_binary_probs(y_cal_s, v4["p_ens2_cal"], y_te_s, v4["p_ens2_te"]), **vol_v4})
    rows.append({"Fold": split_label, "Etapa": "1_R2_V4_CatBoost", "nota": f"K={v4['k']}|hl={v4['hl']}", **eval_binary_probs(y_cal_s, pcb_v4_cal, y_te_s, pcb_v4_te), "mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None})
    rows.append({"Fold": split_label, "Etapa": "2_R2_V4_Ens3_Cat", "nota": f"w={w3_v4}", **eval_binary_probs(y_cal_s, p_ens3_v4_cal, y_te_s, p_ens3_v4_te), **vol_v4})

    # --- BLOCO B: Features R2 (V4 + 12 features de Temperatura/CDD nas capitais) ---
    r2 = fit_best_lgb_and_lr(NUM_R2_ALL, tr, y_tr_s, va_es, y_es_s, va_cal, y_cal_s, te)
    pcb_r2_cal, pcb_r2_te = fit_catboost_weighted(
        r2["best_num"], tr, y_tr_s, va_es, y_es_s, va_cal, y_cal_s, te, sample_weight=r2["w_tr_best"]
    )
    w3_r2 = choose_ensemble3_weights(y_cal_s, r2["p_lgb_cal"], pcb_r2_cal, r2["p_lr_cal"])
    p_ens3_r2_cal = w3_r2[0] * r2["p_lgb_cal"] + w3_r2[1] * pcb_r2_cal + w3_r2[2] * r2["p_lr_cal"]
    p_ens3_r2_te = w3_r2[0] * r2["p_lgb_te"] + w3_r2[1] * pcb_r2_te + w3_r2[2] * r2["p_lr_te"]

    vol_r2 = {"mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None}
    if eval_vol:
        Xr2_tr, Xr2_es, Xr2_cal, Xr2_te = prepare_lgb(NUM_R2_ALL, tr, va_es, va_cal, te)
        _, _, pr2_h_te = fit_lgb_weighted(
            Xr2_tr, tr["y_houve_corte"].to_numpy(int),
            Xr2_es, va_es["y_houve_corte"].to_numpy(int),
            Xr2_cal, va_cal["y_houve_corte"].to_numpy(int),
            Xr2_te, r2["w_tr_best"],
        )
        vol_r2 = fit_vol_weighted(Xr2_tr, Xr2_es, Xr2_te, tr, va_es, te, pr2_h_te, half_life=r2["hl"])

    rows.append({"Fold": split_label, "Etapa": "3_R2_Temp_LGB", "nota": f"K={r2['k']}|hl={r2['hl']}", **eval_binary_probs(y_cal_s, r2["p_lgb_cal"], y_te_s, r2["p_lgb_te"]), **vol_r2})
    rows.append({"Fold": split_label, "Etapa": "4_R2_Temp_Ens2", "nota": f"w={r2['w2']}|K={r2['k']}", **eval_binary_probs(y_cal_s, r2["p_ens2_cal"], y_te_s, r2["p_ens2_te"]), **vol_r2})
    rows.append({"Fold": split_label, "Etapa": "5_R2_Temp_CatBoost", "nota": f"K={r2['k']}|hl={r2['hl']}", **eval_binary_probs(y_cal_s, pcb_r2_cal, y_te_s, pcb_r2_te), "mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None})
    rows.append({"Fold": split_label, "Etapa": "6_R2_Temp_Ens3_Final", "nota": f"w={w3_r2}", **eval_binary_probs(y_cal_s, p_ens3_r2_cal, y_te_s, p_ens3_r2_te), **vol_r2})

    return rows


def eval_causa_rel_ovr(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
) -> dict:
    """Avalia detecção de causa (foco na causa rara REL): Baseline Última Causa vs Multiclasse argmax vs One-vs-Rest calibrado."""
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}

    def filt(d: pd.DataFrame) -> pd.DataFrame:
        return d[(d["y_corte_mwh"] > 0) & (d["y_causa_dia"].isin(classes))].reset_index(drop=True)

    tr_c, es_c, cal_c, te_c = filt(tr), filt(va_es), filt(va_cal), filt(te)
    y_tr = tr_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_es = es_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_cal = cal_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_te = te_c["y_causa_dia"].map(c2i).to_numpy(int)

    dist_te = {c: round(float((y_te == i).mean() * 100.0), 2) for c, i in c2i.items()}

    # 1. Baseline: Última causa conhecida
    y_base = te_c["ult_causa_conhecida"].map(c2i).fillna(0).to_numpy(int)
    base_metrics = {
        "macro_f1": round(float(f1_score(y_te, y_base, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_te, y_base, average="weighted", zero_division=0)), 4),
        "f1_ENE": round(float(f1_score(y_te == 0, y_base == 0, zero_division=0)), 4),
        "f1_CNF": round(float(f1_score(y_te == 1, y_base == 1, zero_division=0)), 4),
        "f1_REL": round(float(f1_score(y_te == 2, y_base == 2, zero_division=0)), 4),
        "prec_REL": round(float(precision_score(y_te == 2, y_base == 2, zero_division=0)), 4),
        "rec_REL": round(float(recall_score(y_te == 2, y_base == 2, zero_division=0)), 4),
    }

    X_tr, X_es, X_cal, X_te = prepare_lgb(NUM_R2_ALL, tr_c, es_c, cal_c, te_c)
    w90 = decay_weights(tr_c["data_alvo"], 90.0)

    # 2. Multiclasse com decaimento 90d + prior Val_Cal (padrão V3)
    mc = lgb.LGBMClassifier(
        objective="multiclass", num_class=3, n_estimators=700, learning_rate=0.04,
        num_leaves=31, min_child_samples=60, subsample=0.8, colsample_bytree=0.8,
        reg_alpha=1.0, reg_lambda=5.0, random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    mc.fit(X_tr, y_tr, sample_weight=w90, eval_set=[(X_es, y_es)], callbacks=[lgb.early_stopping(40, verbose=False)])
    p_mc_cal = mc.predict_proba(X_cal)
    p_mc_te = mc.predict_proba(X_te)

    # Ajuste bayesiano de prior em Val_Cal
    prior_tr = np.bincount(y_tr, minlength=3) / len(y_tr)
    prior_cal = np.bincount(y_cal, minlength=3) / len(y_cal)
    ratio = np.clip(prior_cal / np.clip(prior_tr, 1e-4, 1.0), 0.1, 10.0)
    p_mc_adj_te = p_mc_te * ratio
    p_mc_adj_te = p_mc_adj_te / p_mc_adj_te.sum(axis=1, keepdims=True)
    y_mc_hat = np.argmax(p_mc_adj_te, axis=1)

    mc_metrics = {
        "log_loss": round(float(log_loss(y_te, p_mc_adj_te, labels=[0, 1, 2])), 4),
        "macro_f1": round(float(f1_score(y_te, y_mc_hat, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_te, y_mc_hat, average="weighted", zero_division=0)), 4),
        "f1_ENE": round(float(f1_score(y_te == 0, y_mc_hat == 0, zero_division=0)), 4),
        "f1_CNF": round(float(f1_score(y_te == 1, y_mc_hat == 1, zero_division=0)), 4),
        "f1_REL": round(float(f1_score(y_te == 2, y_mc_hat == 2, zero_division=0)), 4),
        "pr_auc_REL": round(float(average_precision_score(y_te == 2, p_mc_adj_te[:, 2])), 4),
        "prec_REL": round(float(precision_score(y_te == 2, y_mc_hat == 2, zero_division=0)), 4),
        "rec_REL": round(float(recall_score(y_te == 2, y_mc_hat == 2, zero_division=0)), 4),
    }

    # 3. Detector Dedicado One-vs-Rest para REL e CNF (com Platt e limiar ótimo de F1 escolhido em Val_Cal!)
    ovr_probs_cal = np.zeros((len(cal_c), 3), dtype=float)
    ovr_probs_te = np.zeros((len(te_c), 3), dtype=float)
    thr_opt = {}

    for cls_name, idx in c2i.items():
        _, pc, pt = fit_lgb_weighted(
            X_tr, (y_tr == idx).astype(int),
            X_es, (y_es == idx).astype(int),
            X_cal, (y_cal == idx).astype(int),
            X_te, w90,
        )
        ovr_probs_cal[:, idx] = pc
        ovr_probs_te[:, idx] = pt

        # Limiar ótimo maximizando F1 EXCLUSIVAMENTE em Val_Cal
        pr, rc, th = precision_recall_curve((y_cal == idx).astype(int), pc)
        f1s = 2 * pr[:-1] * rc[:-1] / np.clip(pr[:-1] + rc[:-1], 1e-9, None)
        best_i = int(np.argmax(f1s)) if len(f1s) > 0 else 0
        thr_opt[cls_name] = round(float(th[best_i]) if len(th) > 0 else 0.5, 4)

    # Decisão hierárquica calibrada: se detector REL (ou CNF) disparar acima do limiar de Val_Cal, alerta!
    rel_hat = (ovr_probs_te[:, 2] >= thr_opt["REL"]).astype(int)
    cnf_hat = (ovr_probs_te[:, 1] >= thr_opt["CNF"]).astype(int)

    # Etiqueta combinada: prioridade para REL/CNF quando passam do limiar calibrado (se ambos, maior razão p/thr)
    y_ovr_hat = np.zeros(len(te_c), dtype=int)  # default ENE
    for i in range(len(te_c)):
        r_rel = ovr_probs_te[i, 2] / max(thr_opt["REL"], 1e-4)
        r_cnf = ovr_probs_te[i, 1] / max(thr_opt["CNF"], 1e-4)
        if r_rel >= 1.0 and r_rel >= r_cnf:
            y_ovr_hat[i] = 2
        elif r_cnf >= 1.0:
            y_ovr_hat[i] = 1

    ovr_norm_te = ovr_probs_te / np.clip(ovr_probs_te.sum(axis=1, keepdims=True), 1e-9, None)

    ovr_metrics = {
        "thr_val_cal": thr_opt,
        "log_loss": round(float(log_loss(y_te, ovr_norm_te, labels=[0, 1, 2])), 4),
        "macro_f1": round(float(f1_score(y_te, y_ovr_hat, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_te, y_ovr_hat, average="weighted", zero_division=0)), 4),
        "f1_ENE": round(float(f1_score(y_te == 0, y_ovr_hat == 0, zero_division=0)), 4),
        "f1_CNF": round(float(f1_score(y_te == 1, y_ovr_hat == 1, zero_division=0)), 4),
        "f1_REL_combinado": round(float(f1_score(y_te == 2, y_ovr_hat == 2, zero_division=0)), 4),
        "rel_detector_binario": {
            "pr_auc_REL": round(float(average_precision_score(y_te == 2, ovr_probs_te[:, 2])), 4),
            "f1_REL": round(float(f1_score(y_te == 2, rel_hat, zero_division=0)), 4),
            "prec_REL": round(float(precision_score(y_te == 2, rel_hat, zero_division=0)), 4),
            "rec_REL": round(float(recall_score(y_te == 2, rel_hat, zero_division=0)), 4),
            "alertas_REL": int(rel_hat.sum()),
            "reais_REL": int((y_te == 2).sum()),
        },
        "cnf_detector_binario": {
            "pr_auc_CNF": round(float(average_precision_score(y_te == 1, ovr_probs_te[:, 1])), 4),
            "f1_CNF": round(float(f1_score(y_te == 1, cnf_hat, zero_division=0)), 4),
            "prec_CNF": round(float(precision_score(y_te == 1, cnf_hat, zero_division=0)), 4),
            "rec_CNF": round(float(recall_score(y_te == 1, cnf_hat, zero_division=0)), 4),
        },
    }

    return {
        "n_teste_com_corte": int(len(te_c)),
        "distribuicao_real_pct": dist_te,
        "baseline_ultima_causa": base_metrics,
        "multiclasse_v3_argmax": mc_metrics,
        "one_vs_rest_r2_calibrado": ovr_metrics,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fonte", required=True, choices=["SOLAR", "EOLICA"])
    args = parser.parse_args()
    fonte = args.fonte

    path = PROCESSED / f"{fonte.lower()}_horizon_r2.parquet"
    print(f"[{fonte}] Carregando {path}...", flush=True)
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    emb = pd.Timedelta(days=7)
    wf_rows = []
    for fname, tr_e, es_e, cal_e, te_e in WF_FOLDS:
        tr_end = pd.Timestamp(tr_e)
        es_start, es_end = tr_end + emb + pd.Timedelta(days=1), pd.Timestamp(es_e)
        cal_start, cal_end = es_end + emb + pd.Timedelta(days=1), pd.Timestamp(cal_e)
        te_start, te_end = cal_end + emb + pd.Timedelta(days=1), pd.Timestamp(te_e)

        tr = df[df["data_alvo"] <= tr_end].reset_index(drop=True)
        va_es = df[(df["data_alvo"] >= es_start) & (df["data_alvo"] <= es_end)].reset_index(drop=True)
        va_cal = df[(df["data_alvo"] >= cal_start) & (df["data_alvo"] <= cal_end)].reset_index(drop=True)
        te = df[(df["data_alvo"] >= te_start) & (df["data_alvo"] <= te_end)].reset_index(drop=True)

        print(f"  Rodando {fname}...", flush=True)
        wf_rows.extend(eval_split_r2(tr, va_es, va_cal, te, fname, eval_vol=True))

    df_wf = pd.DataFrame(wf_rows)
    cols_show = ["Fold", "Etapa", "nota", "pr_auc", "prec_r70_exata", "prec_oper", "rec_oper", "fp_oper", "brier", "mae_mwh", "erro_d1_pct"]
    print(f"\n{'='*118}", flush=True)
    print(f"[{fonte}] RODADA 2 — WALK-FORWARD NAS 4 ESTAÇÕES (V4 vs TEMPERATURA + CATBOOST + ENSEMBLE 3)", flush=True)
    print(f"{'='*118}", flush=True)
    print(df_wf[cols_show].to_string(index=False), flush=True)

    avg = (
        df_wf.groupby("Etapa", sort=True)
        .agg(
            PR_AUC_med=("pr_auc", "mean"),
            Prec_R70_Exata_med=("prec_r70_exata", "mean"),
            Prec_Oper_med=("prec_oper", "mean"),
            Rec_Oper_med=("rec_oper", "mean"),
            FP_Oper_total=("fp_oper", "sum"),
            Brier_med=("brier", "mean"),
            MAE_MWh_med=("mae_mwh", "mean"),
            Erro_D1_med=("erro_d1_pct", "mean"),
        )
        .round(4)
    )
    print(f"\n--- [{fonte}] MÉDIA NOS 4 TRIMESTRES (V4 vs RODADA 2) ---", flush=True)
    print(avg.to_string(), flush=True)

    # Holdout Final (08/08 a 23/11/2026)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    print(f"  Rodando Holdout Final + Detector Causa Rara REL...", flush=True)
    ho_rows = eval_split_r2(tr, va_es, va_cal, te, "Holdout_Final", eval_vol=True)
    df_ho = pd.DataFrame(ho_rows)
    print(f"\n--- [{fonte}] HOLDOUT FINAL (08/08 a 23/11/2026) ---", flush=True)
    print(df_ho[cols_show].to_string(index=False), flush=True)

    causa_res = eval_causa_rel_ovr(tr, va_es, va_cal, te)
    print(f"\n--- [{fonte}] DETECTOR DEDICADO DE CAUSA RARA REL (HOLDOUT FINAL) ---", flush=True)
    print(json.dumps(causa_res, indent=2, ensure_ascii=False), flush=True)

    out_json = REPORTS / f"round2_{fonte.lower()}_summary.json"
    out_json.write_text(
        json.dumps(
            {
                "fonte": fonte,
                "walk_forward_folds": wf_rows,
                "walk_forward_media": avg.reset_index().to_dict(orient="records"),
                "holdout_final": ho_rows,
                "causa_rara_rel": causa_res,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"\n[{fonte}] Resumo da Rodada 2 salvo em: {out_json}", flush=True)


if __name__ == "__main__":
    main()
