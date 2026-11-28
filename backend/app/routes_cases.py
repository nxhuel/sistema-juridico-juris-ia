"""Casos (chats/tickets), documentos del caso, mensajes, miembros y auditoria.

Regla de acceso: un caso solo existe para su dueno y sus miembros. Para cualquier
otro usuario (incluidos los admins) responde 404, sin revelar que existe.
"""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import audit, auth, rag
from .auth import actor_label, current_user, registered_user
from .common import DOC_COLS, as_uuid, schedule, store_upload
from .db import fetch_all, fetch_one, tx

router = APIRouter(prefix="/api", tags=["casos"])


# ----------------------------------------------------------------------------
# Acceso
# ----------------------------------------------------------------------------
def case_access(case_id: str, u: dict, *, owner: bool = False) -> dict:
    row = fetch_one(
        """
        SELECT c.*, m.role AS my_role
        FROM cases c
        JOIN case_members m ON m.case_id = c.id AND m.user_id = %s
        WHERE c.id = %s AND c.deleted_at IS NULL
        """,
        (u["id"], as_uuid(case_id)),
    )
    if not row:
        raise HTTPException(404, "Caso no encontrado")
    if owner and row["my_role"] != "owner":
        raise HTTPException(403, "Solo el creador del caso puede hacer esto.")
    return row


CASE_SELECT = """
SELECT c.id, c.ticket_number, c.name, c.status, c.kind, c.created_by, c.created_at, c.updated_at,
       m.role AS my_role,
       (SELECT count(*) FROM documents d WHERE d.case_id = c.id AND d.deleted_at IS NULL) AS doc_count,
       (SELECT count(*) FROM messages x WHERE x.case_id = c.id) AS message_count,
       (SELECT count(*) FROM case_members y WHERE y.case_id = c.id) AS member_count
FROM cases c
JOIN case_members m ON m.case_id = c.id AND m.user_id = %(uid)s
WHERE c.deleted_at IS NULL
"""


# ----------------------------------------------------------------------------
# Casos
# ----------------------------------------------------------------------------
class CaseIn(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    kind: str = Field(default="individual", pattern="^(individual|grupal)$")


class CasePatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=300)
    status: str | None = Field(default=None, pattern="^(abierto|cerrado)$")


@router.get("/cases")
def list_cases(kind: str | None = None, u: dict = Depends(current_user)):
    if kind not in (None, "individual", "grupal"):
        raise HTTPException(400, "Tipo inválido")
    sql = CASE_SELECT + (" AND c.kind = %(kind)s" if kind else "") + " ORDER BY c.updated_at DESC"
    return fetch_all(sql, {"uid": u["id"], "kind": kind})


