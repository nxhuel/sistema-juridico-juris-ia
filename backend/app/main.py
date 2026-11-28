"""API HTTP de JurisIA (FastAPI). SQL directo, sin ORM."""
from __future__ import annotations

import logging
import secrets
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import audit, db, embeddings, ingestion, openrouter
from .auth import admin_user, current_user
from .config import settings
from .db import fetch_all, fetch_one, tx
from .routes_auth import router as auth_router
from .routes_cases import router as cases_router
from .routes_kb import router as kb_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("jurisia")


def _ensure_jwt_secret() -> None:
    """Sin JWT_SECRET se genera uno y se guarda en la base (igual en todas las instancias)."""
    if settings.jwt_secret:
        return
    with tx() as conn:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('jwt_secret', %s) ON CONFLICT (key) DO NOTHING",
            (secrets.token_urlsafe(48),),
        )
        settings.jwt_secret = conn.execute("SELECT value FROM app_settings WHERE key = 'jwt_secret'").fetchone()["value"]
    log.warning("JWT_SECRET no definido: se usa uno generado y guardado en la base. Recomendado definirlo en el entorno.")


_startup = {"ok": False, "error": None, "last_try": 0.0}
_startup_lock = threading.Lock()


def _init_backend() -> bool:
    """Migraciones + pool. Si falla no tira abajo la app: guarda el error y reintenta."""
    with _startup_lock:
        if _startup["ok"]:
            return True
        _startup["last_try"] = time.time()
        try:
            Path(settings.upload_dir).mkdir(parents=True, exist_ok=True)
            db.run_migrations()
            db.open_pool()
            _ensure_jwt_secret()
        except Exception as exc:  # noqa: BLE001
            log.exception("No se pudo inicializar el backend")
            _startup["error"] = f"{exc.__class__.__name__}: {exc}"[:600]
            return False
        _startup.update(ok=True, error=None)

    pending = fetch_all("SELECT id FROM documents WHERE status = 'procesando' AND deleted_at IS NULL")

    def _boot():
        if not settings.process_inline:
            embeddings.warmup()
        openrouter.refresh_models(force=True)
        if not settings.process_inline:
            for d in pending:
                ingestion.process_document(str(d["id"]), "sistema")

    threading.Thread(target=_boot, daemon=True).start()
    return True


@asynccontextmanager
async def lifespan(_: FastAPI):
    _init_backend()
    yield
    if _startup["ok"]:
        db.close_pool()


app = FastAPI(title="JurisIA API", version="1.0.0", lifespan=lifespan)


@app.middleware("http")
async def require_backend(request, call_next):
    """Si la base no esta disponible responde 503 con el motivo (con CORS) en vez de caerse."""
    if not _startup["ok"] and request.method != "OPTIONS":
        if time.time() - _startup["last_try"] > 20:
            from starlette.concurrency import run_in_threadpool

            await run_in_threadpool(_init_backend)
        if not _startup["ok"]:
            return JSONResponse(
                {"ok": False, "detail": f"El backend no pudo conectarse a la base de datos: {_startup['error']}"},
                status_code=503,
            )
    return await call_next(request)


# CORS se agrega al final para que envuelva tambien las respuestas de error
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ----------------------------------------------------------------------------
# Salud, modelos y verificacion de auditoria
# ----------------------------------------------------------------------------
@app.get("/api/health")
def health():
    row = fetch_one("SELECT now() AS now, (SELECT extversion FROM pg_extension WHERE extname='vector') AS pgvector")
    return {"ok": True, "db_time": row["now"], "pgvector": row["pgvector"],
            "openrouter_key": bool(settings.openrouter_api_key)}


@app.get("/api/models")
def models(_: dict = Depends(current_user)):
    rows = openrouter.list_models()
    return {
        "configured": bool(settings.openrouter_api_key),
        "models": rows,
        "any_available": any(r["available"] for r in rows),
    }


@app.post("/api/models/refresh")
def models_refresh(_: dict = Depends(admin_user)):
    return {"free_models": openrouter.refresh_models(force=True)}


@app.get("/api/audit/verify")
def verify_audit(_: dict = Depends(current_user)):
    return audit.verify_chain()


app.include_router(auth_router)
app.include_router(cases_router)
app.include_router(kb_router)
