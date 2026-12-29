import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, prepararSessao, auth, prepararVotacao,
} from './helpers.js';
import { q, q1, exec } from '../src/config/database.js';
import { iniciarMotorVotacoes, pararMotorVotacoes } from '../src/services/votacao.service.js';

const pgCode = (e) => e?.parent?.code || e?.original?.code || e?.code;

const TABELAS_APPEND_ONLY = [
  'auditoria', 'votacao_eventos', 'votacao_votos', 'votos_sigilosos', 'discurso_eventos',
  'sessao_eventos', 'sessao_presenca_eventos', 'materias_tramitacoes',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Segurança e integridade da votação (concorrência, timer, cancelamento, auditoria)', () => {
  let app;
  let admin;
  let estrutura;
  let cenario;
  let sid;
  let votacaoAprovadaId;

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    estrutura = await criarEstrutura(app, admin.token, 9);
    cenario = await prepararSessao(app, admin.token, estrutura, { iniciar: true, presenca: true });
    sid = cenario.sessao.id;

    // Votação âncora preparada na Ordem do Dia: mantém a sessão nessa etapa enquanto
    // os cenários desta suíte abrem e encerram suas próprias votações.
    await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: cenario.materias[9].id }],
      modalidade: 'nominal',
      titulo: 'Votação reserva da suíte de segurança',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
  });

  afterAll(() => {
    pararMotorVotacoes();
  });

  const materiaId = (i) => cenario.materias[i].id;
  const votarTodos = (votacaoId, escolhas, { repetir = false } = {}) =>
    Promise.all(
      estrutura.tablets.map((t, i) =>
        supertest(app)
          .post(`/api/votacoes/${votacaoId}/votos`)
          .set(auth(t.token))
          .send({ voto: escolhas[i] })
          .then((r) => ({ indice: i, status: r.status, body: r.body })),
      ),
    );

  it('suporta 9 tablets votando simultaneamente sem perda de votos e bloqueia duplicidades concorrentes', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(0) }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    votacaoAprovadaId = prep.id;
    const aberta = await supertest(app).post(`/api/votacoes/${prep.id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);

    const escolhas = ['sim', 'sim', 'sim', 'sim', 'sim', 'nao', 'nao', 'nao', 'abstencao'];
    const respostas = await votarTodos(prep.id, escolhas);
    expect(respostas.every((r) => r.status === 201)).toBe(true);
    expect(respostas.every((r) => r.body.ok === true && r.body.jaRegistrado === false)).toBe(true);
    expect(respostas.map((r) => r.body.voto)).toEqual(escolhas);

    // Todos os 9 votos persistidos, um por parlamentar, com a escolha correta
    const porVoto = await q('SELECT voto, count(*)::int AS total FROM votacao_votos WHERE votacao_id = $1 GROUP BY voto ORDER BY voto', [prep.id]);
    expect(porVoto).toEqual([
      { voto: 'abstencao', total: 1 },
      { voto: 'nao', total: 3 },
      { voto: 'sim', total: 5 },
    ]);
    const totais = await q1(
      `SELECT count(*)::int AS votos, count(DISTINCT vereador_id)::int AS votantes,
              count(*) FILTER (WHERE sessao_autenticacao_id IS NOT NULL)::int AS rastreaveis
         FROM votacao_votos WHERE votacao_id = $1`,
      [prep.id],
    );
    expect(totais).toEqual({ votos: 9, votantes: 9, rastreaveis: 9 });
    const marcados = await q1('SELECT count(*)::int AS total FROM votacao_participantes WHERE votacao_id = $1 AND votou_em IS NOT NULL', [prep.id]);
    expect(marcados.total).toBe(9);

    // Reenvio concorrente do mesmo voto por todos os tablets: idempotente, sem duplicar linhas
    const repetidas = await votarTodos(prep.id, escolhas, { repetir: true });
    expect(repetidas.every((r) => r.status === 201 && r.body.jaRegistrado === true)).toBe(true);
    const ainda9 = await q1('SELECT count(*)::int AS total FROM votacao_votos WHERE votacao_id = $1', [prep.id]);
    expect(ainda9.total).toBe(9);

    // Ataques concorrentes de troca de voto pelo mesmo tablet: todos recusados
    const conflitos = await Promise.all(
      Array.from({ length: 5 }, () =>
        supertest(app).post(`/api/votacoes/${prep.id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'nao' }),
      ),
    );
    expect(conflitos.every((r) => r.status === 409 && r.body.erro.codigo === 'VOTO_JA_REGISTRADO')).toBe(true);
    const votoT0 = await q1(
      'SELECT voto FROM votacao_votos WHERE votacao_id = $1 AND vereador_id = $2',
      [prep.id, estrutura.tablets[0].vereadorId],
    );
    expect(votoT0.voto).toBe('sim');

    // Todos os aptos votaram: a votação já foi encerrada automaticamente no último voto
    const encerrarManual = await supertest(app).post(`/api/votacoes/${prep.id}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrarManual.status).toBe(409);
    expect(encerrarManual.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
    const encerrada = await supertest(app).get(`/api/votacoes/${prep.id}`).set(auth(admin.token));
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.status).toBe('encerrada');
    expect(encerrada.body.resultado).toMatchObject({ resultado: 'aprovada', sim: 5, nao: 3, abstencao: 1, total_votos: 9 });
  });

  it('encerra automaticamente a votação ao fim do tempo, sem intervenção humana, e recusa votos atrasados', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(1) }],
      modalidade: 'nominal',
      duracaoSeg: 5,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    expect(prep.duracao_seg).toBe(5);

    iniciarMotorVotacoes();
    try {
      const aberta = await supertest(app).post(`/api/votacoes/${prep.id}/abrir`).set(auth(admin.token)).send({});
      expect(aberta.status).toBe(200);
      const inicioMs = new Date(aberta.body.aberta_em).getTime();
      const fimMs = new Date(aberta.body.encerra_em).getTime();
      expect(fimMs - inicioMs).toBe(5000);

      const voto = await supertest(app).post(`/api/votacoes/${prep.id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' });
      expect(voto.status).toBe(201);

      // Aguarda o motor oficial (tick de 1s) encerrar a votação após os 5s
      let fechada = null;
      const limite = Date.now() + 15000;
      while (Date.now() < limite) {
        await sleep(300);
        fechada = await q1('SELECT status, encerrada_por, encerrada_em FROM votacoes WHERE id = $1', [prep.id]);
        if (fechada?.status === 'encerrada') break;
      }
      expect(fechada.status).toBe('encerrada');
      expect(fechada.encerrada_por).toBeNull();
      expect(new Date(fechada.encerrada_em).getTime()).toBeGreaterThanOrEqual(fimMs - 50);

      const resultado = await q1('SELECT resultado, sim, nao, abstencao, total_votos FROM votacao_resultados WHERE votacao_id = $1', [prep.id]);
      expect(resultado).toEqual({ resultado: 'aprovada', sim: 1, nao: 0, abstencao: 0, total_votos: 1 });

      const evento = await q1("SELECT dados, usuario_id FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'encerrada'", [prep.id]);
      expect(evento.usuario_id).toBeNull();
      expect(evento.dados).toMatchObject({ resultado: 'aprovada', sistema: true, motivo: 'tempo_esgotado' });

      const auditoria = await q1(
        "SELECT usuario_id, usuario_nome, dados FROM auditoria WHERE acao = 'votacao.encerrada' AND entidade_id = $1 ORDER BY id DESC LIMIT 1",
        [prep.id],
      );
      expect(auditoria.usuario_id).toBeNull();
      expect(auditoria.usuario_nome).toBe('Sistema (automático)');
      expect(auditoria.dados.sistema).toBe(true);
      expect(auditoria.dados.motivo).toBe('tempo_esgotado');

      // Voto após o encerramento automático é recusado
      const atrasado = await supertest(app).post(`/api/votacoes/${prep.id}/votos`).set(auth(estrutura.tablets[1].token)).send({ voto: 'sim' });
      expect(atrasado.status).toBe(409);
      expect(atrasado.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');

      // Encerrar novamente de forma manual também é recusado
      const reencerrar = await supertest(app).post(`/api/votacoes/${prep.id}/encerrar`).set(auth(admin.token)).send({});
      expect(reencerrar.status).toBe(409);
      expect(reencerrar.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
    } finally {
      pararMotorVotacoes();
    }
  });

  it('só cancela votação sem votos e restaura pauta/matéria; votação cancelada não aceita votos', async () => {
    // Votação aberta com voto não pode ser cancelada
    const comVoto = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(2) }], modalidade: 'nominal', regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    expect((await supertest(app).post(`/api/votacoes/${comVoto.id}/abrir`).set(auth(admin.token)).send({})).status).toBe(200);
    expect((await supertest(app).post(`/api/votacoes/${comVoto.id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' })).status).toBe(201);
    const cancelarComVoto = await supertest(app).post(`/api/votacoes/${comVoto.id}/cancelar`).set(auth(admin.token)).send({ motivo: 'Tentativa indevida.' });
    expect(cancelarComVoto.status).toBe(409);
    expect(cancelarComVoto.body.erro.codigo).toBe('VOTACAO_POSSUI_VOTOS');
    expect((await supertest(app).post(`/api/votacoes/${comVoto.id}/encerrar`).set(auth(admin.token)).send({})).status).toBe(200);
    const cancelarEncerrada = await supertest(app).post(`/api/votacoes/${comVoto.id}/cancelar`).set(auth(admin.token)).send({});
    expect(cancelarEncerrada.status).toBe(409);
    expect(cancelarEncerrada.body.erro.codigo).toBe('VOTACAO_NAO_CANCELAVEL');

    // Votação aberta sem votos pode ser cancelada e libera pauta/matéria
    const cancelavel = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(3) }], modalidade: 'nominal', regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    expect((await supertest(app).post(`/api/votacoes/${cancelavel.id}/abrir`).set(auth(admin.token)).send({})).status).toBe(200);
    let materia = await q1('SELECT situacao FROM materias WHERE id = $1', [materiaId(3)]);
    expect(materia.situacao).toBe('em_votacao');

    const cancelada = await supertest(app).post(`/api/votacoes/${cancelavel.id}/cancelar`).set(auth(admin.token)).send({ motivo: 'Erro de pauta identificado pela Mesa.' });
    expect(cancelada.status).toBe(200);
    expect(cancelada.body.status).toBe('cancelada');
    expect(cancelada.body.resultado).toBeNull();

    materia = await q1('SELECT situacao FROM materias WHERE id = $1', [materiaId(3)]);
    expect(materia.situacao).toBe('aguardando_votacao');
    const pautaItem = await q1(
      `SELECT pi.status FROM pauta_itens pi JOIN pautas p ON p.id = pi.pauta_id WHERE p.sessao_id = $1 AND pi.materia_id = $2`,
      [sid, materiaId(3)],
    );
    expect(pautaItem.status).toBe('pendente');
    const eventoCancelada = await q1("SELECT dados FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'cancelada'", [cancelavel.id]);
    expect(eventoCancelada.dados.motivo).toMatch(/Erro de pauta/);
    const auditCancelada = await q1("SELECT dados FROM auditoria WHERE acao = 'votacao.cancelada' AND entidade_id = $1 ORDER BY id DESC LIMIT 1", [cancelavel.id]);
    expect(auditCancelada.dados).toMatchObject({ statusAnterior: 'aberta' });

    // Votação cancelada está definitivamente fechada
    const votoAposCancelar = await supertest(app).post(`/api/votacoes/${cancelavel.id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' });
    expect(votoAposCancelar.status).toBe(409);
    expect(votoAposCancelar.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
    const reabrir = await supertest(app).post(`/api/votacoes/${cancelavel.id}/abrir`).set(auth(admin.token)).send({});
    expect(reabrir.status).toBe(409);
    expect(reabrir.body.erro.codigo).toBe('VOTACAO_NAO_PREPARADA');
    const recancelar = await supertest(app).post(`/api/votacoes/${cancelavel.id}/cancelar`).set(auth(admin.token)).send({});
    expect(recancelar.status).toBe(409);
    expect(recancelar.body.erro.codigo).toBe('VOTACAO_NAO_CANCELAVEL');

    // Preparada e ainda não aberta também pode ser cancelada
    const preparada = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(4) }], modalidade: 'nominal',
    });
    const canceladaPreparada = await supertest(app).post(`/api/votacoes/${preparada.id}/cancelar`).set(auth(admin.token)).send({ motivo: 'Item retirado de pauta.' });
    expect(canceladaPreparada.status).toBe(200);
    expect(canceladaPreparada.body.status).toBe('cancelada');
  });

  it('valida a atualização da preparação (regras, duração, modalidade) e bloqueia edição após a abertura', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(5) }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });

    const fracaoInvalida = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({
      regras: { tipoMaioria: 'qualificada', fracaoNumerador: 4, fracaoDenominador: 3 },
    });
    expect(fracaoInvalida.status).toBe(400);
    expect(fracaoInvalida.body.erro.codigo).toBe('REGRAS_VOTACAO_INVALIDAS');

    const baseInvalida = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({
      regras: { baseCalculo: 'inexistente' },
    });
    expect(baseInvalida.status).toBe(400);
    expect(baseInvalida.body.erro.codigo).toBe('REGRAS_VOTACAO_INVALIDAS');

    const simbolicaSecreta = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({
      modalidade: 'simbolica', secreta: true,
    });
    expect(simbolicaSecreta.status).toBe(400);
    expect(simbolicaSecreta.body.erro.codigo).toBe('SIMBOLICA_NAO_SECRETA');

    const duracaoCurta = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({ duracaoSeg: 2 });
    expect(duracaoCurta.status).toBe(400);
    expect(duracaoCurta.body.erro.codigo).toBe('DURACAO_INVALIDA');

    const valida = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({
      titulo: '  Preparação ajustada pela Mesa  ',
      duracaoSeg: 180,
      regras: { tipoMaioria: 'absoluta', baseCalculo: 'membros_legislatura', permitirAbstencao: false, desempate: 'aprovacao' },
    });
    expect(valida.status).toBe(200);
    expect(valida.body.titulo).toBe('Preparação ajustada pela Mesa');
    expect(valida.body.duracao_seg).toBe(180);
    expect(valida.body.status).toBe('preparada');
    expect(valida.body.regras).toMatchObject({
      tipo_maioria: 'absoluta', base_calculo: 'membros_legislatura', permitir_abstencao: false, desempate: 'aprovacao',
    });
    const auditPreparacao = await q1(
      "SELECT dados FROM auditoria WHERE acao = 'votacao.preparacao_alterada' AND entidade_id = $1 ORDER BY id DESC LIMIT 1",
      [prep.id],
    );
    expect(auditPreparacao.dados).toMatchObject({ duracaoSeg: 180 });
    expect(auditPreparacao.dados.regras.tipo_maioria).toBe('absoluta');

    // Depois de aberta, a preparação não pode mais ser alterada
    const aberta = await supertest(app).post(`/api/votacoes/${prep.id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    const bloqueada = await supertest(app).put(`/api/votacoes/${prep.id}`).set(auth(admin.token)).send({ titulo: 'Tentativa indevida' });
    expect(bloqueada.status).toBe(409);
    expect(bloqueada.body.erro.codigo).toBe('VOTACAO_NAO_PREPARADA');
    const encerrada = await supertest(app).post(`/api/votacoes/${prep.id}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrada.status).toBe(200);
  });

  it('recupera o estado após indisponibilidade: nova instância do servidor encerra votação vencida e preserva resultados', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(6) }],
      modalidade: 'nominal',
      duracaoSeg: 5,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    const aberta = await supertest(app).post(`/api/votacoes/${prep.id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    const voto = await supertest(app).post(`/api/votacoes/${prep.id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' });
    expect(voto.status).toBe(201);

    // Sem o motor em execução (servidor indisponível), o prazo expira e a votação permanece aberta no banco
    await sleep(5600);
    const vencida = await q1('SELECT status, encerra_em FROM votacoes WHERE id = $1', [prep.id]);
    expect(vencida.status).toBe('aberta');
    expect(new Date(vencida.encerra_em).getTime()).toBeLessThanOrEqual(Date.now());

    // Reinício: nova instância da aplicação + motor de votação sobem sobre o mesmo banco
    const appReiniciado = criarAppTeste();
    iniciarMotorVotacoes();
    try {
      let fechada = null;
      const limite = Date.now() + 8000;
      while (Date.now() < limite) {
        await sleep(250);
        fechada = await q1('SELECT status, encerrada_por FROM votacoes WHERE id = $1', [prep.id]);
        if (fechada?.status === 'encerrada') break;
      }
      expect(fechada.status).toBe('encerrada');
      expect(fechada.encerrada_por).toBeNull();

      const detalhe = await supertest(appReiniciado).get(`/api/votacoes/${prep.id}`).set(auth(admin.token));
      expect(detalhe.status).toBe(200);
      expect(detalhe.body.status).toBe('encerrada');
      expect(detalhe.body.resultado).toMatchObject({ resultado: 'aprovada', sim: 1, nao: 0, abstencao: 0, total_votos: 1 });

      const evento = await q1("SELECT dados FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'encerrada'", [prep.id]);
      expect(evento.dados).toMatchObject({ resultado: 'aprovada', sistema: true, motivo: 'tempo_esgotado' });

      // Resultados e trilha de auditoria permanecem íntegros na nova instância
      const integridade = await supertest(appReiniciado).get('/api/auditoria/verificar').set(auth(admin.token));
      expect(integridade.status).toBe(200);
      expect(integridade.body.ok).toBe(true);
      const atrasado = await supertest(appReiniciado).post(`/api/votacoes/${prep.id}/votos`).set(auth(estrutura.tablets[1].token)).send({ voto: 'nao' });
      expect(atrasado.status).toBe(409);
      expect(atrasado.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
    } finally {
      pararMotorVotacoes();
    }
  });

  it('mantém tabelas históricas somente-adição e resultados imutáveis (triggers do PostgreSQL)', async () => {
    // Todos os triggers declarados existem nas tabelas críticas
    const triggers = await q(
      `SELECT c.relname AS tabela, t.tgname AS trigger
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1::text[])`,
      [TABELAS_APPEND_ONLY],
    );
    for (const tabela of TABELAS_APPEND_ONLY) {
      const nomes = triggers.filter((t) => t.tabela === tabela).map((t) => t.trigger);
      expect(nomes.some((n) => n.includes('append_only')), `trigger append_only ausente em ${tabela}`).toBe(true);
      expect(nomes.some((n) => n.includes('truncate')), `trigger de truncate ausente em ${tabela}`).toBe(true);
    }

    const alvos = [
      ['auditoria', 'UPDATE auditoria SET descricao = $1 WHERE id = (SELECT min(id) FROM auditoria)', ['alterado'], 'DELETE FROM auditoria WHERE id = (SELECT min(id) FROM auditoria)'],
      ['votacao_eventos', 'UPDATE votacao_eventos SET tipo = $1 WHERE id = (SELECT min(id) FROM votacao_eventos)', ['adulterado'], 'DELETE FROM votacao_eventos WHERE id = (SELECT min(id) FROM votacao_eventos)'],
      ['votacao_votos', 'UPDATE votacao_votos SET voto = $1 WHERE id = (SELECT id FROM votacao_votos LIMIT 1)', ['nao'], 'DELETE FROM votacao_votos WHERE id = (SELECT id FROM votacao_votos LIMIT 1)'],
      ['sessao_eventos', 'UPDATE sessao_eventos SET tipo = $1 WHERE id = (SELECT min(id) FROM sessao_eventos)', ['adulterado'], 'DELETE FROM sessao_eventos WHERE id = (SELECT min(id) FROM sessao_eventos)'],
      ['sessao_presenca_eventos', 'UPDATE sessao_presenca_eventos SET tipo = $1 WHERE id = (SELECT min(id) FROM sessao_presenca_eventos)', ['adulterado'], 'DELETE FROM sessao_presenca_eventos WHERE id = (SELECT min(id) FROM sessao_presenca_eventos)'],
      ['materias_tramitacoes', 'UPDATE materias_tramitacoes SET descricao = $1 WHERE id = (SELECT min(id) FROM materias_tramitacoes)', ['adulterado'], 'DELETE FROM materias_tramitacoes WHERE id = (SELECT min(id) FROM materias_tramitacoes)'],
    ];
    for (const [tabela, sqlUpdate, params, sqlDelete] of alvos) {
      let erroUpdate = null;
      try {
        await exec(sqlUpdate, params);
      } catch (e) {
        erroUpdate = e;
      }
      expect(erroUpdate, `UPDATE deveria ser bloqueado em ${tabela}`).toBeTruthy();
      expect(pgCode(erroUpdate)).toBe('55000');

      let erroDelete = null;
      try {
        await exec(sqlDelete);
      } catch (e) {
        erroDelete = e;
      }
      expect(erroDelete, `DELETE deveria ser bloqueado em ${tabela}`).toBeTruthy();
      expect(pgCode(erroDelete), `código do DELETE bloqueado em ${tabela}`).toBe('55000');
    }

    // TRUNCATE também é bloqueado
    let erroTruncate = null;
    try {
      await exec('TRUNCATE auditoria');
    } catch (e) {
      erroTruncate = e;
    }
    expect(pgCode(erroTruncate)).toBe('55000');

    // Resultado consolidado não pode ter placar adulterado nem ser excluído
    let erroResultado = null;
    try {
      await exec('UPDATE votacao_resultados SET sim = 999, total_votos = 999 WHERE votacao_id = $1', [votacaoAprovadaId]);
    } catch (e) {
      erroResultado = e;
    }
    expect(pgCode(erroResultado)).toBe('55000');
    const resultadoIntacto = await q1('SELECT sim, resultado FROM votacao_resultados WHERE votacao_id = $1', [votacaoAprovadaId]);
    expect(resultadoIntacto).toEqual({ sim: 5, resultado: 'aprovada' });

    let erroDeleteResultado = null;
    try {
      await exec('DELETE FROM votacao_resultados WHERE votacao_id = $1', [votacaoAprovadaId]);
    } catch (e) {
      erroDeleteResultado = e;
    }
    expect(pgCode(erroDeleteResultado)).toBe('55000');
  });

  it('verifica a cadeia completa de auditoria e detecta checkpoint e registro adulterados', async () => {
    const integro = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(integro.status).toBe(200);
    expect(integro.body.ok).toBe(true);
    expect(integro.body.motivo).toBeNull();
    expect(integro.body.total).toBeGreaterThan(20);
    expect(integro.body.ultimoHash).toMatch(/^[0-9a-f]{64}$/);
    expect(integro.body.checkpoint).toMatchObject({ ultimoId: integro.body.ultimoId, ultimoHash: integro.body.ultimoHash, total: integro.body.total });

    // O encadeamento é real: cada linha referencia o hash da anterior (amostra das últimas 25)
    const ultimas = await q('SELECT id, hash, hash_anterior FROM auditoria ORDER BY id DESC LIMIT 25');
    const cronologico = ultimas.reverse();
    for (let i = 1; i < cronologico.length; i += 1) {
      expect(cronologico[i].hash_anterior).toBe(cronologico[i - 1].hash);
    }
    // Contém as ações críticas esperadas desta suíte
    const acoes = (await q('SELECT DISTINCT acao FROM auditoria')).map((r) => r.acao);
    expect(acoes).toEqual(expect.arrayContaining([
      'votacao.aberta', 'votacao.voto', 'votacao.encerrada', 'votacao.cancelada', 'presenca.registrada',
    ]));

    // 1) Checkpoint adulterado → detectado
    const checkpointOriginal = await q1('SELECT ultimo_id, ultimo_hash, total FROM auditoria_integridade WHERE id = 1');
    try {
      await exec("UPDATE auditoria_integridade SET ultimo_hash = repeat('0', 64) WHERE id = 1");
      const divergente = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
      expect(divergente.status).toBe(200);
      expect(divergente.body.ok).toBe(false);
      expect(divergente.body.motivo).toBe('CHECKPOINT_DIVERGENTE');
    } finally {
      await exec('UPDATE auditoria_integridade SET ultimo_id = $1, ultimo_hash = $2, total = $3 WHERE id = 1', [
        checkpointOriginal.ultimo_id, checkpointOriginal.ultimo_hash, checkpointOriginal.total,
      ]);
    }

    // 2) Linha inserida diretamente na trilha com hash inválido → detectada e removida para restauração
    // (a tabela tem proteção redundante contra DELETE; todas as travas de DELETE são suspensas só para a limpeza)
    const triggerDelete = (
      await q(
        `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE c.relname = 'auditoria' AND NOT t.tgisinternal AND (t.tgtype & 8) <> 0`,
      )
    ).map((t) => t.tgname);
    expect(triggerDelete.length).toBeGreaterThanOrEqual(1);
    const forjada = await q1(
      `INSERT INTO auditoria
        (criado_em, usuario_id, usuario_nome, usuario_email, perfil, acao, modulo, entidade, entidade_id,
         descricao, dados, ip, user_agent, sessao_id, justificativa, hash_anterior, hash)
       SELECT criado_em, usuario_id, usuario_nome, usuario_email, perfil, acao, modulo, entidade, entidade_id,
              descricao, dados, ip, user_agent, sessao_id, justificativa, hash, repeat('f', 64)
         FROM auditoria ORDER BY id DESC LIMIT 1
       RETURNING id`,
    );
    try {
      const detectada = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
      expect(detectada.status).toBe(200);
      expect(detectada.body.ok).toBe(false);
      expect(detectada.body.motivo).toBe('HASH_DIVERGENTE');
      expect(detectada.body.id).toBe(Number(forjada.id));
    } finally {
      for (const tg of triggerDelete) await exec(`ALTER TABLE auditoria DISABLE TRIGGER "${tg}"`);
      try {
        await exec('DELETE FROM auditoria WHERE id = $1', [forjada.id]);
      } finally {
        for (const tg of triggerDelete) await exec(`ALTER TABLE auditoria ENABLE TRIGGER "${tg}"`);
      }
    }
    const restaurado = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(restaurado.status).toBe(200);
    expect(restaurado.body.ok).toBe(true);
  });
});
