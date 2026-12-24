#!/usr/bin/env bash
# SIGEP — verificação de saúde do backend, do PostgreSQL e do diretório de arquivos.
#
# Uso:
#   scripts/healthcheck.sh [--url URL_DO_HEALTH] [--env ARQUIVO_ENV]
#
# Padrão: lê backend/.env (ou SIGEP_ENV_FILE) e consulta http://127.0.0.1:${PORT}/api/health.
# Retorna 0 quando API, banco e armazenamento estão OK; 1 caso contrário.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${SIGEP_ENV_FILE:-$ROOT/backend/.env}"
HEALTH_URL="${SIGEP_HEALTH_URL:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --url) HEALTH_URL="${2:-}"; shift 2 ;;
    --env) ENV_FILE="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Argumento desconhecido: $1" >&2; exit 2 ;;
  esac
done

env_get() {
  local key="$1" default="${2:-}" line
  line="$(grep -m1 -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$ENV_FILE" 2>/dev/null || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  line="${line#\"}"; line="${line%\"}"
  line="${line#\'}"; line="${line%\'}"
  if [ -n "$line" ]; then printf '%s' "$line"; else printf '%s' "$default"; fi
}

PORT="$(env_get PORT 4000)"
APP_URL="$(env_get APP_URL http://localhost:5173)"
DB_HOST="$(env_get DB_HOST /var/run/postgresql)"
DB_PORT="$(env_get DB_PORT 5432)"
DB_NAME="$(env_get DB_NAME sigep)"
DB_USER="$(env_get DB_USER harrison)"
DB_PASSWORD="$(env_get DB_PASSWORD '')"
STORAGE_DIR="$(env_get STORAGE_DIR ./storage)"
if [ -z "$HEALTH_URL" ]; then
  HEALTH_URL="http://127.0.0.1:${PORT}/api/health"
fi

FALHAS=0
ok()   { printf '  [OK]   %s\n' "$*"; }
falha() { printf '  [FALHA] %s\n' "$*"; FALHAS=$((FALHAS + 1)); }

echo "SIGEP — healthcheck ($(date '+%Y-%m-%d %H:%M:%S'))"

# 1) API
RESPOSTA="$(curl -fsS --max-time 6 "$HEALTH_URL" 2>/dev/null || true)"
if printf '%s' "$RESPOSTA" | grep -q '"status":"ok"' && printf '%s' "$RESPOSTA" | grep -q '"banco":true'; then
  ok "API e banco OK em $HEALTH_URL"
else
  falha "API indisponível ou degradada em $HEALTH_URL ${RESPOSTA:+-> $RESPOSTA}"
fi

# 2) PostgreSQL (consulta direta)
if command -v psql >/dev/null 2>&1; then
  if PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -Atqc 'SELECT 1' >/dev/null 2>&1; then
    ok "PostgreSQL acessível (${DB_USER}@${DB_HOST}:${DB_PORT}/${DB_NAME})"
  else
    falha "não foi possível conectar ao PostgreSQL (${DB_USER}@${DB_HOST}:${DB_PORT}/${DB_NAME})"
  fi
else
  falha "cliente psql não encontrado (necessário para o backup/verificação direta)"
fi

# 3) Armazenamento
if [[ "$STORAGE_DIR" = /* ]]; then STORAGE_ABS="$STORAGE_DIR"; else STORAGE_ABS="$ROOT/backend/${STORAGE_DIR#./}"; fi
if [ -d "$STORAGE_ABS/uploads" ] && [ -w "$STORAGE_ABS/uploads" ]; then
  ok "diretório de uploads gravável: $STORAGE_ABS/uploads"
elif [ -d "$STORAGE_ABS" ] && [ -w "$STORAGE_ABS" ]; then
  ok "diretório de armazenamento gravável: $STORAGE_ABS"
else
  falha "diretório de armazenamento ausente ou sem permissão de escrita: $STORAGE_ABS"
fi

# 4) Espaço em disco do armazenamento (alerta se < 5%)
if [ -d "$STORAGE_ABS" ]; then
  USO="$(df -P "$STORAGE_ABS" | awk 'NR==2 { gsub("%", "", $5); print $5 }')"
  if [ -n "$USO" ] && [ "$USO" -ge 95 ]; then
    falha "disco do armazenamento em ${USO}% de uso"
  else
    ok "espaço em disco do armazenamento: ${USO:-?}% usado"
  fi
fi

if [ "$FALHAS" -gt 0 ]; then
  echo "Resultado: $FALHAS falha(s)."
  exit 1
fi
echo "Resultado: tudo OK."
