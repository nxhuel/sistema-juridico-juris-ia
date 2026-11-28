"""Orquestacion de una consulta: recuperacion, relacion entre normas, LLM y auditoria."""
from __future__ import annotations

import hashlib
import logging

from . import openrouter
from .audit import log_event
from .config import settings
from .db import fetch_all, jsonb, tx
from .embeddings import embed_query
from .retrieval import search

log = logging.getLogger(__name__)

SYSTEM_PROMPT = """Sos JurisIA, un asistente de investigacion juridica para abogados de la Republica Argentina.

Reglas obligatorias:
1. Respondé UNICAMENTE con base en las FUENTES provistas (documentos del caso y normativa cargada). No inventes normas, articulos, fallos ni datos.
2. Citá cada afirmacion con la etiqueta de la fuente entre corchetes, por ejemplo [F2], e indicá el articulo cuando exista.
3. Si las fuentes no alcanzan para responder, decilo expresamente e indicá que documento o norma habria que cargar.
4. Respetá la jerarquia normativa (art. 31 CN): la Constitucion Nacional prevalece sobre leyes y reglamentos.
5. No reemplazás el criterio profesional: senalá dudas, interpretaciones alternativas y datos faltantes del caso.
6. Escribí en espanol rioplatense formal, claro y ordenado.

Formato de la respuesta:
- Respuesta: sintesis directa.
- Fundamento normativo: articulos y citas [F#].
- Relacion entre normas: solo si se indico un analisis de relacion normativa.
- Advertencias: limitaciones o puntos a verificar."""

RELATION_PROMPT = """Sos un analista juridico argentino. Debés decidir si el HECHO consultado queda dentro del ambito de la NORMA ORIGEN o si la EXCEDE y corresponde derivarlo a otra norma.

Procedimiento: primero verificá si el hecho encuadra en lo que la norma origen efectivamente regula segun los fragmentos provistos. Solo si lo excede (por ejemplo: un hecho que constituye delito y no una mera falta disciplinaria), marcá la derivacion como aplicable.

Respondé SOLO con un JSON valido, sin texto adicional, con esta forma:
{{"encuadra_en_origen": true|false, "excede": true|false, "derivaciones": [{{"relacion_id": "...", "aplica": true|false, "motivo": "..."}}], "fundamento": "explicacion breve citando [O#]"}}

NORMA(S) ORIGEN: {origen}

FRAGMENTOS DE LA NORMA ORIGEN:
{fragmentos}

RELACIONES DE DERIVACION DISPONIBLES:
{relaciones}

HECHO / CONSULTA:
{hecho}"""


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _fmt_chunk(label: str, ch: dict, origin: str) -> str:
    where = "Documento del caso" if ch["scope"] == "case" else f"Normativa: {ch['folder_name']}"
    art = f" - {ch['article']}" if ch.get("article") else ""
    return f"[{label}] ({where}) {ch['document_name']}{art}\nOrigen: {origin}\n{ch['content']}"


def _source_view(label: str, ch: dict, origin: str) -> dict:
    return {
        "label": label,
        "chunk_id": ch["chunk_id"],
        "document_id": str(ch["document_id"]),
        "document_name": ch["document_name"],
        "folder_name": ch.get("folder_name"),
        "article": ch.get("article"),
        "origin": origin,
        "score": round(float(ch["score"]), 5) if ch.get("score") is not None else None,
        "excerpt": ch["content"][:400],
    }


