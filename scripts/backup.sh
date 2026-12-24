#!/usr/bin/env bash
# SIGEP — backup consistente do PostgreSQL + arquivos enviados (storage).
#
# Uso:
#   scripts/backup.sh [--env ARQUIVO_ENV] [--dir DIRETORIO_BACKUP] [--retencao DIAS]
#
# Variáveis lidas de backend/.env (ou SIGEP_ENV_FILE): DB_HOST, DB_PORT, DB_NAME, DB_USER,
# DB_PASSWORD e STORAGE_DIR. Também aceita SIGEP_BACKUP_DIR e SIGEP_BACKUP_RETENTION_DAYS.
#
# Gera: <dir>/sigep-backup-AAAAMMDD-HHMMSS.tar.gz contendo
#   db.dump        — pg_dump formato custom (restaurável com pg_restore)
#   storage.tar.gz — conteúdo de STORAGE_DIR (uploads e afins), quando existir
#   manifest.txt   — informações do backup
#   SHA256SUMS     — hashes para conferência na restauração
#
# Restauração: scripts/restore.sh <arquivo.tar.gz>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${SIGEP_ENV_FILE:-$ROOT/backend/.env}"
BACKUP_DIR="${SIGEP_BACKUP_DIR:-$ROOT/backups}"
RETENCAO_DIAS="${SIGEP_BACKUP_RETENTION_DAYS:-30}"

while [ $# -gt 0 ]; do
  case "$1" in
    --env) ENV_FILE="${2:-}"; shift 2 ;;
    --dir) BACKUP_DIR="${2:-}"; shift 2 ;;
    --retencao) RETENCAO_DIAS="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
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

falhar() { echo "ERRO: $*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || falhar "arquivo de ambiente não encontrado: $ENV_FILE"
command -v pg_dump >/dev/null 2>&1 || falhar "pg_dump não encontrado (instale o cliente do PostgreSQL)."
command -v tar >/dev/null 2>&1 || falhar "tar não encontrado."
command -v sha256sum >/dev/null 2>&1 || falhar "sha256sum não encontrado."

DB_HOST="$(env_get DB_HOST /var/run/postgresql)"
DB_PORT="$(env_get DB_PORT 5432)"
DB_NAME="$(env_get DB_NAME sigep)"
DB_USER="$(env_get DB_USER harrison)"
DB_PASSWORD="$(env_get DB_PASSWORD '')"
STORAGE_DIR="$(env_get STORAGE_DIR ./storage)"
if [[ "$STORAGE_DIR" = /* ]]; then STORAGE_ABS="$STORAGE_DIR"; else STORAGE_ABS="$ROOT/backend/${STORAGE_DIR#./}"; fi
if [[ "$BACKUP_DIR" != /* ]]; then BACKUP_DIR="$PWD/$BACKUP_DIR"; fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true

STAMP="$(date +%Y%m%d-%H%M%S)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/sigep-backup.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"

echo "[backup] Banco: ${DB_NAME} @ ${DB_HOST}:${DB_PORT} (usuário ${DB_USER})"
echo "[backup] Storage: ${STORAGE_ABS}"

# 1) Dump lógico do PostgreSQL (formato custom, consistente e restaurável)
PGPASSWORD="$DB_PASSWORD" pg_dump \
  --format=custom --compress=6 --no-owner --no-privileges \
  -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
  -f "$WORK/db.dump"
[ -s "$WORK/db.dump" ] || falhar "pg_dump gerou arquivo vazio."

# 2) Arquivos do storage (uploads etc.)
STORAGE_INCLUIDO="nao"
if [ -d "$STORAGE_ABS" ]; then
  tar -C "$STORAGE_ABS" -czf "$WORK/storage.tar.gz" .
  STORAGE_INCLUIDO="sim"
else
  echo "[backup] Aviso: diretório de storage inexistente; backup seguirá apenas com o banco."
fi

# 3) Manifesto + checksums
VERSION="$(node -p "require('$ROOT/backend/package.json').version" 2>/dev/null || echo 'desconhecida')"
PG_DUMP_VER="$(pg_dump --version 2>/dev/null || echo 'desconhecida')"
{
  echo "SIGEP backup"
  echo "data_hora=$(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "host=$(hostname)"
  echo "versao_sigep=$VERSION"
  echo "pg_dump=$PG_DUMP_VER"
  echo "banco=$DB_NAME"
  echo "db_host=$DB_HOST"
  echo "db_port=$DB_PORT"
  echo "storage_dir=$STORAGE_ABS"
  echo "storage_incluido=$STORAGE_INCLUIDO"
} > "$WORK/manifest.txt"

(
  cd "$WORK"
  ARQUIVOS=(db.dump manifest.txt)
  [ -f storage.tar.gz ] && ARQUIVOS+=(storage.tar.gz)
  sha256sum "${ARQUIVOS[@]}" > SHA256SUMS
)

# 4) Pacote final
OUT="$BACKUP_DIR/sigep-backup-${STAMP}.tar.gz"
ARQUIVOS=(db.dump manifest.txt SHA256SUMS)
[ -f "$WORK/storage.tar.gz" ] && ARQUIVOS+=(storage.tar.gz)
tar -C "$WORK" -czf "$OUT" "${ARQUIVOS[@]}"
chmod 600 "$OUT"

# 5) Retenção (remove backups mais antigos que N dias; 0 desativa)
if [ "$RETENCAO_DIAS" -gt 0 ] 2>/dev/null; then
  ENCONTRADOS="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'sigep-backup-*.tar.gz' -mtime +"$RETENCAO_DIAS" -print 2>/dev/null || true)"
  if [ -n "$ENCONTRADOS" ]; then
    echo "[backup] Removendo backups com mais de ${RETENCAO_DIAS} dias:"
    while IFS= read -r antigo; do
      [ -n "$antigo" ] || continue
      echo "  $antigo"
      rm -f -- "$antigo"
    done <<< "$ENCONTRADOS"
  fi
fi

TAMANHO="$(du -h "$OUT" | awk '{print $1}')"
echo "[backup] Concluído: $OUT ($TAMANHO)"
echo "$OUT"
