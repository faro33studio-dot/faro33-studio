-- Migración: pases de Apple Wallet y Google Wallet para /avance.
--
-- Idempotente: se puede ejecutar varias veces en la consola de D1.
-- Privacidad: aquí NO hay nombre, teléfono, correo ni token en claro. El token
-- de autenticación del pase de Apple se guarda solo como SHA-256; el token se
-- deriva con HMAC a partir del serial cuando hace falta firmar el .pkpass.

CREATE TABLE IF NOT EXISTS pases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER NOT NULL,              -- id de proyectos (misma base)
  tipo TEXT NOT NULL CHECK (tipo IN ('apple', 'google')),
  serial TEXT NOT NULL,                      -- serialNumber del pase
  pass_type TEXT NOT NULL,                   -- Pass Type ID de Apple / clase Google
  token_hash TEXT NOT NULL,                  -- SHA-256 hex; nunca el token
  creado_en TEXT NOT NULL,                   -- ISO-8601 UTC
  actualizado_en TEXT NOT NULL,              -- ISO-8601 UTC; base del 304
  activo INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tipo, serial)
);

CREATE INDEX IF NOT EXISTS idx_pases_proyecto
  ON pases (proyecto_id, tipo);

CREATE INDEX IF NOT EXISTS idx_pases_serial
  ON pases (serial);

-- Registro de dispositivos que instalaron el pase (PassKit Web Service).
-- `push_token` es el token APNs del dispositivo, no un dato del cliente.
CREATE TABLE IF NOT EXISTS pases_dispositivos (
  device_id TEXT NOT NULL,                   -- deviceLibraryIdentifier
  pass_type TEXT NOT NULL,
  serial TEXT NOT NULL,
  push_token TEXT NOT NULL,
  creado_en TEXT NOT NULL,
  actualizado_en TEXT NOT NULL,
  PRIMARY KEY (device_id, pass_type, serial)
);

CREATE INDEX IF NOT EXISTS idx_pases_dispositivos_serial
  ON pases_dispositivos (serial);

CREATE INDEX IF NOT EXISTS idx_pases_dispositivos_actualizado
  ON pases_dispositivos (device_id, pass_type, actualizado_en);

-- Códigos de un solo uso para descargar el .pkpass desde una navegación del
-- iPhone sin poner el token del cliente en la URL. Solo se guarda el SHA-256
-- del código; caduca a los 5 minutos y se borra al canjearlo.
CREATE TABLE IF NOT EXISTS pases_codigos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto_id INTEGER NOT NULL,              -- id de proyectos (misma base)
  codigo_hash TEXT NOT NULL UNIQUE,          -- SHA-256 hex; nunca el código
  creado_en TEXT NOT NULL,                   -- ISO-8601 UTC
  expira_en TEXT NOT NULL                    -- ISO-8601 UTC; 5 minutos después
);

CREATE INDEX IF NOT EXISTS idx_pases_codigos_expira
  ON pases_codigos (expira_en);
