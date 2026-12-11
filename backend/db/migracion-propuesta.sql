-- Ejecutar después de migracion-avance.sql. Los datos de cada página son
-- AES-GCM con AAD propuesta_paginas:<id>. El texto vive en proyectos.datos_cifrado.
CREATE TABLE IF NOT EXISTS propuesta_paginas (
  id          INTEGER PRIMARY KEY,
  proyecto_id INTEGER NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  n           INTEGER NOT NULL CHECK (n BETWEEN 1 AND 40),
  created_at  TEXT    NOT NULL,
  bytes       INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 614400),
  key_version INTEGER NOT NULL,
  iv          TEXT    NOT NULL,
  datos       BLOB    NOT NULL,
  tipo        TEXT    NOT NULL CHECK (tipo IN ('image/webp', 'image/jpeg')),
  UNIQUE (proyecto_id, n)
);

CREATE INDEX IF NOT EXISTS idx_propuesta_paginas_proyecto
  ON propuesta_paginas (proyecto_id);
