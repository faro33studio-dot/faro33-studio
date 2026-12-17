-- Ejecutar después de migracion-avance.sql. La foto de portada (hero) de cada
-- proyecto es AES-GCM con AAD proyecto_hero:<proyecto_id>. Una sola por
-- proyecto: subir otra reemplaza la fila. Máximo 900 KB ya reducida.
CREATE TABLE IF NOT EXISTS proyecto_hero (
  proyecto_id INTEGER PRIMARY KEY REFERENCES proyectos(id) ON DELETE CASCADE,
  bytes       INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 921600),
  key_version INTEGER NOT NULL,
  iv          TEXT    NOT NULL,
  datos       BLOB    NOT NULL,
  tipo        TEXT    NOT NULL CHECK (tipo IN ('image/webp', 'image/jpeg')),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
