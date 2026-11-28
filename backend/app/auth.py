"""Autenticacion: contrasenas (Argon2), JWT de acceso, refresh tokens rotativos,
invitados, recuperacion de contrasena y Google OAuth 2.0 / OpenID Connect.

Reglas de seguridad:
- El JWT de acceso dura poco (ACCESS_TOKEN_MINUTES) y lleva token_version: al
  cambiar la contrasena, deshabilitar o cambiar el rol se invalidan todos.
- Los refresh tokens se guardan hasheados, rotan en cada uso y si se reutiliza
  uno ya rotado se revocan todas las sesiones del usuario (robo de token).
- Cada request recarga el usuario desde la base: un usuario deshabilitado o con
  rol cambiado pierde acceso en el acto.
- Los errores de login son genericos y hay bloqueo temporal por intentos fallidos.
"""
from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Depends, Header, HTTPException
from psycopg import Connection

from .config import settings
from .db import fetch_one

ALGO = "HS256"
_ph = PasswordHasher()
_DUMMY_HASH = _ph.hash("jurisia-dummy-password")

MAX_FAILED = 5
LOCK_MINUTES = 15

USER_COLS = "id, email, name, role, password_hash, google_sub, email_verified, token_version, disabled, failed_logins, locked_until"


# ----------------------------------------------------------------------------
# Utilidades
# ----------------------------------------------------------------------------
def now() -> datetime:
    return datetime.now(timezone.utc)


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def secret() -> str:
    if not settings.jwt_secret:
        raise RuntimeError("Falta JWT_SECRET en las variables de entorno")
    return settings.jwt_secret


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def password_problem(password: str) -> str | None:
    if len(password) < 8:
        return "La contraseña debe tener al menos 8 caracteres."
    if len(password) > 128:
        return "La contraseña es demasiado larga."
    if not re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]", password) or not re.search(r"\d", password):
        return "La contraseña debe combinar letras y números."
    return None


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(hashed: str | None, password: str) -> bool:
    try:
        # se verifica contra un hash falso si no hay hash: mismo tiempo de respuesta
        return _ph.verify(hashed or _DUMMY_HASH, password) and hashed is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def role_for_email(email: str | None) -> str:
    return "admin" if email and email.lower() in settings.admin_emails else "user"


def public_user(u: dict) -> dict:
    return {
        "id": str(u["id"]),
        "email": u.get("email"),
        "name": u["name"],
        "role": u["role"],
        "has_password": bool(u.get("password_hash")),
        "google": bool(u.get("google_sub")),
    }


def actor_label(u: dict) -> str:
    if u["role"] == "guest":
        return f"Invitado {str(u['id'])[:8]}"
    return f"{u['name']} <{u['email']}>"


# ----------------------------------------------------------------------------
# Tokens
# ----------------------------------------------------------------------------
def create_access_token(u: dict) -> str:
    t = now()
    payload = {
        "sub": str(u["id"]),
        "role": u["role"],
        "tv": u["token_version"],
        "type": "access",
        "iat": int(t.timestamp()),
        "exp": int((t + timedelta(minutes=settings.access_ttl_min)).timestamp()),
    }
    return jwt.encode(payload, secret(), algorithm=ALGO)


def issue_session(conn: Connection, u: dict, user_agent: str | None = None) -> dict:
    raw = secrets.token_urlsafe(48)
    conn.execute(
        """
        INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent)
        VALUES (%s, %s, %s, %s)
        """,
        (u["id"], sha(raw), now() + timedelta(days=settings.refresh_ttl_days), (user_agent or "")[:300]),
    )
    conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (u["id"],))
    return {
        "access_token": create_access_token(u),
        "refresh_token": raw,
        "token_type": "bearer",
        "expires_in": settings.access_ttl_min * 60,
        "user": public_user(u),
    }