@router.post("/cases", status_code=201)
def create_case(body: CaseIn, u: dict = Depends(current_user)):
    if body.kind == "grupal" and u["role"] == "guest":
        raise HTTPException(403, "Los chats grupales requieren una cuenta.")
    with tx() as conn:
        row = conn.execute(
            """
            INSERT INTO cases (name, created_by, owner_id, kind) VALUES (%s, %s, %s, %s)
            RETURNING id, ticket_number, name
            """,
            (body.name.strip(), u["name"], u["id"], body.kind),
        ).fetchone()
        conn.execute(
            "INSERT INTO case_members (case_id, user_id, role, added_by) VALUES (%s, %s, 'owner', %s)",
            (row["id"], u["id"], u["id"]),
        )
        audit.log_event(conn, action="crear", entity="case", entity_id=row["id"], case_id=row["id"],
                        actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": row["name"], "ticket": row["ticket_number"], "tipo": body.kind})
    return fetch_one(CASE_SELECT + " AND c.id = %(cid)s", {"uid": u["id"], "cid": row["id"]})


@router.patch("/cases/{case_id}")
def update_case(case_id: str, body: CasePatch, u: dict = Depends(current_user)):
    before = case_access(case_id, u, owner=True)
    with tx() as conn:
        conn.execute(
            """
            UPDATE cases SET name = coalesce(%s, name), status = coalesce(%s, status),
                   closed_at = CASE WHEN %s = 'cerrado' THEN now() WHEN %s = 'abierto' THEN NULL ELSE closed_at END,
                   updated_at = now()
            WHERE id = %s
            """,
            (body.name, body.status, body.status, body.status, before["id"]),
        )
        audit.log_event(conn, action="modificar", entity="case", entity_id=before["id"], case_id=before["id"],
                        actor=actor_label(u), actor_id=u["id"],
                        payload={"antes": {"nombre": before["name"], "estado": before["status"]},
                                 "despues": {"nombre": body.name or before["name"], "estado": body.status or before["status"]}})
    return fetch_one(CASE_SELECT + " AND c.id = %(cid)s", {"uid": u["id"], "cid": before["id"]})


@router.delete("/cases/{case_id}")
def delete_case(case_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u, owner=True)
    with tx() as conn:
        conn.execute("UPDATE cases SET deleted_at = now(), deleted_by = %s WHERE id = %s", (actor_label(u), c["id"]))
        audit.log_event(conn, action="eliminar", entity="case", entity_id=c["id"], case_id=c["id"],
                        actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": c["name"], "nota": "borrado logico: el ticket se conserva"})
    return {"ok": True}


# ----------------------------------------------------------------------------
# Miembros (chats grupales)
# ----------------------------------------------------------------------------
class MemberIn(BaseModel):
    email: str = Field(max_length=254)


@router.get("/cases/{case_id}/members")
def list_members(case_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    return fetch_all(
        """
        SELECT us.id, us.name, us.email, m.role, m.added_at
        FROM case_members m JOIN users us ON us.id = m.user_id
        WHERE m.case_id = %s ORDER BY m.role DESC, us.name
        """,
        (c["id"],),
    )


@router.post("/cases/{case_id}/members", status_code=201)
def add_member(case_id: str, body: MemberIn, u: dict = Depends(registered_user)):
    c = case_access(case_id, u, owner=True)
    if c["kind"] != "grupal":
        raise HTTPException(400, "Solo se pueden invitar usuarios a chats grupales.")
    email = auth.normalize_email(body.email)
    target = fetch_one(
        "SELECT id, name, email, role, disabled FROM users WHERE lower(email) = %s AND role <> 'guest'", (email,)
    )
    if not target or target["disabled"]:
        raise HTTPException(404, "No hay un usuario registrado con ese email.")
    with tx() as conn:
        added = conn.execute(
            """
            INSERT INTO case_members (case_id, user_id, role, added_by) VALUES (%s, %s, 'member', %s)
            ON CONFLICT DO NOTHING RETURNING user_id
            """,
            (c["id"], target["id"], u["id"]),
        ).fetchone()
        if not added:
            raise HTTPException(409, "Ese usuario ya es miembro del caso.")
        audit.log_event(conn, action="invitar_miembro", entity="case", entity_id=c["id"], case_id=c["id"],
                        actor=actor_label(u), actor_id=u["id"],
                        payload={"miembro": target["email"], "miembro_id": str(target["id"])})
    return {"id": str(target["id"]), "name": target["name"], "email": target["email"], "role": "member"}


@router.delete("/cases/{case_id}/members/{user_id}")
def remove_member(case_id: str, user_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    target_id = as_uuid(user_id)
    leaving = target_id == str(u["id"])
    if not leaving and c["my_role"] != "owner":
        raise HTTPException(403, "Solo el creador del caso puede quitar miembros.")
    if leaving and c["my_role"] == "owner":
        raise HTTPException(400, "El creador no puede salir de su propio caso. Puede eliminarlo.")
    with tx() as conn:
        row = conn.execute(
            "DELETE FROM case_members WHERE case_id = %s AND user_id = %s AND role = 'member' RETURNING user_id",
            (c["id"], target_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Miembro no encontrado")
        audit.log_event(conn, action="salir_del_caso" if leaving else "quitar_miembro", entity="case",
                        entity_id=c["id"], case_id=c["id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"miembro_id": target_id})
    return {"ok": True}


# ----------------------------------------------------------------------------
# Documentos del caso
# ----------------------------------------------------------------------------
@router.get("/cases/{case_id}/documents")
def case_documents(case_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    return fetch_all(
        f"SELECT {DOC_COLS} FROM documents WHERE case_id = %s AND deleted_at IS NULL ORDER BY created_at",
        (c["id"],),
    )


@router.post("/cases/{case_id}/documents", status_code=201)
async def upload_case_documents(
    case_id: str, bg: BackgroundTasks, files: list[UploadFile] = File(...), u: dict = Depends(current_user)
):
    c = case_access(case_id, u)
    rows = []
    with tx() as conn:
        for f in files:
            rows.append(await store_upload(f, scope="case", owner_id=str(c["id"]), user=u, conn=conn))
    for r in rows:
        schedule(bg, str(r["id"]), actor_label(u))
    return fetch_all(f"SELECT {DOC_COLS} FROM documents WHERE id = ANY(%s::uuid[])", ([str(r["id"]) for r in rows],))


class SelectIn(BaseModel):
    selected: bool


@router.post("/cases/{case_id}/documents/select")
def select_all(case_id: str, body: SelectIn, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    with tx() as conn:
        n = conn.execute(
            """
            UPDATE documents SET selected = %s
            WHERE case_id = %s AND deleted_at IS NULL AND (status = 'listo' OR NOT %s)
            """,
            (body.selected, c["id"], body.selected),
        ).rowcount
        audit.log_event(conn, action="seleccionar_todos" if body.selected else "limpiar_seleccion",
                        entity="case", entity_id=c["id"], case_id=c["id"], actor=actor_label(u),
                        actor_id=u["id"], payload={"documentos": n})
    return {"ok": True}


def case_document_access(doc_id: str, u: dict) -> tuple[dict, dict]:
    doc = fetch_one(
        "SELECT id, name, case_id, scope, created_by_id, sha256 FROM documents WHERE id = %s AND deleted_at IS NULL",
        (as_uuid(doc_id),),
    )
    if not doc or doc["scope"] != "case":
        raise HTTPException(404, "Documento no encontrado")
    return doc, case_access(str(doc["case_id"]), u)


@router.patch("/documents/{doc_id}")
def update_document(doc_id: str, body: SelectIn, u: dict = Depends(current_user)):
    doc, c = case_document_access(doc_id, u)
    with tx() as conn:
        row = conn.execute(
            f"""
            UPDATE documents SET selected = %s
            WHERE id = %s AND (status = 'listo' OR NOT %s) RETURNING {DOC_COLS}
            """,
            (body.selected, doc["id"], body.selected),
        ).fetchone()
        if not row:
            raise HTTPException(409, "El documento todavía se está procesando")
        audit.log_event(conn, action="marcar" if body.selected else "desmarcar", entity="document",
                        entity_id=doc["id"], case_id=c["id"], actor=actor_label(u), actor_id=u["id"],
                        payload={"nombre": doc["name"]})
    return row


# ----------------------------------------------------------------------------
# Chat
# ----------------------------------------------------------------------------
class AskIn(BaseModel):
    content: str = Field(min_length=1, max_length=8000)
    model: str | None = "auto"
    folder_ids: list[str] = []
    relate_laws: bool = False


MSG_SQL = """
SELECT id, role, content, model, created_by, created_at, meta
FROM messages WHERE case_id = %s ORDER BY created_at
"""


@router.get("/cases/{case_id}/messages")
def list_messages(case_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    return [{**m, "id": str(m["id"])} for m in fetch_all(MSG_SQL, (c["id"],))]


@router.post("/cases/{case_id}/messages")
def ask(case_id: str, body: AskIn, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    if c["status"] == "cerrado":
        raise HTTPException(409, "El caso está cerrado. Reábralo para seguir consultando.")
    folder_ids = [as_uuid(f) for f in body.folder_ids]
    return rag.answer(case_id=str(c["id"]), actor=actor_label(u), user_id=str(u["id"]), author=u["name"],
                      question=body.content.strip(), model=body.model, folder_ids=folder_ids,
                      relate_laws=body.relate_laws)


# ----------------------------------------------------------------------------
# Auditoria del ticket (dueno y miembros)
# ----------------------------------------------------------------------------
@router.get("/cases/{case_id}/audit")
def case_audit(case_id: str, u: dict = Depends(current_user)):
    c = case_access(case_id, u)
    caso = fetch_one(
        "SELECT id, ticket_number, name, status, kind, created_by, created_at, updated_at, closed_at FROM cases WHERE id = %s",
        (c["id"],),
    )
    return {
        "caso": caso,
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


@router.get("/cases/{case_id}/audit/export")
def export_ticket(case_id: str, u: dict = Depends(current_user)):
    data = case_audit(case_id, u)
    cid = data["caso"]["id"]
    data["miembros"] = list_members(case_id, u)
    data["mensajes"] = fetch_all(MSG_SQL, (cid,))
    data["documentos"] = fetch_all(
        """
        SELECT id, name, source_type, sha256, size_bytes, status, n_chunks, created_by, created_at,
               deleted_at, deleted_by FROM documents WHERE case_id = %s ORDER BY created_at
        """,
        (cid,),
    )
    data["integridad_cadena"] = audit.verify_chain()
    data["exportado_en"] = datetime.now(timezone.utc).isoformat()
    data["exportado_por"] = actor_label(u)
    filename = f"ticket-JUR-{data['caso']['ticket_number']:06d}.json"
    return JSONResponse(jsonable_encoder(data), headers={"Content-Disposition": f'attachment; filename="{filename}"'})
