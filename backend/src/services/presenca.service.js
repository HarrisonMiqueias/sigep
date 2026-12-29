import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, forbidden, notFound, badRequest } from '../utils/errors.js';
import { uuid } from '../utils/helpers.js';
import { auditar } from './auditoria.service.js';
import { emitirSessao } from '../realtime/events.js';
import { calcularQuorumSessao } from './quorum.service.js';
import { aoCompletarPresencasTx, emitirEtapaAlterada } from './etapa.service.js';

/** Sessão atualmente em curso (em andamento ou suspensa). */
export async function obterSessaoAtiva(opts = {}) {
  return q1(
    `SELECT s.*, ts.nome AS tipo_nome, ts.sigla AS tipo_sigla, l.numero AS legislatura_numero
       FROM sessoes s
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       JOIN legislaturas l ON l.id = s.legislatura_id
      WHERE s.situacao IN ('em_andamento','suspensa') AND s.excluido_em IS NULL
      ORDER BY s.inicio_em DESC NULLS LAST, s.data DESC
      LIMIT 1`,
    [],
    opts,
  );
}

/** Verifica se o parlamentar pode exercer o mandato (vínculo aberto em exercício e situação ativo). */
export async function verificarElegibilidade(vereadorId, opts = {}) {
  const row = await q1(
    `SELECT v.id, v.nome_parlamentar, v.situacao, vl.id AS vinculo_id, vl.situacao AS situacao_vinculo,
            vl.legislatura_id, vl.vaga_numero
       FROM vereadores v
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = v.id AND vl.data_fim IS NULL
      WHERE v.id = $1 AND v.excluido_em IS NULL
      ORDER BY vl.data_inicio DESC NULLS LAST
      LIMIT 1`,
    [vereadorId],
    opts,
  );
  if (!row) return { elegivel: false, motivo: 'Parlamentar não encontrado.' };
  if (row.situacao !== 'ativo') {
    const rotulos = { licenciado: 'licenciado', afastado: 'afastado', encerrado: 'com mandato encerrado' };
    return { elegivel: false, motivo: `Parlamentar ${rotulos[row.situacao] || row.situacao}.` };
  }
  if (!row.vinculo_id || row.situacao_vinculo !== 'exercicio') {
    return { elegivel: false, motivo: 'Parlamentar sem vínculo de exercício pleno na legislatura.' };
  }
  return { elegivel: true, motivo: null, vinculo: row };
}

export async function emitirQuorumAtualizado(sessaoId) {
  try {
    const quorum = await calcularQuorumSessao(sessaoId);
    if (quorum) emitirSessao(sessaoId, 'quorum:atualizado', { sessaoId, quorum });
    return quorum;
  } catch {
    return null;
  }
}

async function carregarPresencaCompleta(sessaoId, vereadorId, opts = {}) {
  return q1(
    `SELECT sp.*, part.nome_parlamentar AS nome_exibicao
       FROM sessao_presencas sp
       LEFT JOIN sessao_participantes part ON part.sessao_id = sp.sessao_id AND part.vereador_id = sp.vereador_id
      WHERE sp.sessao_id = $1 AND sp.vereador_id = $2`,
    [sessaoId, vereadorId],
    opts,
  );
}

/**
 * Registro de presença pelo próprio vereador no tablet (identidade e tablet validados no backend).
 */
