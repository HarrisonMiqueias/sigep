# SIGEP — API REST e Tempo Real

Base: `${APP_URL}/api` (em desenvolvimento `http://localhost:4000/api`, com proxy Vite em `http://localhost:5173/api`).

## 1. Convenções

- **Formato**: JSON (`Content-Type: application/json`); uploads usam `multipart/form-data`.
- **Autenticação**: cabeçalho `Authorization: Bearer <accessToken>` em todas as rotas `●auth`.
- **Erros**: sempre `{ "erro": { "codigo": "CODIGO_SNAKE", "mensagem": "...", "detalhes"?: ... } }`.
- **Status comuns**: `200/201/204` sucesso; `400` regra/validação de negócio; `401` não autenticado/token inválido; `403` sem permissão ou perfil inadequado; `404` não encontrado; `409` conflito/estado incompatível; `413` arquivo grande; `422` validação Zod; `429` muitas requisições; `500` erro interno.
- **Listas paginadas** retornam `{ itens, total, pagina, limite, totalPaginas }`; listas simples `{ itens }`.
- **Permissões**: anotações como `perm: x` indicam a permissão exigida (aceita qualquer uma da lista OU). Superadministrador ignora a verificação.
- **Datas**: ISO 8601 UTC; o relógio oficial é o do servidor (`servidorEm`).

## 2. Autenticação — `/api/auth`

| Método | Rota | Acesso | Descrição |
|---|---|---|---|
| POST | `/login` | público (rate limit) | Body `{ email, senha, deviceId?, deviceSecret? }`. Equipe: sem dispositivo. Tablet: exige `deviceId`+`deviceSecret` (ou headers `X-Device-Id`/`X-Device-Secret`). Retorna `{ accessToken, refreshExpiraEm, usuario }` e define cookie `sigep_refresh` (`HttpOnly; SameSite=Strict; Path=/api/auth`). `usuario` = `{ id, nome, email, ativo, deveTrocarSenha, perfis, superadmin, permissoes, vereador, dispositivo }`; `dispositivo` = `{ id, nome, situacao, vereador_id }` ou `null`. Erros: `USE_O_TABLET` (403 usuário só-vereador no login de equipe), `DISPOSITIVO_NAO_INFORMADO`, `DISPOSITIVO_INVALIDO`, `DISPOSITIVO_BLOQUEADO`, `DISPOSITIVO_NAO_ATIVADO`, `DISPOSITIVO_SEM_VEREADOR`, `CREDENCIAIS_INVALIDAS` (401), bloqueio temporário após 5 falhas (429/423 conforme mensagem). |
| POST | `/refresh` | cookie `sigep_refresh` | Rotaciona o refresh e emite novo access token. Tablet: exige `deviceId`/`deviceSecret` no body ou headers. Retorna `{ accessToken, refreshExpiraEm }` (e dados do usuário quando aplicável). Reuso de refresh revogado → 401 e revoga a família. |
| POST | `/logout` | `●auth` | Revoga a sessão atual e limpa o cookie. |
| GET | `/me` | `●auth` | Retorna `{ usuario, contextoServidor: { servidorEm, modoDemonstracao, instituicao: { nome, sigla } } }`. |
| POST | `/alterar-senha` | `●auth` | Body `{ senhaAtual, novaSenha }` (política de senha forte). Revoga as demais sessões do usuário. |

## 3. Tablets — `/api/tablet` (JWT de dispositivo + permissão `tablet.usar`)

Todas exigem `exigirTablet` (token emitido com `did` e dispositivo ativo vinculado ao vereador).

| Método | Rota | Descrição |
|---|---|---|
| GET | `/contexto` | Estado completo para o tablet: sessão ativa, presença própria, quórum, votação aberta e situação do próprio voto, pronunciamentos/inscrições. |
| POST | `/sessoes/:sessaoId/presenca` | Registra presença (check-in) do parlamentar. |
| POST | `/sessoes/:sessaoId/saida` | Saída temporária. |
| POST | `/sessoes/:sessaoId/retorno` | Retorno à sessão. |
| POST | `/discursos/inscricoes` | Inscreve-se para falar (tipo, tempo solicitado). |
| POST | `/discursos/:id/apartes` | Solicita aparte no discurso em curso. |
| POST | `/discursos/apartes/:id/responder` | Responde a solicitação de aparte recebida (quando aplicável). |

