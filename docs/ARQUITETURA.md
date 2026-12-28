# SIGEP — Arquitetura

## 1. Visão geral

O SIGEP é uma aplicação web institucional dividida em **backend** (API REST + Socket.IO, Node.js/Express/Sequelize/PostgreSQL) e **frontend** (SPA React/Vite), implantados atrás de Nginx com HTTPS. Toda regra de negócio, validação crítica, apuração e autorização vive no backend; o frontend apenas apresenta dados reais vindos da API e reage a eventos em tempo real.

```
+---------------------------------------------------------------+
|  Navegador                                                    |
|   /admin/*                    Painel administrativo           |
|   /tablet                     Tablet do vereador              |
|   /painel-plenario/:sessaoId  Telão do plenário (público)     |
|   /portal, /portal/sessoes/:id  Portal público                |
|   /login                      Acesso da equipe                |
+------------------------------+--------------------------------+
                               | HTTPS
+------------------------------v--------------------------------+
|  Nginx (TLS 1.2/1.3)                                          |
|   /            -> frontend/dist (SPA)                         |
|   /api/        -> 127.0.0.1:4000 (REST)                       |
|   /uploads/    -> 127.0.0.1:4000 (arquivos validados)         |
|   /socket.io/  -> 127.0.0.1:4000 (WebSocket, Upgrade)         |
+------------------------------+--------------------------------+
                               |
+------------------------------v--------------------------------+
|  Backend Node.js 20 (Express + Socket.IO)                     |
|   Rotas REST -> Middlewares (auth, permissão, validação Zod)  |
|              -> Serviços de negócio -> SQL parametrizado      |
|   Socket.IO  -> Salas por sessão/público/dispositivo/usuário  |
|   Migrations (Umzug) + Seeds (base / demo)                    |
+------------------+---------------------------+----------------+
                   |                           |
        +----------v----------+     +----------v----------+
        | PostgreSQL          |     | STORAGE_DIR         |
        | 48 tabelas +        |     |  uploads/           |
        | migrations/triggers |     |  logs/              |
        +---------------------+     +---------------------+
```

## 2. Backend

### 2.1 Estrutura

```
backend/src/
├── server.js        bootstrap HTTP + Socket.IO + shutdown gracioso + timer de votações
├── app.js           Express, Helmet/CSP, CORS, cookie-parser, rate limit, /uploads, /api/health
├── config/
│   ├── env.js       leitura/validação do ambiente (exige segredos fortes em produção)
│   ├── database.js  Sequelize (conexão/transações) + helpers q, q1, exec (SQL parametrizado)
│   ├── logger.js    log estruturado + logs_sistema
│   └── permissoes.js catálogo de 55 permissões e 7 perfis padrão
├── db/
│   ├── cli.js       migrate, migrate:undo, status, seed, seed:demo, reset, setup
│   ├── migrator.js  Umzug sobre Sequelize com tabela `migrations`
│   ├── migrations/  001..006 (SQL versionado em JS)
│   └── seeds/       base.js (institucional) e demo.js (demonstração)
├── middleware/
│   ├── auth.js      JWT, sessão de autenticação, dispositivo, exigirPermissao, exigirTablet
│   ├── validate.js  validação Zod (422)
│   └── error.js     mapeamento de erros (AppError, Zod, PostgreSQL) + log
├── routes/          auth, tablet, estrutura, acesso, sessao, materia, votacao, discurso,
│                    publico, painel, relatorios, admin, uploads
├── services/
│   ├── auth.service.js       login, refresh rotativo, logout, senha, bloqueio
│   ├── acesso.service.js     usuários, perfis, dispositivos/tablets
│   ├── estrutura.service.js  partidos, legislaturas, vereadores, mesa, comissões
│   ├── sessao.service.js     sessões, etapas, ata, estado, tela do telão
│   ├── presenca.service.js   presença (tablet e operador), saída/retorno
│   ├── quorum.service.js     cálculo de presença e quórum
│   ├── materia.service.js    matérias, autores, tramitações, documentos, pautas
│   ├── votacao.service.js    preparação, abertura, votos, encerramento, desempate, timer
│   ├── votacao.calculo.js    função pura de apuração (maiorias, empate, quórum)
│   ├── discurso.service.js   inscrições, cronômetro, pausa, apartes
│   ├── painel.service.js     painel público e de equipe (telão)
│   ├── relatorios.service.js 14 relatórios + exportação JSON/CSV/XLSX/PDF
│   ├── uploads.service.js    validação por assinatura binária e gravação
│   ├── auditoria.service.js  trilha encadeada + verificação de integridade
│   ├── config.service.js     configurações institucionais e do painel
│   └── notificacoes.service.js
├── realtime/        socket.js (autenticação de sockets e salas) e events.js (emissão)
└── utils/           cripto (AES-256-GCM para PII), CPF, erros, helpers
```

