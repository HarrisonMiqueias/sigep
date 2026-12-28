# SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário

Sistema web institucional para Câmaras Municipais: operação completa de sessões plenárias,
presença e quórum, votações eletrônicas auditáveis, discursos com cronômetro oficial,
telão do plenário, tablets dos parlamentares, portal público, relatórios oficiais e trilha de
auditoria encadeada por hash — com regras de negócio e dados reais no PostgreSQL.

> **Ambiente de demonstração**: a instituição “Câmara Municipal de Vila Horizonte (CMVH)” e os
> parlamentares do `seed:demo` são fictícios, criados **apenas** para demonstração e testes.
> O `seed` base não cria dados fictícios de sessões/votações: entrega permissões, perfis, tipos
> e o usuário administrador.

---

## Sumário

- [Principais recursos](#principais-recursos)
- [Arquitetura em uma página](#arquitetura-em-uma-página)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Início rápido (desenvolvimento)](#início-rápido-desenvolvimento)
- [Ambiente demonstrativo](#ambiente-demonstrativo)
- [Scripts operacionais](#scripts-operacionais)
- [Testes](#testes)
- [Documentação](#documentação)
- [Implantação em produção](#implantação-em-produção)
- [Segurança em resumo](#segurança-em-resumo)
- [Licença e uso](#licença-e-uso)

---

## Principais recursos

| Módulo | O que faz |
|---|---|
| **Dashboard** | Indicadores reais (sessões, presença, votações, matérias), gráficos com Recharts, notificações. |
| **Sessões e etapas** | Agendamento, início (mesmo sem quórum), etapa corrente, suspensão/retomada, cancelamento, encerramento e ata automática editável. |
| **Presença e quórum** | Check-in pelo tablet, saída temporária/retorno, ações excepcionais do operador com justificativa obrigatória e auditoria; quórum de abertura e de deliberação configuráveis. |
| **Tablets dos parlamentares** | Ativação por código + segredo do dispositivo (hash no servidor), login parlamentar bloqueado no painel administrativo, presença, votação, pedido de aparte e inscrição para falar. |
| **Votações** | Nominal (pública), secreta, simbólica (resultado declarado), em bloco, 1º/2º turno com dependência da origem, impedimentos, abstenções. Regras configuráveis: maioria simples/absoluta/qualificada (fração)/quórum específico, base de cálculo (membros, presentes, aptos), desempate (rejeita, aprova, voto do Presidente), quórum específico de presença, tempo limite com encerramento automático, cancelamento só sem votos. |
| **Discursos e apartes** | Fila de inscrições, tipos de pronunciamento, cronômetro oficial no servidor (pausa/retomada, ± tempo), alertas de 60s/30s, solicitação e resposta a apartes com pausa automática da fala. |
| **Telão do plenário** | Rota pública `/painel-plenario/:sessaoId`, telas automáticas (votação → resultado → discurso → pauta) ou fixadas pela equipe, atualização em tempo real via Socket.IO, recuperação de estado ao reconectar. |
| **Portal público** | `/portal` com sessão ao vivo, próximas sessões, realizadas e detalhe público da sessão com presença, pauta, resultados e textos. |
| **Matérias e pauta** | Protocolo, autores, tramitações, documentos (upload validado), pauta com ordenação, publicação e itens vinculados à sessão. |
| **Estrutura legislativa** | Partidos, legislaturas, vereadores com vínculos (partido, vaga, situação), mesa diretora, comissões, tipos de sessão/matéria/discurso. |
| **Acesso** | Usuários, perfis e 55 permissões verificadas no backend; senha Argon2id; troca obrigatória de senha; bloqueio temporário após 5 falhas. |
| **Dispositivos** | Cadastro de tablets, vínculo ao parlamentar, código de ativação de uso único (válido por 7 dias), bloqueio/desbloqueio, desvínculo, regeneração de código; histórico de ativação e última conexão. |
| **Auditoria** | Trilha imutável (triggers append-only) encadeada por hash SHA-256, com verificação de integridade e checkpoint; registros de todos os eventos sensíveis (login, sessão, presença, voto, discurso, apuração, relatórios, dispositivos, configurações). |
| **Relatórios** | 14 relatórios oficiais em JSON (tela), CSV, XLSX e PDF, com filtros; exportações auditadas; votação secreta nunca expõe voto individual. |
| **Configurações** | Identidade institucional, quórum, padrões de votação e discurso, segurança, aparência do telão/portal (cores, layout, tempo de resultado, ligar/desligar telas automáticas). |
| **Notificações** | Avisos internos por usuário (novo aparte, sessão, votação etc.), com leitura individual ou em massa. |
| **Tempo real** | Socket.IO com salas separadas: pública (dados públicos da sessão), equipe (dados completos), usuário e dispositivo. Reconexão com ressincronização e recuperação do telão. |

---

## Arquitetura em uma página

```
Navegador (React + Vite)
  ├─ /                  Redireciona para /login (acesso restrito)
  ├─ /admin/*          Painel administrativo (Admin, Operador, Presidente, Secretaria...)
  ├─ /tablet           Tablet do vereador (Tablet / Android/Chrome)
  ├─ /painel-plenario/:sessaoId   Telão (rota pública)
  └─ /portal           Portal público
        │  HTTPS (Bearer em memória; cookie httpOnly de refresh)
        ▼
Nginx (TLS, SPA estática, proxy /api, /uploads, /socket.io)
        ▼
Node.js 20 + Express + Socket.IO  (regras de negócio, validações, autorização)
        ├─ PostgreSQL (48 tabelas + migrations; triggers append-only; auditoria hash)
        └─ STORAGE_DIR (uploads/ e logs/)
```

- **Frontend**: React 18, React Bootstrap + Bootstrap Icons, React Router, Axios, Socket.IO Client,
  Recharts. Sem `react-helmet-async`, sem `lucide-react`. O token de acesso fica **somente em
  memória** (`frontend/src/api/client.js`), com renovação automática single-flight do refresh
  cookie `sigep_refresh` (HttpOnly, SameSite=Strict, Path=/api/auth).
- **Backend**: Node.js ESM, Express, Socket.IO, Sequelize para conexão/transações e migrations
  versionadas via Umzug (SQL parametrizado nos serviços). Senhas com Argon2id, JWT curto
  (15 min) + refresh rotativo com detecção de reuso, Helmet/CSP, rate limit, CORS por lista,
  uploads validados por assinatura binária.
- **Dados**: todas as regras críticas são aplicadas no backend; o frontend não calcula resultado,
  não decide permissão e não mantém estado oficial.

Mais detalhes: [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md).

---

## Estrutura do repositório

```
.
├── backend/                 API REST, Socket.IO, regras de negócio, migrations, seeds e testes
│   ├── src/
│   │   ├── app.js, server.js
│   │   ├── config/          env, database (Sequelize), logger, permissões (55)
│   │   ├── db/              CLI, migrator (Umzug), migrations 001–006, seeds base/demo
│   │   ├── middleware/      auth, erros, validação Zod
│   │   ├── realtime/        Socket.IO (salas e eventos)
│   │   ├── routes/          auth, tablet, sessões, matérias, votações, discursos, painel, público...
│   │   ├── services/        regras de negócio (votação, quórum, sessão, presença, discurso...)
│   │   └── utils/           cripto (PII), CPF, erros, helpers
│   ├── tests/               Vitest + Supertest + Socket.IO Client (54 testes)
│   ├── .env                 configuração local de desenvolvimento (não versionar)
│   └── .env.example         modelo de produção (copie para .env e ajuste)
├── frontend/                React + Vite
│   ├── src/
│   │   ├── api/client.js    Axios + renovação single-flight + credenciais do tablet
│   │   ├── contexts/        AuthContext, SocketContext
│   │   ├── components/      Layout, UI, GestaoVotacoes, GestaoDiscursos
│   │   ├── pages/           admin, tablet, telao, portal, Login
│   │   └── utils/format.js
│   └── vite.config.js       proxy /api, /uploads, /socket.io para o backend
├── scripts/                 setup.sh, healthcheck.sh, backup.sh, restore.sh
├── deploy/                  systemd (backend + backup/timer), nginx HTTPS, env de produção
├── docs/                    arquitetura, modelo de dados, API, instalação, operação, segurança,
│                            backup, testes
└── README.md
```

---

## Início rápido (desenvolvimento)

Pré-requisitos: **Node.js ≥ 20**, **npm**, **PostgreSQL** acessível e os utilitários
`psql`/`pg_dump`/`pg_restore` (para saúde, backup e restauração).

1. **Banco**: crie o banco de desenvolvimento e o de testes (ex.: `sigep` e `sigep_test`) e
   ajuste `backend/.env` com `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.
   No ambiente local deste projeto usa-se o socket Unix com autenticação peer:
   ```dotenv
   DB_HOST=/var/run/postgresql
   DB_PORT=5432
   DB_NAME=sigep
   DB_USER=harrison
   DB_PASSWORD=
   TEST_DB_NAME=sigep_test
   ```
2. **Configurar ambiente** (se `backend/.env` ainda não existir):
   ```bash
   cp backend/.env.example backend/.env
   # edite credenciais do banco, ADMIN_EMAIL, ADMIN_PASSWORD, JWT_SECRET, PII_KEY e STORAGE_DIR
   ```
   > Em desenvolvimento sem `.env` de produção, `JWT_SECRET` e `PII_KEY` têm padrões locais;
   > em `NODE_ENV=production` o backend **recusa iniciar** sem segredos fortes.
3. **Instalar, migrar, popular e buildar**:
   ```bash
   scripts/setup.sh            # dependências + migrations + seed base + build do frontend
   # ou, para incluir os dados de demonstração:
   scripts/setup.sh --demo
   ```
   Equivalente manual:
   ```bash
   cd backend && npm ci && npm run setup        # migrate + seed base (use -- --demo para demo)
   cd ../frontend && npm ci && npm run build
   ```
4. **Subir em desenvolvimento** (dois terminais):
   ```bash
   cd backend  && npm run dev     # http://localhost:4000
   cd frontend && npm run dev     # http://localhost:5173 (proxy para :4000)
   ```
5. Acesse **http://localhost:5173/login** com o administrador (`ADMIN_EMAIL` / `ADMIN_PASSWORD`).

Recriar o banco do zero (apaga todos os dados):
```bash
cd backend && npm run db:reset && npm run seed           # ambiente institucional (sem demo)
cd backend && npm run db:reset && npm run seed && npm run seed:demo   # com demonstração
```

---

## Ambiente demonstrativo

O seed demonstrativo é **separado** do seed base e só roda após o seed base:

```bash
cd backend && npm run seed:demo
```

Ele cria: 3 partidos, 1 legislatura, 9 vereadores com usuários e tablets (códigos de ativação
exibidos apenas na saída do comando), mesa diretora, 5 matérias e 1 sessão ordinária agendada com
pauta publicada (3 itens). Senha dos usuários demo: `Sigep@2026`.

Credenciais principais:

| Perfil | E-mail | Observação |
|---|---|---|
| Administrador | `admin@camara.local` | senha definida em `ADMIN_PASSWORD` (ex.: `Sigep@2026`) |
| Operador do Plenário | `operador@camara.local` | `Sigep@2026` |
| Vereadores | `vereador1@camara.local` … `vereador9@camara.local` | `Sigep@2026`; acesso somente pelo tablet |

**Ativar um tablet**: no painel, em *Dispositivos*, use “Vincular parlamentar”/“Gerar novo código”
ou consulte os códigos emitidos pelo `seed:demo`; depois abra `/tablet` no dispositivo (ou em uma
janela anônima/outro perfil do navegador), informe o código e entre com e-mail/senha do vereador.
O código de ativação e o segredo do dispositivo são armazenados apenas como hash.

Roteiro de operação: [`docs/OPERACAO.md`](docs/OPERACAO.md).

---

## Scripts operacionais

| Script | Função |
|---|---|
| `scripts/setup.sh [--demo]` | Verifica Node, cria `.env` se ausente, instala dependências, aplica migrations + seed base (`--demo` inclui demo) e gera o build do frontend. |
| `scripts/healthcheck.sh [--url URL]` | Verifica `GET /api/health`, conexão direta ao PostgreSQL, escrita no `STORAGE_DIR` e espaço em disco. Retorna código de saída 0/1. |
| `scripts/backup.sh [--dir DIR] [--retencao DIAS]` | Gera `sigep-backup-AAAAMMDD-HHMMSS.tar.gz` com `db.dump` (pg_dump custom), `storage.tar.gz`, `manifest.txt` e `SHA256SUMS`, com retenção padrão de 30 dias. |
| `scripts/restore.sh <backup.tar.gz> [--db-only\|--storage-only] [--yes]` | Confere checksums, recria o schema `public` e restaura `db.dump`; preserva o storage atual em `STORAGE_DIR.pre-restore-<timestamp>` antes de substituí-lo. |

Os scripts leem `backend/.env` (ou `SIGEP_ENV_FILE`). Em produção, os serviços systemd em `deploy/`
já os utilizam. Procedimento completo: [`docs/BACKUP.md`](docs/BACKUP.md).

---

## Testes

Suíte automatizada no backend (Vitest + Supertest + Socket.IO Client), com banco dedicado
`TEST_DB_NAME` (padrão `sigep_test`), recriado e populado no `globalSetup`:

```bash
cd backend && npm test
```

Cobertura atual: **7 arquivos, 54 testes** — autenticação/sessões/permissões/CSRF de cookie,
dispositivos e tablets, presença e quórum, abertura/encerramento de votação, votos duplicados e
concorrência (9 tablets simultâneos), apuração (simples, absoluta, qualificada, quórum específico,
abstenções, impedimentos, empates e desempate), votação secreta (sigilo no banco/API/painel/auditoria),
simbólica, em bloco, 2º turno, timer e encerramento automático, cancelamento, recuperação após
reinício, Socket.IO (salas, tempo real, reconexão e recuperação do telão), auditoria (cadeia de
hashes, adulteração e checkpoint), uploads validados por assinatura e relatórios (14 tipos,
JSON/CSV/XLSX/PDF).

Build do frontend:
```bash
cd frontend && npm run build
```

Detalhes e convenções: [`docs/TESTES.md`](docs/TESTES.md).

---

## Documentação

- [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) — componentes, fluxos, salas/eventos, decisões.
- [`docs/MODELO_DADOS.md`](docs/MODELO_DADOS.md) — tabelas, relacionamentos, triggers, migrations e seeds.
- [`docs/API.md`](docs/API.md) — autenticação, convenções, endpoints REST, eventos Socket.IO e erros.
- [`docs/INSTALACAO.md`](docs/INSTALACAO.md) — desenvolvimento e produção (PostgreSQL, systemd, Nginx, HTTPS).
- [`docs/OPERACAO.md`](docs/OPERACAO.md) — operação diária, ativação de tablets, votações, discursos, telão, relatórios.
- [`docs/SEGURANCA.md`](docs/SEGURANCA.md) — controles implementados e recomendações.
- [`docs/BACKUP.md`](docs/BACKUP.md) — backup, restauração e recuperação de desastre.
- [`docs/TESTES.md`](docs/TESTES.md) — suíte automatizada, cenários e roteiro de validação manual.
- [`docs/RENDER.md`](docs/RENDER.md) — teste rápido no Render (plano gratuito) com `render.yaml`.

---

## Implantação em produção

Artefatos incluídos em `deploy/`:

- `sigep-backend.service` — serviço systemd com usuário dedicado `sigep`, `EnvironmentFile=/etc/sigep/sigep.env`, hardening e `Restart=on-failure`.
- `sigep.env.example` — modelo de `/etc/sigep/sigep.env` (produção, HTTPS, TCP local).
- `nginx-sigep.conf` — HTTPS (TLS 1.2/1.3), redirecionamento 80→443, SPA estática, proxy para `/api/`, `/uploads/` e `/socket.io/` (WebSocket), `client_max_body_size 18m`.
- `sigep-backup.service` + `sigep-backup.timer` — backup diário às 02:30 para `/var/backups/sigep` (retenção padrão de 30 dias).

Passo a passo completo em [`docs/INSTALACAO.md`](docs/INSTALACAO.md#implantação-em-produção).

Funcionamento em rede local sem internet: após `npm run build`, o `frontend/dist` é estático e
pode ser servido pelo Nginx; o backend precisa apenas de PostgreSQL local e das fontes empacotadas
(Bootstrap Icons). Nada no runtime depende de CDNs externas.

### Teste rápido no Render (gratuito)

Para demonstração/teste, o repositório inclui `render.yaml` (Blueprint) e `.node-version`: um Web
Service free serve backend + frontend compilado na mesma origem, com PostgreSQL free e seed
demonstrativo aplicado no start. O passo a passo e as limitações do plano gratuito estão em
[`docs/RENDER.md`](docs/RENDER.md).

---

## Segurança em resumo

- Senhas com **Argon2id** (parâmetros OWASP; reduzidos apenas em testes); bloqueio de 5 tentativas por 5 minutos.
- **JWT de acesso** (15 min) mantido apenas em memória; **refresh rotativo** em cookie `HttpOnly` + `SameSite=Strict` + `Secure` (produção), `Path=/api/auth`, com hash no banco e detecção de reuso (revoga a família).
- Separação de papéis: usuário vereador **não acessa** o painel administrativo (`USE_O_TABLET`); tablet exige dispositivo ativo e credenciais do dispositivo.
- **CSRF**: o token de acesso não trafega em cookie e vai em `Authorization`; o cookie de refresh é restrito a `/api/auth`, `SameSite=Strict`, e a API aceita apenas origens da lista CORS.
- **XSS**: React escapa por padrão; CSP via Helmet (`script-src 'self'`), sem HTML cru; uploads servidos com `X-Content-Type-Options: nosniff` e CSP restritiva.
- **SQLi**: consultas parametrizadas (`$1`, `$2`…) em todos os serviços; nenhuma concatenação de entrada do usuário.
- **Uploads**: validação por assinatura binária (PNG/JPEG/WebP/PDF), limites de 3 MB (fotos) e 15 MB (documentos), nomes UUID.
- **Integridade**: trilha de auditoria com `hash_anterior` + `hash` SHA-256 e checkpoint; triggers que bloqueiam UPDATE/DELETE em tabelas de eventos/votos/matérias e protegem resultados; votação secreta em tabela separada sem vínculo com o votante.
- **PII**: CPF armazenado com hash para busca + criptografia autenticada (AES-256-GCM derivada de `PII_KEY`) e exibido mascarado; endpoint de CPF completo exige permissão específica.
- **Segredos**: `JWT_SECRET` (48 bytes hex) e `PII_KEY` (32 bytes hex) obrigatórios em produção; código de ativação e segredo de dispositivo somente em hash.

Checklist e recomendações (TLS, firewall, backup, rotação de segredos): [`docs/SEGURANCA.md`](docs/SEGURANCA.md).

---

## Licença e uso

Projeto desenvolvido para uso institucional em Câmaras Municipais. Ajuste a licença conforme a
política do órgão antes da publicação. Os dados de demonstração (`seed:demo`) são fictícios.