## 4. Dispositivos e acesso administrativo (rotas em `/api`)

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| POST | `/dispositivos/ativar` | público | Ativa um tablet pendente. Body `{ codigoAtivacao, deviceSecret, versaoApp? }` (`deviceSecret` 32–256 caracteres). Retorna `{ deviceId, dispositivo }`. Erros: `CODIGO_OBRIGATORIO`, `SEGREDO_INVALIDO`, `CODIGO_INVALIDO`, `CODIGO_EXPIRADO`, `DISPOSITIVO_SEM_VEREADOR`. |
| GET | `/dispositivos` | `dispositivos.ver`/`dispositivos.gerenciar`/`sessoes.operar` | Lista `{ itens }` com `tem_codigo_pendente`. |
| GET | `/dispositivos/:id` | `dispositivos.ver`/`dispositivos.gerenciar` | Detalhe. |
| POST | `/dispositivos` | `dispositivos.gerenciar` | Cria tablet pendente. Retorna `{ dispositivo, codigoAtivacao }`. |
| PUT | `/dispositivos/:id` | `dispositivos.gerenciar` | Edita dados do tablet. |
| POST | `/dispositivos/:id/vincular` | `dispositivos.gerenciar` | Body `{ vereadorId }`. Vincula (ou revincula) tablet pendente e gera novo código. Retorna `{ dispositivo, codigoAtivacao }`. Erros: `DISVINCULE_PRIMEIRO`, `VEREADOR_OBRIGATORIO`, `VEREADOR_JA_POSSUI_DISPOSITIVO`. |
| POST | `/dispositivos/:id/regenerar-codigo` | `dispositivos.gerenciar` | Gera novo código para tablet pendente **com vereador vinculado**. Retorna `{ dispositivo, codigoAtivacao }`. Erros: `DISPOSITIVO_JA_ATIVADO`, `SEM_VEREADOR` (é necessário vincular antes). |
| POST | `/dispositivos/:id/bloquear` | `dispositivos.gerenciar` | Bloqueia tablet ativo e revoga suas sessões. |
| POST | `/dispositivos/:id/desbloquear` | `dispositivos.gerenciar` | Desbloqueia tablet. |
| POST | `/dispositivos/:id/desvincular` | `dispositivos.gerenciar` | Desvincula o parlamentar, revoga sessões e deixa o tablet pendente sem código. |
| DELETE | `/dispositivos/:id` | `dispositivos.gerenciar` | Exclui logicamente. |
| GET | `/permissoes` | `●auth` | Catálogo de permissões `{ itens }`. |
| GET | `/perfis` | `perfis.ver`/`usuarios.ver` | Lista perfis com permissões e contagem de usuários. |
| GET | `/perfis/:id` | `perfis.ver`/`usuarios.ver` | Detalhe do perfil com permissões. |
| POST | `/perfis` | `perfis.gerenciar` | Cria perfil com permissões. |
| PUT | `/perfis/:id` | `perfis.gerenciar` | Atualiza perfil/permissões. |
| DELETE | `/perfis/:id` | `perfis.gerenciar` | Exclui perfil não-sistema e sem usuários. |
| GET | `/usuarios` | `usuarios.ver` | Lista paginada de usuários. |
| GET | `/usuarios/:id` | `usuarios.ver` | Detalhe. |
| POST | `/usuarios` | `usuarios.gerenciar` | Cria usuário (perfis, vínculo de vereador opcional). |
| PUT | `/usuarios/:id` | `usuarios.gerenciar` | Atualiza dados/perfis/situação. |
| POST | `/usuarios/:id/redefinir-senha` | `usuarios.gerenciar` | Redefine senha (gera senha temporária ou define nova) e revoga sessões. |
| DELETE | `/usuarios/:id` | `usuarios.gerenciar` | Exclui/inativa usuário. |

> Os códigos de ativação e segredos nunca são retornados em listagens; apenas o hash é armazenado. O código é exibido uma única vez na resposta da criação/vínculo/regeneração.

## 5. Estrutura parlamentar (em `/api`)

