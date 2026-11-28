"""Cliente de OpenRouter restringido a modelos GRATUITOS, con rotacion automatica.

- El catalogo se lee de GET /models (publico) y se guardan solo los modelos con
  precio 0 (prompt, completion y request). Nunca se usa un modelo pago.
- Si un modelo responde 429/402/5xx o falla, se lo pone en "enfriamiento"
  (cooldown_until) y se pasa al siguiente. La UI lo muestra en gris.
- Si OpenRouter informa limite de la CUENTA para modelos gratis (por minuto o por
  dia), se enfrian todos los modelos hasta el reset informado.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import datetime, timedelta, timezone

import httpx

from .config import settings
from .db import execute, fetch_all, fetch_one, tx

log = logging.getLogger(__name__)
_refresh_lock = threading.Lock()
# modelos que no sirven para chat juridico aunque figuren como gratis
NON_CHAT_HINTS = ("lyria", "embed", "tts", "whisper", "guard", "rerank", "moderation", "image", "audio")
_last_refresh = 0.0


class NoModelAvailable(Exception):
    def __init__(self, message: str, retry_at: datetime | None = None):
        super().__init__(message)
        self.retry_at = retry_at


class LLMResult:
    def __init__(self, model: str, content: str, usage: dict, attempts: list[dict]):
        self.model = model
        self.content = content
        self.usage = usage
        self.attempts = attempts


# ----------------------------------------------------------------------------
# Catalogo
# ----------------------------------------------------------------------------
def _is_free(m: dict) -> bool:
    p = m.get("pricing") or {}

    def zero(v) -> bool:
        try:
            return v is None or float(v) == 0.0
        except (TypeError, ValueError):
            return False

    if not (zero(p.get("prompt", "1")) and zero(p.get("completion", "1")) and zero(p.get("request"))):
        return False
    arch = m.get("architecture") or {}
    out = arch.get("output_modalities")
    inp = arch.get("input_modalities")
    # solo modelos de chat que devuelven texto (fuera generadores de audio/imagen)
    if out and set(out) != {"text"}:
        return False
    if inp and "text" not in inp:
        return False
    mid = (m.get("id") or "").lower()
    if any(x in mid for x in NON_CHAT_HINTS):
        return False
    return mid not in ("openrouter/auto",)


def _excluded(model_id: str) -> bool:
    for pat in settings.openrouter_excluded:
        if pat.endswith("*") and model_id.startswith(pat[:-1]):
            return True
        if model_id == pat:
            return True
    return False


def refresh_models(force: bool = False) -> int:
    global _last_refresh
    with _refresh_lock:
        if not force and time.time() - _last_refresh < settings.models_refresh_hours * 3600:
            return -1
        headers = {}
        if settings.openrouter_api_key:
            headers["Authorization"] = f"Bearer {settings.openrouter_api_key}"
        try:
            r = httpx.get(f"{settings.openrouter_base_url}/models", headers=headers, timeout=30)
            r.raise_for_status()
            data = r.json().get("data", [])
        except Exception:  # noqa: BLE001
            log.exception("No se pudo leer el catalogo de OpenRouter")
            return 0
        free = [m for m in data if _is_free(m) and not _excluded(m["id"])]
        pref = {mid: i for i, mid in enumerate(settings.openrouter_preferred)}
        with tx() as conn:
            for m in free:
                ctx = m.get("context_length") or (m.get("top_provider") or {}).get("context_length")
                priority = pref.get(m["id"], 1000)
                conn.execute(
                    """
                    INSERT INTO llm_models (id, name, context_length, priority, enabled, last_seen_at)
                    VALUES (%s, %s, %s, %s, true, now())
                    ON CONFLICT (id) DO UPDATE
                    SET name = EXCLUDED.name, context_length = EXCLUDED.context_length,
                        priority = EXCLUDED.priority, enabled = true, last_seen_at = now()
                    """,
                    (m["id"], m.get("name") or m["id"], ctx, priority),
                )
            # los que ya no son gratis o desaparecieron se deshabilitan
            conn.execute(
                "UPDATE llm_models SET enabled = false WHERE NOT (id = ANY(%s))",
                ([m["id"] for m in free],),
            )
        _last_refresh = time.time()
        log.info("Catalogo OpenRouter: %d modelos gratuitos", len(free))
        return len(free)


def list_models() -> list[dict]:
    refresh_models()
    return fetch_all(
        """
        SELECT id, name, context_length, cooldown_until, last_error, success_count, failure_count,
               (cooldown_until IS NULL OR cooldown_until <= now()) AS available,
               GREATEST(0, EXTRACT(EPOCH FROM (cooldown_until - now())))::int AS seconds_left
        FROM llm_models
        WHERE enabled
        ORDER BY priority, (success_count - failure_count) DESC, context_length DESC NULLS LAST, id
        """
    )


def _candidate_order(requested: str | None) -> list[str]:
    rows = fetch_all(
        """
        SELECT id FROM llm_models
        WHERE enabled AND (cooldown_until IS NULL OR cooldown_until <= now())
        ORDER BY priority, (success_count - failure_count) DESC, context_length DESC NULLS LAST, id
        """
    )
    ids = [r["id"] for r in rows]
    if requested and requested != "auto":
        # el elegido va primero; si esta en enfriamiento se informa y se usa fallback
        ids = [requested] + [i for i in ids if i != requested] if requested in ids else ids
    return ids


# ----------------------------------------------------------------------------
# Enfriamiento
# ----------------------------------------------------------------------------
def _cooldown(model_id: str, seconds: float, error: str) -> None:
    execute(
        """
        UPDATE llm_models SET cooldown_until = now() + make_interval(secs => %s),
               last_error = %s, failure_count = failure_count + 1
        WHERE id = %s
        """,
        (seconds, error[:300], model_id),
    )


def _cooldown_all(until: datetime, error: str) -> None:
    execute(
        "UPDATE llm_models SET cooldown_until = %s, last_error = %s WHERE enabled",
        (until, error[:300]),
    )


def _reset_from_headers(resp: httpx.Response) -> datetime | None:
    raw = resp.headers.get("x-ratelimit-reset")
    if not raw:
        try:
            raw = str(resp.json()["error"]["metadata"]["headers"]["X-RateLimit-Reset"])
        except Exception:  # noqa: BLE001
            return None
    try:
        val = float(raw)
        if val > 1e12:  # milisegundos
            val /= 1000
        return datetime.fromtimestamp(val, tz=timezone.utc)
    except ValueError:
        return None


def _error_text(resp: httpx.Response) -> str:
    try:
        err = resp.json().get("error", {})
        msg = err.get("message") or str(err)
        raw = (err.get("metadata") or {}).get("raw")
        return f"{msg} {raw or ''}".strip()
    except Exception:  # noqa: BLE001
        return resp.text[:300]


# ----------------------------------------------------------------------------
# Llamada con fallback
# ----------------------------------------------------------------------------
def _merge_system(messages: list[dict]) -> list[dict]:
    """Algunos modelos gratis no aceptan rol 'system': se integra al primer 'user'."""
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    rest = [dict(m) for m in messages if m["role"] != "system"]
    for m in rest:
        if m["role"] == "user":
            m["content"] = f"{system}\n\n---\n\n{m['content']}"
            break
    return rest


def _record_call(case_id, purpose, model, status, http_status, latency_ms, usage, error):
    execute(
        """
        INSERT INTO llm_calls (case_id, purpose, model, status, http_status, latency_ms,
                               prompt_tokens, completion_tokens, error)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            case_id,
            purpose,
            model,
            status,
            http_status,
            latency_ms,
            (usage or {}).get("prompt_tokens"),
            (usage or {}).get("completion_tokens"),
            (error or None) and error[:500],
        ),
    )


