# W2E — Operação do Plenário

Guia prático para a equipe da Câmara (operador, secretaria, presidência e administração).

## 1. Perfis e acessos

| Perfil | Acesso principal |
|---|---|
| **Superadministrador** | Tudo, inclusive perfis/permissões e configurações. |
| **Administrador** | Configurações, usuários, vereadores, estrutura, sessões, matérias, relatórios, auditoria (exceto permissões sensíveis reservadas ao superadmin). |
| **Presidente** | Operação da sessão, abertura/encerramento de votação, desempate, impedimentos, discursos, relatórios, painel. |
| **Operador do Plenário** | Operação da sessão (iniciar, etapas, presença excepcional, telão, votações, discursos). |
| **Secretaria Legislativa** | Matérias, pauta, publicação, sessões (criação/edição), relatórios. |
| **Vereador** | Exclusivamente o **acesso parlamentar** (`/tablet`), com login por e-mail e senha: presença, voto, inscrição, aparte. Não acessa o painel administrativo. |
| **Cidadão** | Sem acesso administrativo; o portal público é aberto. |

Senha forte obrigatória; após 5 tentativas erradas o login fica bloqueado por 5 minutos. No primeiro acesso com senha temporária o sistema exige troca.

## 2. Rotina diária do plenário

### 2.1 Antes da sessão

1. **Acesso parlamentar** (`/tablet`): cada parlamentar entra diretamente com e-mail e senha, em qualquer tablet ou computador — não há cadastro de aparelho, código de ativação ou vínculo. Teste o acesso antes da sessão.
2. **Sessões** (`/admin/sessoes`): crie a sessão (tipo, número/ano, data, local, quórum de abertura e deliberação) ou abra a sessão agendada.
3. **Pauta** (`/admin/sessoes/:id` → Pauta): inclua as matérias (somente ainda não aprovadas, rejeitadas, arquivadas ou retiradas e fora da pauta), ordene e **publique** a pauta. A publicação é obrigatória para iniciar a sessão e a pauta aparece no portal e no telão.
4. **Telão** (menu Telas → Telão ou `/painel-plenario/:sessaoId`): abra em tela cheia no computador ligado ao projetor. O menu abre `/painel-plenario`, que localiza automaticamente a sessão ao vivo. O telão é público e atualiza em tempo real; em caso de queda de rede ou reinício, ele se recupera sozinho.
5. **Portal** (`/portal`): opcionalmente abra para acompanhamento público.

### 2.2 Início, etapas automáticas e presença

- **Iniciar sessão**: em `/admin/sessoes/:id` → “Iniciar sessão”. Exige ao menos uma matéria na pauta e a **pauta publicada**. O início **não é bloqueado** por falta de quórum; o quórum é exigido na deliberação.
- **Etapas automáticas**: Abertura → Ordem do Dia → Encerramento. A etapa avança automaticamente e não pode ser alterada manualmente; a etapa atual é sincronizada com telão, portal e tablets.
  - **Abertura → Ordem do Dia**: ocorre quando todos os parlamentares têm presença registrada, ausência justificada ou estão licenciados.
  - **Ordem do Dia → Encerramento**: ocorre quando a última votação é concluída, sem votações preparadas/abertas e sem empate pendente.
  - Em **Encerramento** ficam habilitados os discursos e apartes; o botão “Encerrar” só é liberado após concluir todos os discursos, apartes, inscrições e votações.
- **Presença pelo tablet**: o vereador toca em “Registrar presença”. Pode marcar saída temporária e retorno. A última presença/justificativa conclui a Abertura e avança para a Ordem do Dia.
- **Presença pelo operador** (excepcional): em “Quórum e presença”, ações por parlamentar (presente, ausente, justificado, licenciado, saída temporária/retorno). Toda ação exige **justificativa** e é auditada.
- **Quórum**: o painel mostra presentes, ausentes, justificados, licenciados, saídas temporárias, e os quóruns de abertura e deliberação (configuráveis em Configurações e/ou por sessão).

### 2.3 Matérias, pauta e documentos

- Em `/admin/materias`: protocole matérias (tipo, número/ano, título, ementa, texto, autores), registre tramitações e anexe documentos (PDF/imagens até 15 MB, validados por conteúdo).
- Na sessão, a aba Pauta permite adicionar, reordenar, editar observações, remover itens e publicar. Itens já votados aparecem com o resultado.

### 2.4 Votações

Em `/admin/sessoes/:id` → **Votações** (ou `/admin/votacoes`). A preparação só é liberada na etapa **Ordem do Dia** e com a presença de todos os parlamentares registrada ou justificada:

1. **Preparar** (etapa Ordem do Dia e presença completa): título, matéria(s) (uma ou várias — votação em bloco), modalidade (**nominal** com voto eletrônico no tablet ou **simbólica** com resultado declarado), **secreta** (apenas nominal), **turno** (2º turno exige votação de origem de 1º turno encerrada), duração opcional (segundos; encerra sozinha ao esgotar), e regras:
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
5. **Encerrar**: automaticamente ao fim do tempo ou assim que todos os parlamentares aptos registrarem voto, ou manualmente (permissão `votacoes.encerrar`). O backend calcula e grava o resultado com **hash de apuração**, atualiza a matéria (aprovada/rejeitada, tramitação) e envia ao telão a tela de resultado pelo tempo configurado (`tempo_exibicao_resultado_seg`). Ao concluir a última votação, a sessão avança para o Encerramento. Empate com desempate do Presidente: use “Registrar desempate”.
6. **Cancelar**: apenas se nenhum voto foi registrado.
7. **Detalhes da votação** (`/admin/votacoes` → Detalhes): regras, matérias, placar, hash, votos nominais (ou apenas totais na secreta), participantes e histórico de eventos.