export async function registrarPresencaTablet({ sessaoId, user, ip, userAgent }) {
  const vereadorId = user.vereadorId;

  const result = await sequelize.transaction(async (t) => {
    // serializa operações de presença da sessão
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao === 'suspensa') {
      throw conflict('SESSAO_SUSPENSA', 'A sessão está suspensa. Aguarde a retomada para registrar presença.');
    }
    if (sessao.situacao !== 'em_andamento') {
      throw conflict('SESSAO_NAO_ABERTA', 'Não há sessão em andamento para registro de presença.', { situacao: sessao.situacao });
    }

    const eleg = await verificarElegibilidade(vereadorId, { transaction: t });
    if (!eleg.elegivel) throw forbidden('PARLAMENTAR_NAO_HABILITADO', eleg.motivo);

    const presenca = await q1(
      'SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2 FOR UPDATE',
      [sessaoId, vereadorId],
      { transaction: t },
    );
    if (!presenca) throw forbidden('NAO_PARTICIPANTE', 'Você não integra a lista de participantes desta sessão.');

    const efetivamentePresente =
      presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
    if (efetivamentePresente) {
      return { jaRegistrada: true, presenca, sessao };
    }
    if (presenca.status === 'justificado' || presenca.status === 'licenciado') {
      throw conflict(
        'PRESENCA_BLOQUEADA',
        presenca.status === 'licenciado'
          ? 'Sua presença está registrada como licenciado. Procure a Secretaria.'
          : 'Sua ausência está registrada como justificada. Procure a Secretaria para retornar à sessão.',
      );
    }

    const agora = new Date();
    await exec(
      `UPDATE sessao_presencas
          SET status = 'presente', origem = 'tablet', registrado_em = $3, registrado_por_usuario_id = NULL,
              justificativa = NULL, saida_em = NULL, retorno_em = NULL, observacao = NULL
        WHERE id = $1 AND sessao_id = $2`,
      [presenca.id, sessaoId, agora.toISOString()],
      { transaction: t },
    );
    await q(
      `INSERT INTO sessao_presenca_eventos
         (sessao_id, presenca_id, vereador_id, tipo, status_anterior, status_novo, origem, usuario_id, justificativa)
       VALUES ($1,$2,$3,'entrada',$4,'presente','tablet',$5,NULL) RETURNING id`,
      [sessaoId, presenca.id, vereadorId, presenca.status, user.id],
      { transaction: t },
    );

    await auditar(
      {
        usuario: user,
        acao: 'presenca.registrada',
        modulo: 'presenca',
        entidade: 'sessao_presenca',
        entidadeId: presenca.id,
        sessaoId,
        descricao: 'Presença registrada pelo próprio vereador no acesso parlamentar.',
        dados: { vereadorId, origem: 'tablet', statusAnterior: presenca.status, statusNovo: 'presente' },
        ip,
        userAgent,
      },
      { transaction: t },
    );

    const atualizada = await carregarPresencaCompleta(sessaoId, vereadorId, { transaction: t });
    const transicao = await aoCompletarPresencasTx(sessaoId, {
      transaction: t,
      user,
      meta: { ip, userAgent },
    });
    return { jaRegistrada: false, presenca: atualizada, sessao, transicao };
  });

  if (!result.jaRegistrada) {
    emitirSessao(sessaoId, 'presenca:registrada', {
      sessaoId,
      vereadorId,
      status: 'presente',
      acao: 'entrada',
      origem: 'tablet',
      registradoEm: result.presenca.registrado_em,
    });
    emitirEtapaAlterada(sessaoId, result.transicao);
    await emitirQuorumAtualizado(sessaoId);
  }
  return { presenca: result.presenca, jaRegistrada: result.jaRegistrada };
}

