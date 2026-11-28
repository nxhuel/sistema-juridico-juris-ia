"""Rutas /api/auth: registro, login, invitados, sesiones, recuperacion y Google."""
from __future__ import annotations

import logging
import secrets
from datetime import timedelta
from urllib.parse import quote, urlencode

import httpx
import jwt
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from . import audit, auth, mailer
from .auth import USER_COLS, current_user, now, sha
from .config import settings
from .db import tx

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo"


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)


class RefreshIn(BaseModel):
    refresh_token: str = Field(max_length=200)


class ForgotIn(BaseModel):
    email: str = Field(max_length=254)


class ResetIn(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=128)


class CodeIn(BaseModel):
    code: str = Field(max_length=200)


def _ua(request: Request) -> str:
    return request.headers.get("user-agent", "")


def _promote_if_admin(conn, u: dict) -> dict:
    """Los emails de ADMIN_EMAILS se vuelven admin (arranque del sistema)."""
    if u["role"] == "user" and auth.role_for_email(u["email"]) == "admin":
        u = conn.execute(
            f"UPDATE users SET role = 'admin', token_version = token_version + 1 WHERE id = %s RETURNING {USER_COLS}",
            (u["id"],),
        ).fetchone()
    if u["role"] == "admin":
        auth.claim_orphan_cases(conn, u["id"])
    return u


# ----------------------------------------------------------------------------
# Configuracion publica (para que el frontend sepa que mostrar)
# ----------------------------------------------------------------------------
@router.get("/config")
def auth_config():
    return {
        "google": bool(settings.google_client_id and settings.google_client_secret),
        "email_reset": mailer.smtp_configured(),
    }


