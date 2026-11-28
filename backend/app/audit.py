"""Registro de auditoria append-only (tabla audit_events con cadena de hashes)."""
from __future__ import annotations

from typing import Any

from psycopg import Connection

from .db import fetch_all, jsonb, tx


def log_event(
    conn: Connection | None,
    *,
    action: str,
    entity: str,
    actor: str,
    entity_id: Any = None,
    case_id: Any = None,
    payload: dict | None = None,
    actor_id: Any = None,
) -> None:
    sql = """
        INSERT INTO audit_events (case_id, entity, entity_id, action, actor, payload, actor_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
    """
    params = (
        str(case_id) if case_id else None,
        entity,
        str(entity_id) if entity_id is not None else None,
        action,
        actor,
        jsonb(payload or {}),
        str(actor_id) if actor_id else None,
    )
    if conn is not None:
        conn.execute(sql, params)
    else:
        with tx() as c:
            c.execute(sql, params)


def case_events(case_id: str) -> list[dict]:
    return fetch_all(
        """
        SELECT id, entity, entity_id, action, actor, payload, created_at, prev_hash, hash
        FROM audit_events WHERE case_id = %s ORDER BY id
        """,
        (case_id,),
    )


def verify_chain() -> dict:
    """Recalcula toda la cadena en SQL y reporta el primer evento alterado."""
    rows = fetch_all(
        """
        WITH ordered AS (
            SELECT e.*, lag(hash) OVER (ORDER BY id) AS expected_prev
            FROM audit_events e
        )
        SELECT id,
               (coalesce(prev_hash,'') = coalesce(expected_prev,'')) AS prev_ok,
               hash = encode(sha256(convert_to(
                    coalesce(prev_hash, '') || '|' ||
                    coalesce(case_id::text, '') || '|' ||
                    entity || '|' || coalesce(entity_id, '') || '|' ||
                    action || '|' || actor || '|' ||
                    payload::text || '|' ||
                    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
                    'UTF8')), 'hex') AS hash_ok
        FROM ordered
        ORDER BY id
        """
    )
    broken = [r["id"] for r in rows if not (r["prev_ok"] and r["hash_ok"])]
    return {"total_eventos": len(rows), "integra": not broken, "eventos_alterados": broken[:50]}
