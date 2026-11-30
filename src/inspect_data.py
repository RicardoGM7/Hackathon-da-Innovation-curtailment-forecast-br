"""
Inspeciona arquivos brutos em data/raw/ (Parquet, CSV, XLSX, JSON) sem assumir
nomes de colunas previamente.

Uso:
    python src/inspect_data.py
    python src/inspect_data.py data/raw/ons_constrained_off_eolica/arquivo.parquet
"""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd

SUPPORTED_EXTENSIONS = {".parquet", ".csv", ".xlsx", ".xls", ".json"}
RAW_DIR = Path(__file__).resolve().parents[1] / "data" / "raw"


def load_file(path: Path) -> pd.DataFrame:
    ext = path.suffix.lower()
    if ext == ".parquet":
        return pd.read_parquet(path)
    if ext == ".csv":
        # Arquivos do ONS costumam usar ';' ou ',' e UTF-8 ou Latin-1
        for sep in (";", ","):
            for encoding in ("utf-8", "latin-1"):
                try:
                    df = pd.read_csv(path, sep=sep, encoding=encoding, low_memory=False)
                    if df.shape[1] > 1:
                        print(f"  [CSV lido com sep='{sep}', encoding='{encoding}']")
                        return df
                except UnicodeDecodeError:
                    continue
        return pd.read_csv(path, low_memory=False)
    if ext in {".xlsx", ".xls"}:
        return pd.read_excel(path)
    if ext == ".json":
        return pd.read_json(path)
    raise ValueError(f"Extensão não suportada: {ext}")


def inspect_file(path: Path) -> None:
    size_mb = path.stat().st_size / (1024 * 1024)
    print("=" * 80)
    print(f"ARQUIVO: {path}")
    print(f"TAMANHO: {size_mb:.2f} MB")

    try:
        df = load_file(path)
    except Exception as exc:
        print(f"  [ERRO ao ler arquivo]: {exc}")
        return

    print(f"DIMENSÕES: {df.shape[0]:,} linhas x {df.shape[1]} colunas")
    print("\nCOLUNAS, TIPOS, NULOS E EXEMPLOS:")
    summary = pd.DataFrame(
        {
            "dtype": df.dtypes.astype(str),
            "nulos_%": (df.isna().mean() * 100).round(2),
            "unicos": df.nunique(dropna=True),
            "exemplo": [
                df[col].dropna().iloc[0] if df[col].notna().any() else None
                for col in df.columns
            ],
        }
    )
    print(summary.to_string())

    print("\nPRIMEIRAS 3 LINHAS:")
    print(df.head(3).to_string())


def main() -> None:
    if len(sys.argv) > 1:
        targets = [Path(arg) for arg in sys.argv[1:]]
    else:
        targets = sorted(
            p
            for p in RAW_DIR.rglob("*")
            if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS
        )

    if not targets:
        print(f"Nenhum arquivo de dados encontrado em: {RAW_DIR}")
        print("Coloque arquivos .parquet, .csv, .xlsx ou .json nas subpastas de data/raw/ e rode novamente.")
        return

    print(f"Encontrados {len(targets)} arquivo(s) para inspecionar.\n")
    for target in targets:
        inspect_file(target)


if __name__ == "__main__":
    main()