# ----------------------------------------------------------------------------
# Registro / login / invitado
# ----------------------------------------------------------------------------
@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, authorization: str | None = Header(default=None)):
    email = auth.normalize_email(body.email)
    if not auth.EMAIL_RE.match(email):
        raise HTTPException(400, "Email inválido.")
    problem = auth.password_problem(body.password)
    if problem:
        raise HTTPException(400, problem)
    guest = None
    try:
        guest = auth.optional_user(authorization)
    except HTTPException:
        guest = None
    with tx() as conn:
        if conn.execute("SELECT 1 FROM users WHERE lower(email) = %s", (email,)).fetchone():
            raise HTTPException(409, "Ya existe una cuenta con ese email. Ingrese o restablezca la contraseña.")
        role = auth.role_for_email(email)
        pw = auth.hash_password(body.password)
        if guest and guest["role"] == "guest":
            # el invitado se convierte en usuario y conserva sus chats
            u = conn.execute(
                f"""
                UPDATE users SET email = %s, name = %s, role = %s, password_hash = %s,
                       token_version = token_version + 1
                WHERE id = %s RETURNING {USER_COLS}
                """,
                (email, body.name.strip(), role, pw, guest["id"]),
            ).fetchone()
            conn.execute("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (u["id"],))
        else:
            u = conn.execute(
                f"""
                INSERT INTO users (email, name, role, password_hash)
                VALUES (%s, %s, %s, %s) RETURNING {USER_COLS}
                """,
                (email, body.name.strip(), role, pw),
            ).fetchone()
        u = _promote_if_admin(conn, u)
        audit.log_event(conn, action="registro", entity="user", entity_id=u["id"], actor=auth.actor_label(u),
                        actor_id=u["id"], payload={"rol": u["role"], "desde_invitado": bool(guest)})
        return auth.issue_session(conn, u, _ua(request))


@router.post("/login")
def login(body: LoginIn, request: Request):
    email = auth.normalize_email(body.email)
    generic = HTTPException(401, "Email o contraseña incorrectos.")
    with tx() as conn:
        u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE lower(email) = %s FOR UPDATE", (email,)).fetchone()
        if u and u["locked_until"] and u["locked_until"] > now():
            raise HTTPException(429, "Demasiados intentos fallidos. Espere unos minutos o restablezca la contraseña.")
        ok = auth.verify_password(u["password_hash"] if u else None, body.password)
        if not u or not ok:
            if u:
                fails = u["failed_logins"] + 1
                conn.execute(
                    "UPDATE users SET failed_logins = %s, locked_until = %s WHERE id = %s",
                    (0 if fails >= auth.MAX_FAILED else fails,
                     now() + timedelta(minutes=auth.LOCK_MINUTES) if fails >= auth.MAX_FAILED else None, u["id"]),
                )
                audit.log_event(conn, action="login_fallido", entity="user", entity_id=u["id"],
                                actor=auth.actor_label(u), actor_id=u["id"], payload={"intentos": fails})
            # el commit del contador se hace igual: se lanza el error despues del bloque
            fail = True
        else:
            fail = False
            if u["disabled"]:
                raise HTTPException(403, "La cuenta está deshabilitada. Contacte a un administrador.")
            conn.execute("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = %s", (u["id"],))
            u = _promote_if_admin(conn, u)
            audit.log_event(conn, action="login", entity="user", entity_id=u["id"], actor=auth.actor_label(u),
                            actor_id=u["id"], payload={"metodo": "password"})
            session = auth.issue_session(conn, u, _ua(request))
    if fail:
        raise generic
    return session


@router.post("/guest", status_code=201)
def guest_login(request: Request):
    with tx() as conn:
        u = conn.execute(
            f"INSERT INTO users (name, role) VALUES ('Invitado', 'guest') RETURNING {USER_COLS}"
        ).fetchone()
        audit.log_event(conn, action="ingreso_invitado", entity="user", entity_id=u["id"],
                        actor=auth.actor_label(u), actor_id=u["id"])
        return auth.issue_session(conn, u, _ua(request))


@router.post("/refresh")
def refresh(body: RefreshIn, request: Request):
    with tx() as conn:
        return auth.rotate_refresh(conn, body.refresh_token, _ua(request))


@router.post("/logout")
def logout(body: RefreshIn):
    with tx() as conn:
        conn.execute(
            "UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = %s AND revoked_at IS NULL",
            (sha(body.refresh_token),),
        )
    return {"ok": True}


@router.post("/logout-all")
def logout_all(u: dict = Depends(current_user)):
    with tx() as conn:
        auth.revoke_all_sessions(conn, u["id"])
        audit.log_event(conn, action="cerrar_todas_las_sesiones", entity="user", entity_id=u["id"],
                        actor=auth.actor_label(u), actor_id=u["id"])
    return {"ok": True}


@router.get("/me")
def me(u: dict = Depends(current_user)):
    return auth.public_user(u)


# ----------------------------------------------------------------------------
# Recuperacion de contrasena
# ----------------------------------------------------------------------------
@router.post("/forgot")
def forgot(body: ForgotIn):
    email = auth.normalize_email(body.email)
    msg = {"ok": True, "detail": "Si el email está registrado, le enviamos un enlace para restablecer la contraseña."}
    with tx() as conn:
        u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE lower(email) = %s", (email,)).fetchone()
        if not u or u["disabled"] or u["role"] == "guest":
            return msg
        recent = conn.execute(
            "SELECT count(*) AS n FROM password_resets WHERE user_id = %s AND created_at > now() - interval '1 hour'",
            (u["id"],),
        ).fetchone()["n"]
        if recent >= 3:
            return msg
        raw = secrets.token_urlsafe(32)
        conn.execute("UPDATE password_resets SET used_at = now() WHERE user_id = %s AND used_at IS NULL", (u["id"],))
        conn.execute(
            "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (%s, %s, %s)",
            (u["id"], sha(raw), now() + timedelta(minutes=settings.reset_token_minutes)),
        )
        audit.log_event(conn, action="pedido_restablecer_contrasena", entity="user", entity_id=u["id"],
                        actor=auth.actor_label(u), actor_id=u["id"])
    link = f"{settings.frontend_url}/restablecer?token={quote(raw)}"
    mailer.send_password_reset(u["email"], u["name"], link)
    return msg


@router.post("/reset")
def reset(body: ResetIn, request: Request):
    problem = auth.password_problem(body.password)
    if problem:
        raise HTTPException(400, problem)
    with tx() as conn:
        row = conn.execute(
            "SELECT * FROM password_resets WHERE token_hash = %s FOR UPDATE", (sha(body.token),)
        ).fetchone()
        if not row or row["used_at"] is not None or row["expires_at"] < now():
            raise HTTPException(400, "El enlace no es válido o ya venció. Pida uno nuevo.")
        conn.execute("UPDATE password_resets SET used_at = now() WHERE id = %s", (row["id"],))
        auth.revoke_all_sessions(conn, row["user_id"])  # cierra sesiones abiertas en otros equipos
        u = conn.execute(
            f"""
            UPDATE users SET password_hash = %s, failed_logins = 0, locked_until = NULL, email_verified = true
            WHERE id = %s RETURNING {USER_COLS}
            """,
            (auth.hash_password(body.password), row["user_id"]),
        ).fetchone()
        if u["disabled"]:
            raise HTTPException(403, "La cuenta está deshabilitada.")
        audit.log_event(conn, action="contrasena_restablecida", entity="user", entity_id=u["id"],
                        actor=auth.actor_label(u), actor_id=u["id"])
        return auth.issue_session(conn, u, _ua(request))


# ----------------------------------------------------------------------------
# Google OAuth 2.0 (OpenID Connect, flujo "authorization code")
# ----------------------------------------------------------------------------
def _redirect_uri() -> str:
    return f"{settings.backend_public_url}/api/auth/google/callback"


def _front_error(msg: str) -> RedirectResponse:
    return RedirectResponse(f"{settings.frontend_url}/ingresar#error={quote(msg)}", status_code=302)


@router.get("/google/start")
def google_start():
    if not (settings.google_client_id and settings.google_client_secret):
        return _front_error("El ingreso con Google no está configurado.")
    nonce = secrets.token_urlsafe(24)
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": _redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": auth.sign_state({"nonce": nonce}),
        "prompt": "select_account",
    }
    resp = RedirectResponse(f"{GOOGLE_AUTH}?{urlencode(params)}", status_code=302)
    # cookie propia del backend: liga el "state" al navegador que inicio el login (anti-CSRF)
    resp.set_cookie("jurisia_oauth", nonce, max_age=600, httponly=True,
                    secure=settings.backend_public_url.startswith("https"), samesite="lax", path="/api/auth/google")
    return resp


