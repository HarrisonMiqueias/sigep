import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, forbidden, notFound, badRequest } from '../utils/errors.js';
import { uuid, paraInt } from '../utils/helpers.js';
import { auditar } from './auditoria.service.js';
import { obterConfig } from './config.service.js';
import { notificarPorPermissao } from './notificacoes.service.js';
import { emitirSessao } from '../realtime/events.js';
import { logger } from '../config/logger.js';
import { PAPEIS_ETAPA, obterPapelEtapaSessao } from './etapa.service.js';

let intervaloMotor = null;
let tickEmExecucao = false;

const ms = (d) => (d ? new Date(d).getTime() : 0);
const restanteDe = (d, agora = new Date()) => Math.max(0, ms(d.termina_em) - agora.getTime());

async function configDiscurso(opts = {}) {
  return obterConfig('discurso', opts);
}

function normalizarAlertas(lista) {
  if (!Array.isArray(lista)) return [60, 30];
  return [...new Set(lista.map((n) => paraInt(n, 0)).filter((n) => n > 0 && n <= 3600))].sort((a, b) => b - a);
}

/* =========================================================================
 * CONSULTAS DE ESTADO
 * ========================================================================= */

export async function listarInscricoes(sessaoId, opts = {}) {
  return q(
    `SELECT i.*, v.nome_parlamentar, v.nome_completo, v.foto_url,
            part.partido_sigla, part.partido_nome, part.partido_cor,
            td.nome AS tipo_nome, td.slug AS tipo_slug, td.tempo_padrao_seg,
            m.numero AS materia_numero, m.ano AS materia_ano, m.ementa AS materia_ementa,
            tm.sigla AS materia_tipo_sigla
       FROM discurso_inscricoes i
       JOIN vereadores v ON v.id = i.vereador_id
       JOIN tipos_discursos td ON td.id = i.tipo_discurso_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = i.sessao_id AND part.vereador_id = i.vereador_id
       LEFT JOIN materias m ON m.id = i.materia_id
       LEFT JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
      WHERE i.sessao_id = $1
      ORDER BY i.ordem`,
    [sessaoId],
    opts,
  );
}

export async function montarEstadoDiscursos(sessaoId, opts = {}) {
  const agora = new Date();
  const cfg = await configDiscurso(opts);
  const alertasSeg = normalizarAlertas(cfg.alertas_seg);

  const atualRow = await q1(
    `SELECT d.*, v.nome_parlamentar, v.nome_completo, v.foto_url,
            part.partido_sigla, part.partido_nome, part.partido_cor,
            td.nome AS tipo_nome, td.slug AS tipo_slug,
            m.numero AS materia_numero, m.ano AS materia_ano, m.ementa AS materia_ementa,
            tm.sigla AS materia_tipo_sigla,
            u.nome AS iniciado_por_nome
       FROM discursos d
       JOIN vereadores v ON v.id = d.vereador_id
       JOIN tipos_discursos td ON td.id = d.tipo_discurso_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = d.sessao_id AND part.vereador_id = d.vereador_id
       LEFT JOIN materias m ON m.id = d.materia_id
       LEFT JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
       LEFT JOIN usuarios u ON u.id = d.criado_por
      WHERE d.sessao_id = $1 AND d.status IN ('em_andamento','pausado')
      LIMIT 1`,
    [sessaoId],
    opts,
  );

  let atual = null;
  if (atualRow) {
    const emAndamento = atualRow.status === 'em_andamento';
    const restanteMs = emAndamento ? restanteDe(atualRow, agora) : Number(atualRow.restante_ms);
    atual = {
      ...atualRow,
      restante_ms: restanteMs,
      em_andamento: emAndamento,
      em_aparte: Boolean(atualRow.interrompido_por_aparte_id),
      tempo_decorrido_ms: Math.max(0, Number(atualRow.tempo_total_seg) * 1000 - restanteMs),
    };
  }

  const aparteRow = await q1(
    `SELECT a.id, a.discurso_id, a.vereador_id, a.tempo_seg, a.solicitado_em, a.respondido_em, a.termina_em,
            v.nome_parlamentar, v.foto_url, part.partido_sigla, part.partido_cor
       FROM discurso_apartes a
       JOIN discursos d ON d.id = a.discurso_id
       JOIN vereadores v ON v.id = a.vereador_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = d.sessao_id AND part.vereador_id = a.vereador_id
      WHERE d.sessao_id = $1 AND a.status = 'autorizado'
      LIMIT 1`,
    [sessaoId],
    opts,
  );
  const aparteAtivo = aparteRow
    ? { ...aparteRow, restante_ms: Math.max(0, ms(aparteRow.termina_em) - agora.getTime()) }
    : null;

  const apartesPendentes = await q(
    `SELECT a.id, a.discurso_id, a.vereador_id, a.tempo_seg, a.solicitado_em,
            v.nome_parlamentar, v.foto_url, part.partido_sigla
       FROM discurso_apartes a
       JOIN discursos d ON d.id = a.discurso_id
       JOIN vereadores v ON v.id = a.vereador_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = d.sessao_id AND part.vereador_id = a.vereador_id
      WHERE d.sessao_id = $1 AND a.status = 'solicitado'
      ORDER BY a.solicitado_em`,
    [sessaoId],
    opts,
  );

  const proximos = await q(
    `SELECT i.id, i.vereador_id, i.ordem, i.tempo_solicitado_seg, i.status, i.materia_id,
            v.nome_parlamentar, v.foto_url, part.partido_sigla, part.partido_cor,
            td.nome AS tipo_nome, td.slug AS tipo_slug, COALESCE(i.tempo_solicitado_seg, td.tempo_padrao_seg) AS tempo_seg,
            m.numero AS materia_numero, m.ano AS materia_ano, m.ementa AS materia_ementa
       FROM discurso_inscricoes i
       JOIN vereadores v ON v.id = i.vereador_id
       JOIN tipos_discursos td ON td.id = i.tipo_discurso_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = i.sessao_id AND part.vereador_id = i.vereador_id
       LEFT JOIN materias m ON m.id = i.materia_id
      WHERE i.sessao_id = $1 AND i.status = 'inscrito'
      ORDER BY i.ordem`,
    [sessaoId],
    opts,
  );

  const ultimoEncerrado = await q1(
    `SELECT d.id, d.vereador_id, d.tempo_total_seg, d.restante_ms, d.iniciado_em, d.terminado_em, d.status,
            v.nome_parlamentar, part.partido_sigla, td.nome AS tipo_nome
       FROM discursos d
       JOIN vereadores v ON v.id = d.vereador_id
       JOIN tipos_discursos td ON td.id = d.tipo_discurso_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = d.sessao_id AND part.vereador_id = d.vereador_id
      WHERE d.sessao_id = $1 AND d.status = 'concluido'
      ORDER BY d.terminado_em DESC
      LIMIT 1`,
    [sessaoId],
    opts,
  );

  return {
    sessaoId,
    atual,
    aparteAtivo,
    apartesPendentes,
    proximos,
    ultimoEncerrado: ultimoEncerrado
      ? {
          ...ultimoEncerrado,
          tempo_utilizado_seg: Math.max(
            0,
            Number(ultimoEncerrado.tempo_total_seg) - Math.ceil(Number(ultimoEncerrado.restante_ms) / 1000),
          ),
        }
      : null,
    alertasSeg,
    servidorEm: agora.toISOString(),
  };
}

