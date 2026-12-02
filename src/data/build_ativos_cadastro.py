"""
Constrói o cadastro auditável de todos os 271 ativos (90 Solares + 181 Eólicos)
e salva em data/interim/ativos_cadastro.parquet.

Regras explícitas:
1. Potência instalada oficial (MW): via ONS_CAPACIDADE_GERACAO + RELACIONAMENTO_USINA_CONJUNTO (100% de cobertura).
2. Coordenadas de referência da subestação/município (`lat_subestacao`, `lon_subestacao`):
   - Subestação oficial do ONS por código (`SUBESTACAO_ONS_ID`) ou nome+UF (`SUBESTACAO_ONS_NOME`);
   - Fallback de município oficial (14 ativos sem match em `ONS_SUBESTACAO.parquet`).
3. Coordenadas finais do parque/conjunto (`latitude`, `longitude`):
   - Prioridade 1 (real do parque): Centroide ponderado pela potência outorgada das usinas do conjunto
     (ou coordenada exata da usina individual) via base aberta oficial da ANEEL (`ANEEL_SIGA_EMPREENDIMENTOS.parquet`),
     cruzada pelo núcleo numérico do `CEG` e validada geograficamente (dentro do Brasil e a <= 300 km da
     subestação ONS, descartando erros de digitação conhecidos na base da ANEEL).
   - Fallback: coordenada da subestação ONS ou município quando não houver match válido no SIGA.
4. Agrupamento geográfico (`cluster_clima_id`): grade de 0,15° (~16 km) para consultas ao Open-Meteo.
"""

from __future__ import annotations

import re
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
OUT_PATH = ROOT / "data" / "interim" / "ativos_cadastro.parquet"

# Mapeamento explícito e auditável (id_ons -> município oficial da subestação/ponto de conexão)
# usado APENAS para os 14 ativos que não constam em ONS_SUBESTACAO.parquet.
FALLBACK_MUNICIPIO = {
    "CJU_MGARX": ("Araxá", "Minas Gerais"),
    "CJU_MGFSA": ("Francisco Sá", "Minas Gerais"),
    "CJU_MGJSNU": ("Três Marias", "Minas Gerais"),
    "CJU_MGUFUR": ("Urucuia", "Minas Gerais"),
    "CJU_MGUJAI": ("Jaíba", "Minas Gerais"),
    "CJU_MGVZP": ("Várzea da Palma", "Minas Gerais"),
    "CJU_RNSPC": ("João Câmara", "Rio Grande do Norte"),  # SE Simplício / João Câmara-RN
    "CJU_SPCST3": ("Castilho", "São Paulo"),
    "CJU_SPPED": ("Pedranópolis", "São Paulo"),
    "CJU_SPUFBH": ("Ouroeste", "São Paulo"),  # Complexo Solar Boa Hora — Ouroeste/SP
    "CJU_SPUFD": ("Dracena", "São Paulo"),
    "CJU_SCCEBJ": ("Bom Jardim da Serra", "Santa Catarina"),  # SE Rio do Ouro / Bom Jardim da Serra-SC
    "CJU_SCCEAD": ("Água Doce", "Santa Catarina"),  # Complexo Eólico Água Doce — Água Doce/SC
    "CJU_BASDA1": ("Licínio de Almeida", "Bahia"),  # Complexo Serra das Almas (BA/MG divisa)
}


def norm_sub_name(s: object) -> str:
    txt = str(s).upper()
    txt = re.sub(r"(500|345|230|138|69)\s*KV.*$", "", txt)
    txt = re.sub(r"[^A-Z0-9 ]+", " ", txt)
    return re.sub(r"\s+", " ", txt).strip()


def extract_ceg_nucleo(ceg: object) -> int | None:
    """Extrai o núcleo numérico do CEG (ex.: 'EOL.CV.RN.033682-3.01' -> 33682)."""
    m = re.search(r"\.(\d{4,7})-\d", str(ceg))
    return int(m.group(1)) if m else None


