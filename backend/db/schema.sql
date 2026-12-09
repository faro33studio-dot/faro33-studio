-- PII = SOLO dentro de ciphertext; el resto son metadatos sin datos personales
--
-- Base D1 (SQLite) para el Worker de recepción del cuestionario de Faro 33.
-- Este archivo es idempotente: puede ejecutarse varias veces en la consola de D1.
--
-- Notas de seguridad:
--   * ciphertext guarda el JSON cifrado con AES-GCM-256 (AAD = folio).
--   * iv y ciphertext están en base64; key_version indica con qué llave se cifró.
--   * phone_hash / ip_hash son HMAC-SHA256 (nunca el teléfono ni la IP en claro).
--   * No agregues columnas con nombre, teléfono, correo ni comentarios.

CREATE TABLE IF NOT EXISTS submissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  folio         TEXT    UNIQUE NOT NULL,
  created_at    TEXT    NOT NULL,
  formulario    TEXT,
  version       INTEGER,
  tipo          TEXT,
  origen        TEXT,
  cta           TEXT,
  status        TEXT    NOT NULL DEFAULT 'nuevo',
  phone_hash    TEXT,
  ip_hash       TEXT,
  key_version   INTEGER NOT NULL,
  iv            TEXT    NOT NULL,
  ciphertext    TEXT    NOT NULL
);

-- Consultas del Worker y del futuro panel de administración.
CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON submissions (created_at);
CREATE INDEX IF NOT EXISTS idx_submissions_phone_hash ON submissions (phone_hash);
CREATE INDEX IF NOT EXISTS idx_submissions_ip_hash    ON submissions (ip_hash);
CREATE INDEX IF NOT EXISTS idx_submissions_status     ON submissions (status);

-- Bitácora de acciones del panel admin (no guarda PII: solo folio y metadatos).
CREATE TABLE IF NOT EXISTS audit (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  actor  TEXT,
  accion TEXT NOT NULL,
  folio  TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_folio ON audit (folio);
CREATE INDEX IF NOT EXISTS idx_audit_at    ON audit (at);

-- Fotos anexas al cuestionario. `datos` es el JPEG cifrado con AES-GCM-256
-- (AAD = folio:n); `bytes` es el tamaño original, para el tope de almacenamiento.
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

-- ---------------------------------------------------------------------------
-- Páginas privadas de avance del cliente.
--
-- PII = SOLO dentro del ciphertext. proyectos.datos_cifrado guarda el JSON con
-- cliente, título, ciudad, correo, teléfono, fechas, etapa, porcentaje y «Lo que
-- sigue». El token del cliente se guarda de dos formas: token_hmac (para
-- buscarlo sin descifrar nada) y token_cifrado (para que el panel pueda volver a
-- mostrar el enlace). Nunca se guarda el token en claro.
-- ---------------------------------------------------------------------------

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

CREATE INDEX IF NOT EXISTS idx_proyectos_activo    ON proyectos (activo);
CREATE INDEX IF NOT EXISTS idx_proyectos_created_at ON proyectos (created_at);

-- Avances publicados de un proyecto. `datos` es el JSON cifrado con
-- AAD = avances:<id>. Solo los avances con publicado=1 salen al cliente.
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

CREATE INDEX IF NOT EXISTS idx_avances_proyecto ON avances (proyecto_id);
CREATE INDEX IF NOT EXISTS idx_avances_publicado ON avances (proyecto_id, publicado, fecha);

-- Fotos de un avance. `datos` es el JPEG cifrado (AAD = avance_fotos:<id>).
-- `interno=1` significa que la foto NO se publica en la página del cliente.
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
