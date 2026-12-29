import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, prepararSessao, auth,
  prepararVotacao, votar,
} from './helpers.js';
import { q, q1 } from '../src/config/database.js';

describe('Cenários de votação: modalidades, maiorias, impedimentos, empate e turnos', () => {
  let app;
  let admin;
  let estrutura;
  let cenario;
  let sid;
  let votacaoSecretaId;

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    estrutura = await criarEstrutura(app, admin.token, 9);
    cenario = await prepararSessao(app, admin.token, estrutura, { nMaterias: 11, iniciar: true, presenca: true });
    sid = cenario.sessao.id;

    // Votação âncora preparada na Ordem do Dia: enquanto houver uma votação preparada
    // pendente, a sessão permanece na Ordem do Dia entre os cenários desta suíte.
    await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: cenario.materias[10].id }],
      modalidade: 'nominal',
      titulo: 'Votação reserva da suíte de cenários',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
  });

  const votacao = (id) => supertest(app).get(`/api/votacoes/${id}`).set(auth(admin.token));
  const painel = () => supertest(app).get(`/api/publico/sessoes/${sid}/painel`);
  const materiaId = (i) => cenario.materias[i].id;
  const encerrar = async (id, corpo = {}) => {
    const r = await supertest(app).post(`/api/votacoes/${id}/encerrar`).set(auth(admin.token)).send(corpo);
    if (r.status === 200) return r;
    if (r.status === 409 && r.body?.erro?.codigo === 'VOTACAO_NAO_ABERTA') {
      const detalhe = await votacao(id);
      if (detalhe.status === 200 && detalhe.body.status === 'encerrada') return detalhe;
    }
    throw new Error(`encerrar votação: ${r.status} ${JSON.stringify(r.body)}`);
  };

  it('nominal pública: impedimento, abstenção, duplicidade, painel público e apuração por maioria simples', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(0) }],
      modalidade: 'nominal',
      secreta: false,
      turno: 1,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true, desempate: 'rejeicao' },
    });
    const id = prep.id;
    expect(prep.status).toBe('preparada');
    expect(prep.modalidade).toBe('nominal');
    expect(prep.secreta).toBe(false);
    expect(prep.em_bloco).toBe(false);
    expect(prep.regras).toMatchObject({ tipo_maioria: 'simples', base_calculo: 'presentes', permitir_abstencao: true, desempate: 'rejeicao' });
    expect(prep.materias).toHaveLength(1);
    expect(prep.materias[0]).toMatchObject({ materia_id: materiaId(0), pauta_item_status: 'pendente' });
    expect(prep.materias[0].pauta_item_id).toBeTruthy();
    expect(prep.participantes).toHaveLength(9);
    expect(prep.participantes.every((p) => p.situacao === 'apto')).toBe(true);

    // Impedimento exige motivo e é aplicado somente ao parlamentar apto
    const semMotivo = await supertest(app).post(`/api/votacoes/${id}/impedimentos`).set(auth(admin.token)).send({
      vereadorId: estrutura.tablets[8].vereadorId, impedido: true, motivo: 'abc',
    });
    expect(semMotivo.status).toBe(400);
    expect(semMotivo.body.erro.codigo).toBe('MOTIVO_OBRIGATORIO');

    const impedir = await supertest(app).post(`/api/votacoes/${id}/impedimentos`).set(auth(admin.token)).send({
      vereadorId: estrutura.tablets[8].vereadorId, impedido: true, motivo: 'Interesse pessoal na matéria em deliberação.',
    });
    expect(impedir.status).toBe(200);
    const impedido = impedir.body.participantes.find((p) => p.vereador_id === estrutura.tablets[8].vereadorId);
    expect(impedido.situacao).toBe('impedido');
    expect(impedido.motivo).toMatch(/Interesse pessoal/);

    const aberta = await supertest(app).post(`/api/votacoes/${id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    expect(aberta.body.status).toBe('aberta');
    expect(aberta.body.aberta_em).toBeTruthy();
    expect(aberta.body.total_membros_snapshot).toBe(9);
    expect(aberta.body.quorum_presente_abertura).toBe(9);
    expect(aberta.body.totais).toMatchObject({ totalAptos: 8, impedidos: 1, ausentes: 0, totalMembros: 9 });
    expect(aberta.body.contagem).toMatchObject({ sim: 0, nao: 0, abstencao: 0, totalVotos: 0 });
    expect(aberta.body.materias[0]).toMatchObject({ materia_situacao: 'em_votacao', pauta_item_status: 'em_votacao' });

    // Enquanto uma votação está aberta, outra preparada não pode ser aberta
    const prepSecreta = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(1) }],
      modalidade: 'nominal',
      secreta: true,
      turno: 1,
      titulo: 'Votação secreta de teste',
      regras: { tipoMaioria: 'absoluta', baseCalculo: 'membros_legislatura', permitirAbstencao: true },
    });
    votacaoSecretaId = prepSecreta.id;
    const conflitoAbertura = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/abrir`).set(auth(admin.token)).send({});
    expect(conflitoAbertura.status).toBe(409);
    expect(conflitoAbertura.body.erro.codigo).toBe('VOTACAO_EM_CURSO');
    expect(conflitoAbertura.body.erro.detalhes.votacaoId).toBe(id);

    // Atualização da preparação (título/regras) antes de abrir
    const atualizada = await supertest(app).put(`/api/votacoes/${votacaoSecretaId}`).set(auth(admin.token)).send({
      titulo: 'Votação secreta — maioria absoluta', regras: { tipoMaioria: 'absoluta', baseCalculo: 'membros_legislatura', permitirAbstencao: true },
    });
    expect(atualizada.status).toBe(200);
    expect(atualizada.body.titulo).toBe('Votação secreta — maioria absoluta');
    expect(atualizada.body.status).toBe('preparada');

    // Impedido não vota; voto inválido é rejeitado
    const votoImpedido = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[8].token)).send({ voto: 'sim' });
    expect(votoImpedido.status).toBe(403);
    expect(votoImpedido.body.erro.codigo).toBe('VOTANTE_IMPEDIDO');
    const votoInvalido = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'talvez' });
    expect(votoInvalido.status).toBe(400);
    expect(votoInvalido.body.erro.codigo).toBe('VOTO_INVALIDO');

    // 5 SIM, 2 NÃO (t8 impedido; t7 ainda não votou) — votação permanece aberta
    const votosParciais = await votar(app, estrutura, id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'nao', 6: 'nao',
    });
    expect(votosParciais).toHaveLength(7);
    expect(votosParciais.every((v) => v.status === 201 && v.body.jaRegistrado === false && v.body.ok === true)).toBe(true);

    // Detalhe da votação durante a abertura: votos nominais públicos e contagem parcial
    const durante = await votacao(id);
    expect(durante.status).toBe(200);
    expect(durante.body.status).toBe('aberta');
    expect(durante.body.contagem).toEqual({ sim: 5, nao: 2, abstencao: 0, totalVotos: 7 });
    expect(durante.body.votos).toHaveLength(7);
    expect(durante.body.votos.find((v) => v.vereador_id === estrutura.tablets[0].vereadorId)).toMatchObject({ voto: 'sim', partido_sigla: 'PTX' });

    // Painel público durante a votação aberta
    const painelAberto = await painel();
    expect(painelAberto.status).toBe(200);
    expect(painelAberto.body.tela).toBe('votacao');
    expect(painelAberto.body.telaMotivo.votacaoAberta).toBe(true);
    expect(painelAberto.body.votacao).toMatchObject({ id, status: 'aberta', modalidade: 'nominal', secreta: false });
    expect(painelAberto.body.votacao.contagem).toEqual({ sim: 5, nao: 2, abstencao: 0, totalVotos: 7 });
    expect(painelAberto.body.votacao.votos).toHaveLength(7);
    expect(painelAberto.body.votacao.votos[0]).toHaveProperty('nomeParlamentar');

    // Último voto apto (t7): 5 SIM, 2 NÃO, 1 ABSTENÇÃO — encerra automaticamente
    const ultimoVoto = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[7].token)).send({ voto: 'abstencao' });
    expect(ultimoVoto.status).toBe(201);
    expect(ultimoVoto.body.votacaoEncerrada).toBe(true);

    // Voto repetido: igual é idempotente; diferente é conflito
    const repetidoIgual = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' });
    expect(repetidoIgual.status).toBe(201);
    expect(repetidoIgual.body.jaRegistrado).toBe(true);
    const repetidoDiferente = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'nao' });
    expect(repetidoDiferente.status).toBe(409);
    expect(repetidoDiferente.body.erro.codigo).toBe('VOTO_JA_REGISTRADO');
    const totalVotosDb = await q1('SELECT count(*)::int AS total FROM votacao_votos WHERE votacao_id = $1', [id]);
    expect(totalVotosDb.total).toBe(8);

    // Encerramento manual após o fechamento automático é recusado; a apuração já foi consolidada
    const encerrarManual = await supertest(app).post(`/api/votacoes/${id}/encerrar`).set(auth(admin.token)).send({ motivo: 'Votação concluída.' });
    expect(encerrarManual.status).toBe(409);
    expect(encerrarManual.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
    const encerrada = await votacao(id);
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.status).toBe('encerrada');
    expect(encerrada.body.resultado).toMatchObject({
      resultado: 'aprovada', sim: 5, nao: 2, abstencao: 1, total_votos: 8, total_aptos: 8, impedidos: 1,
      ausentes: 0, total_membros: 9, tipo_maioria: 'simples', base_calculo: 'presentes', base_valor: 9,
      minimo_votos: null, desempate_voto: null,
    });
    expect(encerrada.body.resultado.criterio).toMatch(/Maioria simples/);
    expect(encerrada.body.resultado.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(encerrada.body.materias[0]).toMatchObject({ materia_situacao: 'aprovada', pauta_item_status: 'votada' });

    const tramitacao = await q1(
      'SELECT situacao, sessao_id, votacao_id FROM materias_tramitacoes WHERE materia_id = $1 ORDER BY id DESC LIMIT 1',
      [materiaId(0)],
    );
    expect(tramitacao).toMatchObject({ situacao: 'aprovada', sessao_id: sid, votacao_id: id });
    const resultadoDb = await q1('SELECT hash, resultado FROM votacao_resultados WHERE votacao_id = $1', [id]);
    expect(resultadoDb.hash).toBe(encerrada.body.resultado.hash);
    const eventoEncerrada = await q1("SELECT dados FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'encerrada'", [id]);
    expect(eventoEncerrada.dados).toMatchObject({ resultado: 'aprovada', sim: 5, nao: 2, abstencao: 1, desempatePendente: false });

    // Painel após o encerramento: tela de resultado dentro da janela configurada
    const painelResultado = await painel();
    expect(painelResultado.status).toBe(200);
    expect(painelResultado.body.tela).toBe('resultado');
    expect(painelResultado.body.telaMotivo.resultadoRecente).toBe(true);
    expect(painelResultado.body.votacao.id).toBe(id);
    expect(painelResultado.body.votacao.resultado).toMatchObject({ resultado: 'aprovada', sim: 5, nao: 2, abstencao: 1, totalVotos: 8 });
    expect(painelResultado.body.votacao.contagem).toEqual({ sim: 5, nao: 2, abstencao: 1, totalVotos: 8 });
    expect(painelResultado.body.votacao.resultado.hash).toBe(resultadoDb.hash);
    expect(painelResultado.body.votacao.votos).toHaveLength(8);

    // Voto de parlamentar que não votou após o encerramento é recusado
    const aposEncerrar = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[8].token)).send({ voto: 'sim' });
    expect(aposEncerrar.status).toBe(409);
    expect(aposEncerrar.body.erro.codigo).toBe('VOTACAO_NAO_ABERTA');
  });

  it('votação secreta: sigilo no banco, na API, no painel e na auditoria; maioria absoluta por membros', async () => {
    const prep = await votacao(votacaoSecretaId);
    expect(prep.body.secreta).toBe(true);
    expect(prep.body.modalidade).toBe('nominal');

    const abertura = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/abrir`).set(auth(admin.token)).send({});
    expect(abertura.status).toBe(200);
    expect(abertura.body.status).toBe('aberta');
    expect(abertura.body.totais).toMatchObject({ totalAptos: 9, impedidos: 0, totalMembros: 9 });

    // 6 SIM, 2 NÃO (t8 ainda não votou) — a votação permanece aberta
    const votosParciais = await votar(app, estrutura, votacaoSecretaId, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'sim', 6: 'nao', 7: 'nao',
    });
    expect(votosParciais.every((v) => v.status === 201 && v.body.jaRegistrado === false)).toBe(true);

    // Painel público: apenas total agregado durante a votação, sem votos nominais
    const painelAberto = await painel();
    expect(painelAberto.body.tela).toBe('votacao');
    expect(painelAberto.body.votacao).toMatchObject({ id: votacaoSecretaId, secreta: true, status: 'aberta' });
    expect(painelAberto.body.votacao.contagem).toEqual({ totalVotos: 8 });
    expect(painelAberto.body.votacao.votos).toBeUndefined();
    for (const t of estrutura.tablets) {
      expect(JSON.stringify(painelAberto.body.votacao)).not.toContain(t.vereadorId);
    }

    // Contexto do tablet: própria participação sem revelar escolha
    const ctx = await supertest(app).get('/api/tablet/contexto').set(auth(estrutura.tablets[0].token));
    expect(ctx.status).toBe(200);
    expect(ctx.body.votacaoAberta).toMatchObject({ id: votacaoSecretaId, secreta: true, modalidade: 'nominal' });
    expect(ctx.body.votacaoAberta.minhaParticipacao).toMatchObject({ situacao: 'apto', jaVotou: true, voto: null });
    expect(ctx.body.votacaoAberta.contagem).toBeNull();

    // Segundo voto secreto é recusado, sem revelar nem permitir troca
    const repetido = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'nao' });
    expect(repetido.status).toBe(409);
    expect(repetido.body.erro.codigo).toBe('VOTO_JA_REGISTRADO');
    expect(repetido.body.erro.detalhes).toEqual({ votoSecreto: true });
    const ainda8 = await q1('SELECT count(*)::int AS total FROM votos_sigilosos WHERE votacao_id = $1', [votacaoSecretaId]);
    expect(ainda8.total).toBe(8);

    // Último voto (t8: abstencao) fecha automaticamente a votação (6 SIM, 2 NÃO, 1 ABSTENÇÃO)
    const ultimoVoto = await supertest(app).post(`/api/votacoes/${votacaoSecretaId}/votos`).set(auth(estrutura.tablets[8].token)).send({ voto: 'abstencao' });
    expect(ultimoVoto.status).toBe(201);
    expect(ultimoVoto.body.votacaoEncerrada).toBe(true);

    // Persistência: nenhum voto em votacao_votos; segredo sem vínculo com parlamentar
    const votosPublicos = await q1('SELECT count(*)::int AS total FROM votacao_votos WHERE votacao_id = $1', [votacaoSecretaId]);
    expect(votosPublicos.total).toBe(0);
    const sigilosos = await q("SELECT voto, count(*)::int AS total FROM votos_sigilosos WHERE votacao_id = $1 GROUP BY voto ORDER BY voto", [votacaoSecretaId]);
    expect(sigilosos).toEqual([
      { voto: 'abstencao', total: 1 },
      { voto: 'nao', total: 2 },
      { voto: 'sim', total: 6 },
    ]);
    const colunas = await q(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'votos_sigilosos' ORDER BY ordinal_position",
    );
    expect(colunas.map((c) => c.column_name)).toEqual(['id', 'votacao_id', 'voto']);
    const marcas = await q1('SELECT count(*)::int AS total FROM votacao_participantes WHERE votacao_id = $1 AND votou_em IS NOT NULL', [votacaoSecretaId]);
    expect(marcas.total).toBe(9);

    // Detalhe administrativo não expõe votos individuais
    const detalhe = await votacao(votacaoSecretaId);
    expect(detalhe.status).toBe(200);
    expect(detalhe.body.status).toBe('encerrada');
    expect(detalhe.body.secreta).toBe(true);
    expect(detalhe.body.votos).toBeNull();
    expect(detalhe.body.contagem).toEqual({ sim: 6, nao: 2, abstencao: 1, totalVotos: 9 });
    const eventosVoto = detalhe.body.eventos.filter((e) => e.tipo === 'voto_registrado');
    expect(eventosVoto).toHaveLength(9);
    expect(eventosVoto.every((e) => e.usuario_id === null && Object.keys(e.dados).length === 0)).toBe(true);
    expect(JSON.stringify(eventosVoto)).not.toMatch(/sim|nao|abstencao|vereador/i);

    // Auditoria registra autoria do ato de votar, mas nunca a escolha
    const auditorias = await q(
      "SELECT dados, usuario_id FROM auditoria WHERE acao = 'votacao.voto_secreto' AND entidade_id = $1",
      [votacaoSecretaId],
    );
    expect(auditorias).toHaveLength(9);
    expect(auditorias.every((a) => a.usuario_id !== null)).toBe(true);
    expect(
      auditorias.every(
        (a) => a.dados.modalidade === 'nominal' && a.dados.secreta === true && Object.keys(a.dados).length === 2,
      ),
    ).toBe(true);
    const textoAuditoria = JSON.stringify(auditorias);
    for (const t of estrutura.tablets) expect(textoAuditoria).not.toContain(t.vereadorId);
    expect(textoAuditoria).not.toMatch(/abstencao|"voto"/);

    // Encerramento automático: maioria absoluta dos membros (9 → mínimo 5)
    const encerrada = await votacao(votacaoSecretaId);
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.resultado).toMatchObject({
      resultado: 'aprovada', sim: 6, nao: 2, abstencao: 1, total_votos: 9, total_aptos: 9, total_membros: 9,
      tipo_maioria: 'absoluta', base_calculo: 'membros_legislatura', base_valor: 9, minimo_votos: 5,
    });
    expect(encerrada.body.resultado.criterio).toMatch(/Maioria absoluta/);
    expect(encerrada.body.materias[0].materia_situacao).toBe('aprovada');

    // Após o encerramento o painel mostra o placar agregado, nunca votos individuais
    const painelFinal = await painel();
    expect(painelFinal.body.votacao).toMatchObject({ id: votacaoSecretaId, secreta: true, status: 'encerrada' });
    expect(painelFinal.body.votacao.resultado).toMatchObject({ resultado: 'aprovada', sim: 6, nao: 2, abstencao: 1, totalVotos: 9, minimoVotos: 5 });
    expect(painelFinal.body.votacao.contagem).toEqual({ sim: 6, nao: 2, abstencao: 1, totalVotos: 9 });
    expect(painelFinal.body.votacao.votos).toBeUndefined();
    for (const t of estrutura.tablets) {
      expect(JSON.stringify(painelFinal.body.votacao)).not.toContain(t.vereadorId);
    }
  });

  it('valida regras e rejeita maioria qualificada (2/3) quando o SIM não atinge o mínimo', async () => {
    const semMaterias = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [], modalidade: 'nominal',
    });
    expect(semMaterias.status).toBe(400);
    expect(semMaterias.body.erro.codigo).toBe('MATERIAS_OBRIGATORIAS');

    const simbolicaSecreta = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [{ materiaId: materiaId(2) }], modalidade: 'simbolica', secreta: true,
    });
    expect(simbolicaSecreta.status).toBe(400);
    expect(simbolicaSecreta.body.erro.codigo).toBe('SIMBOLICA_NAO_SECRETA');

    const fracaoInvalida = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [{ materiaId: materiaId(2) }], modalidade: 'nominal',
      regras: { tipoMaioria: 'qualificada', fracaoNumerador: 4, fracaoDenominador: 3 },
    });
    expect(fracaoInvalida.status).toBe(400);
    expect(fracaoInvalida.body.erro.codigo).toBe('REGRAS_VOTACAO_INVALIDAS');

    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(2) }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'qualificada', fracaoNumerador: 2, fracaoDenominador: 3, baseCalculo: 'membros_legislatura' },
    });
    expect(prep.regras).toMatchObject({ tipo_maioria: 'qualificada', fracao_numerador: 2, fracao_denominador: 3, base_calculo: 'membros_legislatura' });
    const aberta = await supertest(app).post(`/api/votacoes/${prep.id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);

    // 5 SIM x 4 NÃO: maioria simples aprovaria, mas 2/3 de 9 = 6 votos mínimos
    await votar(app, estrutura, prep.id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'nao', 6: 'nao', 7: 'nao', 8: 'nao',
    });
    const encerrada = await encerrar(prep.id);
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.resultado).toMatchObject({
      resultado: 'rejeitada', sim: 5, nao: 4, abstencao: 0, total_votos: 9, base_valor: 9, minimo_votos: 6,
      tipo_maioria: 'qualificada', base_calculo: 'membros_legislatura',
    });
    expect(encerrada.body.resultado.criterio).toMatch(/Maioria qualificada \(2\/3\)/);
    expect(encerrada.body.resultado.criterio).toMatch(/Mínimo não atingido/);
    expect(encerrada.body.materias[0]).toMatchObject({ materia_situacao: 'rejeitada', pauta_item_status: 'votada' });
  });

  it('empate em maioria simples com desempate do Presidente mantém o hash e conclui a matéria', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(3) }],
      modalidade: 'nominal',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', desempate: 'presidente', permitirAbstencao: true },
    });
    const id = prep.id;
    expect(prep.regras.desempate).toBe('presidente');
    const aberta = await supertest(app).post(`/api/votacoes/${id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);

    // 4 SIM, 4 NÃO e 1 ABSTENÇÃO → empate
    await votar(app, estrutura, id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'nao', 5: 'nao', 6: 'nao', 7: 'nao', 8: 'abstencao',
    });
    const encerrada = await encerrar(id);
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.status).toBe('encerrada');
    expect(encerrada.body.resultado).toMatchObject({
      resultado: 'empate', sim: 4, nao: 4, abstencao: 1, total_votos: 9, base_valor: 9, minimo_votos: null,
      desempate_voto: null, desempate_por: null,
    });
    expect(encerrada.body.resultado.criterio).toMatch(/desempate do Presidente/);
    // Matéria e pauta permanecem em votação aguardando o desempate
    expect(encerrada.body.materias[0]).toMatchObject({ materia_situacao: 'em_votacao', pauta_item_status: 'em_votacao' });
    const eventoEmpate = await q1("SELECT dados FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'encerrada'", [id]);
    expect(eventoEmpate.dados).toMatchObject({ resultado: 'empate', desempatePendente: true });
    const hashAntes = encerrada.body.resultado.hash;

    // Voto de desempate inválido
    const invalido = await supertest(app).post(`/api/votacoes/${id}/desempate`).set(auth(admin.token)).send({ voto: 'abstencao' });
    expect(invalido.status).toBe(400);
    expect(invalido.body.erro.codigo).toBe('VOTO_INVALIDO');

    const desempate = await supertest(app).post(`/api/votacoes/${id}/desempate`).set(auth(admin.token)).send({ voto: 'sim' });
    expect(desempate.status).toBe(200);
    expect(desempate.body.resultado).toMatchObject({ resultado: 'aprovada', sim: 4, nao: 4, abstencao: 1, desempate_voto: 'sim', desempate_por: admin.usuario.id });
    expect(desempate.body.resultado.desempate_em).toBeTruthy();
    // Trigger preserva hash, placar e totais; apenas muda o resultado e os campos de desempate
    expect(desempate.body.resultado.hash).toBe(hashAntes);
    expect(desempate.body.materias[0]).toMatchObject({ materia_situacao: 'aprovada', pauta_item_status: 'votada' });

    const resultadoDb = await q1('SELECT hash, sim, nao, abstencao, desempate_voto, desempate_por, desempate_em FROM votacao_resultados WHERE votacao_id = $1', [id]);
    expect(resultadoDb).toMatchObject({ hash: hashAntes, sim: 4, nao: 4, abstencao: 1, desempate_voto: 'sim', desempate_por: admin.usuario.id });
    expect(resultadoDb.desempate_em).toBeTruthy();
    const eventoDesempate = await q1("SELECT dados FROM votacao_eventos WHERE votacao_id = $1 AND tipo = 'desempate'", [id]);
    expect(eventoDesempate.dados).toEqual({ voto: 'sim', resultado: 'aprovada' });
    const auditoriaDesempate = await q1("SELECT dados FROM auditoria WHERE acao = 'votacao.desempate' AND entidade_id = $1 ORDER BY id DESC LIMIT 1", [id]);
    expect(auditoriaDesempate.dados).toMatchObject({ votacaoId: id, votoDesempate: 'sim', resultadoNovo: 'aprovada' });

    const repetido = await supertest(app).post(`/api/votacoes/${id}/desempate`).set(auth(admin.token)).send({ voto: 'nao' });
    expect(repetido.status).toBe(409);
    expect(repetido.body.erro.codigo).toBe('SEM_EMPATE_PENDENTE');
  });

  it('votação simbólica recusa votos individuais e exige resultado declarado pela presidência', async () => {
    const prep = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(4) }],
      modalidade: 'simbolica',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    const id = prep.id;
    expect(prep.modalidade).toBe('simbolica');
    const aberta = await supertest(app).post(`/api/votacoes/${id}/abrir`).set(auth(admin.token)).send({});
    expect(aberta.status).toBe(200);
    expect(aberta.body.totais.totalAptos).toBe(9);

    // Votação simbólica não aceita voto eletrônico individual
    const votoIndividual = await supertest(app).post(`/api/votacoes/${id}/votos`).set(auth(estrutura.tablets[0].token)).send({ voto: 'sim' });
    expect(votoIndividual.status).toBe(409);
    expect(votoIndividual.body.erro.codigo).toBe('VOTACAO_SIMBOLICA_SEM_VOTO');

    // Encerrar sem resultado manual é recusado
    const semManual = await supertest(app).post(`/api/votacoes/${id}/encerrar`).set(auth(admin.token)).send({});
    expect(semManual.status).toBe(409);
    expect(semManual.body.erro.codigo).toBe('RESULTADO_MANUAL_OBRIGATORIO');

    const encerrada = await supertest(app).post(`/api/votacoes/${id}/encerrar`).set(auth(admin.token)).send({ resultadoManual: 'aprovada' });
    expect(encerrada.status).toBe(200);
    expect(encerrada.body.status).toBe('encerrada');
    expect(encerrada.body.resultado_manual).toBe('aprovada');
    expect(encerrada.body.resultado).toMatchObject({
      resultado: 'aprovada', sim: 0, nao: 0, abstencao: 0, total_votos: 0, base_valor: null, minimo_votos: null,
    });
    expect(encerrada.body.resultado.criterio).toMatch(/simbólica/);
    expect(encerrada.body.resultado.criterio).toMatch(/APROVADA/);
    expect(encerrada.body.materias[0].materia_situacao).toBe('aprovada');

    const painelFinal = await painel();
    expect(painelFinal.body.votacao).toMatchObject({ id, modalidade: 'simbolica', status: 'encerrada', resultadoManual: 'aprovada' });
    expect(painelFinal.body.votacao.resultado.resultado).toBe('aprovada');
    // Resultado simbólico não gera votos individuais
    const votos = await q1('SELECT count(*)::int AS total FROM votacao_votos WHERE votacao_id = $1', [id]);
    expect(votos.total).toBe(0);
  });

  it('votação em bloco decide todas as matérias e o 2º turno depende do 1º turno encerrado', async () => {
    // Validações de preparação
    const duplicada = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [{ materiaId: materiaId(5) }, { materiaId: materiaId(5) }], modalidade: 'nominal',
    });
    expect(duplicada.status).toBe(409);
    expect(duplicada.body.erro.codigo).toBe('MATERIA_DUPLICADA');

    const semOrigem = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [{ materiaId: materiaId(7) }], modalidade: 'nominal', turno: 2,
    });
    expect(semOrigem.status).toBe(400);
    expect(semOrigem.body.erro.codigo).toBe('ORIGEM_OBRIGATORIA');

    // Bloco com duas matérias
    const bloco = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(5) }, { materiaId: materiaId(6) }],
      modalidade: 'nominal',
      emBloco: true,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    expect(bloco.em_bloco).toBe(true);
    expect(bloco.materias.map((m) => m.materia_id)).toEqual([materiaId(5), materiaId(6)]);
    const abertaBloco = await supertest(app).post(`/api/votacoes/${bloco.id}/abrir`).set(auth(admin.token)).send({});
    expect(abertaBloco.status).toBe(200);
    expect(abertaBloco.body.materias.every((m) => m.materia_situacao === 'em_votacao' && m.pauta_item_status === 'em_votacao')).toBe(true);
    await votar(app, estrutura, bloco.id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'sim', 6: 'sim', 7: 'sim', 8: 'sim',
    });
    const encerradaBloco = await encerrar(bloco.id);
    expect(encerradaBloco.status).toBe(200);
    expect(encerradaBloco.body.resultado).toMatchObject({ resultado: 'aprovada', sim: 9, nao: 0, abstencao: 0, total_votos: 9 });
    expect(encerradaBloco.body.materias).toHaveLength(2);
    expect(encerradaBloco.body.materias.every((m) => m.materia_situacao === 'aprovada' && m.pauta_item_status === 'votada')).toBe(true);
    const tramitacoesBloco = await q1('SELECT count(*)::int AS total FROM materias_tramitacoes WHERE votacao_id = $1', [bloco.id]);
    expect(tramitacoesBloco.total).toBe(2);

    // 1º turno da matéria 7: aprovado por maioria simples (6 SIM x 3 NÃO)
    const primeiro = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(7) }],
      modalidade: 'nominal', turno: 1,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    await supertest(app).post(`/api/votacoes/${primeiro.id}/abrir`).set(auth(admin.token)).send({});
    await votar(app, estrutura, primeiro.id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'sim', 6: 'nao', 7: 'nao', 8: 'nao',
    });
    const fimPrimeiro = await encerrar(primeiro.id);
    expect(fimPrimeiro.status).toBe(200);
    expect(fimPrimeiro.body.turno).toBe(1);
    expect(fimPrimeiro.body.resultado).toMatchObject({ resultado: 'aprovada', sim: 6, nao: 3 });

    // 2º turno exige origem de 1º turno já encerrada
    const origemPreparada = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(9) }],
      modalidade: 'nominal', turno: 1,
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes' },
    });
    const origemNaoEncerrada = await supertest(app).post('/api/votacoes').set(auth(admin.token)).send({
      sessaoId: sid, materias: [{ materiaId: materiaId(7) }], modalidade: 'nominal', turno: 2, votacaoOrigemId: origemPreparada.id,
    });
    expect(origemNaoEncerrada.status).toBe(409);
    expect(origemNaoEncerrada.body.erro.codigo).toBe('ORIGEM_NAO_ENCERRADA');

    // 2º turno com origem de 1º turno encerrada (maioria absoluta: 5 de 9)
    const segundo = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: materiaId(7) }],
      modalidade: 'nominal', turno: 2, votacaoOrigemId: primeiro.id,
      titulo: 'Segundo turno da matéria 7',
      regras: { tipoMaioria: 'absoluta', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    expect(segundo.turno).toBe(2);
    expect(segundo.votacao_origem_id).toBe(primeiro.id);
    const abertaSegundo = await supertest(app).post(`/api/votacoes/${segundo.id}/abrir`).set(auth(admin.token)).send({});
    expect(abertaSegundo.status).toBe(200);
    await votar(app, estrutura, segundo.id, {
      0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'sim', 5: 'nao', 6: 'nao', 7: 'abstencao', 8: 'abstencao',
    });
    const fimSegundo = await encerrar(segundo.id);
    expect(fimSegundo.status).toBe(200);
    expect(fimSegundo.body.turno).toBe(2);
    expect(fimSegundo.body.resultado).toMatchObject({
      resultado: 'aprovada', sim: 5, nao: 2, abstencao: 2, total_votos: 9, base_valor: 9, minimo_votos: 5,
    });
    expect(fimSegundo.body.materias[0].materia_situacao).toBe('aprovada');

    // Listagem da sessão traz os dois turnos
    const lista = await supertest(app).get(`/api/votacoes?sessaoId=${sid}`).set(auth(admin.token));
    expect(lista.status).toBe(200);
    const ids = lista.body.itens.map((v) => v.id);
    expect(ids).toEqual(expect.arrayContaining([primeiro.id, segundo.id, bloco.id, votacaoSecretaId]));
  });
});
