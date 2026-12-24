# SIGEP — Testes e Validação

## 1. Suíte automatizada (backend)

- **Ferramentas**: Vitest + Supertest (API HTTP) + Socket.IO Client (tempo real) + `pg`/Sequelize.
- **Banco de teste**: `TEST_DB_NAME` (padrão `sigep_test`). Nunca aponte para o banco de produção.
- **Configuração**: `backend/vitest.config.js` com `fileParallelism: false` e `sequence.concurrent: false` (os arquivos compartilham o banco e são executados em sequência para determinismo), ambiente `NODE_ENV=test`, `STORAGE_DIR=./storage-test`, `LOG_LEVEL=silent`.
- **Ciclo de vida**:
  - `tests/setup/globalSetup.js` — recria o schema, aplica todas as migrations, executa o seed base e prepara dados auxiliares;
  - `tests/setup/globalTeardown.js` — remove `storage-test`;
  - `tests/helpers.js` — login de equipe/tablet, criação de sessão/votação, ativação de dispositivo, aguardo de eventos etc.
- **Execução**:
  ```bash
  cd backend && npm test
  ```
  (Pré-requisito: PostgreSQL acessível conforme `backend/.env` e banco `TEST_DB_NAME` existente — a suíte cuida do conteúdo.)

Resultado de referência desta versão: **7 arquivos, 54 testes aprovados**.

## 2. Cobertura por arquivo

| Arquivo | Testes | O que valida |
|---|---|---|
| `tests/auth.test.js` | 11 | Login administrativo com cookie `HttpOnly` e `/auth/me` sem segredos; bloqueio após 5 tentativas; rotação de refresh, detecção de reutilização e revogação da família; alteração de senha invalidando outras sessões; permissões de perfil e criação de perfil restrito; dispositivos/tablets (ativação por código + segredo, vínculo, bloqueio de vereador sem tablet, renovação de sessão de tablet somente com credenciais do dispositivo, revogação). |
| `tests/sessao-presenca.test.js` | 6 | Ciclo da sessão (agendar, iniciar sem quórum, etapas, suspender/retomar, encerrar com ata, cancelar); registro de presença por tablet e excepcional pelo operador (justificativa obrigatória, auditoria); saída temporária/retorno; cálculo de quórum de abertura e deliberação; bloqueio de presença fora de sessão em andamento. |
| `tests/votacao-regras.test.js` | 12 | Maiorias (simples, absoluta, qualificada), bases de cálculo, abstenções, votos do Presidente, quórum específico e de deliberação, validação de regras, votação simbólica, 2º turno, cancelamento sem votos, prazos/duração. |
| `tests/votacao-cenarios.test.js` | 6 | Nominal pública: impedimento, abstenção, duplicidade, painel público e apuração por maioria simples. Secreta: sigilo no banco, na API, no painel e na auditoria; maioria absoluta por membros. Maioria qualificada (2/3). Empate com desempate do Presidente mantendo o hash e concluindo a matéria. Votação em bloco decidindo várias matérias e dependência do 2º turno em relação ao 1º encerrado. |
| `tests/votacao-seguranca.test.js` | 7 | Concorrência e integridade: 9 tablets simultâneos votando (sem perda/duplicidade), voto duplicado igual idempotente e divergente rejeitado, voto secreto sem vínculo, bloqueio de voto por não participante/ausente/impedido, transições de estado inválidas, timer de encerramento automático (`tempo_esgotado`), proteção append-only (triggers) e hash de apuração. |
| `tests/realtime.test.js` | 7 | Socket.IO: autenticação de conexão, entrada em salas (pública × equipe), transmissão de presença/saída/quórum/etapa/pauta/votação/discurso em tempo real, segregação de dados na sala pública, sigilo de voto secreto, recuperação do telão após reconexão e reinício do servidor, múltiplos clientes. |
| `tests/arquivos-relatorios.test.js` | 5 | Upload de foto e documento validado por conteúdo real, limites e permissões, cabeçalhos seguros no `/uploads`; restrição a quem tem `arquivos.enviar`/`materias.editar`; catálogo de 14 relatórios e dados reais (JSON) para todos os tipos; exportação CSV/XLSX/PDF/JSON com cabeçalhos e assinaturas de arquivo corretos; exigência de `relatorios.ver`/`relatorios.exportar`; auditoria da exportação. |

Total: **54 testes**.

## 3. O que deve estar coberto (requisitos)

- Autenticação, sessões, permissões, bloqueio e refresh rotativo — `auth.test.js`.
- Dispositivos e tablets (ativação, vínculo, bloqueio, revogação) — `auth.test.js`.
- Presença e quórum — `sessao-presenca.test.js`.
- Abertura/encerramento de votação, votos duplicados, apuração, maioria simples/absoluta/qualificada, abstenções, impedimentos, votação secreta, simbólica, em bloco, turnos — `votacao-*.test.js`.
- Vários tablets simultâneos, concorrência, timer e falha de conexão/reinício — `votacao-seguranca.test.js`, `realtime.test.js`.
- Socket.IO, reconexão e recuperação do telão — `realtime.test.js`.
- Auditoria e integridade (cadeia de hashes, triggers append-only, adulteração) — `votacao-seguranca.test.js`, `auth.test.js`.
- Uploads validados e relatórios — `arquivos-relatorios.test.js`.

