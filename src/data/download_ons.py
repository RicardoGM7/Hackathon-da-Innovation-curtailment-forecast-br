"""
Baixa automaticamente os dados oficiais do portal aberto do ONS (via API CKAN / S3):
1. Constrained-off Eólicas (Parquet, 2024-04 até 2026-11) + dicionário JSON
2. Carga de Energia Diária por Subsistema (Parquet, 2024 a 2026) + dicionário JSON
3. Relacionamento Conjuntos <-> Usinas oficial (Parquet) + dicionário JSON

Todos os arquivos são salvos intactos em data/raw/ e docs/dicionarios/.
"""

from __future__ import annotations

import re
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"
DICT_DIR = ROOT / "docs" / "dicionarios"

CKAN_URL = "https://dados.ons.org.br/api/3/action/package_show"


def fetch_package(pkg_id: str) -> dict:
    r = requests.get(CKAN_URL, params={"id": pkg_id}, timeout=30)
    r.raise_for_status()
    return r.json()["result"]


def download_file(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        print(f"  [já existe] {dest.name}")
        return
    with requests.get(url, stream=True, timeout=60) as r:
        r.raise_for_status()
        with dest.open("wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 256):
                if chunk:
                    f.write(chunk)
    size_kb = dest.stat().st_size / 1024
    print(f"  [baixado]   {dest.name} ({size_kb:,.1f} KB)")


def download_eolicas(start_ym: str = "2024_04", end_ym: str = "2026_11") -> None:
    print("\n=== 1. CONSTRAINED-OFF EÓLICAS (2024_04 a 2026_11) ===")
    pkg = fetch_package("restricao_coff_eolica_usi")
    out_dir = RAW_DIR / "ons_constrained_off_eolica"

    for res in pkg["resources"]:
        url = res.get("url", "")
        fmt = res.get("format", "").upper()
        fname = url.rstrip("/").split("/")[-1]

        if fmt == "JSON" and "dicionario" in fname.lower():
            download_file(url, DICT_DIR / fname)
        elif fmt == "PARQUET":
            m = re.search(r"(\d{4})_(\d{2})\.parquet$", fname, re.IGNORECASE)
            if m:
                ym = f"{m.group(1)}_{m.group(2)}"
                if start_ym <= ym <= end_ym:
                    download_file(url, out_dir / fname)


def download_carga(years: tuple[str, ...] = ("2024", "2025", "2026")) -> None:
    print("\n=== 2. CARGA DE ENERGIA DIÁRIA POR SUBSISTEMA (2024–2026) ===")
    pkg = fetch_package("carga-energia")
    out_dir = RAW_DIR / "ons_carga"

    for res in pkg["resources"]:
        url = res.get("url", "")
        fmt = res.get("format", "").upper()
        fname = url.rstrip("/").split("/")[-1]

        if fmt == "JSON" and "dicionario" in fname.lower():
            download_file(url, DICT_DIR / fname)
        elif fmt == "PARQUET":
            if any(fname.endswith(f"_{yr}.parquet") for yr in years):
                download_file(url, out_dir / fname)


def download_usina_conjunto() -> None:
    print("\n=== 3. RELACIONAMENTO CONJUNTOS <-> USINAS (ONS) ===")
    pkg = fetch_package("usina_conjunto")
    out_dir = RAW_DIR / "ons_conjuntos_usinas"

    for res in pkg["resources"]:
        url = res.get("url", "")
        fmt = res.get("format", "").upper()
        fname = url.rstrip("/").split("/")[-1]

        if fmt == "JSON" and "dicionario" in fname.lower():
            download_file(url, DICT_DIR / fname)
        elif fmt == "PARQUET":
            download_file(url, out_dir / fname)


def main() -> None:
    download_eolicas()
    download_carga()
    download_usina_conjunto()
    print("\nDownloads concluídos com sucesso!")


if __name__ == "__main__":
    main()