@router.get("/google/callback")
def google_callback(request: Request, code: str | None = None, state: str | None = None, error: str | None = None):
    if error or not code or not state:
        return _front_error("Se canceló el ingreso con Google.")
    try:
        data = auth.read_state(state)
    except jwt.InvalidTokenError:
        return _front_error("El ingreso con Google venció. Intente de nuevo.")
    if not secrets.compare_digest(data.get("nonce", ""), request.cookies.get("jurisia_oauth", "")):
        return _front_error("No se pudo validar el ingreso con Google. Intente de nuevo.")
    try:
        tok = httpx.post(GOOGLE_TOKEN, data={
            "code": code,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "redirect_uri": _redirect_uri(),
            "grant_type": "authorization_code",
        }, timeout=20)
        tok.raise_for_status()
        info = httpx.get(GOOGLE_USERINFO, headers={"Authorization": f"Bearer {tok.json()['access_token']}"}, timeout=20)
        info.raise_for_status()
        g = info.json()
    except Exception:  # noqa: BLE001
        log.exception("Fallo el intercambio con Google")
        return _front_error("Google no respondió. Intente de nuevo.")
    if not g.get("email") or not g.get("email_verified"):
        return _front_error("Su cuenta de Google no tiene un email verificado.")

    email = auth.normalize_email(g["email"])
    with tx() as conn:
        u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE google_sub = %s", (g["sub"],)).fetchone()
        if not u:
            u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE lower(email) = %s FOR UPDATE", (email,)).fetchone()
            if u:
                # vincular Google a la cuenta existente con ese email. Si el email nunca se
                # verifico, se anula la contrasena previa (evita que alguien haya creado la
                # cuenta con un email ajeno y la conserve).
                u = conn.execute(
                    f"""
                    UPDATE users SET google_sub = %s, email_verified = true,
                           password_hash = CASE WHEN email_verified THEN password_hash ELSE NULL END,
                           token_version = token_version + CASE WHEN email_verified THEN 0 ELSE 1 END
                    WHERE id = %s RETURNING {USER_COLS}
                    """,
                    (g["sub"], u["id"]),
                ).fetchone()
            else:
                u = conn.execute(
                    f"""
                    INSERT INTO users (email, name, role, google_sub, email_verified)
                    VALUES (%s, %s, %s, %s, true) RETURNING {USER_COLS}
                    """,
                    (email, (g.get("name") or email.split("@")[0])[:120], auth.role_for_email(email), g["sub"]),
                ).fetchone()
        if u["disabled"]:
            return _front_error("La cuenta está deshabilitada.")
        u = _promote_if_admin(conn, u)
        raw = secrets.token_urlsafe(32)
        conn.execute(
            "INSERT INTO oauth_login_codes (code_hash, user_id, expires_at) VALUES (%s, %s, %s)",
            (sha(raw), u["id"], now() + timedelta(seconds=60)),
        )
        audit.log_event(conn, action="login", entity="user", entity_id=u["id"], actor=auth.actor_label(u),
                        actor_id=u["id"], payload={"metodo": "google"})
    resp = RedirectResponse(f"{settings.frontend_url}/auth/callback#code={quote(raw)}", status_code=302)
    resp.delete_cookie("jurisia_oauth", path="/api/auth/google")
    return resp


@router.post("/google/exchange")
def google_exchange(body: CodeIn, request: Request):
    """El frontend canjea el codigo de un solo uso por la sesion."""
    with tx() as conn:
        row = conn.execute(
            "SELECT * FROM oauth_login_codes WHERE code_hash = %s FOR UPDATE", (sha(body.code),)
        ).fetchone()
        if not row or row["used_at"] is not None or row["expires_at"] < now():
            raise HTTPException(400, "El código de ingreso no es válido. Intente de nuevo.")
        conn.execute("UPDATE oauth_login_codes SET used_at = now() WHERE code_hash = %s", (row["code_hash"],))
        u = conn.execute(f"SELECT {USER_COLS} FROM users WHERE id = %s", (row["user_id"],)).fetchone()
        return auth.issue_session(conn, u, _ua(request))
