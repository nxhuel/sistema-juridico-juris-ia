"""API HTTP de JurisIA (FastAPI). SQL directo, sin ORM."""
from __future__ import annotations

import hashlib
import logging
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlparse

from fastapi import BackgroundTasks, Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import audit, db, embeddings, ingestion, openrouter, rag
from .config import settings
from .db import fetch_all, fetch_one, tx

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("jurisia")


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
# Utilidades
# ----------------------------------------------------------------------------
def actor(x_usuario: str | None = Header(default=None)) -> str:
    """Usuario que realiza la accion (queda en la auditoria). Header X-Usuario."""
    name = unquote(x_usuario or "").strip()[:80]
    return name or "sin_identificar"


def _uuid(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        raise HTTPException(404, "No encontrado") from None


def _case_or_404(case_id: str) -> dict:
    row = fetch_one("SELECT * FROM cases WHERE id = %s AND deleted_at IS NULL", (_uuid(case_id),))
    if not row:
        raise HTTPException(404, "Caso no encontrado")
    return row


def _safe_name(name: str) -> str:
    name = Path(name or "archivo").name
    return re.sub(r"[^\w.\- ()áéíóúÁÉÍÓÚñÑüÜ]", "_", name)[:200] or "archivo"


async def _store_upload(
    f: UploadFile, *, scope: str, owner_id: str, user: str, conn
) -> dict:
    ext = Path(f.filename or "").suffix.lower()
    if ext not in ingestion.ALLOWED_EXT:
        raise HTTPException(400, f"Formato no admitido: {f.filename}. Use PDF, DOCX, TXT, MD o XLSX.")
    data = await f.read()
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"{f.filename} supera {settings.max_upload_mb} MB")
    doc_id = str(uuid.uuid4())
    name = _safe_name(f.filename or "archivo")
    folder = Path(settings.upload_dir) / doc_id
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    sha = hashlib.sha256(data).hexdigest()
    row = conn.execute(
        """
        INSERT INTO documents (id, scope, case_id, folder_id, name, source_type, mime_type,
                               size_bytes, sha256, storage_path, created_by)
        VALUES (%s, %s, %s, %s, %s, 'archivo', %s, %s, %s, %s, %s)
        RETURNING id, name, status, selected, created_at, sha256, size_bytes, source_type, url, error, n_chunks
        """,
        (
            doc_id,
            scope,
            owner_id if scope == "case" else None,
            owner_id if scope == "kb" else None,
            name,
            f.content_type,
            len(data),
            sha,
            str(path),
            user,
        ),
    ).fetchone()
    audit.log_event(
        conn,
        action="cargar_documento",
        entity="document",
        entity_id=doc_id,
        case_id=owner_id if scope == "case" else None,
        actor=user,
        payload={"nombre": name, "sha256": sha, "bytes": len(data), "ambito": scope,
                 "carpeta_id": owner_id if scope == "kb" else None},
    )
    return row


def _schedule(bg: BackgroundTasks, doc_id: str, user: str) -> None:
    """Procesa el documento en segundo plano (Docker) o dentro del request (Vercel)."""
    if settings.process_inline:
        ingestion.process_document(doc_id, user)
    else:
        bg.add_task(ingestion.process_document, doc_id, user)


DOC_COLS = "id, name, status, selected, created_at, sha256, size_bytes, source_type, url, error, n_chunks"


# ----------------------------------------------------------------------------
# Salud
# ----------------------------------------------------------------------------
@app.get("/api/health")
def health():
    row = fetch_one("SELECT now() AS now, (SELECT extversion FROM pg_extension WHERE extname='vector') AS pgvector")
    return {"ok": True, "db_time": row["now"], "pgvector": row["pgvector"],
            "openrouter_key": bool(settings.openrouter_api_key)}


# ----------------------------------------------------------------------------
# Casos (= chats = tickets de auditoria)
# ----------------------------------------------------------------------------
class CaseIn(BaseModel):
    name: str = Field(min_length=1, max_length=300)


class CasePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=300)
    status: str | None = Field(default=None, pattern="^(abierto|cerrado)$")


@app.get("/api/cases")
def list_cases():
    return fetch_all(
        """
        SELECT c.id, c.ticket_number, c.name, c.status, c.created_by, c.created_at, c.updated_at,
               (SELECT count(*) FROM documents d WHERE d.case_id = c.id AND d.deleted_at IS NULL) AS doc_count,
               (SELECT count(*) FROM messages m WHERE m.case_id = c.id) AS message_count
        FROM cases c
        WHERE c.deleted_at IS NULL
        ORDER BY c.updated_at DESC
        """
    )


