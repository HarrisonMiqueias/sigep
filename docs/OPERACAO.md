# SIGEP — Operação do Plenário

Guia prático para a equipe da Câmara (operador, secretaria, presidência e administração).

## 1. Perfis e acessos

| Perfil | Acesso principal |
|---|---|
| **Superadministrador** | Tudo, inclusive perfis/permissões e configurações. |
| **Administrador** | Configurações, usuários, vereadores, estrutura, sessões, matérias, dispositivos, relatórios, auditoria (exceto permissões sensíveis reservadas ao superadmin). |
| **Presidente** | Operação da sessão, abertura/encerramento de votação, desempate, impedimentos, discursos, relatórios, painel. |
| **Operador do Plenário** | Operação da sessão (iniciar, etapas, presença excepcional, telão, votações, discursos, dispositivos). |
| **Secretaria Legislativa** | Matérias, pauta, publicação, sessões (criação/edição), relatórios. |
| **Vereador** | Exclusivamente o **tablet** (`/tablet`): presença, voto, inscrição, aparte. Login no painel administrativo é bloqueado (`USE_O_TABLET`). |
| **Cidadão** | Sem acesso administrativo; o portal público é aberto. |

Senha forte obrigatória; após 5 tentativas erradas o login fica bloqueado por 5 minutos. No primeiro acesso com senha temporária o sistema exige troca.

## 2. Rotina diária do plenário

### 2.1 Antes da sessão

1. **Dispositivos** (`/admin/dispositivos`): confira se os tablets estão vinculados aos parlamentares e com código válido (ou gere novo código). Ative cada tablet em `/tablet` (código + criação do segredo do dispositivo) e faça login com o e-mail/senha do parlamentar.
2. **Sessões** (`/admin/sessoes`): crie a sessão (tipo, número/ano, data, local, quórum de abertura e deliberação) ou abra a sessão agendada.
3. **Pauta** (`/admin/sessoes/:id` → Pauta): inclua as matérias, ordene e **publique** a pauta. A pauta publicada aparece no portal e no telão.
4. **Telão** (`/painel-plenario/:sessaoId`): abra em tela cheia no computador ligado ao projetor. O telão é público e atualiza em tempo real; em caso de queda de rede ou reinício, ele se recupera sozinho.
5. **Portal** (`/portal`): opcionalmente abra para acompanhamento público.

### 2.2 Início e presença

- **Iniciar sessão**: em `/admin/sessoes/:id` → “Iniciar sessão”. O início **não é bloqueado** por falta de quórum; o quórum é exigido na deliberação.
- **Presença pelo tablet**: o vereador toca em “Registrar presença”. Pode marcar saída temporária e retorno.
- **Presença pelo operador** (excepcional): em “Quórum e presença”, ações por parlamentar (presente, ausente, justificado, licenciado, saída temporária/retorno). Toda ação exige **justificativa** e é auditada.
- **Quórum**: o painel mostra presentes, ausentes, justificados, licenciados, saídas temporárias, e os quóruns de abertura e deliberação (configuráveis em Configurações e/ou por sessão).
- **Etapas**: Expediente → Ordem do Dia → Explicações Pessoais → Encerramento (conforme tipo de sessão). A etapa atual é alterada pelo painel e sincronizada com telão/portal/tablets.

### 2.3 Matérias, pauta e documentos

- Em `/admin/materias`: protocole matérias (tipo, número/ano, título, ementa, texto, autores), registre tramitações e anexe documentos (PDF/imagens até 15 MB, validados por conteúdo).
- Na sessão, a aba Pauta permite adicionar, reordenar, editar observações, remover itens e publicar. Itens já votados aparecem com o resultado.

### 2.4 Votações

Em `/admin/sessoes/:id` → **Votações** (ou `/admin/votacoes`):

1. **Preparar**: título, matéria(s) (uma ou várias — votação em bloco), modalidade (**nominal** com voto eletrônico no tablet ou **simbólica** com resultado declarado), **secreta** (apenas nominal), **turno** (2º turno exige votação de origem de 1º turno encerrada), duração opcional (segundos; encerra sozinha ao esgotar), e regras:
   - Maioria: **simples** (maioria dos votos válidos, com eventual empate), **absoluta** (maioria absoluta) ou **qualificada** (fração configurável, ex.: 2/3);
   - Base de cálculo: **membros** (total da legislatura), **presentes** ou **aptos**;
   - `votos mínimos` opcional; permitir abstenção; permitir voto do Presidente; **quórum específico de presença** (mínimo de presentes para abrir, opcional);
   - Desempate: rejeitar, aprovar ou **voto do Presidente** (quando houver empate, o resultado fica “Empate” e o Presidente registra o voto de desempate).