| Método | Rota | Permissão |
|---|---|---|
| GET/POST/PUT/DELETE | `/partidos`, `/partidos/:id` | `partidos.ver` / `partidos.gerenciar` |
| GET/POST/PUT/DELETE | `/legislaturas`, `/legislaturas/:id` | `legislaturas.ver` / `legislaturas.gerenciar` |
| GET | `/vereadores`, `/vereadores/:id` | `vereadores.ver` (ou `sessoes.ver`/`discursos.ver`/`painel.ver`) |
| GET | `/vereadores/:id/cpf` | `vereadores.ver_cpf` (retorna CPF completo, auditado) |
| POST/PUT/DELETE | `/vereadores`, `/vereadores/:id` | `vereadores.criar` / `vereadores.editar` / `vereadores.excluir` |
| POST | `/vereadores/:id/vinculos` | `vereadores.editar` (partido, legislatura, vaga, situação) |
| POST | `/vinculos/:id/encerrar` | `vereadores.editar` |
| GET/POST/PUT/DELETE | `/mesa-diretora`, `/mesa-diretora/:id` | `mesa.ver` / `mesa.gerenciar` |
| GET/POST/PUT/DELETE | `/comissoes`, `/comissoes/:id` | `comissoes.ver` / `comissoes.gerenciar` |
| GET/POST/PUT/DELETE | `/tipos-sessoes`, `/tipos-materias`, `/tipos-discursos` (e `/:id`) | `…ver` / `…gerenciar` (configuradas em `estrutura.routes.js`) |

## 6. Sessões e presença — `/api/sessoes`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/` | `sessoes.ver`/`painel.ver` | Lista paginada/filtrada de sessões. |
| POST | `/` | `sessoes.criar` | Cria sessão (tipo, legislatura, número, ano, data/hora, local, quóruns, título/descrição). |
| GET | `/:id` | `sessoes.ver`/`painel.ver`/`presenca.gerenciar` | Detalhe. |
| GET | `/:id/estado` | `sessoes.ver`/`sessoes.operar`/`painel.ver`/`presenca.gerenciar`/`votacoes.ver`/`discursos.ver` | Estado completo de operação (sessão, etapas, presença, quórum, pauta, votações, discursos, ocorrências). |
| PUT | `/:id` | `sessoes.editar` | Edita sessão agendada. |
| PUT | `/:id/ata` | `sessoes.editar`/`sessoes.operar` | Salva texto da ata (gerada automaticamente ao encerrar, editável). |
| DELETE | `/:id` | `sessoes.excluir` | Exclui sessão sem movimentação. |
| POST | `/:id/iniciar` | `sessoes.iniciar` | Inicia a sessão (não bloqueia por falta de quórum), cria participantes/snapshot e etapa inicial. |
| POST | `/:id/suspender` | `sessoes.suspender` | Suspende. |
| POST | `/:id/retomar` | `sessoes.retomar` | Retoma sessão suspensa. |
| POST | `/:id/encerrar` | `sessoes.encerrar` | Encerra (encerra votações/discursos em andamento) e gera ata. |
| POST | `/:id/cancelar` | `sessoes.cancelar` | Cancela sessão. |
| POST | `/:id/etapa` | `sessoes.operar` | Body `{ chave }` (etapa da sessão). |
| GET | `/:id/etapas` | `sessoes.ver`/`painel.ver` | Lista etapas. |
| PUT | `/:id/tela` | `sessoes.operar`/`painel.configurar` | Body `{ tela }` em `auto`, `sessao`, `pauta`, `quorum`, `votacao`, `resultado`, `discurso`; `400 TELA_INVALIDA` se inválida. Emite `telao:tela`. |
| GET | `/:id/ocorrencias` | `sessoes.ver`/`sessoes.operar` | Lista ocorrências. |
| POST | `/:id/ocorrencias` | `sessoes.operar` | Registra ocorrência. |
| GET | `/:id/presencas` | `presenca.gerenciar`/`sessoes.ver`/`sessoes.operar` | Lista presenças e eventos. |
| POST | `/:id/presenca` | `presenca.gerenciar` | Ação excepcional do operador: `{ vereadorId, situacao, justificativa }` (justificativa obrigatória), auditada. |