@app.post("/api/cases", status_code=201)
def create_case(body: CaseIn, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            """
            INSERT INTO cases (name, created_by) VALUES (%s, %s)
            RETURNING id, ticket_number, name, status, created_by, created_at, updated_at
            """,
            (body.name.strip(), user),
        ).fetchone()
        audit.log_event(conn, action="crear", entity="case", entity_id=row["id"], case_id=row["id"],
                        actor=user, payload={"nombre": row["name"], "ticket": row["ticket_number"]})
    return {**row, "doc_count": 0, "message_count": 0}


@app.patch("/api/cases/{case_id}")
def update_case(case_id: str, body: CasePatch, user: str = Depends(actor)):
    before = _case_or_404(case_id)
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE cases SET name = coalesce(%s, name), status = coalesce(%s, status),
                   closed_at = CASE WHEN %s = 'cerrado' THEN now() WHEN %s = 'abierto' THEN NULL ELSE closed_at END,
                   updated_at = now()
            WHERE id = %s
            RETURNING id, ticket_number, name, status, created_by, created_at, updated_at
            """,
            (body.name, body.status, body.status, body.status, before["id"]),
        ).fetchone()
        audit.log_event(conn, action="modificar", entity="case", entity_id=row["id"], case_id=row["id"],
                        actor=user, payload={"antes": {"nombre": before["name"], "estado": before["status"]},
                                             "despues": {"nombre": row["name"], "estado": row["status"]}})
    return row


@app.delete("/api/cases/{case_id}")
def delete_case(case_id: str, user: str = Depends(actor)):
    c = _case_or_404(case_id)
    with tx() as conn:
        conn.execute("UPDATE cases SET deleted_at = now(), deleted_by = %s WHERE id = %s", (user, c["id"]))
        audit.log_event(conn, action="eliminar", entity="case", entity_id=c["id"], case_id=c["id"], actor=user,
                        payload={"nombre": c["name"], "nota": "borrado logico: el ticket se conserva"})
    return {"ok": True}


# ---- Documentos del caso ----------------------------------------------------
@app.get("/api/cases/{case_id}/documents")
def case_documents(case_id: str):
    c = _case_or_404(case_id)
    return fetch_all(
        f"SELECT {DOC_COLS} FROM documents WHERE case_id = %s AND deleted_at IS NULL ORDER BY created_at",
        (c["id"],),
    )


@app.post("/api/cases/{case_id}/documents", status_code=201)
async def upload_case_documents(
    case_id: str, bg: BackgroundTasks, files: list[UploadFile] = File(...), user: str = Depends(actor)
):
    c = _case_or_404(case_id)
    rows = []
    with tx() as conn:
        for f in files:
            rows.append(await _store_upload(f, scope="case", owner_id=str(c["id"]), user=user, conn=conn))
    for r in rows:
        _schedule(bg, str(r["id"]), user)
    if settings.process_inline:
        rows = fetch_all(f"SELECT {DOC_COLS} FROM documents WHERE id = ANY(%s::uuid[])", ([str(r["id"]) for r in rows],))
    return rows


class SelectIn(BaseModel):
    selected: bool


@app.post("/api/cases/{case_id}/documents/select")
def select_all(case_id: str, body: SelectIn, user: str = Depends(actor)):
    c = _case_or_404(case_id)
    with tx() as conn:
        n = conn.execute(
            """
            UPDATE documents SET selected = %s
            WHERE case_id = %s AND deleted_at IS NULL AND (status = 'listo' OR NOT %s)
            """,
            (body.selected, c["id"], body.selected),
        ).rowcount
        audit.log_event(conn, action="seleccionar_todos" if body.selected else "limpiar_seleccion",
                        entity="case", entity_id=c["id"], case_id=c["id"], actor=user, payload={"documentos": n})
    return {"ok": True}


@app.patch("/api/documents/{doc_id}")
def update_document(doc_id: str, body: SelectIn, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            f"""
            UPDATE documents SET selected = %s
            WHERE id = %s AND scope = 'case' AND deleted_at IS NULL AND (status = 'listo' OR NOT %s)
            RETURNING {DOC_COLS}, case_id
            """,
            (body.selected, _uuid(doc_id), body.selected),
        ).fetchone()
        if not row:
            raise HTTPException(409, "El documento no existe o todavia se esta procesando")
        audit.log_event(conn, action="marcar" if body.selected else "desmarcar", entity="document",
                        entity_id=row["id"], case_id=row["case_id"], actor=user, payload={"nombre": row["name"]})
    return row


@app.post("/api/documents/{doc_id}/reprocess")
def reprocess_document(doc_id: str, bg: BackgroundTasks, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE documents SET status = 'procesando', error = NULL, selected = false
            WHERE id = %s AND deleted_at IS NULL AND status <> 'procesando'
            RETURNING id, name, case_id
            """,
            (_uuid(doc_id),),
        ).fetchone()
        if not row:
            raise HTTPException(409, "El documento no existe o ya se esta procesando")
        audit.log_event(conn, action="reprocesar", entity="document", entity_id=row["id"],
                        case_id=row["case_id"], actor=user, payload={"nombre": row["name"]})
    _schedule(bg, str(row["id"]), user)
    return {"ok": True}


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE documents SET deleted_at = now(), deleted_by = %s, selected = false
            WHERE id = %s AND deleted_at IS NULL RETURNING id, name, case_id, folder_id, sha256
            """,
            (user, _uuid(doc_id)),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Documento no encontrado")
        audit.log_event(conn, action="eliminar", entity="document", entity_id=row["id"], case_id=row["case_id"],
                        actor=user, payload={"nombre": row["name"], "sha256": row["sha256"],
                                             "carpeta_id": str(row["folder_id"]) if row["folder_id"] else None})
    return {"ok": True}


# ---- Chat -------------------------------------------------------------------
class AskIn(BaseModel):
    content: str = Field(min_length=1, max_length=8000)
    model: str | None = "auto"
    folder_ids: list[str] = []
    relate_laws: bool = False


def _message_out(m: dict) -> dict:
    return {**m, "id": str(m["id"])}


@app.get("/api/cases/{case_id}/messages")
def list_messages(case_id: str):
    c = _case_or_404(case_id)
    return [
        _message_out(m)
        for m in fetch_all(
            "SELECT id, role, content, model, created_by, created_at, meta FROM messages WHERE case_id = %s ORDER BY created_at",
            (c["id"],),
        )
    ]


@app.post("/api/cases/{case_id}/messages")
def ask(case_id: str, body: AskIn, user: str = Depends(actor)):
    c = _case_or_404(case_id)
    if c["status"] == "cerrado":
        raise HTTPException(409, "El caso esta cerrado. Reabralo para seguir consultando.")
    folder_ids = [_uuid(f) for f in body.folder_ids]
    return rag.answer(case_id=str(c["id"]), actor=user, question=body.content.strip(), model=body.model,
                      folder_ids=folder_ids, relate_laws=body.relate_laws)


# ---- Auditoria --------------------------------------------------------------
@app.get("/api/cases/{case_id}/audit")
def case_audit(case_id: str):
    c = fetch_one("SELECT * FROM cases WHERE id = %s", (_uuid(case_id),))
    if not c:
        raise HTTPException(404, "Caso no encontrado")
    return {
        "caso": c,
        "eventos": audit.case_events(str(c["id"])),
        "llamadas_ia": fetch_all(
            """
            SELECT id, message_id, purpose, model, status, http_status, latency_ms,
                   prompt_tokens, completion_tokens, error, created_at
            FROM llm_calls WHERE case_id = %s ORDER BY id
            """,
            (c["id"],),
        ),
    }


@app.get("/api/cases/{case_id}/audit/export")
def export_ticket(case_id: str):
    data = case_audit(case_id)
    cid = data["caso"]["id"]
    data["mensajes"] = list_messages_all(str(cid))
    data["documentos"] = fetch_all(
        """
        SELECT id, name, source_type, sha256, size_bytes, status, n_chunks, created_by, created_at,
               deleted_at, deleted_by FROM documents WHERE case_id = %s ORDER BY created_at
        """,
        (cid,),
    )
    data["integridad_cadena"] = audit.verify_chain()
    data["exportado_en"] = datetime.now(timezone.utc).isoformat()
    from fastapi.encoders import jsonable_encoder

    filename = f"ticket-JUR-{data['caso']['ticket_number']:06d}.json"
    return JSONResponse(jsonable_encoder(data),
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def list_messages_all(case_id: str) -> list[dict]:
    return fetch_all(
        "SELECT id, role, content, model, created_by, created_at, meta FROM messages WHERE case_id = %s ORDER BY created_at",
        (case_id,),
    )


@app.get("/api/audit/verify")
def verify_audit():
    return audit.verify_chain()


# ----------------------------------------------------------------------------
# Base de conocimiento
# ----------------------------------------------------------------------------
class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class LinkIn(BaseModel):
    url: str = Field(min_length=8, max_length=2000)


@app.get("/api/kb/folders")
def list_folders():
    folders = fetch_all(
        "SELECT id, name, description, created_at FROM kb_folders WHERE deleted_at IS NULL ORDER BY name"
    )
    docs = fetch_all(
        f"""
        SELECT folder_id, {DOC_COLS} FROM documents
        WHERE scope = 'kb' AND deleted_at IS NULL ORDER BY created_at
        """
    )
    by_folder: dict = {}
    for d in docs:
        by_folder.setdefault(d.pop("folder_id"), []).append(d)
    return [{**f, "documents": by_folder.get(f["id"], [])} for f in folders]


@app.post("/api/kb/folders", status_code=201)
def create_folder(body: FolderIn, user: str = Depends(actor)):
    with tx() as conn:
        exists = conn.execute(
            "SELECT 1 FROM kb_folders WHERE lower(name) = lower(%s) AND deleted_at IS NULL", (body.name.strip(),)
        ).fetchone()
        if exists:
            raise HTTPException(409, "Ya existe una carpeta con ese nombre")
        row = conn.execute(
            """
            INSERT INTO kb_folders (name, description, created_by) VALUES (%s, %s, %s)
            RETURNING id, name, description, created_at
            """,
            (body.name.strip(), body.description, user),
        ).fetchone()
        audit.log_event(conn, action="crear", entity="kb_folder", entity_id=row["id"], actor=user,
                        payload={"nombre": row["name"]})
    return {**row, "documents": []}


@app.delete("/api/kb/folders/{folder_id}")
def delete_folder(folder_id: str, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            "UPDATE kb_folders SET deleted_at = now() WHERE id = %s AND deleted_at IS NULL RETURNING id, name",
            (_uuid(folder_id),),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Carpeta no encontrada")
        conn.execute(
            "UPDATE law_relations SET deleted_at = now() WHERE (source_folder_id = %s OR target_folder_id = %s) AND deleted_at IS NULL",
            (row["id"], row["id"]),
        )
        audit.log_event(conn, action="eliminar", entity="kb_folder", entity_id=row["id"], actor=user,
                        payload={"nombre": row["name"]})
    return {"ok": True}


def _folder_or_404(folder_id: str) -> dict:
    row = fetch_one("SELECT * FROM kb_folders WHERE id = %s AND deleted_at IS NULL", (_uuid(folder_id),))
    if not row:
        raise HTTPException(404, "Carpeta no encontrada")
    return row


@app.post("/api/kb/folders/{folder_id}/documents", status_code=201)
async def upload_kb_documents(
    folder_id: str, bg: BackgroundTasks, files: list[UploadFile] = File(...), user: str = Depends(actor)
):
    f = _folder_or_404(folder_id)
    rows = []
    with tx() as conn:
        for up in files:
            rows.append(await _store_upload(up, scope="kb", owner_id=str(f["id"]), user=user, conn=conn))
    for r in rows:
        _schedule(bg, str(r["id"]), user)
    if settings.process_inline:
        rows = fetch_all(f"SELECT {DOC_COLS} FROM documents WHERE id = ANY(%s::uuid[])", ([str(r["id"]) for r in rows],))
    return rows


@app.post("/api/kb/folders/{folder_id}/links", status_code=201)
def add_link(folder_id: str, body: LinkIn, bg: BackgroundTasks, user: str = Depends(actor)):
    f = _folder_or_404(folder_id)
    url = body.url.strip()
    if urlparse(url).scheme not in ("http", "https"):
        raise HTTPException(400, "El enlace debe comenzar con http:// o https://")
    with tx() as conn:
        row = conn.execute(
            f"""
            INSERT INTO documents (scope, folder_id, name, source_type, url, created_by)
            VALUES ('kb', %s, %s, 'enlace', %s, %s) RETURNING {DOC_COLS}
            """,
            (f["id"], url, url, user),
        ).fetchone()
        audit.log_event(conn, action="cargar_enlace", entity="document", entity_id=row["id"], actor=user,
                        payload={"url": url, "carpeta": f["name"]})
    _schedule(bg, str(row["id"]), user)
    return row


# ----------------------------------------------------------------------------
# Relaciones entre normas
# ----------------------------------------------------------------------------
class RelationIn(BaseModel):
    source_folder_id: str
    target_folder_id: str
    relation_type: str = Field(pattern="^(derivacion|jerarquia|supletoria)$")
    criterion: str = Field(default="", max_length=2000)


class RelationPatch(BaseModel):
    active: bool | None = None
    criterion: str | None = Field(default=None, max_length=2000)


REL_SQL = """
SELECT r.id, r.source_folder_id, r.target_folder_id, r.relation_type, r.criterion, r.active,
       s.name AS source_name, t.name AS target_name, r.created_at