def answer(
    *,
    case_id: str,
    actor: str,
    user_id: str | None = None,
    author: str | None = None,
    question: str,
    model: str | None,
    folder_ids: list[str],
    relate_laws: bool,
) -> dict:
    # ---------- 1. Guardar la consulta ----------
    selected_docs = fetch_all(
        """
        SELECT id, name FROM documents
        WHERE case_id = %s AND scope = 'case' AND deleted_at IS NULL AND status = 'listo' AND selected
        """,
        (case_id,),
    )
    folders = (
        fetch_all(
            "SELECT id, name FROM kb_folders WHERE deleted_at IS NULL AND approval = 'aprobado' AND id = ANY(%s::uuid[])",
            (folder_ids,),
        )
        if folder_ids
        else []
    )
    doc_ids = [str(d["id"]) for d in selected_docs]
    folder_ids = [str(f["id"]) for f in folders]
    query_meta = {
        "modelo_solicitado": model or "auto",
        "documentos_caso": [{"id": str(d["id"]), "nombre": d["name"]} for d in selected_docs],
        "normativa": [{"id": str(f["id"]), "nombre": f["name"]} for f in folders],
        "relacionar_normas": relate_laws,
    }
    with tx() as conn:
        user_msg = conn.execute(
            """
            INSERT INTO messages (case_id, role, content, created_by, meta, user_id)
            VALUES (%s, 'user', %s, %s, %s, %s) RETURNING id, created_at
            """,
            (case_id, question, author or actor, jsonb(query_meta), user_id),
        ).fetchone()
        conn.execute("UPDATE cases SET updated_at = now() WHERE id = %s", (case_id,))
        log_event(
            conn,
            action="consulta",
            entity="message",
            entity_id=user_msg["id"],
            case_id=case_id,
            actor=actor,
            actor_id=user_id,
            payload={**query_meta, "texto": question, "sha256": _sha(question)},
        )

    # ---------- 2. Recuperacion ----------
    qvec = embed_query(question)
    used: list[tuple[str, dict, str]] = []  # (label, chunk, origin)
    seen: set[int] = set()

    def add(chunks: list[dict], origin: str):
        for ch in chunks:
            if ch["chunk_id"] in seen:
                continue
            seen.add(ch["chunk_id"])
            used.append((f"F{len(used) + 1}", ch, origin))

    if doc_ids:
        add(search(question, qvec, case_id=case_id, doc_ids=doc_ids, k=settings.top_k_case), "caso")
    primary_kb = search(question, qvec, folder_ids=folder_ids, k=settings.top_k_kb) if folder_ids else []
    add(primary_kb, "normativa")

    # ---------- 3. Relacion entre normas (solo si el usuario la pidio) ----------
    relation_info: dict | None = None
    if relate_laws and folder_ids:
        relation_info = _apply_relations(case_id, question, qvec, folder_ids, primary_kb, model, add)

    # ---------- 4. LLM ----------
    error = None
    llm = None
    if not used:
        content = (
            "No encontre fragmentos relevantes en los documentos seleccionados ni en la normativa elegida. "
            "Marque documentos del caso o seleccione carpetas de la Base de Conocimiento que contengan "
            "la normativa aplicable, y vuelva a consultar."
        )
    else:
        context = "\n\n---\n\n".join(_fmt_chunk(lbl, ch, origin) for lbl, ch, origin in used)
        rel_text = ""
        if relation_info:
            rel_text = "\n\nANALISIS DE RELACION NORMATIVA (realizado antes de responder):\n" + _relation_summary(
                relation_info
            )
        history = fetch_all(
            """
            SELECT role, content FROM messages
            WHERE case_id = %s AND id <> %s AND NOT (meta ? 'error')
            ORDER BY created_at DESC LIMIT 6
            """,
            (case_id, user_msg["id"]),
        )[::-1]
        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        messages += [{"role": h["role"], "content": h["content"][:2000]} for h in history]
        messages.append(
            {
                "role": "user",
                "content": f"FUENTES:\n\n{context}{rel_text}\n\n=====\n\nCONSULTA DEL ABOGADO:\n{question}",
            }
        )
        try:
            llm = openrouter.chat(messages, requested_model=model, case_id=case_id, purpose="respuesta")
            content = llm.content
        except openrouter.NoModelAvailable as exc:
            error = {"mensaje": str(exc), "reintentar_desde": exc.retry_at.isoformat() if exc.retry_at else None}
            content = f"No se pudo generar la respuesta: {exc}"

    # ---------- 5. Guardar respuesta + fuentes + auditoria ----------
    sources = [_source_view(lbl, ch, origin) for lbl, ch, origin in used]
    meta = {
        "fuentes": sources,
        "relacion_normativa": relation_info,
        "intentos": llm.attempts if llm else [],
        "uso": llm.usage if llm else {},
    }
    if error:
        meta["error"] = error
    with tx() as conn:
        ai_msg = conn.execute(
            """
            INSERT INTO messages (case_id, role, content, model, created_by, meta)
            VALUES (%s, 'assistant', %s, %s, 'JurisIA', %s) RETURNING id, created_at
            """,
            (case_id, content, llm.model if llm else None, jsonb(meta)),
        ).fetchone()
        with conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO message_sources (message_id, rank, label, chunk_id, document_id, origin, score)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                [
                    (ai_msg["id"], i, lbl, ch["chunk_id"], ch["document_id"], origin, ch.get("score"))
                    for i, (lbl, ch, origin) in enumerate(used, 1)
                ],
            )
        conn.execute(
            "UPDATE llm_calls SET message_id = %s WHERE case_id = %s AND message_id IS NULL",
            (ai_msg["id"], case_id),
        )
        log_event(
            conn,
            action="respuesta" if not error else "respuesta_fallida",
            entity="message",
            entity_id=ai_msg["id"],
            case_id=case_id,
            actor="JurisIA",
            payload={
                "en_respuesta_a": str(user_msg["id"]),
                "modelo": llm.model if llm else None,
                "intentos": meta["intentos"],
                "fuentes": [
                    {k: s[k] for k in ("label", "chunk_id", "document_name", "article", "origin")} for s in sources
                ],
                "relacion_normativa": relation_info,
                "sha256_respuesta": _sha(content),
                "error": error,
            },
        )

    return {
        "user_message": {
            "id": str(user_msg["id"]),
            "role": "user",
            "content": question,
            "created_at": user_msg["created_at"].isoformat(),
            "created_by": author or actor,
            "meta": query_meta,
        },
        "assistant_message": {
            "id": str(ai_msg["id"]),
            "role": "assistant",
            "content": content,
            "model": llm.model if llm else None,
            "created_at": ai_msg["created_at"].isoformat(),
            "created_by": "JurisIA",
            "meta": meta,
        },
    }