async function acaoMovimentoTablet({ sessaoId, user, ip, userAgent, tipo }) {
  const vereadorId = user.vereadorId;
  const result = await sequelize.transaction(async (t) => {
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao !== 'em_andamento') {
      throw conflict('SESSAO_NAO_ABERTA', 'Não há sessão em andamento.');
    }
    const presenca = await q1(
      'SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2 FOR UPDATE',
      [sessaoId, vereadorId],
      { transaction: t },
    );
    if (!presenca) throw forbidden('NAO_PARTICIPANTE', 'Você não integra a lista de participantes desta sessão.');
    if (presenca.status !== 'presente') {
      throw conflict('PRESENCA_NAO_REGISTRADA', 'Registre sua presença antes de informar saída ou retorno.');
    }
    const agora = new Date();
    const emSaida = presenca.saida_em !== null && presenca.retorno_em === null;
    if (tipo === 'saida') {
      if (emSaida) return { jaRegistrada: true, presenca, sessao };
      await exec(
        `UPDATE sessao_presencas SET saida_em = $2, retorno_em = NULL, origem = 'tablet' WHERE id = $1`,
        [presenca.id, agora.toISOString()],
        { transaction: t },
      );
    } else {
      if (!emSaida) return { jaRegistrada: true, presenca, sessao };
      await exec(
        `UPDATE sessao_presencas SET retorno_em = $2, origem = 'tablet' WHERE id = $1`,
        [presenca.id, agora.toISOString()],
        { transaction: t },
      );
    }
    await q(
      `INSERT INTO sessao_presenca_eventos
         (sessao_id, presenca_id, vereador_id, tipo, status_anterior, status_novo, origem, usuario_id)
       VALUES ($1,$2,$3,$4,'presente','presente','tablet',$5) RETURNING id`,
      [sessaoId, presenca.id, vereadorId, tipo, user.id],
      { transaction: t },
    );
    await auditar(
      {
        usuario: user,
        acao: tipo === 'saida' ? 'presenca.saida_temporaria' : 'presenca.retorno',
        modulo: 'presenca',
        entidade: 'sessao_presenca',
        entidadeId: presenca.id,
        sessaoId,
        descricao: tipo === 'saida' ? 'Saída temporária registrada pelo acesso parlamentar.' : 'Retorno registrado pelo acesso parlamentar.',
        dados: { vereadorId, origem: 'tablet' },
        ip,
        userAgent,
      },
      { transaction: t },
    );
    const atualizada = await carregarPresencaCompleta(sessaoId, vereadorId, { transaction: t });
    return { jaRegistrada: false, presenca: atualizada, sessao };
  });

  if (!result.jaRegistrada) {
    emitirSessao(sessaoId, 'presenca:registrada', {
      sessaoId,
      vereadorId,
      status: tipo === 'saida' ? 'saida_temporaria' : 'presente',
      acao: tipo,
      origem: 'tablet',
    });
    await emitirQuorumAtualizado(sessaoId);
  }
  return { presenca: result.presenca, jaRegistrada: result.jaRegistrada };
}

export const registrarSaidaTablet = (p) => acaoMovimentoTablet({ ...p, tipo: 'saida' });
export const registrarRetornoTablet = (p) => acaoMovimentoTablet({ ...p, tipo: 'retorno' });

/**
 * Ações excepcionais do operador/secretaria sobre a presença — sempre com justificativa e auditoria.
 * acao: 'registrar' | 'justificar' | 'saida' | 'retorno' | 'corrigir_ausente'
 */
