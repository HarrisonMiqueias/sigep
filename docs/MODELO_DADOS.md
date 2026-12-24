# SIGEP — Modelo de Dados

Banco PostgreSQL com **48 tabelas de domínio** (+ tabela de controle de migrations). Todas as migrations são versionadas em `backend/src/db/migrations/` e aplicadas via Umzug (`npm run migrate`). Chaves primárias são UUID (`gen_random_uuid()`), com timestamps `criado_em`/`atualizado_em` quando aplicável e exclusão lógica (`excluido_em`) nas entidades cadastrais.

## 1. Convenções

- **SQL versionado**: cada migration `NNN_nome.js` implementa `up` e `down` (SQL puro executado pelo Sequelize). Nunca edite uma migration já aplicada; crie uma nova.
- **Triggers de integridade** (migration 004):
  - `sigep_set_atualizado_em()` + `trg_atualizado_em` mantém `atualizado_em`.
  - `sigep_append_only()` / `sigep_append_only_truncate()` + `trg_append_only`/`trg_append_only_truncate` bloqueiam UPDATE, DELETE e TRUNCATE (erro PostgreSQL `55000`) em: `auditoria`, `votacao_eventos`, `votacao_votos`, `votos_sigilosos`, `discurso_eventos`, `sessao_eventos`, `sessao_presenca_eventos`, `materias_tramitacoes`.
  - `sigep_proteger_resultado()` + triggers em `votacao_resultados` impedem alteração/apagamento de resultados consolidados, e `auditoria` não permite exclusão/truncamento.
- **PII**: CPF de vereador é armazenado como hash para busca (`cpf_hash`) e cifrado com AES-256-GCM (`cpf_criptografado`, chave derivada de `PII_KEY`), exibido mascarado; o CPF completo exige `vereadores.ver_cpf` e é auditado.
- **Senhas e segredos**: `usuarios.senha_hash` usa Argon2id; `dispositivos` guarda apenas hashes (SHA-256) do código de ativação e do segredo do dispositivo; `sessoes_autenticacao` guarda apenas hash do refresh token.
- **Snapshots**: `sessao_participantes` guarda cópia de `nome_parlamentar`, `foto_url` e `partido_cor` no momento da sessão; `votacoes` guarda `total_membros_snapshot` e `quorum_presente_abertura`; `votacao_resultados` guarda totais, critério e hash da apuração.

## 2. Tabelas por migration

### 001 — Segurança, parlamento e administração (15 tabelas)

**Acesso e segurança**

| Tabela | Colunas principais | Observações |
|---|---|---|
| `perfis` | id, nome, descricao, sistema, chave | Perfis de acesso; `sistema = true` para os perfis padrão (protegidos contra exclusão). |
| `permissoes` | id, chave (unique), modulo, descricao | 55 permissões (`config/permissoes.js`). |
| `perfil_permissoes` | perfil_id, permissao_id | N:N perfil ↔ permissão. |
| `usuarios` | id, nome, email (unique), senha_hash, ativo, deve_trocar_senha, tentativas_login, bloqueado_ate, ultimo_login_em, excluido_em | Contas da equipe e dos parlamentares (uso no tablet). |
| `usuario_perfis` | usuario_id, perfil_id | N:N usuário ↔ perfil. |
| `sessoes_autenticacao` | id, usuario_id, dispositivo_id, refresh_token_hash, expira_em, revogado_em, revogado_motivo, substituido_por, criado_em, ip, user_agent | Famílias de refresh tokens; reuso revoga a sessão/família. |
| `dispositivos` | id, nome, descricao, vereador_id (unique onde ativo), codigo_ativacao_hash, codigo_ativacao_expira_em, segredo_hash, ativado_em, situacao (`pendente`, `ativo`, `bloqueado`), ultima_conexao_em, ultimo_ip, versao_app, user_agent, excluido_em | Tablets autorizados. |
| `logs_sistema` | id, nivel, origem, mensagem, contexto (jsonb), criado_em | Logs técnicos e ocorrências. |
| `auditoria` | id, criado_em, usuario_id, usuario_nome, usuario_email, perfil, acao, modulo, entidade, entidade_id, descricao, dados (jsonb), ip, user_agent, dispositivo_id, sessao_id, justificativa, hash_anterior, hash | Trilha imutável encadeada. |
| `auditoria_integridade` | id, total_registros, ultimo_id, ultimo_hash, criado_em | Checkpoints de verificação. |
| `notificacoes` | id, usuario_id, titulo, mensagem, tipo, nivel, link, dados, lida_em, criado_em | Avisos internos por usuário. |
| `configuracoes` | chave (pk), valor (jsonb), atualizado_em | Parâmetros institucionais e regras padrão. |
| `configuracoes_painel` | id, campos do painel (cores, textos, tempo de resultado etc.) | Aparência do telão/portal. |

