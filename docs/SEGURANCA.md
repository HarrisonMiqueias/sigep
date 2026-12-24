# SIGEP — Segurança

## 1. Princípios

- As regras críticas são aplicadas **no backend**; o frontend não decide permissão, apuração, prazo ou estado oficial.
- Toda entrada é validada (Zod nos schemas + validações explícitas nos serviços) e persistida com **SQL parametrizado** (`$1`, `$2`…), sem concatenação de valores do usuário.
- Segredos e credenciais nunca são retornados por listagens; hashes e criptografia protegem dados sensíveis em repouso.
- O sistema é auditável de ponta a ponta: ações sensíveis geram registros encadeados por hash e tabelas críticas são imutáveis por triggers.

## 2. Autenticação e sessões

| Controle | Implementação |
|---|---|
| Senhas | **Argon2id** (parâmetros OWASP: `memoryCost 19456`, `timeCost 2`, `parallelism 1`). Política de senha forte (`validarForcaSenha`). |
| Força bruta | Rate limit por IP (global e específico em `/api/auth`); bloqueio do usuário por 5 minutos após 5 tentativas inválidas. |
| Access token | JWT HS256 de curta duração (`JWT_EXPIRA_EM`, padrão 15 min), payload mínimo `{ sub, sid, did?, typ: 'access' }`, issuer `sigep`. Mantido **somente em memória** no frontend. |
| Refresh token | Opaco, em cookie `sigep_refresh` com `HttpOnly`, `SameSite=Strict`, `Secure` (produção), `Path=/api/auth`; armazenado apenas como hash SHA-256 em `sessoes_autenticacao`. |
| Rotação e reuso | Cada refresh é de uso único (rotacionado). Apresentar um refresh já revogado **revoga toda a família** (sessão), limitando roubo de token. |
| Revogação | Logout, troca de senha, bloqueio/desvinculação/exclusão de dispositivo, inativação de usuário e reset de senha revogam sessões. O backend verifica a sessão de autenticação e o usuário/dispositivo **a cada requisição**. |
| Separação de perfis | Usuário somente-vereador não entra no painel administrativo (`403 USE_O_TABLET`). Rotas administrativas exigem permissão específica; o token de tablet só é aceito em rotas de tablet/voto com dispositivo ativo vinculado ao mesmo vereador. |
| Dispositivos | Ativação por código de uso único + segredo gerado pelo próprio tablet; código e segredo armazenados apenas como hash; código expira em 7 dias; bloqueio revoga sessões e derruba o socket do dispositivo. |

## 3. Proteções web (OWASP)

### CSRF

- O access token não trafega em cookie: vai em `Authorization: Bearer`, fora do alcance de requisições cross-site.
- O cookie de refresh é `HttpOnly`, `SameSite=Strict`, restrito a `Path=/api/auth`; a API aceita somente origens da lista `CORS_ORIGINS` (sem curinga). Requisições cross-origin de origens não listadas são bloqueadas pelo CORS do Express e do Socket.IO.
- O refresh rotativo com detecção de reuso limita o impacto de um eventual vazamento do cookie.

### XSS

- Frontend React com escape automático; não há uso de HTML não sanitizado; CSP da API via Helmet (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) e cabeçalhos de segurança no Nginx (HSTS, `nosniff`, `X-Frame-Options`).
- Uploads são servidos de `/uploads` com `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: cross-origin` e `Content-Security-Policy: default-src 'none'; sandbox`, impedindo execução como HTML/JS.
- Aceita-se apenas formatos verificados por **assinatura binária** (PNG, JPEG, WebP, PDF).

### SQL Injection

- 100% das consultas usam parâmetros (`$1`, `$2`…) via `q`, `q1`, `exec`; nomes de tabela/coluna são fixos no código. Não há interpolação de entrada do usuário em SQL.
- Erros do PostgreSQL não expõem detalhes internos ao cliente (mensagem padronizada no middleware de erro; detalhes técnicos vão para `logs_sistema`).

### Autorização (IDOR)

- Toda rota autenticada verifica permissão no backend e vínculo do recurso (ex.: tablet só acessa a sessão da qual participa; votante precisa ser participante/presente e não impedido).
- IDs são UUID validados antes do uso; recursos inexistentes retornam 404.

### Uploads e arquivos

- Validação por conteúdo real (magic bytes), limites de 3 MB (fotos) e 15 MB (documentos), nomes aleatórios UUID em `STORAGE_DIR/uploads`, sem listagem de diretório, `dotfiles: deny`.
- O Nginx limita o corpo a 18 MB (`client_max_body_size`).

### Dados pessoais (PII)

- CPF: hash (busca/unicidade) + criptografia autenticada **AES-256-GCM** com chave derivada de `PII_KEY`; exibição mascarada; acesso ao CPF completo exige permissão `vereadores.ver_cpf` e é auditado.
- Senhas (Argon2id), códigos de ativação, segredos de dispositivo e refresh tokens nunca são armazenados em claro.
- Telão e portal são públicos e recebem apenas dados públicos (sem CPF, e-mail, voto secreto individual ou dados internos).
- **Votação secreta**: o voto é gravado em `votos_sigilosos (id, votacao_id, voto)` sem qualquer vínculo com o votante; a participação usa `votacao_participantes.votou_em`. API, painel, telão e relatórios nunca expõem o voto individual secreto. Em `votacao_votos` (pública) há unicidade por votante e votação.

