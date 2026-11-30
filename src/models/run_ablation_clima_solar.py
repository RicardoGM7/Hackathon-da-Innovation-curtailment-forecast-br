"""
Estudo de Ablação Controlado (Solar, 81 ativos com 100% de clima ECMWF EXATO em disco).

Compara rigorosamente, nas MESMAS linhas e MESMAS 4 janelas trimestrais (Walk-Forward)
+ Holdout Final de 4 blocos (Treino / Val_ES / Val_Cal / Teste intocado):
  - 0_Baseline_Med7d          : Média móvel de 7 dias
  - A_ONS_MarcoZero           : Histórico ONS + vizinhança + calendário BR (intacto)
  - B_ONS_mais_CargaRel       : A + 4 razões relativas de Carga Horária defasada (sem MW absolutos!)
  - C_ONS_mais_ClimaECMWF     : A + Clima Previsto ECMWF (ecmwf_ifs025, D+h exato) + Potência Oficial
  - D_ONS_CargaRel_ClimaECMWF : A + Carga relativa + Clima Previsto ECMWF + Potência Oficial
  - LogReg_C_Clima            : Regressão Logística na Config C (para medir ganho não-linear do LightGBM)

Nota de transparência:
- 81 de 90 ativos solares (90,0% da base, 51/58 clusters) possuem clima ECMWF 100% exato
  em disco (0,0% nulos em irradiação e vento 100m em todos os 7 horizontes D+1..D+7).
- Os 9 ativos restantes (no norte de CE/RN/PI, 7 clusters pendentes da quota diária gratuita)
  NÃO são aproximados com clusters distantes; ficam fora desta ablação para não introduzir ruído
  e entram assim que a quota diária do Open-Meteo resetar.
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
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    classification_report,
    log_loss,
    mean_absolute_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from src.models.run_ablation_solar import (
    CAT_COLS,
    NUM_A,
    SEED,
    eval_at_fixed_recall,
    fit_eval_fold,
    prepare_lgb,
)

warnings.filterwarnings("ignore")

ROOT = Path(__file__).resolve().parents[2]
CARGA_FEAT_PATH = ROOT / "data" / "processed" / "solar_horizon_carga.parquet"
CADASTRO_PATH = ROOT / "data" / "interim" / "ativos_cadastro.parquet"
CLIMA_PATH = ROOT / "data" / "raw" / "clima_open_meteo" / "clima_previsto_diario_ecmwf.parquet"
OUT_ENRICHED_EXACT = ROOT / "data" / "processed" / "solar_horizon_clima_exato.parquet"
REPORTS_DIR = ROOT / "reports"
FIG_DIR = REPORTS_DIR / "figures"

# Apenas 4 razões ADIMENSIONAIS de Carga Horária defasada (sem MW absolutos com tendência!)
NUM_CARGA_REL = [
    "ult_carga_razao_diurna_ponta",
    "carga_tendencia_7_30",
    "carga_queda_fds_pct",
    "carga_relativa_esperada",
]

# Clima Previsto ECMWF (D+h exato, fuso America/Sao_Paulo) + Potência Oficial
NUM_CLIMA = [
    "potencia_instalada_mw", "n_usinas_no_conjunto",
    "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
    "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    "sub_rad_prev_kwh", "sub_nuvem_prev_pct", "sub_vento100m_prev_ms", "sub_vento100m_cubo_prev",
    "potencial_solar_proxy_mwh",
    "rad_vs_ref_hist",
]

CONFIGS = {
    "A_ONS_MarcoZero": NUM_A,
    "B_ONS_mais_CargaRel": NUM_A + NUM_CARGA_REL,
    "C_ONS_mais_ClimaECMWF": NUM_A + NUM_CLIMA,
    "D_ONS_CargaRel_Clima": NUM_A + NUM_CARGA_REL + NUM_CLIMA,
}


def build_exact_solar_climate_df() -> pd.DataFrame:
    df = pd.read_parquet(CARGA_FEAT_PATH)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    cad = pd.read_parquet(CADASTRO_PATH)
    cad_sol = cad[cad["fonte"] == "SOLAR"][
        ["id_ons", "potencia_instalada_mw", "n_usinas_no_conjunto", "origem_coordenada", "granularidade_coordenada", "cluster_clima_id"]
    ].drop_duplicates("id_ons")

    clima = pd.read_parquet(CLIMA_PATH)
    clima["data_alvo"] = pd.to_datetime(clima["data_alvo"])
    clima["horizonte"] = clima["horizonte"].astype(np.int8)

    done_clusters = set(clima["cluster_clima_id"].unique())
    cad_sol_exact = cad_sol[cad_sol["cluster_clima_id"].isin(done_clusters)].copy()

    # Filtra APENAS os 81 ativos com clima ECMWF exato (zero interpolação/aproximação!)
    df = df.merge(cad_sol_exact, on="id_ons", how="inner")

    clima_cols = [
        "cluster_clima_id", "data_alvo", "horizonte",
        "rad_kwh_m2", "rad_pico_wm2", "rad_diurna_med_wm2", "nuvem_diurna_med_pct",
        "vento100m_med_ms", "vento100m_max_ms", "vento100m_cubo_med",
    ]
    df = df.merge(clima[clima_cols], on=["cluster_clima_id", "data_alvo", "horizonte"], how="left")

    # Clima previsto regional (média no subsistema usando os clusters disponíveis em disco)
    cad_sub = cad[["id_subsistema", "fonte", "cluster_clima_id"]].drop_duplicates()
    clima_sub_sol = (
        clima.merge(cad_sub[cad_sub["fonte"] == "SOLAR"][["id_subsistema", "cluster_clima_id"]], on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(sub_rad_prev_kwh=("rad_kwh_m2", "mean"), sub_nuvem_prev_pct=("nuvem_diurna_med_pct", "mean"))
    )
    clima_sub_eol = (
        clima.merge(cad_sub[cad_sub["fonte"] == "EOLICA"][["id_subsistema", "cluster_clima_id"]], on="cluster_clima_id", how="inner")
        .groupby(["id_subsistema", "data_alvo", "horizonte"], as_index=False)
        .agg(sub_vento100m_prev_ms=("vento100m_med_ms", "mean"), sub_vento100m_cubo_prev=("vento100m_cubo_med", "mean"))
    )
    df = df.merge(clima_sub_sol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")
    df = df.merge(clima_sub_eol, on=["id_subsistema", "data_alvo", "horizonte"], how="left")

    # Interações físicas puras (100% sem vazamento)
    df["potencial_solar_proxy_mwh"] = df["potencia_instalada_mw"] * df["rad_kwh_m2"]
    df["rad_vs_ref_hist"] = df["potencial_solar_proxy_mwh"] / np.maximum(df["ref_mwh_med_30d"], 1.0)

    # Garantias de cobertura e anti-vazamento
    assert (df["data_ult_ons"] <= df["data_emissao"]).all()
    assert (df["data_emissao"] < df["data_alvo"]).all()
    assert df["rad_kwh_m2"].notna().all(), "Há nulos em rad_kwh_m2!"
    assert df["vento100m_med_ms"].notna().all(), "Há nulos em vento100m_med_ms!"

    df.to_parquet(OUT_ENRICHED_EXACT, index=False)
    print(
        f"Dataset Solar + Clima Exato salvo: {len(df):,} linhas | {df['id_ons'].nunique()} ativos solares "
        f"| nulos rad={df['rad_kwh_m2'].isna().mean()*100:.2f}% | nulos nuvem={df['nuvem_diurna_med_pct'].isna().mean()*100:.2f}%"
    )
    return df


def main() -> None:
    df = build_exact_solar_climate_df()

    # 1. Walk-Forward nas 4 estações
    print("\n" + "=" * 105)
    print("1. ABLAÇÃO INCREMENTAL EM WALK-FORWARD (4 ESTAÇÕES | 81 ATIVOS SOLARES COM CLIMA ECMWF EXATO)")
    print("=" * 105)

    emb = pd.Timedelta(days=7)
    folds = [
        ("F1 Verão (Dez/25-Fev/26)", "2025-07-31", "2025-09-30", "2025-11-30", "2026-02-28"),
        ("F2 Outono (Mar-Mai/26)", "2025-10-31", "2025-12-31", "2026-02-28", "2026-05-31"),
        ("F3 Inverno (Jun-Ago/26)", "2026-01-31", "2026-03-31", "2026-05-31", "2026-08-31"),
        ("F4 Primavera (Set-Nov/26)", "2026-04-30", "2026-06-30", "2026-08-31", "2026-11-23"),
    ]

    wf_rows = []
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
        wf_rows.append(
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
            wf_rows.append(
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

    df_wf = pd.DataFrame(wf_rows)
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
    print("\n--- MÉDIA NOS 4 TRIMESTRES (WALK-FORWARD) ---")
    print(avg.to_string())

    # 2. Holdout final 4 blocos (08/08 a 23/11/2026) + LogReg vs LightGBM + Causa + SHAP
    print("\n" + "=" * 105)
    print("2. HOLDOUT FINAL 4 BLOCOS (Teste: 08/08/2026 a 23/11/2026)")
    print("=" * 105)
    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    ho_rows = []
    clf_c, X_te_c = None, None
    for cname, num_cols in CONFIGS.items():
        m, clf, X_te = fit_eval_fold(tr, va_es, va_cal, te, num_cols)
        ho_rows.append({"Modelo": f"LightGBM ({cname})", **m})
        if cname == "C_ONS_mais_ClimaECMWF":
            clf_c, X_te_c = clf, X_te

    # Regressão Logística na Config C para medir distanciamento não-linear do LightGBM!
    num_c = CONFIGS["C_ONS_mais_ClimaECMWF"]
    pre = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), num_c),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=True), CAT_COLS),
        ]
    )
    lr = Pipeline([("pre", pre), ("lr", LogisticRegression(max_iter=300, C=0.5, random_state=SEED))])
    lr.fit(tr[num_c + CAT_COLS], tr["y_corte_severo_20"].to_numpy(int))
    p_cal_lr = lr.predict_proba(va_cal[num_c + CAT_COLS])[:, 1]
    p_te_lr = lr.predict_proba(te[num_c + CAT_COLS])[:, 1]
    r70_lr = eval_at_fixed_recall(va_cal["y_corte_severo_20"].to_numpy(int), p_cal_lr, te["y_corte_severo_20"].to_numpy(int), p_te_lr, 0.70)
    ho_rows.append(
        {
            "Modelo": "Regressão Logística (C_ONS_mais_ClimaECMWF)",
            "pr_auc": round(float(average_precision_score(te["y_corte_severo_20"], p_te_lr)), 4),
            "brier": round(float(brier_score_loss(te["y_corte_severo_20"], p_te_lr)), 4),
            "pr_auc_houve": None,
            "brier_houve": None,
            "mae_mwh": None,
            "rmse_mwh": None,
            **r70_lr,
        }
    )

    df_ho = pd.DataFrame(ho_rows)
    print(
        df_ho[["Modelo", "pr_auc", "prec_exata_r70", "prec_oper_r70", "rec_oper_r70", "fp_oper_r70", "brier", "mae_mwh"]].to_string(index=False)
    )

    # Tarefa 3 (Causa ENE/CNF/REL) — A vs C
    print("\n--- TAREFA 3 (CAUSA ENE / CNF / REL): A (ONS) vs C (+ CLIMA ECMWF) ---")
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
    for cname in ("A_ONS_MarcoZero", "C_ONS_mais_ClimaECMWF", "D_ONS_CargaRel_Clima"):
        X_tr_m, X_es_m, _, X_te_m = prepare_lgb(CONFIGS[cname], tr, va_es, va_cal, te)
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

    # 3. Figuras 06 (Ablação 4 estações) e 07 (SHAP Config C)
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    plt.rcParams.update({"figure.dpi": 140, "axes.grid": True, "grid.alpha": 0.3})

    fig, axes = plt.subplots(1, 3, figsize=(14.5, 4.7))
    f_list = df_wf["Fold"].unique()
    short_f = ["Verão\n(Dez-Fev)", "Outono\n(Mar-Mai)", "Inverno\n(Jun-Ago)", "Primavera\n(Set-Nov)"]
    fx = np.arange(len(f_list))
    styles = [
        ("0_Baseline_Med7d", "Baseline 7d", "#94a3b8", "o--"),
        ("A_ONS_MarcoZero", "A: ONS (Marco Zero)", "#2563eb", "s-"),
        ("B_ONS_mais_CargaRel", "B: + Carga Relativa", "#d97706", "^:"),
        ("C_ONS_mais_ClimaECMWF", "C: + Clima ECMWF", "#16a34a", "D-"),
    ]
    for col, title, ylabel, ax in [
        ("PR_AUC", "PR-AUC (Corte Severo >=20%)", "PR-AUC (maior = melhor)", axes[0]),
        ("Prec_R70_Exata", "Precisão com Recall = 70%", "Precisão @ Recall=70%", axes[1]),
        ("MAE_MWh", "Erro de Volume (MWh/dia)", "MAE MWh (menor = melhor)", axes[2]),
    ]:
        for cfg, lbl, color, fmt in styles:
            vals = df_wf[df_wf["Config"] == cfg].set_index("Fold").loc[f_list, col].to_numpy()
            ax.plot(fx, vals, fmt, color=color, linewidth=2.1, markersize=5.5, label=lbl)
        ax.set_xticks(fx)
        ax.set_xticklabels(short_f)
        ax.set_title(title, fontsize=10.5, fontweight="bold")
        ax.set_ylabel(ylabel)
        ax.legend(fontsize=8)
    fig.suptitle("Ablação nas 4 Estações — Impacto do Clima Previsto ECMWF (81 Ativos Solares | D+1 a D+7)", fontweight="bold")
    fig.tight_layout()
    fig.savefig(FIG_DIR / "06_ablacao_ons_carga_clima.png")
    plt.close(fig)

    # SHAP Config C
    print("\nCalculando SHAP (TreeExplainer) para Config C (ONS + Clima ECMWF)...")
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
    print("Top 15 features SHAP (Config C — ONS + Clima ECMWF):")
    print(top_df.round(4).to_string(index=False))

    fig, ax = plt.subplots(figsize=(10, 5.8))
    top_rev = top_df.iloc[::-1]
    colors = ["#16a34a" if f in NUM_CLIMA else "#2563eb" for f in top_rev["feature"]]
    ax.barh(top_rev["feature"], top_rev["mean_abs_shap"], color=colors, alpha=0.88)
    ax.set_xlabel("Importância média |SHAP| (impacto no risco de corte severo)")
    ax.set_title("Top 15 Features SHAP — ONS + Clima ECMWF (Azul=ONS/Calendário | Verde=Clima ECMWF)")
    fig.tight_layout()
    fig.savefig(FIG_DIR / "07_shap_modelo_completo.png")
    plt.close(fig)

    out_json = REPORTS_DIR / "ablation_clima_solar_summary.json"
    out_json.write_text(
        json.dumps(
            {
                "n_ativos_solares_exatos": int(df["id_ons"].nunique()),
                "walk_forward": wf_rows,
                "walk_forward_media": avg.reset_index().to_dict(orient="records"),
                "holdout_final": ho_rows,
                "holdout_causa": cause_rows,
                "shap_top15_config_c": top_df.round(5).to_dict(orient="records"),
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"\nResumo salvo em: {out_json}")
    print(f"Figuras 06 e 07 salvas em: {FIG_DIR}")


if __name__ == "__main__":
    main()