**Estrutura parlamentar (001)**

| Tabela | Colunas principais | Observações |
|---|---|---|
| `partidos` | id, nome, sigla, numero, cor, logo_url, excluido_em | |
| `legislaturas` | id, numero, ano_inicio, ano_fim, situacao, data_instalacao, data_encerramento | |
| `vereadores` | id, nome, nome_parlamentar, partido_id, foto_url, cpf_hash, cpf_criptografado, email, telefone, biografia, ativo, excluido_em | Parlamentares. |
| `vereadores_legislaturas` | id, vereador_id, legislatura_id, partido_id, vaga_numero, situacao, data_inicio, data_fim | Vínculo do vereador por legislatura. |

### 002 — Sessões, presença, matérias e pautas (17 tabelas)

| Tabela | Colunas principais | Observações |
|---|---|---|
| `tipos_sessoes` | id, nome, sigla, etapas (jsonb), ativo | 4 tipos base (Ordinária, Extraordinária, Solene, Especial) com etapas. |
| `sessoes` | id, tipo_sessao_id, legislatura_id, numero, ano, titulo, descricao, data_hora, local, situacao (`agendada`, `em_andamento`, `suspensa`, `encerrada`, `cancelada`), etapa_atual, quorum_abertura, quorum_deliberacao, iniciada_em, encerrada_em, ata, tela_telao, excluido_em | `tela_telao` em `TELAS_TELAO`. |
| `sessao_secretarios` | sessao_id, vereador_id, cargo | Secretários da mesa na sessão. |
| `sessao_participantes` | sessao_id, vereador_id, nome_parlamentar, foto_url, partido_cor, snapshot | Participantes habilitados + snapshot visual. |
| `sessao_presencas` | id, sessao_id, vereador_id, situacao (`presente`, `ausente`, `justificado`, `licenciado`, `saida_temporaria`), registrado_por, origem, justificativa, atualizado_em | Situação atual de presença. |
| `sessao_presenca_eventos` | id, sessao_id, vereador_id, tipo_evento, situacao_anterior, situacao_nova, origem, usuario_id, dispositivo_id, justificativa, criado_em | Histórico append-only. |
| `sessao_etapas` | id, sessao_id, chave, nome, ordem, iniciada_em, encerrada_em | Etapas da sessão. |
| `sessao_ocorrencias` | id, sessao_id, tipo, descricao, registrado_por, criado_em | Ocorrências do plenário. |
| `sessao_eventos` | id, sessao_id, tipo, descricao, dados, usuario_id, criado_em | Histórico/eventos (append-only). |
| `comissoes` | id, nome, sigla, tipo, ativo, excluido_em | |
| `tipos_materias` | id, nome, sigla, ativo | Tipos base (PL, PDL, etc.). |
| `materias` | id, tipo_materia_id, numero, ano, titulo, ementa, texto, situacao, data_apresentacao, excluido_em | Proposições legislativas. |
| `materias_autores` | materia_id, vereador_id, principal | |
| `materias_documentos` | id, materia_id, titulo, tipo, arquivo_nome, mime, tamanho, enviado_por, criado_em | Uploads validados (PDF/imagens). |
| `materias_tramitacoes` | id, materia_id, tipo, descricao, usuario_id, criado_em | Append-only. |
| `pautas` | id, sessao_id (unique), titulo, status (`rascunho`, `publicada`), publicada_em, atualizado_em | Uma pauta por sessão. |
| `pauta_itens` | id, pauta_id, materia_id, ordem, observacao | Unique `(pauta_id, materia_id)`. |

