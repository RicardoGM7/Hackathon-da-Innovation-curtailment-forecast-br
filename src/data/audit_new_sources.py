"""
Audita os 3 blocos recém-baixados do ONS:
1. Constrained-off Eólicas (data/raw/ons_constrained_off_eolica/)
2. Carga de Energia Diária por Subsistema (data/raw/ons_carga/)
3. Relacionamento Conjuntos <-> Usinas (data/raw/ons_conjuntos_usinas/)
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
DICTS = ROOT / "docs" / "dicionarios"


def print_dict(fname: str) -> None:
    p = DICTS / fname
    if not p.exists():
        print(f"  [dicionário não encontrado: {fname}]")
        return
    d = json.loads(p.read_text(encoding="utf-8"))
    items = d.get("dicionario_simplificado", [])
    print(f"  Dicionário ({fname}): {len(items)} campos")
    for it in items:
        print(f"    - {it.get('codigo')}: {it.get('descricao')}")


def audit_carga() -> None:
    print("\n" + "=" * 85)
    print("1. CARGA DE ENERGIA DIÁRIA POR SUBSISTEMA")
    print("=" * 85)
    print_dict("DicionarioDados_Carga_Energia_Diaria.json")
    files = sorted((RAW / "ons_carga").glob("*.parquet"))
    df = pd.concat([pd.read_parquet(f) for f in files], ignore_index=True)
    print(f"  Arquivos: {[f.name for f in files]} | Linhas: {len(df):,} | Colunas: {list(df.columns)}")
    for col in df.columns:
        print(f"    {col:<28} dtype={str(df[col].dtype):<15} nulos={df[col].isna().mean()*100:5.2f}% | ex={df[col].dropna().iloc[0] if df[col].notna().any() else None}")
    if "din_instante" in df.columns:
        dt = pd.to_datetime(df["din_instante"])
        print(f"  Período: {dt.min().date()} até {dt.max().date()} ({dt.nunique()} dias)")
    if "id_subsistema" in df.columns:
        print(f"  Subsistemas: {df['id_subsistema'].value_counts().to_dict()}")
    print("\n  Amostra (5 linhas):")
    print(df.head(5).to_string(index=False))


def audit_usina_conjunto() -> pd.DataFrame:
    print("\n" + "=" * 85)
    print("2. RELACIONAMENTO CONJUNTOS <-> USINAS (ONS)")
    print("=" * 85)
    print_dict("DicionarioDados_Usina_Conjunto.json")
    files = sorted((RAW / "ons_conjuntos_usinas").glob("*.parquet"))
    df = pd.read_parquet(files[0])
    print(f"  Arquivo: {files[0].name} | Linhas: {len(df):,} | Colunas: {list(df.columns)}")
    for col in df.columns:
        print(f"    {col:<28} dtype={str(df[col].dtype):<15} nulos={df[col].isna().mean()*100:5.2f}% | ex={df[col].dropna().iloc[0] if df[col].notna().any() else None}")
    print("\n  Amostra (5 linhas):")
    print(df.head(5).to_string(index=False))
    return df


def audit_eolica(rel_df: pd.DataFrame) -> None:
    print("\n" + "=" * 85)
    print("3. CONSTRAINED-OFF EÓLICAS (2024-04 a 2026-11)")
    print("=" * 85)
    files = sorted((RAW / "ons_constrained_off_eolica").glob("*.parquet"))
    schemas: dict[tuple[str, ...], list[str]] = {}
    dfs = []
    for f in files:
        d = pd.read_parquet(f)
        schemas.setdefault(tuple(d.columns), []).append(f.name)
        dfs.append(d)
    print(f"  Arquivos: {len(files)} ({files[0].name} -> {files[-1].name})")
    print(f"  Esquemas distintos: {len(schemas)}")
    for cols, fnames in schemas.items():
        print(f"    ({len(cols)} cols, {len(fnames)} arqs): {list(cols)}")

    full = pd.concat(dfs, ignore_index=True)
    full["din_instante"] = pd.to_datetime(full["din_instante"])
    full["data"] = full["din_instante"].dt.normalize()
    print(f"  Total linhas semi-horárias: {len(full):,}")
    print(f"  Período: {full['din_instante'].min()} até {full['din_instante'].max()} ({full['data'].nunique()} dias)")
    print(f"  Entidades únicas (id_ons): {full['id_ons'].nunique()}")
    print(f"  Pontos de conexão únicos:  {full['id_pontoconexao'].nunique()} (nulos: {full['id_pontoconexao'].isna().mean()*100:.2f}%)")
    print(f"  Subsistemas: {full['id_subsistema'].value_counts().to_dict()}")
    print(f"  Estados:     {full['id_estado'].value_counts().to_dict()}")

    full["corte_mwh"] = full["val_geracaonaorealizadaapurada"].fillna(0.0).astype(float) * 0.5
    full["ref_mwh"] = full["val_geracaoreferencia"].fillna(0.0).astype(float) * 0.5
    razao = full["cod_razaorestricao"].fillna("").astype(str).str.strip()
    for c in ("ENE", "REL", "CNF", "PAR"):
        full[f"mwh_{c.lower()}"] = np.where((razao == c).to_numpy(), full["corte_mwh"], 0.0)

    daily = (
        full.groupby(["id_ons", "data"], as_index=False)
        .agg(
            corte_mwh=("corte_mwh", "sum"),
            ref_mwh=("ref_mwh", "sum"),
            mwh_ene=("mwh_ene", "sum"),
            mwh_rel=("mwh_rel", "sum"),
            mwh_cnf=("mwh_cnf", "sum"),
            mwh_par=("mwh_par", "sum"),
        )
    )
    daily["frac_corte"] = np.where(daily["ref_mwh"] > 0, np.clip(daily["corte_mwh"] / daily["ref_mwh"], 0, 1), 0.0)
    print(f"  Usina-dias totais: {len(daily):,}")
    print(f"  Taxa houve_corte (>0 MWh):     {(daily['corte_mwh'] > 0).mean()*100:.2f}%")
    print(f"  Taxa corte_severo (>=20% ref): {(daily['frac_corte'] >= 0.20).mean()*100:.2f}%")
    print(f"  Energia eólica perdida total:  {daily['corte_mwh'].sum():,.1f} MWh (~{daily['corte_mwh'].sum()/1e6:.2f} TWh)")

    cause_mat = daily[["mwh_ene", "mwh_rel", "mwh_cnf", "mwh_par"]].to_numpy()
    cause_names = np.array(["ENE", "REL", "CNF", "PAR"])
    causa = np.where(cause_mat.max(axis=1) > 0, cause_names[cause_mat.argmax(axis=1)], "SEM_CORTE")
    s_causa = pd.Series(causa)
    s_causa_pos = s_causa[s_causa != "SEM_CORTE"]
    print("  Causas predominantes (dias com corte):")
    for k, v in s_causa_pos.value_counts().items():
        print(f"    {k}: {v:,} ({v/len(s_causa_pos)*100:.2f}%)")

    # Cobertura do relacionamento Conjuntos <-> Usinas sobre Solar e Eólica
    solar_daily = pd.read_parquet(ROOT / "data" / "interim" / "solar_daily.parquet", columns=["id_ons", "ceg"])
    solar_conj = set(solar_daily.loc[solar_daily["ceg"] == "-", "id_ons"].unique())
    eol_conj = set(full.loc[full["ceg"] == "-", "id_ons"].unique())
    if "id_ons_conjunto" in rel_df.columns:
        rel_ids = set(rel_df["id_ons_conjunto"].dropna().astype(str).unique())
        print("\n=== 4. COBERTURA DO RELACIONAMENTO CONJUNTOS <-> USINAS ===")
        print(f"  Conjuntos Solar cobertos:  {len(solar_conj & rel_ids)} / {len(solar_conj)}")
        print(f"  Conjuntos Eólica cobertos: {len(eol_conj & rel_ids)} / {len(eol_conj)}")


def main() -> None:
    audit_carga()
    rel_df = audit_usina_conjunto()
    audit_eolica(rel_df)


if __name__ == "__main__":
    main()
