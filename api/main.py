"""API REST FastAPI oficial da plataforma FullIA Energy (Contrato R1 + Auto-Refresh Diário)."""

from __future__ import annotations

import asyncio
import gc
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from api.chat import ChatConfigError, get_gemini_api_key, stream_chat_sse
from api.schemas import (
    ChatRequest,
    DatasResponse,
    HealthResponse,
    PortfolioResponse,
    PrevisaoResponse,
)
from api.store import DEFAULT_SERVING_DIR, ForecastStore

logger = logging.getLogger("fullia.api")
AUTO_REFRESH_INTERVAL_SECONDS = 1800  # 30 minutos


def create_app(
    serving_dir: Path | str | None = None,
    enable_auto_refresh: bool | None = None,
) -> FastAPI:
    target_dir = Path(
        serving_dir
        or os.environ.get("FULLIA_SERVING_DIR", "").strip()
        or DEFAULT_SERVING_DIR
    )
    if enable_auto_refresh is None:
        # Opt-in por padrão para evitar OOM em hospedagens com limite de 512 MB (ex.: Render Free).
        # Para ativar em VPS/ambiente com mais RAM, defina FULLIA_ENABLE_AUTO_REFRESH=1.
        env_enabled = os.environ.get("FULLIA_ENABLE_AUTO_REFRESH", "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        env_disabled = os.environ.get("FULLIA_DISABLE_AUTO_REFRESH", "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        auto_refresh_enabled = env_enabled and not env_disabled
    else:
        auto_refresh_enabled = enable_auto_refresh

    refresh_lock = asyncio.Lock()

    async def _run_refresh_once(application: FastAPI, force: bool = False) -> dict[str, object]:
        async with refresh_lock:
            from src.models.live_inference import BUNDLE_PATH, needs_daily_update, run_fast_daily_update

            if not BUNDLE_PATH.exists():
                return {"updated": False, "reason": "bundle_not_found"}
            if not force and not await asyncio.to_thread(needs_daily_update):
                return {"updated": False, "reason": "already_up_to_date"}

            meta = await asyncio.to_thread(run_fast_daily_update, None, force)
            if meta is not None:
                # Libera o store anterior antes de carregar o novo para reduzir pico de RAM
                application.state.store = None
                gc.collect()
                application.state.store = await asyncio.to_thread(ForecastStore, target_dir)
                return {
                    "updated": True,
                    "ultima_data": meta.get("ultima_data"),
                    "n_datas_emissao": meta.get("n_datas_emissao"),
                }
            return {"updated": False, "reason": "no_changes"}

    async def _auto_refresh_loop(application: FastAPI) -> None:
        # Pequeno atraso para não bloquear o startup / healthcheck na nuvem
        await asyncio.sleep(3)
        while True:
            try:
                result = await _run_refresh_once(application, force=False)
                if result.get("updated"):
                    logger.info("Auto-refresh diário concluído: %s", result)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Auto-refresh diário falhou (mantendo base atual): %s", exc)
            await asyncio.sleep(AUTO_REFRESH_INTERVAL_SECONDS)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        application.state.store = ForecastStore(target_dir)
        bg_task: asyncio.Task[None] | None = None
        if auto_refresh_enabled:
            bg_task = asyncio.create_task(_auto_refresh_loop(application))
        try:
            yield
        finally:
            if bg_task is not None:
                bg_task.cancel()
                try:
                    await bg_task
                except asyncio.CancelledError:
                    pass

    application = FastAPI(
        title="FullIA Energy — API de Previsão de Curtailment",
        version="1.1.0",
        description=(
            "API REST oficial servindo previsões de curtailment (Hoje + D+1..D+7) "
            "com atualização diária automática."
        ),
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    def _get_store() -> ForecastStore:
        store: ForecastStore | None = getattr(application.state, "store", None)
        if store is None:
            store = ForecastStore(target_dir)
            application.state.store = store
        return store

    @application.get("/health", response_model=HealthResponse, tags=["Sistema"])
    def health() -> HealthResponse:
        return _get_store().get_health()

    @application.get("/datas", response_model=DatasResponse, tags=["Sistema"])
    def datas() -> DatasResponse:
        return _get_store().get_datas()

    @application.post("/admin/refresh", tags=["Sistema"])
    async def admin_refresh(force: bool = Query(default=False)) -> dict[str, object]:
        try:
            return await _run_refresh_once(application, force=force)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Falha ao atualizar previsão: {exc}") from exc

    @application.get("/portfolio", response_model=PortfolioResponse, tags=["Previsões"])
    def portfolio(
        data_emissao: str | None = Query(default=None, description="Data de emissão YYYY-MM-DD"),
        fonte: str | None = Query(default=None, description="Solar, Eólica ou Todas"),
        preco_mwh: str | None = Query(default=None, description="Preço de referência em R$/MWh (> 0)"),
        limite: str | None = Query(default="500", description="Limite máximo de ativos retornados"),
    ) -> PortfolioResponse:
        try:
            return _get_store().get_portfolio(
                data_emissao=data_emissao,
                fonte=fonte,
                preco_mwh=preco_mwh,
                limite=limite,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc).strip("'\"")) from exc

    @application.get("/previsao/{id_ons}", response_model=PrevisaoResponse, tags=["Previsões"])
    def previsao(
        id_ons: str,
        data_emissao: str | None = Query(default=None, description="Data de emissão YYYY-MM-DD"),
        preco_mwh: str | None = Query(default=None, description="Preço de referência em R$/MWh (> 0)"),
    ) -> PrevisaoResponse:
        try:
            return _get_store().get_previsao(
                id_ons=id_ons,
                data_emissao=data_emissao,
                preco_mwh=preco_mwh,
            )
        except (KeyError, LookupError) as exc:
            raise HTTPException(status_code=404, detail=str(exc).strip("'\"")) from exc

    @application.post("/chat", tags=["Assistente IA"])
    def chat(request: ChatRequest) -> StreamingResponse:
        try:
            get_gemini_api_key()
        except ChatConfigError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        return StreamingResponse(
            stream_chat_sse(_get_store(), request),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    return application


app = create_app()