### 2.2 Decisões de implementação

- **Sequelize** é usado para conexão, pool, transações e migrations (Umzug). As consultas de negócio usam SQL parametrizado (`$1`, `$2`…) via `q`, `q1`, `exec` — não há concatenação de entrada do usuário.
- **Transações** garantem atomicidade em abertura/encerramento de votação, registro de voto, presença, discursos e alterações administrativas, sempre com `FOR UPDATE` onde há disputa (voto duplicado, encerramento concorrente, timer).
- **Erros** seguem o formato `{ "erro": { "codigo", "mensagem", "detalhes"? } }`. Códigos de status: 400 (validação/regra), 401 (autenticação), 403 (permissão/perfil), 404, 409 (conflito/estado), 413 (upload), 422 (schema Zod), 429 (rate limit), 500.
- **AppError** (`utils/errors.js`) padroniza os erros de negócio; `middleware/error.js` traduz erros do PostgreSQL (ex.: trigger append-only `55000` → 409/500 tratado) e registra falhas inesperadas em `logs_sistema`.
- **Tempo oficial** é sempre do servidor (`servidorEm` em `/auth/me`, `/health`, eventos e respostas). O frontend nunca decide prazos: apenas exibe `restanteSeg`/`expiraEm` recebidos.

### 2.3 Autenticação e sessões

1. `POST /api/auth/login` valida e-mail/senha (Argon2id), verifica bloqueio por tentativas, e:
   - Para equipe: recusa usuários somente-vereador (`403 USE_O_TABLET`).
   - Para tablet: exige `deviceId` + `deviceSecret` (HTTP ou body), dispositivo `ativo` e vinculado ao mesmo vereador do usuário.
   - Emite **access token JWT** curto (`JWT_EXPIRA_EM`, padrão 15 min) com payload `{ sub, sid, did?, typ: 'access' }`, retornado no corpo e mantido **somente em memória** no frontend.
   - Emite **refresh token** opaco em cookie `sigep_refresh` (`HttpOnly`, `SameSite=Strict`, `Secure` em produção, `Path=/api/auth`); apenas o hash SHA-256 fica em `sessoes_autenticacao`.
2. `POST /api/auth/refresh` rotaciona o refresh: revoga o token anterior e emite novo par. Se um refresh já revogado for apresentado, **toda a família** (sessão) é revogada. Para tablet, exige novamente as credenciais do dispositivo; para equipe, rejeita sessão de dispositivo.
3. `POST /api/auth/logout` revoga a sessão e limpa o cookie.
4. `GET /api/auth/me` devolve o usuário (com perfis, permissões efetivas, vínculo de vereador e dispositivo) e o `contextoServidor` (hora do servidor, modo demonstração, instituição).
5. `POST /api/auth/alterar-senha` troca a senha e revoga as demais sessões do usuário.
6. Rate limit específico nas rotas de autenticação; 5 falhas consecutivas bloqueiam o login por 5 minutos.
7. No frontend, `src/api/client.js` guarda o access token apenas em memória, anexa `Authorization: Bearer` e, em 401, chama `renovarSessao()` **single-flight** (uma única renovação compartilhada entre requisições concorrentes), repetindo a requisição original. Credenciais de tablet ficam em `localStorage` separado (`sigep.tablet.credenciais`).

### 2.4 Permissões