/* =========================================================================
 * INSCRIÇÕES
 * ========================================================================= */

export async function inscrever({ sessaoId, vereadorId, tipoDiscursoId, materiaId = null, tempoSolicitadoSeg = null }, user, meta = {}) {
  const inscricao = await sequelize.transaction(async (t) => {
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao === 'suspensa') throw conflict('SESSAO_SUSPENSA', 'A sessão está suspensa.');
    if (sessao.situacao !== 'em_andamento') throw conflict('SESSAO_NAO_ABERTA', 'A sessão não está em andamento.');
    const contextoEtapa = await obterPapelEtapaSessao(sessaoId, { transaction: t });
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ENCERRAMENTO) {
      throw conflict('ETAPA_NAO_HABILITADA', 'Os discursos e apartes ficam habilitados na etapa de Encerramento, após a conclusão das votações.');
    }

    const tipo = await q1('SELECT * FROM tipos_discursos WHERE id = $1 AND excluido_em IS NULL AND ativo = true', [tipoDiscursoId], { transaction: t });
    if (!tipo) throw notFound('TIPO_DISCURSO_NAO_ENCONTRADO', 'Tipo de pronunciamento não encontrado ou inativo.');

    const presenca = await q1(
      `SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2`,
      [sessaoId, vereadorId],
      { transaction: t },
    );
    if (!presenca) throw conflict('NAO_PARTICIPANTE', 'O parlamentar não integra esta sessão.');
    const presente = presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
    if (!presente) throw conflict('VEREADOR_AUSENTE', 'Somente parlamentares presentes podem se inscrever para falar.');

    const existente = await q1(
      `SELECT id FROM discurso_inscricoes WHERE sessao_id = $1 AND vereador_id = $2 AND status IN ('inscrito','em_fala') LIMIT 1`,
      [sessaoId, vereadorId],
      { transaction: t },
    );
    if (existente) throw conflict('JA_INSCRITO', 'O parlamentar já possui inscrição ativa nesta sessão.');

    let tempo = tempoSolicitadoSeg == null ? null : paraInt(tempoSolicitadoSeg);
    if (tempo != null) {
      if (tempo < 10 || tempo > 7200) throw badRequest('TEMPO_INVALIDO', 'O tempo solicitado deve estar entre 10 e 7200 segundos.');
      if (tipo.tempo_max_seg && tempo > tipo.tempo_max_seg) {
        throw conflict('TEMPO_EXCEDE_MAXIMO', `O tempo máximo para "${tipo.nome}" é ${tipo.tempo_max_seg} segundos.`);
      }
    }
    if (materiaId) {
      const mat = await q1('SELECT id FROM materias WHERE id = $1 AND excluido_em IS NULL', [materiaId], { transaction: t });
      if (!mat) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria vinculada ao pronunciamento não encontrada.');
    }

    const prox = await q1('SELECT COALESCE(MAX(ordem), 0) + 1 AS proxima FROM discurso_inscricoes WHERE sessao_id = $1', [sessaoId], { transaction: t });
    const id = uuid();
    const row = await q1(
      `INSERT INTO discurso_inscricoes (id, sessao_id, vereador_id, tipo_discurso_id, materia_id, ordem, tempo_solicitado_seg, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [id, sessaoId, vereadorId, tipoDiscursoId, materiaId || null, prox.proxima, tempo, user?.id || null],
      { transaction: t },
    );
    await auditar(
      {
        usuario: user,
        acao: 'discurso.inscricao',
        modulo: 'discursos',
        entidade: 'discurso_inscricao',
        entidadeId: id,
        sessaoId,
        descricao: 'Inscrição para pronunciamento registrada.',
        dados: { vereadorId, tipoDiscursoId, tipo: tipo.nome, materiaId: materiaId || null, tempoSolicitadoSeg: tempo, ordem: prox.proxima },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return row;
  });

  emitirSessao(sessaoId, 'discurso:inscricao', { sessaoId, acao: 'inscrito', inscricaoId: inscricao.id });
  return inscricao;
}

export async function reordenarInscricoes(sessaoId, { ids }, user, meta = {}) {
  const atualizadas = await sequelize.transaction(async (t) => {
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCOTRADA', 'Sessão não encontrada.');
    if (sessao.situacao !== 'em_andamento') {
      throw conflict('SESSAO_NAO_ABERTA', 'A ordem de fala só pode ser alterada com a sessão em andamento.');
    }
    const contextoEtapa = await obterPapelEtapaSessao(sessaoId, { transaction: t });
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ENCERRAMENTO) {
      throw conflict('ETAPA_NAO_HABILITADA', 'A ordem de fala dos discursos só pode ser alterada na etapa de Encerramento.');
    }
    const todas = await q('SELECT id, status FROM discurso_inscricoes WHERE sessao_id = $1', [sessaoId], { transaction: t });
    const pendentes = todas.filter((i) => i.status === 'inscrito').map((i) => i.id);
    const idsUnicos = [...new Set(ids)];
    if (idsUnicos.length !== pendentes.length || !pendentes.every((id) => idsUnicos.includes(id)) || ids.length !== idsUnicos.length) {
      throw conflict('ORDEM_INVALIDA', 'A nova ordem deve conter exatamente todas as inscrições pendentes, sem repetição.');
    }
    // Mantém as demais inscrições (concluídas/canceladas/em fala) na frente, na ordem atual
    const fixas = todas.filter((i) => i.status !== 'inscrito').map((i) => i.id);
    const ordemFinal = [...fixas, ...idsUnicos];
    for (let i = 0; i < ordemFinal.length; i++) {
      await exec('UPDATE discurso_inscricoes SET ordem = $1 WHERE id = $2', [i + 1, ordemFinal[i]], { transaction: t });
    }
    await auditar(
      {
        usuario: user,
        acao: 'discurso.ordem_alterada',
        modulo: 'discursos',
        entidade: 'sessao',
        entidadeId: sessaoId,
        sessaoId,
        descricao: 'Ordem de fala das inscrições alterada.',
        dados: { ordem: idsUnicos },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return ordemFinal.length;
  });

  emitirSessao(sessaoId, 'discurso:inscricao', { sessaoId, acao: 'reordenado' });
  return { ok: true, total: atualizadas };
}

export async function cancelarInscricao(id, user, meta = {}) {
  const sessaoId = await sequelize.transaction(async (t) => {
    const ins = await q1('SELECT * FROM discurso_inscricoes WHERE id = $1 FOR UPDATE', [id], { transaction: t });
    if (!ins) throw notFound('INSCRICAO_NAO_ENCONTRADA', 'Inscrição não encontrada.');
    if (ins.status !== 'inscrito') throw conflict('INSCRICAO_NAO_CANCELAVEL', 'Somente inscrições pendentes podem ser canceladas.');
    await exec(`UPDATE discurso_inscricoes SET status = 'cancelado' WHERE id = $1`, [id], { transaction: t });
    await auditar(
      {
        usuario: user,
        acao: 'discurso.inscricao_cancelada',
        modulo: 'discursos',
        entidade: 'discurso_inscricao',
        entidadeId: id,
        sessaoId: ins.sessao_id,
        descricao: 'Inscrição para pronunciamento cancelada.',
        dados: { vereadorId: ins.vereador_id, tipoDiscursoId: ins.tipo_discurso_id },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return ins.sessao_id;
  });
  emitirSessao(sessaoId, 'discurso:inscricao', { sessaoId, acao: 'cancelado', inscricaoId: id });
  return { ok: true };
}

/* =========================================================================
 * CONTROLE DE TEMPO (motor no backend — o relógio do tablet não é fonte oficial)
 * ========================================================================= */

export async function iniciarDiscurso(dados, user, meta = {}) {
  const { inscricaoId, tempoSeg } = dados;
  let { sessaoId, vereadorId, tipoDiscursoId, materiaId } = dados;

  const result = await sequelize.transaction(async (t) => {
    let inscricao = null;
    if (inscricaoId) {
      inscricao = await q1('SELECT * FROM discurso_inscricoes WHERE id = $1 FOR UPDATE', [inscricaoId], { transaction: t });
      if (!inscricao) throw notFound('INSCRICAO_NAO_ENCONTRADA', 'Inscrição não encontrada.');
      if (inscricao.status !== 'inscrito') {
        throw conflict('INSCRICAO_NAO_PENDENTE', 'A inscrição não está pendente (já iniciada, concluída ou cancelada).');
      }
      sessaoId = inscricao.sessao_id;
      vereadorId = inscricao.vereador_id;
      tipoDiscursoId = inscricao.tipo_discurso_id;
      materiaId = inscricao.materia_id;
    }
    if (!sessaoId || !vereadorId || !tipoDiscursoId) {
      throw badRequest('DADOS_INCOMPLETOS', 'Informe a inscrição ou os dados do orador (sessão, vereador e tipo de pronunciamento).');
    }

    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao === 'suspensa') throw conflict('SESSAO_SUSPENSA', 'A sessão está suspensa. Retome antes de iniciar discursos.');
    if (sessao.situacao !== 'em_andamento') throw conflict('SESSAO_NAO_ABERTA', 'A sessão não está em andamento.');
    const contextoEtapa = await obterPapelEtapaSessao(sessaoId, { transaction: t });
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ENCERRAMENTO) {
      throw conflict('ETAPA_NAO_HABILITADA', 'Os discursos e apartes ficam habilitados na etapa de Encerramento, após a conclusão das votações.');
    }

    const ativo = await q1(
      `SELECT id FROM discursos WHERE sessao_id = $1 AND status IN ('em_andamento','pausado') LIMIT 1`,
      [sessaoId],
      { transaction: t },
    );
    if (ativo) throw conflict('DISCURSO_EM_ANDAMENTO', 'Já existe um pronunciamento em curso. Encerre-o antes de iniciar outro.');

    const tipo = await q1('SELECT * FROM tipos_discursos WHERE id = $1 AND excluido_em IS NULL AND ativo = true', [tipoDiscursoId], { transaction: t });
    if (!tipo) throw notFound('TIPO_DISCURSO_NAO_ENCONTRADO', 'Tipo de pronunciamento não encontrado ou inativo.');

    const presenca = await q1('SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2', [sessaoId, vereadorId], { transaction: t });
    const presente = presenca && presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
    if (!presente) throw conflict('VEREADOR_AUSENTE', 'O parlamentar não está presente na sessão.');

    let tempo = tempoSeg ?? (inscricao ? inscricao.tempo_solicitado_seg : null) ?? tipo.tempo_padrao_seg;
    tempo = paraInt(tempo);
    if (!tempo || tempo < 1 || tempo > 7200) throw badRequest('TEMPO_INVALIDO', 'Tempo de discurso inválido (1 a 7200 segundos).');
    if (tipo.tempo_max_seg && tempo > tipo.tempo_max_seg) {
      throw conflict('TEMPO_EXCEDE_MAXIMO', `O tempo máximo para "${tipo.nome}" é ${tipo.tempo_max_seg} segundos.`);
    }

    const id = uuid();
    const agora = new Date();
    const terminaEm = new Date(agora.getTime() + tempo * 1000);
    const discurso = await q1(
      `INSERT INTO discursos
         (id, sessao_id, inscricao_id, vereador_id, tipo_discurso_id, materia_id, tempo_total_seg, restante_ms,
          iniciado_em, termina_em, status, alertas_enviados, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'em_andamento','[]'::jsonb,$11)
       RETURNING *`,
      [id, sessaoId, inscricaoId || null, vereadorId, tipoDiscursoId, materiaId || null, tempo, tempo * 1000, agora.toISOString(), terminaEm.toISOString(), user?.id || null],
      { transaction: t },
    );
    if (inscricao) {
      await exec(`UPDATE discurso_inscricoes SET status = 'em_fala' WHERE id = $1`, [inscricao.id], { transaction: t });
    }
    await q(
      `INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'iniciado',$2::jsonb,$3) RETURNING id`,
      [id, JSON.stringify({ tempoTotalSeg: tempo, tipoDiscursoId, tipo: tipo.nome, materiaId: materiaId || null, inscricaoId: inscricaoId || null, terminaEm: terminaEm.toISOString() }), user?.id || null],
      { transaction: t },
    );
    await auditar(
      {
        usuario: user,
        acao: 'discurso.iniciado',
        modulo: 'discursos',
        entidade: 'discurso',
        entidadeId: id,
        sessaoId,
        descricao: `Início de pronunciamento (${tipo.nome}) — ${tempo}s.`,
        dados: { discursoId: id, vereadorId, tipoDiscursoId, tipo: tipo.nome, tempoTotalSeg: tempo, materiaId: materiaId || null, inscricaoId: inscricaoId || null },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { discurso, sessaoId };
  });

  emitirSessao(result.sessaoId, 'discurso:iniciado', {
    sessaoId: result.sessaoId,
    discursoId: result.discurso.id,
    vereadorId: result.discurso.vereador_id,
    tempoTotalSeg: result.discurso.tempo_total_seg,
    terminaEm: result.discurso.termina_em,
  });
  emitirSessao(result.sessaoId, 'discurso:tempo', {
    sessaoId: result.sessaoId,
    discursoId: result.discurso.id,
    status: 'em_andamento',
    restanteMs: result.discurso.tempo_total_seg * 1000,
    terminaEm: new Date(result.discurso.termina_em).toISOString(),
    servidorEm: new Date().toISOString(),
  });
  return result.discurso;
}

export async function pausarDiscurso(id, user, meta = {}) {
  const result = await sequelize.transaction(async (t) => {
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [id], { transaction: t });
    if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
    if (d.status === 'pausado') throw conflict('DISCURSO_JA_PAUSADO', 'O discurso já está pausado.');
    if (d.status !== 'em_andamento') throw conflict('DISCURSO_ENCERRADO', 'O discurso já foi encerrado.');
    if (d.interrompido_por_aparte_id) throw conflict('APARTE_EM_CURSO', 'Há um aparte em curso. Encerre-o antes de pausar.');
    const agora = new Date();
    const restante = restanteDe(d, agora);
    await exec(
      `UPDATE discursos SET status = 'pausado', pausado_em = $2, restante_ms = $3, termina_em = NULL WHERE id = $1`,
      [id, agora.toISOString(), restante],
      { transaction: t },
    );
    await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'pausado',$2::jsonb,$3) RETURNING id`, [
      id, JSON.stringify({ restanteMs: restante }), user?.id || null,
    ], { transaction: t });
    await auditar(
      {
        usuario: user, acao: 'discurso.pausado', modulo: 'discursos', entidade: 'discurso', entidadeId: id,
        sessaoId: d.sessao_id, descricao: 'Discurso pausado.', dados: { restanteMs: restante, tempoTotalSeg: d.tempo_total_seg },
        ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { sessaoId: d.sessao_id, restanteMs: restante };
  });
  emitirSessao(result.sessaoId, 'discurso:pausado', { sessaoId: result.sessaoId, discursoId: id, restanteMs: result.restanteMs });
  return { ok: true, restanteMs: result.restanteMs };
}

