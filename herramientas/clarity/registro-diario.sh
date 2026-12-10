#!/bin/zsh
# Registro diario de Microsoft Clarity (la API solo guarda 1–3 días).
# Guarda las últimas 24 h por página, dispositivo y origen en ~/faro33-datos/clarity/AAAA-MM-DD/.
# Usa 3 de las ~10 consultas diarias. Lo corre launchd (com.faro33.clarity-diario) cada noche.
# Ver tendencias: python3 herramientas/clarity/resumen.py [días]
set -u
DEST="$HOME/faro33-datos/clarity/$(date +%F)"
LOG="$HOME/faro33-datos/clarity/registro.log"
mkdir -p "$DEST"
T=$(/usr/bin/security find-generic-password -a faro33 -s clarity-api-token -w 2>/dev/null) || {
  echo "$(date '+%F %T') sin token en el Llavero" >> "$LOG"; exit 1; }
for d in URL Device Source; do
  code=$(/usr/bin/curl -s -m 60 -H "Authorization: Bearer $T" \
    "https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1&dimension1=$d" \
    -o "$DEST/$d.json.tmp" -w '%{http_code}')
  if [[ "$code" == 200 ]]; then mv "$DEST/$d.json.tmp" "$DEST/$d.json"
  else rm -f "$DEST/$d.json.tmp"; fi
  echo "$(date '+%F %T') $d $code" >> "$LOG"
done
unset T
