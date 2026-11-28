"""Envio de emails por SMTP (Gmail con contrasena de aplicacion, Brevo, Resend, etc.)."""
from __future__ import annotations

import html as _html
import logging
import smtplib
import ssl
from email.message import EmailMessage

from .config import settings

log = logging.getLogger(__name__)


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def send_email(to: str, subject: str, text: str, html: str | None = None) -> bool:
    if not smtp_configured():
        log.warning("SMTP no configurado. Email para %s no enviado. Asunto: %s\n%s", to, subject, text)
        return False
    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")
    try:
        if settings.smtp_security == "ssl":
            server = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=ssl.create_default_context(), timeout=20)
        else:
            server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)
            if settings.smtp_security == "starttls":
                server.starttls(context=ssl.create_default_context())
        with server:
            if settings.smtp_user:
                server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(msg)
        return True
    except Exception:  # noqa: BLE001
        log.exception("No se pudo enviar el email a %s", to)
        return False


def send_password_reset(to: str, name: str, link: str) -> bool:
    minutes = settings.reset_token_minutes
    text = (
        f"Hola {name}:\n\n"
        f"Recibimos un pedido para restablecer tu contraseña de JurisIA.\n"
        f"Abrí este enlace (vence en {minutes} minutos):\n\n{link}\n\n"
        "Si no lo pediste, ignorá este mensaje: tu contraseña no cambia.\n"
    )
    safe_name = _html.escape(name)
    safe_link = _html.escape(link, quote=True)
    html = f"""
    <div style="font-family:Georgia,serif;color:#003B7A;max-width:520px">
      <h2 style="margin:0 0 12px">JurisIA</h2>
      <p>Hola {safe_name}:</p>
      <p>Recibimos un pedido para restablecer tu contraseña.</p>
      <p><a href="{safe_link}" style="display:inline-block;background:#003B7A;color:#fff;padding:10px 18px;
         border-radius:6px;text-decoration:none;font-family:Arial,sans-serif">Restablecer contraseña</a></p>
      <p style="font-size:13px;color:#555">El enlace vence en {minutes} minutos. Si no lo pediste,
         ignorá este mensaje: tu contraseña no cambia.</p>
    </div>"""
    if not smtp_configured():
        log.warning("Enlace de restablecimiento para %s: %s", to, link)
    return send_email(to, "JurisIA - Restablecer contraseña", text, html)
