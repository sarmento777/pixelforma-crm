#!/usr/bin/env sh
# Inicia o PixelForma CRM no macOS/Linux.
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não encontrado. Instale a versão 22 LTS em https://nodejs.org e rode de novo."
  exit 1
fi
exec node scripts/iniciar.mjs