def rotate_refresh(conn: Connection, raw: str, user_agent: str | None) -> dict:
    row = conn.execute(
        "SELECT * FROM refresh_tokens WHERE token_hash = %s FOR UPDATE", (sha(raw or ""),)
    ).fetchone()
    if not row:
        raise HTTPException(401, "Sesión inválida. Vuelva a ingresar.")
    if row["revoked_at"] is not None:
        # reutilizacion de un token ya rotado: posible robo -> cerrar todas las sesiones
        conn.execute("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (row["user_id"],))
        conn.commit()  # la revocacion debe persistir aunque se responda con error
        raise HTTPException(401, "Sesión inválida. Vuelva a ingresar.")
    if row["expires_at"] < now():
        raise HTTPException(401, "La sesión venció. Vuelva a ingresar.")
    u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE id = %s", (row["user_id"],)).fetchone()
    if not u or u["disabled"]:
        raise HTTPException(401, "La cuenta está deshabilitada.")
    session = issue_session(conn, u, user_agent)
    new_id = conn.execute("SELECT id FROM refresh_tokens WHERE token_hash = %s", (sha(session["refresh_token"]),)).fetchone()["id"]
    conn.execute("UPDATE refresh_tokens SET revoked_at = now(), replaced_by = %s WHERE id = %s", (new_id, row["id"]))
    return session


def revoke_all_sessions(conn: Connection, user_id) -> None:
    conn.execute("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (user_id,))
    conn.execute("UPDATE users SET token_version = token_version + 1 WHERE id = %s", (user_id,))


def sign_state(data: dict, minutes: int = 10) -> str:
    payload = {**data, "type": "oauth_state", "exp": int((now() + timedelta(minutes=minutes)).timestamp())}
    return jwt.encode(payload, secret(), algorithm=ALGO)


def read_state(token: str) -> dict:
    data = jwt.decode(token, secret(), algorithms=[ALGO])
    if data.get("type") != "oauth_state":
        raise jwt.InvalidTokenError("tipo invalido")
    return data


# ----------------------------------------------------------------------------
# Dependencias de FastAPI
# ----------------------------------------------------------------------------
def _user_from_header(authorization: str | None) -> dict | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization[7:].strip()
    try:
        data = jwt.decode(token, secret(), algorithms=[ALGO])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "token_expirado") from None
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Sesión inválida.") from None
    if data.get("type") != "access":
        raise HTTPException(401, "Sesión inválida.")
    u = fetch_one(f"SELECT {USER_COLS} FROM users WHERE id = %s", (data.get("sub"),))
    if not u or u["disabled"] or u["token_version"] != data.get("tv"):
        raise HTTPException(401, "Sesión inválida. Vuelva a ingresar.")
    return u


def optional_user(authorization: str | None = Header(default=None)) -> dict | None:
    return _user_from_header(authorization)


def current_user(authorization: str | None = Header(default=None)) -> dict:
    u = _user_from_header(authorization)
    if not u:
        raise HTTPException(401, "No autenticado.")
    return u


def registered_user(u: dict = Depends(current_user)) -> dict:
    if u["role"] == "guest":
        raise HTTPException(403, "Esta función requiere una cuenta. Los invitados solo pueden usar el chat individual.")
    return u


def admin_user(u: dict = Depends(current_user)) -> dict:
    if u["role"] != "admin":
        raise HTTPException(403, "Solo los administradores pueden hacer esto.")
    return u


def claim_orphan_cases(conn: Connection, admin_id) -> int:
    """Los casos creados antes de existir usuarios pasan al primer administrador."""
    rows = conn.execute(
        "UPDATE cases SET owner_id = %s WHERE owner_id IS NULL RETURNING id", (admin_id,)
    ).fetchall()
    for r in rows:
        conn.execute(
            "INSERT INTO case_members (case_id, user_id, role) VALUES (%s, %s, 'owner') ON CONFLICT DO NOTHING",
            (r["id"], admin_id),
        )
    return len(rows)
