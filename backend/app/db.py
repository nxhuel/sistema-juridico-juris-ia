"""Acceso a PostgreSQL con SQL directo (sin ORM).

Todas las consultas usan parametros (%s / %(nombre)s) que psycopg envia por
separado al servidor: nunca se concatenan valores del usuario en el SQL, asi se
evita la inyeccion SQL.
"""
from __future__ import annotations

import logging
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from .config import settings

log = logging.getLogger(__name__)

_pool: ConnectionPool | None = None


def conninfo() -> str:
    from psycopg.conninfo import make_conninfo

    if settings.database_url:
        return make_conninfo(
            settings.database_url,
            application_name="jurisia-backend",
            options=f"-c search_path={settings.db_schema},public",
        )
    return make_conninfo(
        host=settings.db_host,
        port=settings.db_port,
        dbname=settings.db_name,
        user=settings.db_user,
        password=settings.db_password,
        application_name="jurisia-backend",
        sslmode=settings.db_sslmode,
        options=f"-c search_path={settings.db_schema},public",
    )


def open_pool() -> None:
    global _pool
    _pool = ConnectionPool(
        conninfo(),
        min_size=settings.db_pool_min,
        max_size=settings.db_pool_max,
        kwargs={"row_factory": dict_row, "autocommit": False},
        open=True,
        timeout=15,
    )
    _pool.wait(timeout=30)


def close_pool() -> None:
    if _pool:
        _pool.close()


@contextmanager
def tx() -> Iterator[Connection]:
    """Conexion con transaccion: commit al salir bien, rollback si hay error."""
    assert _pool is not None, "pool no inicializado"
    with _pool.connection() as conn:
        yield conn


def fetch_all(sql: str, params: Any = None) -> list[dict]:
    with tx() as conn:
        return conn.execute(sql, params).fetchall()


def fetch_one(sql: str, params: Any = None) -> dict | None:
    with tx() as conn:
        return conn.execute(sql, params).fetchone()


def execute(sql: str, params: Any = None) -> int:
    with tx() as conn:
        return conn.execute(sql, params).rowcount


def jsonb(value: Any) -> Jsonb:
    return Jsonb(value)


def vector_literal(vec: list[float]) -> str:
    """pgvector acepta el texto '[0.1,0.2,...]' casteado a ::vector."""
    return "[" + ",".join(f"{x:.7f}" for x in vec) + "]"


# ----------------------------------------------------------------------------
# Migraciones: archivos app/sql/NNN_*.sql aplicados una sola vez, en orden.
# ----------------------------------------------------------------------------
SQL_DIR = Path(__file__).parent / "sql"


def run_migrations() -> None:
    schema = settings.db_schema
    from psycopg import connect, sql as psql

    with connect(conninfo(), autocommit=False) as conn:
        conn.execute("SELECT pg_advisory_lock(hashtext('jurisia_migrations'))")
        try:
            conn.execute(psql.SQL("CREATE SCHEMA IF NOT EXISTS {}").format(psql.Identifier(schema)))
            conn.execute(
                psql.SQL(
                    "CREATE TABLE IF NOT EXISTS {}.schema_migrations ("
                    " version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
                ).format(psql.Identifier(schema))
            )
            conn.commit()
            applied = {
                r[0]
                for r in conn.execute(
                    psql.SQL("SELECT version FROM {}.schema_migrations").format(psql.Identifier(schema))
                ).fetchall()
            }
            for path in sorted(SQL_DIR.glob("*.sql")):
                version = path.stem
                if version in applied:
                    continue
                log.info("Aplicando migracion %s", version)
                # {{schema}} ya fue validado con regex en config.py
                script = path.read_text(encoding="utf-8").replace("{{schema}}", schema)
                try:
                    conn.execute(script)
                    conn.execute(
                        psql.SQL("INSERT INTO {}.schema_migrations (version) VALUES (%s)").format(
                            psql.Identifier(schema)
                        ),
                        (version,),
                    )
                    conn.commit()
                except Exception as exc:
                    conn.rollback()
                    if "vector" in str(exc) and "extension" in str(exc).lower():
                        raise RuntimeError(
                            "La extension pgvector no esta instalada en tu PostgreSQL. "
                            "Usa la imagen pgvector/pgvector:pg16 (ver README) o instala "
                            "postgresql-16-pgvector dentro del contenedor."
                        ) from exc
                    raise
        finally:
            conn.execute("SELECT pg_advisory_unlock(hashtext('jurisia_migrations'))")
            conn.commit()
