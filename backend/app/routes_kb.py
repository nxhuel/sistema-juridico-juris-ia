"""Base de conocimiento, relaciones entre normas y modulo de administracion.

- Todos (invitados incluidos) ven lo APROBADO y pueden PROPONER carpetas,
  documentos, enlaces y relaciones: quedan 'pendiente' hasta que un admin decide.
- Cada usuario ve ademas sus propias propuestas (pendientes o rechazadas).
- Eliminar, desactivar, aprobar y rechazar: solo administradores.
"""
from __future__ import annotations

from urllib.parse import quote, urlparse

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import audit, auth, ingestion
from .auth import actor_label, admin_user, current_user
from .common import DOC_COLS, as_uuid, schedule, store_upload
from .db import fetch_all, fetch_one, tx
from .routes_cases import case_document_access

router = APIRouter(prefix="/api", tags=["base de conocimiento"])


def _approval_for(u: dict) -> str:
    return "aprobado" if u["role"] == "admin" else "pendiente"


# ----------------------------------------------------------------------------
# Carpetas y documentos
# ----------------------------------------------------------------------------
class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=1000)


class LinkIn(BaseModel):
    url: str = Field(min_length=8, max_length=2000)


KB_DOC_COLS = ", ".join(f"d.{c.strip()}" for c in DOC_COLS.split(","))


@router.get("/kb/folders")
def list_folders(all: bool = False, u: dict = Depends(current_user)):
    """Aprobado + propuestas propias. Con all=true (solo admin) devuelve todo."""
    see_all = all and u["role"] == "admin"
    folders = fetch_all(
        """
        SELECT f.id, f.name, f.description, f.created_at, f.approval, f.review_note,
               p.name AS proposed_by_name, (f.proposed_by = %(uid)s) AS mine
        FROM kb_folders f LEFT JOIN users p ON p.id = f.proposed_by
        WHERE f.deleted_at IS NULL
          AND (%(all)s OR f.approval = 'aprobado' OR f.proposed_by = %(uid)s)
        ORDER BY f.name
        """,
        {"uid": u["id"], "all": see_all},
    )
    docs = fetch_all(
        f"""
        SELECT d.folder_id, {KB_DOC_COLS}, d.review_note, p.name AS proposed_by_name,
               (d.created_by_id = %(uid)s) AS mine
        FROM documents d LEFT JOIN users p ON p.id = d.created_by_id
        WHERE d.scope = 'kb' AND d.deleted_at IS NULL
          AND (%(all)s OR d.approval = 'aprobado' OR d.created_by_id = %(uid)s)
        ORDER BY d.created_at
        """,
        {"uid": u["id"], "all": see_all},
    )
    by_folder: dict = {}
    for d in docs:
        by_folder.setdefault(d.pop("folder_id"), []).append(d)
    return [{**f, "documents": by_folder.get(f["id"], [])} for f in folders]


@router.post("/kb/folders", status_code=201)
def create_folder(body: FolderIn, u: dict = Depends(current_user)):
    approval = _approval_for(u)
    with tx() as conn:
        exists = conn.execute(
            "SELECT 1 FROM kb_folders WHERE lower(name) = lower(%s) AND deleted_at IS NULL AND approval <> 'rechazado'",
            (body.name.strip(),),
        ).fetchone()
        if exists:
            raise HTTPException(409, "Ya existe (o está propuesta) una carpeta con ese nombre.")
        row = conn.execute(
            """
            INSERT INTO kb_folders (name, description, created_by, approval, proposed_by)
            VALUES (%s, %s, %s, %s, %s) RETURNING id, name
            """,
            (body.name.strip(), body.description, actor_label(u), approval, u["id"]),
        ).fetchone()
        audit.log_event(conn, action="crear" if approval == "aprobado" else "proponer", entity="kb_folder",
                        entity_id=row["id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": row["name"], "aprobacion": approval})
    return {"id": str(row["id"]), "approval": approval}