export async function acaoPresencaOperador({ sessaoId, vereadorId, acao, justificativa }, user, meta = {}) {
  const just = String(justificativa || '').trim();
  if (['registrar', 'justificar', 'corrigir_ausente', 'saida', 'retorno'].includes(acao) && just.length < 5) {
    throw badRequest('JUSTIFICATIVA_OBRIGATORIA', 'Informe a justificativa (mínimo 5 caracteres) para a ação excepcional.');
  }

  const result = await sequelize.transaction(async (t) => {
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (!['em_andamento', 'suspensa'].includes(sessao.situacao)) {
      throw conflict('SESSAO_NAO_ABERTA', 'A presença só pode ser ajustada com a sessão em andamento ou suspensa.', {
        situacao: sessao.situacao,
      });
    }
    const presenca = await q1(
      'SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2 FOR UPDATE',
      [sessaoId, vereadorId],
      { transaction: t },
    );
    if (!presenca) throw notFound('PRESENCA_NAO_ENCONTRADA', 'Parlamentar não integra a lista de participantes desta sessão.');

    const agora = new Date().toISOString();
    let tipoEvento = 'correcao';
    const sets = [];
    const params = [presenca.id];
    const add = (sql, valor) => {
      params.push(valor);
      sets.push(sql.replace('?', `$${params.length}`));
    };

    if (acao === 'registrar') {
      const jaOk = presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
      if (jaOk) throw conflict('PRESENCA_JA_REGISTRADA', 'O parlamentar já está registrado como presente.');
      tipoEvento = 'entrada';
      sets.push("status = 'presente'", "origem = 'operador'");
      add('registrado_em = ?', agora);
      add('registrado_por_usuario_id = ?', user.id);
      add('justificativa = ?', just);
      sets.push('saida_em = NULL', 'retorno_em = NULL', "observacao = 'Presença registrada excepcionalmente pelo operador'");
    } else if (acao === 'justificar') {
      tipoEvento = 'justificativa';
      sets.push("status = 'justificado'", "origem = 'operador'", 'registrado_em = NULL');
      add('registrado_por_usuario_id = ?', user.id);
      add('justificativa = ?', just);
      sets.push('saida_em = NULL', 'retorno_em = NULL');
    } else if (acao === 'saida') {
      if (presenca.status !== 'presente') throw conflict('PRESENCA_NAO_REGISTRADA', 'O parlamentar não está presente.');
      if (presenca.saida_em !== null && presenca.retorno_em === null) {
        throw conflict('SAIDA_JA_REGISTRADA', 'A saída temporária já está registrada.');
      }
      tipoEvento = 'saida';
      sets.push("origem = 'operador'", 'retorno_em = NULL');
      add('saida_em = ?', agora);
      add('justificativa = ?', just);
    } else if (acao === 'retorno') {
      if (presenca.status !== 'presente') throw conflict('PRESENCA_NAO_REGISTRADA', 'O parlamentar não está presente.');
      if (presenca.saida_em === null || presenca.retorno_em !== null) {
        throw conflict('SEM_SAIDA_PENDENTE', 'Não há saída temporária pendente de retorno.');
      }
      tipoEvento = 'retorno';
      sets.push("origem = 'operador'");
      add('retorno_em = ?', agora);
      add('justificativa = ?', just);
    } else if (acao === 'corrigir_ausente') {
      // Integridade: não é permitido tornar ausente quem já proferiu voto em votação desta sessão
      const votos = await q1(
        `SELECT
           (SELECT count(*) FROM votacao_votos vv JOIN votacoes v ON v.id = vv.votacao_id WHERE v.sessao_id = $1 AND vv.vereador_id = $2)
           + (SELECT count(*) FROM votacao_participantes vp JOIN votacoes v ON v.id = vp.votacao_id
               WHERE v.sessao_id = $1 AND vp.vereador_id = $2 AND vp.votou_em IS NOT NULL) AS total`,
        [sessaoId, vereadorId],
        { transaction: t },
      );
      if (Number(votos.total) > 0) {
        throw conflict(
          'PARLAMENTAR_POSSUI_VOTOS',
          'O parlamentar já registrou voto nesta sessão; a presença não pode ser alterada para ausente.',
        );
      }
      tipoEvento = 'correcao';
      sets.push("status = 'ausente'", "origem = 'operador'", 'registrado_em = NULL');
      add('registrado_por_usuario_id = ?', user.id);
      add('justificativa = ?', just);
      sets.push('saida_em = NULL', 'retorno_em = NULL', "observacao = 'Ausência registrada pelo operador'");
    } else {
      throw badRequest('ACAO_INVALIDA', 'Ação de presença inválida.');
    }

    await exec(
      `UPDATE sessao_presencas SET ${sets.join(', ')} WHERE id = $1`,
      params,
      { transaction: t },
    );
    await q(
      `INSERT INTO sessao_presenca_eventos
         (sessao_id, presenca_id, vereador_id, tipo, status_anterior, status_novo, origem, usuario_id, justificativa)
       VALUES ($1,$2,$3,$4,$5,$6,'operador',$7,$8) RETURNING id`,
      [sessaoId, presenca.id, vereadorId, tipoEvento, presenca.status, acao === 'registrar' ? 'presente' : acao === 'justificar' ? 'justificado' : acao === 'corrigir_ausente' ? 'ausente' : presenca.status, user.id, just],
      { transaction: t },
    );
    await auditar(
      {
        usuario: user,
        acao: `presenca.${acao === 'corrigir_ausente' ? 'correcao_ausencia' : acao + '_operador'}`,
        modulo: 'presenca',
        entidade: 'sessao_presenca',
        entidadeId: presenca.id,
        sessaoId,
        descricao: `Ação excepcional de presença (${acao}) registrada por operador.`,
        dados: { vereadorId, acao, statusAnterior: presenca.status, origem: 'operador' },
        justificativa: just,
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      { transaction: t },
    );
    const atualizada = await carregarPresencaCompleta(sessaoId, vereadorId, { transaction: t });
    const transicao = await aoCompletarPresencasTx(sessaoId, {
      transaction: t,
      user,
      meta,
    });
    return { presenca: atualizada, transicao };
  });

  emitirSessao(sessaoId, 'presenca:registrada', {
    sessaoId,
    vereadorId,
    status: result.presenca.status,
    acao,
    origem: 'operador',
  });
  emitirEtapaAlterada(sessaoId, result.transicao);
  await emitirQuorumAtualizado(sessaoId);
  return { presenca: result.presenca };
}

export { uuid };