- 55 permissões em `config/permissoes.js`, agrupadas por módulo (dashboard, vereadores, partidos, legislaturas, mesa, usuários, perfis, sessões, presença, matérias, pauta, votações, discursos, dispositivos, painel, relatórios, auditoria, configurações, arquivos, notificações, tablet).
- 7 perfis padrão: Superadministrador (55), Administrador (54), Presidente (32), Operador do Plenário (29), Secretaria Legislativa (24), Vereador (1: `tablet.usar`), Cidadão (0).
- `authenticate` carrega usuário, perfis e permissões **do banco a cada requisição** (alterações de perfil valem imediatamente), verifica se a sessão de autenticação está ativa/não revogada e, quando o token é de tablet, se o dispositivo continua `ativo` e vinculado ao mesmo vereador.
- `exigirPermissao(...)` aceita uma ou mais permissões (lógica OU). Superadministrador tem acesso irrestrito.

### 2.5 Votação eletrônica

- **Preparação** (`votacoes.preparar`): título, matérias (uma ou várias em bloco), modalidade (`nominal` ou `simbolica`), `secreta`, turno (1 ou 2; 2º turno exige `votacaoOrigemId` encerrada de 1º turno), duração opcional (5–7200 s), regras:
  - `tipo_maioria`: `simples`, `absoluta`, `qualificada`;
  - `base_calculo`: `membros` (total de membros da legislatura), `presentes` ou `aptos`;
  - `fracao_numerador`/`fracao_denominador` (para qualificada), `votos_minimos`;
  - `permitir_abstencao`, `permitir_presidente`, `quorum_presenca` (mínimo de presentes para abrir), `desempate` (`rejeitar`, `aprovar`, `presidente`).
- **Abertura** (`votacoes.abrir`): exige sessão `em_andamento`; para modalidade nominal exige quórum de deliberação da sessão e, se configurado, `quorum_presenca` (senão `409 SEM_QUORUM_ESPECIFICO`); congela `total_membros_snapshot` e `quorum_presente_abertura`; grava snapshot e emite `votacao:aberta`.
- **Votos** (`POST /api/votacoes/:id/votos`, permissão `tablet.usar` + `exigirTablet`): aceita `sim`, `nao`, `abstencao` (e `ausente`/impedimento conforme regras). Valida sessão, vínculo, presença, impedimento, permissão de abstenção, turno e prazo. 
  - Nominal pública: voto em `votacao_votos`, único por `(votacao_id, vereador_id)`. Voto repetido **igual** é idempotente (`201`, `jaRegistrado: true`); diferente → `409 VOTO_JA_REGISTRADO`.
  - Secreta: voto gravado **sem vínculo com o votante** em `votos_sigilosos (id, votacao_id, voto)`; participação controlada por `votacao_participantes.votou_em`. Repetição sempre `409 VOTO_JA_REGISTRADO` com `{ votoSecreto: true }`. A API, o painel e os relatórios nunca expõem o voto individual secreto.
  - Simbólica: não recebe votos (`409 VOTACAO_SIMBOLICA_SEM_VOTO`); o resultado é declarado no encerramento (`resultadoManual`), obrigatório (`400 SIMBOLICA_NAO_SECRETA` se secreta).
- **Encerramento** (`votacoes.encerrar`, permissão `votacoes.encerrar`, ou automático por tempo/`duracao_seg` via timer do servidor com `motivo: tempo_esgotado`): calcula o resultado em `votacao.calculo.js` (`aprovada`, `rejeitada`, `empate`), grava `votacao_resultados` (com `hash_apuracao`), atualiza matérias/tramitações, registra auditoria e eventos, e emite `votacao:encerrada`. Empate com `desempate = 'presidente'` fica `empate` até `POST /api/votacoes/:id/desempate` (`votacoes.desempate`), que então conclui.
- **Cancelamento** (`votacoes.cancelar`) só é permitido sem votos registrados.
- **Impedimentos** (`POST /api/votacoes/:id/impedimentos`, permissão `votacoes.impedir`): marca um vereador como impedido na votação (com motivo), bloqueando seu voto.
- O cálculo é uma função pura e testada isoladamente (`votacao.calculo.js`) e integrada no serviço.

### 2.6 Presença e quórum

