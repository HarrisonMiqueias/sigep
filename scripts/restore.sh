#!/usr/bin/env bash
# SIGEP — restauração de backup gerado por scripts/backup.sh.
#
# Uso:
#   scripts/restore.sh <arquivo.tar.gz> [opções]
#
# Opções:
#   --env ARQUIVO_ENV   arquivo .env do backend (padrão: backend/.env ou SIGEP_ENV_FILE)
#   --db-only           restaura somente o banco (não mexe no storage)
#   --storage-only      restaura somente o storage (não mexe no banco)
#   --yes               não pede confirmação interativa
#   --manter-servico    não bloqueia quando o serviço systemd sigep-backend está ativo
#
# ATENÇÃO: a restauração do banco recria o schema public (DROP SCHEMA ... CASCADE) do banco
# configurado em DB_NAME. Pare o backend antes (sudo systemctl stop sigep-backend).
# O storage atual é preservado em STORAGE_DIR.pre-restore-<timestamp> antes de ser substituído.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${SIGEP_ENV_FILE:-$ROOT/backend/.env}"
ARQUIVO=""
RESTAURAR_DB=1
RESTAURAR_STORAGE=1
CONFIRMAR=0
MANTER_SERVICO=0

falhar() { echo "ERRO: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE="${2:-}"; shift 2 ;;
    --db-only|--no-storage) RESTAURAR_STORAGE=0; shift ;;
    --storage-only) RESTAURAR_DB=0; shift ;;
    --yes) CONFIRMAR=1; shift ;;
    --manter-servico) MANTER_SERVICO=1; shift ;;
    -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Opção desconhecida: $1" >&2; exit 2 ;;
    *)
      [ -z "$ARQUIVO" ] || falhar "Informe apenas um arquivo de backup."
      ARQUIVO="$1"; shift ;;
  esac
done
[ -n "$ARQUIVO" ] || { echo "Uso: scripts/restore.sh <arquivo.tar.gz> [--db-only|--storage-only] [--yes] [--env ARQUIVO]" >&2; exit 2; }

env_get() {
  local key="$1" default="${2:-}" line
  line="$(grep -m1 -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$ENV_FILE" 2>/dev/null || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  line="${line#\"}"; line="${line%\"}"
  line="${line#\'}"; line="${line%\'}"
  if [ -n "$line" ]; then printf '%s' "$line"; else printf '%s' "$default"; fi
}

[ -f "$ENV_FILE" ] || falhar "arquivo de ambiente não encontrado: $ENV_FILE"
[ -f "$ARQUIVO" ] || falhar "backup não encontrado: $ARQUIVO"
command -v tar >/dev/null 2>&1 || falhar "tar não encontrado."
if [ "$RESTAURAR_DB" -eq 1 ]; then
  command -v pg_restore >/dev/null 2>&1 || falhar "pg_restore não encontrado."
  command -v psql >/dev/null 2>&1 || falhar "psql não encontrado."
fi