## 7. Matérias, documentos e pautas (em `/api`)

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/materias` | `materias.ver`/`sessoes.ver`/`pauta.editar` | Lista paginada com filtros. |
| POST | `/materias` | `materias.criar` | Cria matéria. |
| GET | `/materias/:id` | `materias.ver`/`pauta.editar`/`votacoes.ver` | Detalhe (autores, tramitações, documentos, pautas/votações). |
| PUT | `/materias/:id` | `materias.editar` | Atualiza. |
| DELETE | `/materias/:id` | `materias.excluir` | Exclui sem movimentação. |
| POST | `/materias/:id/autores` | `materias.editar` | Adiciona autor. |
| DELETE | `/materias/:id/autores/:autorId` | `materias.editar` | Remove autor. |
| POST | `/materias/:id/tramitacoes` | `materias.editar` | Registra tramitação (append-only). |
| POST | `/materias/:id/documentos` | `materias.editar` | Upload `multipart` campo `arquivo` + `titulo`, `tipo`; 15 MB; valida assinatura; retorna documento. |
| DELETE | `/materias/:id/documentos/:documentoId` | `materias.editar` | Remove documento. |
| GET | `/pautas/:id` | `sessoes.ver`/`pauta.editar`/`votacoes.preparar`/`painel.ver` | Detalhe da pauta com itens. |
| POST | `/pautas/:id/itens` | `pauta.editar` | Adiciona matéria à pauta. |
| PUT | `/pautas/:id/itens/:itemId` | `pauta.editar` | Edita item (observação etc.). |
| DELETE | `/pautas/:id/itens/:itemId` | `pauta.editar` | Remove item. |
| PUT | `/pautas/:id/reordenar` | `pauta.editar` | Reordena itens. |
| POST | `/pautas/:id/publicar` | `pauta.publicar` | Publica pauta (disponível no portal/telão). |

## 8. Votações — `/api/votacoes`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/` | `votacoes.ver`/`sessoes.ver`/`painel.ver` | Lista votações (filtro por sessão/status). |
| POST | `/` | `votacoes.preparar` | Cria votação preparada. Body: `{ sessaoId, titulo, materiaIds: [...], modalidade?: 'nominal'\|'simbolica', secreta?, emBloco?, turno?: 1\|2, votacaoOrigemId?, duracaoSeg?: 5..7200, observacao?, regras?: { tipoMaioria: 'simples'\|'absoluta'\|'qualificada', baseCalculo: 'membros'\|'presentes'\|'aptos', fracaoNumerador?, fracaoDenominador?, votosMinimos?, permitirAbstencao?, quorumPresenca?: número\|null, permitirPresidente?, desempate?: 'rejeitar'\|'aprovar'\|'presidente', descricao? } }`. Retorna a votação criada. |
| GET | `/:id` | `votacoes.ver`/`sessoes.ver`/`painel.ver` | Detalhe: regras, matérias, placar, resultados, hash, votos (nominais ou somente totais se secreta), participantes, eventos. |
| PUT | `/:id` | `votacoes.preparar` | Atualiza preparação (apenas `status = preparada`). |
| POST | `/:id/impedimentos` | `votacoes.impedir` | Body `{ vereadorId, impedido, motivo }`. |
| POST | `/:id/abrir` | `votacoes.abrir` | Abre a votação (valida sessão em andamento, quórum de deliberação e `quorumPresenca`). Erros: `SEM_QUORUM_DELIBERACAO`, `SEM_QUORUM_ESPECIFICO`. |
| POST | `/:id/votos` | `tablet.usar` + `exigirTablet` | Body `{ voto: 'sim'\|'nao'\|'abstencao' }`. Respostas: `201` voto registrado (ou `jaRegistrado: true` se idêntico no nominal); `409 VOTO_JA_REGISTRADO` (divergente; em secreta sempre, com `{ votoSecreto: true }`); `409 VOTACAO_SIMBOLICA_SEM_VOTO`; `400 SIMBOLICA_NAO_SECRETA`; demais regras (`VOTACAO_ENCERRADA`, `VOTACAO_NAO_ABERTA`, `ABSTENCAO_NAO_PERMITIDA`, `VEREADOR_IMPEDIDO`, `SEM_PRESENCA`, `TEMPO_ESGOTADO`...). |
| POST | `/:id/encerrar` | `votacoes.encerrar` | Body `{ resultadoManual?, motivo? }` (obrigatório para simbólica). Calcula resultado, grava `votacao_resultados` com `hashApuracao`, atualiza matéria, audita e emite `votacao:encerrada`. |
| POST | `/:id/cancelar` | `votacoes.cancelar` | Cancela somente sem votos. |
| POST | `/:id/desempate` | `votacoes.desempate` | Body `{ voto: 'sim'\|'nao' }` (voto do Presidente) quando resultado = `empate` e `desempate = 'presidente'`. |