## 4. Integridade e auditoria

- **Cadeia de hashes** em `auditoria`: cada registro contém `hash_anterior` e `hash = SHA-256(campos + hash_anterior)`; checkpoints em `auditoria_integridade`.
- **Triggers append-only** bloqueiam UPDATE/DELETE/TRUNCATE em `auditoria`, `votacao_eventos`, `votacao_votos`, `votos_sigilosos`, `discurso_eventos`, `sessao_eventos`, `sessao_presenca_eventos` e `materias_tramitacoes` (erro `55000`); `votacao_resultados` é protegida por trigger; a auditoria também impede exclusão/truncamento.
- **Hash de apuração** em `votacao_resultados.hash_apuracao` referencia os dados do resultado.
- **Verificação** em `GET /api/auditoria/verificar`: recalcula a cadeia e compara com o checkpoint; divergências são registradas em `logs_sistema`.
- Ações auditadas incluem login/logout, falhas e bloqueios, sessão (criar/iniciar/suspender/retomar/encerrar/cancelar/etapa/tela/ata), presença excepcional, matérias/pauta, preparação/abertura/voto/encerramento/cancelamento/desempate/impedimento de votação, discursos/apartes, dispositivos (criar/vincular/ativar/regenerar/bloquear/desvincular), usuários/perfis, configurações, exportação de relatórios e visualização de CPF completo.

## 5. Cabeçalhos e transporte

- Produção sempre em **HTTPS** (Nginx TLS 1.2/1.3) com redirecionamento 80→443, HSTS, `Referrer-Policy` e `X-Frame-Options: DENY`.
- `TRUST_PROXY=1` para obter IP real atrás do Nginx; `COOKIE_SECURE=true` para o cookie de refresh exigir TLS.
- Socket.IO restrito às origens permitidas, autenticado pelo mesmo JWT e com salas segregadas (público × equipe × dispositivo × usuário).
- Helmet na API com CSP restritiva; `x-powered-by` desabilitado.

## 6. Segredos e configuração

- `NODE_ENV=production` **exige** `JWT_SECRET` com ≥ 32 caracteres e `PII_KEY` com exatamente 64 hexadecimais; o processo não inicia sem eles.
- `/etc/sigep/sigep.env` com permissão `640 root:sigep` (systemd `EnvironmentFile`); nunca versione `.env` real.
- `backend/.env.example` e `deploy/sigep.env.example` contêm apenas valores de exemplo.
- Recomenda-se rotação periódica de `JWT_SECRET`, `PII_KEY` (requer plano de re-criptografia do CPF — mantenha a chave anterior para leitura ou re-sigile antes de trocar) e senhas de banco/administrador.
- Permissão de escrita do serviço restrita a `STORAGE_DIR` e logs (`ProtectSystem=strict`, `ReadWritePaths`).

## 7. Matriz resumida de permissões (7 perfis padrão)

| Perfil | Permissões |
|---|---|
| Superadministrador | 55 (todas) |
| Administrador | 54 (todas exceto a reservada ao superadmin em perfis/permissões) |
| Presidente | 32 (operação da sessão, votação, discurso, relatórios, painel...) |
| Operador do Plenário | 29 (operação da sessão, presença, telão, dispositivos, discursos) |
| Secretaria Legislativa | 24 (matérias, pauta, sessões, relatórios) |
| Vereador | 1 (`tablet.usar`) |
| Cidadão | 0 |

Perfis personalizados podem ser criados com qualquer subconjunto das 55 permissões; alterações valem imediatamente porque as permissões são recarregadas do banco a cada requisição.

## 8. Checklist de produção

- [ ] HTTPS com certificado confiável (público ou CA interna distribuída nos tablets).
- [ ] `JWT_SECRET` e `PII_KEY` gerados aleatoriamente e guardados em `/etc/sigep/sigep.env` (640).
- [ ] Senha inicial do administrador forte e trocada após o primeiro acesso; `deve_trocar_senha` quando aplicável.
- [ ] Portas 4000 e 5432 acessíveis apenas localmente; firewall liberando só 80/443.
- [ ] PostgreSQL com usuário dedicado e senha forte; backups automáticos verificados (`scripts/backup.sh` + timer) e cópia externa.
- [ ] `CORS_ORIGINS` e `APP_URL` somente com o domínio oficial HTTPS.
- [ ] `COOKIE_SECURE=true` e `TRUST_PROXY=1`.
- [ ] Monitoramento do `/api/health` (`scripts/healthcheck.sh`) e dos logs (`journalctl -u sigep-backend`).
- [ ] Testes automatizados executados na versão implantada (`cd backend && npm test`).
- [ ] Revisão periódica da trilha de auditoria e verificação de integridade.
- [ ] Plano de resposta a incidentes: revogar sessões (bloquear dispositivos, redefinir senhas), preservar logs/backups.

## 9. Limitações e recomendações

- A responsabilidade por TLS, firewall e segurança física dos tablets é da implantação.
- Em tablets compartilhados, use o bloqueio de dispositivo ao final do mandato/sessão e desvincule ao trocar o parlamentar.
- Faça cópias externas dos backups (o backup local sozinho não protege contra perda do servidor).
- Revise periodicamente perfis e usuários ativos; remova vínculos de parlamentares que deixarem a Casa.
- A votação secreta protege o sigilo no nível de dados/API; segurança física do tablet e do login do parlamentar continua sendo necessária.
