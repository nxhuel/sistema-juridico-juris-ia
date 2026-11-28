"""Configuracion central. Todo se lee de variables de entorno (ver .env.example)."""
import os
import re


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _list(name: str) -> list[str]:
    return [x.strip() for x in _env(name).split(",") if x.strip()]


ON_VERCEL = bool(os.getenv("VERCEL"))  # Vercel define VERCEL=1


class Settings:
    # --- PostgreSQL -----------------------------------------------------------
    # URL completa (la cargan automaticamente Neon/Supabase al vincularse en Vercel).
    # Se prefiere la conexion directa (sin pooler): migraciones y locks lo necesitan.
    database_url = next(
        (
            os.getenv(k).strip()
            for k in ("DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING", "DATABASE_URL", "POSTGRES_URL")
            if os.getenv(k, "").strip()
        ),
        "",
    )
    db_host = _env("DB_HOST", "localhost")
    db_port = int(_env("DB_PORT", "5432"))
    db_name = _env("DB_NAME", "dev_postgres")
    db_user = _env("DB_USER", "postgres_admin")
    db_password = _env("DB_PASSWORD", "")
    db_schema = _env("DB_SCHEMA", "jurisia")
    db_sslmode = _env("DB_SSLMODE", "prefer")  # Neon/Supabase: require
    db_pool_min = int(_env("DB_POOL_MIN", "1"))
    db_pool_max = int(_env("DB_POOL_MAX", "10"))

    # --- OpenRouter -----------------------------------------------------------
    openrouter_api_key = _env("OPENROUTER_API_KEY")
    openrouter_base_url = _env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
    openrouter_app_url = _env("OPENROUTER_APP_URL", "http://localhost:8080")
    openrouter_app_name = _env("OPENROUTER_APP_NAME", "JurisIA")
    # Modelos a intentar primero (en ese orden). Deben ser gratuitos o se ignoran.
    openrouter_preferred = _list("OPENROUTER_PREFERRED_MODELS")
    # Modelos a excluir (ids exactos o prefijos terminados en *)
    openrouter_excluded = _list("OPENROUTER_EXCLUDED_MODELS")
    models_refresh_hours = float(_env("OPENROUTER_MODELS_REFRESH_HOURS", "6"))
    llm_timeout_s = float(_env("LLM_TIMEOUT_SECONDS", "90"))
    llm_max_attempts = int(_env("LLM_MAX_ATTEMPTS", "8"))
    llm_temperature = float(_env("LLM_TEMPERATURE", "0.2"))

    # --- Embeddings (locales, gratis, dentro del contenedor) -----------------
    embedding_model = _env("EMBEDDING_MODEL", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
    embedding_dim = 384  # fijo: coincide con la columna vector(384) de chunks
    embedding_cache_dir = _env("EMBEDDING_CACHE_DIR", "/tmp/models" if ON_VERCEL else "/models")

    # --- Archivos -------------------------------------------------------------
    upload_dir = _env("UPLOAD_DIR", "/tmp/uploads" if ON_VERCEL else "/data/uploads")
    max_upload_mb = int(_env("MAX_UPLOAD_MB", "40"))
    # En serverless (Vercel) no hay trabajo despues de responder: procesar dentro del request
    process_inline = _env("PROCESS_INLINE", "true" if ON_VERCEL else "false").lower() in ("1", "true", "si", "yes")

    # --- Recuperacion ---------------------------------------------------------
    top_k_case = int(_env("TOP_K_CASE", "6"))
    top_k_kb = int(_env("TOP_K_KB", "8"))
    top_k_relation = int(_env("TOP_K_RELATION", "5"))

    # --- Autenticacion ---------------------------------------------------------
    jwt_secret = _env("JWT_SECRET")
    access_ttl_min = int(_env("ACCESS_TOKEN_MINUTES", "30"))
    refresh_ttl_days = int(_env("REFRESH_TOKEN_DAYS", "30"))
    admin_emails = [e.lower() for e in _list("ADMIN_EMAILS")]
    frontend_url = _env("FRONTEND_URL", "http://localhost:8080").rstrip("/")
    # URL publica del backend (para el redirect de Google). En Docker el frontend
    # hace de proxy, asi que coincide con FRONTEND_URL.
    backend_public_url = _env("BACKEND_PUBLIC_URL", "").rstrip("/")
    google_client_id = _env("GOOGLE_CLIENT_ID")
    google_client_secret = _env("GOOGLE_CLIENT_SECRET")
    reset_token_minutes = int(_env("RESET_TOKEN_MINUTES", "30"))

    # --- Email (recuperacion de contrasena) ------------------------------------
    smtp_host = _env("SMTP_HOST")
    smtp_port = int(_env("SMTP_PORT", "587"))
    smtp_user = _env("SMTP_USER")
    smtp_password = _env("SMTP_PASSWORD")
    smtp_from = _env("SMTP_FROM") or _env("SMTP_USER")
    smtp_security = _env("SMTP_SECURITY", "starttls").lower()  # starttls | ssl | none

    cors_origins = [o.rstrip("/") for o in _list("CORS_ORIGINS")] or ["http://localhost:8080", "http://localhost:5173"]
    # opcional, ej: https://.*\.vercel\.app  (acepta previews de Vercel)
    cors_origin_regex = _env("CORS_ORIGIN_REGEX") or None


settings = Settings()

# HuggingFace (descarga del modelo de embeddings) escribe su cache en ~/.cache, que en
# Vercel es de solo lectura: se redirige todo a la carpeta de cache del modelo.
os.environ.setdefault("HF_HOME", os.path.join(settings.embedding_cache_dir, "hf"))
os.environ.setdefault("HF_XET_CACHE", os.path.join(settings.embedding_cache_dir, "xet"))
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
if ON_VERCEL:
    # descarga HTTP clasica: evita el cliente xet (binario nativo con cache propia)
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

if not re.fullmatch(r"[a-z_][a-z0-9_]*", settings.db_schema):
    raise RuntimeError("DB_SCHEMA invalido: solo minusculas, numeros y _")

if not settings.backend_public_url:
    settings.backend_public_url = settings.frontend_url
