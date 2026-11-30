"""
Audita todos os arquivos de Constrained-off Solar em data/raw/ons_constrained_off_solar/.

Verifica:
- Consistência de schema (colunas e tipos) entre os meses
- Cobertura temporal, entidades únicas (conjuntos vs usinas) e pontos de conexão
- Consistência entre val_geracaonaorealizadaapurada (GNRa) e (referência - geração)
- Evolução mensal de taxa de eventos (qualquer corte vs cortes relevantes) e causas (REL/CNF/ENE/PAR)
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

SOLAR_DIR = Path(__file__).resolve().parents[2] / "data" / "raw" / "ons_constrained_off_solar"


def main() -> None:
    files = sorted(SOLAR_DIR.glob("*.parquet"))
    if not files:
        print(f"Nenhum arquivo .parquet encontrado em {SOLAR_DIR}")
        return

    print(f"Arquivos encontrados: {len(files)} ({files[0].name} -> {files[-1].name})")

    # 1. Consistência de colunas entre arquivos
    schemas: dict[tuple[str, ...], list[str]] = {}
    dfs: list[pd.DataFrame] = []
    for f in files:
        df = pd.read_parquet(f)
        cols = tuple(df.columns.tolist())
        schemas.setdefault(cols, []).append(f.name)
        dfs.append(df)

    print(f"\n=== 1. CONSISTÊNCIA DE SCHEMA ({len(schemas)} esquema(s) distinto(s)) ===")
    for idx, (cols, fnames) in enumerate(schemas.items(), start=1):
        print(f"  Esquema #{idx} ({len(cols)} colunas) -> {len(fnames)} arquivo(s): {fnames[0]} ... {fnames[-1]}")
        print(f"    Colunas: {list(cols)}")

    full = pd.concat(dfs, ignore_index=True)
    full["din_instante"] = pd.to_datetime(full["din_instante"])
    full["data"] = full["din_instante"].dt.date
    full["ano_mes"] = full["din_instante"].dt.to_period("M").astype(str)

    print("\n=== 2. VISÃO GERAL CONSOLIDADA ===")
    print(f"  Total de linhas (semi-horárias): {len(full):,}")
    print(f"  Período: {full['din_instante'].min()} até {full['din_instante'].max()}")
    print(f"  Dias únicos: {full['data'].nunique()}")
    print(f"  Entidades únicas (id_ons): {full['id_ons'].nunique()}")
    if "ceg" in full.columns:
        ent_ceg = full.groupby("id_ons")["ceg"].first()
        n_conj = (ent_ceg.isna() | (ent_ceg == "-")).sum()
        print(f"    Conjuntos (ceg='-'): {n_conj} | Usinas individuais (com CEG): {len(ent_ceg) - n_conj}")
    if "id_pontoconexao" in full.columns:
        print(f"  Pontos de conexão únicos: {full['id_pontoconexao'].nunique()} (nulos: {full['id_pontoconexao'].isna().mean()*100:.2f}%)")
    print(f"  Subsistemas: {full['id_subsistema'].value_counts().to_dict()}")
    print(f"  Estados: {full['id_estado'].value_counts().to_dict()}")

    # 3. Verificação da coluna de energia perdida (GNRa vs fórmula)
    has_limit = full["val_geracaolimitada"].notna()
    calc_gnra = np.where(
        has_limit,
        np.maximum(0.0, full["val_geracaoreferencia"].fillna(0.0) - full["val_geracao"].fillna(0.0)),
        0.0,
    )
    full["corte_mwh_calc"] = calc_gnra * 0.5
    full["ref_mwh"] = full["val_geracaoreferencia"].fillna(0.0) * 0.5
    full["ger_mwh"] = full["val_geracao"].fillna(0.0) * 0.5

    if "val_geracaonaorealizadaapurada" in full.columns:
        gnra_col = full["val_geracaonaorealizadaapurada"]
        gnra_notna = gnra_col.notna()
        diff = (gnra_col.fillna(0.0) - calc_gnra).abs()
        print("\n=== 3. VERIFICAÇÃO DE GNRa (MWmed) ===")
        print(f"  Linhas com val_geracaolimitada preenchido: {has_limit.sum():,}")
        print(f"  Linhas com GNRa preenchido:                {gnra_notna.sum():,}")
        print(f"  Diferença máx |GNRa - max(0, ref-ger)| (onde GNRa existe): {diff[gnra_notna].max():.6f} MWmed")
        print(f"  Diferença média (onde GNRa existe):                        {diff[gnra_notna].mean():.6f} MWmed")
        full["corte_mwh"] = gnra_col.fillna(0.0) * 0.5
    else:
        full["corte_mwh"] = full["corte_mwh_calc"]

    # 4. Nulos por coluna
    print("\n=== 4. PERCENTUAL DE NULOS POR COLUNA (GLOBAL) ===")
    for col in full.columns:
        if col in {"data", "ano_mes", "corte_mwh_calc", "ref_mwh", "ger_mwh", "corte_mwh"}:
            continue
        print(f"  {col:<32} {full[col].isna().mean()*100:6.2f}%")

    # 5. Agregação diária (usina-dia)
    full["tem_limite"] = has_limit.astype(int)
    razao_str = full["cod_razaorestricao"].fillna("").astype(str)
    for cause in ("ENE", "REL", "CNF", "PAR"):
        mask_cause = (razao_str == cause).to_numpy()
        full[f"mwh_{cause.lower()}"] = np.where(mask_cause, full["corte_mwh"], 0.0)
        full[f"cnt_{cause.lower()}"] = mask_cause.astype(int)

    daily = (
        full.groupby(["ano_mes", "data", "id_ons"], as_index=False)
        .agg(
            patamares=("din_instante", "count"),
            patamares_com_limite=("tem_limite", "sum"),
            ref_mwh=("ref_mwh", "sum"),
            ger_mwh=("ger_mwh", "sum"),
            corte_mwh=("corte_mwh", "sum"),
            mwh_ene=("mwh_ene", "sum"),
            mwh_rel=("mwh_rel", "sum"),
            mwh_cnf=("mwh_cnf", "sum"),
            mwh_par=("mwh_par", "sum"),
            cnt_ene=("cnt_ene", "sum"),
            cnt_rel=("cnt_rel", "sum"),
            cnt_cnf=("cnt_cnf", "sum"),
            cnt_par=("cnt_par", "sum"),
        )
    )
    daily["frac_corte"] = np.where(daily["ref_mwh"] > 0, daily["corte_mwh"] / daily["ref_mwh"], 0.0)
    daily["houve_limite"] = daily["patamares_com_limite"] > 0
    daily["houve_corte_gt0"] = daily["corte_mwh"] > 0
    daily["corte_frac_ge5"] = daily["frac_corte"] >= 0.05
    daily["corte_frac_ge10"] = daily["frac_corte"] >= 0.10
    daily["corte_frac_ge20"] = daily["frac_corte"] >= 0.20

    # Causa predominante no dia (por MWh cortado; fallback por contagem)
    cause_cols = ["mwh_ene", "mwh_rel", "mwh_cnf", "mwh_par"]
    cause_names = np.array(["ENE", "REL", "CNF", "PAR"])
    cause_vals = daily[cause_cols].to_numpy()
    max_idx = cause_vals.argmax(axis=1)
    max_val = cause_vals.max(axis=1)
    daily["causa_dia"] = np.where(max_val > 0, cause_names[max_idx], "SEM_CORTE")
    daily["n_causas_dia"] = (daily[["cnt_ene", "cnt_rel", "cnt_cnf", "cnt_par"]] > 0).sum(axis=1)

    print("\n=== 5. TAXA DE EVENTOS NO NÍVEL USINA-DIA (TOTAL) ===")
    print(f"  Total de usina-dias: {len(daily):,}")
    print(f"  Usina-dias completos (48 patamares): {(daily['patamares'] == 48).mean()*100:.2f}%")
    print(f"  houve_limite (qualquer ordem):       {daily['houve_limite'].mean()*100:.2f}%")
    print(f"  houve_corte (corte_mwh > 0):         {daily['houve_corte_gt0'].mean()*100:.2f}%")
    print(f"  corte relevante (>= 5% da ref.):     {daily['corte_frac_ge5'].mean()*100:.2f}%")
    print(f"  corte relevante (>= 10% da ref.):    {daily['corte_frac_ge10'].mean()*100:.2f}%")
    print(f"  corte severo    (>= 20% da ref.):    {daily['corte_frac_ge20'].mean()*100:.2f}%")
    print(f"  Energia total perdida (período):     {daily['corte_mwh'].sum():,.1f} MWh")
    print(f"  Usina-dias com >1 causa no mesmo dia (entre dias com corte): {(daily.loc[daily['houve_corte_gt0'], 'n_causas_dia'] > 1).mean()*100:.2f}%")

    print("\n=== 6. DISTRIBUIÇÃO DA CAUSA PREDOMINANTE (USINA-DIA COM CORTE > 0) ===")
    causas_corte = daily.loc[daily["houve_corte_gt0"], "causa_dia"].value_counts()
    for k, v in causas_corte.items():
        print(f"  {k:<10} {v:6,} ({v / causas_corte.sum() * 100:5.2f}%)")

    print("\n=== 7. EVOLUÇÃO MENSAL (USINA-DIA) ===")
    monthly = (
        daily.groupby("ano_mes")
        .agg(
            usinas=("id_ons", "nunique"),
            usina_dias=("id_ons", "count"),
            pct_gt0=("houve_corte_gt0", lambda s: s.mean() * 100),
            pct_ge10=("corte_frac_ge10", lambda s: s.mean() * 100),
            pct_ge20=("corte_frac_ge20", lambda s: s.mean() * 100),
            corte_gwh=("corte_mwh", lambda s: s.sum() / 1000.0),
            dias_ene=("causa_dia", lambda s: (s == "ENE").sum()),
            dias_rel=("causa_dia", lambda s: (s == "REL").sum()),
            dias_cnf=("causa_dia", lambda s: (s == "CNF").sum()),
            dias_par=("causa_dia", lambda s: (s == "PAR").sum()),
        )
        .round(1)
    )
    print(monthly.to_string())


if __name__ == "__main__":
    main()