export async function retomarDiscurso(id, user, meta = {}) {
  const result = await sequelize.transaction(async (t) => {
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [id], { transaction: t });
    if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
    if (d.status === 'em_andamento') throw conflict('DISCURSO_EM_ANDAMENTO', 'O discurso já está em andamento.');
    if (d.status !== 'pausado') throw conflict('DISCURSO_ENCERRADO', 'O discurso já foi encerrado.');
    if (d.interrompido_por_aparte_id) throw conflict('APARTE_EM_CURSO', 'O discurso está suspenso por um aparte em curso.');
    const agora = new Date();
    const terminaEm = new Date(agora.getTime() + Number(d.restante_ms));
    await exec(
      `UPDATE discursos SET status = 'em_andamento', pausado_em = NULL, termina_em = $2, iniciado_em = CASE WHEN termina_em IS NULL THEN COALESCE(iniciado_em, $3::timestamptz) ELSE iniciado_em END WHERE id = $1`,
      [id, terminaEm.toISOString(), agora.toISOString()],
      { transaction: t },
    );
    await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'retomado',$2::jsonb,$3) RETURNING id`, [
      id, JSON.stringify({ restanteMs: Number(d.restante_ms), terminaEm: terminaEm.toISOString() }), user?.id || null,
    ], { transaction: t });
    await auditar(
      {
        usuario: user, acao: 'discurso.retomado', modulo: 'discursos', entidade: 'discurso', entidadeId: id,
        sessaoId: d.sessao_id, descricao: 'Discurso retomado.', dados: { restanteMs: Number(d.restante_ms) },
        ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { sessaoId: d.sessao_id, terminaEm: terminaEm.toISOString(), restanteMs: Number(d.restante_ms) };
  });
  emitirSessao(result.sessaoId, 'discurso:retomado', { sessaoId: result.sessaoId, discursoId: id, terminaEm: result.terminaEm });
  emitirSessao(result.sessaoId, 'discurso:tempo', {
    sessaoId: result.sessaoId, discursoId: id, status: 'em_andamento', restanteMs: result.restanteMs, terminaEm: result.terminaEm, servidorEm: new Date().toISOString(),
  });
  return { ok: true, terminaEm: result.terminaEm };
}

export async function adicionarTempoDiscurso(id, segundos, user, meta = {}) {
  const seg = paraInt(segundos);
  if (!seg || seg < 1 || seg > 3600) throw badRequest('TEMPO_INVALIDO', 'Informe entre 1 e 3600 segundos adicionais.');

  const result = await sequelize.transaction(async (t) => {
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [id], { transaction: t });
    if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
    if (d.status === 'concluido') throw conflict('DISCURSO_ENCERRADO', 'Não é possível acrescer tempo a discurso encerrado.');
    const agora = new Date();
    let terminaEm = d.termina_em;
    let restante = Number(d.restante_ms);
    const config = await obterConfig('discurso', { transaction: t });
    const alertas = normalizarAlertas(config.alertas_seg);
    let enviados = Array.isArray(d.alertas_enviados) ? d.alertas_enviados : [];

    if (d.status === 'em_andamento') {
      const novaTermina = new Date(ms(d.termina_em) + seg * 1000);
      terminaEm = novaTermina.toISOString();
      restante = Math.max(0, novaTermina.getTime() - agora.getTime());
      await exec(`UPDATE discursos SET termina_em = $2, tempo_total_seg = tempo_total_seg + $3 WHERE id = $1`, [id, terminaEm, seg], { transaction: t });
    } else {
      restante = Number(d.restante_ms) + seg * 1000;
      await exec(`UPDATE discursos SET restante_ms = $2, tempo_total_seg = tempo_total_seg + $3 WHERE id = $1`, [id, restante, seg], { transaction: t });
    }
    // Permite que alertas voltem a disparar se o novo tempo ultrapassar os limiares
    const novosEnviados = enviados.filter((limiar) => restante > Number(limiar) * 1000 && alertas.includes(Number(limiar)));
    if (novosEnviados.length !== enviados.length) {
      await exec('UPDATE discursos SET alertas_enviados = $2::jsonb WHERE id = $1', [id, JSON.stringify(novosEnviados)], { transaction: t });
    }
    await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'tempo_adicionado',$2::jsonb,$3) RETURNING id`, [
      id, JSON.stringify({ segundos: seg, tempoTotalSeg: Number(d.tempo_total_seg) + seg, restanteMs: restante, status: d.status }), user?.id || null,
    ], { transaction: t });
    await auditar(
      {
        usuario: user, acao: 'discurso.tempo_adicionado', modulo: 'discursos', entidade: 'discurso', entidadeId: id,
        sessaoId: d.sessao_id, descricao: `Acrescidos ${seg} segundos ao pronunciamento.`,
        dados: { segundos: seg, tempoTotalSegAnterior: d.tempo_total_seg, tempoTotalSegNovo: Number(d.tempo_total_seg) + seg, restanteMs: restante },
        ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { sessaoId: d.sessao_id, status: d.status, restanteMs: restante, terminaEm, tempoTotalSeg: Number(d.tempo_total_seg) + seg };
  });

  emitirSessao(result.sessaoId, 'discurso:atualizado', { sessaoId: result.sessaoId, discursoId: id, acao: 'tempo_adicionado', tempoTotalSeg: result.tempoTotalSeg });
  if (result.status === 'em_andamento') {
    emitirSessao(result.sessaoId, 'discurso:tempo', {
      sessaoId: result.sessaoId, discursoId: id, status: 'em_andamento', restanteMs: result.restanteMs, terminaEm: result.terminaEm, servidorEm: new Date().toISOString(),
    });
  }
  return { ok: true, restanteMs: result.restanteMs, tempoTotalSeg: result.tempoTotalSeg };
}

