-- =====================================================================
-- JurisIA - Esquema inicial
-- Todo vive en el schema "jurisia" (configurable via DB_SCHEMA) para no
-- mezclarse con otras tablas de la base dev_postgres.
-- El runner reemplaza {{schema}} por el nombre real del schema.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS vector SCHEMA public;

CREATE SCHEMA IF NOT EXISTS {{schema}};
SET search_path TO {{schema}}, public;

-- ---------------------------------------------------------------------
-- Base de conocimiento: carpetas = cuerpos normativos
-- (Constitucion Nacional, Codigo Penal, Regimen Militar, Patentes, ...)
-- ---------------------------------------------------------------------
CREATE TABLE kb_folders (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name         text NOT NULL,
    description  text NOT NULL DEFAULT '',
    created_by   text NOT NULL DEFAULT 'sistema',
    created_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz
);
CREATE UNIQUE INDEX kb_folders_name_uq ON kb_folders (lower(name)) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------
-- Relaciones entre cuerpos normativos.
--   derivacion : si el hecho EXCEDE la norma origen se deriva a la destino
--                (ej: Regimen Militar -> Codigo Penal cuando hay delito).
--                La IA evalua primero si excede; solo entonces consulta destino.
--   jerarquia  : la norma destino es superior (ej: Constitucion Nacional);
--                se controla la conformidad de la respuesta con ella.
--   supletoria : la norma destino se aplica de forma supletoria / complementaria.
-- Solo se usan cuando el usuario activa "Relacionar normas" en la consulta.
-- ---------------------------------------------------------------------
CREATE TABLE law_relations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_folder_id uuid NOT NULL REFERENCES kb_folders(id),
    target_folder_id uuid NOT NULL REFERENCES kb_folders(id),
    relation_type    text NOT NULL CHECK (relation_type IN ('derivacion','jerarquia','supletoria')),
    criterion        text NOT NULL DEFAULT '',
    active           boolean NOT NULL DEFAULT true,
    created_by       text NOT NULL DEFAULT 'sistema',
    created_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz,
    CHECK (source_folder_id <> target_folder_id)
);
CREATE UNIQUE INDEX law_relations_uq ON law_relations (source_folder_id, target_folder_id, relation_type)
    WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------
-- Casos = chats = tickets de auditoria
-- ---------------------------------------------------------------------
CREATE TABLE cases (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number  bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    name           text NOT NULL,
    status         text NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto','cerrado')),
    created_by     text NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    closed_at      timestamptz,
    deleted_at     timestamptz,      -- borrado logico: el ticket nunca se pierde
    deleted_by     text
);