## 9. Discursos — `/api/discursos`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/` | `discursos.ver` | Estado de discursos (em curso, fila, apartes). |
| POST | `/inscricoes` | `discursos.operar` | Inscreve orador `{ sessaoId, vereadorId, tipoDiscursoId, tempoSolicitadoSeg? }`. |
| PUT | `/inscricoes/reordenar` | `discursos.operar` | Reordena a fila. |
| DELETE | `/inscricoes/:id` | `discursos.operar` | Remove inscrição. |
| POST | `/iniciar` | `discursos.operar` | Inicia pronunciamento (da fila ou avulso). |
| POST | `/:id/pausar` | `discursos.operar` | Pausa. |
| POST | `/:id/retomar` | `discursos.operar` | Retoma. |
| POST | `/:id/tempo` | `discursos.operar` | Ajusta tempo (acréscimo/redução). |
| POST | `/:id/encerrar` | `discursos.operar` | Encerra pronúncia. |
| POST | `/:id/apartes` | `discursos.operar` (ou tablet) | Registra solicitação de aparte. |
| POST | `/apartes/:id/responder` | `discursos.operar` (ou tablet) | Autoriza/nega aparte `{ autorizar, motivo? }`. |
| POST | `/apartes/:id/encerrar` | `discursos.operar` | Encerra aparte em curso e retoma a fala principal. |

## 10. Administração — em `/api`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/dashboard` | `dashboard.ver` | Indicadores reais para o dashboard (totais, séries). |
| GET | `/auditoria` | `auditoria.ver` | Lista paginada/filtrada da trilha. |
| GET | `/auditoria/verificar` | `auditoria.ver` | Verifica a cadeia de hashes e checkpoint; retorna `{ ok, motivo, mensagem, total, ultimoId, ultimoHash, checkpoint, conferidoEm }`. Divergência registrada em `logs_sistema`. |
| GET | `/configuracoes` | `configuracoes.ver`/`configuracoes.editar` | Configurações institucionais, de painel e regras padrão. |
| PUT | `/configuracoes` | `configuracoes.editar` | Atualiza somente campos alterados; audita as alterações reais. |
| GET | `/notificacoes` | `●auth` | Notificações do usuário. |
| POST | `/notificacoes` | `notificacoes.usar` | Cria notificação (destinatário(s), título, mensagem...). |
| POST | `/notificacoes/:id/lida` | `●auth` | Marca uma notificação como lida. |
| POST | `/notificacoes/marcar-todas-lidas` | `●auth` | Marca todas como lidas. |

## 11. Uploads — `/api/uploads`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| POST | `/foto` | `arquivos.enviar` | Upload `multipart` campo `foto` (PNG/JPEG/WebP, ≤ 3 MB). Retorna `{ url, mime, tamanho }`. Erros: `ARQUIVO_NAO_PERMITIDO`, `MIMETYPE_NAO_PERMITIDO`, `ARQUIVO_MUITO_GRANDE`. |

Os arquivos ficam em `STORAGE_DIR/uploads` (nomes UUID) e são servidos em `/uploads/<arquivo>` com `nosniff` e CSP sandbox.