2. **Impedimentos**: antes de abrir, marque parlamentares impedidos com motivo (o voto deles é bloqueado).
3. **Abrir votação**: o backend valida sessão em andamento, quórum de deliberação e quórum específico. O telão muda sozinho para a votação e os tablets habilitam os botões SIM/NÃO/ABSTENÇÃO.
4. **Votar**: cada vereador vota uma vez. 
   - Em votação **nominal pública**, o voto fica vinculado ao parlamentar na trilha; repetição idêntica é ignorada (idempotente) e divergente é recusada.
   - Em votação **secreta**, o voto é gravado sem vínculo com o votante; o tablet confirma sem indicar o teor e repetição é recusada. O sigilo é preservado no banco, na API, no telão e nos relatórios.
   - Em votação **simbólica**, não há voto eletrônico: ao encerrar, o operador/presidente declara o resultado (aprovada/rejeitada).
5. **Encerrar**: manualmente (permissão `votacoes.encerrar`) ou automaticamente ao fim do tempo. O backend calcula e grava o resultado com **hash de apuração**, atualiza a matéria (aprovada/rejeitada, tramitação) e envia ao telão a tela de resultado pelo tempo configurado (`tempo_exibicao_resultado_seg`). Empate com desempate do Presidente: use “Registrar desempate”.
6. **Cancelar**: apenas se nenhum voto foi registrado.
7. **Detalhes da votação** (`/admin/votacoes` → Detalhes): regras, matérias, placar, hash, votos nominais (ou apenas totais na secreta), participantes e histórico de eventos.

### 2.5 Discursos e apartes

Em `/admin/sessoes/:id` → **Discursos** (ou `/admin/discursos`), com a sessão em andamento:

1. **Inscrever** o parlamentar na fila (tipo de pronunciamento e tempo opcional; padrões por tipo em Configurações/tipos de discurso).
2. **Iniciar** a fala: o cronômetro oficial roda no servidor; o telão mostra o orador e o tempo restante; alertas visuais/sonoros aos 60 s e 30 s.
3. Durante a fala: pausar, retomar, acrescentar/reduzir tempo e encerrar.
4. **Aparte**: o parlamentar solicita pelo tablet; a equipe (ou o orador, pelo tablet) autoriza ou nega. Ao autorizar, a fala principal é **pausada automaticamente** e o aparte começa com seu próprio tempo; ao encerrar o aparte, a fala principal é retomada. A equipe recebe notificação de nova solicitação.
5. O telão acompanha automaticamente (fala em curso → aparte).

### 2.6 Telão e portal

- **Telão** (`/painel-plenario/:sessaoId`): tela automática segue a regra **votação aberta > resultado recente > discurso > pauta/etapa**. A equipe pode **fixar** uma tela (Sessão, Pauta, Quórum/Presença, Votação, Resultado, Discurso) em “Telão do plenário” → “Tela exibida no telão” e voltar para “Automática”. A fixação é auditada e sincronizada.
- **Portal público** (`/portal`): sessão em destaque, próximas e realizadas; `/portal/sessoes/:id` mostra presença (números), pauta, última votação/resultados (sem voto secreto individual nem dados pessoais).
- **Recuperação**: se o navegador do telão recarregar ou perder a rede, ele reconsulta o estado oficial e retoma a tela correta; se o backend reiniciar, todos os clientes reconectam e ressincronizam automaticamente.

### 2.7 Ocorrências, ata e encerramento

- **Ocorrências**: registre fatos relevantes durante a sessão (aba Ocorrências).
- **Encerrar sessão**: encerra votações/discursos em andamento, grava o encerramento e gera a **ata automática** (presentes, quórum, deliberações). A ata é editável em “Ata da sessão” e pode ser salva durante ou após a sessão.
- Após o encerramento, telão/portal exibem a situação “Encerrada”.

### 2.8 Relatórios

`/admin/relatorios`: 14 relatórios oficiais — Presença por sessão, Votação nominal, Votação secreta (totais), Resultado por matéria, Pauta das sessões, Sessões realizadas, Produção legislativa, Vereadores e vínculos, Frequência parlamentar, Discursos e tempos de fala, Apartes, Dispositivos autorizados, Trilha de auditoria, Ocorrências e logs do sistema. Filtre por período/sessão/parlamentar etc., visualize em tela (JSON) e exporte em **CSV, XLSX ou PDF** (exige permissão de exportação; toda exportação é auditada).