### 2.5 Discursos e apartes

Em `/admin/sessoes/:id` → **Discursos** (ou `/admin/discursos`), com a sessão em andamento na etapa **Encerramento** (os discursos e apartes ficam bloqueados nas etapas anteriores):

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
- **Encerrar sessão**: disponível somente na etapa Encerramento e sem votações, discursos, apartes ou inscrições pendentes. Grava o encerramento e gera a **ata automática** (presentes, quórum, deliberações). A ata é editável em “Ata da sessão” e pode ser salva durante ou após a sessão.
- Após o encerramento, telão/portal exibem a situação “Encerrada”.

### 2.8 Relatórios

`/admin/relatorios`: 13 relatórios oficiais — Presença por sessão, Votação nominal, Votação secreta (totais), Resultado por matéria, Pauta das sessões, Sessões realizadas, Produção legislativa, Vereadores e vínculos, Frequência parlamentar, Discursos e tempos de fala, Apartes, Trilha de auditoria, Ocorrências e logs do sistema. Filtre por período/sessão/parlamentar etc., visualize em tela (JSON) e exporte em **CSV, XLSX ou PDF** (exige permissão de exportação; toda exportação é auditada).

### 2.9 Auditoria

`/admin/auditoria`: consulte com filtros (módulo, ação, usuário, período, texto), veja detalhes (dados, IP, sessão, justificativa) e use **“Verificar integridade”** para recalcular a cadeia de hashes e o checkpoint. O resultado “Trilha íntegra” indica que nenhum registro foi alterado, removido ou truncado. Divergências são registradas em `logs_sistema`.

### 2.10 Configurações, notificações e usuários

- **Configurações**: identidade institucional (nome, sigla, município, endereço), quórum padrão, padrões de votação/discurso/segurança e aparência do telão/portal (cores, layout, tempo de exibição de resultado, telas automáticas). Apenas campos alterados são salvos e auditados.
- **Notificações**: avisos internos (novo aparte, etc.) no ícone de sino; leitura individual ou “Marcar todas como lidas”; a equipe com `notificacoes.usar` pode enviar avisos.
- **Usuários / Perfis**: criação de contas, atribuição de perfis, redefinição de senha, criação de perfis personalizados a partir das 53 permissões.
- **Estrutura / Vereadores**: partidos, legislaturas, vínculos, mesa diretora, comissões, tipos.

## 3. Acesso parlamentar (passo a passo)

1. Não há cadastro de tablets, códigos de ativação, bloqueio ou vínculo de aparelho.
2. O parlamentar abre `https://<servidor>/tablet` em qualquer tablet, celular ou computador; o sistema conduz à tela de login.
3. Informa **e-mail e senha parlamentar** fornecidos pela administração; o sistema abre automaticamente o acesso parlamentar.
4. A administração pode desativar o usuário, redefinir a senha ou encerrar sessões em **Usuários** e **Perfis e permissões** quando necessário.
5. Ao clicar em **Sair**, o parlamentar retorna à tela de login comum do sistema para um novo acesso.

> Use janelas/perfis separados do navegador para a equipe e para os parlamentares quando usar o mesmo computador: o cookie de refresh é compartilhado entre abas do mesmo perfil.

## 4. Fluxo demonstrativo rápido

Após `npm run seed` e `npm run seed:demo` (dados fictícios):

1. Login `admin@camara.local` / `Sigep@2026` → `/admin/sessoes` → abra “SO 1/2026 — Sessão Ordinária de demonstração” (com pauta publicada) → **Iniciar sessão**.
2. Registre presenças (acesso parlamentar em `/tablet` com os usuários `vereador1..9@camara.local` / `Sigep@2026`, ou ações excepcionais do operador com justificativa). Ao concluir as presenças, a etapa avança automaticamente para a Ordem do Dia.
3. **Votações** → Preparar (ex.: nominal pública, PL 1/2026, 90 s, regras padrão) → Abrir → vote pelos tablets → a votação encerra automaticamente no último voto (ou no tempo) e a sessão avança para o Encerramento → resultado no telão e nos detalhes.
4. **Discursos** (já no Encerramento) → inscreva, inicie a fala, solicite um aparte no tablet e autorize no painel; encerre aparte e fala; então clique em **Encerrar**.
5. Abra o telão e o portal, gere relatórios (CSV/XLSX/PDF) e verifique a integridade da auditoria.

## 5. Perguntas frequentes

- **A sessão não inicia?** O início não exige quórum, mas exige pauta com ao menos uma matéria publicada; verifique se a sessão está “Agendada” e se você tem permissão `sessoes.iniciar`.
- **Não prepara ou não abre a votação?** A preparação exige sessão em andamento na etapa Ordem do Dia e presença completa (presente, justificado ou licenciado); a abertura exige também quórum de deliberação (e o `quórum específico de presença`, se preenchido na votação).
- **Não consegue inscrever discursos ou encerrar?** Discursos e apartes ficam habilitados na etapa Encerramento; o encerramento exige concluir discursos, apartes, inscrições e votações.
- **Parlamentar não vota?** Confirme presença registrada, ausência de impedimento, votação aberta dentro do prazo e se o usuário está autenticado no acesso parlamentar.
- **Não consegue entrar em `/tablet`?** Confira e-mail e senha e se o usuário está ativo e vinculado ao vereador com perfil que inclua `tablet.usar`.
- **“Voto já registrado” em votação secreta?** É proposital: o sigilo impede verificar qual foi o voto anterior, então uma segunda tentativa do mesmo parlamentar é recusada.
- **O telão ficou numa tela errada?** Verifique “Tela exibida no telão” na operação da sessão; volte para “Automática”.
- **Relatório não exporta?** Seu perfil precisa de `relatorios.exportar` (além de `relatorios.ver`).
