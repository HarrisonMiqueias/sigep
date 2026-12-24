#!/usr/bin/env bash
# SIGEP — preparação do ambiente (dependências, banco, migrations, seed e build do frontend).
#
# Uso:
#   scripts/setup.sh            # instala, migra, aplica seed base e builda o frontend
#   scripts/setup.sh --demo     # além do seed base, aplica o seed demonstrativo
#
# Pré-requisitos: Node.js >= 20, npm, PostgreSQL acessível com as credenciais de backend/.env
# (o banco indicado em DB_NAME precisa existir; veja docs/INSTALACAO.md).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
MODO_DEMO=0

for arg in "$@"; do
  case "$arg" in
    --demo) MODO_DEMO=1 ;;
    -h|--help)
      sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Argumento desconhecido: $arg (use --demo ou --help)" >&2
      exit 1
      ;;
  esac
done

falhar() { echo "ERRO: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || falhar "Node.js não encontrado. Instale o Node.js 20 ou superior."
command -v npm >/dev/null 2>&1 || falhar "npm não encontrado."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || falhar "Node.js >= 20 é obrigatório (versão atual: $(node -v))."

if [ ! -f "$BACKEND/.env" ]; then
  cp "$BACKEND/.env.example" "$BACKEND/.env"
  echo "[setup] backend/.env criado a partir de .env.example. Revise DB_*, JWT_SECRET, PII_KEY e STORAGE_DIR antes de usar em produção."
fi

echo "[setup] Instalando dependências do backend..."
cd "$BACKEND"
if [ -f package-lock.json ]; then npm ci; else npm install; fi

echo "[setup] Aplicando migrations e seed..."
if [ "$MODO_DEMO" -eq 1 ]; then
  npm run setup -- --demo
else
  npm run setup
fi

echo "[setup] Instalando dependências e gerando build do frontend..."
cd "$FRONTEND"
if [ -f package-lock.json ]; then npm ci; else npm install; fi
npm run build

cat <<'FIM'

[setup] Concluído.

Próximos passos (desenvolvimento):
  backend:  cd backend  && npm run dev     # http://localhost:4000
  frontend: cd frontend && npm run dev     # http://localhost:5173 (proxy para o backend)

Depois acesse http://localhost:5173/login com o administrador definido em backend/.env
(ADMIN_EMAIL / ADMIN_PASSWORD). Para recriar o banco demonstrativo:
  cd backend && npm run seed:demo

Em produção, use os artefatos de deploy/ (systemd + Nginx + HTTPS) e leia docs/INSTALACAO.md.
FIM
