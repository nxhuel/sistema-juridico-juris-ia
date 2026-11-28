-- Al reprocesar un documento los fragmentos viejos NO se borran (pueden estar
-- citados en respuestas auditadas): se marcan como inactivos.
SET search_path TO {{schema}}, public;

ALTER TABLE chunks ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE INDEX chunks_active_document_idx ON chunks (document_id) WHERE active;