def _relation_summary(info: dict) -> str:
    lines = []
    if info.get("analisis"):
        a = info["analisis"]
        lines.append(
            f"- Encuadra en norma origen: {'si' if a.get('encuadra_en_origen') else 'no'}; "
            f"excede: {'si' if a.get('excede') else 'no'}."
        )
        if a.get("fundamento"):
            lines.append(f"- Fundamento: {a['fundamento']}")
    for r in info.get("relaciones", []):
        estado = {True: "APLICADA", False: "no aplicada", None: "SIN DETERMINAR (consultada por prudencia)"}[r["aplicada"]]
        lines.append(
            f"- {r['origen']} -> {r['destino']} ({r['tipo']}): {estado}. {r.get('motivo') or r.get('criterio', '')}"
        )
    return "\n".join(lines)


def _apply_relations(case_id, question, qvec, folder_ids, primary_kb, model, add) -> dict | None:
    rels = fetch_all(
        """
        SELECT r.id, r.relation_type, r.criterion, r.source_folder_id, r.target_folder_id,
               s.name AS source_name, t.name AS target_name
        FROM law_relations r
        JOIN kb_folders s ON s.id = r.source_folder_id AND s.deleted_at IS NULL AND s.approval = 'aprobado'
        JOIN kb_folders t ON t.id = r.target_folder_id AND t.deleted_at IS NULL AND t.approval = 'aprobado'
        WHERE r.active AND r.deleted_at IS NULL AND r.approval = 'aprobado'
          AND r.source_folder_id = ANY(%s::uuid[])
        ORDER BY r.relation_type, s.name
        """,
        (folder_ids,),
    )
    if not rels:
        return {"relaciones": [], "analisis": None, "nota": "No hay relaciones configuradas para la normativa elegida."}

    info: dict = {"relaciones": [], "analisis": None}
    derivations = [r for r in rels if r["relation_type"] == "derivacion"]
    decisions: dict[str, dict] = {}

    if derivations:
        frags = "\n\n".join(
            f"[O{i}] {c['folder_name']} - {c['document_name']} {c.get('article') or ''}\n{c['content'][:1200]}"
            for i, c in enumerate(primary_kb[:6], 1)
        ) or "(no se encontraron fragmentos de la norma origen: cargue el texto de la norma)"
        rel_lines = "\n".join(
            f"- relacion_id={r['id']}: {r['source_name']} -> {r['target_name']}. Criterio: {r['criterion']}"
            for r in derivations
        )
        prompt = RELATION_PROMPT.format(
            origen=", ".join(sorted({r["source_name"] for r in derivations})),
            fragmentos=frags,
            relaciones=rel_lines,
            hecho=question,
        )
        try:
            res = openrouter.chat(
                [{"role": "user", "content": prompt}],
                requested_model=model,
                case_id=case_id,
                purpose="analisis_relacion",
                max_tokens=1500,
                max_attempts=4,
            )
            parsed = openrouter.parse_json_block(res.content) or {}
            info["analisis"] = {
                "encuadra_en_origen": parsed.get("encuadra_en_origen"),
                "excede": parsed.get("excede"),
                "fundamento": parsed.get("fundamento"),
                "modelo": res.model,
                "crudo": None if parsed else res.content[:1000],
            }
            for d in parsed.get("derivaciones") or []:
                decisions[str(d.get("relacion_id"))] = d
        except openrouter.NoModelAvailable as exc:
            info["analisis"] = {"error": str(exc)}

    for r in rels:
        rid = str(r["id"])
        if r["relation_type"] == "derivacion":
            d = decisions.get(rid)
            analisis = info.get("analisis") or {}
            if analisis.get("error") or (not decisions and analisis.get("excede") is None):
                # no se pudo determinar: por prudencia se consulta igual la norma destino
                applied = None
                motivo = "No se pudo analizar si el hecho excede la norma de origen; se consulta igual la norma de destino."
            else:
                applied = bool(d and d.get("aplica")) or (not decisions and bool(analisis.get("excede")))
                motivo = (d or {}).get("motivo")
        else:  # jerarquia y supletoria siempre se consultan cuando el usuario pide relacionar
            applied, motivo = True, None
        info["relaciones"].append(
            {
                "id": rid,
                "tipo": r["relation_type"],
                "origen": r["source_name"],
                "destino": r["target_name"],
                "criterio": r["criterion"],
                "aplicada": applied,
                "motivo": motivo,
            }
        )
        if applied is not False:
            k = settings.top_k_relation if r["relation_type"] == "derivacion" else 3
            add(
                search(question, qvec, folder_ids=[str(r["target_folder_id"])], k=k),
                f"relacion:{r['relation_type']}:{r['target_name']}",
            )
    return info