- Pelo **tablet** (`POST /api/tablet/sessoes/:sessaoId/presenca`, `/saida`, `/retorno`): exige sessão `em_andamento` e vínculo do vereador à sessão; registra `sessao_presencas` e eventos em `sessao_presenca_eventos`.
- Pelo **operador** (`POST /api/sessoes/:id/presenca`, permissão `presenca.gerenciar`): permite ações excepcionais com **justificativa obrigatória** e auditoria. Tabela `sessao_participantes` guarda snapshot (`nome_parlamentar`, `foto_url`, `partido_cor`) no momento da abertura.
- `quorum.service.js` calcula presentes, ausentes, justificados, licenciados, saídas temporárias, quórum de abertura e de deliberação (configurados em `configuracoes` e/ou por sessão). O quórum de abertura **não impede** iniciar a sessão; é exigido na abertura de deliberação/votação.

### 2.7 Discursos e apartes

- Inscrições em fila (`discurso_inscricoes`) com tipo de pronunciamento (`tipos_discursos`, tempos padrão/máximo), reordenação, remoção.
- Início/pausa/retomada/encerramento com **cronômetro oficial no servidor**: `discursos` guarda `iniciado_em`, `restante_seg`/pausas e eventos; o cliente calcula exibição a partir de `servidorEm`/`restanteSeg`.
- Alertas de 60 s e 30 s emitidos pelo servidor (`discurso:alerta`).
- Apartes (`discurso_apartes`): o vereador solicita pelo tablet (`POST /api/tablet/discursos/:id/apartes`) ou operador registra; a resposta (`POST /api/discursos/apartes/:id/responder` ou rota do tablet) autoriza/nega. Ao autorizar, a fala principal é pausada automaticamente e inicia o aparte; ao encerrar, a fala retoma. Notificações são geradas para os envolvidos.

### 2.8 Tempo real (Socket.IO)

- Conexão autenticada pelo mesmo JWT de acesso (`handshake.auth.token` ou cabeçalho `Authorization`) com validação de sessão de autenticação ativa, usuário ativo e dispositivo ativo/vinculado. Sem token, a conexão é pública e só pode entrar em salas públicas.
- Salas:
  - `publico:sessao:{sessaoId}` — telão, portal e cidadãos (apenas dados públicos);
  - `sessao:{sessaoId}` — equipe autenticada com permissão (`sessoes.ver`, `sessoes.operar`, `painel.ver` ou superadmin); tablet só entra na sessão da qual participa;
  - `dispositivo:{dispositivoId}` — tablets;
  - `usuario:{usuarioId}` — notificações individuais;
  - `staff` — equipe;
  - `publico:global` — configurações públicas do portal.
- Cliente emite `entrar:publico`, `entrar:sessao`, `sair:sala`, `ping`. Servidor emite eventos como `servidor:ola`, `sessao:aberta/atualizada/suspensa/retomada/encerrada/excluida`, `etapa:alterada`, `pauta:atualizada`, `presenca:registrada`, `quorum:atualizado`, `votacoes:atualizada`, `votacao:aberta/voto/tempo/encerrada/cancelada/desempate`, `discurso:inscricao/iniciado/pausado/retomado/tempo/alerta/encerrado/atualizado`, `aparte:solicitado/respondido/autorizado/encerrado`, `ocorrencia:registrada`, `telao:tela` e notificações.
- **Reconexão**: `SocketContext` reconecta com backoff e, ao reconectar (evento `connect`), o telão/painel e o tablet refazem `GET /api/painel/:sessaoId` / `GET /api/tablet/contexto` para **recuperar o estado oficial**, garantindo que uma queda de rede ou reinício do backend não deixe a tela defasada. O servidor não mantém estado crítico em memória: tudo é reconstruído do PostgreSQL.

### 2.9 Telão e portal

- `GET /api/publico/portal` — sessão em destaque, próximas e realizadas (dados públicos).
- `GET /api/publico/sessoes/:id/painel` — estado do telão público (sessão, etapa, quórum, pauta, votação em aberto/resultado com hash, discurso em curso com tempo, aparte).
- `GET /api/painel/:sessaoId` — estado completo para a equipe (inclui dados internos permitidos).
- Tela do telão: derivada automaticamente pela regra `votação aberta > resultado recente > discurso > pauta/etapa` ou fixada manualmente via `PUT /api/sessoes/:id/tela` (`TELAS_TELAO = auto, sessao, pauta, quorum, votacao, resultado, discurso`; erro `400 TELA_INVALIDA`). A fixação é auditada e emitida em `telao:tela`.
- `recharts` é usado nos gráficos do dashboard; o telão é projetado para leitura em tela grande com dados públicos (sem CPF, e-mail ou voto secreto individual).

