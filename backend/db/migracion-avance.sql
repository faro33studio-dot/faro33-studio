-- Migración para las páginas privadas de avance del cliente.
--
-- Es idempotente: puede ejecutarse varias veces en la consola de D1. No toca
-- las tablas existentes (submissions, adjuntos, audit). Ejecútala ANTES de
-- desplegar los Workers nuevos.
--
-- Privacidad:
--   * proyectos.datos_cifrado y avances.datos_cifrado son JSON cifrados con
--     AES-GCM-256; el AAD es proyectos:<id> y avances:<id>.
--   * avance_fotos.datos es el JPEG cifrado con AAD = avance_fotos:<id>.
--   * El token del cliente vive cifrado en proyectos.token_cifrado y su HMAC
--     SHA-256 en proyectos.token_hmac; nunca se guarda en claro.

CREATE TABLE IF NOT EXISTS proyectos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    TEXT    NOT NULL,
  activo        INTEGER NOT NULL DEFAULT 1,
  token_hmac    TEXT    UNIQUE NOT NULL,
  token_iv      TEXT,
  token_cifrado TEXT,
  key_version   INTEGER NOT NULL,
  datos_iv      TEXT,
  datos_cifrado TEXT
);

CREATE INDEX IF NOT EXISTS idx_proyectos_activo     ON proyectos (activo);
CREATE INDEX IF NOT EXISTS idx_proyectos_created_at ON proyectos (created_at);

CREATE TABLE IF NOT EXISTS avances (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id   INTEGER NOT NULL,
  created_at    TEXT    NOT NULL,
  fecha         TEXT    NOT NULL,
  key_version   INTEGER NOT NULL,
  datos_iv      TEXT,
  datos_cifrado TEXT,
  publicado     INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_avances_proyecto  ON avances (proyecto_id);
CREATE INDEX IF NOT EXISTS idx_avances_publicado ON avances (proyecto_id, publicado, fecha);

CREATE TABLE IF NOT EXISTS avance_fotos (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  avance_id   INTEGER NOT NULL,
  n           INTEGER NOT NULL,
  created_at  TEXT    NOT NULL,
  bytes       INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  iv          TEXT    NOT NULL,
  datos       BLOB    NOT NULL,
  interno     INTEGER NOT NULL DEFAULT 0,
  UNIQUE(avance_id, n)
);

CREATE INDEX IF NOT EXISTS idx_avance_fotos_avance ON avance_fotos (avance_id);