### 2.9 Auditoria

`/admin/auditoria`: consulte com filtros (módulo, ação, usuário, período, texto), veja detalhes (dados, IP, dispositivo, justificativa) e use **“Verificar integridade”** para recalcular a cadeia de hashes e o checkpoint. O resultado “Trilha íntegra” indica que nenhum registro foi alterado, removido ou truncado. Divergências são registradas em `logs_sistema`.

### 2.10 Configurações, notificações e usuários

- **Configurações**: identidade institucional (nome, sigla, município, endereço), quórum padrão, padrões de votação/discurso/segurança e aparência do telão/portal (cores, layout, tempo de exibição de resultado, telas automáticas). Apenas campos alterados são salvos e auditados.
- **Notificações**: avisos internos (novo aparte, etc.) no ícone de sino; leitura individual ou “Marcar todas como lidas”; a equipe com `notificacoes.usar` pode enviar avisos.
- **Usuários / Perfis**: criação de contas, atribuição de perfis, redefinição de senha, criação de perfis personalizados a partir das 55 permissões.
- **Estrutura / Vereadores**: partidos, legislaturas, vínculos, mesa diretora, comissões, tipos.

## 3. Ativação de tablets (passo a passo)

1. No painel, em **Dispositivos**, crie o tablet com o nome (ex.: “Tablet 01”) **ou** use um tablet pendente.
2. Clique em **Vincular parlamentar** (ou **Gerar novo código** se já estiver vinculado e pendente). O código (formato `XXXX-XXXX`) é exibido **uma única vez** e vale por 7 dias; apenas o hash é armazenado. Anote/entregue ao parlamentar.
3. No tablet, abra `https://<servidor>/tablet`, informe o **código de ativação**; o dispositivo gera um segredo próprio e o envia com o código (`POST /api/dispositivos/ativar`), recebendo o `deviceId`.
4. Faça login no tablet com **e-mail e senha do vereador**. O login exige que o dispositivo esteja ativo e vinculado ao mesmo vereador.
5. No painel, o tablet aparece como **Ativo** com a última conexão. Se necessário: **Bloquear** (revoga sessões na hora), **Desbloquear**, **Desvincular** (exige novo vínculo + código para ativar de novo) ou **Excluir**.

> Use janelas/perfis separados do navegador para a equipe e para os tablets: o cookie de refresh é compartilhado entre abas do mesmo perfil.

## 4. Fluxo demonstrativo rápido

Após `npm run seed` e `npm run seed:demo` (dados fictícios):

1. Login `admin@camara.local` / `Sigep@2026` → `/admin/sessoes` → abra “SO 1/2026 — Sessão Ordinária de demonstração” → **Iniciar sessão**.
2. Registre presenças (tablets dos vereadores `vereador1..9@camara.local` / `Sigep@2026`, ou ações excepcionais do operador com justificativa).
3. **Votações** → Preparar (ex.: nominal pública, PL 1/2026, 90 s, regras padrão) → Abrir → vote pelos tablets → aguarde o encerramento automático ou encerre → resultado no telão e nos detalhes.
4. **Discursos** → inscreva, inicie a fala, solicite um aparte no tablet e autorize no painel; encerre aparte e fala.
5. Abra o telão e o portal, gere relatórios (CSV/XLSX/PDF) e verifique a integridade da auditoria.

## 5. Perguntas frequentes

- **A sessão não inicia?** O início não exige quórum; verifique se a sessão está “Agendada” e se você tem permissão `sessoes.iniciar`.
- **Não abre a votação?** Verifique sessão em andamento, presença suficiente para o quórum de deliberação (e o `quórum específico de presença`, se preenchido na votação).
- **Tablet não vota?** Confirme presença registrada, ausência de impedimento, votação aberta dentro do prazo e tablet ativo.
- **Código de ativação não funciona?** Ele é de uso único e expira em 7 dias; gere novo código (o tablet precisa estar pendente e vinculado). Tablet já ativado precisa ser desvinculado/criado novamente antes de novo código.
- **“Voto já registrado” em votação secreta?** É proposital: o sigilo impede verificar qual foi o voto anterior, então uma segunda tentativa do mesmo parlamentar é recusada.
- **O telão ficou numa tela errada?** Verifique “Tela exibida no telão” na operação da sessão; volte para “Automática”.
- **Relatório não exporta?** Seu perfil precisa de `relatorios.exportar` (além de `relatorios.ver`).
