import supertest from 'supertest';
import { criarApp } from '../src/app.js';
import { resetarSchema, rodarMigrations } from '../src/db/migrator.js';
import { executarSeedBase } from '../src/db/seeds/base.js';

export const SENHA_ADMIN = 'Sigep@2026';
export const SENHA_VEReador = 'Vereador@2026';

/** Recria o banco de testes e aplica migrations + seed base. */
export async function prepararBancoBase() {
  await resetarSchema();
  await rodarMigrations();
  await executarSeedBase();
}

export function criarAppTeste() {
  return criarApp();
}

export const auth = (token) => ({ Authorization: `Bearer ${token}` });

/** Extrai o valor de um cookie `sigep_refresh` de um header set-cookie. */
export function extrairCookieRefresh(res) {
  const linhas = []
    .concat(res.headers['set-cookie'] || [])
    .flat();
  const linha = linhas.find((l) => String(l).startsWith('sigep_refresh='));
  if (!linha) return null;
  return decodeURIComponent(String(linha).split(';')[0].split('=').slice(1).join('='));
}

export function cabecalhoSetCookieRefresh(res) {
  const linhas = []
    .concat(res.headers['set-cookie'] || [])
    .flat();
  return String(linhas.find((l) => String(l).startsWith('sigep_refresh=')) || '');
}

export async function loginStaff(app, email = 'admin@camara.local', senha = SENHA_ADMIN) {
  const agent = supertest.agent(app);
  const r = await agent.post('/api/auth/login').send({ email, senha });
  if (r.status !== 200) {
    throw new Error(`Login administrativo falhou (${r.status}): ${JSON.stringify(r.body)}`);
  }
  return { agent, token: r.body.accessToken, usuario: r.body.usuario, refreshToken: extrairCookieRefresh(r) };
}

