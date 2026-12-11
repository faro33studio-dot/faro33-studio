#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  printf 'Uso: %s archivo.pdf carpeta-de-salida\n' "$0" >&2
  exit 2
fi

for programa in pdftoppm cwebp; do
  if ! command -v "$programa" >/dev/null 2>&1; then
    printf 'Falta %s. Instálalo antes de convertir el PDF.\n' "$programa" >&2
    exit 1
  fi
done

case $1 in
  /*) pdf=$1 ;;
  *) pdf=./$1 ;;
esac
case $2 in
  /*) salida=$2 ;;
  *) salida=./$2 ;;
esac
if [ ! -f "$pdf" ] || [ ! -r "$pdf" ]; then
  printf 'No se puede leer el PDF: %s\n' "$pdf" >&2
  exit 1
fi

mkdir -p "$salida"
temporal=$(mktemp -d "$salida/.pdf_a_paginas.XXXXXXXX")
trap 'rm -rf "$temporal"' EXIT
trap 'exit 1' HUP INT TERM

if ! pdftoppm -scale-to-x 1600 -scale-to-y -1 -l 41 -png "$pdf" "$temporal/pagina"; then
  printf 'No se pudo rasterizar el PDF: %s\n' "$pdf" >&2
  exit 1
fi
set -- "$temporal"/pagina-*.png
if [ ! -f "$1" ]; then
  printf 'El PDF no produjo páginas.\n' >&2
  exit 1
fi
if [ "$#" -gt 40 ]; then
  printf 'La propuesta admite hasta 40 páginas.\n' >&2
  exit 1
fi

n=1
for pagina do
  nombre=$(printf 'p%02d.webp' "$n")
  if [ -e "$salida/$nombre" ] || [ -L "$salida/$nombre" ]; then
    printf 'Ya existe %s. Elige una carpeta de salida nueva.\n' "$salida/$nombre" >&2
    exit 1
  fi
  if ! cwebp -quiet -q 72 "$pagina" -o "$temporal/$nombre"; then
    printf 'No se pudo convertir la página %s a WebP.\n' "$n" >&2
    exit 1
  fi
  bytes=$(wc -c < "$temporal/$nombre")
  if [ "$bytes" -gt 614400 ]; then
    printf 'Aviso: %s supera 600 KB (%s bytes).\n' "$nombre" "$((bytes))" >&2
  fi
  n=$((n + 1))
done
for pagina in "$temporal"/p*.webp; do
  mv -n "$pagina" "$salida/"
  if [ -e "$pagina" ]; then
    printf 'Ya existe %s. Elige una carpeta de salida nueva.\n' "$salida/${pagina##*/}" >&2
    exit 1
  fi
done
printf 'Se generaron %s páginas en %s\n' "$#" "$salida"
