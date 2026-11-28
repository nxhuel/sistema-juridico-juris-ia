# JurisIA — Asistente legal con IA para abogados de Argentina

Busca en la normativa cargada (Constitución Nacional, Código Penal, régimen militar, patentes, LCT, etc.) y en los documentos de cada expediente, y responde citando fuentes. Cada caso funciona como **ticket de auditoría**: todo queda registrado y no se puede borrar.

```
frontend/   React + TanStack Router (SPA) servido por nginx
backend/    Python FastAPI, SQL directo con psycopg (sin ORM)
            PostgreSQL + pgvector (embeddings) + búsqueda de texto en español
            OpenRouter, solo modelos gratuitos y con rotación automática
docker-compose.yml
```

## Puesta en marcha

1. Copiá la configuración y completá la key de OpenRouter (https://openrouter.ai/keys, no hace falta cargar saldo):
   ```bash
   cp .env.example .env
   # editá OPENROUTER_API_KEY=sk-or-...
   ```
2. Revisá la conexión a tu Postgres en `.env`. Desde un contenedor, `localhost` es el propio contenedor, por eso se usa `DB_HOST=host.docker.internal`. Usá el puerto que tu contenedor `db_postgres` publica en Windows (DBeaver dice 5432; si Docker Desktop muestra 1433, poné `DB_PORT=1433`).
3. Levantá todo:
   ```bash
   docker-compose up --build -d
   ```
   - App: http://localhost:8080
   - API + Swagger: http://localhost:8000/docs
   - Salud: http://localhost:8000/api/health (debe mostrar la versión de `pgvector`)

Al iniciar, el backend crea el schema `jurisia` en `dev_postgres`, crea las tablas (migraciones en `backend/app/sql/`) y carga las carpetas iniciales y las relaciones de ejemplo.

### pgvector

Tu imagen `base_de_datos-postgres` necesita la extensión **pgvector**. Si el backend dice que no la encuentra, tenés dos opciones:

- **Instalarla en tu contenedor actual**: en su Dockerfile usá `FROM pgvector/pgvector:pg16` en lugar de `postgres:16`, o agregá `RUN apt-get update && apt-get install -y postgresql-16-pgvector`. Después reconstruí el contenedor; los datos del volumen se mantienen.
- **Usar el Postgres incluido**: `docker-compose --profile db-local up --build -d` con `DB_HOST=postgres` y `DB_PORT=5432` en `.env`.

## Cómo funciona

### Consultas (RAG)
1. Los documentos (PDF, DOCX, TXT, MD, XLSX o enlaces de InfoLEG) se dividen en fragmentos. Las leyes se cortan **por artículo** y el número de artículo queda guardado.
2. Los embeddings se calculan **localmente** con `fastembed` (modelo multilingüe de 384 dimensiones, gratis) y se guardan en `chunks.embedding vector(384)`.
3. La búsqueda es **híbrida, toda en PostgreSQL**: similitud coseno con pgvector más `tsvector` en español, combinadas con Reciprocal Rank Fusion (`backend/app/retrieval.py`).
4. En cada consulta se eligen los documentos marcados del caso y las carpetas de normativa. Así, un caso de patentes no consulta el régimen militar.

### Relación entre normas (solo si se activa "Relacionar normas")
En **Base de Conocimiento → Relaciones entre normas** hay tres tipos:
- **Derivación**: la IA primero verifica si el hecho encuadra en la norma de origen. Solo si **la excede**, consulta la de destino. Ejemplo ya cargado: *Régimen Militar (Ley 26.394) → Código Penal*.
- **Jerarquía**: se controla contra la norma superior (Constitución Nacional).
- **Supletoria**: la norma de destino se aplica en subsidio.

El análisis (si encuadra, si excede y su fundamento) se muestra en la respuesta y queda en la auditoría.

### Modelos gratuitos de OpenRouter
- El catálogo se lee de `/models` y **solo se guardan los modelos con precio 0**: nunca se usa uno pago.
- Si un modelo devuelve 429, 402, 5xx o una respuesta vacía, queda **en espera** (`llm_models.cooldown_until`) y se pasa automáticamente al siguiente.
- Si OpenRouter informa el límite de la cuenta (por minuto o diario), todos quedan en espera hasta la hora de reinicio.
- En el chat, el selector muestra los modelos disponibles y **en gris** los que están en espera, con el tiempo restante. "Automático" rota entre los gratuitos.
- Con `OPENROUTER_PREFERRED_MODELS` y `OPENROUTER_EXCLUDED_MODELS` en `.env` podés fijar el orden o excluir modelos.

### Auditoría (tickets)
- Cada caso tiene un número de ticket `JUR-000001`.
- `audit_events` es de **solo inserción**: un trigger impide UPDATE y DELETE, y cada evento guarda el hash SHA-256 del anterior (cadena verificable con `GET /api/audit/verify`).
- Se registra: quién (campo **Usuario** del navbar, header `X-Usuario`), qué se consultó, qué documentos y normas se usaron, el hash de cada archivo, las fuentes exactas (`message_sources`), cada intento contra cada modelo (`llm_calls`), las respuestas y los errores.
- Eliminar un caso o documento es un **borrado lógico**: el ticket se conserva.
- Desde el chat: **Auditoría** muestra la línea de tiempo y **Descargar ticket (JSON)** exporta todo.

## Usuarios, permisos y seguridad

**Módulos**
| Módulo | Invitado | Usuario | Admin |
|---|---|---|---|
| Chat individual (`/`) | sí | sí | sí |
| Chat grupal (`/grupos`) | no | sí | sí |
| Base de Conocimiento (`/base-conocimiento`): ver y **proponer** carpetas, documentos, enlaces y relaciones | sí | sí | sí (sin aprobación) |
| Administrar sistema (`/admin`): aprobar/rechazar, eliminar, desactivar, gestionar usuarios | no | no | sí |

- **Chats:** cada caso lo ven solo su creador y, si es grupal, los miembros que él invite (usuarios ya registrados). Para cualquier otro usuario, incluso un admin, el caso "no existe" (404).
- **Propuestas:** lo que propone un invitado o usuario queda *pendiente* y no se usa en las consultas hasta que un admin lo aprueba.
- **Invitados:** entran sin cuenta. Si después se registran desde la misma sesión, conservan sus chats.
- **Primer admin:** poné tu email en `ADMIN_EMAILS` y registrate. Los casos creados antes de existir usuarios pasan a ese admin.

**Seguridad implementada**
- Contraseñas con Argon2. Mínimo 8 caracteres, letras y números.
- JWT de acceso corto (30 min) con versión de token. Al cambiar la contraseña, deshabilitar o cambiar el rol de alguien, sus sesiones dejan de valer en el acto.
- Refresh tokens rotativos guardados hasheados. Si se reutiliza uno viejo (posible robo), se cierran todas las sesiones del usuario.
- Bloqueo de 15 minutos tras 5 intentos fallidos. Mensajes de error genéricos, que no revelan si el email existe.
- Restablecer contraseña: enlace de un solo uso que vence en 30 minutos. Al usarlo se cierran las demás sesiones.
- Google OAuth 2.0 (OpenID Connect, flujo *authorization code*) con `state` firmado y atado al navegador. La sesión pasa al frontend con un código de un solo uso.
- Todo queda en la auditoría: registros, logins, logins fallidos, invitaciones, propuestas, aprobaciones y cambios de rol.

**Configurar Google**
1. En https://console.cloud.google.com → APIs y servicios → Credenciales, creá un *ID de cliente OAuth* de tipo **Aplicación web**.
2. En *URI de redireccionamiento autorizados* agregá `<BACKEND_PUBLIC_URL>/api/auth/google/callback`:
   - Docker: `http://localhost:8080/api/auth/google/callback`
   - Vercel: `https://<tu-backend>.vercel.app/api/auth/google/callback`
3. Copiá `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` al `.env` (o a las variables de Vercel). Si no están configurados, el botón de Google no aparece.

**Email para restablecer la contraseña:** completá las variables `SMTP_*`. Con Gmail usá una *contraseña de aplicación* (https://myaccount.google.com/apppasswords). Sin SMTP, el enlace de restablecimiento aparece en el log del backend.

**Variables nuevas en Vercel (backend):** `JWT_SECRET`, `ADMIN_EMAILS`, `FRONTEND_URL` (URL del frontend), `BACKEND_PUBLIC_URL` (URL del backend), y opcionalmente `GOOGLE_*` y `SMTP_*`.

## Consultas útiles (DBeaver)

```sql
SET search_path TO jurisia, public;

-- línea de tiempo de un ticket
SELECT * FROM v_case_timeline WHERE ticket_number = 1;

-- qué fuentes se usaron en cada respuesta
SELECT m.created_at, ms.label, d.name, c.article, ms.origin, ms.score
FROM message_sources ms
JOIN messages m ON m.id = ms.message_id
JOIN chunks c ON c.id = ms.chunk_id
JOIN documents d ON d.id = ms.document_id
ORDER BY m.created_at DESC, ms.rank;

-- estado de los modelos gratuitos
SELECT id, cooldown_until, last_error, success_count, failure_count FROM llm_models WHERE enabled ORDER BY priority;
```

## Desarrollo sin Docker

```bash
# backend
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
set -a; . ../.env; set +a; DB_HOST=localhost UPLOAD_DIR=./data EMBEDDING_CACHE_DIR=./models uvicorn app.main:app --reload

# frontend (proxy /api -> localhost:8000)
cd frontend && npm install && npm run dev   # http://localhost:5173
```
