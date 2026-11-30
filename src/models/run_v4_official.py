"""
Pipeline Oficial V4 (Rodada 1 Consolidada) — Previsão de Curtailment (Solar e Eólica).

Inclui EXCLUSIVAMENTE os componentes validados em ablação nas 4 estações (Walk-Forward):
  1. Base ONS (histórico + vizinhança no ponto de conexão + calendário BR)
  2. Clima previsto histórico Open-Meteo Previous Runs (ecmwf_ifs025, D+1..D+7)
  3. Features físicas Rodada 1:
     - Clima ponderado pela Potência Instalada (MW) por subsistema e SIN
     - Cruzamento histórico Solar <-> Eólica no mesmo subsistema (<= data_ult_ons)
     - Patamar estrutural de 60 dias da própria usina (<= data_ult_ons)
  4. Decaimento temporal com half-life selecionado EXCLUSIVAMENTE em Val_Cal
  5. Seleção de features Top-K por gain selecionada EXCLUSIVAMENTE em Val_Cal
  6. Ensemble LightGBM + Regressão Logística com calibração Platt Scaling em Val_Cal
  7. Volume cortado em MWh/dia em 2 Etapas (P_cal(corte > 0) * E[MWh | corte > 0])

Componentes explicitamente REMOVIDOS após ablação:
  - Carga horária defasada (piorou PR-AUC e MAE nas 4 estações)
  - Limiar separado por horizonte D+1..2 vs D+3..7 (empate técnico — descartado)
  - Pesos artificiais de classe / subamostragem (distorceu calibração e Brier)

Uso:
    python -m src.models.run_v4_official --fonte SOLAR
    python -m src.models.run_v4_official --fonte EOLICA
    python -m src.models.run_v4_official --fonte SOLAR --holdout-only --export-preds
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score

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


def run_v4_split(
    tr: pd.DataFrame,
    va_es: pd.DataFrame,
    va_cal: pd.DataFrame,
    te: pd.DataFrame,
    split_label: str,
    return_preds: bool = False,
) -> tuple[dict, pd.DataFrame | None]:
    """Treina e avalia o Ensemble V4 Oficial em um split temporal de 4 blocos (embargo >= 7d)."""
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
    vol_metrics = fit_vol_weighted(Xr1_tr, Xr1_es, Xr1_te, tr, va_es, te, pr1_h_te, half_life=best_hl)

    cls_metrics = eval_binary_probs(y_cal_s, pens_cal, y_te_s, pens_te)
    summary = {
        "Fold": split_label,
        "modelo": "V4_Rodada1_Ensemble",
        "config": f"w={w_ens}|K={best_k}|hl={best_hl}/{best_hl_lr}",
        **cls_metrics,
        **vol_metrics,
    }

    preds_df = None
    if return_preds:
        preds_df = te[["id_ons", "id_subsistema", "id_estado", "data_emissao", "data_alvo", "horizonte", "y_houve_corte", "y_corte_severo_20", "y_corte_mwh"]].copy()
        preds_df["prob_corte_severo_20"] = pens_te
        preds_df["prob_houve_corte"] = pr1_h_te
        preds_df["alerta_operacional"] = (pens_te >= cls_metrics["limiar_val"]).astype(int)

    return summary, preds_df


def main() -> None:
    parser = argparse.ArgumentParser(description="Executa o pipeline oficial V4 (Rodada 1 Consolidada).")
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

    print(f"[{fonte}] Carregando {path}...")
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

            res, _ = run_v4_split(tr, va_es, va_cal, te, fname)
            wf_results.append(res)
            print(f"  {fname}: PR-AUC={res['pr_auc']:.4f} | Prec@R70={res['prec_r70_exata']:.4f} | FP={res['fp_oper']} | MAE={res['mae_mwh']:.2f} ({res['config']})")

    # Holdout Final (08/08 a 23/11/2026)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    ho_res, ho_preds = run_v4_split(tr, va_es, va_cal, te, "Holdout_Final", return_preds=args.export_preds)
    print(f"  Holdout Final: PR-AUC={ho_res['pr_auc']:.4f} | Prec@R70={ho_res['prec_r70_exata']:.4f} | FP={ho_res['fp_oper']} | MAE={ho_res['mae_mwh']:.2f} ({ho_res['config']})")

    if args.export_preds and ho_preds is not None:
        pred_path = REPORTS / f"v4_holdout_preds_{fonte.lower()}.parquet"
        ho_preds.to_parquet(pred_path, index=False)
        print(f"[{fonte}] Previsões do Holdout salvas em: {pred_path}")

    out_json = REPORTS / f"v4_official_{fonte.lower()}_run.json"
    out_json.write_text(
        json.dumps({"fonte": fonte, "walk_forward": wf_results, "holdout_final": ho_res}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"[{fonte}] Execução oficial V4 salva em: {out_json}")


if __name__ == "__main__":
    main()
