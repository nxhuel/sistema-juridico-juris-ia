"""Busqueda hibrida en PostgreSQL: similitud vectorial (pgvector) + texto completo
en espanol (tsvector), combinadas con Reciprocal Rank Fusion."""
from __future__ import annotations

from .db import tx, vector_literal

HYBRID_SQL = """
WITH q AS (
    SELECT %(vec)s::vector AS v, websearch_to_tsquery('spanish', %(q)s) AS tsq
),
eligible AS (
    SELECT c.id, c.embedding, c.tsv
    FROM chunks c
    JOIN documents d ON d.id = c.document_id
    LEFT JOIN kb_folders f ON f.id = d.folder_id
    WHERE c.active AND d.deleted_at IS NULL AND d.status = 'listo'
      AND (
            (d.scope = 'case' AND d.case_id = %(case_id)s AND d.id = ANY(%(doc_ids)s::uuid[]))
         OR (d.scope = 'kb' AND f.deleted_at IS NULL AND f.approval = 'aprobado' AND d.approval = 'aprobado'
             AND d.folder_id = ANY(%(folder_ids)s::uuid[]))
      )
),
by_vec AS (
    SELECT e.id, 1 - (e.embedding <=> q.v) AS sim,
           row_number() OVER (ORDER BY e.embedding <=> q.v) AS rn
    FROM eligible e, q
    ORDER BY e.embedding <=> q.v
    LIMIT 40
),
by_txt AS (
    SELECT e.id, row_number() OVER (ORDER BY ts_rank_cd(e.tsv, q.tsq) DESC) AS rn
    FROM eligible e, q
    WHERE e.tsv @@ q.tsq
    ORDER BY ts_rank_cd(e.tsv, q.tsq) DESC
    LIMIT 40
),
fused AS (
    SELECT coalesce(v.id, t.id) AS id,
           coalesce(1.0 / (60 + v.rn), 0) + coalesce(1.0 / (60 + t.rn), 0) AS score,
           v.sim
    FROM by_vec v FULL OUTER JOIN by_txt t ON t.id = v.id
)
SELECT c.id AS chunk_id, c.document_id, c.ord, c.article, c.content,
       d.name AS document_name, d.scope, d.folder_id, f.name AS folder_name,
       fu.score, fu.sim
FROM fused fu
JOIN chunks c ON c.id = fu.id
JOIN documents d ON d.id = c.document_id
LEFT JOIN kb_folders f ON f.id = d.folder_id
ORDER BY fu.score DESC
LIMIT %(k)s
"""


def search(
    query_text: str,
    query_vec: list[float],
    *,
    case_id: str | None = None,
    doc_ids: list[str] | None = None,
    folder_ids: list[str] | None = None,
    k: int = 8,
) -> list[dict]:
    if not doc_ids and not folder_ids:
        return []
    with tx() as conn:
        # mas candidatos del indice HNSW cuando hay filtros
        conn.execute("SET LOCAL hnsw.ef_search = 200")
        return conn.execute(
            HYBRID_SQL,
            {
                "vec": vector_literal(query_vec),
                "q": query_text,
                "case_id": case_id,
                "doc_ids": doc_ids or [],
                "folder_ids": folder_ids or [],
                "k": k,
            },
        ).fetchall()