-- ---------------------------------------------------------------------
-- Documentos (de un caso o de una carpeta de la base de conocimiento)
-- ---------------------------------------------------------------------
CREATE TABLE documents (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scope         text NOT NULL CHECK (scope IN ('case','kb')),
    case_id       uuid REFERENCES cases(id),
    folder_id     uuid REFERENCES kb_folders(id),
    name          text NOT NULL,
    source_type   text NOT NULL CHECK (source_type IN ('archivo','enlace')),
    url           text,
    mime_type     text,
    size_bytes    bigint,
    sha256        text,
    storage_path  text,
    status        text NOT NULL DEFAULT 'procesando' CHECK (status IN ('procesando','listo','error')),
    error         text,
    n_chunks      integer NOT NULL DEFAULT 0,
    selected      boolean NOT NULL DEFAULT false,  -- marcado para la consulta (solo scope=case)
    created_by    text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    processed_at  timestamptz,
    deleted_at    timestamptz,
    deleted_by    text,
    CHECK ((scope = 'case' AND case_id IS NOT NULL AND folder_id IS NULL)
        OR (scope = 'kb'   AND folder_id IS NOT NULL AND case_id IS NULL))
);
CREATE INDEX documents_case_idx   ON documents (case_id)   WHERE deleted_at IS NULL;
CREATE INDEX documents_folder_idx ON documents (folder_id) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------
-- Fragmentos con embedding (pgvector) + texto completo en espanol
-- ---------------------------------------------------------------------
CREATE TABLE chunks (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    document_id  uuid NOT NULL REFERENCES documents(id),
    ord          integer NOT NULL,
    article      text,                 -- "Art. 231" cuando se detecta
    content      text NOT NULL,
    tsv          tsvector GENERATED ALWAYS AS (to_tsvector('spanish', content)) STORED,
    embedding    vector(384) NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chunks_document_idx  ON chunks (document_id);
CREATE INDEX chunks_tsv_idx       ON chunks USING gin (tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------
-- Mensajes del chat
-- ---------------------------------------------------------------------
CREATE TABLE messages (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id      uuid NOT NULL REFERENCES cases(id),
    role         text NOT NULL CHECK (role IN ('user','assistant')),
    content      text NOT NULL,
    model        text,
    created_by   text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    -- parametros de la consulta y resultado (documentos, carpetas, analisis de relacion, uso)
    meta         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX messages_case_idx ON messages (case_id, created_at);

-- Fuentes efectivamente enviadas al modelo para cada respuesta
CREATE TABLE message_sources (
    message_id   uuid NOT NULL REFERENCES messages(id),
    rank         integer NOT NULL,
    label        text NOT NULL,          -- "F1", "F2"...
    chunk_id     bigint NOT NULL REFERENCES chunks(id),
    document_id  uuid NOT NULL REFERENCES documents(id),
    origin       text NOT NULL,          -- 'caso' | 'normativa' | 'relacion:derivacion' ...
    score        double precision,
    PRIMARY KEY (message_id, rank)
);

-- ---------------------------------------------------------------------
-- Modelos gratuitos de OpenRouter y su disponibilidad
-- ---------------------------------------------------------------------
CREATE TABLE llm_models (
    id              text PRIMARY KEY,           -- ej: meta-llama/llama-3.3-70b-instruct:free
    name            text NOT NULL,
    context_length  integer,
    enabled         boolean NOT NULL DEFAULT true,
    priority        integer NOT NULL DEFAULT 1000,  -- menor = se intenta antes
    cooldown_until  timestamptz,                    -- en gris hasta esta hora
    last_error      text,
    success_count   integer NOT NULL DEFAULT 0,
    failure_count   integer NOT NULL DEFAULT 0,
    last_seen_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at    timestamptz
);

-- Cada intento contra un modelo queda registrado (exito o fallo)
CREATE TABLE llm_calls (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    case_id            uuid REFERENCES cases(id),
    message_id         uuid REFERENCES messages(id),
    purpose            text NOT NULL,      -- 'respuesta' | 'analisis_relacion'
    model              text NOT NULL,
    status             text NOT NULL,      -- 'ok' | 'error'
    http_status        integer,
    latency_ms         integer,
    prompt_tokens      integer,
    completion_tokens  integer,
    error              text,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX llm_calls_case_idx ON llm_calls (case_id, created_at);

-- ---------------------------------------------------------------------
-- AUDITORIA: registro inmutable encadenado por hash (append-only)
-- ---------------------------------------------------------------------
CREATE TABLE audit_events (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    case_id     uuid REFERENCES cases(id),
    entity      text NOT NULL,      -- 'case' | 'document' | 'message' | 'kb_folder' | 'law_relation'
    entity_id   text,
    action      text NOT NULL,      -- 'crear' | 'eliminar' | 'consulta' | 'respuesta' | ...
    actor       text NOT NULL,
    payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
    prev_hash   text,
    hash        text NOT NULL DEFAULT ''
);
CREATE INDEX audit_events_case_idx ON audit_events (case_id, id);

CREATE OR REPLACE FUNCTION audit_events_hash() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- serializa las inserciones para que la cadena sea consistente
    PERFORM pg_advisory_xact_lock(hashtext('jurisia_audit_chain'));
    SELECT hash INTO NEW.prev_hash FROM audit_events ORDER BY id DESC LIMIT 1;
    NEW.created_at := clock_timestamp();
    NEW.hash := encode(sha256(convert_to(
        coalesce(NEW.prev_hash, '') || '|' ||
        coalesce(NEW.case_id::text, '') || '|' ||
        NEW.entity || '|' || coalesce(NEW.entity_id, '') || '|' ||
        NEW.action || '|' || NEW.actor || '|' ||
        NEW.payload::text || '|' ||
        to_char(NEW.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
        'UTF8')), 'hex');
    RETURN NEW;
END $$;

CREATE TRIGGER audit_events_hash_trg
    BEFORE INSERT ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_hash();

CREATE OR REPLACE FUNCTION audit_events_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events es de solo insercion (append-only)';
END $$;

CREATE TRIGGER audit_events_no_update
    BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();

-- Vista util para consultar a mano desde DBeaver
CREATE VIEW v_case_timeline AS
SELECT c.ticket_number, c.name AS caso, e.id AS evento, e.created_at, e.actor,
       e.entity, e.action, e.payload, e.hash
FROM audit_events e
JOIN cases c ON c.id = e.case_id
ORDER BY e.id;
