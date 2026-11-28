"""Utilidades compartidas por las rutas."""
from __future__ import annotations

import hashlib
import re
import uuid
from pathlib import Path

from fastapi import BackgroundTasks, HTTPException, UploadFile

from . import audit, ingestion
from .auth import actor_label
from .config import settings

DOC_COLS = (
    "id, name, status, selected, created_at, sha256, size_bytes, source_type, url, error, n_chunks, approval"
)


def as_uuid(value: str) -> str:
    try:
        return str(uuid.UUID(str(value)))
    except ValueError:
        raise HTTPException(404, "No encontrado") from None


def safe_name(name: str) -> str:
    name = Path(name or "archivo").name
    return re.sub(r"[^\w.\- ()áéíóúÁÉÍÓÚñÑüÜ]", "_", name)[:200] or "archivo"


def schedule(bg: BackgroundTasks, doc_id: str, actor: str) -> None:
    """Procesa el documento en segundo plano (Docker) o dentro del request (Vercel)."""
    if settings.process_inline:
        ingestion.process_document(doc_id, actor)
    else:
        bg.add_task(ingestion.process_document, doc_id, actor)


async def store_upload(
    f: UploadFile, *, scope: str, owner_id: str, user: dict, conn, approval: str = "aprobado"
) -> dict:
    ext = Path(f.filename or "").suffix.lower()
    if ext not in ingestion.ALLOWED_EXT:
        raise HTTPException(400, f"Formato no admitido: {f.filename}. Use PDF, DOCX, TXT, MD o XLSX.")
    data = await f.read()
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise HTTPException(413, f"{f.filename} supera {settings.max_upload_mb} MB")
    doc_id = str(uuid.uuid4())
    name = safe_name(f.filename or "archivo")
    folder = Path(settings.upload_dir) / doc_id
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    digest = hashlib.sha256(data).hexdigest()
    row = conn.execute(
        f"""
        INSERT INTO documents (id, scope, case_id, folder_id, name, source_type, mime_type,
                               size_bytes, sha256, storage_path, created_by, created_by_id, approval)
        VALUES (%s, %s, %s, %s, %s, 'archivo', %s, %s, %s, %s, %s, %s, %s)
        RETURNING {DOC_COLS}
        """,
        (
            doc_id,
            scope,
            owner_id if scope == "case" else None,
            owner_id if scope == "kb" else None,
            name,
            f.content_type,
            len(data),
            digest,
            str(path),
            actor_label(user),
            user["id"],
            approval,
        ),
    ).fetchone()
    conn.execute("INSERT INTO document_files (document_id, content) VALUES (%s, %s)", (doc_id, data))
    audit.log_event(
        conn,
        action="cargar_documento" if approval == "aprobado" else "proponer_documento",
        entity="document",
        entity_id=doc_id,
        case_id=owner_id if scope == "case" else None,
        actor=actor_label(user),
        actor_id=user["id"],
        payload={"nombre": name, "sha256": digest, "bytes": len(data), "ambito": scope,
                 "carpeta_id": owner_id if scope == "kb" else None, "aprobacion": approval},
    )
    return row