def _folder_for_upload(folder_id: str, u: dict) -> dict:
    f = fetch_one("SELECT * FROM kb_folders WHERE id = %s AND deleted_at IS NULL", (as_uuid(folder_id),))
    if not f:
        raise HTTPException(404, "Carpeta no encontrada")
    allowed = (
        u["role"] == "admin"
        or f["approval"] == "aprobado"
        or (f["approval"] == "pendiente" and f["proposed_by"] == u["id"])
    )
    if not allowed:
        raise HTTPException(404, "Carpeta no encontrada")
    return f


@router.delete("/kb/folders/{folder_id}")
def delete_folder(folder_id: str, u: dict = Depends(admin_user)):
    with tx() as conn:
        row = conn.execute(
            "UPDATE kb_folders SET deleted_at = now() WHERE id = %s AND deleted_at IS NULL RETURNING id, name",
            (as_uuid(folder_id),),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Carpeta no encontrada")
        conn.execute(
            "UPDATE law_relations SET deleted_at = now() WHERE (source_folder_id = %s OR target_folder_id = %s) AND deleted_at IS NULL",
            (row["id"], row["id"]),
        )
        audit.log_event(conn, action="eliminar", entity="kb_folder", entity_id=row["id"], actor=actor_label(u),
                        actor_id=u["id"], payload={"nombre": row["name"]})
    return {"ok": True}


@router.post("/kb/folders/{folder_id}/documents", status_code=201)
async def upload_kb_documents(
    folder_id: str, bg: BackgroundTasks, files: list[UploadFile] = File(...), u: dict = Depends(current_user)
):
    f = _folder_for_upload(folder_id, u)
    rows = []
    with tx() as conn:
        for up in files:
            rows.append(await store_upload(up, scope="kb", owner_id=str(f["id"]), user=u, conn=conn,
                                           approval=_approval_for(u)))
    for r in rows:
        schedule(bg, str(r["id"]), actor_label(u))
    return {"ok": True, "approval": _approval_for(u), "count": len(rows)}


@router.post("/kb/folders/{folder_id}/links", status_code=201)
def add_link(folder_id: str, body: LinkIn, bg: BackgroundTasks, u: dict = Depends(current_user)):
    f = _folder_for_upload(folder_id, u)
    url = body.url.strip()
    if urlparse(url).scheme not in ("http", "https"):
        raise HTTPException(400, "El enlace debe comenzar con http:// o https://")
    approval = _approval_for(u)
    with tx() as conn:
        row = conn.execute(
            """
            INSERT INTO documents (scope, folder_id, name, source_type, url, created_by, created_by_id, approval)
            VALUES ('kb', %s, %s, 'enlace', %s, %s, %s, %s) RETURNING id
            """,
            (f["id"], url, url, actor_label(u), u["id"], approval),
        ).fetchone()
        audit.log_event(conn, action="cargar_enlace" if approval == "aprobado" else "proponer_enlace",
                        entity="document", entity_id=row["id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"url": url, "carpeta": f["name"], "aprobacion": approval})
    schedule(bg, str(row["id"]), actor_label(u))
    return {"ok": True, "approval": approval}


# ----------------------------------------------------------------------------
# Eliminar / reprocesar documentos (de caso o de la base)
# ----------------------------------------------------------------------------
def _doc_admin_or_case(doc_id: str, u: dict) -> dict:
    doc = fetch_one("SELECT id, scope, name, case_id, folder_id, sha256, created_by_id FROM documents WHERE id = %s AND deleted_at IS NULL",
                    (as_uuid(doc_id),))
    if not doc:
        raise HTTPException(404, "Documento no encontrado")
    if doc["scope"] == "kb":
        if u["role"] != "admin":
            raise HTTPException(403, "Solo los administradores pueden modificar la base de conocimiento.")
    else:
        _, c = case_document_access(doc_id, u)
        if c["my_role"] != "owner" and doc["created_by_id"] != u["id"]:
            raise HTTPException(403, "Solo el creador del caso o quien subió el documento puede hacerlo.")
    return doc


SAFE_TYPES = {
    "pdf": "application/pdf",
    "txt": "text/plain; charset=utf-8",
    "md": "text/plain; charset=utf-8",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


@router.get("/documents/{doc_id}/file")
def document_file(doc_id: str, download: bool = False, u: dict = Depends(current_user)):
    """Ver o descargar el archivo original.

    - Base de conocimiento: cualquier usuario (invitados incluidos) si el documento y su
      carpeta estan aprobados; lo pendiente o rechazado solo lo ve quien lo propuso o un admin.
    - Documentos de un caso: solo el dueno y los miembros del caso.
    """
    doc = fetch_one(
        """
        SELECT d.id, d.scope, d.name, d.source_type, d.url, d.mime_type, d.storage_path, d.case_id,
               d.approval, d.created_by_id, f.approval AS folder_approval, f.deleted_at AS folder_deleted
        FROM documents d LEFT JOIN kb_folders f ON f.id = d.folder_id
        WHERE d.id = %s AND d.deleted_at IS NULL
        """,
        (as_uuid(doc_id),),
    )
    if not doc:
        raise HTTPException(404, "Documento no encontrado")
    if doc["scope"] == "kb":
        public = doc["approval"] == "aprobado" and doc["folder_approval"] == "aprobado" and doc["folder_deleted"] is None
        if not (public or u["role"] == "admin" or doc["created_by_id"] == u["id"]):
            raise HTTPException(404, "Documento no encontrado")
    else:
        case_document_access(doc_id, u)  # 404 si no es miembro del caso
    if doc["source_type"] == "enlace":
        raise HTTPException(400, "Es un enlace: ábralo directamente desde su dirección web.")
    try:
        data = ingestion.read_original(str(doc["id"]), doc["storage_path"])
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from None
    if doc["scope"] == "case":
        audit.log_event(None, action="descargar_documento" if download else "ver_documento", entity="document",
                        entity_id=doc["id"], case_id=doc["case_id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": doc["name"]})
    # El tipo se decide por la extension (lista cerrada), nunca por lo que declaro quien subio
    # el archivo: asi un archivo no puede hacerse pasar por una pagina web.
    ext = doc["name"].rsplit(".", 1)[-1].lower() if "." in doc["name"] else ""
    media = SAFE_TYPES.get(ext, "application/octet-stream")
    inline_ok = ext in ("pdf", "txt", "md")
    ascii_name = doc["name"].encode("ascii", "ignore").decode() or "documento"
    disposition = "inline" if (inline_ok and not download) else "attachment"
    return Response(
        content=data,
        media_type=media,
        headers={
            "Content-Disposition": f'{disposition}; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(doc["name"])}',
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
            "Cache-Control": "private, no-store",
        },
    )


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: str, u: dict = Depends(current_user)):
    doc = _doc_admin_or_case(doc_id, u)
    with tx() as conn:
        conn.execute(
            "UPDATE documents SET deleted_at = now(), deleted_by = %s, selected = false WHERE id = %s",
            (actor_label(u), doc["id"]),
        )
        audit.log_event(conn, action="eliminar", entity="document", entity_id=doc["id"], case_id=doc["case_id"],
                        actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": doc["name"], "sha256": doc["sha256"],
                                 "carpeta_id": str(doc["folder_id"]) if doc["folder_id"] else None})
    return {"ok": True}


@router.post("/documents/{doc_id}/reprocess")
def reprocess_document(doc_id: str, bg: BackgroundTasks, u: dict = Depends(current_user)):
    doc = _doc_admin_or_case(doc_id, u)
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE documents SET status = 'procesando', error = NULL, selected = false
            WHERE id = %s AND status <> 'procesando' RETURNING id
            """,
            (doc["id"],),
        ).fetchone()
        if not row:
            raise HTTPException(409, "El documento ya se está procesando")
        audit.log_event(conn, action="reprocesar", entity="document", entity_id=doc["id"], case_id=doc["case_id"],
                        actor=actor_label(u), actor_id=u["id"], payload={"nombre": doc["name"]})
    schedule(bg, str(doc["id"]), actor_label(u))
    return {"ok": True}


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
       r.approval, r.review_note, s.name AS source_name, t.name AS target_name, r.created_at,
       p.name AS proposed_by_name, (r.proposed_by = %(uid)s) AS mine
FROM law_relations r
JOIN kb_folders s ON s.id = r.source_folder_id
JOIN kb_folders t ON t.id = r.target_folder_id
LEFT JOIN users p ON p.id = r.proposed_by
WHERE r.deleted_at IS NULL AND s.deleted_at IS NULL AND t.deleted_at IS NULL
"""


@router.get("/relations")
def list_relations(all: bool = False, u: dict = Depends(current_user)):
    see_all = all and u["role"] == "admin"
    return fetch_all(
        REL_SQL + " AND (%(all)s OR r.approval = 'aprobado' OR r.proposed_by = %(uid)s) ORDER BY s.name, r.relation_type, t.name",
        {"uid": u["id"], "all": see_all},
    )


@router.post("/relations", status_code=201)
def create_relation(body: RelationIn, u: dict = Depends(current_user)):
    src = _folder_for_upload(body.source_folder_id, u)
    dst = _folder_for_upload(body.target_folder_id, u)
    if src["id"] == dst["id"]:
        raise HTTPException(400, "Origen y destino deben ser distintos")
    approval = _approval_for(u)
    with tx() as conn:
        dup = conn.execute(
            """
            SELECT 1 FROM law_relations WHERE source_folder_id = %s AND target_folder_id = %s
              AND relation_type = %s AND deleted_at IS NULL AND approval <> 'rechazado'
            """,
            (src["id"], dst["id"], body.relation_type),
        ).fetchone()
        if dup:
            raise HTTPException(409, "Esa relación ya existe o está pendiente de aprobación")
        row = conn.execute(
            """
            INSERT INTO law_relations (source_folder_id, target_folder_id, relation_type, criterion,
                                       created_by, approval, proposed_by)
            VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id
            """,
            (src["id"], dst["id"], body.relation_type, body.criterion, actor_label(u), approval, u["id"]),
        ).fetchone()
        audit.log_event(conn, action="crear" if approval == "aprobado" else "proponer", entity="law_relation",
                        entity_id=row["id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"origen": src["name"], "destino": dst["name"], "tipo": body.relation_type,
                                 "criterio": body.criterion, "aprobacion": approval})
    return {"id": str(row["id"]), "approval": approval}


@router.patch("/relations/{rel_id}")
def update_relation(rel_id: str, body: RelationPatch, u: dict = Depends(admin_user)):
    with tx() as conn:
        row = conn.execute(
            """
            UPDATE law_relations SET active = coalesce(%s, active), criterion = coalesce(%s, criterion)
            WHERE id = %s AND deleted_at IS NULL RETURNING id, active, criterion
            """,
            (body.active, body.criterion, as_uuid(rel_id)),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Relación no encontrada")
        audit.log_event(conn, action="modificar", entity="law_relation", entity_id=row["id"], actor=actor_label(u),
                        actor_id=u["id"], payload={"activa": row["active"], "criterio": row["criterion"]})
    return {"ok": True}


@router.delete("/relations/{rel_id}")
def delete_relation(rel_id: str, u: dict = Depends(admin_user)):
    with tx() as conn:
        row = conn.execute(
            "UPDATE law_relations SET deleted_at = now() WHERE id = %s AND deleted_at IS NULL RETURNING id",
            (as_uuid(rel_id),),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Relación no encontrada")
        audit.log_event(conn, action="eliminar", entity="law_relation", entity_id=row["id"], actor=actor_label(u),
                        actor_id=u["id"])
    return {"ok": True}


# ----------------------------------------------------------------------------
# Administrar sistema: solicitudes pendientes y usuarios
# ----------------------------------------------------------------------------
@router.get("/admin/pending")
def pending(u: dict = Depends(admin_user)):
    folders = fetch_all(
        """
        SELECT f.id, f.name, f.description, f.created_at, p.name AS proposed_by_name, p.email AS proposed_by_email
        FROM kb_folders f LEFT JOIN users p ON p.id = f.proposed_by
        WHERE f.deleted_at IS NULL AND f.approval = 'pendiente' ORDER BY f.created_at
        """
    )
    documents = fetch_all(
        f"""
        SELECT {KB_DOC_COLS}, f.name AS folder_name, f.approval AS folder_approval,
               p.name AS proposed_by_name, p.email AS proposed_by_email
        FROM documents d JOIN kb_folders f ON f.id = d.folder_id LEFT JOIN users p ON p.id = d.created_by_id
        WHERE d.scope = 'kb' AND d.deleted_at IS NULL AND f.deleted_at IS NULL AND d.approval = 'pendiente'
        ORDER BY d.created_at
        """
    )
    relations = fetch_all(
        REL_SQL.replace("%(uid)s", "NULL::uuid") + " AND r.approval = 'pendiente' ORDER BY r.created_at"
    )
    return {"folders": folders, "documents": documents, "relations": relations}


class ReviewIn(BaseModel):
    entity: str = Field(pattern="^(folder|document|relation)$")
    id: str
    decision: str = Field(pattern="^(aprobar|rechazar)$")
    note: str = Field(default="", max_length=1000)


@router.post("/admin/review")
def review(body: ReviewIn, u: dict = Depends(admin_user)):
    table = {"folder": "kb_folders", "document": "documents", "relation": "law_relations"}[body.entity]
    status = "aprobado" if body.decision == "aprobar" else "rechazado"
    with tx() as conn:
        # table sale de un diccionario fijo, nunca del usuario
        row = conn.execute(
            f"""
            UPDATE {table} SET approval = %s, reviewed_by = %s, reviewed_at = now(), review_note = %s
            WHERE id = %s AND approval = 'pendiente' AND deleted_at IS NULL RETURNING id
            """,
            (status, u["id"], body.note or None, as_uuid(body.id)),
        ).fetchone()
        if not row:
            raise HTTPException(404, "La solicitud no existe o ya fue revisada")
        if body.entity == "folder" and status == "rechazado":
            # se rechazan tambien los documentos propuestos dentro de la carpeta
            conn.execute(
                """
                UPDATE documents SET approval = 'rechazado', reviewed_by = %s, reviewed_at = now(),
                       review_note = 'Carpeta rechazada'
                WHERE folder_id = %s AND approval = 'pendiente'
                """,
                (u["id"], row["id"]),
            )
        audit.log_event(conn, action=body.decision, entity={"folder": "kb_folder", "document": "document",
                                                            "relation": "law_relation"}[body.entity],
                        entity_id=row["id"], actor=actor_label(u), actor_id=u["id"], payload={"nota": body.note})
    return {"ok": True, "approval": status}


@router.get("/admin/users")
def list_users(q: str = "", u: dict = Depends(admin_user)):
    like = f"%{q.strip().lower()}%"
    return fetch_all(
        """
        SELECT id, name, email, role, disabled, created_at, last_login_at,
               (password_hash IS NOT NULL) AS has_password, (google_sub IS NOT NULL) AS google
        FROM users
        WHERE role <> 'guest' AND (lower(email) LIKE %s OR lower(name) LIKE %s)
        ORDER BY created_at DESC LIMIT 200
        """,
        (like, like),
    )


class UserPatch(BaseModel):
    role: str | None = Field(default=None, pattern="^(user|admin)$")
    disabled: bool | None = None


@router.patch("/admin/users/{user_id}")
def update_user(user_id: str, body: UserPatch, u: dict = Depends(admin_user)):
    target_id = as_uuid(user_id)
    if target_id == str(u["id"]):
        raise HTTPException(400, "No puede cambiar su propio rol ni deshabilitarse.")
    with tx() as conn:
        t = conn.execute("SELECT id, email, role, disabled FROM users WHERE id = %s AND role <> 'guest' FOR UPDATE",
                         (target_id,)).fetchone()
        if not t:
            raise HTTPException(404, "Usuario no encontrado")
        conn.execute(
            "UPDATE users SET role = coalesce(%s, role), disabled = coalesce(%s, disabled) WHERE id = %s",
            (body.role, body.disabled, target_id),
        )
        # cualquier cambio de permisos invalida las sesiones abiertas del usuario
        auth.revoke_all_sessions(conn, target_id)
        audit.log_event(conn, action="modificar_usuario", entity="user", entity_id=target_id, actor=actor_label(u),
                        actor_id=u["id"], payload={"email": t["email"], "antes": {"rol": t["role"], "deshabilitado": t["disabled"]},
                                                   "despues": {"rol": body.role or t["role"],
                                                               "deshabilitado": t["disabled"] if body.disabled is None else body.disabled}})
    return {"ok": True}