/** Encerra um discurso dentro de uma transação já aberta. */
async function encerrarDiscursoTx(d, { user = null, sistema = false, motivo = null, meta = {} }, t) {
  if (d.status === 'concluido') return { jaEncerrado: true, sessaoId: d.sessao_id };
  const agora = new Date();
  const restante = d.status === 'em_andamento' ? restanteDe(d, agora) : Number(d.restante_ms);
  await exec(
    `UPDATE discursos
        SET status = 'concluido', terminado_em = $2, restante_ms = $3, termina_em = NULL, pausado_em = NULL,
            interrompido_por_aparte_id = NULL
      WHERE id = $1`,
    [d.id, agora.toISOString(), restante],
    { transaction: t },
  );
  if (d.inscricao_id) {
    await exec(`UPDATE discurso_inscricoes SET status = 'concluido' WHERE id = $1 AND status = 'em_fala'`, [d.inscricao_id], { transaction: t });
  }
  await exec(
    `UPDATE discurso_apartes
        SET status = CASE WHEN status = 'autorizado' THEN 'encerrado' ELSE 'cancelado' END,
            encerrado_em = CASE WHEN status = 'autorizado' THEN $2::timestamptz ELSE encerrado_em END
      WHERE discurso_id = $1 AND status IN ('solicitado','autorizado')`,
    [d.id, agora.toISOString()],
    { transaction: t },
  );
  await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'encerrado',$2::jsonb,$3) RETURNING id`, [
    d.id,
    JSON.stringify({ restanteMs: restante, tempoTotalSeg: d.tempo_total_seg, sistema, motivo: motivo || null }),
    user?.id || null,
  ], { transaction: t });
  await auditar(
    {
      usuario: user,
      acao: 'discurso.encerrado',
      modulo: 'discursos',
      entidade: 'discurso',
      entidadeId: d.id,
      sessaoId: d.sessao_id,
      descricao: sistema ? `Discurso encerrado automaticamente (${motivo || 'tempo esgotado'}).` : 'Discurso encerrado.',
      dados: { restanteMs: restante, tempoTotalSeg: d.tempo_total_seg, sistema, motivo: motivo || null, tempoUtilizadoSeg: Math.max(0, Number(d.tempo_total_seg) - Math.ceil(restante / 1000)) },
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
    { transaction: t },
  );
  return { jaEncerrado: false, sessaoId: d.sessao_id, restanteMs: restante };
}

export async function encerrarDiscurso(id, user, { sistema = false, motivo = null } = {}, meta = {}) {
  const result = await sequelize.transaction(async (t) => {
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [id], { transaction: t });
    if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
    return encerrarDiscursoTx(d, { user, sistema, motivo, meta }, t);
  });
  if (!result.jaEncerrado) {
    emitirSessao(result.sessaoId, 'discurso:encerrado', {
      sessaoId: result.sessaoId, discursoId: id, restanteMs: result.restanteMs, sistema, motivo,
    });
  }
  return { ok: true, ...result };
}

/** Pausa o discurso ativo (se houver) dentro de transação — usado na suspensão da sessão. */
export async function pausarDiscursoAtivoPorSistema(sessaoId, t) {
  const d = await q1(`SELECT * FROM discursos WHERE sessao_id = $1 AND status = 'em_andamento' FOR UPDATE`, [sessaoId], { transaction: t });
  if (!d) return null;
  const agora = new Date();
  const restante = restanteDe(d, agora);
  await exec(`UPDATE discursos SET status = 'pausado', pausado_em = $2, restante_ms = $3, termina_em = NULL WHERE id = $1`, [d.id, agora.toISOString(), restante], { transaction: t });
  await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'pausado',$2::jsonb,NULL) RETURNING id`, [d.id, JSON.stringify({ restanteMs: restante, sistema: true, motivo: 'sessao_suspensa' })], { transaction: t });
  return { id: d.id, restanteMs: restante };
}

