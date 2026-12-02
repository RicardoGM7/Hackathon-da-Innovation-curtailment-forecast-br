"""
Ablação Rigorosa da RODADA 1 (Solar e Eólica — 4 Estações Walk-Forward + Holdout Final).

Testa isoladamente e em conjunto cada melhoria da Rodada 1, comparando contra a
referência V3 Atual nas MESMAS janelas e garantindo ZERO vazamento (todas as escolhas
de half-life, Top-K features, peso w do Ensemble e limiares ocorrem EXCLUSIVAMENTE em Val_Cal):

  1. V3_Atual_Ensemble      : Referência atual (ONS + Clima ECMWF simples, sem decaimento)
  2. R1_1_NovasFeats_LGB    : + Clima ponderado por MW + Cruzamento Solar<->Eólica + 60d (LightGBM)
  3. R1_2_Decaimento_LGB    : R1_1 + Decaimento temporal (half-life escolhido em Val_Cal)
  4. R1_3_SelecaoFeats_LGB  : R1_2 + Seleção de features Top-K por gain (K escolhido em Val_Cal)
  5. R1_Final_Ensemble      : Ensemble (LGBM R1 + LogReg R1 com decaimento, peso w em Val_Cal)
  6. R1_Final_Ens_HorizThr  : Mesmo Ensemble da linha 5, mas com limiares separados para
                              curto prazo (D+1..D+2) vs médio prazo (D+3..D+7) escolhidos em Val_Cal.

Também compara o Volume em MWh (2 Etapas): V3 Atual vs R1 (Novas Feats + Decaimento Temporal).

Uso:
    python -m src.models.run_round1_ablation --fonte SOLAR
    python -m src.models.run_round1_ablation --fonte EOLICA
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.special import logit
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    mean_absolute_error,
    precision_recall_curve,
    precision_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from src.models.run_final_evaluation import (
    CAT_COLS,
    NUM_CLIMA,
    NUM_ONS,
    SEED,
    calibrate_platt,
    choose_ensemble_weight,
    eval_binary_probs,
    prepare_lgb,
)

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
REPORTS = ROOT / "reports"

NUM_V3 = NUM_ONS + NUM_CLIMA

NUM_R1_EXTRA = [
    # Clima ponderado pela Potência Instalada (MW) por subsistema e SIN
    "sub_sol_mw_rad_prev", "sub_sol_rad_pond_mw", "sub_sol_vento_pond_mw", "sub_sol_mw_v3_prev",
    "sub_eol_mw_rad_prev", "sub_eol_rad_pond_mw", "sub_eol_vento_pond_mw", "sub_eol_mw_v3_prev",
    "sin_sol_mw_rad_prev", "sin_sol_vento_pond_mw", "sin_sol_mw_v3_prev",
    "sin_eol_mw_rad_prev", "sin_eol_vento_pond_mw", "sin_eol_mw_v3_prev",
    "sin_renovavel_idx_prev",
    # Cruzamento histórico Solar <-> Eólica (<= data_ult_ons)
    "cross_ult_frac_corte", "cross_frac_med_7d", "cross_frac_med_14d",
    "cross_taxa_severo_7d", "cross_corte_gwh_7d",
    # Patamar estrutural 60d da própria usina (<= data_ult_ons)
    "frac_corte_med_60d", "taxa_severo_60d", "corte_mwh_med_60d", "tendencia_frac_7_60",
]

NUM_R1_ALL = NUM_V3 + NUM_R1_EXTRA


def decay_weights(dates: pd.Series, half_life_days: float | None) -> np.ndarray | None:
    if half_life_days is None:
        return None
    age = (dates.max() - dates).dt.days.to_numpy(dtype=float)
    w = np.power(0.5, age / half_life_days)
    return w / w.mean()


def fit_lgb_weighted(X_tr, y_tr, X_es, y_es, X_cal, y_cal, X_te, sample_weight=None):
    clf = lgb.LGBMClassifier(
        objective="binary", n_estimators=1000, learning_rate=0.04, num_leaves=31, min_child_samples=80,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    clf.fit(
        X_tr, y_tr, sample_weight=sample_weight,
        eval_set=[(X_es, y_es)], eval_metric="binary_logloss",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    p_cal, p_te = calibrate_platt(clf.predict_proba(X_cal)[:, 1], y_cal, clf.predict_proba(X_te)[:, 1])
    return clf, p_cal, p_te


def fit_logreg_weighted(num_cols: list[str], tr: pd.DataFrame, y_tr: np.ndarray, va_cal: pd.DataFrame, y_cal: np.ndarray, te: pd.DataFrame, sample_weight=None):
    pre = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), num_cols),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    pipe = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=200, C=0.5, random_state=SEED))])
    fit_kwargs = {"lr__sample_weight": sample_weight} if sample_weight is not None else {}
    pipe.fit(tr[num_cols + CAT_COLS], y_tr, **fit_kwargs)
    p_cal, p_te = calibrate_platt(
        pipe.predict_proba(va_cal[num_cols + CAT_COLS])[:, 1],
        y_cal,
        pipe.predict_proba(te[num_cols + CAT_COLS])[:, 1],
    )
    return p_cal, p_te


def fit_vol_weighted(
    X_tr,
    X_es,
    X_te,
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    te: pd.DataFrame,
    p_te_houve: np.ndarray,
    half_life: float | None = None,
    return_preds: bool = False,
):
    y_tr, y_es, y_te = tr["y_corte_mwh"].to_numpy(float), va_es["y_corte_mwh"].to_numpy(float), te["y_corte_mwh"].to_numpy(float)
    m_pos_tr, m_pos_es = y_tr > 0.0, y_es > 0.0
    w_pos = decay_weights(tr.loc[m_pos_tr, "data_alvo"], half_life)
    reg = lgb.LGBMRegressor(
        objective="regression_l1", n_estimators=900, learning_rate=0.04, num_leaves=31, min_child_samples=60,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_alpha=1.0, reg_lambda=5.0,
        random_state=SEED, n_jobs=-1, verbosity=-1,
    )
    reg.fit(
        X_tr.iloc[m_pos_tr], y_tr[m_pos_tr], sample_weight=w_pos,
        eval_set=[(X_es.iloc[m_pos_es], y_es[m_pos_es])], eval_metric="l1",
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )
    pred = np.clip(p_te_houve, 0.0, 1.0) * np.clip(reg.predict(X_te), 0.0, None)
    m_d1 = te["horizonte"].to_numpy() == 1
    metrics = {
        "mae_mwh": round(float(mean_absolute_error(y_te, pred)), 2),
        "rmse_mwh": round(float(root_mean_squared_error(y_te, pred)), 2),
        "erro_d1_pct": round(float((pred[m_d1].sum() - y_te[m_d1].sum()) / max(y_te[m_d1].sum(), 1.0) * 100.0), 2),
    }
    if return_preds:
        return metrics, pred
    return metrics


def eval_horizon_thresholds(va_cal: pd.DataFrame, y_cal: np.ndarray, p_cal: np.ndarray, te: pd.DataFrame, y_te: np.ndarray, p_te: np.ndarray, target_recall: float = 0.70) -> dict:
    """Escolhe limiares separados em Val_Cal para D+1..D+2 vs D+3..D+7 e aplica congelados no Teste."""
    y_hat = np.zeros(len(y_te), dtype=int)
    for mask_cal, mask_te in [
        (va_cal["horizonte"].to_numpy() <= 2, te["horizonte"].to_numpy() <= 2),
        (va_cal["horizonte"].to_numpy() >= 3, te["horizonte"].to_numpy() >= 3),
    ]:
        prec_v, rec_v, thr_v = precision_recall_curve(y_cal[mask_cal], p_cal[mask_cal])
        valid = np.where(rec_v[:-1] >= target_recall)[0]
        thr = float(thr_v[valid[-1]]) if len(valid) > 0 else 0.5
        y_hat[mask_te] = (p_te[mask_te] >= thr).astype(int)

    tn, fp, fn, tp = confusion_matrix(y_te, y_hat, labels=[0, 1]).ravel()
    base = eval_binary_probs(y_cal, p_cal, y_te, p_te, target_recall=target_recall)
    base["prec_oper"] = round(float(precision_score(y_te, y_hat, zero_division=0)), 4)
    base["rec_oper"] = round(float(recall_score(y_te, y_hat, zero_division=0)), 4)
    base["fp_oper"] = int(fp)
    base["fn_oper"] = int(fn)
    return base


def eval_split(tr: pd.DataFrame, va_es: pd.DataFrame, va_cal: pd.DataFrame, te: pd.DataFrame, split_label: str) -> list[dict]:
    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all()
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all()
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all()

    y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
    y_es_s = va_es["y_corte_severo_20"].to_numpy(int)
    y_cal_s = va_cal["y_corte_severo_20"].to_numpy(int)
    y_te_s = te["y_corte_severo_20"].to_numpy(int)

    y_tr_h = tr["y_houve_corte"].to_numpy(int)
    y_es_h = va_es["y_houve_corte"].to_numpy(int)
    y_cal_h = va_cal["y_houve_corte"].to_numpy(int)

    rows = []

    # 1. Referência V3 Atual (ONS + Clima ECMWF simples, Ensemble LGBM+LogReg sem decaimento)
    Xv3_tr, Xv3_es, Xv3_cal, Xv3_te = prepare_lgb(NUM_V3, tr, va_es, va_cal, te)
    _, pv3_lgb_cal, pv3_lgb_te = fit_lgb_weighted(Xv3_tr, y_tr_s, Xv3_es, y_es_s, Xv3_cal, y_cal_s, Xv3_te, None)
    pv3_lr_cal, pv3_lr_te = fit_logreg_weighted(NUM_V3, tr, y_tr_s, va_cal, y_cal_s, te, None)
    w_v3 = choose_ensemble_weight(y_cal_s, pv3_lgb_cal, pv3_lr_cal)
    pv3_ens_cal = w_v3 * pv3_lgb_cal + (1 - w_v3) * pv3_lr_cal
    pv3_ens_te = w_v3 * pv3_lgb_te + (1 - w_v3) * pv3_lr_te

    _, _, pv3_h_te = fit_lgb_weighted(Xv3_tr, y_tr_h, Xv3_es, y_es_h, Xv3_cal, y_cal_h, Xv3_te, None)
    vol_v3 = fit_vol_weighted(Xv3_tr, Xv3_es, Xv3_te, tr, va_es, te, pv3_h_te, half_life=None)

    rows.append({"Fold": split_label, "Etapa": "0_V3_Atual_LGB", "nota": "sem_r1", **eval_binary_probs(y_cal_s, pv3_lgb_cal, y_te_s, pv3_lgb_te), **vol_v3})
    rows.append({"Fold": split_label, "Etapa": "0_V3_Atual_Ensemble", "nota": f"w={w_v3}", **eval_binary_probs(y_cal_s, pv3_ens_cal, y_te_s, pv3_ens_te), **vol_v3})

    # 2. R1_1: + Novas Features (MW ponderado + Solar<->Eólica + 60d), sem decaimento
    Xr1_tr, Xr1_es, Xr1_cal, Xr1_te = prepare_lgb(NUM_R1_ALL, tr, va_es, va_cal, te)
    clf_r1_0, pr1_cal_0, pr1_te_0 = fit_lgb_weighted(Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_te, None)
    rows.append({"Fold": split_label, "Etapa": "1_R1_NovasFeats_LGB", "nota": f"nfeat={len(NUM_R1_ALL)}", **eval_binary_probs(y_cal_s, pr1_cal_0, y_te_s, pr1_te_0), "mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None})

    # 3. R1_2: + Decaimento Temporal (escolhe melhor half-life em {None, 365, 180, 120} EXCLUSIVAMENTE em Val_Cal!)
    best_hl = None
    best_ap_cal = float(average_precision_score(y_cal_s, pr1_cal_0))
    best_clf_dec, best_pdec_cal, best_pdec_te = clf_r1_0, pr1_cal_0, pr1_te_0

    for hl in (365.0, 180.0, 120.0):
        w_tr = decay_weights(tr["data_alvo"], hl)
        c_tmp, pc_tmp, pt_tmp = fit_lgb_weighted(Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_te, w_tr)
        ap_c = float(average_precision_score(y_cal_s, pc_tmp))
        if ap_c > best_ap_cal:
            best_ap_cal = ap_c
            best_hl = hl
            best_clf_dec, best_pdec_cal, best_pdec_te = c_tmp, pc_tmp, pt_tmp

    rows.append({"Fold": split_label, "Etapa": "2_R1_Decaimento_LGB", "nota": f"hl={best_hl}", **eval_binary_probs(y_cal_s, best_pdec_cal, y_te_s, best_pdec_te), "mae_mwh": None, "rmse_mwh": None, "erro_d1_pct": None})

    # 4. R1_3: + Seleção de Features (Top-K por gain do melhor LGBM R1_2, K escolhido EXCLUSIVAMENTE em Val_Cal!)
    gains = best_clf_dec.booster_.feature_importance(importance_type="gain")
    feat_rank = pd.Series(gains, index=Xr1_tr.columns).sort_values(ascending=False)
    num_rank = [f for f in feat_rank.index if f not in CAT_COLS]

    best_k = len(NUM_R1_ALL)
    best_ap_k = best_ap_cal
    best_pk_cal, best_pk_te = best_pdec_cal, best_pdec_te
    best_num_cols = NUM_R1_ALL
    w_tr_best = decay_weights(tr["data_alvo"], best_hl)

    for k in (35, 55):
        cand_num = num_rank[:k]
        Xk_tr, Xk_es, Xk_cal, Xk_te = prepare_lgb(cand_num, tr, va_es, va_cal, te)
        _, pck, ptk = fit_lgb_weighted(Xk_tr, y_tr_s, Xk_es, y_es_s, Xk_cal, y_cal_s, Xk_te, w_tr_best)
        ap_k = float(average_precision_score(y_cal_s, pck))
        if ap_k > best_ap_k:
            best_ap_k = ap_k
            best_k = k
            best_pk_cal, best_pk_te = pck, ptk
            best_num_cols = cand_num

    # Volume R1 (com novas features + decaimento escolhido, usando P(houve_corte) R1)
    _, _, pr1_h_te = fit_lgb_weighted(Xr1_tr, y_tr_h, Xr1_es, y_es_h, Xr1_cal, y_cal_h, Xr1_te, w_tr_best)
    vol_r1 = fit_vol_weighted(Xr1_tr, Xr1_es, Xr1_te, tr, va_es, te, pr1_h_te, half_life=best_hl)

    rows.append({"Fold": split_label, "Etapa": "3_R1_SelecaoFeats_LGB", "nota": f"K={best_k}|hl={best_hl}", **eval_binary_probs(y_cal_s, best_pk_cal, y_te_s, best_pk_te), **vol_r1})

    # 5. R1_Final_Ensemble: LogReg (com melhores features + melhor half-life escolhido em Val_Cal!) + LGBM R1
    best_hl_lr = None
    plr_cal_best, plr_te_best = fit_logreg_weighted(best_num_cols, tr, y_tr_s, va_cal, y_cal_s, te, None)
    best_ap_lr = float(average_precision_score(y_cal_s, plr_cal_best))
    for hl_lr in (365.0, 180.0):
        pc_l, pt_l = fit_logreg_weighted(best_num_cols, tr, y_tr_s, va_cal, y_cal_s, te, decay_weights(tr["data_alvo"], hl_lr))
        ap_l = float(average_precision_score(y_cal_s, pc_l))
        if ap_l > best_ap_lr:
            best_ap_lr = ap_l
            best_hl_lr = hl_lr
            plr_cal_best, plr_te_best = pc_l, pt_l

    w_r1 = choose_ensemble_weight(y_cal_s, best_pk_cal, plr_cal_best)
    pens_cal = w_r1 * best_pk_cal + (1.0 - w_r1) * plr_cal_best
    pens_te = w_r1 * best_pk_te + (1.0 - w_r1) * plr_te_best

    rows.append({"Fold": split_label, "Etapa": "4_R1_Final_Ensemble", "nota": f"w={w_r1}|K={best_k}|hl={best_hl}/{best_hl_lr}", **eval_binary_probs(y_cal_s, pens_cal, y_te_s, pens_te), **vol_r1})
    rows.append({"Fold": split_label, "Etapa": "5_R1_Ens_HorizThr", "nota": f"w={w_r1}|D1-2/D3-7", **eval_horizon_thresholds(va_cal, y_cal_s, pens_cal, te, y_te_s, pens_te), **vol_r1})

    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fonte", required=True, choices=["SOLAR", "EOLICA"])
    args = parser.parse_args()
    fonte = args.fonte

    path = PROCESSED / f"{fonte.lower()}_horizon_r1.parquet"
    print(f"Carregando {path}...")
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    emb = pd.Timedelta(days=7)
    wf_folds = [
        ("F1 Verão", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
        ("F2 Outono", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
        ("F3 Inverno", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
        ("F4 Primavera", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
    ]

    wf_rows = []
    for fname, tr_e, es_e, cal_e, te_e in wf_folds:
        tr_end = pd.Timestamp(tr_e)
        es_start, es_end = tr_end + emb + pd.Timedelta(days=1), pd.Timestamp(es_e)
        cal_start, cal_end = es_end + emb + pd.Timedelta(days=1), pd.Timestamp(cal_e)
        te_start, te_end = cal_end + emb + pd.Timedelta(days=1), pd.Timestamp(te_e)

        tr = df[df["data_alvo"] <= tr_end].reset_index(drop=True)
        va_es = df[(df["data_alvo"] >= es_start) & (df["data_alvo"] <= es_end)].reset_index(drop=True)
        va_cal = df[(df["data_alvo"] >= cal_start) & (df["data_alvo"] <= cal_end)].reset_index(drop=True)
        te = df[(df["data_alvo"] >= te_start) & (df["data_alvo"] <= te_end)].reset_index(drop=True)

        wf_rows.extend(eval_split(tr, va_es, va_cal, te, fname))

    df_wf = pd.DataFrame(wf_rows)
    cols_show = ["Fold", "Etapa", "nota", "pr_auc", "prec_r70_exata", "prec_oper", "rec_oper", "fp_oper", "brier", "mae_mwh", "erro_d1_pct"]
    print(f"\n{'='*115}")
    print(f"[{fonte}] RODADA 1 — WALK-FORWARD NAS 4 ESTAÇÕES (CORTE SEVERO >=20% E VOLUME MWh)")
    print(f"{'='*115}")
    print(df_wf[cols_show].to_string(index=False))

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
    print(f"\n--- [{fonte}] MÉDIA NOS 4 TRIMESTRES (ANTES V3 vs RODADA 1) ---")
    print(avg.to_string())

    # Holdout Final (08/08 a 23/11/2026)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    ho_rows = eval_split(tr, va_es, va_cal, te, "Holdout_Final")
    df_ho = pd.DataFrame(ho_rows)
    print(f"\n--- [{fonte}] HOLDOUT FINAL (08/08 a 23/11/2026) ---")
    print(df_ho[cols_show].to_string(index=False))

    out_json = REPORTS / f"round1_{fonte.lower()}_summary.json"
    out_json.write_text(
        json.dumps(
            {
                "fonte": fonte,
                "walk_forward_folds": wf_rows,
                "walk_forward_media": avg.reset_index().to_dict(orient="records"),
                "holdout_final": ho_rows,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"\n[{fonte}] Resumo da Rodada 1 salvo em: {out_json}")


if __name__ == "__main__":
    main()
