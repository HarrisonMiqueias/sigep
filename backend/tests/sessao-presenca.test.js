import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, prepararSessao, auth,
} from './helpers.js';
import { q1 } from '../src/config/database.js';

describe('Sessão, presença, quórum e deliberação', () => {
  let app;
  let admin;
  let estrutura;
  let cenario;
  const sid = () => cenario.sessao.id;

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    estrutura = await criarEstrutura(app, admin.token, 9);
    cenario = await prepararSessao(app, admin.token, estrutura, { iniciar: false });
  });

  it('inicia a sessão mesmo sem quórum, audita o bloqueio deliberativo e recusa abrir votação', async () => {
    const estadoInicial = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estadoInicial.status).toBe(200);
    expect(estadoInicial.body.sessao.situacao).toBe('agendada');
    expect(estadoInicial.body.quorum.totalMembros).toBe(9);
    expect(estadoInicial.body.quorum.presentes).toBe(0);
    expect(estadoInicial.body.quorum.quorumAbertura).toMatchObject({ minimo: 5, atingido: false });
    expect(estadoInicial.body.quorum.quorumDeliberacao).toMatchObject({ minimo: 5, atingido: false });

    const inicio = await supertest(app).post(`/api/sessoes/${sid()}/iniciar`).set(auth(admin.token)).send({});
    expect(inicio.status).toBe(200);
    expect(inicio.body.sessao.situacao).toBe('em_andamento');
    expect(inicio.body.sessao.inicio_em).toBeTruthy();
    expect(inicio.body.etapas.find((e) => e.status === 'atual')).toBeTruthy();
    expect(inicio.body.etapaAtualPapel).toBe('abertura');
    expect(inicio.body.presencaCompleta).toBe(false);

    // A abertura sem quórum fica registrada na sessão e na auditoria
    const evento = await q1("SELECT tipo, dados FROM sessao_eventos WHERE sessao_id = $1 AND tipo = 'abertura'", [sid()]);
    expect(evento.dados.semQuorumAbertura).toBe(true);
    expect(evento.dados.quorumPresente).toBe(0);
    const audit = await q1("SELECT dados, descricao FROM auditoria WHERE acao = 'sessao.iniciada' AND sessao_id = $1 ORDER BY id DESC LIMIT 1", [sid()]);
    expect(audit.dados.semQuorumAbertura).toBe(true);
    expect(audit.descricao).toMatch(/sem quórum/i);

    // Na etapa Abertura (e sem presença completa) não é possível preparar votação
    const preparada = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid(),
      materias: [{ materiaId: cenario.materias[0].id }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    expect(preparada.status).toBe(409);
    expect(preparada.body.erro.codigo).toBe('PRESENCA_INCOMPLETA');

    // A troca manual de etapa não é permitida: as etapas são automáticas
    const trocaManual = await supertest(app).post(`/api/sessoes/${sid()}/etapa`).set(auth(admin.token)).send({ chave: 'ordem_do_dia' });
    expect(trocaManual.status).toBe(409);
    expect(trocaManual.body.erro.codigo).toBe('ETAPA_AUTOMATICA');
  });

  it('registra presença pelos tablets de forma idempotente e atinge o quórum', async () => {
    for (const t of estrutura.tablets) {
      const r = await supertest(app).post(`/api/tablet/sessoes/${sid()}/presenca`).set(auth(t.token)).send({});
      expect(r.status).toBe(201);
      expect(r.body.jaRegistrada).toBe(false);
      expect(r.body.presenca.status).toBe('presente');
    }

    // Reenvio do mesmo tablet é idempotente
    const t0 = estrutura.tablets[0];
    const repetido = await supertest(app).post(`/api/tablet/sessoes/${sid()}/presenca`).set(auth(t0.token)).send({});
    expect(repetido.status).toBe(201);
    expect(repetido.body.jaRegistrada).toBe(true);

    const estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.status).toBe(200);
    expect(estado.body.presencas).toHaveLength(9);
    expect(estado.body.presencas.every((p) => p.status === 'presente' && p.presente_efetivo)).toBe(true);
    expect(estado.body.quorum.presentes).toBe(9);
    expect(estado.body.quorum.ausentes).toBe(0);
    expect(estado.body.quorum.quorumAbertura).toMatchObject({ minimo: 5, atingido: true });
    expect(estado.body.quorum.quorumDeliberacao).toMatchObject({ minimo: 5, atingido: true });
    // Ao concluir a presença de todos, a etapa avança automaticamente para a Ordem do Dia
    expect(estado.body.presencaCompleta).toBe(true);
    expect(estado.body.etapaAtualPapel).toBe('ordem_do_dia');
    const etapaAudit = await q1(
      "SELECT dados FROM auditoria WHERE sessao_id = $1 AND acao = 'sessao.etapa_alterada' ORDER BY id DESC LIMIT 1",
      [sid()],
    );
    expect(etapaAudit.dados).toMatchObject({ chave: 'ordem_do_dia', automatico: true });

    // Snapshot dos participantes (migration 006) alimenta nome/partido no quórum e no painel
    const presenca0 = estado.body.presencas.find((p) => p.vereador_id === t0.vereadorId);
    expect(presenca0.nome_parlamentar).toBe(t0.nome);
    expect(presenca0.partido_sigla).toBe('PTX');
    expect(presenca0.partido_cor).toBe('#1f6feb');

    // Endpoint específico de presenças
    const pres = await supertest(app).get(`/api/sessoes/${sid()}/presencas`).set(auth(admin.token));
    expect(pres.status).toBe(200);
    expect(pres.body.presencas).toHaveLength(9);
    expect(pres.body.quorum.presentes).toBe(9);

    // Contexto do tablet reflete sessão, presença e quórum
    const ctx = await supertest(app).get('/api/tablet/contexto').set(auth(t0.token));
    expect(ctx.status).toBe(200);
    expect(ctx.body.sessao.id).toBe(sid());
    expect(ctx.body.sessao.situacao).toBe('em_andamento');
    expect(ctx.body.presenca.status).toBe('presente');
    expect(ctx.body.quorum.presentes).toBe(9);
    expect(ctx.body.quorum.quorumDeliberacao.atingido).toBe(true);
    expect(ctx.body.votacaoAberta).toBeNull();
    expect(Date.parse(ctx.body.servidorEm)).not.toBeNaN();
  });

  it('saída temporária e retorno atualizam o quórum efetivo', async () => {
    const t8 = estrutura.tablets[8];

    const saida = await supertest(app).post(`/api/tablet/sessoes/${sid()}/saida`).set(auth(t8.token)).send({});
    expect(saida.status).toBe(200);
    expect(saida.body.presenca.saida_em).toBeTruthy();
    expect(saida.body.presenca.retorno_em).toBeNull();

    // Repetir saída é idempotente
    const saidaRepetida = await supertest(app).post(`/api/tablet/sessoes/${sid()}/saida`).set(auth(t8.token)).send({});
    expect(saidaRepetida.status).toBe(200);
    expect(saidaRepetida.body.jaRegistrada).toBe(true);

    let estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(8);
    expect(estado.body.quorum.saidasTemporarias).toBe(1);
    expect(estado.body.quorum.ausentes).toBe(1);
    expect(estado.body.presencas.find((p) => p.vereador_id === t8.vereadorId).presente_efetivo).toBe(false);

    const retorno = await supertest(app).post(`/api/tablet/sessoes/${sid()}/retorno`).set(auth(t8.token)).send({});
    expect(retorno.status).toBe(200);
    expect(retorno.body.presenca.retorno_em).toBeTruthy();

    estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(9);
    expect(estado.body.quorum.saidasTemporarias).toBe(0);
    expect(estado.body.presencas.every((p) => p.presente_efetivo)).toBe(true);

    // Retorno sem saída pendente não altera a presença
    const semSaida = await supertest(app).post(`/api/tablet/sessoes/${sid()}/retorno`).set(auth(estrutura.tablets[7].token)).send({});
    expect(semSaida.status).toBe(200);
    expect(semSaida.body.jaRegistrada).toBe(true);
  });

  it('ações excepcionais do operador exigem justificativa, auditam e bloqueiam check-in do justificado', async () => {
    const t4 = estrutura.tablets[4];

    const semJustificativa = await supertest(app).post(`/api/sessoes/${sid()}/presenca`).set(auth(admin.token)).send({
      vereadorId: t4.vereadorId, acao: 'justificar',
    });
    expect(semJustificativa.status).toBe(400);
    expect(semJustificativa.body.erro.codigo).toBe('JUSTIFICATIVA_OBRIGATORIA');

    const justificar = await supertest(app).post(`/api/sessoes/${sid()}/presenca`).set(auth(admin.token)).send({
      vereadorId: t4.vereadorId, acao: 'justificar', justificativa: 'Atestado médico apresentado à Secretaria.',
    });
    expect(justificar.status).toBe(200);
    expect(justificar.body.presenca.status).toBe('justificado');

    let estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(8);
    expect(estado.body.quorum.justificados).toBe(1);

    // O próprio tablet não consegue sobrepor a justificativa registrada pelo operador
    const checkin = await supertest(app).post(`/api/tablet/sessoes/${sid()}/presenca`).set(auth(t4.token)).send({});
    expect(checkin.status).toBe(409);
    expect(checkin.body.erro.codigo).toBe('PRESENCA_BLOQUEADA');

    // O operador restabelece a presença com justificativa
    const registrar = await supertest(app).post(`/api/sessoes/${sid()}/presenca`).set(auth(admin.token)).send({
      vereadorId: t4.vereadorId, acao: 'registrar', justificativa: 'Parlamentar retornou ao plenário e assinou a lista.',
    });
    expect(registrar.status).toBe(200);
    expect(registrar.body.presenca.status).toBe('presente');

    estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(9);
    expect(estado.body.quorum.justificados).toBe(0);

    const auditorias = await q1(
      "SELECT count(*)::int AS total FROM auditoria WHERE sessao_id = $1 AND acao IN ('presenca.justificar_operador','presenca.registrar_operador')",
      [sid()],
    );
    expect(auditorias.total).toBe(2);
  });

  it('bloqueia a abertura de votação quando a presença cai abaixo do quórum de deliberação', async () => {
    // Justifica 5 parlamentares → presentes = 4 (< 5 exigidos)
    const reduzidos = estrutura.tablets.slice(4);
    for (const t of reduzidos) {
      const r = await supertest(app).post(`/api/sessoes/${sid()}/presenca`).set(auth(admin.token)).send({
        vereadorId: t.vereadorId, acao: 'justificar', justificativa: 'Afastamento temporário para diligência externa.',
      });
      expect(r.status).toBe(200);
    }
    let estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(4);
    expect(estado.body.quorum.quorumDeliberacao.atingido).toBe(false);

    const preparada = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid(),
      materias: [{ materiaId: cenario.materias[1].id }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    expect(preparada.status).toBe(201);
    const bloqueada = await supertest(app).post(`/api/votacoes/${preparada.body.id}/abrir`).set(auth(admin.token)).send({});
    expect(bloqueada.status).toBe(409);
    expect(bloqueada.body.erro.codigo).toBe('SEM_QUORUM_DELIBERACAO');

    // Restabelece os 5 parlamentares → quórum atinge 9 e a votação abre
    for (const t of reduzidos) {
      const r = await supertest(app).post(`/api/sessoes/${sid()}/presenca`).set(auth(admin.token)).send({
        vereadorId: t.vereadorId, acao: 'registrar', justificativa: 'Retorno ao plenário após diligência.',
      });
      expect(r.status).toBe(200);
    }
    estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.quorum.presentes).toBe(9);

    const aberta = await supertest(app).post(`/api/votacoes/${preparada.body.id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    expect(aberta.body.status).toBe('aberta');
    expect(aberta.body.totais.totalAptos).toBe(9);

    // Sem votos válidos, o encerramento registra rejeição (não deixa resultado pendente)
    const encerrada = await supertest(app).post(`/api/votacoes/${preparada.body.id}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.status).toBe('encerrada');
    expect(encerrada.body.resultado.resultado).toBe('rejeitada');
    expect(encerrada.body.resultado.total_votos).toBe(0);
    expect(encerrada.body.resultado.criterio).toMatch(/Não houve votos válidos/);

    // Concluída a última votação da Ordem do Dia, a sessão avança para o Encerramento
    estado = await supertest(app).get(`/api/sessoes/${sid()}/estado`).set(auth(admin.token));
    expect(estado.body.etapaAtualPapel).toBe('encerramento');
  });

  it('suspende, bloqueia presença e deliberação, retoma e encerra a sessão com ata automática', async () => {
    const t0 = estrutura.tablets[0];

    const suspender = await supertest(app).post(`/api/sessoes/${sid()}/suspender`).set(auth(admin.token)).send({ motivo: 'Intervalo regimental de 10 minutos.' });
    expect(suspender.status).toBe(200);
    expect(suspender.body.sessao.situacao).toBe('suspensa');
    expect(suspender.body.sessao.suspensao_motivo).toBe('Intervalo regimental de 10 minutos.');

    const presencaSuspensa = await supertest(app).post(`/api/tablet/sessoes/${sid()}/presenca`).set(auth(t0.token)).send({});
    expect(presencaSuspensa.status).toBe(409);
    expect(presencaSuspensa.body.erro.codigo).toBe('SESSAO_SUSPENSA');

    // Sessão suspensa (e já na etapa Encerramento) não permite preparar nova votação
    const preparadaSuspensa = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid(), materias: [{ materiaId: cenario.materias[2].id }], modalidade: 'nominal',
    });
    expect(preparadaSuspensa.status).toBe(409);
    expect(preparadaSuspensa.body.erro.codigo).toBe('SESSAO_NAO_HABILITADA');

    const retomar = await supertest(app).post(`/api/sessoes/${sid()}/retomar`).set(auth(admin.token)).send({});
    expect(retomar.status).toBe(200);
    expect(retomar.body.sessao.situacao).toBe('em_andamento');
    expect(retomar.body.etapaAtualPapel).toBe('encerramento');

    const encerrar = await supertest(app).post(`/api/sessoes/${sid()}/encerrar`).set(auth(admin.token)).send({});
    expect(encerrar.status).toBe(200);
    expect(encerrar.body.sessao.situacao).toBe('encerrada');
    expect(encerrar.body.sessao.encerramento_em).toBeTruthy();
    expect(encerrar.body.sessao.ata).toMatch(/Ata da/);
    expect(encerrar.body.sessao.ata).toMatch(/Quórum de presentes no encerramento: 9 de 9/);

    // Sessão encerrada não aceita check-in nem novo início
    const presencaApos = await supertest(app).post(`/api/tablet/sessoes/${sid()}/presenca`).set(auth(t0.token)).send({});
    expect(presencaApos.status).toBe(409);
    expect(presencaApos.body.erro.codigo).toBe('SESSAO_NAO_ABERTA');

    const reiniciar = await supertest(app).post(`/api/sessoes/${sid()}/iniciar`).set(auth(admin.token)).send({});
    expect(reiniciar.status).toBe(409);
    expect(reiniciar.body.erro.codigo).toBe('SESSAO_NAO_INICIAVEL');

    const suspenderEncerrada = await supertest(app).post(`/api/sessoes/${sid()}/suspender`).set(auth(admin.token)).send({});
    expect(suspenderEncerrada.status).toBe(409);
    expect(suspenderEncerrada.body.erro.codigo).toBe('SESSAO_NAO_SUSPENSAVEL');
  });
});