/** Gera um CPF válido e único a partir de um número base (1 a 999999999). */
export function gerarCpf(base = 1) {
  const n = String(base).padStart(9, '0').slice(-9);
  const d = n.split('').map(Number);
  const dv = (arr, pesoInicial) => {
    const soma = arr.reduce((acc, v, i) => acc + v * (pesoInicial - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  const d1 = dv(d, 10);
  const d2 = dv([...d, d1], 11);
  return `${n}${d1}${d2}`;
}

export function segredoDispositivo(seed = 'tablet') {
  const base = `sigep-${seed}-device-secret-`.padEnd(48, 'x');
  return base.slice(0, 56);
}

/**
 * Cria a estrutura parlamentar mínima para os testes:
 * partido, legislatura, N vereadores com vínculo, usuários com perfil Vereador,
 * tablets ativados e sessões de login dos tablets.
 */
export async function criarEstrutura(app, adminToken, n = 9) {
  const partido = await supertest(app)
    .post('/api/partidos')
    .set(auth(adminToken))
    .send({ nome: 'Partido de Teste', sigla: 'PTX', numero: 55, cor: '#1f6feb' });
  if (partido.status !== 201) throw new Error(`criar partido: ${partido.status} ${JSON.stringify(partido.body)}`);

  const legislatura = await supertest(app)
    .post('/api/legislaturas')
    .set(auth(adminToken))
    .send({
      numero: 1,
      anoInicio: 2025,
      anoFim: 2028,
      numeroVagas: n,
      ativa: true,
      dataInicio: '2025-01-01',
      dataFim: '2028-12-31',
      observacao: 'Legislatura criada pela suíte de testes.',
    });
  if (legislatura.status !== 201) throw new Error(`criar legislatura: ${legislatura.status} ${JSON.stringify(legislatura.body)}`);

  const perfis = await supertest(app).get('/api/perfis').set(auth(adminToken));
  const perfilVereador = perfis.body.itens.find((p) => p.nome === 'Vereador');
  if (!perfilVereador) throw new Error('Perfil Vereador não encontrado no seed base.');

  const tablets = [];
  for (let i = 0; i < n; i += 1) {
    const nomeParlamentar = `Vereador Teste ${i + 1}`;
    const email = `vereador${i + 1}@teste.local`;
    const cpf = gerarCpf(1000 + i);

    const v = await supertest(app)
      .post('/api/vereadores')
      .set(auth(adminToken))
      .send({
        nomeCompleto: `Vereador de Teste Número ${i + 1}`,
        nomeParlamentar,
        cpf,
        email,
        situacao: 'ativo',
        vinculo: {
          legislaturaId: legislatura.body.id,
          partidoId: partido.body.id,
          vagaNumero: i + 1,
          dataInicio: '2025-01-01',
          situacao: 'exercicio',
        },
      });
    if (v.status !== 201) throw new Error(`criar vereador ${i + 1}: ${v.status} ${JSON.stringify(v.body)}`);
    const vereadorId = v.body.id;

    const u = await supertest(app)
      .post('/api/usuarios')
      .set(auth(adminToken))
      .send({
        nome: nomeParlamentar,
        email,
        senha: SENHA_VEReador,
        ativo: true,
        deveTrocarSenha: false,
        perfis: [perfilVereador.id],
        vereadorId,
      });
    if (u.status !== 201) throw new Error(`criar usuário ${i + 1}: ${u.status} ${JSON.stringify(u.body)}`);
    const usuarioId = u.body.id;

    const d = await supertest(app)
      .post('/api/dispositivos')
      .set(auth(adminToken))
      .send({ nome: `Tablet de Teste ${i + 1}`, vereadorId, descricao: 'Tablet da suíte automatizada.' });
    if (d.status !== 201) throw new Error(`criar dispositivo ${i + 1}: ${d.status} ${JSON.stringify(d.body)}`);
    const codigoAtivacao = d.body.codigoAtivacao;
    const dispositivoId = d.body.dispositivo.id;
    const deviceSecret = segredoDispositivo(i + 1);

    const ativ = await supertest(app)
      .post('/api/dispositivos/ativar')
      .send({ codigoAtivacao, deviceSecret });
    if (ativ.status !== 200) throw new Error(`ativar dispositivo ${i + 1}: ${ativ.status} ${JSON.stringify(ativ.body)}`);

    const agent = supertest.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email, senha: SENHA_VEReador, deviceId: dispositivoId, deviceSecret });
    if (login.status !== 200) throw new Error(`login tablet ${i + 1}: ${login.status} ${JSON.stringify(login.body)}`);

    tablets.push({
      indice: i,
      vereadorId,
      usuarioId,
      nome: nomeParlamentar,
      email,
      cpf,
      dispositivoId,
      deviceSecret,
      agent,
      token: login.body.accessToken,
      refreshToken: extrairCookieRefresh(login),
    });
  }

  // Mesa diretora: presidente = primeiro vereador
  const mesa = await supertest(app)
    .post('/api/mesa-diretora')
    .set(auth(adminToken))
    .send({ legislaturaId: legislatura.body.id, vereadorId: tablets[0].vereadorId, cargo: 'presidente', dataInicio: '2025-01-01' });
  if (mesa.status !== 201) throw new Error(`criar mesa: ${mesa.status} ${JSON.stringify(mesa.body)}`);

  return {
    partido: partido.body,
    legislatura: legislatura.body,
    perfilVereador,
    tablets,
  };
}

/** Cria sessão, matérias, pauta publicada e (opcionalmente) inicia e registra presenças. */
export async function prepararSessao(app, adminToken, estrutura, { nMaterias = 10, iniciar = false, presenca = false } = {}) {
  const tiposSessoes = await supertest(app).get('/api/tipos-sessoes').set(auth(adminToken));
  const tipoSessao = tiposSessoes.body.itens.find((t) => t.sigla === 'SO') || tiposSessoes.body.itens[0];
  const tiposMaterias = await supertest(app).get('/api/tipos-materias').set(auth(adminToken));
  const tipoMateria = tiposMaterias.body.itens.find((t) => t.sigla === 'PL') || tiposMaterias.body.itens[0];
  const tiposDiscursos = await supertest(app).get('/api/tipos-discursos').set(auth(adminToken));

  const hoje = new Date().toISOString().slice(0, 10);
  const sessaoRes = await supertest(app)
    .post('/api/sessoes')
    .set(auth(adminToken))
    .send({
      tipoSessaoId: tipoSessao.id,
      legislaturaId: estrutura.legislatura.id,
      data: hoje,
      horarioPrevisto: '19:00',
      titulo: 'Sessão Ordinária da Suíte de Testes',
      local: 'Plenário da Câmara de Testes',
      presidenteId: estrutura.tablets[0].vereadorId,
      observacoes: 'Sessão criada automaticamente pelos testes.',
    });
  if (sessaoRes.status !== 201) throw new Error(`criar sessão: ${sessaoRes.status} ${JSON.stringify(sessaoRes.body)}`);
  const sessao = sessaoRes.body;

  const materias = [];
  for (let i = 0; i < nMaterias; i += 1) {
    const m = await supertest(app)
      .post('/api/materias')
      .set(auth(adminToken))
      .send({
        tipoMateriaId: tipoMateria.id,
        ano: 2026,
        numero: i + 1,
        ementa: `Matéria de teste número ${i + 1}: dispõe sobre assunto de interesse público municipal.`,
        textoIntegral: `Texto integral da matéria de teste ${i + 1}.`,
        autores: [{ vereadorId: estrutura.tablets[i % estrutura.tablets.length].vereadorId, tipo: 'autor' }],
      });
    if (m.status !== 201) throw new Error(`criar matéria ${i + 1}: ${m.status} ${JSON.stringify(m.body)}`);
    const add = await supertest(app)
      .post(`/api/pautas/${sessao.id}/itens`)
      .set(auth(adminToken))
      .send({ materiaId: m.body.id, etapa: 'ordem_do_dia', observacao: `Item ${i + 1} da pauta de teste.` });
    if (add.status !== 201) throw new Error(`adicionar pauta: ${add.status} ${JSON.stringify(add.body)}`);
    materias.push(m.body);
  }

  const pub = await supertest(app).post(`/api/pautas/${sessao.id}/publicar`).set(auth(adminToken)).send({});
  if (pub.status !== 200) throw new Error(`publicar pauta: ${pub.status} ${JSON.stringify(pub.body)}`);

  if (iniciar) {
    const ini = await supertest(app).post(`/api/sessoes/${sessao.id}/iniciar`).set(auth(adminToken)).send({});
    if (ini.status !== 200) throw new Error(`iniciar sessão: ${ini.status} ${JSON.stringify(ini.body)}`);
    sessao.situacao = ini.body.situacao;
  }

  if (iniciar && presenca) {
    for (const t of estrutura.tablets) {
      const p = await supertest(app)
        .post(`/api/tablet/sessoes/${sessao.id}/presenca`)
        .set(auth(t.token))
        .send({});
      if (p.status !== 201) throw new Error(`presença tablet ${t.indice + 1}: ${p.status} ${JSON.stringify(p.body)}`);
    }
  }

  const pautaRes = await supertest(app).get(`/api/pautas/${sessao.id}`).set(auth(adminToken));
  return {
    sessao,
    tipoSessao,
    tipoMateria,
    tiposDiscursos: tiposDiscursos.body.itens,
    materias,
    pauta: pautaRes.body.pauta,
  };
}

/** Prepara uma votação e devolve o corpo criado. */
export async function prepararVotacao(app, adminToken, sessaoId, corpo) {
  const r = await supertest(app)
    .post('/api/votacoes')
    .set(auth(adminToken))
    .send({ sessaoId, ...corpo });
  if (r.status !== 201) throw new Error(`preparar votação: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

/** Registra votos de tablets (índices) em uma votação; retorna as respostas. */
export async function votar(app, estrutura, votacaoId, votos) {
  const respostas = [];
  for (const [indiceOuVereador, voto] of Object.entries(votos)) {
    const t = typeof indiceOuVereador === 'string' && Number.isNaN(Number(indiceOuVereador))
      ? estrutura.tablets.find((x) => x.vereadorId === indiceOuVereador)
      : estrutura.tablets[Number(indiceOuVereador)];
    const r = await supertest(app)
      .post(`/api/votacoes/${votacaoId}/votos`)
      .set(auth(t.token))
      .send({ voto });
    respostas.push({ indice: t.indice, status: r.status, body: r.body });
  }
  return respostas;
}

export async function abrirEEncerrar(app, adminToken, votacaoId, { votos, encerrar = true, corpoEncerrar = {} } = {}) {
  const abrir = await supertest(app).post(`/api/votacoes/${votacaoId}/abrir`).set(auth(adminToken)).send({});
  if (abrir.status !== 200) throw new Error(`abrir votação: ${abrir.status} ${JSON.stringify(abrir.body)}`);
  const votosRes = votos ? await votar(app, corpoEncerrar.estrutura, votacaoId, votos) : [];
  if (!encerrar) return { abrir: abrir.body, votos: votosRes };
  const fim = await supertest(app)
    .post(`/api/votacoes/${votacaoId}/encerrar`)
    .set(auth(adminToken))
    .send(corpoEncerrar);
  if (fim.status !== 200) throw new Error(`encerrar votação: ${fim.status} ${JSON.stringify(fim.body)}`);
  return { abrir: abrir.body, votos: votosRes, encerrada: fim.body };
}