### 2.10 Relatórios

- 14 tipos em `CATALOGO_RELATORIOS`: `presenca`, `votacao_nominal`, `votacao_secreta`, `resultado_materia`, `pauta`, `sessoes_realizadas`, `producao_legislativa`, `vereadores`, `frequencia`, `discursos`, `apartes`, `dispositivos`, `auditoria`, `ocorrencias_logs`.
- `GET /api/relatorios/:tipo?formato=json|csv|xlsx|pdf&download=1` com filtros (`dataInicio`, `dataFim`, `sessaoId`, `legislaturaId`, `vereadorId`, `partidoId`, `situacao`, `votacaoId`, `materiaId`, `ano`, `tipoMateriaId`, `usuarioId`, `modulo`, `entidade`, `texto`, `statusPauta`).
- Consulta em JSON exige `relatorios.ver`; qualquer exportação exige `relatorios.exportar` e é auditada em `relatorio.exportado`. `formato=json&download=1` gera anexo JSON. XLSX/PDF são gerados no backend com bibliotecas locais (sem serviço externo).

### 2.11 Uploads

- `POST /api/uploads/foto` (campo `foto`, permissão `arquivos.enviar`, limite 3 MB) e `POST /api/materias/:id/documentos` (campo `arquivo`, `titulo`, `tipo`, permissão `materias.editar`, limite 15 MB).
- Conteúdo validado por **assinatura binária** (PNG, JPEG, WebP, PDF), não apenas extensão/MIME declarado; nomes aleatórios UUID em `STORAGE_DIR/uploads`; erros `ARQUIVO_NAO_PERMITIDO`, `MIMETYPE_NAO_PERMITIDO`, `ARQUIVO_MUITO_GRANDE`.
- Servidos em `/uploads` com `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin` e `Content-Security-Policy: default-src 'none'; sandbox`.

### 2.12 Auditoria

- `auditoria.service.js` registra ações sensíveis em `auditoria` com `hash_anterior` e `hash` (SHA-256 sobre os campos do registro + hash anterior) formando uma cadeia. Registros incluem usuário (quando houver), ação, módulo, entidade, descrição, dados (JSON), IP, user-agent, dispositivo e sessão.
- Checkpoints em `auditoria_integridade` (ID, total, hash) permitem verificação eficiente e detecção de truncamento/remoção.
- Triggers PostgreSQL (`004_integridade_triggers.js`) tornam `auditoria`, `votacao_eventos`, `votacao_votos`, `votos_sigilosos`, `discurso_eventos`, `sessao_eventos`, `sessao_presenca_eventos`, `materias_tramitacoes` **append-only** (UPDATE/DELETE/TRUNCATE bloqueados com erro `55000`), protegem `votacao_resultados` e impedem exclusão/truncamento da auditoria.
- `GET /api/auditoria/verificar` recalcula a cadeia e retorna `ok`, totais, último ID/hash e checkpoint; divergências são registradas em `logs_sistema`.

### 2.13 Configurações e notificações

- `configuracoes` (chave/valor JSON) guarda identidade institucional, regras padrão de quórum e votação, tempos de discurso, segurança (tentativas, duração de sessão), integração e backup; `configuracoes_painel` guarda aparência do telão/portal (cores, layout, tempo de exibição de resultado etc. — `CAMPOS_PAINEL` em `config.service.js`).
- `PUT /api/configuracoes` aplica apenas os campos alterados e registra auditoria com a lista real de alterações (sem alteração → `Nenhuma alteração detectada.`).
- `notificacoes`: avisos por usuário (novo aparte, sessão, votação etc.) com leitura individual (`POST /api/notificacoes/:id/lida`) ou em massa (`POST /api/notificacoes/marcar-todas-lidas`), entregues também em tempo real na sala `usuario:{id}`.

## 3. Frontend

