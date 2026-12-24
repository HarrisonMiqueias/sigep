import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, auth, prepararSessao,
  SENHA_ADMIN,
} from './helpers.js';
import { q, q1, exec } from '../src/config/database.js';

const cookieBruto = (res) => {
  const linhas = [].concat(res.headers['set-cookie'] || []).flat();
  const linha = linhas.find((l) => String(l).startsWith('sigep_refresh='));
  return linha ? String(linha).split(';')[0] : null;
};

describe('Autenticação, sessões, permissões, dispositivos, uploads e auditoria', () => {
  let app;
  let admin;
  let perfilOperador;
  let perfilAdmin;

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    const perfis = await supertest(app).get('/api/perfis').set(auth(admin.token));
    perfilOperador = perfis.body.itens.find((p) => p.nome === 'Operador do Plenário');
    perfilAdmin = perfis.body.itens.find((p) => p.nome === 'Administrador');
    expect(perfilOperador).toBeTruthy();
    expect(perfilAdmin).toBeTruthy();
  });

  it('realiza login administrativo com cookie httpOnly e expõe /auth/me sem segredos', async () => {
    const agent = supertest.agent(app);
    const r = await agent.post('/api/auth/login').send({ email: 'admin@camara.local', senha: SENHA_ADMIN });
    expect(r.status).toBe(200);
    expect(typeof r.body.accessToken).toBe('string');
    expect(r.body.accessToken.split('.')).toHaveLength(3);
    expect(r.body.refreshExpiraEm).toBeTruthy();
    expect(r.body.usuario.email).toBe('admin@camara.local');
    expect(r.body.usuario.superadmin).toBe(true);
    expect(r.body.refreshToken).toBeUndefined();

    const setCookie = [].concat(r.headers['set-cookie'] || []).flat().join(';');
    expect(setCookie).toMatch(/sigep_refresh=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);

    const me = await agent.get('/api/auth/me').set(auth(r.body.accessToken));
    expect(me.status).toBe(200);
    expect(me.body.usuario.email).toBe('admin@camara.local');
    expect(JSON.stringify(me.body)).not.toMatch(/senha_hash|refresh_token_hash|deviceSecret/i);
    expect(me.body.contextoServidor.instituicao.nome).toBeTruthy();

    // Rota protegida sem token e com token adulterado
    expect((await supertest(app).get('/api/usuarios')).status).toBe(401);
    expect((await supertest(app).get('/api/usuarios').set(auth('token.invalido.aqui'))).status).toBe(401);
  });

  it('bloqueia temporariamente o usuário após 5 tentativas de login inválidas', async () => {
    const email = 'bloqueio.login@teste.local';
    const criado = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Usuário Bloqueio', email, senha: 'Operador@2026', ativo: true, deveTrocarSenha: false, perfis: [perfilOperador.id],
    });
    expect(criado.status).toBe(201);

    for (let i = 1; i <= 5; i += 1) {
      const r = await supertest(app).post('/api/auth/login').send({ email, senha: 'SenhaErrada@1' });
      expect(r.status).toBe(401);
      expect(r.body.erro.codigo).toBe('CREDENCIAIS_INVALIDAS');
    }
    const bloqueado = await supertest(app).post('/api/auth/login').send({ email, senha: 'Operador@2026' });
    expect(bloqueado.status).toBe(429);
    expect(bloqueado.body.erro.codigo).toBe('USUARIO_BLOQUEADO_TEMPORARIAMENTE');

    const row = await q1('SELECT tentativas_falhas, bloqueado_ate FROM usuarios WHERE email = $1', [email]);
    expect(row.bloqueado_ate).toBeTruthy();
  });

  it('rotaciona o refresh token, detecta reutilização e revoga a família', async () => {
    const agent = supertest.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: 'admin@camara.local', senha: SENHA_ADMIN });
    expect(login.status).toBe(200);
    const cookieOriginal = cookieBruto(login);
    expect(cookieOriginal).toBeTruthy();

    const r1 = await agent.post('/api/auth/refresh').send({});
    expect(r1.status).toBe(200);
    expect(r1.body.accessToken).toBeTruthy();
    const cookieRotacionado = cookieBruto(r1);
    expect(cookieRotacionado).toBeTruthy();
    expect(cookieRotacionado).not.toBe(cookieOriginal);

    // Reutilizar o cookie antigo (já rotacionado) → rejeitado e revoga toda a família
    const reuso = await supertest(app).post('/api/auth/refresh').set('Cookie', cookieOriginal).send({});
    expect(reuso.status).toBe(401);
    expect(reuso.body.erro.codigo).toBe('REFRESH_REUTILIZADO');

    // O refresh mais recente da mesma família também foi revogado
    const apos = await supertest(app).post('/api/auth/refresh').set('Cookie', cookieRotacionado).send({});
    expect(apos.status).toBe(401);
    expect(['REFRESH_INVALIDO', 'REFRESH_REUTILIZADO']).toContain(apos.body.erro.codigo);

    // Logout revoga a sessão
    const agent2 = supertest.agent(app);
    const login2 = await agent2.post('/api/auth/login').send({ email: 'admin@camara.local', senha: SENHA_ADMIN });
    expect(login2.status).toBe(200);
    const cookie2 = cookieBruto(login2);
    const logout = await agent2.post('/api/auth/logout').send({});
    expect(logout.status).toBe(200);
    expect(logout.body.encerrado).toBe(true);
    const depoisLogout = await supertest(app).post('/api/auth/refresh').set('Cookie', cookie2).send({});
    expect(depoisLogout.status).toBe(401);
  });

  it('permite alterar a própria senha e invalida as demais sessões do usuário', async () => {
    const email = 'troca.senha@teste.local';
    const criado = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Usuário Troca Senha', email, senha: 'Operador@2026', ativo: true, deveTrocarSenha: false, perfis: [perfilOperador.id],
    });
    expect(criado.status).toBe(201);

    const outroDispositivo = supertest.agent(app);
    const loginOutro = await outroDispositivo.post('/api/auth/login').send({ email, senha: 'Operador@2026' });
    expect(loginOutro.status).toBe(200);
    const cookieOutro = cookieBruto(loginOutro);

    const agent = supertest.agent(app);
    const login = await agent.post('/api/auth/login').send({ email, senha: 'Operador@2026' });
    expect(login.status).toBe(200);

    const errada = await agent.post('/api/auth/alterar-senha').set(auth(login.body.accessToken)).send({
      senhaAtual: 'SenhaErrada@1', novaSenha: 'NovaSenha@2026',
    });
    expect(errada.status).toBe(401);
    expect(errada.body.erro.codigo).toBe('SENHA_ATUAL_INCORRETA');

    const ok = await agent.post('/api/auth/alterar-senha').set(auth(login.body.accessToken)).send({
      senhaAtual: 'Operador@2026', novaSenha: 'NovaSenha@2026',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);

    // Sessão de refresh de outro dispositivo foi revogada
    const refreshOutro = await supertest(app).post('/api/auth/refresh').set('Cookie', cookieOutro).send({});
    expect(refreshOutro.status).toBe(401);

    // Senha antiga não funciona, nova funciona
    expect((await supertest(app).post('/api/auth/login').send({ email, senha: 'Operador@2026' })).status).toBe(401);
    expect((await supertest(app).post('/api/auth/login').send({ email, senha: 'NovaSenha@2026' })).status).toBe(200);
  });

  it('aplica permissões do perfil e permite criar perfil com permissões restritas', async () => {
    // Operador do Plenário não administra usuários/auditoria/vereadores
    const criado = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Operadora do Plenário', email: 'operador@teste.local', senha: 'Plenario@2026', ativo: true, deveTrocarSenha: false, perfis: [perfilOperador.id],
    });
    expect(criado.status).toBe(201);
    const login = await supertest(app).post('/api/auth/login').send({ email: 'operador@teste.local', senha: 'Plenario@2026' });
    expect(login.status).toBe(200);
    const token = login.body.accessToken;

    expect((await supertest(app).get('/api/auditoria').set(auth(token))).status).toBe(403);
    expect((await supertest(app).get('/api/usuarios').set(auth(token))).status).toBe(403);
    expect((await supertest(app).post('/api/vereadores').set(auth(token)).send({})).status).toBe(403);
    expect((await supertest(app).get('/api/dashboard').set(auth(token))).status).toBe(200);

    // Perfil customizado com apenas dashboard.ver
    const perfil = await supertest(app).post('/api/perfis').set(auth(admin.token)).send({
      nome: 'Consulta de Dashboard', descricao: 'Apenas dashboard', permissoes: ['dashboard.ver'],
    });
    expect(perfil.status).toBe(201);
    const perfilDetalhe = await supertest(app).get(`/api/perfis/${perfil.body.id || perfil.body.perfil?.id}`).set(auth(admin.token));
    const perfis = await supertest(app).get('/api/perfis').set(auth(admin.token));
    const alvo = perfis.body.itens.find((p) => p.nome === 'Consulta de Dashboard');
    expect(alvo).toBeTruthy();
    expect(perfilDetalhe.status).toBe(200);

    const u = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Consulta Restrita', email: 'consulta@teste.local', senha: 'Acesso@2026', ativo: true, deveTrocarSenha: false, perfis: [alvo.id],
    });
    expect(u.status).toBe(201);
    const loginRestrito = await supertest(app).post('/api/auth/login').send({ email: 'consulta@teste.local', senha: 'Acesso@2026' });
    expect(loginRestrito.status).toBe(200);
    const t = loginRestrito.body.accessToken;
    expect((await supertest(app).get('/api/dashboard').set(auth(t))).status).toBe(200);
    expect((await supertest(app).get('/api/vereadores').set(auth(t))).status).toBe(403);
    expect((await supertest(app).get('/api/sessoes').set(auth(t))).status).toBe(403);
    expect((await supertest(app).get('/api/relatorios/presenca').set(auth(t))).status).toBe(403);
  });

  describe('dispositivos, tablets e permissões do parlamentar', () => {
    let estrutura;
    beforeAll(async () => {
      estrutura = await criarEstrutura(app, admin.token, 2);
    });

    it('exige ativação por código + segredo, vincula ao parlamentar e bloqueia login de vereador sem tablet', async () => {
      const t1 = estrutura.tablets[0];
      const t2 = estrutura.tablets[1];

      // Vereador não acessa área administrativa apenas com e-mail e senha
      const semTablet = await supertest(app).post('/api/auth/login').send({ email: t1.email, senha: 'Vereador@2026' });
      expect(semTablet.status).toBe(403);
      expect(semTablet.body.erro.codigo).toBe('USE_O_TABLET');

      // Segredo errado não autentica
      const segredoErrado = await supertest(app).post('/api/auth/login').send({
        email: t1.email, senha: 'Vereador@2026', deviceId: t1.dispositivoId, deviceSecret: 'x'.repeat(48),
      });
      expect([401, 403]).toContain(segredoErrado.status);

      // Tablet de um parlamentar não pode ser usado por outro
      const cruzado = await supertest(app).post('/api/auth/login').send({
        email: t2.email, senha: 'Vereador@2026', deviceId: t1.dispositivoId, deviceSecret: t1.deviceSecret,
      });
      expect(cruzado.status).toBe(403);
      expect(cruzado.body.erro.codigo).toBe('DISPOSITIVO_DE_OUTRO_PARLAMENTAR');

      // Código de ativação não pode ser reutilizado
      const codigos = await q1(
        `SELECT count(*)::int AS total FROM dispositivos
          WHERE id = $1 AND situacao = 'ativo' AND codigo_ativacao_hash IS NULL`,
        [t1.dispositivoId],
      );
      expect(codigos.total).toBe(1);

      // Login de tablet válido e contexto
      const ctx = await supertest(app).get('/api/tablet/contexto').set(auth(t1.token));
      expect(ctx.status).toBe(200);
      expect(ctx.body.vereador.id).toBe(t1.vereadorId);
      expect(ctx.body).toHaveProperty('sessao');
      expect(ctx.body).toHaveProperty('servidorEm');

      // Token de tablet não acessa rotas administrativas
      expect((await supertest(app).get('/api/auditoria').set(auth(t1.token))).status).toBe(403);
      expect((await supertest(app).get('/api/usuarios').set(auth(t1.token))).status).toBe(403);
      expect((await supertest(app).post('/api/votacoes').set(auth(t1.token)).send({})).status).toBe(403);
      expect((await supertest(app).post('/api/dispositivos').set(auth(t1.token)).send({ nome: 'x' })).status).toBe(403);

      // Endpoints de tablet exigem token de tablet (admin não é parlamentar)
      expect((await supertest(app).post('/api/votacoes/qualquer/votos').set(auth(admin.token)).send({ voto: 'sim' })).status).toBeGreaterThanOrEqual(400);
      expect((await supertest(app).get('/api/tablet/contexto').set(auth(admin.token))).status).toBe(403);
    });

    it('renova sessão de tablet somente com as credenciais do dispositivo e bloqueia tablet revogado', async () => {
      const t1 = estrutura.tablets[0];
      const agent = supertest.agent(app);
      const login = await agent.post('/api/auth/login').send({
        email: t1.email, senha: 'Vereador@2026', deviceId: t1.dispositivoId, deviceSecret: t1.deviceSecret,
      });
      expect(login.status).toBe(200);
      const refreshOk = await agent.post('/api/auth/refresh').send({ deviceId: t1.dispositivoId, deviceSecret: t1.deviceSecret });
      expect(refreshOk.status).toBe(200);
      expect(refreshOk.body.usuario.vereador.id).toBe(t1.vereadorId);

      // Sem credenciais do dispositivo o refresh falha e revoga a sessão
      const agentSem = supertest.agent(app);
      const login2 = await agentSem.post('/api/auth/login').send({
        email: t1.email, senha: 'Vereador@2026', deviceId: t1.dispositivoId, deviceSecret: t1.deviceSecret,
      });
      expect(login2.status).toBe(200);
      const refreshSem = await agentSem.post('/api/auth/refresh').send({});
      expect([400, 401, 403]).toContain(refreshSem.status);

      // Bloquear tablet impede novo login
      const t2 = estrutura.tablets[1];
      const bloq = await supertest(app).post(`/api/dispositivos/${t2.dispositivoId}/bloquear`).set(auth(admin.token)).send({ motivo: 'Teste de bloqueio remoto.' });
      expect(bloq.status).toBe(200);
      const loginBloqueado = await supertest(app).post('/api/auth/login').send({
        email: t2.email, senha: 'Vereador@2026', deviceId: t2.dispositivoId, deviceSecret: t2.deviceSecret,
      });
      expect(loginBloqueado.status).toBeGreaterThanOrEqual(400);
      await supertest(app).post(`/api/dispositivos/${t2.dispositivoId}/desbloquear`).set(auth(admin.token)).send({ motivo: 'Fim do teste de bloqueio.' });
    });

    it('valida ativação de dispositivo pendente sem parlamentar e código expirado/inválido', async () => {
      const pendente = await supertest(app).post('/api/dispositivos').set(auth(admin.token)).send({ nome: 'Tablet sem vínculo' });
      expect(pendente.status).toBe(201);
      expect(pendente.body.codigoAtivacao).toBeTruthy();
      const ativ = await supertest(app).post('/api/dispositivos/ativar').send({
        codigoAtivacao: pendente.body.codigoAtivacao, deviceSecret: 's'.repeat(48),
      });
      expect(ativ.status).toBe(409);
      expect(ativ.body.erro.codigo).toBe('DISPOSITIVO_SEM_VEREADOR');

      const invalido = await supertest(app).post('/api/dispositivos/ativar').send({
        codigoAtivacao: 'AAAA-0000', deviceSecret: 's'.repeat(48),
      });
      expect(invalido.status).toBe(400);
      expect(invalido.body.erro.codigo).toBe('CODIGO_INVALIDO');

      const curto = await supertest(app).post('/api/dispositivos/ativar').send({
        codigoAtivacao: 'AAAA-0000', deviceSecret: 'curto',
      });
      expect(curto.status).toBe(400);
    });
  });

  it('valida upload de foto por assinatura binária e rejeita conteúdo falso', async () => {
    const png1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );

    const falso = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .field('finalidade', 'teste')
      .attach('foto', Buffer.from('conteudo que não é imagem'), { filename: 'falso.png', contentType: 'image/png' });
    expect(falso.status).toBe(400);
    expect(falso.body.erro.codigo).toBe('ARQUIVO_NAO_PERMITIDO');

    const valido = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', png1x1, { filename: 'foto.png', contentType: 'image/png' });
    expect(valido.status).toBe(201);
    expect(valido.body.url).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
    expect(valido.body.mime).toBe('image/png');

    const servido = await supertest(app).get(valido.body.url);
    expect(servido.status).toBe(200);
    expect(servido.headers['content-type']).toMatch(/image\/png/);
    expect(servido.headers['x-content-type-options']).toBe('nosniff');

    // Sem permissão de upload
    const semPerfil = await supertest(app).post('/api/uploads/foto').attach('foto', png1x1, { filename: 'foto.png', contentType: 'image/png' });
    expect(semPerfil.status).toBe(401);

    // SVG é proibido mesmo com assinatura declarada
    const svg = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), {
        filename: 'x.png', contentType: 'image/png',
      });
    expect(svg.status).toBe(400);
  });

  it('audita ações com cadeia de hashes e detecta adulteração do checkpoint', async () => {
    const lista = await supertest(app).get('/api/auditoria?limite=10').set(auth(admin.token));
    expect(lista.status).toBe(200);
    expect(lista.body.itens.length).toBeGreaterThan(0);
    const item = lista.body.itens[0];
    expect(item.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(item.hash_anterior).toMatch(/^[0-9a-f]{64}$/);

    const integro = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(integro.status).toBe(200);
    expect(integro.body.ok).toBe(true);
    expect(integro.body.total).toBeGreaterThan(0);

    // Contém eventos sensíveis de login, dispositivo e upload
    const acoes = await q("SELECT DISTINCT acao FROM auditoria ORDER BY acao");
    const nomes = acoes.map((a) => a.acao);
    expect(nomes).toEqual(expect.arrayContaining(['auth.login_falhou', 'dispositivo.ativado', 'arquivo.foto_enviada']));

    const original = await q1('SELECT ultimo_id, ultimo_hash, total FROM auditoria_integridade WHERE id = 1');
    try {
      await exec("UPDATE auditoria_integridade SET ultimo_hash = repeat('0', 64) WHERE id = 1");
      const adulterado = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
      expect(adulterado.status).toBe(200);
      expect(adulterado.body.ok).toBe(false);
      expect(adulterado.body.motivo).toBe('CHECKPOINT_DIVERGENTE');
    } finally {
      await exec('UPDATE auditoria_integridade SET ultimo_id = $1, ultimo_hash = $2, total = $3 WHERE id = 1', [
        original.ultimo_id, original.ultimo_hash, original.total,
      ]);
    }
    const restaurado = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(restaurado.body.ok).toBe(true);
  });

  it('persiste configurações públicas do painel e expõe /painel/config e /publico/portal', async () => {
    const antes = await supertest(app).get('/api/configuracoes').set(auth(admin.token));
    expect(antes.status).toBe(200);
    expect(antes.body.valores).toBeTruthy();
    expect(antes.body.valores.instituicao).toBeTruthy();
    expect(antes.body.painel).toBeTruthy();

    const put = await supertest(app).put('/api/configuracoes').set(auth(admin.token)).send({
      instituicao: { nome: 'Câmara Municipal de Testes' },
      painel: { nome_institucional: 'Painel de Testes', cor_primaria: '#112233', tempo_exibicao_resultado_seg: 20 },
    });
    expect(put.status).toBe(200);
    expect(put.body.chaves).toEqual(expect.arrayContaining(['instituicao', 'painel']));
    expect(put.body.painel.cor_primaria).toBe('#112233');

    const publico = await supertest(app).get('/api/painel/config');
    expect(publico.status).toBe(200);
    expect(publico.body.cor_primaria).toBe('#112233');
    expect(publico.body.nome_institucional).toBe('Painel de Testes');

    const portal = await supertest(app).get('/api/publico/portal');
    expect(portal.status).toBe(200);
    expect(JSON.stringify(portal.body)).not.toMatch(/senha_hash|cpf_criptografado|deviceSecret/i);

    // Sem permissão de configurações
    const negado = await supertest(app).put('/api/configuracoes').send({ instituicao: { nome: 'X' } });
    expect(negado.status).toBe(401);
  });
});
