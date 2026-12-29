import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import supertest from 'supertest';
import { io as ioClient } from 'socket.io-client';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, prepararSessao, auth, prepararVotacao,
} from './helpers.js';
import { configurarSocket } from '../src/realtime/socket.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const UUID_ALEATORIO = '11111111-2222-4333-8444-555555555555';

function esperarEvento(socket, nome, filtro = () => true, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const handler = (payload) => {
      let aceito = true;
      try {
        aceito = filtro(payload);
      } catch {
        aceito = false;
      }
      if (!aceito) return;
      clearTimeout(timer);
      socket.off(nome, handler);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      socket.off(nome, handler);
      reject(new Error(`Tempo esgotado aguardando evento "${nome}".`));
    }, timeout);
    socket.on(nome, handler);
  });
}

function emitirAck(socket, nome, payload, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tempo esgotado no ack de "${nome}".`)), timeout);
    socket.emit(nome, payload, (resposta) => {
      clearTimeout(timer);
      resolve(resposta);
    });
  });
}

async function esperarAte(predicado, timeout = 5000, intervalo = 25) {
  const limite = Date.now() + timeout;
  while (Date.now() < limite) {
    if (predicado()) return true;
    await sleep(intervalo);
  }
  return predicado();
}

describe('Tempo real (Socket.IO): autenticação, salas, eventos, sigilo e recuperação', () => {
  let app;
  let admin;
  let estrutura;
  let cenario;
  let sid;
  let httpServer;
  let io;
  let baseUrl;
  let publicSocket;
  let adminSocket;
  let tabletSocket;
  let olaPublico;
  let olaAdmin;
  let olaTablet;
  let avisoPublico;
  let votacaoPublicaId;
  let votacaoSecretaId;
  const sockets = [];

  const materiaId = (i) => cenario.materias[i].id;
  const criarSocket = (token) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      autoConnect: false,
      auth: token ? { token } : {},
    });
    sockets.push(socket);
    return socket;
  };

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    estrutura = await criarEstrutura(app, admin.token, 9);
    // Sessão já aberta, porém sem presença registrada ainda (a presença será registrada via sockets)
    cenario = await prepararSessao(app, admin.token, estrutura, { iniciar: true, presenca: false });
    sid = cenario.sessao.id;

    httpServer = http.createServer(app);
    io = configurarSocket(httpServer);
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', () => {
        httpServer.off('error', reject);
        resolve();
      });
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

    publicSocket = criarSocket(null);
    const olaPublicoP = esperarEvento(publicSocket, 'servidor:ola');
    const avisoP = esperarEvento(publicSocket, 'auth:aviso');
    publicSocket.connect();
    olaPublico = await olaPublicoP;
    avisoPublico = await avisoP;

    adminSocket = criarSocket(admin.token);
    const olaAdminP = esperarEvento(adminSocket, 'servidor:ola');
    adminSocket.connect();
    olaAdmin = await olaAdminP;

    tabletSocket = criarSocket(estrutura.tablets[0].token);
    const olaTabletP = esperarEvento(tabletSocket, 'servidor:ola');
    tabletSocket.connect();
    olaTablet = await olaTabletP;
  });

  afterAll(async () => {
    for (const s of sockets) s.disconnect();
    if (io) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1000);
        io.close(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    if (httpServer?.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('distingue conexão pública de autenticada e entrega apenas dados públicos da sessão', async () => {
    expect(olaPublico).toMatchObject({ autenticado: false, usuario: null });
    expect(typeof olaPublico.socketId).toBe('string');
    expect(olaPublico.versao).toBe('1.0.0');
    expect(avisoPublico).toMatchObject({ codigo: 'CONEXAO_PUBLICA' });

    expect(olaAdmin).toMatchObject({
      autenticado: true,
      usuario: { id: admin.usuario.id, nome: admin.usuario.nome, tablet: false },
    });
    expect(olaTablet).toMatchObject({
      autenticado: true,
      usuario: { id: estrutura.tablets[0].usuarioId, tablet: true },
    });

    // Ack de entrada + estado público inicial (emitido antes do ack)
    const estadoP = esperarEvento(publicSocket, 'publico:estado');
    const ack = await emitirAck(publicSocket, 'entrar:publico', { sessaoId: sid });
    expect(ack).toMatchObject({ ok: true, sessaoId: sid, sala: `publico:sessao:${sid}` });
    expect(typeof ack.servidorEm).toBe('string');
    const estado = await estadoP;

    expect(estado.sessao).toMatchObject({ id: sid, situacao: 'em_andamento' });
    expect(estado.parlamentares).toHaveLength(9);
    expect(estado.parlamentares.every((p) => p.status === 'ausente' && p.presenteEfetivo === false)).toBe(true);
    expect(estado.parlamentares[0]).toMatchObject({
      nomeParlamentar: expect.stringContaining('Vereador'),
      partidoSigla: 'PTX',
      partidoCor: '#1f6feb',
    });
    expect(estado.quorum).toMatchObject({
      totalMembros: 9, presentes: 0, ausentes: 9,
      quorumAbertura: { minimo: 5, atingido: false },
      quorumDeliberacao: { minimo: 5, atingido: false },
    });
    expect(estado.pauta).toMatchObject({ id: cenario.pauta.id, status: 'publicada' });
    expect(estado.pauta.itens).toHaveLength(10);
    expect(estado.votacao).toBeNull();
    expect(estado.tela).toBe('sessao');
    expect(estado.telaMotivo).toMatchObject({ votacaoAberta: false, resultadoRecente: false, discursoAtivo: false });
    expect(typeof estado.telaMotivo.janelaResultadoSeg).toBe('number');

    // Dados públicos não podem vazar credenciais ou contatos dos parlamentares
    const textoParlamentares = JSON.stringify(estado.parlamentares);
    const chavesEsperadas = [
      'vereadorId', 'nomeParlamentar', 'nomeCompleto', 'fotoUrl', 'partidoSigla', 'partidoNome',
      'partidoCor', 'vagaNumero', 'status', 'presenteEfetivo',
    ].sort();
    for (const p of estado.parlamentares) {
      expect(Object.keys(p).sort()).toEqual(chavesEsperadas);
    }
    for (const t of estrutura.tablets) {
      expect(textoParlamentares).not.toContain(t.email);
      expect(textoParlamentares).not.toContain(t.cpf);
    }
    expect(textoParlamentares).not.toMatch(/senha|password|cpf|@teste\.local/i);
    const textoConfig = JSON.stringify(estado.configuracao);
    expect(textoConfig).not.toMatch(/secret|senha|password|jwt/i);

    // Sala pública não aceita entrada de sessão de equipe
    const negado = await emitirAck(publicSocket, 'entrar:sessao', { sessaoId: sid });
    expect(negado).toEqual({ ok: false, erro: 'NAO_AUTENTICADO' });

    // Validação de payload
    expect(await emitirAck(publicSocket, 'entrar:publico', { sessaoId: 'invalido' })).toEqual({ ok: false, erro: 'SESSAO_INVALIDA' });
    const erroP = esperarEvento(publicSocket, 'publico:erro');
    const inexistente = await emitirAck(publicSocket, 'entrar:publico', { sessaoId: UUID_ALEATORIO });
    expect(inexistente).toEqual({ ok: false, erro: 'SESSAO_NAO_ENCONTRADA' });
    expect(await erroP).toMatchObject({ codigo: 'SESSAO_NAO_ENCONTRADA', sessaoId: UUID_ALEATORIO });

    // O socket público voltou à sala válida após a tentativa com sessão inexistente
    const estadoP2 = esperarEvento(publicSocket, 'publico:estado');
    expect((await emitirAck(publicSocket, 'entrar:publico', { sessaoId: sid })).ok).toBe(true);
    expect((await estadoP2).sessao.id).toBe(sid);
  });

  it('controla acesso às salas autenticadas: equipe recebe estado; tablet só entra na própria sessão', async () => {
    // Administrador entra na sala da equipe e recebe o estado completo da sessão
    const estadoP = esperarEvento(adminSocket, 'sessao:estado');
    const ackAdmin = await emitirAck(adminSocket, 'entrar:sessao', { sessaoId: sid });
    expect(ackAdmin).toMatchObject({ ok: true, sessaoId: sid, sala: `sessao:${sid}` });
    const estado = await estadoP;
    expect(estado.sessao.id).toBe(sid);
    expect(estado.quorum.totalMembros).toBe(9);
    expect(estado.quorum.presentes).toBe(0);
    expect(estado.presencas).toHaveLength(9);
    expect(estado.etapas).toHaveLength(3);
    expect(estado.etapaAtualPapel).toBe('abertura');

    expect(await emitirAck(adminSocket, 'entrar:sessao', { sessaoId: 'invalido' })).toEqual({ ok: false, erro: 'SESSAO_INVALIDA' });

    // Tablet parlamentar participante entra na sala da própria sessão (sem receber sessao:estado)
    let recebeuEstadoTablet = false;
    const marcarEstado = () => { recebeuEstadoTablet = true; };
    tabletSocket.on('sessao:estado', marcarEstado);
    const ackTablet = await emitirAck(tabletSocket, 'entrar:sessao', { sessaoId: sid });
    expect(ackTablet).toMatchObject({ ok: true, sessaoId: sid });
    await sleep(120);
    tabletSocket.off('sessao:estado', marcarEstado);
    expect(recebeuEstadoTablet).toBe(false);

    // Tablet não pode entrar em sala de sessão da qual não participa
    expect(await emitirAck(tabletSocket, 'entrar:sessao', { sessaoId: UUID_ALEATORIO })).toEqual({ ok: false, erro: 'SEM_PERMISSAO' });

    // Saída de sala: sala fixa recusada; sala pública entra e sai
    expect(await emitirAck(adminSocket, 'sair:sala', { sala: 'staff' })).toEqual({ ok: false, erro: 'SALA_FIXA' });
    expect(await emitirAck(adminSocket, 'sair:sala', { sala: 'publico:sessao:' + UUID_ALEATORIO })).toEqual({ ok: false, erro: 'SALA_INVALIDA' });
    expect(await emitirAck(publicSocket, 'entrar:publico', { sessaoId: sid })).toMatchObject({ ok: true });
    // Ping de aplicação (ack) para verificação de latência
    const pong = await emitirAck(publicSocket, 'ping', { eco: 'teste' });
    expect(pong.eco).toBe('teste');
    expect(Number.isNaN(Date.parse(pong.servidorEm))).toBe(false);
  });

  it('transmite presença, saída temporária, retorno e quórum em tempo real para equipe, tablet e público', async () => {
    const presencasAdmin = [];
    const presencasPublicas = [];
    const presencasTablet = [];
    const quorumAdmin = [];
    const quorumPublico = [];
    const onPresAdmin = (p) => presencasAdmin.push(p);
    const onPresPublico = (p) => presencasPublicas.push(p);
    const onPresTablet = (p) => presencasTablet.push(p);
    const onQuorumAdmin = (p) => quorumAdmin.push(p);
    const onQuorumPublico = (p) => quorumPublico.push(p);
    adminSocket.on('presenca:registrada', onPresAdmin);
    publicSocket.on('presenca:registrada', onPresPublico);
    tabletSocket.on('presenca:registrada', onPresTablet);
    adminSocket.on('quorum:atualizado', onQuorumAdmin);
    publicSocket.on('quorum:atualizado', onQuorumPublico);

    try {
      for (const t of estrutura.tablets) {
        const r = await supertest(app).post(`/api/tablet/sessoes/${sid}/presenca`).set(auth(t.token)).send({});
        expect(r.status).toBe(201);
        expect(r.body.jaRegistrada).toBe(false);
      }

      expect(await esperarAte(() => presencasAdmin.length === 9 && presencasPublicas.length === 9 && presencasTablet.length === 9 && quorumAdmin.length === 9 && quorumPublico.length === 9)).toBe(true);

      for (const lista of [presencasAdmin, presencasPublicas, presencasTablet]) {
        expect(lista.map((p) => p.vereadorId).sort()).toEqual(estrutura.tablets.map((t) => t.vereadorId).sort());
        expect(lista.every((p) => p.sessaoId === sid && p.status === 'presente' && p.acao === 'entrada' && p.origem === 'tablet')).toBe(true);
      }
      // Aviso de quórum: progressão 1..9 e estado final com quórum de deliberação atingido
      for (const lista of [quorumAdmin, quorumPublico]) {
        expect(lista.map((e) => e.quorum.presentes)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(lista.every((e) => e.sessaoId === sid)).toBe(true);
        const final = lista[8].quorum;
        expect(final.totalMembros).toBe(9);
        expect(final.quorumAbertura).toMatchObject({ minimo: 5, atingido: true });
        expect(final.quorumDeliberacao).toMatchObject({ minimo: 5, atingido: true });
      }

      // Saída temporária do último tablet: quórum efetivo cai para 8
      const t8 = estrutura.tablets[8];
      const saidaP = esperarEvento(publicSocket, 'presenca:registrada', (e) => e.vereadorId === t8.vereadorId && e.acao === 'saida');
      const quorumSaidaP = esperarEvento(adminSocket, 'quorum:atualizado', (e) => e.quorum.presentes === 8);
      const saida = await supertest(app).post(`/api/tablet/sessoes/${sid}/saida`).set(auth(t8.token)).send({});
      expect(saida.status).toBe(200);
      expect(saida.body.presenca.saida_em).toBeTruthy();
      expect(await saidaP).toMatchObject({ sessaoId: sid, vereadorId: t8.vereadorId, status: 'saida_temporaria', acao: 'saida', origem: 'tablet' });
      const qSaida = await quorumSaidaP;
      expect(qSaida.quorum).toMatchObject({ presentes: 8, saidasTemporarias: 1, ausentes: 1 });

      // Retorno: quórum volta a 9
      const retornoP = esperarEvento(tabletSocket, 'presenca:registrada', (e) => e.vereadorId === t8.vereadorId && e.acao === 'retorno');
      const quorumRetornoP = esperarEvento(publicSocket, 'quorum:atualizado', (e) => e.quorum.presentes === 9 && e.quorum.saidasTemporarias === 0);
      const retorno = await supertest(app).post(`/api/tablet/sessoes/${sid}/retorno`).set(auth(t8.token)).send({});
      expect(retorno.status).toBe(200);
      expect(await retornoP).toMatchObject({ sessaoId: sid, vereadorId: t8.vereadorId, status: 'presente', acao: 'retorno', origem: 'tablet' });
      const qRetorno = await quorumRetornoP;
      expect(qRetorno.quorum).toMatchObject({ presentes: 9, saidasTemporarias: 0, ausentes: 0 });

      // Check-in repetido não gera novo evento
      const totalEventosAntes = presencasPublicas.length;
      const repetido = await supertest(app).post(`/api/tablet/sessoes/${sid}/presenca`).set(auth(estrutura.tablets[0].token)).send({});
      expect(repetido.status).toBe(201);
      expect(repetido.body.jaRegistrada).toBe(true);
      await sleep(120);
      expect(presencasPublicas.length).toBe(totalEventosAntes);
    } finally {
      adminSocket.off('presenca:registrada', onPresAdmin);
      publicSocket.off('presenca:registrada', onPresPublico);
      tabletSocket.off('presenca:registrada', onPresTablet);
      adminSocket.off('quorum:atualizado', onQuorumAdmin);
      publicSocket.off('quorum:atualizado', onQuorumPublico);
    }
  });

  it('transmite abertura, voto e encerramento de votação nominal pública e atualiza o painel público', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(0) }],
      modalidade: 'nominal',
      secreta: false,
      titulo: 'Votação nominal pública em tempo real',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    votacaoPublicaId = prep.id;
    const t0 = estrutura.tablets[0];

    // Abertura: todos os assinantes das salas recebem o evento
    const abertaAdminP = esperarEvento(adminSocket, 'votacao:aberta', (e) => e.votacaoId === votacaoPublicaId);
    const abertaPublicaP = esperarEvento(publicSocket, 'votacao:aberta', (e) => e.votacaoId === votacaoPublicaId);
    const abertaTabletP = esperarEvento(tabletSocket, 'votacao:aberta', (e) => e.votacaoId === votacaoPublicaId);
    const aberta = await supertest(app).post(`/api/votacoes/${votacaoPublicaId}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    expect(aberta.body.status).toBe('aberta');
    const [evAbertaAdmin, evAbertaPublica, evAbertaTablet] = await Promise.all([abertaAdminP, abertaPublicaP, abertaTabletP]);
    for (const ev of [evAbertaAdmin, evAbertaPublica, evAbertaTablet]) {
      expect(ev).toMatchObject({
        sessaoId: sid, votacaoId: votacaoPublicaId, titulo: 'Votação nominal pública em tempo real',
        modalidade: 'nominal', secreta: false,
      });
      expect('encerraEm' in ev).toBe(true);
      expect(Number.isNaN(Date.parse(ev.servidorEm))).toBe(false);
    }

    // Painel público fica na tela de votação aberta
    const painelAberto = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelAberto.status).toBe(200);
    expect(painelAberto.body.tela).toBe('votacao');
    expect(painelAberto.body.votacao).toMatchObject({ id: votacaoPublicaId, status: 'aberta', secreta: false });

    // Voto individual: divulgado com escolha e vereadorId em votação nominal pública
    const votoAdminP = esperarEvento(adminSocket, 'votacao:voto', (e) => e.votacaoId === votacaoPublicaId);
    const votoPublicoP = esperarEvento(publicSocket, 'votacao:voto', (e) => e.votacaoId === votacaoPublicaId);
    const votoTabletP = esperarEvento(tabletSocket, 'votacao:voto', (e) => e.votacaoId === votacaoPublicaId);
    const voto = await supertest(app).post(`/api/votacoes/${votacaoPublicaId}/votos`).set(auth(t0.token)).send({ voto: 'sim' });
    expect(voto.status).toBe(201);
    const [evVotoAdmin, evVotoPublico, evVotoTablet] = await Promise.all([votoAdminP, votoPublicoP, votoTabletP]);
    for (const ev of [evVotoAdmin, evVotoPublico, evVotoTablet]) {
      expect(ev).toMatchObject({
        sessaoId: sid, votacaoId: votacaoPublicaId, modalidade: 'nominal', secreta: false,
        totalVotos: 1, vereadorId: t0.vereadorId, voto: 'sim',
        contagem: { sim: 1, nao: 0, abstencao: 0, totalVotos: 1 },
      });
    }

    // Votação reserva preparada na Ordem do Dia: mantém a sessão nessa etapa enquanto
    // as demais votações deste fluxo são abertas e encerradas.
    await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(9) }],
      modalidade: 'nominal',
      titulo: 'Votação reserva do fluxo em tempo real',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });

    // Encerramento
    const encerradaAdminP = esperarEvento(adminSocket, 'votacao:encerrada', (e) => e.votacaoId === votacaoPublicaId);
    const encerradaPublicaP = esperarEvento(publicSocket, 'votacao:encerrada', (e) => e.votacaoId === votacaoPublicaId);
    const encerradaTabletP = esperarEvento(tabletSocket, 'votacao:encerrada', (e) => e.votacaoId === votacaoPublicaId);
    const encerrada = await supertest(app).post(`/api/votacoes/${votacaoPublicaId}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.resultado.resultado).toBe('aprovada');
    const [evFimAdmin, evFimPublico, evFimTablet] = await Promise.all([encerradaAdminP, encerradaPublicaP, encerradaTabletP]);
    for (const ev of [evFimAdmin, evFimPublico, evFimTablet]) {
      expect(ev).toMatchObject({
        sessaoId: sid, votacaoId: votacaoPublicaId, resultado: 'aprovada', modalidade: 'nominal', secreta: false,
        desempatePendente: false, contagem: { sim: 1, nao: 0, abstencao: 0, totalVotos: 1 },
      });
      expect(Number.isNaN(Date.parse(ev.servidorEm))).toBe(false);
    }

    // Painel público migra para a tela de resultado com placar nominal
    const painelFinal = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelFinal.status).toBe(200);
    expect(painelFinal.body.tela).toBe('resultado');
    expect(painelFinal.body.votacao).toMatchObject({ id: votacaoPublicaId, status: 'encerrada', secreta: false });
    expect(painelFinal.body.votacao.resultado).toMatchObject({ resultado: 'aprovada', sim: 1, nao: 0, abstencao: 0, totalVotos: 1 });
    expect(painelFinal.body.votacao.votos).toHaveLength(1);
    expect(painelFinal.body.votacao.votos[0]).toMatchObject({ vereadorId: t0.vereadorId, nomeParlamentar: t0.nome, partidoSigla: 'PTX', voto: 'sim' });
  });

  it('em votação secreta transmite apenas a contagem agregada, sem escolha ou identidade dos votantes', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(1) }],
      modalidade: 'nominal',
      secreta: true,
      titulo: 'Votação secreta em tempo real',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    votacaoSecretaId = prep.id;
    const t0 = estrutura.tablets[0];
    const t1 = estrutura.tablets[1];

    const abertaP = esperarEvento(publicSocket, 'votacao:aberta', (e) => e.votacaoId === votacaoSecretaId);
    const abertaAdminP = esperarEvento(adminSocket, 'votacao:aberta', (e) => e.votacaoId === votacaoSecretaId);
    const aberta = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    expect(await abertaP).toMatchObject({ sessaoId: sid, votacaoId: votacaoSecretaId, modalidade: 'nominal', secreta: true });
    expect(await abertaAdminP).toMatchObject({ votacaoId: votacaoSecretaId, secreta: true });

    const eventosVotoPublico = [];
    const eventosVotoAdmin = [];
    const onVotoPublico = (e) => { if (e.votacaoId === votacaoSecretaId) eventosVotoPublico.push(e); };
    const onVotoAdmin = (e) => { if (e.votacaoId === votacaoSecretaId) eventosVotoAdmin.push(e); };
    publicSocket.on('votacao:voto', onVotoPublico);
    adminSocket.on('votacao:voto', onVotoAdmin);

    try {
      const r1 = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/votos`).set(auth(t0.token)).send({ voto: 'sim' });
      expect(r1.status).toBe(201);
      const r2 = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/votos`).set(auth(t1.token)).send({ voto: 'nao' });
      expect(r2.status).toBe(201);
      // Em votação secreta o reenvio não é idempotente: é recusado sem revelar a escolha anterior
      const r2b = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/votos`).set(auth(t1.token)).send({ voto: 'nao' });
      expect(r2b.status).toBe(409);
      expect(r2b.body.erro.codigo).toBe('VOTO_JA_REGISTRADO');
      expect(r2b.body.erro.detalhes).toEqual({ votoSecreto: true });

      expect(await esperarAte(() => eventosVotoPublico.length === 2 && eventosVotoAdmin.length === 2)).toBe(true);
      // Pequena espera para garantir que a tentativa recusada não gere evento de voto
      await sleep(120);
      expect(eventosVotoPublico).toHaveLength(2);
      expect(eventosVotoAdmin).toHaveLength(2);

      for (const lista of [eventosVotoPublico, eventosVotoAdmin]) {
        expect(lista[0]).toMatchObject({ sessaoId: sid, votacaoId: votacaoSecretaId, modalidade: 'nominal', secreta: true, totalVotos: 1 });
        expect(lista[1]).toMatchObject({ sessaoId: sid, votacaoId: votacaoSecretaId, modalidade: 'nominal', secreta: true, totalVotos: 2 });
        for (const ev of lista) {
          expect(ev.contagem).toEqual({ totalVotos: ev.totalVotos });
          expect(ev).not.toHaveProperty('vereadorId');
          expect(ev).not.toHaveProperty('voto');
          const texto = JSON.stringify(ev);
          expect(texto).not.toContain(t0.vereadorId);
          expect(texto).not.toContain(t1.vereadorId);
          expect(texto).not.toMatch(/"(sim|nao|abstencao)"/);
        }
      }

      // Painel público durante a votação secreta: apenas total agregado, sem lista de votos
      const painelAberto = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
      expect(painelAberto.status).toBe(200);
      expect(painelAberto.body.tela).toBe('votacao');
      expect(painelAberto.body.votacao).toMatchObject({ id: votacaoSecretaId, secreta: true, status: 'aberta', contagem: { totalVotos: 2 } });
      expect(painelAberto.body.votacao.votos).toBeUndefined();
      expect(JSON.stringify(painelAberto.body.votacao)).not.toContain(t0.vereadorId);
      expect(JSON.stringify(painelAberto.body.votacao)).not.toContain(t1.vereadorId);
    } finally {
      publicSocket.off('votacao:voto', onVotoPublico);
      adminSocket.off('votacao:voto', onVotoAdmin);
    }

    // Encerramento: evento agregado (1 SIM, 1 NÃO, empate resolvido por rejeição)
    const encerradaP = esperarEvento(publicSocket, 'votacao:encerrada', (e) => e.votacaoId === votacaoSecretaId);
    const encerradaAdminP = esperarEvento(adminSocket, 'votacao:encerrada', (e) => e.votacaoId === votacaoSecretaId);
    const encerrada = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.resultado.resultado).toBe('rejeitada');
    for (const ev of await Promise.all([encerradaP, encerradaAdminP])) {
      expect(ev).toMatchObject({
        sessaoId: sid, votacaoId: votacaoSecretaId, resultado: 'rejeitada', modalidade: 'nominal', secreta: true,
        desempatePendente: false, contagem: { sim: 1, nao: 1, abstencao: 0, totalVotos: 2 },
      });
      const texto = JSON.stringify(ev);
      expect(texto).not.toContain(t0.vereadorId);
      expect(texto).not.toContain(t1.vereadorId);
    }

    // Painel público após encerramento: resultado agregado, sem votos nominais
    const painelFinal = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelFinal.status).toBe(200);
    expect(painelFinal.body.tela).toBe('resultado');
    expect(painelFinal.body.votacao).toMatchObject({ id: votacaoSecretaId, secreta: true, status: 'encerrada' });
    expect(painelFinal.body.votacao.resultado).toMatchObject({ resultado: 'rejeitada', sim: 1, nao: 1, abstencao: 0, totalVotos: 2 });
    expect(painelFinal.body.votacao.votos).toBeUndefined();
  });

  it('recupera o estado após queda e reconexão do socket público e respeita a tela forçada no telão', async () => {
    // Simula queda abrupta do transporte do socket público
    const desconectadoP = esperarEvento(publicSocket, 'disconnect');
    publicSocket.io.engine.close();
    await desconectadoP;
    await new Promise((resolve) => setTimeout(resolve, 80));

    // Reconexão explícita: nova conexão não mantém salas; é preciso reentrar na sala pública
    const reconectadoP = esperarEvento(publicSocket, 'connect');
    const novoOlaP = esperarEvento(publicSocket, 'servidor:ola');
    publicSocket.connect();
    await reconectadoP;
    const novoOla = await novoOlaP;
    expect(novoOla.autenticado).toBe(false);

    const estadoP = esperarEvento(publicSocket, 'publico:estado');
    const ack = await emitirAck(publicSocket, 'entrar:publico', { sessaoId: sid });
    expect(ack.ok).toBe(true);
    const estado = await estadoP;

    // Estado recuperado reflete a sessão em andamento, presença completa e último resultado (votação secreta)
    expect(estado.sessao).toMatchObject({ id: sid, situacao: 'em_andamento' });
    expect(estado.quorum).toMatchObject({ presentes: 9, ausentes: 0, totalMembros: 9 });
    expect(estado.quorum.quorumDeliberacao.atingido).toBe(true);
    expect(estado.parlamentares.filter((p) => p.presenteEfetivo)).toHaveLength(9);
    expect(estado.tela).toBe('resultado');
    expect(estado.votacao).toMatchObject({ id: votacaoSecretaId, status: 'encerrada', secreta: true });
    expect(estado.votacao.resultado).toMatchObject({ resultado: 'rejeitada', sim: 1, nao: 1, abstencao: 0, totalVotos: 2 });
    expect(estado.votacao.votos).toBeUndefined();

    // As três fontes de leitura do painel (socket, /api/publico e /api/painel) estão coerentes
    const painelPublico = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelPublico.status).toBe(200);
    const painelTelao = await supertest(app).get(`/api/painel/${sid}`);
    expect(painelTelao.status).toBe(200);
    for (const p of [painelPublico.body, painelTelao.body]) {
      expect(p.sessao.id).toBe(sid);
      expect(p.tela).toBe('resultado');
      expect(p.quorum.presentes).toBe(9);
      expect(p.votacao).toMatchObject({ id: votacaoSecretaId, status: 'encerrada', secreta: true });
      expect(p.votacao.resultado).toMatchObject({ resultado: 'rejeitada', sim: 1, nao: 1, totalVotos: 2 });
    }
    expect((await supertest(app).get('/api/painel/config')).status).toBe(200);

    // Socket público reconectado volta a receber eventos em tempo real (novo check-in de tela)
    const telaPublicaP = esperarEvento(publicSocket, 'telao:tela', (e) => e.tela === 'quorum');
    const telaAdminP = esperarEvento(adminSocket, 'telao:tela', (e) => e.tela === 'quorum');

    const invalida = await supertest(app).put(`/api/sessoes/${sid}/tela`).set(auth(admin.token)).send({ tela: 'invalida' });
    expect(invalida.status).toBe(400);
    expect(invalida.body.erro.codigo).toBe('TELA_INVALIDA');

    const forcada = await supertest(app).put(`/api/sessoes/${sid}/tela`).set(auth(admin.token)).send({ tela: 'quorum' });
    expect(forcada.status).toBe(200);
    expect(forcada.body).toEqual({ ok: true, tela: 'quorum' });
    expect(await telaPublicaP).toEqual({ sessaoId: sid, tela: 'quorum' });
    expect(await telaAdminP).toEqual({ sessaoId: sid, tela: 'quorum' });

    const painelQuorum = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelQuorum.body.tela).toBe('quorum');
    expect(painelQuorum.body.telaForcada).toBe('quorum');
    expect(painelQuorum.body.telaMotivo.resultadoRecente).toBeDefined();
    // Mesmo com tela forçada, o painel mantém a votação disponível para exibição coerente
    expect(painelQuorum.body.votacao.id).toBe(votacaoSecretaId);

    // Volta ao modo automático
    const auto = await supertest(app).put(`/api/sessoes/${sid}/tela`).set(auth(admin.token)).send({ tela: 'auto' });
    expect(auto.status).toBe(200);
    expect(auto.body).toEqual({ ok: true, tela: 'auto' });
    const painelAuto = await supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
    expect(painelAuto.body.telaForcada).toBe('auto');
    expect(painelAuto.body.tela).toBe('resultado');
  });

  it('mantém a integridade da auditoria após todo o fluxo em tempo real', async () => {
    const verificado = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(verificado.status).toBe(200);
    expect(verificado.body.ok).toBe(true);
    expect(verificado.body.motivo).toBeNull();
    const acoes = await supertest(app).get('/api/auditoria?limite=5').set(auth(admin.token));
    expect(acoes.status).toBe(200);
  });
});