DB_HOST="$(env_get DB_HOST /var/run/postgresql)"
DB_PORT="$(env_get DB_PORT 5432)"
DB_NAME="$(env_get DB_NAME sigep)"
DB_USER="$(env_get DB_USER harrison)"
DB_PASSWORD="$(env_get DB_PASSWORD '')"
STORAGE_DIR="$(env_get STORAGE_DIR ./storage)"
if [[ "$STORAGE_DIR" = /* ]]; then STORAGE_ABS="$STORAGE_DIR"; else STORAGE_ABS="$ROOT/backend/${STORAGE_DIR#./}"; fi

if [ "$RESTAURAR_DB" -eq 1 ] && [ "$MANTER_SERVICO" -eq 0 ] && command -v systemctl >/dev/null 2>&1; then
  if systemctl is-active --quiet sigep-backend 2>/dev/null; then
    falhar "o serviço sigep-backend está ativo. Pare-o antes: sudo systemctl stop sigep-backend (ou use --manter-servico)."
  fi
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sigep-restore.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"

echo "[restore] Extraindo pacote..."
tar -xzf "$ARQUIVO" -C "$WORK"
if [ -f "$WORK/SHA256SUMS" ]; then
  ( cd "$WORK" && sha256sum -c SHA256SUMS )
else
  falhar "pacote inválido: SHA256SUMS ausente."
fi
[ -f "$WORK/manifest.txt" ] && sed 's/^/[restore] manifesto: /' "$WORK/manifest.txt"

if [ "$RESTAURAR_DB" -eq 1 ]; then
  [ -f "$WORK/db.dump" ] || falhar "pacote inválido: db.dump ausente."
fi

echo
echo "[restore] Destino:"
[ "$RESTAURAR_DB" -eq 1 ] && echo "  - Banco PostgreSQL: ${DB_NAME} @ ${DB_HOST}:${DB_PORT} (usuário ${DB_USER}) — o schema public será recriado!"

if [ "$RESTAURAR_STORAGE" -eq 1 ]; then
  echo "  - Storage: ${STORAGE_ABS} (o conteúdo atual, se existir, será movido para ${STORAGE_ABS}.pre-restore-<timestamp>)"
fi

if [ "$CONFIRMAR" -ne 1 ]; then
  echo
  echo "ATENÇÃO: operação destrutiva. Digite CONFIRMAR (em maiúsculas) para prosseguir:"
  read -r RESPOSTA
  [ "$RESPOSTA" = "CONFIRMAR" ] || { echo "Restauração cancelada."; exit 1; }
fi

if [ "$RESTAURAR_DB" -eq 1 ]; then
  echo "[restore] Conferindo conexão com o PostgreSQL..."
  PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -Atqc 'SELECT 1' >/dev/null \
    || falhar "não foi possível conectar ao banco ${DB_NAME}."
  echo "[restore] Recriando schema public e restaurando db.dump..."
  PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -q \
    -c 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;' >/dev/null
  PGPASSWORD="$DB_PASSWORD" pg_restore --no-owner --no-privileges --single-transaction --exit-on-error \
    -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" "$WORK/db.dump"
  RESUMO="$(PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -Atqc \
    "SELECT 'migrations=' || (SELECT count(*) FROM migrations) || ' auditoria=' || (SELECT count(*) FROM auditoria) || ' usuarios=' || (SELECT count(*) FROM usuarios)")"
  echo "[restore] Banco restaurado (${RESUMO})."
fi

if [ "$RESTAURAR_STORAGE" -eq 1 ]; then
  if [ -f "$WORK/storage.tar.gz" ]; then
    STAMP="$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$(dirname "$STORAGE_ABS")"
    if [ -d "$STORAGE_ABS" ] && [ -n "$(ls -A "$STORAGE_ABS" 2>/dev/null || true)" ]; then
      mv "$STORAGE_ABS" "${STORAGE_ABS}.pre-restore-${STAMP}"
      echo "[restore] Storage anterior preservado em ${STORAGE_ABS}.pre-restore-${STAMP}"
    fi
    mkdir -p "$STORAGE_ABS"
    tar -C "$STORAGE_ABS" -xzf "$WORK/storage.tar.gz"
    echo "[restore] Storage restaurado em ${STORAGE_ABS}."
  else
    echo "[restore] Aviso: o pacote não contém storage.tar.gz; storage não foi alterado."
  fi
fi

cat <<'FIM'

[restore] Restauração concluída.

Próximos passos:
  1. Inicie o backend:      sudo systemctl start sigep-backend   (ou npm start em backend/)
  2. Verifique a saúde:     scripts/healthcheck.sh
  3. Confira a auditoria:   GET /api/auditoria/verificar (com usuário com permissão auditoria.ver)
  4. Valide login, telão e tablets conforme docs/BACKUP.md.
FIM