### 003 — Votações, discursos e apartes (13 tabelas)

**Votações**

| Tabela | Colunas principais | Observações |
|---|---|---|
| `votacoes` | id, sessao_id, titulo, modalidade (`nominal`, `simbolica`), secreta, em_bloco, turno, votacao_origem_id, duracao_seg, status (`preparada`, `aberta`, `encerrada`, `cancelada`), aberta_em, encerra_em, encerrada_em, quorum_presente_abertura, total_membros_snapshot, observacao, criado_por | Votação de 2º turno referencia origem encerrada. |
| `votacao_materias` | votacao_id, materia_id | N:N votação ↔ matérias (bloco). |
| `votacao_regras` | votacao_id (pk), tipo_maioria, base_calculo, fracao_numerador, fracao_denominador, votos_minimos, permitir_abstencao, quorum_presenca, permitir_presidente, desempate, descricao | Regras configuráveis por votação. |
| `votacao_participantes` | votacao_id, vereador_id, impedido, motivo_impedimento, votou_em | Controle de participação (inclusive secreta). |
| `votacao_votos` | id, votacao_id, vereador_id, voto, registrado_em, dispositivo_id | Unique `(votacao_id, vereador_id)`; só votos públicos. |
| `votos_sigilosos` | id, votacao_id, voto | **Sem vínculo com o votante**; append-only. |
| `votacao_eventos` | id, votacao_id, tipo, descricao, dados, usuario_id, criado_em | Append-only. |
| `votacao_resultados` | votacao_id (pk), resultado (`aprovada`, `rejeitada`, `empate`), sim, nao, abstencao, total_votos, base_valor, minimo, criterio, desempate_voto, resultado_manual, hash_apuracao, calculado_em | Protegida por triggers. |

**Discursos**

| Tabela | Colunas principais | Observações |
|---|---|---|
| `tipos_discursos` | id, nome, slug, tempo_padrao_seg, tempo_max_seg, ativo | 5 tipos base. |
| `discurso_inscricoes` | id, sessao_id, vereador_id, tipo_discurso_id, tempo_solicitado_seg, ordem, status, criado_em | Fila de oradores. |
| `discursos` | id, sessao_id, inscricao_id, vereador_id, tipo_discurso_id, tempo_previsto_seg, iniciado_em, pausado_em, restante_seg, encerrado_em, status, criado_por | Cronômetro oficial. |
| `discurso_eventos` | id, discurso_id, tipo, dados, criado_em | Append-only. |
| `discurso_apartes` | id, discurso_id, vereador_id, tempo_seg, status (`pendente`, `autorizado`, `negado`, `em_curso`, `encerrado`), solicitado_em, respondido_em, respondido_por, iniciado_em, encerrado_em, motivo | Apartes. |

### 005 — Mesa diretora (1 tabela)

| Tabela | Colunas principais | Observações |
|---|---|---|
| `mesa_diretora` | id, legislatura_id, vereador_id, cargo (Presidente, Vice-Presidente, 1º/2º Secretário...), data_inicio, data_fim | Composição por legislatura. |

### 006 — Snapshot de participantes

Adiciona `nome_parlamentar`, `foto_url` e `partido_cor` em `sessao_participantes` (usados no telão, portal e listas sem depender de joins em tempo real).

### Controle

| Tabela | Função |
|---|---|
| `migrations` | Histórico das migrations aplicadas (Umzug). |

## 3. Relacionamentos principais

