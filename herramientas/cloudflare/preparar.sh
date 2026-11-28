#!/bin/zsh
# Arma la carpeta pública del sitio para Cloudflare Pages a partir del último commit (HEAD).
# Lo que no está en commit NO se publica. Deja fuera lo interno (backend, herramientas, notas).
# Uso:  herramientas/cloudflare/preparar.sh            → ~/Documents/faro33-sitio/publicar-cloudflare
#       herramientas/cloudflare/preparar.sh /otra/ruta
set -euo pipefail
RAIZ=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
DEST=${1:-$HOME/Documents/faro33-sitio/publicar-cloudflare}

rm -rf "$DEST"; mkdir -p "$DEST"
git -C "$RAIZ" archive HEAD | tar -x -C "$DEST"

# Interno: nunca va al sitio público.
rm -rf "$DEST/backend" "$DEST/herramientas"
rm -f  "$DEST/CLAUDE.md" "$DEST/.gitignore" "$DEST/.nojekyll" "$DEST/CNAME"
find "$DEST" \( -name '*.md' -o -name '.DS_Store' \) -delete

N=$(find "$DEST" -type f | wc -l | tr -d ' ')
GRANDE=$(find "$DEST" -type f -size +24M | head -1)
[[ -z "$GRANDE" ]] || { echo "ERROR: archivo de más de 24 MB: $GRANDE"; exit 1; }
(( N < 20000 )) || { echo "ERROR: $N archivos (límite 20000)"; exit 1; }
echo "Listo: $DEST ($N archivos, commit $(git -C "$RAIZ" rev-parse --short HEAD))"