FROM law_relations r
JOIN kb_folders s ON s.id = r.source_folder_id
JOIN kb_folders t ON t.id = r.target_folder_id
WHERE r.deleted_at IS NULL AND s.deleted_at IS NULL AND t.deleted_at IS NULL
"""


@app.get("/api/relations")
def list_relations():
    return fetch_all(REL_SQL + " ORDER BY s.name, r.relation_type, t.name")


@app.post("/api/relations", status_code=201)
def create_relation(body: RelationIn, user: str = Depends(actor)):
    src, dst = _folder_or_404(body.source_folder_id), _folder_or_404(body.target_folder_id)
    if src["id"] == dst["id"]:
        raise HTTPException(400, "Origen y destino deben ser distintos")
    with tx() as conn:
        dup = conn.execute(
            """
            SELECT 1 FROM law_relations WHERE source_folder_id = %s AND target_folder_id = %s
              AND relation_type = %s AND deleted_at IS NULL
            """,
            (src["id"], dst["id"], body.relation_type),
        ).fetchone()
        if dup:
            raise HTTPException(409, "Esa relacion ya existe")
        row = conn.execute(
            """
            INSERT INTO law_relations (source_folder_id, target_folder_id, relation_type, criterion, created_by)
            VALUES (%s, %s, %s, %s, %s) RETURNING id
            """,
            (src["id"], dst["id"], body.relation_type, body.criterion, user),
        ).fetchone()
        audit.log_event(conn, action="crear", entity="law_relation", entity_id=row["id"], actor=user,
                        payload={"origen": src["name"], "destino": dst["name"], "tipo": body.relation_type,
                                 "criterio": body.criterion})
    return fetch_one(REL_SQL + " AND r.id = %s", (row["id"],))


@app.patch("/api/relations/{rel_id}")
def update_relation(rel_id: str, body: RelationPatch, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE law_relations SET active = coalesce(%s, active), criterion = coalesce(%s, criterion)
            WHERE id = %s AND deleted_at IS NULL RETURNING id, active, criterion
            """,
            (body.active, body.criterion, _uuid(rel_id)),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Relacion no encontrada")
        audit.log_event(conn, action="modificar", entity="law_relation", entity_id=row["id"], actor=user,
                        payload={"activa": row["active"], "criterio": row["criterion"]})
    return fetch_one(REL_SQL + " AND r.id = %s", (row["id"],))


@app.delete("/api/relations/{rel_id}")
def delete_relation(rel_id: str, user: str = Depends(actor)):
    with tx() as conn:
        row = conn.execute(
            "UPDATE law_relations SET deleted_at = now() WHERE id = %s AND deleted_at IS NULL RETURNING id",
            (_uuid(rel_id),),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Relacion no encontrada")
        audit.log_event(conn, action="eliminar", entity="law_relation", entity_id=row["id"], actor=user)
    return {"ok": True}


# ----------------------------------------------------------------------------
# Modelos gratuitos de OpenRouter
# ----------------------------------------------------------------------------
@app.get("/api/models")
def models():
    rows = openrouter.list_models()
    return {
        "configured": bool(settings.openrouter_api_key),
        "models": rows,
        "any_available": any(r["available"] for r in rows),
    }


@app.post("/api/models/refresh")
def models_refresh():
    n = openrouter.refresh_models(force=True)
    return {"free_models": n}
