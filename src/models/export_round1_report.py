"""
Consolida os resultados oficiais da Rodada 1 (Versão V4 Oficial) a partir dos JSONs
gerados nas avaliações controladas (V3 + Rodada 1), sem incluir etapas descartadas
(como limiar separado por horizonte).

Gera:
  - reports/official_v4_summary.json
  - reports/figures/10_rodada1_ganhos_solar_eolica.png

Uso:
    python -m src.models.export_round1_report
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / "reports"
FIG_DIR = REPORTS / "figures"
FIG_DIR.mkdir(parents=True, exist_ok=True)


def load_json(path: Path) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def pick_by(rows: list[dict], key: str, val: str) -> dict:
    for r in rows:
        if r.get(key) == val:
            return r
    raise KeyError(f"Não encontrado {key}={val}")


def build_source_summary(fonte: str, v3_path: Path, r1_path: Path) -> dict:
    v3 = load_json(v3_path)
    r1 = load_json(r1_path)

    v3_wf = v3["walk_forward_media"]
    r1_wf = r1["walk_forward_media"]

    base = pick_by(v3_wf, "Modelo", "0_Baseline_Med7d")
    ons = pick_by(v3_wf, "Modelo", "A_LGBM_ONS")
    v3_lgb = pick_by(r1_wf, "Etapa", "0_V3_Atual_LGB")
    v3_ens = pick_by(r1_wf, "Etapa", "0_V3_Atual_Ensemble")
    r1_feats = pick_by(r1_wf, "Etapa", "1_R1_NovasFeats_LGB")
    r1_decay = pick_by(r1_wf, "Etapa", "2_R1_Decaimento_LGB")
    r1_topk = pick_by(r1_wf, "Etapa", "3_R1_SelecaoFeats_LGB")
    r1_ens = pick_by(r1_wf, "Etapa", "4_R1_Final_Ensemble")

    ho_v3 = pick_by(r1["holdout_final"], "Etapa", "0_V3_Atual_Ensemble")
    ho_r1 = pick_by(r1["holdout_final"], "Etapa", "4_R1_Final_Ensemble")

    # Comparativo por estação (V3 Ensemble vs R1 Ensemble)
    seasons = []
    for fold_name in ["F1 Verão", "F2 Outono", "F3 Inverno", "F4 Primavera"]:
        f_v3 = [r for r in r1["walk_forward_folds"] if r["Fold"] == fold_name and r["Etapa"] == "0_V3_Atual_Ensemble"][0]
        f_r1 = [r for r in r1["walk_forward_folds"] if r["Fold"] == fold_name and r["Etapa"] == "4_R1_Final_Ensemble"][0]
        f_v3_lgb = [r for r in r1["walk_forward_folds"] if r["Fold"] == fold_name and r["Etapa"] == "0_V3_Atual_LGB"][0]
        f_r1_lgb = [r for r in r1["walk_forward_folds"] if r["Fold"] == fold_name and r["Etapa"] == "3_R1_SelecaoFeats_LGB"][0]
        seasons.append({
            "fold": fold_name,
            "v3_ens_pr_auc": f_v3["pr_auc"],
            "v4_ens_pr_auc": f_r1["pr_auc"],
            "delta_ens_pr_auc": round(f_r1["pr_auc"] - f_v3["pr_auc"], 4),
            "v3_lgb_pr_auc": f_v3_lgb["pr_auc"],
            "v4_lgb_pr_auc": f_r1_lgb["pr_auc"],
            "v3_ens_prec_r70": f_v3["prec_r70_exata"],
            "v4_ens_prec_r70": f_r1["prec_r70_exata"],
            "v3_ens_fp": f_v3["fp_oper"],
            "v4_ens_fp": f_r1["fp_oper"],
            "v3_mae_mwh": f_v3["mae_mwh"],
            "v4_mae_mwh": f_r1["mae_mwh"],
            "v4_config": f_r1["nota"],
        })

    return {
        "fonte": fonte,
        "n_ativos": v3["n_ativos"],
        "n_linhas": v3["n_linhas"],
        "walk_forward_evolucao": [
            {
                "etapa": "0_Baseline_Med7d",
                "pr_auc": round(base["PR_AUC_med"], 4),
                "prec_r70": round(base["Prec_R70_Exata_med"], 4),
                "prec_oper": round(base["Prec_Oper_med"], 4),
                "rec_oper": round(base["Rec_Oper_med"], 4),
                "fp_total": int(base["FP_Oper_total"]),
                "brier": round(base["Brier_med"], 4),
                "mae_mwh": round(base["MAE_MWh_med"], 2),
            },
            {
                "etapa": "1_LGBM_ONS",
                "pr_auc": round(ons["PR_AUC_med"], 4),
                "prec_r70": round(ons["Prec_R70_Exata_med"], 4),
                "prec_oper": round(ons["Prec_Oper_med"], 4),
                "rec_oper": round(ons["Rec_Oper_med"], 4),
                "fp_total": int(ons["FP_Oper_total"]),
                "brier": round(ons["Brier_med"], 4),
                "mae_mwh": round(ons["MAE_MWh_med"], 2),
            },
            {
                "etapa": "2_V3_Ensemble_ECMWF",
                "pr_auc": round(v3_ens["PR_AUC_med"], 4),
                "prec_r70": round(v3_ens["Prec_R70_Exata_med"], 4),
                "prec_oper": round(v3_ens["Prec_Oper_med"], 4),
                "rec_oper": round(v3_ens["Rec_Oper_med"], 4),
                "fp_total": int(v3_ens["FP_Oper_total"]),
                "brier": round(v3_ens["Brier_med"], 4),
                "mae_mwh": round(v3_ens["MAE_MWh_med"], 2),
                "erro_d1_pct": round(v3_ens["Erro_D1_med"], 2),
            },
            {
                "etapa": "3_V4_Rodada1_Ensemble",
                "pr_auc": round(r1_ens["PR_AUC_med"], 4),
                "prec_r70": round(r1_ens["Prec_R70_Exata_med"], 4),
                "prec_oper": round(r1_ens["Prec_Oper_med"], 4),
                "rec_oper": round(r1_ens["Rec_Oper_med"], 4),
                "fp_total": int(r1_ens["FP_Oper_total"]),
                "brier": round(r1_ens["Brier_med"], 4),
                "mae_mwh": round(r1_ens["MAE_MWh_med"], 2),
                "erro_d1_pct": round(r1_ens["Erro_D1_med"], 2),
            },
        ],
        "ablacao_r1_lgb": {
            "v3_lgb_pr_auc": round(v3_lgb["PR_AUC_med"], 4),
            "r1_novas_feats_pr_auc": round(r1_feats["PR_AUC_med"], 4),
            "r1_decaimento_pr_auc": round(r1_decay["PR_AUC_med"], 4),
            "r1_selecao_topk_pr_auc": round(r1_topk["PR_AUC_med"], 4),
            "v3_lgb_prec_r70": round(v3_lgb["Prec_R70_Exata_med"], 4),
            "r1_novas_feats_prec_r70": round(r1_feats["Prec_R70_Exata_med"], 4),
            "r1_decaimento_prec_r70": round(r1_decay["Prec_R70_Exata_med"], 4),
            "r1_selecao_topk_prec_r70": round(r1_topk["Prec_R70_Exata_med"], 4),
        },
        "por_estacao": seasons,
        "holdout_final": {
            "periodo": "2026-08-08 a 2026-11-23",
            "v3_ensemble": {
                "pr_auc": ho_v3["pr_auc"],
                "prec_r70": ho_v3["prec_r70_exata"],
                "prec_oper": ho_v3["prec_oper"],
                "rec_oper": ho_v3["rec_oper"],
                "fp_oper": ho_v3["fp_oper"],
                "brier": ho_v3["brier"],
                "mae_mwh": ho_v3["mae_mwh"],
                "erro_d1_pct": ho_v3["erro_d1_pct"],
            },
            "v4_rodada1_ensemble": {
                "pr_auc": ho_r1["pr_auc"],
                "prec_r70": ho_r1["prec_r70_exata"],
                "prec_oper": ho_r1["prec_oper"],
                "rec_oper": ho_r1["rec_oper"],
                "fp_oper": ho_r1["fp_oper"],
                "brier": ho_r1["brier"],
                "mae_mwh": ho_r1["mae_mwh"],
                "erro_d1_pct": ho_r1["erro_d1_pct"],
                "config": ho_r1["nota"],
            },
        },
        "ganhos_v4_vs_baseline": {
            "delta_pr_auc_pp": round((r1_ens["PR_AUC_med"] - base["PR_AUC_med"]) * 100, 2),
            "delta_prec_r70_pp": round((r1_ens["Prec_R70_Exata_med"] - base["Prec_R70_Exata_med"]) * 100, 2),
            "reducao_fp_pct": round((1 - r1_ens["FP_Oper_total"] / base["FP_Oper_total"]) * 100, 1),
            "reducao_mae_pct": round((1 - r1_ens["MAE_MWh_med"] / base["MAE_MWh_med"]) * 100, 1),
        },
        "ganhos_v4_vs_v3": {
            "delta_pr_auc_pp": round((r1_ens["PR_AUC_med"] - v3_ens["PR_AUC_med"]) * 100, 2),
            "delta_prec_r70_pp": round((r1_ens["Prec_R70_Exata_med"] - v3_ens["Prec_R70_Exata_med"]) * 100, 2),
            "reducao_fp_pct": round((1 - r1_ens["FP_Oper_total"] / v3_ens["FP_Oper_total"]) * 100, 1),
            "reducao_mae_pct": round((1 - r1_ens["MAE_MWh_med"] / v3_ens["MAE_MWh_med"]) * 100, 1),
        },
    }


def make_figure(solar: dict, eolica: dict) -> Path:
    plt.rcParams.update({
        "font.size": 10,
        "axes.titlesize": 11.5,
        "axes.titleweight": "bold",
        "axes.grid": True,
        "grid.alpha": 0.25,
    })

    fig, axes = plt.subplots(2, 2, figsize=(14.5, 9.5), dpi=160)
    fig.suptitle(
        "Consolidação V4 (Rodada 1) — Evolução Completa em Solar (90 ativos) e Eólica (180 ativos)",
        fontsize=14,
        fontweight="bold",
        y=0.98,
    )

    c_solar = "#F59E0B"
    c_eol = "#0EA5E9"
    c_v3 = "#94A3B8"
    c_v4_sol = "#D97706"
    c_v4_eol = "#0284C7"

    # Painel A: Evolução PR-AUC (Walk-Forward 4 Estações)
    ax = axes[0, 0]
    labels = ["Baseline\n7 dias", "LGBM\nsó ONS", "V3 Ensemble\n+ECMWF", "V4 Rodada 1\n(Oficial)"]
    sol_pr = [e["pr_auc"] for e in solar["walk_forward_evolucao"]]
    eol_pr = [e["pr_auc"] for e in eolica["walk_forward_evolucao"]]
    x = np.arange(len(labels))
    w = 0.36
    b1 = ax.bar(x - w / 2, sol_pr, width=w, label="Solar (90 ativos)", color=c_solar, edgecolor="#78350F", linewidth=0.6)
    b2 = ax.bar(x + w / 2, eol_pr, width=w, label="Eólica (180 ativos)", color=c_eol, edgecolor="#0C4A6E", linewidth=0.6)
    ax.axhline(0.80, color="#16A34A", linestyle="--", linewidth=1.2, alpha=0.8, label="Marco 0,80")
    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.008, f"{h:.3f}", ha="center", va="bottom", fontsize=8.5, fontweight="bold")
    ax.set_xticks(x)
    ax.set_xticklabels(labels)
    ax.set_ylim(0.50, 0.90)
    ax.set_ylabel("PR-AUC Médio (4 Estações)")
    ax.set_title("A) Evolução do PR-AUC Médio nas 4 Estações")
    ax.legend(loc="lower right", frameon=True)

    # Painel B: Precisão @ Recall 70% (Média 4 Estações e Holdout Final)
    ax = axes[0, 1]
    cat_b = ["Solar\n(Média 4 Est.)", "Eólica\n(Média 4 Est.)", "Solar\n(Holdout Final)", "Eólica\n(Holdout Final)"]
    v3_b = [
        solar["walk_forward_evolucao"][2]["prec_r70"] * 100,
        eolica["walk_forward_evolucao"][2]["prec_r70"] * 100,
        solar["holdout_final"]["v3_ensemble"]["prec_r70"] * 100,
        eolica["holdout_final"]["v3_ensemble"]["prec_r70"] * 100,
    ]
    v4_b = [
        solar["walk_forward_evolucao"][3]["prec_r70"] * 100,
        eolica["walk_forward_evolucao"][3]["prec_r70"] * 100,
        solar["holdout_final"]["v4_rodada1_ensemble"]["prec_r70"] * 100,
        eolica["holdout_final"]["v4_rodada1_ensemble"]["prec_r70"] * 100,
    ]
    xb = np.arange(len(cat_b))
    bb1 = ax.bar(xb - w / 2, v3_b, width=w, label="V3 Ensemble", color=c_v3, edgecolor="#475569", linewidth=0.6)
    bb2 = ax.bar(xb + w / 2, v4_b, width=w, color=["#D97706", "#0284C7", "#D97706", "#0284C7"], edgecolor="#1E293B", linewidth=0.6)
    for bars in (bb1, bb2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.6, f"{h:.1f}%", ha="center", va="bottom", fontsize=8.5, fontweight="bold")
    from matplotlib.patches import Patch
    ax.set_xticks(xb)
    ax.set_xticklabels(cat_b)
    ax.set_ylim(65, 93)
    ax.set_ylabel("Precisão @ Recall 70% (%)")
    ax.set_title("B) Precisão com 70% de Recall — V3 vs. V4 Oficial")
    ax.legend(
        handles=[
            Patch(facecolor=c_v3, edgecolor="#475569", label="V3 Ensemble"),
            Patch(facecolor="#D97706", edgecolor="#1E293B", label="V4 Oficial (Solar)"),
            Patch(facecolor="#0284C7", edgecolor="#1E293B", label="V4 Oficial (Eólica)"),
        ],
        loc="lower right",
        frameon=True,
    )

    # Painel C: Salto por Estação (PR-AUC V3 vs V4 Ensemble)
    ax = axes[1, 0]
    est_labels = ["Verão", "Outono", "Inverno", "Primavera"]
    xe = np.arange(len(est_labels))
    sol_v3_est = [s["v3_ens_pr_auc"] for s in solar["por_estacao"]]
    sol_v4_est = [s["v4_ens_pr_auc"] for s in solar["por_estacao"]]
    eol_v3_est = [s["v3_ens_pr_auc"] for s in eolica["por_estacao"]]
    eol_v4_est = [s["v4_ens_pr_auc"] for s in eolica["por_estacao"]]

    ax.plot(xe, sol_v3_est, "o--", color="#FBBF24", linewidth=1.6, alpha=0.85, label="Solar V3")
    ax.plot(xe, sol_v4_est, "o-", color=c_v4_sol, linewidth=2.6, label="Solar V4 (Rodada 1)")
    ax.plot(xe, eol_v3_est, "s--", color="#7DD3FC", linewidth=1.6, alpha=0.85, label="Eólica V3")
    ax.plot(xe, eol_v4_est, "s-", color=c_v4_eol, linewidth=2.6, label="Eólica V4 (Rodada 1)")

    # Destacar ganho no Verão (sem cruzar linhas)
    ax.annotate(
        f"+{(sol_v4_est[0]-sol_v3_est[0])*100:.1f} p.p.\n(Verão Solar)",
        xy=(0, sol_v4_est[0]),
        xytext=(0.12, 0.625),
        arrowprops=dict(arrowstyle="->", color=c_v4_sol, lw=1.3),
        fontsize=8.5,
        fontweight="bold",
        color=c_v4_sol,
    )
    ax.annotate(
        f"+{(eol_v4_est[0]-eol_v3_est[0])*100:.1f} p.p.\n(Verão Eólica)",
        xy=(0, eol_v4_est[0]),
        xytext=(0.25, 0.855),
        arrowprops=dict(arrowstyle="->", color=c_v4_eol, lw=1.3),
        fontsize=8.5,
        fontweight="bold",
        color=c_v4_eol,
    )
    ax.set_xticks(xe)
    ax.set_xticklabels(est_labels)
    ax.set_ylim(0.60, 0.93)
    ax.set_ylabel("PR-AUC por Estação")
    ax.set_title("C) Estabilidade Sazonal — Maiores Ganhos no Verão")
    ax.legend(loc="lower right", ncol=2, fontsize=8.5, frameon=True)

    # Painel D: Redução de Falsos Positivos (Solar) e MAE de Volume
    ax = axes[1, 1]
    fp_labels = ["Baseline 7d", "LGBM ONS", "V3 Ensemble", "V4 Rodada 1"]
    sol_fp = [e["fp_total"] / 1000.0 for e in solar["walk_forward_evolucao"]]
    eol_fp = [e["fp_total"] / 1000.0 for e in eolica["walk_forward_evolucao"]]
    xf = np.arange(len(fp_labels))
    bf1 = ax.bar(xf - w / 2, sol_fp, width=w, label="Solar — FPs (mil)", color=c_solar, edgecolor="#78350F", linewidth=0.6)
    bf2 = ax.bar(xf + w / 2, eol_fp, width=w, label="Eólica — FPs (mil)", color=c_eol, edgecolor="#0C4A6E", linewidth=0.6)
    for bars in (bf1, bf2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 1.1, f"{h:.1f}k", ha="center", va="bottom", fontsize=8.5, fontweight="bold")
    ax.set_xticks(xf)
    ax.set_xticklabels(fp_labels)
    ax.set_ylim(0, 86)
    ax.set_ylabel("Falsos Positivos Operacionais (milhares, 4 est.)")
    ax.set_title("D) Queda de Falsos Positivos (-66,9% Solar | -61,9% Eólica vs 7d)")
    ax.legend(loc="upper right", frameon=True)

    fig.tight_layout(rect=[0, 0.01, 1, 0.94])
    out_path = FIG_DIR / "10_rodada1_ganhos_solar_eolica.png"
    fig.savefig(out_path, dpi=160)
    plt.close(fig)
    return out_path


def main():
    solar = build_source_summary(
        "SOLAR",
        REPORTS / "final_solar_summary.json",
        REPORTS / "round1_solar_summary.json",
    )
    eolica = build_source_summary(
        "EOLICA",
        REPORTS / "final_eolica_summary.json",
        REPORTS / "round1_eolica_summary.json",
    )

    official = {
        "versao_oficial": "V4 (Rodada 1 Consolidada)",
        "componentes_aprovados": [
            "Base ONS Constrained-off Solar (90 ativos) + Eólica (180 ativos com >=14d), 32 meses (Abr/2024–Nov/2026)",
            "Clima previsto histórico Open-Meteo Previous Runs (ecmwf_ifs025, D+1..D+7, America/Sao_Paulo, 0% nulos)",
            "Clima ponderado pela Potência Instalada (MW) por subsistema e SIN (24 features extras R1)",
            "Cruzamento histórico Solar <-> Eólica no subsistema (<= data_ult_ons, zero vazamento)",
            "Patamar estrutural 60d da própria usina (<= data_ult_ons)",
            "Decaimento temporal (half-life selecionado exclusivamente em Val_Cal)",
            "Seleção de features Top-K por gain (K selecionado exclusivamente em Val_Cal)",
            "Ensemble LightGBM + Regressão Logística com calibração Platt Scaling em Val_Cal",
            "Regressão de volume em 2 Etapas (P_cal * E[MWh | corte > 0]) com features R1 e decaimento temporal",
        ],
        "componentes_rejeitados_por_ablacao": [
            "Carga horária defasada em MW absolutos e 4 razões relativas (piorou PR-AUC e MAE nas 4 estações)",
            "Pesos artificiais de desbalanceamento (class_weight='balanced' / subamostragem — distorceu probabilidades e Brier)",
            "Limiares operacionais separados por horizonte D+1..2 vs D+3..7 (empate técnico exato — descartado por simplicidade)",
        ],
        "solar": solar,
        "eolica": eolica,
    }

    out_json = REPORTS / "official_v4_summary.json"
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(official, f, indent=2, ensure_ascii=False)

    out_fig = make_figure(solar, eolica)
    print(f"Resumo oficial salvo em: {out_json}")
    print(f"Figura consolidada salva em: {out_fig}")


if __name__ == "__main__":
    main()
