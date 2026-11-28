-- Copia del archivo original dentro de la base, para poder verlo/descargarlo y
-- reprocesarlo aunque el disco del servidor sea temporal (Vercel).
SET search_path TO {{schema}}, public;

CREATE TABLE document_files (
    document_id  uuid PRIMARY KEY REFERENCES documents(id),
    content      bytea NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