def chat(
    messages: list[dict],
    *,
    requested_model: str | None = None,
    case_id: str | None = None,
    purpose: str = "respuesta",
    max_tokens: int = 4000,
    max_attempts: int | None = None,
) -> LLMResult:
    if not settings.openrouter_api_key:
        raise NoModelAvailable("Falta OPENROUTER_API_KEY en el archivo .env")
    refresh_models()
    candidates = _candidate_order(requested_model)
    if not candidates:
        nxt = fetch_one("SELECT min(cooldown_until) AS t FROM llm_models WHERE enabled")
        raise NoModelAvailable(
            "Todos los modelos gratuitos estan en espera por limite de uso.", nxt and nxt["t"]
        )

    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "HTTP-Referer": settings.openrouter_app_url,
        "X-Title": settings.openrouter_app_name,
        "Content-Type": "application/json",
    }
    attempts: list[dict] = []
    for model_id in candidates[: max_attempts or settings.llm_max_attempts]:
        payload = {
            "model": model_id,
            "messages": messages,
            "temperature": settings.llm_temperature,
            "max_tokens": max_tokens,
            # modelos de razonamiento: pensar poco y no devolver el razonamiento
            # (los que no lo soportan ignoran el parametro)
            "reasoning": {"effort": "low", "exclude": True},
        }
        merged = False
        while True:
            t0 = time.monotonic()
            try:
                resp = httpx.post(
                    f"{settings.openrouter_base_url}/chat/completions",
                    headers=headers,
                    content=json.dumps(payload),
                    timeout=settings.llm_timeout_s,
                )
            except httpx.HTTPError as exc:
                ms = int((time.monotonic() - t0) * 1000)
                if isinstance(exc, httpx.TimeoutException):
                    err = f"sin respuesta en {int(settings.llm_timeout_s)} s"
                    cool = 900
                else:
                    err = f"error de red: {exc.__class__.__name__}"
                    cool = 120
                _record_call(case_id, purpose, model_id, "error", None, ms, None, err)
                _cooldown(model_id, cool, err)
                attempts.append({"modelo": model_id, "estado": "error", "detalle": err})
                break
            ms = int((time.monotonic() - t0) * 1000)

            if resp.status_code == 200:
                try:
                    body = resp.json()
                except ValueError:
                    body = {"error": "respuesta no JSON"}
                content, finish = "", None
                try:
                    choice = body["choices"][0]
                    finish = choice.get("finish_reason")
                    content = (choice["message"].get("content") or "").strip()
                except (KeyError, IndexError, TypeError):
                    pass
                if body.get("error") or not content:
                    if body.get("error"):
                        err = str(body["error"])[:200]
                    elif finish == "length":
                        err = "respuesta vacia: se agoto el limite de tokens razonando"
                    else:
                        err = f"respuesta vacia (finish_reason={finish})"
                    _record_call(case_id, purpose, model_id, "error", 200, ms, body.get("usage"), err)
                    _cooldown(model_id, 1800, err)
                    attempts.append({"modelo": model_id, "estado": "error", "detalle": err[:200]})
                    break
                usage = body.get("usage") or {}
                _record_call(case_id, purpose, model_id, "ok", 200, ms, usage, None)
                execute(
                    """
                    UPDATE llm_models SET success_count = success_count + 1, last_used_at = now(),
                           cooldown_until = NULL, last_error = NULL
                    WHERE id = %s
                    """,
                    (model_id,),
                )
                attempts.append({"modelo": model_id, "estado": "ok", "latencia_ms": ms})
                return LLMResult(model_id, content, usage, attempts)

            err = _error_text(resp)
            _record_call(case_id, purpose, model_id, "error", resp.status_code, ms, None, err)
            attempts.append({"modelo": model_id, "estado": "error", "http": resp.status_code, "detalle": err[:200]})
            low = err.lower()

            if resp.status_code == 400 and not merged and ("system" in low or "developer instruction" in low):
                payload["messages"] = _merge_system(messages)
                merged = True
                continue

            if resp.status_code == 429 and ("free-models-per-day" in low or "per-day" in low):
                reset = _reset_from_headers(resp) or (
                    datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
                    + timedelta(days=1)
                )
                _cooldown_all(reset, err)
                raise NoModelAvailable(
                    "Se alcanzo el limite diario de la cuenta para modelos gratuitos de OpenRouter.", reset
                )
            if resp.status_code == 429 and "free-models-per-min" in low:
                reset = _reset_from_headers(resp) or datetime.now(timezone.utc) + timedelta(seconds=60)
                _cooldown_all(reset, err)
                raise NoModelAvailable("Limite por minuto de OpenRouter alcanzado. Reintente en breve.", reset)

            if resp.status_code == 429:
                reset = _reset_from_headers(resp)
                secs = max(30, (reset - datetime.now(timezone.utc)).total_seconds()) if reset else 90
                _cooldown(model_id, secs, err)
            elif resp.status_code in (401, 403) and "key" in low:
                raise NoModelAvailable("OPENROUTER_API_KEY invalida o sin permisos.")
            elif resp.status_code == 402:
                _cooldown(model_id, 3600, err)
            elif resp.status_code in (404, 400):
                _cooldown(model_id, 6 * 3600, err)
            else:
                _cooldown(model_id, 180, err)
            break

    raise NoModelAvailable(
        "Ningun modelo gratuito respondio. Intentos: "
        + "; ".join(
            f"{a['modelo']} ({a.get('http') or ''} {a.get('detalle', '')[:80]})".replace("( ", "(")
            for a in attempts
        )
    )


def parse_json_block(text: str) -> dict | None:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
