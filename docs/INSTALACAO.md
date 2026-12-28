# SIGEP — Instalação e Implantação

## 1. Requisitos

| Componente | Versão / observação |
|---|---|
| Node.js | ≥ 20 (com npm) |
| PostgreSQL | ≥ 14 (recomendado 15+), com `psql`, `pg_dump`, `pg_restore` |
| Nginx | ≥ 1.18 (produção, TLS) |
| Sistema | Linux (Ubuntu/Debian recomendado); systemd em produção |
| Navegador | Chrome/Edge/Firefox atuais (tablets Android com Chrome) |

Portas: backend HTTP em `127.0.0.1:4000` (interno); público somente 443 (e 80 para redirecionamento/ACME).

## 2. Desenvolvimento

### 2.1 Banco

Crie os bancos de desenvolvimento e de testes (ex.: `sigep` e `sigep_test`) com um usuário com permissão de criar schema/tabelas/funções/triggers:

```bash
sudo -u postgres createuser --createdb --no-superuser harrison
sudo -u postgres createdb -O harrison sigep
sudo -u postgres createdb -O harrison sigep_test
```

No ambiente local deste projeto usa-se autenticação **peer** pelo socket Unix `/var/run/postgresql` (sem senha). Em produção use TCP local + usuário dedicado com senha forte.

### 2.2 Ambiente (`backend/.env`)

```bash
cd backend
cp .env.example .env
# edite DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, TEST_DB_NAME,
# JWT_SECRET, PII_KEY, ADMIN_EMAIL, ADMIN_PASSWORD, STORAGE_DIR
```

Exemplo local (peer auth):

```dotenv
NODE_ENV=development
PORT=4000
APP_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
DB_HOST=/var/run/postgresql
DB_PORT=5432
DB_NAME=sigep
DB_USER=harrison
DB_PASSWORD=
TEST_DB_NAME=sigep_test
JWT_SECRET=dev-only-jwt-secret-nao-usar-em-producao
JWT_EXPIRA_EM=15m
REFRESH_EXPIRA_DIAS=7
PII_KEY=0...0        # 64 caracteres hexadecimais (dev)
ADMIN_EMAIL=admin@camara.local
ADMIN_PASSWORD=Sigep@2026
LOG_LEVEL=info
STORAGE_DIR=./storage
```

> Em `NODE_ENV=production`, o backend **recusa iniciar** se `JWT_SECRET` tiver menos de 32 caracteres ou `PII_KEY` não tiver exatamente 64 caracteres hexadecimais.

### 2.3 Instalação automática

```bash
scripts/setup.sh            # dependências + migrations + seed base + build do frontend
scripts/setup.sh --demo     # idem, incluindo o seed demonstrativo (dados fictícios)
```

### 2.4 Instalação manual

```bash
cd backend  && npm ci && npm run setup      # migrate + seed base; use: npm run setup -- --demo
cd ../frontend && npm ci && npm run build
```

Recriar o banco do zero (apaga tudo):

```bash
cd backend && npm run db:reset && npm run seed            # institucional
cd backend && npm run db:reset && npm run seed && npm run seed:demo   # com demonstração
```

### 2.5 Execução em desenvolvimento

Dois terminais:

```bash
cd backend  && npm run dev     # API + Socket.IO em http://localhost:4000
cd frontend && npm run dev     # Vite em http://localhost:5173 (proxy /api, /uploads, /socket.io)
```