def haversine_km(lat1: np.ndarray, lon1: np.ndarray, lat2: np.ndarray, lon2: np.ndarray) -> np.ndarray:
    lat1_r, lon1_r, lat2_r, lon2_r = map(np.radians, (lat1, lon1, lat2, lon2))
    a = (
        np.sin((lat2_r - lat1_r) / 2.0) ** 2
        + np.cos(lat1_r) * np.cos(lat2_r) * np.sin((lon2_r - lon1_r) / 2.0) ** 2
    )
    return 2.0 * 6371.0 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def compute_aneel_siga_centroids(
    ativos: pd.DataFrame,
    rel: pd.DataFrame,
    siga_path: Path,
    max_dist_sub_km: float = 300.0,
) -> pd.DataFrame:
    """Calcula o centroide ponderado por MW de cada ativo via cadastro aberto ANEEL SIGA."""
    if not siga_path.exists():
        print(f"[AVISO] Base ANEEL SIGA não encontrada em {siga_path}; mantendo coordenadas da subestação ONS.")
        return pd.DataFrame(columns=["id_ons", "lat_aneel", "lon_aneel", "n_cegs_aneel", "ref_aneel"])

    siga = pd.read_parquet(siga_path)
    siga["lat"] = pd.to_numeric(
        siga["NumCoordNEmpreendimento"].astype(str).str.strip().str.replace(",", ".", regex=False),
        errors="coerce",
    )
    siga["lon"] = pd.to_numeric(
        siga["NumCoordEEmpreendimento"].astype(str).str.strip().str.replace(",", ".", regex=False),
        errors="coerce",
    )
    siga["pot_kw"] = (
        pd.to_numeric(
            siga["MdaPotenciaOutorgadaKw"]
            .astype(str)
            .str.strip()
            .str.replace(".", "", regex=False)
            .str.replace(",", ".", regex=False),
            errors="coerce",
        )
        .fillna(1.0)
        .clip(lower=1.0)
    )
    siga["nucleo"] = pd.to_numeric(siga["IdeNucleoCEG"], errors="coerce")

    siga_valid = siga[
        siga["lat"].between(-34.0, 6.0)
        & siga["lon"].between(-74.0, -34.0)
        & siga["nucleo"].notna()
    ].copy()
    siga_valid["nucleo"] = siga_valid["nucleo"].astype(int)
    siga_by_nuc = siga_valid.groupby("nucleo", as_index=False).agg(
        lat=("lat", "mean"),
        lon=("lon", "mean"),
        pot_kw=("pot_kw", "sum"),
        mun=("DscMuninicpios", "first"),
    )

    rel_map = rel[["id_ons_conjunto", "ceg"]].dropna().drop_duplicates().copy()
    rel_map["nucleo"] = rel_map["ceg"].map(extract_ceg_nucleo)
    rel_map = rel_map.dropna(subset=["nucleo"]).rename(columns={"id_ons_conjunto": "id_ons"})
    rel_map["nucleo"] = rel_map["nucleo"].astype(int)

    ind_map = ativos[ativos["eh_conjunto"] == 0][["id_ons", "ceg"]].dropna().copy()
    ind_map["nucleo"] = ind_map["ceg"].map(extract_ceg_nucleo)
    ind_map = ind_map.dropna(subset=["nucleo"])
    ind_map["nucleo"] = ind_map["nucleo"].astype(int)

    all_map = pd.concat(
        [rel_map[["id_ons", "nucleo"]], ind_map[["id_ons", "nucleo"]]], ignore_index=True
    ).drop_duplicates()

    joined = all_map.merge(siga_by_nuc, on="nucleo", how="inner").merge(
        ativos[["id_ons", "lat_subestacao", "lon_subestacao"]],
        on="id_ons",
        how="inner",
    )
    joined["dist_sub_km"] = haversine_km(
        joined["lat"].to_numpy(),
        joined["lon"].to_numpy(),
        joined["lat_subestacao"].to_numpy(),
        joined["lon_subestacao"].to_numpy(),
    )

    n_rejected = int((joined["dist_sub_km"] > max_dist_sub_km).sum())
    if n_rejected > 0:
        print(
            f"[ANEEL SIGA] {n_rejected} CEGs descartados por distância > {max_dist_sub_km:.0f} km da subestação ONS (typos de coordenada)."
        )
    clean = joined[joined["dist_sub_km"] <= max_dist_sub_km].copy()
    if clean.empty:
        return pd.DataFrame(columns=["id_ons", "lat_aneel", "lon_aneel", "n_cegs_aneel", "ref_aneel"])

    rows = []
    for id_ons, g in clean.groupby("id_ons", sort=False):
        weights = g["pot_kw"].to_numpy(dtype=float)
        mun_mode = g["mun"].dropna().astype(str).mode()
        rows.append(
            {
                "id_ons": id_ons,
                "lat_aneel": round(float(np.average(g["lat"].to_numpy(dtype=float), weights=weights)), 6),
                "lon_aneel": round(float(np.average(g["lon"].to_numpy(dtype=float), weights=weights)), 6),
                "n_cegs_aneel": int(len(g)),
                "ref_aneel": str(mun_mode.iloc[0]) if len(mun_mode) > 0 else "",
            }
        )
    return pd.DataFrame(rows)