```
frontend/src/
├── main.jsx, App.jsx        Bootstrap do app, rotas (React Router), providers
├── api/client.js            Axios, token em memória, refresh single-flight, credenciais de tablet
├── contexts/
│   ├── AuthContext.jsx      sessão, usuário, permissões, renovarSessao()
│   └── SocketContext.jsx    Socket.IO autenticado, reconexão, assinatura de eventos
├── components/              Layout, UI (componentes reutilizáveis), Comuns,
│                            GestaoVotacoes, GestaoDiscursos
├── pages/
│   ├── Login.jsx, NotFound
│   ├── admin/               Dashboard, Sessoes, OperacaoSessao, Votacoes, Discursos, Vereadores,
│   │                        Estrutura, Materias, MateriaDetalhe, Usuarios, Perfis, Dispositivos,
│   │                        Relatorios, Auditoria, Configuracoes, Notificacoes
│   ├── tablet/Tablet.jsx    Ativação, login parlamentar, presença, votação, discursos/apartes
│   ├── telao/Telao.jsx      Telão do plenário (/painel-plenario/:sessaoId)
│   └── portal/              Portal.jsx e PortalSessao.jsx
├── hooks/, utils/format.js
└── styles.css               Tema institucional, Bootstrap Icons (bi-*), estilos do telão
```

- **Rotas**: `/` → redireciona para `/login` (acesso restrito); `/login`; `/tablet`; `/painel-plenario/:sessaoId`; `/portal`; `/portal/sessoes/:id`; `/admin/*` protegido por `RotaAdmin` (exige sessão administrativa; usuário só-vereador é redirecionado ao tablet).
- **Stack**: React 18, React Bootstrap + Bootstrap Icons, React Router 6, Axios, Socket.IO Client, Recharts. Sem `react-helmet-async` e sem `lucide-react`; ícones exclusivamente `bi-*`.
- **Build**: Vite gera `frontend/dist` estático. Em desenvolvimento, `vite.config.js` faz proxy de `/api`, `/uploads` e `/socket.io` para `http://localhost:4000`.
- **Estado**: dados oficiais sempre vêm da API; atualizações em tempo real apenas disparam refetch/atualização de estado. Componentes com tratamento explícito de carregamento, erro e vazio.

## 4. Fluxos principais

1. **Sessão**: criar/agendar → (pauta publicada) → iniciar → registro de presença (tablet/operador) → etapas → votações/discursos → encerrar (ata automática editável) → relatórios/auditoria.
2. **Voto**: tablet consulta `/api/tablet/contexto` → envia voto → backend valida e persiste → emite `votacao:voto` (nominal público; secreto apenas contagem) → telão e painel atualizam → encerramento (manual ou timer) → resultado com hash → `votacao:encerrada` → matéria atualizada.
3. **Discurso/aparte**: inscrição → iniciar (cronômetro no servidor) → alertas → solicitação de aparte pelo tablet → operador/tablet autoriza → fala pausa, aparte inicia → encerra aparte → fala retoma → encerrar discurso.
4. **Recuperação**: ao recarregar, reconectar ou reiniciar o backend, cada tela reconsulta o endpoint de estado (painel/telão/tablet) e retoma a exibição a partir do PostgreSQL.

## 5. Funcionamento em rede local / sem internet

- Nenhum recurso em CDN: Bootstrap, Bootstrap Icons, fontes e scripts são empacotados no build.
- Em produção, Nginx serve o build estático e faz proxy para o backend local; o PostgreSQL fica no mesmo servidor/rede local.
- Tablets acessam via Wi-Fi local o endereço HTTPS do servidor (certificado interno ou Let's Encrypt quando houver internet). O `manifest`/código de ativação são gerados localmente.
- Backups e relatórios são gerados localmente (bibliotecas empacotadas).

## 6. Decisões e limites conhecidos

- O backend depende de PostgreSQL; não há modo offline do servidor. Quedas de rede dos clientes são absorvidas por refresh da sessão, retry single-flight e reconexão do Socket.IO com ressincronização por API.
- O certificado HTTPS é responsabilidade da implantação (Nginx); em rede local, recomenda-se CA interna distribuída nos dispositivos para evitar avisos.
- A votação secreta garante sigilo lógico no banco (voto sem vínculo com o votante) e nas APIs/relatórios; a integridade do registro é garantida por triggers e hash de apuração.