Acesse `http://localhost:5173/login` com `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Roteiro de operação em [`OPERACAO.md`](OPERACAO.md).

### 2.6 Testes

```bash
cd backend && npm test
```

Requer o banco `TEST_DB_NAME` acessível; a suíte recria e popula esse banco no `globalSetup` (veja [`TESTES.md`](TESTES.md)).

---

## 3. Implantação em produção

Cenário de referência: Ubuntu/Debian, instalação em `/opt/sigep`, dados em `/var/lib/sigep`, configuração em `/etc/sigep`, backups em `/var/backups/sigep`.

### 3.1 Usuário e diretórios

```bash
sudo useradd --system --home /opt/sigep --shell /usr/sbin/nologin sigep
sudo mkdir -p /opt/sigep /etc/sigep /var/lib/sigep/storage /var/log/sigep /var/backups/sigep
sudo chown -R sigep:sigep /opt/sigep /var/lib/sigep /var/log/sigep
sudo chown root:sigep /etc/sigep && sudo chmod 750 /etc/sigep
```

Copie o projeto para `/opt/sigep` (backend, frontend, scripts, deploy, docs).

### 3.2 PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE sigep LOGIN PASSWORD 'SENHA_FORTE_DO_BANCO';
CREATE DATABASE sigep OWNER sigep ENCODING 'UTF8';
SQL
```

(Se for usar os testes no mesmo servidor, crie também `sigep_test` pertencente a `sigep`; nunca aponte `TEST_DB_NAME` para produção sem intenção — a suíte recria o banco.)

### 3.3 Ambiente de produção

```bash
sudo install -m 640 -o root -g sigep deploy/sigep.env.example /etc/sigep/sigep.env
openssl rand -hex 48   # use como JWT_SECRET
openssl rand -hex 32   # use como PII_KEY (64 hex)
openssl rand -base64 24 # senha do banco/admin
sudo editor /etc/sigep/sigep.env
```

Ajuste: `APP_URL=https://seu-dominio`, `CORS_ORIGINS`, `DB_*`, `JWT_SECRET`, `PII_KEY`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `ADMIN_EMAIL`/`ADMIN_PASSWORD` (senha inicial forte, trocada no primeiro acesso), `STORAGE_DIR=/var/lib/sigep/storage`, `TZ_INSTITUCIONAL`.

### 3.4 Dependências, banco e build

```bash
sudo -u sigep bash -lc '
  cd /opt/sigep/backend  && npm ci --omit=dev
  cd /opt/sigep/frontend && npm ci && npm run build
'
# Migrations + seed base com o ambiente de produção:
sudo -u sigep bash -lc 'cd /opt/sigep/backend && ENV_FILE=/etc/sigep/sigep.env npm run setup'
```

> `npm ci --omit=dev` no backend é possível porque em runtime não há dependência de desenvolvimento; se preferir, use `npm ci`. Os scripts de banco (`cli.js`) usam apenas dependências de produção.

### 3.5 Serviço systemd do backend

```bash
sudo cp deploy/sigep-backend.service /etc/systemd/system/sigep-backend.service
sudo systemctl daemon-reload
sudo systemctl enable --now sigep-backend
sudo systemctl status sigep-backend
curl -fsS http://127.0.0.1:4000/api/health
```

O unit usa `EnvironmentFile=/etc/sigep/sigep.env`, `User=sigep`, `Restart=on-failure`, hardening (`ProtectSystem=strict`, `ReadWritePaths=/var/lib/sigep /var/log/sigep`). Ajuste caminhos se instalar fora de `/opt/sigep`.

### 3.6 HTTPS com Nginx

```bash
sudo cp deploy/nginx-sigep.conf /etc/nginx/sites-available/sigep
sudo ln -s /etc/nginx/sites-available/sigep /etc/nginx/sites-enabled/sigep
sudo editor /etc/nginx/sites-available/sigep   # server_name, certificados, root
sudo nginx -t && sudo systemctl reload nginx
```