```
partidos 1─N vereadores_legislaturas N─1 legislaturas
vereadores 1─N vereadores_legislaturas
vereadores 1─1 dispositivos (ativo)
vereadores 1─1 usuarios (vínculo opcional para tablet)
usuarios N─N perfis N─N permissoes

tipos_sessoes 1─N sessoes
sessoes 1─N sessao_participantes / sessao_presencas / sessao_presenca_eventos
sessoes 1─N sessao_etapas / sessao_ocorrencias / sessao_eventos
sessoes 1─1 pautas 1─N pauta_itens N─1 materias
sessoes 1─N votacoes 1─1 votacao_regras
votacoes N─N materias (votacao_materias)
votacoes 1─N votacao_participantes / votacao_votos / votacao_eventos / votos_sigilosos
votacoes 1─1 votacao_resultados
votacoes 1─N votacoes (origem do 2º turno)
sessoes 1─N discursos 1─N discurso_eventos / discurso_apartes
sessoes 1─N discurso_inscricoes N─1 tipos_discursos
```

## 4. Integridade e índices relevantes

- Uniques: `usuarios.email`, `permissoes.chave`, `pautas.sessao_id`, `pauta_itens(pauta_id, materia_id)`, `votacao_votos(votacao_id, vereador_id)`, `dispositivos.vereador_id` (quando ativo), `legislaturas.numero`, entre outros definidos nas migrations.
- Índices para consultas frequentes (sessão, votação, auditoria por data/entidade, notificações não lidas).
- Triggers append-only descritos na seção 1; qualquer tentativa de adulterar eventos, votos ou auditoria falha no banco.
- `votacao_resultados.hash_apuracao` encadeia os dados da apuração para conferência posterior.

## 5. Migrations

Comandos (executar em `backend/`):

```bash
npm run migrate        # aplica migrations pendentes
npm run db:status      # executadas x pendentes
npm run migrate:undo   # desfaz a última migration
npm run db:reset       # recria o schema public e reaplica migrations (APAGA DADOS)
npm run setup          # reset + migrate + seed base  (aceita --demo)
```

Migrations atuais:

| # | Arquivo | Conteúdo |
|---|---|---|
| 001 | `001_seguranca_parlamentar.js` | Acesso, segurança, dispositivos, auditoria, logs, notificações, configurações, partidos/legislaturas/vereadores. |
| 002 | `002_sessoes_materias_pautas.js` | Sessões, etapas, presença, ocorrências, matérias, documentos, tramitações, pautas. |
| 003 | `003_votacoes_discursos.js` | Votações, regras, votos, sigilosos, resultados, discursos, inscrições, apartes. |
| 004 | `004_integridade_triggers.js` | Funções e triggers de integridade (append-only, proteção de resultados, atualizado_em). |
| 005 | `005_mesa_diretora.js` | Mesa diretora por legislatura. |
| 006 | `006_sessao_participantes_snapshot.js` | Snapshot visual dos participantes. |

> O `npm run db:reset` executa `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` no banco de `DB_NAME` (ou `TEST_DB_NAME` quando `NODE_ENV=test`). Nunca aponte `TEST_DB_NAME` para o banco de produção.

## 6. Seeds

- **`npm run seed` (base, institucional)** — não cria dados fictícios de sessões/votações. Aplica:
  - 55 permissões e 7 perfis padrão com suas permissões;
  - usuário administrador (`ADMIN_EMAIL`/`ADMIN_PASSWORD`, perfil Superadministrador);
  - tipos de sessão (4) com etapas, tipos de matéria e tipos de discurso (5);
  - configurações padrão (`configuracoes` e `configuracoes_painel`).
- **`npm run seed:demo` (demonstração, separado)** — cria a instituição fictícia “Câmara Municipal de Vila Horizonte (CMVH)”, 3 partidos, 1 legislatura, 9 vereadores com usuários (`vereador1..9@camara.local`, senha `Sigep@2026`), tablets pendentes com códigos de ativação exibidos apenas na saída do comando, usuário operador (`operador@camara.local`), mesa diretora, 5 matérias e 1 sessão ordinária agendada com pauta publicada (3 itens). Pode ser aplicado apenas uma vez por banco.

Os dados de demonstração são fictícios e destinam-se a treinamento/homologação; em produção use apenas o seed base e cadastre os dados reais pela interface.