## 12. Relatórios — `/api/relatorios`

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/catalogo` | `relatorios.ver` | `{ itens: [{ tipo, nome, descricao, ... }] }` — 14 relatórios. |
| GET | `/:tipo` | `relatorios.ver` | Query: `formato=json\|csv\|xlsx\|pdf` (padrão `json`), `download=1` e filtros (`dataInicio`, `dataFim`, `sessaoId`, `legislaturaId`, `vereadorId`, `partidoId`, `situacao`, `votacaoId`, `materiaId`, `ano`, `tipoMateriaId`, `usuarioId`, `modulo`, `entidade`, `texto`, `statusPauta`). JSON retorna `{ tipo, nome, descricao, titulo, geradoEm, periodo, filtros, instituicao, colunas, linhas, totalLinhas, resumo? }`. Exportações (CSV/XLSX/PDF/JSON download) exigem `relatorios.exportar`, retornam o arquivo com `Content-Disposition` e são auditadas (`relatorio.exportado`). |

Tipos disponíveis: `presenca`, `votacao_nominal`, `votacao_secreta`, `resultado_materia`, `pauta`, `sessoes_realizadas`, `producao_legislativa`, `vereadores`, `frequencia`, `discursos`, `apartes`, `dispositivos`, `auditoria`, `ocorrencias_logs`.

## 13. Painel e portal (público)

| Método | Rota | Autenticação | Descrição |
|---|---|---|---|
| GET | `/publico/portal` | pública | Sessão em destaque, próximas e realizadas, instituição. |
| GET | `/publico/sessoes/:id/painel` | pública | Estado público do telão para a sessão (sessão, etapa, quórum, pauta, votação aberta/resultado, discurso/aparte). |
| GET | `/publico/sessoes/:id` | pública | Detalhe público da sessão (presença, pauta, resultados, textos). |
| GET | `/painel/config` | pública | Configuração pública do painel/telão (cores, layout, instituição). |
| GET | `/painel/:sessaoId` | pública (dados públicos) | Estado público do painel para o telão. |
| GET | `/health` | pública | `{ status: 'ok' \| 'degradado', banco: boolean, versao, ambiente, servidorEm }` (503 se banco indisponível). |

## 14. Socket.IO (`/socket.io`)

- **Conexão**: `io(URL, { auth: { token: accessToken }, transports: ['websocket', 'polling'], withCredentials: true })`. Sem token → conexão pública (somente salas `publico:*`).
- **Cliente → servidor**:
  - `entrar:publico` `{ sessaoId }` (ack `{ ok }`) → sala `publico:sessao:{id}`;
  - `entrar:sessao` `{ sessaoId }` (ack) → sala `sessao:{id}` (exige autenticação e permissão; tablet só entra na sessão em que participa);
  - `sair:sala` `{ sala }`;
  - `ping` `(payload, ack)`.
- **Servidor → cliente**: `servidor:ola`, `auth:aviso` (conexão pública), e eventos de sessão/presença/quórum/pauta/votação/discurso/aparte/tela/ocorrência/notificações listados em `docs/ARQUITETURA.md` (§2.8).
- **Sigilo**: a sala pública nunca recebe voto individual de votação secreta, dados pessoais (CPF, e-mail) ou informações internas. Em votação secreta, apenas totais/resultado.
- **Reconexão**: após `connect`, os clientes ressincronizam via API (`/api/painel/:sessaoId`, `/api/tablet/contexto`, `/api/sessoes/:id/estado`).

## 15. Tabela resumida de erros frequentes

| Código | HTTP | Significado |
|---|---|---|
| `CREDENCIAIS_INVALIDAS` | 401 | E-mail/senha inválidos. |
| `NAO_AUTENTICADO` / `TOKEN_INVALIDO` / `SESSAO_EXPIRADA` | 401 | Token ausente, inválido ou sessão revogada. |
| `SEM_PERMISSAO` | 403 | Perfil sem a permissão exigida. |
| `USE_O_TABLET` | 403 | Usuário parlamentar deve usar o tablet. |
| `DISPOSITIVO_*` | 400/403/409 | Problemas de dispositivo (não informado, inválido, bloqueado, não ativado, sem vereador). |
| `NAO_ENCONTRADO` / `*_NAO_ENCONTRADO` | 404 | Recurso inexistente. |
| `*_INVALIDO` / `*_OBRIGATORIO` | 400 | Validação de negócio. |
| `ERRO_VALIDACAO` | 422 | Falha de schema Zod (detalhes por campo). |
| `VOTO_JA_REGISTRADO` | 409 | Voto duplicado divergente (ou repetição em secreta). |
| `VOTACAO_SIMBOLICA_SEM_VOTO` | 409 | Tentativa de votar em votação simbólica. |
| `SIMBOLICA_NAO_SECRETA` | 400 | Votação simbólica marcada como secreta. |
| `SEM_QUORUM_DELIBERACAO` / `SEM_QUORUM_ESPECIFICO` | 409 | Quórum insuficiente para abrir a votação. |
| `SEM_VEREADOR` | 409 | Regenerar código sem parlamentar vinculado. |
| `DISPOSITIVO_JA_ATIVADO` | 409 | Regenerar código de tablet já ativado. |
| `ARQUIVO_NAO_PERMITIDO` / `MIMETYPE_NAO_PERMITIDO` / `ARQUIVO_MUITO_GRANDE` | 400/413 | Upload rejeitado. |
| `TELA_INVALIDA` | 400 | Tela de telão fora da lista permitida. |
| `MUITAS_REQUISICOES` | 429 | Rate limit. |
| `Rota não encontrada` (`ROTA_NAO_ENCONTRADA`) | 404 | Endpoint inexistente. |