- **Certificado público (Let's Encrypt)**: instale `certbot` e gere para o domínio; o bloco 80 já expõe `/.well-known/acme-challenge/`. Ex.: `sudo certbot certonly --webroot -w /var/www/html -d sigep.suacamara.local`.
- **Certificado interno (rede local sem internet)**: gere uma CA interna e um certificado com o nome/IP do servidor, distribua a CA nos navegadores/tablets e ajuste `ssl_certificate`/`ssl_certificate_key`. Sem CA confiável, os tablets exibem aviso de certificado (e alguns recursos podem ser bloqueados).
- O Nginx faz proxy de `/api/`, `/uploads/` e `/socket.io/` (com `Upgrade`/`Connection` para WebSocket), serve `frontend/dist` e permite uploads de até 18 MB (`client_max_body_size`).
- Atualize `APP_URL` e `CORS_ORIGINS` em `/etc/sigep/sigep.env` para o domínio HTTPS e reinicie o backend.

### 3.7 Backup agendado

```bash
sudo cp deploy/sigep-backup.service deploy/sigep-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sigep-backup.timer
sudo systemctl list-timers sigep-backup.timer
sudo systemctl start sigep-backup.service   # teste imediato
ls -la /var/backups/sigep
```

O timer roda diariamente às 02:30 (com atraso aleatório de até 10 min) e aplica retenção de 30 dias. Detalhes em [`BACKUP.md`](BACKUP.md). O usuário `sigep` precisa de escrita em `/var/backups/sigep` (`chown sigep:sigep /var/backups/sigep`).

### 3.8 Verificação e firewall

```bash
sudo /opt/sigep/scripts/healthcheck.sh --env /etc/sigep/sigep.env
```

- Libere apenas 80/443 no firewall externo; `4000` e `5432` ficam em loopback.
- Teste: login admin, criação de sessão, login parlamentar por e-mail e senha em `/tablet`, voto, telão (menu Telas → Telão ou `/painel-plenario/<id>`), portal, relatório, verificação de auditoria.

### 3.9 Funcionamento em rede local / sem internet

- O build do frontend (`dist/`) contém todos os assets (Bootstrap, Bootstrap Icons, fontes, JS/CSS) — nada é carregado de CDN.
- O backend só depende do PostgreSQL local; relatórios (XLSX/PDF) e backups são gerados localmente.
- Tablets e celulares parlamentares acessam `https://<nome-ou-ip-do-servidor>/tablet`, são direcionados ao login e entram apenas com e-mail e senha; o telão acessa `/painel-plenario` (sessão ao vivo) ou `/painel-plenario/<sessaoId>` e o portal `/portal`.
- Para tablets Android em rede local, use um certificado da CA interna instalada no dispositivo ou um certificado público emitido para um domínio que resolva localmente (DNS interno).
- O sistema funciona sem internet; apenas a emissão/renovação de certificados públicos e o envio de backups para fora exigem conectividade.

### 3.10 Atualização de versão

```bash
sudo systemctl stop sigep-backend
sudo -u sigep bash -lc 'cd /opt/sigep/backend && npm ci && ENV_FILE=/etc/sigep/sigep.env npm run migrate'
sudo -u sigep bash -lc 'cd /opt/sigep/frontend && npm ci && npm run build'
sudo systemctl start sigep-backend
/opt/sigep/scripts/healthcheck.sh --env /etc/sigep/sigep.env
```

Faça um backup antes de atualizar (`scripts/backup.sh`).

### 3.11 Solução de problemas

| Sintoma | Verificação |
|---|---|
| Backend não inicia | `journalctl -u sigep-backend -n 100`; segredos `JWT_SECRET`/`PII_KEY` em produção; conexão com o banco. |
| 502 no Nginx | Backend parado ou em outra porta; `curl http://127.0.0.1:4000/api/health`. |
| Telão não atualiza | Proxy WebSocket em `/socket.io/` (cabeçalhos `Upgrade`/`Connection`); console do navegador; `CORS_ORIGINS`/`APP_URL`. |
| Login falha | `ADMIN_EMAIL`/`ADMIN_PASSWORD` apenas definem a criação no seed; senha alterada depois; bloqueio de 5 tentativas por 5 min. |
| Upload rejeitado | Tamanho (3 MB foto / 15 MB documento), assinatura binária real do arquivo, `client_max_body_size` no Nginx. |
| Cookies não persistem | `APP_URL` deve ser HTTPS em produção (`COOKIE_SECURE=true`); o cookie é restrito a `/api/auth`. |
| Permissão negada | Perfil do usuário sem a permissão; Superadministrador tem acesso irrestrito. |
