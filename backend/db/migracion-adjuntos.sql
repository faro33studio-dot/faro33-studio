-- Migración: fotos anexas del cuestionario. Pegar en D1 > faro33-forms > Console.
-- Se puede ejecutar más de una vez. Si la consola solo acepta una sentencia,
-- ejecuta primero el CREATE TABLE y después el CREATE INDEX.

CREATE TABLE IF NOT EXISTS adjuntos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  folio       TEXT    NOT NULL,
  n           INTEGER NOT NULL,
  created_at  TEXT    NOT NULL,
  bytes       INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  iv          TEXT    NOT NULL,
  datos       BLOB    NOT NULL,
  UNIQUE(folio, n)
);

CREATE INDEX IF NOT EXISTS idx_adjuntos_folio ON adjuntos (folio);