def geocode_municipio(municipio: str, estado: str) -> tuple[float, float, str]:
    """Consulta coordenada oficial do município brasileiro via Open-Meteo Geocoding API."""
    url = "https://geocoding-api.open-meteo.com/v1/search"
    r = requests.get(url, params={"name": municipio, "count": 10, "language": "pt", "countryCode": "BR"}, timeout=20)
    r.raise_for_status()
    results = r.json().get("results", [])
    estado_low = estado.lower()
    for item in results:
        admin1 = str(item.get("admin1", "")).lower()
        if estado_low in admin1 or admin1 in estado_low:
            return float(item["latitude"]), float(item["longitude"]), f"{item.get('name')}/{item.get('admin1')}"
    if results:
        item = results[0]
        return float(item["latitude"]), float(item["longitude"]), f"{item.get('name')}/{item.get('admin1')}"
    raise ValueError(f"Município não encontrado na API Geocoding: {municipio} - {estado}")


def build_cadastro() -> pd.DataFrame:
    rel = pd.read_parquet(RAW / "ons_conjuntos_usinas" / "RELACIONAMENTO_USINA_CONJUNTO.parquet")
    sub = pd.read_parquet(RAW / "aneel_cadastro" / "ONS_SUBESTACAO.parquet")
    cap = pd.read_parquet(RAW / "aneel_cadastro" / "ONS_CAPACIDADE_GERACAO.parquet")

    # 1. Lista completa dos 271 ativos (90 Solares + 181 Eólicos)
    solar = (
        pd.read_parquet(
            ROOT / "data" / "interim" / "solar_daily.parquet",
            columns=["id_ons", "nom_usina", "id_subsistema", "id_estado", "id_pontoconexao", "nom_pontoconexao", "ceg"],
        )
        .drop_duplicates("id_ons", keep="last")
        .assign(fonte="SOLAR")
    )
    eol_files = sorted((RAW / "ons_constrained_off_eolica").glob("*.parquet"))
    eol = (
        pd.concat(
            [
                pd.read_parquet(
                    f,
                    columns=["id_ons", "nom_usina", "id_subsistema", "id_estado", "id_pontoconexao", "nom_pontoconexao", "ceg"],
                ).drop_duplicates("id_ons", keep="last")
                for f in eol_files
            ],
            ignore_index=True,
        )
        .drop_duplicates("id_ons", keep="last")
        .assign(fonte="EOLICA")
    )
    ativos = pd.concat([solar, eol], ignore_index=True)
    ativos["eh_conjunto"] = ((ativos["ceg"].isna()) | (ativos["ceg"] == "-")).astype(np.int8)

    # 2. Potência instalada oficial (MW) via ONS_CAPACIDADE_GERACAO + RELACIONAMENTO_USINA_CONJUNTO
    cap["val_potenciaefetiva"] = pd.to_numeric(cap["val_potenciaefetiva"], errors="coerce")
    cap_ceg = cap.groupby("ceg", as_index=False).agg(pot_mw=("val_potenciaefetiva", "sum"))
    rel_clean = rel[["id_ons_conjunto", "ceg"]].dropna().drop_duplicates()
    conj_cap = (
        rel_clean.merge(cap_ceg, on="ceg", how="inner")
        .groupby("id_ons_conjunto", as_index=False)
        .agg(pot_conj_mw=("pot_mw", "sum"), n_usinas_no_conjunto=("ceg", "nunique"))
        .rename(columns={"id_ons_conjunto": "id_ons"})
    )
    ativos = ativos.merge(conj_cap, on="id_ons", how="left")
    ativos = ativos.merge(cap_ceg.rename(columns={"pot_mw": "pot_ceg_mw"}), on="ceg", how="left")
    ativos["potencia_instalada_mw"] = ativos["pot_conj_mw"].fillna(ativos["pot_ceg_mw"])
    ativos["n_usinas_no_conjunto"] = ativos["n_usinas_no_conjunto"].fillna(1).astype(int)
    ativos = ativos.drop(columns=["pot_conj_mw", "pot_ceg_mw"])

    # 3. Coordenadas oficiais via ONS_SUBESTACAO (granularidade = SUBESTACAO)
    sub["val_latitude"] = pd.to_numeric(sub["val_latitude"].astype(str).str.replace(",", "."), errors="coerce")
    sub["val_longitude"] = pd.to_numeric(sub["val_longitude"].astype(str).str.replace(",", "."), errors="coerce")
    sub_ok = sub.dropna(subset=["val_latitude", "val_longitude"]).copy()
    sub_ok["sub_prefix"] = sub_ok["id_subestacao"].astype(str).str.strip().str.upper()
    sub_ok["nom_norm"] = sub_ok["nom_subestacao"].map(norm_sub_name)

    by_pref = sub_ok.groupby("sub_prefix", as_index=False).agg(
        lat_pref=("val_latitude", "mean"), lon_pref=("val_longitude", "mean")
    )
    by_name = sub_ok.groupby(["id_estado", "nom_norm"], as_index=False).agg(
        lat_name=("val_latitude", "mean"), lon_name=("val_longitude", "mean")
    )

    ativos["sub_prefix"] = ativos["id_pontoconexao"].astype(str).str.split("-").str[0].str.strip().str.upper()
    ativos["nom_norm"] = ativos["nom_pontoconexao"].map(norm_sub_name)
    ativos = ativos.merge(by_pref, on="sub_prefix", how="left").merge(by_name, on=["id_estado", "nom_norm"], how="left")

    ativos["latitude"] = np.nan
    ativos["longitude"] = np.nan
    ativos["origem_coordenada"] = ""
    ativos["granularidade_coordenada"] = ""
    ativos["ref_geografica"] = ""

    # Prioridade 1: match por ID da subestação ONS
    m_pref = ativos["lat_pref"].notna()
    ativos.loc[m_pref, "latitude"] = ativos.loc[m_pref, "lat_pref"]
    ativos.loc[m_pref, "longitude"] = ativos.loc[m_pref, "lon_pref"]
    ativos.loc[m_pref, "origem_coordenada"] = "SUBESTACAO_ONS_ID"
    ativos.loc[m_pref, "granularidade_coordenada"] = "SUBESTACAO"
    ativos.loc[m_pref, "ref_geografica"] = ativos.loc[m_pref, "nom_pontoconexao"]

    # Prioridade 2: match por nome normalizado da subestação ONS + UF
    m_name = (~m_pref) & ativos["lat_name"].notna()
    ativos.loc[m_name, "latitude"] = ativos.loc[m_name, "lat_name"]
    ativos.loc[m_name, "longitude"] = ativos.loc[m_name, "lon_name"]
    ativos.loc[m_name, "origem_coordenada"] = "SUBESTACAO_ONS_NOME"
    ativos.loc[m_name, "granularidade_coordenada"] = "SUBESTACAO"
    ativos.loc[m_name, "ref_geografica"] = ativos.loc[m_name, "nom_pontoconexao"]

    # Prioridade 3: fallback de município oficial para os 14 ativos restantes
    missing_idx = ativos.index[ativos["latitude"].isna()].tolist()
    print(f"Completando {len(missing_idx)} ativos via coordenada oficial do município...")
    for idx in missing_idx:
        uid = ativos.at[idx, "id_ons"]
        if uid not in FALLBACK_MUNICIPIO:
            raise KeyError(f"Ativo sem coordenada não mapeado em FALLBACK_MUNICIPIO: {uid}")
        mun, est = FALLBACK_MUNICIPIO[uid]
        lat, lon, label = geocode_municipio(mun, est)
        ativos.at[idx, "latitude"] = lat
        ativos.at[idx, "longitude"] = lon
        ativos.at[idx, "origem_coordenada"] = "MUNICIPIO_GEOCODING_BR"
        ativos.at[idx, "granularidade_coordenada"] = "MUNICIPIO"
        ativos.at[idx, "ref_geografica"] = label
        print(f"  {uid:<14} -> {label} ({lat:.4f}, {lon:.4f})")
        time.sleep(0.15)

    ativos = ativos.drop(columns=["sub_prefix", "nom_norm", "lat_pref", "lon_pref", "lat_name", "lon_name"])

    # Preserva coordenadas da subestação/município ONS como referência auditável e para cluster_clima_id
    ativos["lat_subestacao"] = ativos["latitude"].astype(float).round(6)
    ativos["lon_subestacao"] = ativos["longitude"].astype(float).round(6)

    # 4. Prioridade 1 (real do parque): Centroide oficial via ANEEL SIGA (CEG -> lat/lon real)
    siga_path = RAW / "aneel_cadastro" / "ANEEL_SIGA_EMPREENDIMENTOS.parquet"
    aneel_df = compute_aneel_siga_centroids(ativos, rel, siga_path, max_dist_sub_km=300.0)
    if not aneel_df.empty:
        ativos = ativos.merge(aneel_df, on="id_ons", how="left")
        m_aneel = ativos["lat_aneel"].notna() & ativos["lon_aneel"].notna()
        ativos.loc[m_aneel, "latitude"] = ativos.loc[m_aneel, "lat_aneel"]
        ativos.loc[m_aneel, "longitude"] = ativos.loc[m_aneel, "lon_aneel"]
        ativos.loc[m_aneel, "origem_coordenada"] = "ANEEL_SIGA_CEG"
        ativos.loc[m_aneel & (ativos["eh_conjunto"] == 1), "granularidade_coordenada"] = "CONJUNTO_CENTROID"
        ativos.loc[m_aneel & (ativos["eh_conjunto"] == 0), "granularidade_coordenada"] = "USINA_ANEEL"
        ativos.loc[m_aneel & ativos["ref_aneel"].ne(""), "ref_geografica"] = ativos.loc[
            m_aneel & ativos["ref_aneel"].ne(""), "ref_aneel"
        ]
        ativos = ativos.drop(columns=["lat_aneel", "lon_aneel", "ref_aneel"])

    # Sanity checks de coordenadas válidas no Brasil
    assert ativos["latitude"].notna().all() and ativos["longitude"].notna().all(), "Há ativos sem coordenada!"
    assert ativos["latitude"].between(-34.0, 6.0).all(), "Latitude fora do Brasil!"
    assert ativos["longitude"].between(-74.0, -34.0).all(), "Longitude fora do Brasil!"
    assert ativos["potencia_instalada_mw"].notna().all(), "Há ativos sem potência instalada!"

    # Agrupamento geográfico em grade de 0,15° (~16 km) baseado na subestação ONS (preserva join com clima Open-Meteo)
    ativos["lat_cluster"] = (np.round(ativos["lat_subestacao"] / 0.15) * 0.15).round(4)
    ativos["lon_cluster"] = (np.round(ativos["lon_subestacao"] / 0.15) * 0.15).round(4)
    clusters = (
        ativos[["lat_cluster", "lon_cluster"]]
        .drop_duplicates()
        .sort_values(["lat_cluster", "lon_cluster"])
        .reset_index(drop=True)
    )
    clusters["cluster_clima_id"] = [f"CLM_{i:03d}" for i in range(len(clusters))]
    ativos = ativos.merge(clusters, on=["lat_cluster", "lon_cluster"], how="left")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    ativos.to_parquet(OUT_PATH, index=False)

    print(f"\nCadastro salvo em: {OUT_PATH}")
    print(f"Total de ativos: {len(ativos)} (Solar={int((ativos['fonte']=='SOLAR').sum())}, Eólica={int((ativos['fonte']=='EOLICA').sum())})")
    print("Origem das coordenadas:")
    print(ativos.groupby(["fonte", "granularidade_coordenada", "origem_coordenada"]).size().to_string())
    print(f"\nClusters geográficos únicos (~16 km) para Open-Meteo: {ativos['cluster_clima_id'].nunique()}")
    print(f"  Apenas Solar:  {ativos.loc[ativos['fonte']=='SOLAR', 'cluster_clima_id'].nunique()} clusters")
    print(f"  Apenas Eólica: {ativos.loc[ativos['fonte']=='EOLICA', 'cluster_clima_id'].nunique()} clusters")
    return ativos


if __name__ == "__main__":
    build_cadastro()