/** Encerra o discurso ativo (em fala ou pausado) dentro de transação — usado no encerramento da sessão. */
export async function encerrarDiscursoAtivoPorSistema(sessaoId, t, user = null, motivo = 'sessao_encerrada') {
  const d = await q1(`SELECT * FROM discursos WHERE sessao_id = $1 AND status IN ('em_andamento','pausado') FOR UPDATE`, [sessaoId], { transaction: t });
  if (!d) return null;
  return encerrarDiscursoTx(d, { user, sistema: true, motivo }, t);
}

/* =========================================================================
 * APARTES
 * ========================================================================= */

export async function solicitarAparte({ discursoId, tempoSeg = null }, user, meta = {}) {
  if (!user?.vereadorId) throw forbidden('SOMENTE_PARLAMENTAR', 'Somente parlamentares podem solicitar aparte.');
  const cfg = await configDiscurso();
  if (cfg.solicitar_aparte_tablet === false) throw conflict('APARTE_DESABILITADO', 'Solicitações de aparte pelo tablet estão desabilitadas.');

  const result = await sequelize.transaction(async (t) => {
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [discursoId], { transaction: t });
    if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
    if (d.status !== 'em_andamento') throw conflict('DISCURSO_NAO_EM_FALA', 'Somente é possível solicitar aparte durante uma fala em andamento.');
    if (d.vereador_id === user.vereadorId) throw badRequest('APARTE_PROPRIO', 'Não é possível solicitar aparte ao próprio pronunciamento.');
    const contextoEtapa = await obterPapelEtapaSessao(d.sessao_id, { transaction: t });
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ENCERRAMENTO) {
      throw conflict('ETAPA_NAO_HABILITADA', 'Os discursos e apartes ficam habilitados na etapa de Encerramento, após a conclusão das votações.');
    }
    const presenca = await q1('SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2', [d.sessao_id, user.vereadorId], { transaction: t });
    const presente = presenca && presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
    if (!presente) throw forbidden('VEREADOR_AUSENTE', 'Somente parlamentares presentes podem solicitar aparte.');
    const existente = await q1(
      `SELECT id FROM discurso_apartes WHERE discurso_id = $1 AND vereador_id = $2 AND status IN ('solicitado','autorizado') LIMIT 1`,
      [discursoId, user.vereadorId],
      { transaction: t },
    );
    if (existente) throw conflict('APARTE_JA_SOLICITADO', 'Você já possui uma solicitação de aparte pendente ou em curso.');
    let tempo = tempoSeg == null ? Number(cfg.aparte_tempo_padrao_seg || 60) : paraInt(tempoSeg);
    if (!tempo || tempo < 5 || tempo > 600) throw badRequest('TEMPO_INVALIDO', 'O tempo de aparte deve estar entre 5 e 600 segundos.');
    const id = uuid();
    await q(
      `INSERT INTO discurso_apartes (id, discurso_id, vereador_id, tempo_seg) VALUES ($1,$2,$3,$4) RETURNING id`,
      [id, discursoId, user.vereadorId, tempo],
      { transaction: t },
    );
    await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'aparte_solicitado',$2::jsonb,$3) RETURNING id`, [
      discursoId, JSON.stringify({ aparteId: id, vereadorId: user.vereadorId }), user.id,
    ], { transaction: t });
    await auditar(
      {
        usuario: user, acao: 'aparte.solicitado', modulo: 'discursos', entidade: 'discurso_aparte', entidadeId: id,
        sessaoId: d.sessao_id, descricao: 'Solicitação de aparte registrada pelo acesso parlamentar.',
        dados: { discursoId, vereadorId: user.vereadorId, tempoSeg: tempo }, ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { aparteId: id, sessaoId: d.sessao_id };
  });

  emitirSessao(result.sessaoId, 'aparte:solicitado', { sessaoId: result.sessaoId, aparteId: result.aparteId, discursoId });
  try {
    await notificarPorPermissao('discursos.operar', {
      tipo: 'aparte_solicitado',
      titulo: 'Nova solicitação de aparte',
      mensagem: `${user.nome} solicitou aparte.`,
      dados: { sessaoId: result.sessaoId, aparteId: result.aparteId, discursoId },
    });
  } catch { /* notificação não bloqueia a operação */ }
  return { ok: true, aparteId: result.aparteId };
}

async function finalizarAparte(aparteId, user = null, { sistema = false, meta = {} } = {}) {
  const result = await sequelize.transaction(async (t) => {
    const a = await q1('SELECT * FROM discurso_apartes WHERE id = $1 FOR UPDATE', [aparteId], { transaction: t });
    if (!a) throw notFound('APARTE_NAO_ENCONTRADO', 'Aparte não encontrado.');
    if (a.status !== 'autorizado') return { jaEncerrado: true, sessaoId: null };
    const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [a.discurso_id], { transaction: t });
    const agora = new Date();
    await exec(`UPDATE discurso_apartes SET status = 'encerrado', encerrado_em = $2 WHERE id = $1`, [aparteId, agora.toISOString()], { transaction: t });
    let retomado = false;
    if (d && d.status === 'pausado' && d.interrompido_por_aparte_id === aparteId) {
      const terminaEm = new Date(agora.getTime() + Number(d.restante_ms));
      await exec(
        `UPDATE discursos SET status = 'em_andamento', pausado_em = NULL, termina_em = $2, interrompido_por_aparte_id = NULL WHERE id = $1`,
        [d.id, terminaEm.toISOString()],
        { transaction: t },
      );
      await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'aparte_encerrado',$2::jsonb,$3) RETURNING id`, [
        d.id, JSON.stringify({ aparteId, retomado: true, terminaEm: terminaEm.toISOString() }), user?.id || null,
      ], { transaction: t });
      await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'retomado',$2::jsonb,$3) RETURNING id`, [
        d.id, JSON.stringify({ restanteMs: Number(d.restante_ms), terminaEm: terminaEm.toISOString(), aposAparte: true }), user?.id || null,
      ], { transaction: t });
      retomado = true;
    }
    await auditar(
      {
        usuario: user, acao: 'aparte.encerrado', modulo: 'discursos', entidade: 'discurso_aparte', entidadeId: aparteId,
        sessaoId: d?.sessao_id || null, descricao: sistema ? 'Aparte encerrado automaticamente (tempo esgotado).' : 'Aparte encerrado.',
        dados: { aparteId, discursoId: a.discurso_id, retomado, sistema }, ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return { jaEncerrado: false, sessaoId: d?.sessao_id || null, discursoId: a.discurso_id, retomado, restanteMs: d ? Number(d.restante_ms) : null };
  });

  if (!result.jaEncerrado && result.sessaoId) {
    emitirSessao(result.sessaoId, 'aparte:encerrado', { sessaoId: result.sessaoId, aparteId, discursoId: result.discursoId });
    if (result.retomado) {
      emitirSessao(result.sessaoId, 'discurso:retomado', { sessaoId: result.sessaoId, discursoId: result.discursoId, aposAparte: true });
      emitirSessao(result.sessaoId, 'discurso:tempo', {
        sessaoId: result.sessaoId, discursoId: result.discursoId, status: 'em_andamento', restanteMs: result.restanteMs, servidorEm: new Date().toISOString(),
      });
    }
  }
  return { ok: true, ...result };
}

export async function encerrarAparte(aparteId, user, meta = {}) {
  return finalizarAparte(aparteId, user, { sistema: false, meta });
}

export async function responderAparte(aparteId, { autorizar, tempoSeg = null }, user, meta = {}) {
  if (autorizar) {
    const result = await sequelize.transaction(async (t) => {
      const a = await q1('SELECT * FROM discurso_apartes WHERE id = $1 FOR UPDATE', [aparteId], { transaction: t });
      if (!a) throw notFound('APARTE_NAO_ENCONTRADO', 'Aparte não encontrado.');
      if (a.status !== 'solicitado') throw conflict('APARTE_JA_RESPONDIDO', 'Esta solicitação de aparte já foi respondida.');
      const d = await q1('SELECT * FROM discursos WHERE id = $1 FOR UPDATE', [a.discurso_id], { transaction: t });
      if (!d) throw notFound('DISCURSO_NAO_ENCONTRADO', 'Discurso não encontrado.');
      if (d.status === 'concluido') throw conflict('DISCURSO_ENCERRADO', 'O discurso já foi encerrado.');
      if (d.status !== 'em_andamento') throw conflict('DISCURSO_NAO_EM_FALA', 'O discurso não está em andamento (pausado ou em aparte).');
      const emCurso = await q1(`SELECT id FROM discurso_apartes WHERE discurso_id = $1 AND status = 'autorizado' LIMIT 1`, [a.discurso_id], { transaction: t });
      if (emCurso) throw conflict('APARTE_EM_CURSO', 'Já existe um aparte em curso neste discurso.');
      let tempo = tempoSeg == null ? Number(a.tempo_seg) : paraInt(tempoSeg);
      if (!tempo || tempo < 5 || tempo > 600) throw badRequest('TEMPO_INVALIDO', 'O tempo de aparte deve estar entre 5 e 600 segundos.');
      const agora = new Date();
      const restante = restanteDe(d, agora);
      const terminaEm = new Date(agora.getTime() + tempo * 1000);
      await exec(
        `UPDATE discursos SET status = 'pausado', pausado_em = $2, restante_ms = $3, termina_em = NULL, interrompido_por_aparte_id = $4 WHERE id = $1`,
        [d.id, agora.toISOString(), restante, aparteId],
        { transaction: t },
      );
      await exec(
        `UPDATE discurso_apartes SET status = 'autorizado', tempo_seg = $2, respondido_em = $3, respondido_por = $4, termina_em = $5 WHERE id = $1`,
        [aparteId, tempo, agora.toISOString(), user?.id || null, terminaEm.toISOString()],
        { transaction: t },
      );
      await q(`INSERT INTO discurso_eventos (discurso_id, tipo, dados, usuario_id) VALUES ($1,'aparte_autorizado',$2::jsonb,$3) RETURNING id`, [
        d.id, JSON.stringify({ aparteId, vereadorId: a.vereador_id, tempoSeg: tempo, terminaEm: terminaEm.toISOString(), restanteOradorMs: restante }), user?.id || null,
      ], { transaction: t });
      await auditar(
        {
          usuario: user, acao: 'aparte.autorizado', modulo: 'discursos', entidade: 'discurso_aparte', entidadeId: aparteId,
          sessaoId: d.sessao_id, descricao: `Aparte autorizado por ${tempo}s.`,
          dados: { aparteId, discursoId: d.id, vereadorId: a.vereador_id, tempoSeg: tempo, restanteOradorMs: restante },
          ip: meta.ip, userAgent: meta.userAgent,
        },
        { transaction: t },
      );
      return { sessaoId: d.sessao_id, discursoId: d.id, terminaEm: terminaEm.toISOString(), tempoSeg: tempo };
    });
    emitirSessao(result.sessaoId, 'discurso:pausado', { sessaoId: result.sessaoId, discursoId: result.discursoId, motivo: 'aparte' });
    emitirSessao(result.sessaoId, 'aparte:autorizado', { sessaoId: result.sessaoId, aparteId, discursoId: result.discursoId, terminaEm: result.terminaEm, tempoSeg: result.tempoSeg });
    emitirSessao(result.sessaoId, 'discurso:tempo', {
      sessaoId: result.sessaoId, discursoId: result.discursoId, status: 'aparte', aparteId, restanteMs: result.tempoSeg * 1000, terminaEm: result.terminaEm, servidorEm: new Date().toISOString(),
    });
    return { ok: true, status: 'autorizado', terminaEm: result.terminaEm, tempoSeg: result.tempoSeg };
  }

  const sessaoId = await sequelize.transaction(async (t) => {
    const a = await q1('SELECT * FROM discurso_apartes WHERE id = $1 FOR UPDATE', [aparteId], { transaction: t });
    if (!a) throw notFound('APARTE_NAO_ENCONTRADO', 'Aparte não encontrado.');
    if (a.status !== 'solicitado') throw conflict('APARTE_JA_RESPONDIDO', 'Esta solicitação de aparte já foi respondida.');
    const agora = new Date();
    await exec(`UPDATE discurso_apartes SET status = 'negado', respondido_em = $2, respondido_por = $3 WHERE id = $1`, [aparteId, agora.toISOString(), user?.id || null], { transaction: t });
    const d = await q1('SELECT sessao_id FROM discursos WHERE id = $1', [a.discurso_id], { transaction: t });
    await auditar(
      {
        usuario: user, acao: 'aparte.negado', modulo: 'discursos', entidade: 'discurso_aparte', entidadeId: aparteId,
        sessaoId: d?.sessao_id || null, descricao: 'Solicitação de aparte indeferida.', dados: { aparteId, discursoId: a.discurso_id, vereadorId: a.vereador_id },
        ip: meta.ip, userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    return d?.sessao_id || null;
  });
  if (sessaoId) emitirSessao(sessaoId, 'aparte:respondido', { sessaoId, aparteId, status: 'negado' });
  return { ok: true, status: 'negado' };
}

/* =========================================================================
 * MOTOR DE TEMPO (tick de 1s no servidor)
 * ========================================================================= */

export async function executarTickDiscursos() {
  if (tickEmExecucao) return;
  tickEmExecucao = true;
  try {
    const agora = new Date();

    // 1) Apartes autorizados cujo tempo expirou
    const apartesExpirados = await q(`SELECT id, discurso_id, tempo_seg FROM discurso_apartes WHERE status = 'autorizado' AND termina_em <= $1`, [agora.toISOString()]);
    for (const a of apartesExpirados) {
      await finalizarAparte(a.id, null, { sistema: true }).catch((e) => logger.error('Falha ao encerrar aparte', { erro: e.message, aparteId: a.id }));
    }

    // 2) Discursos em andamento cujo tempo expirou
    const expirados = await q(`SELECT id FROM discursos WHERE status = 'em_andamento' AND termina_em IS NOT NULL AND termina_em <= $1`, [agora.toISOString()]);
    for (const d of expirados) {
      await encerrarDiscurso(d.id, null, { sistema: true, motivo: 'tempo_esgotado' }).catch((e) => logger.error('Falha ao encerrar discurso', { erro: e.message, discursoId: d.id }));
    }

    // 3) Discursos em andamento: alertas e pulso de tempo
    const cfg = await configDiscurso();
    const alertas = normalizarAlertas(cfg.alertas_seg);
    const ativos = await q(
      `SELECT id, sessao_id, termina_em, status, alertas_enviados FROM discursos WHERE status = 'em_andamento' AND termina_em IS NOT NULL`,
    );
    const agoraMs = Date.now();
    for (const d of ativos) {
      const restante = Math.max(0, ms(d.termina_em) - agoraMs);
      const enviados = Array.isArray(d.alertas_enviados) ? d.alertas_enviados.map(Number) : [];
      const devidos = alertas.filter((limiar) => !enviados.includes(limiar) && restante <= limiar * 1000 && restante > 0);
      if (devidos.length) {
        const novos = [...new Set([...enviados, ...devidos])];
        await exec('UPDATE discursos SET alertas_enviados = $2::jsonb WHERE id = $1', [d.id, JSON.stringify(novos)]);
        for (const limiar of devidos) {
          emitirSessao(d.sessao_id, 'discurso:alerta', {
            sessaoId: d.sessao_id, discursoId: d.id, limiarSeg: limiar, restanteMs: restante,
            tipo: limiar >= 60 ? 'um_minuto' : limiar >= 30 ? 'trinta_segundos' : 'personalizado',
          });
        }
      }
      emitirSessao(d.sessao_id, 'discurso:tempo', {
        sessaoId: d.sessao_id, discursoId: d.id, status: 'em_andamento', restanteMs: restante,
        terminaEm: new Date(d.termina_em).toISOString(), servidorEm: agora.toISOString(),
      });
    }

    // 4) Apartes em curso: pulso de tempo
    const apartesAtivos = await q(
      `SELECT a.id, a.discurso_id, a.termina_em, a.tempo_seg, d.sessao_id
         FROM discurso_apartes a JOIN discursos d ON d.id = a.discurso_id
        WHERE a.status = 'autorizado' AND a.termina_em IS NOT NULL`,
    );
    for (const a of apartesAtivos) {
      const restante = Math.max(0, ms(a.termina_em) - Date.now());
      emitirSessao(a.sessao_id, 'discurso:tempo', {
        sessaoId: a.sessao_id, discursoId: a.discurso_id, status: 'aparte', aparteId: a.id,
        restanteMs: restante, terminaEm: new Date(a.termina_em).toISOString(), servidorEm: new Date().toISOString(),
      });
    }
  } catch (e) {
    logger.error('Erro no motor de discursos', { erro: e.message });
  } finally {
    tickEmExecucao = false;
  }
}

export function iniciarMotorDiscursos() {
  if (intervaloMotor) return;
  intervaloMotor = setInterval(() => {
    executarTickDiscursos().catch(() => {});
  }, 1000);
  if (typeof intervaloMotor.unref === 'function') intervaloMotor.unref();
  // Recuperação imediata após reinício do servidor
  setTimeout(() => {
    executarTickDiscursos().catch(() => {});
  }, 200).unref?.();
}

export function pararMotorDiscursos() {
  if (intervaloMotor) {
    clearInterval(intervaloMotor);
    intervaloMotor = null;
  }
}
