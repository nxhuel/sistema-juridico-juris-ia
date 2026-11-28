-- =====================================================================
-- Autenticacion, chats individuales/grupales y aprobaciones de la base
-- de conocimiento.
-- =====================================================================
SET search_path TO {{schema}}, public;

-- ---------------------------------------------------------------------
-- Usuarios: invitados (sin email), usuarios registrados y administradores
-- ---------------------------------------------------------------------
CREATE TABLE users (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email           text,
    name            text NOT NULL,
    role            text NOT NULL CHECK (role IN ('guest','user','admin')),
    password_hash   text,                      -- NULL si solo entra con Google
    google_sub      text UNIQUE,
    email_verified  boolean NOT NULL DEFAULT false,
    token_version   integer NOT NULL DEFAULT 0, -- se incrementa para invalidar todos los JWT
    failed_logins   integer NOT NULL DEFAULT 0,
    locked_until    timestamptz,
    disabled        boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now(),
    last_login_at   timestamptz,
    CHECK (role = 'guest' OR email IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email)) WHERE email IS NOT NULL;

-- Refresh tokens (rotativos). Solo se guarda el hash.
CREATE TABLE refresh_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id),
    token_hash  text NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    revoked_at  timestamptz,
    replaced_by uuid,
    user_agent  text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id) WHERE revoked_at IS NULL;

-- Recuperacion de contrasena (token de un solo uso, se guarda el hash)
CREATE TABLE password_resets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id),
    token_hash  text NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Casos: dueno, tipo (individual / grupal) y miembros
-- Los casos existentes quedan sin dueno: se asignan al primer admin.
-- ---------------------------------------------------------------------
ALTER TABLE cases ADD COLUMN owner_id uuid REFERENCES users(id);
ALTER TABLE cases ADD COLUMN kind text NOT NULL DEFAULT 'individual'
    CHECK (kind IN ('individual','grupal'));
CREATE INDEX cases_owner_idx ON cases (owner_id) WHERE deleted_at IS NULL;

CREATE TABLE case_members (
    case_id   uuid NOT NULL REFERENCES cases(id),
    user_id   uuid NOT NULL REFERENCES users(id),
    role      text NOT NULL CHECK (role IN ('owner','member')),
    added_by  uuid REFERENCES users(id),
    added_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (case_id, user_id)
);
CREATE INDEX case_members_user_idx ON case_members (user_id);

ALTER TABLE messages ADD COLUMN user_id uuid REFERENCES users(id);
ALTER TABLE documents ADD COLUMN created_by_id uuid REFERENCES users(id);

-- ---------------------------------------------------------------------
-- Aprobaciones: lo que propone un invitado/usuario queda 'pendiente'
-- hasta que un admin lo aprueba. Solo lo 'aprobado' se usa en consultas.
-- ---------------------------------------------------------------------
ALTER TABLE kb_folders
    ADD COLUMN approval text NOT NULL DEFAULT 'aprobado' CHECK (approval IN ('pendiente','aprobado','rechazado')),
    ADD COLUMN proposed_by uuid REFERENCES users(id),
    ADD COLUMN reviewed_by uuid REFERENCES users(id),
    ADD COLUMN reviewed_at timestamptz,
    ADD COLUMN review_note text;

ALTER TABLE documents
    ADD COLUMN approval text NOT NULL DEFAULT 'aprobado' CHECK (approval IN ('pendiente','aprobado','rechazado')),
    ADD COLUMN reviewed_by uuid REFERENCES users(id),
    ADD COLUMN reviewed_at timestamptz,
    ADD COLUMN review_note text;

ALTER TABLE law_relations
    ADD COLUMN approval text NOT NULL DEFAULT 'aprobado' CHECK (approval IN ('pendiente','aprobado','rechazado')),
    ADD COLUMN proposed_by uuid REFERENCES users(id),
    ADD COLUMN reviewed_by uuid REFERENCES users(id),
    ADD COLUMN reviewed_at timestamptz,
    ADD COLUMN review_note text;

-- Los indices unicos de nombre/relacion solo aplican a lo vigente (no rechazado)
DROP INDEX kb_folders_name_uq;
CREATE UNIQUE INDEX kb_folders_name_uq ON kb_folders (lower(name))
    WHERE deleted_at IS NULL AND approval <> 'rechazado';
DROP INDEX law_relations_uq;
CREATE UNIQUE INDEX law_relations_uq ON law_relations (source_folder_id, target_folder_id, relation_type)
    WHERE deleted_at IS NULL AND approval <> 'rechazado';

ALTER TABLE audit_events ADD COLUMN actor_id uuid;

-- Codigo de un solo uso (60 s) para pasar la sesion de Google al frontend
CREATE TABLE oauth_login_codes (
    code_hash   text PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users(id),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz
);

-- Secreto JWT generado automaticamente si no se define JWT_SECRET
CREATE TABLE app_settings (
    key    text PRIMARY KEY,
    value  text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
