"""
Valida o Detector Dedicado One-vs-Rest para Causa Rara REL na base enxuta oficial
(NUM_R1_ALL — SEM temperatura e SEM CatBoost) e consolida o relatório oficial final
da Opção 1 (`V4 Oficial: LightGBM + Regressão Logística + Detector REL`).

Atualiza:
  - reports/official_v4_summary.json (agora incluindo causa_ovr_rel medida na base enxuta e o registro das 5 ablações rejeitadas)
  - reports/figures/11_detector_causa_rel_e_ablacoes.png

Uso:
    python -m src.models.export_final_report
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from src.models.run_v4_official import fit_causa_ovr

ROOT = Path(__file__).resolve().parents[2]
PROCESSED = ROOT / "data" / "processed"
REPORTS = ROOT / "reports"
FIG_DIR = REPORTS / "figures"
FIG_DIR.mkdir(parents=True, exist_ok=True)


def run_causa_holdout_clean(fonte: str) -> dict:
    path = PROCESSED / f"{fonte.lower()}_horizon_r1.parquet"
    df = pd.read_parquet(path)
    for col in ("data_ult_ons", "data_emissao", "data_alvo"):
        df[col] = pd.to_datetime(df[col])

    tr = df[df["data_alvo"] <= pd.Timestamp("2026-01-31")].reset_index(drop=True)
    va_es = df[(df["data_alvo"] >= pd.Timestamp("2026-02-08")) & (df["data_alvo"] <= pd.Timestamp("2026-04-30"))].reset_index(drop=True)
    va_cal = df[(df["data_alvo"] >= pd.Timestamp("2026-05-08")) & (df["data_alvo"] <= pd.Timestamp("2026-07-31"))].reset_index(drop=True)
    te = df[df["data_alvo"] >= pd.Timestamp("2026-08-08")].reset_index(drop=True)

    metrics, _ = fit_causa_ovr(tr, va_es, va_cal, te)
    return metrics


def make_figure_11(v4: dict, r2_sol: dict, r2_eol: dict) -> Path:
    plt.rcParams.update({
        "font.size": 10,
        "axes.titlesize": 11.5,
        "axes.titleweight": "bold",
        "axes.grid": True,
        "grid.alpha": 0.25,
    })

    fig, axes = plt.subplots(1, 3, figsize=(16.5, 5.4), dpi=160)
    fig.suptitle(
        "Versão Oficial Definitiva (LightGBM + LogReg + Detector REL) — Ganhos e Rigor de Engenharia",
        fontsize=13.5,
        fontweight="bold",
        y=0.98,
    )

    # Painel A: Detector One-vs-Rest para Causa Rara REL na Eólica (base enxuta oficial!)
    ax = axes[0]
    mc_eol = r2_eol["causa_rara_rel"]["multiclasse_v3_argmax"]
    ovr_eol = v4["eolica"]["causa_ovr_holdout"]["one_vs_rest_oficial"]
    base_eol = v4["eolica"]["causa_ovr_holdout"]["baseline_ultima_causa"]
    rel_bin = ovr_eol["rel_detector_binario"]

    m_labels = ["PR-AUC\nREL", "F1-Score\nREL", "Precisão\nREL", "Macro-F1\n(3 causas)"]
    v3_vals = [mc_eol["pr_auc_REL"] * 100, mc_eol["f1_REL"] * 100, mc_eol["prec_REL"] * 100, mc_eol["macro_f1"] * 100]
    base_vals = [0.0, base_eol["f1_REL"] * 100, base_eol["prec_REL"] * 100, base_eol["macro_f1"] * 100]
    v4_vals = [rel_bin["pr_auc_REL"] * 100, rel_bin["f1_REL"] * 100, rel_bin["prec_REL"] * 100, ovr_eol["macro_f1"] * 100]

    xc = np.arange(len(m_labels))
    wc = 0.26
    bc1 = ax.bar(xc - wc, v3_vals, width=wc, label="Multiclasse V3 (argmax)", color="#94A3B8", edgecolor="#475569", linewidth=0.6)
    bc2 = ax.bar(xc, base_vals, width=wc, label="Baseline Última Causa", color="#CBD5E1", edgecolor="#64748B", linewidth=0.6, hatch="//")
    bc3 = ax.bar(xc + wc, v4_vals, width=wc, label="One-vs-Rest Oficial (LGBM)", color="#10B981", edgecolor="#065F46", linewidth=0.6)

    for b_idx, (bars, skip_first) in enumerate([(bc1, False), (bc2, True), (bc3, False)]):
        dx = -0.02 if b_idx == 1 else (0.03 if b_idx == 2 else 0.0)
        for idx, bar in enumerate(bars):
            if skip_first and idx == 0:
                continue
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2 + dx, h + 1.1, f"{h:.1f}%", ha="center", va="bottom", fontsize=7.2, fontweight="bold")
    ax.set_xticks(xc)
    ax.set_xticklabels(m_labels)
    ax.set_ylim(0, 76)
    ax.set_ylabel("Desempenho no Holdout Eólica (%)")
    ax.set_title("A) Salto na Causa Rara REL (Eólica, 5,5% dos cortes)")
    ax.legend(loc="upper left", fontsize=8.0, frameon=True)

    # Painel B: Custo x Benefício — Por que descartamos Temperatura e CatBoost (PR-AUC 4 Estações)
    ax = axes[1]
    def pick(rows, val):
        return [r for r in rows if r["Etapa"] == val][0]["PR_AUC_med"]

    cats = ["Oficial\n(LGBM+LogReg)", "+ Temperatura\n(Rejeitada)", "+ CatBoost\n(Descartado\ncusto 4x)"]
    sol_cmp = [
        pick(r2_sol["walk_forward_media"], "0_V4_Oficial_Ens2"),
        pick(r2_sol["walk_forward_media"], "4_R2_Temp_Ens2"),
        pick(r2_sol["walk_forward_media"], "2_R2_V4_Ens3_Cat"),
    ]
    eol_cmp = [
        pick(r2_eol["walk_forward_media"], "0_V4_Oficial_Ens2"),
        pick(r2_eol["walk_forward_media"], "4_R2_Temp_Ens2"),
        pick(r2_eol["walk_forward_media"], "2_R2_V4_Ens3_Cat"),
    ]
    x = np.arange(len(cats))
    w = 0.34
    b1 = ax.bar(x - w / 2, sol_cmp, width=w, label="Solar (90 ativos)", color="#F59E0B", edgecolor="#78350F", linewidth=0.6)
    b2 = ax.bar(x + w / 2, eol_cmp, width=w, label="Eólica (180 ativos)", color="#0EA5E9", edgecolor="#0C4A6E", linewidth=0.6)
    for bars in (b1, b2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 0.0012, f"{h:.4f}", ha="center", va="bottom", fontsize=7.6, fontweight="bold")
    ax.set_xticks(x)
    ax.set_xticklabels(cats)
    ax.set_ylim(0.790, 0.826)
    ax.set_ylabel("PR-AUC Médio (4 Estações)")
    ax.set_title("B) Ablação Rodada 2 — Por que ficamos enxutos")
    ax.legend(loc="lower right", fontsize=8.5, frameon=True)

    # Painel C: Resumo de Taxas Reais — Holdout Final Oficial (Acerto, Alarme Falso e Falso Negativo)
    ax = axes[2]
    ho_s = v4["solar"]["holdout_final"]["v4_rodada1_ensemble"]
    ho_e = v4["eolica"]["holdout_final"]["v4_rodada1_ensemble"]
    m_ho = ["Acerto\n(Precisão @R70)", "Alarme Falso\n(FP @R70)", "Captura Real\n(Recall Oper.)", "Não Avisado\n(FN Oper.)"]
    s_ho = [ho_s["prec_r70"] * 100, (1 - ho_s["prec_r70"]) * 100, ho_s["rec_oper"] * 100, (1 - ho_s["rec_oper"]) * 100]
    e_ho = [ho_e["prec_r70"] * 100, (1 - ho_e["prec_r70"]) * 100, ho_e["rec_oper"] * 100, (1 - ho_e["rec_oper"]) * 100]

    xh = np.arange(len(m_ho))
    bh1 = ax.bar(xh - w / 2, s_ho, width=w, label="Solar (Holdout)", color="#D97706", edgecolor="#78350F", linewidth=0.6)
    bh2 = ax.bar(xh + w / 2, e_ho, width=w, label="Eólica (Holdout)", color="#0284C7", edgecolor="#0C4A6E", linewidth=0.6)
    for bars in (bh1, bh2):
        for bar in bars:
            h = bar.get_height()
            ax.text(bar.get_x() + bar.get_width() / 2, h + 1.2, f"{h:.1f}%", ha="center", va="bottom", fontsize=7.6, fontweight="bold")
    ax.set_xticks(xh)
    ax.set_xticklabels(m_ho)
    ax.set_ylim(0, 100)
    ax.set_ylabel("Taxa no Holdout Final (%)")
    ax.set_title("C) Taxas no Holdout Final (Ago–Nov/26)")
    ax.legend(loc="upper right", fontsize=8.5, frameon=True)

    fig.tight_layout(rect=[0, 0.01, 1, 0.92])
    out_path = FIG_DIR / "11_detector_causa_rel_e_ablacoes.png"
    fig.savefig(out_path, dpi=160)
    plt.close(fig)
    return out_path


def main() -> None:
    print("Validando Detector One-vs-Rest REL na base enxuta oficial (sem temperatura)...", flush=True)
    causa_sol = run_causa_holdout_clean("SOLAR")
    causa_eol = run_causa_holdout_clean("EOLICA")

    print("\n[SOLAR - base enxuta] REL OvR:", json.dumps(causa_sol["one_vs_rest_oficial"]["rel_detector_binario"], ensure_ascii=False))
    print("[EOLICA - base enxuta] REL OvR:", json.dumps(causa_eol["one_vs_rest_oficial"]["rel_detector_binario"], ensure_ascii=False))
    print("[EOLICA - base enxuta] Macro-F1 / F1_REL_comb:",
          causa_eol["one_vs_rest_oficial"]["macro_f1"],
          causa_eol["one_vs_rest_oficial"]["f1_REL_combinado"],
          "| Log-Loss:", causa_eol["one_vs_rest_oficial"]["log_loss"])

    v4_path = REPORTS / "official_v4_summary.json"
    v4 = json.loads(v4_path.read_text(encoding="utf-8"))
    r2_sol = json.loads((REPORTS / "round2_solar_summary.json").read_text(encoding="utf-8"))
    r2_eol = json.loads((REPORTS / "round2_eolica_summary.json").read_text(encoding="utf-8"))

    v4["versao_oficial"] = "V4 Definitiva (LightGBM + Regressão Logística + Detector One-vs-Rest REL)"
    v4["componentes_aprovados"] = [
        "Base ONS Constrained-off Solar (90 ativos) + Eólica (180 ativos com >=14d), 32 meses (Abr/2024–Nov/2026)",
        "Clima previsto histórico Open-Meteo Previous Runs (ecmwf_ifs025, D+1..D+7, America/Sao_Paulo, 0% nulos)",
        "Features físicas R1: Clima ponderado por MW + Cruzamento Solar <-> Eólica + Patamar 60d (129 numéricas)",
        "Decaimento temporal (half-life) e seleção Top-K escolhidos EXCLUSIVAMENTE em Val_Cal",
        "Ensemble enxuto de 2 famílias complementares: LightGBM + Regressão Logística (Platt Scaling em Val_Cal)",
        "Regressão de volume em 2 Etapas (P_cal * E[MWh | corte > 0]) com features R1 e decaimento temporal",
        "Detector Dedicado One-vs-Rest (LightGBM + Platt em Val_Cal) para causa rara REL na Eólica",
    ]
    v4["componentes_rejeitados_por_ablacao"] = [
        "Carga horária defasada em MW absolutos e 4 razões relativas (piorou PR-AUC e MAE nas 4 estações)",
        "Pesos artificiais de desbalanceamento (class_weight='balanced' / subamostragem — distorceu probabilidades e Brier)",
        "Limiares operacionais separados por horizonte D+1..2 vs D+3..7 (empate técnico — descartado por simplicidade)",
        "Temperatura prevista nas 8 capitais / CDD (piorou média das 4 estações e MAE em Solar e Eólica)",
        "CatBoost no Ensemble 3 famílias (ganho marginal de +0,02 p.p. na Eólica e +0,24 p.p. no Solar custando 4x mais treino — descartado por custo x benefício)",
    ]
    v4["solar"]["causa_ovr_holdout"] = causa_sol
    v4["eolica"]["causa_ovr_holdout"] = causa_eol

    v4_path.write_text(json.dumps(v4, indent=2, ensure_ascii=False), encoding="utf-8")
    out_fig = make_figure_11(v4, r2_sol, r2_eol)
    print(f"\nResumo oficial atualizado em: {v4_path}")
    print(f"Figura 11 salva em: {out_fig}")


if __name__ == "__main__":
    main()
