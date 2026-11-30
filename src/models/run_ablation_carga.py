"""
Teste Incremental Controlado — Etapa A (Marco Zero ONS) vs Etapa B (+ Carga Horária Defasada).

Garantias anti-vazamento:
- Usa EXCLUSIVAMENTE a Curva de Carga Horária do ONS observada até `data_ult_ons`
  (NUNCA a carga verificada do dia alvo `data_alvo`).
- Avalia nas MESMAS 4 janelas trimestrais (Walk-Forward nas 4 estações) + Holdout final
  de 4 blocos (Treino / Val_ES / Val_Cal / Teste).
- Reporta PR-AUC, Precisão com Recall fixo em 70% (exata e operacional com limiar
  escolhido na validação), Falsos Positivos, Brier (Platt), MAE em MWh e Causa.
"""

from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, brier_score_loss, mean_absolute_error

from src.features.build_external_features import build_lagged_load_snapshots
from src.models.run_ablation_solar import (
    NUM_A,
    NUM_CARGA,
    eval_at_fixed_recall,
    fit_eval_fold,
)

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
BASE_FEAT_PATH = ROOT / "data" / "processed" / "solar_horizon_features.parquet"
OUT_FEAT_CARGA = ROOT / "data" / "processed" / "solar_horizon_carga.parquet"
OUT_JSON = ROOT / "reports" / "ablation_carga_summary.json"


def build_df_with_lagged_load() -> pd.DataFrame:
    df = pd.read_parquet(BASE_FEAT_PATH)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    sub_load, sin_load = build_lagged_load_snapshots()
    # Verificação anti-vazamento: join EXCLUSIVO por data_ult_ons (< data_alvo)
    df = df.merge(sub_load, on=["id_subsistema", "data_ult_ons"], how="left")
    df = df.merge(sin_load, on=["data_ult_ons"], how="left")

    is_off = df["alvo_eh_fds_ou_feriado"] == 1
    df["carga_diurna_esperada_mw"] = np.where(is_off, df["carga_diurna_fds_28d"], df["carga_diurna_util_28d"])
    df["carga_min_esperada_mw"] = np.where(is_off, df["carga_min_fds_28d"], df["carga_min_util_28d"])
    df["sin_carga_diurna_esperada_mw"] = np.where(is_off, df["sin_carga_diurna_fds_28d"], df["sin_carga_diurna_util_28d"])
    df["carga_relativa_esperada"] = df["carga_diurna_esperada_mw"] / np.maximum(df["carga_diurna_med_30d"], 1.0)

    assert (df["data_ult_ons"] < df["data_alvo"]).all(), "Vazamento de data!"
    assert df["ult_carga_diurna_med_mw"].notna().all(), "Nulos na carga horária!"
    df.to_parquet(OUT_FEAT_CARGA, index=False)
    return df


def main() -> None:
    print("Montando dataset com Carga Horária Defasada (sem alterar Marco Zero)...")
    df = build_df_with_lagged_load()

    emb = pd.Timedelta(days=7)
    folds = [
        ("F1 Verão (Dez/25-Fev/26)", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
        ("F2 Outono (Mar-Mai/26)", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
        ("F3 Inverno (Jun-Ago/26)", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
        ("F4 Primavera (Set-Nov/26)", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
    ]

    configs = {
        "A_ONS_MarcoZero": NUM_A,
        "B_ONS_mais_Carga": NUM_A + NUM_CARGA,
    }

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

        # Baseline 7d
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

        for cname, num_cols in configs.items():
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
    print("\n=== ABLAÇÃO WALK-FORWARD (4 ESTAÇÕES): A (ONS) vs B (+ CARGA HORÁRIA DEFASADA) ===")
    print(df_wf.to_string(index=False))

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
    print("\n=== MÉDIA NOS 4 TRIMESTRES ===")
    print(avg.to_string())

    OUT_JSON.write_text(
        json.dumps({"walk_forward": rows, "media_4_trimestres": avg.reset_index().to_dict(orient="records")}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"\nSalvo em: {OUT_JSON}")


if __name__ == "__main__":
    main()
