# Teste no Render (plano gratuito)

Este guia implanta o SIGEP no **Render** apenas para testes e demonstração. O Render executa o
backend Express como serviço web persistente (com suporte a WebSocket/Socket.IO) e fornece um
PostgreSQL gerenciado. O próprio backend serve o build do frontend (`frontend/dist`), então tudo
fica na mesma origem HTTPS — sem CORS entre frontend e API.

> Para produção, use VPS + Nginx + systemd conforme [`INSTALACAO.md`](INSTALACAO.md). O plano
> gratuito do Render tem limitações importantes descritas no final desta página.

## 1. O que está pronto no repositório

- `render.yaml` — Blueprint que cria o **Web Service** e o **PostgreSQL free**.
- `.node-version` — fixa o Node.js em `22.22.0` (mesma versão do ambiente de desenvolvimento).
- Backend aceita `DATABASE_URL` (connection string interna do Render) e `RENDER_EXTERNAL_URL`
  (usada automaticamente em `APP_URL` e no CORS/Socket.IO).
- O backend serve `frontend/dist` e faz fallback do SPA para rotas como `/admin/manual`, `/tablet`,
  `/portal` e `/painel-plenario` (ou `/painel-plenario/:sessaoId`).

## 2. Deploy pelo Blueprint (mais simples)

1. Acesse <https://dashboard.render.com> e faça login com o GitHub.
2. Clique em **New → Blueprint** e conecte o repositório `HarrisonMiqueias/sigep` (branch `main`).
3. O Render lê o `render.yaml` e mostra os recursos:
   - **sigep** — Web Service Node, plano Free, região Virginia.
   - **sigep-db** — PostgreSQL Free, banco `sigep`, região Virginia.
4. Preencha as variáveis secretas solicitadas:
   - **ADMIN_PASSWORD** — senha inicial do administrador `admin@camara.local` (use uma senha
     forte de teste; o `ADMIN_PASSWORD` do seu `.env` local não é enviado ao Git).
   - **PII_KEY** — chave de 64 caracteres hexadecimais. Gere uma com:
     ```bash
     openssl rand -hex 32
     ```
   - **JWT_SECRET** — gerado automaticamente pelo Render.
5. Clique em **Apply** e aguarde o build e o primeiro deploy.

Durante o **start**, o comando abaixo roda de forma idempotente e depois inicia o servidor:

```bash
npm --prefix backend run setup -- --demo && npm --prefix backend start
```

Ou seja: aplica as migrations, cria permissões/perfis/administrador e carrega o seed demonstrativo
(partidos, 9 vereadores com acesso parlamentar, matérias e 1 sessão ordinária agendada). O build executa:

```bash
npm --prefix backend ci --omit=dev && npm --prefix frontend ci --include=dev && npm --prefix frontend run build
```

## 3. Deploy manual (alternativa)

Se preferir não usar Blueprint:

1. **New → PostgreSQL**:
   - Name: `sigep-db`
   - Database: `sigep`
   - User: `sigep`
   - Plan: Free
   - Region: Virginia
2. **New → Web Service** conectado ao repositório:
   - Runtime: Node
   - Build Command: `npm --prefix backend ci --omit=dev && npm --prefix frontend ci --include=dev && npm --prefix frontend run build`
   - Start Command: `npm --prefix backend run setup -- --demo && npm --prefix backend start`
   - Health Check Path: `/api/health`
   - Plano: Free
3. Em **Environment Variables**, configure:

| Variável | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Internal Database URL do PostgreSQL criado |
| `DB_SSL` | `false` |
| `DB_POOL_MAX` | `5` |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `1` |
| `ADMIN_EMAIL` | `admin@camara.local` |
| `ADMIN_NOME` | `Administrador do Sistema` |
| `ADMIN_PASSWORD` | senha inicial do administrador |
| `JWT_SECRET` | string aleatória com ≥ 32 caracteres |
| `PII_KEY` | 64 caracteres hexadecimais (`openssl rand -hex 32`) |
| `LOG_LEVEL` | `info` |

`APP_URL` e `CORS_ORIGINS` são preenchidos automaticamente com `RENDER_EXTERNAL_URL`. Se quiser
defini-los manualmente, use a URL pública do serviço, ex.: `https://sigep.onrender.com`.

## 4. Depois do deploy

- **Aplicação**: `https://<nome-do-servico>.onrender.com`
- **Manual do usuário**: `/admin/manual` (com botão **Baixar PDF do manual**)
- **Saúde**: `/api/health`
- **Modo tablet**: `/tablet`
- **Telão**: `/painel-plenario` (sessão ao vivo) ou `/painel-plenario/<id-da-sessao>`
- **Portal público**: `/portal`

Credenciais do seed demonstrativo:

| Perfil | E-mail | Senha |
|---|---|---|
| Administrador | `admin@camara.local` | valor definido em `ADMIN_PASSWORD` |
| Operador do Plenário | `operador@camara.local` | `Sigep@2026` |
| Vereadores | `vereador1@camara.local` … `vereador9@camara.local` | `Sigep@2026` |

Os parlamentares acessam `/tablet`, são direcionados à tela de login e entram com e-mail e senha (usuários `vereador1..9@camara.local`, senha `Sigep@2026` no ambiente demonstrativo); o sistema abre o acesso parlamentar. Não há códigos de ativação nem vínculo de aparelhos.

## 5. Limitações do plano gratuito

| Limitação | Impacto no teste |
|---|---|
| O Web Service “dorme” após 15 minutos sem tráfego (HTTP ou WebSocket) | O próximo acesso demora cerca de 1 minuto (cold start). Evite usar em plenário ao vivo. |
| Sistema de arquivos efêmero | Uploads de documentos/fotos são perdidos em restart, redeploy ou spin-down. O banco PostgreSQL permanece. |
| PostgreSQL Free expira 30 dias após a criação | Após expirar, é necessário criar outro banco e reaplicar migrations/seed. Há 14 dias de carência para upgrade. |
| PostgreSQL Free não tem backups nem connection pooling gerenciado | Adequado apenas para testes; não use dados reais. |
| Sem `preDeployCommand` no plano free | Migrations/seed rodam no start (idempotentes). |
| Apenas 1 banco Free por workspace | Se já houver outro PostgreSQL free na conta, use-o ou faça upgrade. |

Para produção, consulte [`INSTALACAO.md`](INSTALACAO.md) (VPS, Nginx, systemd, TLS, backups e
persistência de uploads).

## 6. Atualizações

Cada `git push` na branch `main` dispara um novo deploy automático (`autoDeployTrigger: commit`).
As alterações do frontend exigem novo build (feito automaticamente pelo Render). Para regerar o PDF
do manual antes do push, rode localmente:

```bash
node scripts/gerar-manual-pdf.mjs
```