## 4. Build e verificação do frontend

Não há suíte de testes de UI automatizada nesta versão; a validação do frontend é feita por **build de produção** + **roteiro manual**:

```bash
cd frontend && npm run build
```

O build deve concluir sem erros. As páginas devem renderizar sem erros de console, usando apenas Bootstrap Icons (`bi-*`) e sem `react-helmet-async`/`lucide-react`.

## 5. Roteiro de validação manual (execução real)

Pré-requisitos: `cd backend && npm run seed:demo`; backend em `:4000`; frontend em `:5173` (ou build atrás do Nginx).

1. **Login e administração**
   - Login `admin@camara.local` / `Sigep@2026`; visitar Dashboard, Sessões, Votações, Discursos, Vereadores, Estrutura, Matérias, Usuários, Perfis, Dispositivos, Relatórios, Auditoria, Configurações, Notificações — todas renderizam sem erros.
   - Abrir modais de criação/edição (Usuários, Perfis, Dispositivos) e confirmar formulários funcionais.
2. **Sessão e presença**
   - Em Sessões, abrir a sessão demo e iniciar; registrar presenças (tablets ou operador com justificativa); conferir quórum no painel e no telão.
3. **Tablets**
   - Em Dispositivos, vincular parlamentar/gerar código e ativar em `/tablet`; login `vereador1@camara.local`; confirmar botões de presença.
   - Em Dispositivos, “Desvincular parlamentar” → linha “Sem vínculo | Pendente de ativação | Vincule um parlamentar para gerar o código”, botão de regenerar oculto; depois “Vincular parlamentar” (gera código e exibe modal copiável). “Gerar novo código” em tablet pendente **vinculado** atualiza o código; em tablet sem vínculo a API recusa (`SEM_VEREADOR`) e a UI orienta vincular antes.
   - Bloquear/desbloquear dispositivo; verificar que o tablet bloqueado perde a sessão.
4. **Votação pela UI**
   - Preparar votação nominal pública (ex.: PL 1/2026, 90 s, regras padrão, sem quórum específico), abrir; telão muda para votação; votar por dois tablets; aguardar encerramento automático; conferir resultado/hash no telão, no painel e em Detalhes; modal de detalhes (regras, matérias, placar, hash, votos, participantes, eventos).
   - Repetir cenários: secreta (verificar ausência de voto individual no painel/relatórios), simbólica (resultado manual), empate com desempate do Presidente.
5. **Discursos e apartes**
   - Inscrever, iniciar fala, conferir cronômetro no telão; solicitar aparte pelo tablet; autorizar no painel (modal “Autorizar aparte”); aparte em curso; encerrar aparte e fala; notificações geradas.
6. **Telão e portal**
   - Telão automático e fixação manual (Pauta, Sessão, Quórum, Votação, Resultado, Discurso) com retorno a Automática; portal `/portal` e `/portal/sessoes/:id`; recarregar o telão durante votação/discurso e confirmar recuperação do estado.
7. **Relatórios**
   - Gerar relatório em tela; exportar CSV, XLSX e PDF (verificar alerta de sucesso e download); conferir evento `relatorio.exportado` na auditoria.
8. **Auditoria**
   - “Verificar integridade” → “Trilha íntegra”, totais, último ID/hash e checkpoint; conferir eventos recentes.
9. **Configurações e notificações**
   - Salvar sem alterações → “Nenhuma alteração detectada.”; alterar apenas `tempo_exibicao_resultado_seg` (30→32→30) → alteração reportada apenas em `painel`.
   - Criar notificação, marcar todas como lidas.
10. **Ata e encerramento**
    - Encerrar sessão (confirmação) → ata automática gerada; editar e salvar ata; telão/portal exibem “Encerrada”.
11. **Backup/restauração (operação)**
    - `scripts/backup.sh --dir /tmp/teste` → `scripts/restore.sh <pacote> --yes` com backend parado → subir backend, `healthcheck.sh` e verificar login/auditoria.

## 6. Convenções para novos testes

- Reaproveite `tests/helpers.js` (login, criação de sessão/matéria/votação, ativação de dispositivo).
- Cada arquivo deve ser independente e limpar/isolado por transação ou dados próprios, pois a suíte roda em sequência sobre o banco de teste.
- Espere eventos do Socket.IO com timeout curto e feche clientes ao final para não travar o runner.
- Novas regras de votação devem adicionar casos em `votacao-regras.test.js` (unidade/validação) e/ou `votacao-cenarios.test.js`/`votacao-seguranca.test.js` (integração).
- Nunca dependa de relógio local: use `servidorEm`/`restanteSeg` e durações curtas (≥ 5 s) quando testar timer.
