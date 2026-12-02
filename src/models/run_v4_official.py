"""
Pipeline Oficial Definitivo (V4 + Detector REL — Opção 1 Enxuta) — Solar e Eólica.

Combina EXCLUSIVAMENTE os componentes validados em ablação com ótimo custo x benefício:
  1. Base enxuta (`*_horizon_r1.parquet`, 129 numéricas + 5 categóricas):
     - Histórico ONS + vizinhança no ponto de conexão + calendário BR
     - Clima previsto histórico Open-Meteo Previous Runs (`ecmwf_ifs025`, D+1..D+7)
     - Clima ponderado pela Potência Instalada (MW) por subsistema e SIN
     - Cruzamento histórico Solar <-> Eólica (<= data_ult_ons, zero vazamento)
     - Patamar estrutural de 60 dias da própria usina (<= data_ult_ons)
  2. Decaimento temporal (`half-life`) e seleção `Top-K` escolhidos EXCLUSIVAMENTE em `Val_Cal`
  3. Ensemble enxuto de 2 famílias realmente complementares (`LightGBM + Regressão Logística`),
     calibrados via Platt Scaling em `Val_Cal`, com peso `w` escolhido EXCLUSIVAMENTE em `Val_Cal`
  4. Volume cortado em `MWh/dia` em 2 Etapas: `P_cal(corte > 0) * E[MWh | corte > 0]`
  5. Detector Dedicado One-vs-Rest (LightGBM + Platt em `Val_Cal`) para Causa Provável
     (`ENE` / `CNF` / `REL`), resolvendo a detecção da causa rara `REL` na Eólica.

Componentes explicitamente DESCARTADOS após ablação controlada:
  - Carga horária defasada (piorou PR-AUC e MAE nas 4 estações)
  - Temperatura prevista nas 8 capitais (piorou média das 4 estações e MAE)
  - Pesos artificiais de classe / subamostragem (distorceu probabilidades e Brier)
  - Limiar separado por horizonte D+1..2 vs D+3..7 (empate técnico)
  - CatBoost no Ensemble (ganho marginal de +0,02 a +0,24 p.p. custando 4x mais treino)

Uso:
    python -m src.models.run_v4_official --fonte SOLAR
    python -m src.models.run_v4_official --fonte EOLICA
    python -m src.models.run_v4_official --fonte EOLICA --holdout-only --export-preds
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import (
    average_precision_score,
    f1_score,
    log_loss,
    precision_recall_curve,
    precision_score,
    recall_score,
)

from src.models.run_final_evaluation import (
    CAT_COLS,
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
from src.models.shap_formatter import extract_top_shap_drivers_json

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
REPORTS = ROOT / "reports"

WF_FOLDS = [
    ("F1 Verão", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
    ("F2 Outono", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
    ("F3 Inverno", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
    ("F4 Primavera", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
]


def fit_causa_ovr(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
) -> tuple[dict, pd.DataFrame]:
    """Treina detectores One-vs-Rest calibrados (LightGBM + Platt em Val_Cal) para ENE / CNF / REL."""
    classes = ["ENE", "CNF", "REL"]
    c2i = {c: i for i, c in enumerate(classes)}

    def filt(d: pd.DataFrame) -> pd.DataFrame:
        return d[(d["y_corte_mwh"] > 0) & (d["y_causa_dia"].isin(classes))].reset_index(drop=True)

    tr_c, es_c, cal_c = filt(tr), filt(va_es), filt(va_cal)
    y_tr = tr_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_es = es_c["y_causa_dia"].map(c2i).to_numpy(int)
    y_cal = cal_c["y_causa_dia"].map(c2i).to_numpy(int)

    X_tr, X_es, X_cal, X_te_all = prepare_lgb(NUM_R1_ALL, tr_c, es_c, cal_c, te)
    w90 = decay_weights(tr_c["data_alvo"], 90.0)

    probs_te_all = np.zeros((len(te), 3), dtype=float)
    thr_opt: dict[str, float] = {}

    for cls_name, idx in c2i.items():
        _, pc, pt = fit_lgb_weighted(
            X_tr, (y_tr == idx).astype(int),
            X_es, (y_es == idx).astype(int),
            X_cal, (y_cal == idx).astype(int),
            X_te_all, w90,
        )
        probs_te_all[:, idx] = pt

        pr, rc, th = precision_recall_curve((y_cal == idx).astype(int), pc)
        f1s = 2 * pr[:-1] * rc[:-1] / np.clip(pr[:-1] + rc[:-1], 1e-9, None)
        best_i = int(np.argmax(f1s)) if len(f1s) > 0 else 0
        thr_opt[cls_name] = round(float(th[best_i]) if len(th) > 0 else 0.5, 4)

    probs_norm = probs_te_all / np.clip(probs_te_all.sum(axis=1, keepdims=True), 1e-9, None)

    mask_te = (te["y_corte_mwh"] > 0) & (te["y_causa_dia"].isin(classes))
    y_te = te.loc[mask_te, "y_causa_dia"].map(c2i).to_numpy(int)
    p_te = probs_te_all[mask_te.to_numpy()]
    p_norm_te = probs_norm[mask_te.to_numpy()]

    rel_hat = (p_te[:, 2] >= thr_opt["REL"]).astype(int)
    cnf_hat = (p_te[:, 1] >= thr_opt["CNF"]).astype(int)

    y_ovr_hat = np.zeros(len(y_te), dtype=int)
    for i in range(len(y_te)):
        r_rel = p_te[i, 2] / max(thr_opt["REL"], 1e-4)
        r_cnf = p_te[i, 1] / max(thr_opt["CNF"], 1e-4)
        if r_rel >= 1.0 and r_rel >= r_cnf:
            y_ovr_hat[i] = 2
        elif r_cnf >= 1.0:
            y_ovr_hat[i] = 1

    # Baseline última causa no mesmo subconjunto
    y_base = te.loc[mask_te, "ult_causa_conhecida"].map(c2i).fillna(0).to_numpy(int)

    metrics = {
        "n_teste_com_corte": int(len(y_te)),
        "distribuicao_real_pct": {c: round(float((y_te == i).mean() * 100.0), 2) for c, i in c2i.items()},
        "baseline_ultima_causa": {
            "macro_f1": round(float(f1_score(y_te, y_base, average="macro", zero_division=0)), 4),
            "f1_REL": round(float(f1_score(y_te == 2, y_base == 2, zero_division=0)), 4),
            "prec_REL": round(float(precision_score(y_te == 2, y_base == 2, zero_division=0)), 4),
            "rec_REL": round(float(recall_score(y_te == 2, y_base == 2, zero_division=0)), 4),
        },
        "one_vs_rest_oficial": {
            "thr_val_cal": thr_opt,
            "log_loss": round(float(log_loss(y_te, p_norm_te, labels=[0, 1, 2])), 4),
            "macro_f1": round(float(f1_score(y_te, y_ovr_hat, average="macro", zero_division=0)), 4),
            "weighted_f1": round(float(f1_score(y_te, y_ovr_hat, average="weighted", zero_division=0)), 4),
            "f1_ENE": round(float(f1_score(y_te == 0, y_ovr_hat == 0, zero_division=0)), 4),
            "f1_CNF": round(float(f1_score(y_te == 1, y_ovr_hat == 1, zero_division=0)), 4),
            "f1_REL_combinado": round(float(f1_score(y_te == 2, y_ovr_hat == 2, zero_division=0)), 4),
            "rel_detector_binario": {
                "pr_auc_REL": round(float(average_precision_score(y_te == 2, p_te[:, 2])), 4),
                "f1_REL": round(float(f1_score(y_te == 2, rel_hat, zero_division=0)), 4),
                "prec_REL": round(float(precision_score(y_te == 2, rel_hat, zero_division=0)), 4),
                "rec_REL": round(float(recall_score(y_te == 2, rel_hat, zero_division=0)), 4),
                "alertas_REL": int(rel_hat.sum()),
                "reais_REL": int((y_te == 2).sum()),
            },
            "cnf_detector_binario": {
                "pr_auc_CNF": round(float(average_precision_score(y_te == 1, p_te[:, 1])), 4),
                "f1_CNF": round(float(f1_score(y_te == 1, cnf_hat, zero_division=0)), 4),
                "prec_CNF": round(float(precision_score(y_te == 1, cnf_hat, zero_division=0)), 4),
                "rec_CNF": round(float(recall_score(y_te == 1, cnf_hat, zero_division=0)), 4),
            },
        },
    }

    causa_df = pd.DataFrame(
        {
            "prob_causa_ENE": probs_norm[:, 0].astype(np.float32),
            "prob_causa_CNF": probs_norm[:, 1].astype(np.float32),
            "prob_causa_REL": probs_norm[:, 2].astype(np.float32),
            "alerta_rel_ovr": (probs_te_all[:, 2] >= thr_opt["REL"]).astype(np.int8),
        }
    )
    return metrics, causa_df


def run_v4_split(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
    split_label: str,
    eval_causa: bool = False,
    return_preds: bool = False,
) -> tuple[dict, pd.DataFrame | None]:
    """Treina e avalia o Ensemble Oficial (LightGBM + LogReg + Volume 2 Etapas + Opcional Causa OvR)."""
    assert (va_es["data_ult_ons"] > tr["data_alvo"].max()).all(), "Vazamento Treino -> Val_ES"
    assert (va_cal["data_ult_ons"] > va_es["data_alvo"].max()).all(), "Vazamento Val_ES -> Val_Cal"
    assert (te["data_ult_ons"] > va_cal["data_alvo"].max()).all(), "Vazamento Val_Cal -> Teste"

    y_tr_s = tr["y_corte_severo_20"].to_numpy(int)
    y_es_s = va_es["y_corte_severo_20"].to_numpy(int)
    y_cal_s = va_cal["y_corte_severo_20"].to_numpy(int)
    y_te_s = te["y_corte_severo_20"].to_numpy(int)

    y_tr_h = tr["y_houve_corte"].to_numpy(int)
    y_es_h = va_es["y_houve_corte"].to_numpy(int)
    y_cal_h = va_cal["y_houve_corte"].to_numpy(int)

    Xr1_tr, Xr1_es, Xr1_cal, Xr1_te = prepare_lgb(NUM_R1_ALL, tr, va_es, va_cal, te)

    # 1. LightGBM + Decaimento temporal escolhido EXCLUSIVAMENTE em Val_Cal
    best_hl = None
    best_clf, best_pdec_cal, best_pdec_te = fit_lgb_weighted(
        Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_te, None
    )
    best_ap_cal = float(average_precision_score(y_cal_s, best_pdec_cal))

    for hl in (365.0, 180.0, 120.0):
        w_tr = decay_weights(tr["data_alvo"], hl)
        c_tmp, pc_tmp, pt_tmp = fit_lgb_weighted(
            Xr1_tr, y_tr_s, Xr1_es, y_es_s, Xr1_cal, y_cal_s, Xr1_te, w_tr
        )
        ap_c = float(average_precision_score(y_cal_s, pc_tmp))
        if ap_c > best_ap_cal:
            best_ap_cal = ap_c
            best_hl = hl
            best_clf, best_pdec_cal, best_pdec_te = c_tmp, pc_tmp, pt_tmp

    # 2. Seleção Top-K por gain escolhida EXCLUSIVAMENTE em Val_Cal
    gains = best_clf.booster_.feature_importance(importance_type="gain")
    feat_rank = pd.Series(gains, index=Xr1_tr.columns).sort_values(ascending=False)
    num_rank = [f for f in feat_rank.index if f not in CAT_COLS]

    best_k = len(NUM_R1_ALL)
    best_ap_k = best_ap_cal
    best_pk_cal, best_pk_te = best_pdec_cal, best_pdec_te
    best_num_cols = NUM_R1_ALL
    best_clf_k = best_clf
    best_X_te = Xr1_te
    w_tr_best = decay_weights(tr["data_alvo"], best_hl)

    for k in (35, 55):
        cand_num = num_rank[:k]
        Xk_tr, Xk_es, Xk_cal, Xk_te = prepare_lgb(cand_num, tr, va_es, va_cal, te)
        clf_k, pck, ptk = fit_lgb_weighted(Xk_tr, y_tr_s, Xk_es, y_es_s, Xk_cal, y_cal_s, Xk_te, w_tr_best)
        ap_k = float(average_precision_score(y_cal_s, pck))
        if ap_k > best_ap_k:
            best_ap_k = ap_k
            best_k = k
            best_pk_cal, best_pk_te = pck, ptk
            best_num_cols = cand_num
            best_clf_k = clf_k
            best_X_te = Xk_te

    # 3. Regressão Logística com decaimento escolhido em Val_Cal + Ensemble
    best_hl_lr = None
    plr_cal_best, plr_te_best = fit_logreg_weighted(best_num_cols, tr, y_tr_s, va_cal, y_cal_s, te, None)
    best_ap_lr = float(average_precision_score(y_cal_s, plr_cal_best))
    for hl_lr in (365.0, 180.0):
        pc_l, pt_l = fit_logreg_weighted(
            best_num_cols, tr, y_tr_s, va_cal, y_cal_s, te, decay_weights(tr["data_alvo"], hl_lr)
        )
        ap_l = float(average_precision_score(y_cal_s, pc_l))
        if ap_l > best_ap_lr:
            best_ap_lr = ap_l
            best_hl_lr = hl_lr
            plr_cal_best, plr_te_best = pc_l, pt_l

    w_ens = choose_ensemble_weight(y_cal_s, best_pk_cal, plr_cal_best)
    pens_cal = w_ens * best_pk_cal + (1.0 - w_ens) * plr_cal_best
    pens_te = w_ens * best_pk_te + (1.0 - w_ens) * plr_te_best

    # 4. Volume MWh (2 Etapas) com features R1 e decaimento escolhido
    _, _, pr1_h_te = fit_lgb_weighted(Xr1_tr, y_tr_h, Xr1_es, y_es_h, Xr1_cal, y_cal_h, Xr1_te, w_tr_best)
    pred_mwh_te = None
    if return_preds:
        vol_metrics, pred_mwh_te = fit_vol_weighted(
            Xr1_tr, Xr1_es, Xr1_te, tr, va_es, te, pr1_h_te, half_life=best_hl, return_preds=True
        )
    else:
        vol_metrics = fit_vol_weighted(Xr1_tr, Xr1_es, Xr1_te, tr, va_es, te, pr1_h_te, half_life=best_hl)

    cls_metrics = eval_binary_probs(y_cal_s, pens_cal, y_te_s, pens_te)
    summary = {
        "Fold": split_label,
        "modelo": "V4_Oficial_Ensemble",
        "config": f"w={w_ens}|K={best_k}|hl={best_hl}/{best_hl_lr}",
        **cls_metrics,
        **vol_metrics,
    }

    causa_df = None
    if eval_causa:
        causa_metrics, causa_df = fit_causa_ovr(tr, va_es, va_cal, te)
        summary["causa_ovr"] = causa_metrics

    preds_df = None
    if return_preds:
        preds_df = te[
            ["id_ons", "id_subsistema", "id_estado", "data_emissao", "data_alvo", "horizonte",
             "y_houve_corte", "y_corte_severo_20", "y_corte_mwh", "y_causa_dia"]
        ].copy().reset_index(drop=True)
        preds_df["prob_corte_severo_20"] = pens_te.astype(np.float32)
        preds_df["prob_houve_corte"] = pr1_h_te.astype(np.float32)
        preds_df["mwh_previsto"] = pred_mwh_te.astype(np.float32)
        preds_df["alerta_operacional"] = (pens_te >= cls_metrics["limiar_val"]).astype(np.int8)
        preds_df["shap_drivers_json"] = extract_top_shap_drivers_json(best_clf_k, best_X_te, te, top_n=4)
        if causa_df is not None:
            preds_df = pd.concat([preds_df, causa_df], axis=1)

    return summary, preds_df


def main() -> None:
    parser = argparse.ArgumentParser(description="Executa o pipeline oficial V4 (LGBM + LogReg + Detector REL).")
    parser.add_argument("--fonte", required=True, choices=["SOLAR", "EOLICA"])
    parser.add_argument("--holdout-only", action="store_true", help="Roda apenas o Holdout Final (mais rápido).")
    parser.add_argument("--export-preds", action="store_true", help="Salva previsões do Holdout em parquet.")
    args = parser.parse_args()
    fonte = args.fonte

    path = PROCESSED / f"{fonte.lower()}_horizon_r1.parquet"
    if not path.exists():
        raise FileNotFoundError(
            f"Arquivo {path} não encontrado. Rode antes: python -m src.features.build_round1_features"
        )

    print(f"[{fonte}] Carregando {path}...", flush=True)
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    emb = pd.Timedelta(days=7)
    wf_results = []

    if not args.holdout_only:
        for fname, tr_e, es_e, cal_e, te_e in WF_FOLDS:
            tr_end = pd.Timestamp(tr_e)
            es_start, es_end = tr_end + emb + pd.Timedelta(days=1), pd.Timestamp(es_e)
            cal_start, cal_end = es_end + emb + pd.Timedelta(days=1), pd.Timestamp(cal_e)
            te_start, te_end = cal_end + emb + pd.Timedelta(days=1), pd.Timestamp(te_e)

            tr = df[df["data_alvo"] <= tr_end].reset_index(drop=True)
            va_es = df[(df["data_alvo"] >= es_start) & (df["data_alvo"] <= es_end)].reset_index(drop=True)
            va_cal = df[(df["data_alvo"] >= cal_start) & (df["data_alvo"] <= cal_end)].reset_index(drop=True)
            te = df[(df["data_alvo"] >= te_start) & (df["data_alvo"] <= te_end)].reset_index(drop=True)

            res, _ = run_v4_split(tr, va_es, va_cal, te, fname, eval_causa=False)
            wf_results.append(res)
            print(f"  {fname}: PR-AUC={res['pr_auc']:.4f} | Prec@R70={res['prec_r70_exata']:.4f} | FP={res['fp_oper']} | MAE={res['mae_mwh']:.2f} ({res['config']})", flush=True)

    # Holdout Final (08/08 a 23/11/2026) + Detector One-vs-Rest de Causa (ENE/CNF/REL)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    ho_res, ho_preds = run_v4_split(tr, va_es, va_cal, te, "Holdout_Final", eval_causa=True, return_preds=args.export_preds)
    print(f"  Holdout Final: PR-AUC={ho_res['pr_auc']:.4f} | Prec@R70={ho_res['prec_r70_exata']:.4f} | FP={ho_res['fp_oper']} | MAE={ho_res['mae_mwh']:.2f} ({ho_res['config']})", flush=True)
    if "causa_ovr" in ho_res:
        rel_info = ho_res["causa_ovr"]["one_vs_rest_oficial"]["rel_detector_binario"]
        print(f"  Detector REL (OvR): PR-AUC={rel_info['pr_auc_REL']:.4f} | F1={rel_info['f1_REL']:.4f} | Prec={rel_info['prec_REL']:.4f} | Rec={rel_info['rec_REL']:.4f}", flush=True)

    if args.export_preds and ho_preds is not None:
        pred_path = REPORTS / f"v4_holdout_preds_{fonte.lower()}.parquet"
        ho_preds.to_parquet(pred_path, index=False)
        print(f"[{fonte}] Previsões do Holdout salvas em: {pred_path}", flush=True)

    out_json = REPORTS / f"v4_official_{fonte.lower()}_run.json"
    out_json.write_text(
        json.dumps({"fonte": fonte, "walk_forward": wf_results, "holdout_final": ho_res}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"[{fonte}] Execução oficial V4 salva em: {out_json}", flush=True)


if __name__ == "__main__":
    main()
