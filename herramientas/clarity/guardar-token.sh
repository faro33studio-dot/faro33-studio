#!/bin/zsh
# Guarda el token de la API de Clarity en el Llavero (sin límite de 128 caracteres y sin que se vea).
# Uso: correrlo en una Terminal interactiva y pegar el token cuando lo pida.
read -rs "T?Pega el token de Clarity y pulsa Enter: "
echo
if [[ ${#T} -lt 200 ]]; then
  echo "El token parece incompleto (${#T} caracteres). No se guardó."
  unset T; exit 1
fi
security add-generic-password -U -a faro33 -s clarity-api-token -w "$T" && echo "Guardado (${#T} caracteres)."
unset T
