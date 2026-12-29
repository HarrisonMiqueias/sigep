import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, notFound, badRequest, forbidden } from '../utils/errors.js';
import { uuid, paraInt } from '../utils/helpers.js';
import { auditar } from './auditoria.service.js';
import { emitirSessao } from '../realtime/events.js';
import { calcularQuorumSessao, listarPresencasSessao, ocupantesAtuaisLegislatura } from './quorum.service.js';
import { montarEstadoDiscursos, pausarDiscursoAtivoPorSistema } from './discurso.service.js';
import { listarVotacoesSessao } from './votacao.service.js';
import { obterPautaSessao } from './materia.service.js';
import {
  PAPEIS_ETAPA, resolverEtapasPorPapel, papelDaEtapaAtual, presencaCompleta, aoCompletarPresencasTx,
  emitirEtapaAlterada,
} from './etapa.service.js';

export const TELAS_TELAO = ['auto', 'sessao', 'pauta', 'quorum', 'votacao', 'resultado', 'discurso'];
export const OCORRENCIA_TIPOS = ['informacao', 'suspensao', 'incidente', 'impedimento', 'outro'];
const ETAPAS_PADRAO = [
  { chave: 'abertura', nome: 'Abertura' },
  { chave: 'ordem_do_dia', nome: 'Ordem do Dia' },
  { chave: 'encerramento', nome: 'Encerramento' },
];

/* =========================================================================
 * CONSULTAS
 * ========================================================================= */

export async function listarSessoes(filtros = {}, pag = { pagina: 1, limite: 20, offset: 0 }) {
  const where = ['s.excluido_em IS NULL'];
  const params = [];
  const add = (sql, valor) => {
    params.push(valor);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (filtros.situacao) add('s.situacao = ?', filtros.situacao);
  if (filtros.ano) add('s.ano = ?', paraInt(filtros.ano));
  if (filtros.legislaturaId) add('s.legislatura_id = ?', filtros.legislaturaId);
  if (filtros.tipoSessaoId) add('s.tipo_sessao_id = ?', filtros.tipoSessaoId);
  if (filtros.dataInicio) add('s.data >= ?', filtros.dataInicio);
  if (filtros.dataFim) add('s.data <= ?', filtros.dataFim);
  if (filtros.texto) {
    params.push(`%${String(filtros.texto).trim()}%`);
    where.push(`(s.titulo ILIKE $${params.length} OR ts.nome ILIKE $${params.length} OR s.local ILIKE $${params.length})`);
  }
  const base = `FROM sessoes s
    JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
    JOIN legislaturas l ON l.id = s.legislatura_id`;
  const w = `WHERE ${where.join(' AND ')}`;
  const totalRow = await q1(`SELECT count(*)::int AS total ${base} ${w}`, params);
  const itens = await q(
    `SELECT s.*, ts.nome AS tipo_nome, ts.sigla AS tipo_sigla, l.numero AS legislatura_numero,
            v.nome_parlamentar AS presidente_nome,
            (SELECT count(*)::int FROM sessao_presencas sp WHERE sp.sessao_id = s.id) AS total_participantes,
            (SELECT count(*)::int FROM sessao_presencas sp WHERE sp.sessao_id = s.id AND sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL)) AS presentes,
            (SELECT count(*)::int FROM votacoes vt WHERE vt.sessao_id = s.id) AS total_votacoes
       ${base}
       LEFT JOIN vereadores v ON v.id = s.presidente_id
       ${w}
      ORDER BY s.data DESC, s.horario_previsto DESC, s.criado_em DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pag.limite, pag.offset],
  );
  return { itens, total: Number(totalRow.total || 0) };
}

export async function obterSessao(id, opts = {}) {
  const row = await q1(
    `SELECT s.*, ts.nome AS tipo_nome, ts.sigla AS tipo_sigla, ts.etapas AS tipo_etapas,
            l.numero AS legislatura_numero, l.ano_inicio AS legislatura_ano_inicio, l.ano_fim AS legislatura_ano_fim,
            v.nome_parlamentar AS presidente_nome, v.nome_completo AS presidente_nome_completo,
            u.nome AS criado_por_nome, ue.nome AS encerrado_por_nome
       FROM sessoes s
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       JOIN legislaturas l ON l.id = s.legislatura_id
       LEFT JOIN vereadores v ON v.id = s.presidente_id
       LEFT JOIN usuarios u ON u.id = s.criado_por
       LEFT JOIN usuarios ue ON ue.id = s.encerrado_por
      WHERE s.id = $1 AND s.excluido_em IS NULL`,
    [id],
    opts,
  );
  return row;
}

export async function listarEtapas(sessaoId, opts = {}) {
  return q(
    `SELECT se.*, u.nome AS responsavel_nome
       FROM sessao_etapas se LEFT JOIN usuarios u ON u.id = se.responsavel_usuario_id
      WHERE se.sessao_id = $1 ORDER BY se.ordem`,
    [sessaoId],
    opts,
  );
}

export async function listarOcorrencias(sessaoId, opts = {}) {
  return q(
    `SELECT o.*, u.nome AS criado_por_nome FROM sessao_ocorrencias o
       LEFT JOIN usuarios u ON u.id = o.criado_por
      WHERE o.sessao_id = $1 ORDER BY o.criado_em DESC`,
    [sessaoId],
    opts,
  );
}

/** Estado agregado consumido pela tela de operação da sessão (staff). */
export async function montarEstadoSessaoStaff(sessaoId) {
  const sessao = await obterSessao(sessaoId);
  if (!sessao) return null;
  const [etapas, quorum, presencas, pauta, votacoes, discursos, ocorrencias, presenca] = await Promise.all([
    listarEtapas(sessaoId),
    calcularQuorumSessao(sessaoId),
    listarPresencasSessao(sessaoId),
    obterPautaSessao(sessaoId),
    listarVotacoesSessao(sessaoId),
    montarEstadoDiscursos(sessaoId),
    listarOcorrencias(sessaoId),
    presencaCompleta(sessaoId),
  ]);
  const etapaAtualPapel = papelDaEtapaAtual(sessao, etapas);
  const pautaPublicada = Boolean(pauta && pauta.status === 'publicada' && (pauta.itens || []).length > 0);
  const pendenciasDiscursos = Boolean(
    discursos?.atual
    || discursos?.aparteAtivo
    || (discursos?.apartesPendentes || []).length
    || (discursos?.proximos || []).length,
  );
  const votacoesPendentes = votacoes.filter((v) => ['preparada', 'aberta'].includes(v.status)).length;
  const podeEncerrarSessao = etapaAtualPapel === PAPEIS_ETAPA.ENCERRAMENTO
    && votacoesPendentes === 0
    && !pendenciasDiscursos
    && ['em_andamento', 'suspensa'].includes(sessao.situacao);
  return {
    sessao,
    etapas,
    quorum,
    presencas,
    pauta,
    votacoes,
    discursos,
    ocorrencias,
    etapaAtualPapel,
    presencaCompleta: presenca.completa,
    presencasPendentes: presenca.ausentes,
    pautaPublicada,
    pendenciasDiscursos,
    votacoesPendentes,
    podeEncerrarSessao,
    servidorEm: new Date().toISOString(),
  };
}

/* =========================================================================
 * CRIAÇÃO / EDIÇÃO
 * ========================================================================= */

async function montarEstruturaSessao(t, sessaoId, tipo, legislaturaId, userId) {
  const opts = { transaction: t };
  const etapas = Array.isArray(tipo.etapas) && tipo.etapas.length ? tipo.etapas : ETAPAS_PADRAO;
  for (let i = 0; i < etapas.length; i++) {
    await exec(
      `INSERT INTO sessao_etapas (sessao_id, chave, nome, ordem, status) VALUES ($1,$2,$3,$4,'pendente')`,
      [sessaoId, etapas[i].chave, etapas[i].nome, i + 1],
      opts,
    );
  }
  const ocupantes = await ocupantesAtuaisLegislatura(legislaturaId, opts);
  for (const o of ocupantes) {
    await exec(
      `INSERT INTO sessao_participantes (sessao_id, vereador_id, partido_sigla, partido_nome, partido_cor, numero_partido, vaga_numero, nome_parlamentar, foto_url, tipo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'membro')`,
      [sessaoId, o.vereador_id, o.partido_sigla, o.partido_nome, o.partido_cor || null, o.numero_partido, o.vaga_numero, o.nome_parlamentar || null, o.foto_url || null],
      opts,
    );
    await exec(
      `INSERT INTO sessao_presencas (sessao_id, vereador_id, status, origem)
       VALUES ($1,$2,$3,'sistema')`,
      [sessaoId, o.vereador_id, o.situacao_vereador === 'licenciado' ? 'licenciado' : 'ausente'],
      opts,
    );
  }
  // Secretários padrão: mesa diretora da legislatura (quando houver)
  const mesa = await q(
    `SELECT vereador_id, cargo FROM mesa_diretora WHERE legislatura_id = $1 AND data_fim IS NULL AND cargo IN ('primeiro_secretario','segundo_secretario')`,
    [legislaturaId],
    opts,
  );
  for (const m of mesa) {
    await exec(`INSERT INTO sessao_secretarios (sessao_id, vereador_id, cargo) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [sessaoId, m.vereador_id, m.cargo], opts).catch(() => {});
  }
  return { etapas: etapas.length, participantes: ocupantes.length };
}

export async function criarSessao(dados, user, meta = {}) {
  const criada = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const tipo = await q1('SELECT * FROM tipos_sessoes WHERE id = $1 AND excluido_em IS NULL AND ativo = true', [dados.tipoSessaoId], opts);
    if (!tipo) throw notFound('TIPO_SESSAO_NAO_ENCONTRADO', 'Tipo de sessão não encontrado ou inativo.');
    let legislaturaId = dados.legislaturaId || null;
    if (!legislaturaId) {
      const ativa = await q1('SELECT id FROM legislaturas WHERE ativa = true AND excluido_em IS NULL LIMIT 1', [], opts);
      if (!ativa) throw badRequest('LEGISLATURA_NAO_DEFINIDA', 'Cadastre/ative uma legislatura ou informe a legislatura da sessão.');
      legislaturaId = ativa.id;
    } else {
      const leg = await q1('SELECT id FROM legislaturas WHERE id = $1 AND excluido_em IS NULL', [legislaturaId], opts);
      if (!leg) throw notFound('LEGISLATURA_NAO_ENCONTRADA', 'Legislatura não encontrada.');
    }

    const data = dados.data;
    const ano = paraInt(String(data).slice(0, 4));
    let numero = dados.numero != null ? paraInt(dados.numero) : null;
    if (!numero) {
      const prox = await q1('SELECT COALESCE(MAX(numero), 0) + 1 AS proximo FROM sessoes WHERE ano = $1 AND excluido_em IS NULL', [ano], opts);
      numero = Number(prox.proximo);
    }
    const existe = await q1('SELECT id FROM sessoes WHERE ano = $1 AND numero = $2 AND excluido_em IS NULL', [ano, numero], opts);
    if (existe) throw conflict('SESSAO_JA_EXISTE', `Já existe a sessão nº ${numero}/${ano}.`);

    let presidenteId = dados.presidenteId || null;
    if (!presidenteId) {
      const pres = await q1(`SELECT vereador_id FROM mesa_diretora WHERE legislatura_id = $1 AND cargo = 'presidente' AND data_fim IS NULL LIMIT 1`, [legislaturaId], opts);
      presidenteId = pres?.vereador_id || null;
    }
    if (presidenteId) {
      const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [presidenteId], opts);
      if (!v) throw notFound('PRESIDENTE_NAO_ENCONTRADO', 'Presidente informado não encontrado.');
    }

    const id = uuid();
    await q(
      `INSERT INTO sessoes (id, numero, ano, tipo_sessao_id, legislatura_id, titulo, data, horario_previsto, local, presidente_id, observacoes, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [id, numero, ano, tipo.id, legislaturaId, dados.titulo || tipo.nome, data, dados.horarioPrevisto || '09:00', dados.local || 'Plenário', presidenteId, dados.observacoes || null, user?.id || null],
      opts,
    );
    const estrutura = await montarEstruturaSessao(t, id, tipo, legislaturaId, user?.id);
    if (Array.isArray(dados.secretarios) && dados.secretarios.length) {
      await exec('DELETE FROM sessao_secretarios WHERE sessao_id = $1', [id], opts);
      for (const vId of dados.secretarios) {
        await exec(`INSERT INTO sessao_secretarios (sessao_id, vereador_id, cargo) VALUES ($1,$2,'secretario') ON CONFLICT DO NOTHING`, [id, vId], opts);
      }
    }
    await auditar(
      { usuario: user, acao: 'sessao.criada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id,
        descricao: `Sessão ${numero}/${ano} agendada (${tipo.nome}).`, dados: { numero, ano, tipoSessaoId: tipo.id, legislaturaId, data, horarioPrevisto: dados.horarioPrevisto || '09:00', presidenteId, ...estrutura },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return id;
  });
  return obterSessao(criada);
}

export async function atualizarSessao(id, dados, user, meta = {}) {
  const atual = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (!['agendada', 'em_preparacao'].includes(s.situacao)) {
      throw conflict('SESSAO_NAO_EDITAVEL', 'Sessão já iniciada/encerrada: apenas a ata pode ser alterada.', { situacao: s.situacao });
    }
    const campos = {
      titulo: dados.titulo ?? s.titulo,
      data: dados.data ?? s.data,
      horario_previsto: dados.horarioPrevisto ?? s.horario_previsto,
      local: dados.local ?? s.local,
      presidente_id: dados.presidenteId !== undefined ? dados.presidenteId || null : s.presidente_id,
      observacoes: dados.observacoes !== undefined ? dados.observacoes : s.observacoes,
    };
    // Ano sincronizado com a data; valida unicidade numero/ano
    const ano = paraInt(String(campos.data).slice(0, 4));
    if (ano !== Number(s.ano)) {
      const existe = await q1('SELECT id FROM sessoes WHERE ano = $1 AND numero = $2 AND excluido_em IS NULL AND id <> $3', [ano, s.numero, id], opts);
      if (existe) throw conflict('SESSAO_JA_EXISTE', `Já existe a sessão nº ${s.numero}/${ano}.`);
    }
    await exec(
      `UPDATE sessoes SET titulo = $2, data = $3, horario_previsto = $4, local = $5, presidente_id = $6, observacoes = $7, ano = $8 WHERE id = $1`,
      [id, campos.titulo, campos.data, campos.horario_previsto, campos.local, campos.presidente_id, campos.observacoes, ano],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'sessao.atualizada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id,
        descricao: 'Dados da sessão atualizados.', dados: { antes: { titulo: s.titulo, data: s.data, horarioPrevisto: s.horario_previsto, local: s.local, presidenteId: s.presidente_id }, depois: campos },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return true;
  });
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return obterSessao(id);
}

export async function atualizarAta(id, { ata }, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], { transaction: t });
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    await exec('UPDATE sessoes SET ata = $2 WHERE id = $1', [id, String(ata || '').slice(0, 100000)], { transaction: t });
    await auditar(
      { usuario: user, acao: 'sessao.ata_atualizada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id, descricao: 'Ata da sessão atualizada.', ip: meta.ip, userAgent: meta.userAgent },
      { transaction: t },
    );
  });
  return obterSessao(id);
}

export async function excluirSessao(id, user, meta = {}) {
  if (!user?.superadmin) {
    throw forbidden('SOMENTE_SUPERADMIN', 'Somente o superadministrador pode excluir sessões.');
  }

  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');

    // Auditoria da exclusão definitiva antes da remoção (tabela auditoria é append-only; INSERT permitido).
    await auditar(
      {
        usuario: user,
        acao: 'sessao.excluida_definitiva',
        modulo: 'sessoes',
        entidade: 'sessao',
        entidadeId: id,
        sessaoId: id,
        descricao: `Sessão excluída definitivamente pelo superadministrador: ${s.titulo}.`,
        dados: { numero: s.numero, ano: s.ano, data: s.data, situacao: s.situacao, titulo: s.titulo },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      opts,
    );

    // Tabelas append-only/protegidas precisam ter gatilhos desabilitados para purge definitivo.
    // A exclusão é restrita ao superadmin e já foi auditada acima.
    const triggers = [
      ['auditoria', 'trg_append_only'],
      ['auditoria', 'trg_append_only_truncate'],
      ['auditoria', 'trg_auditoria_sem_delete'],
      ['auditoria', 'trg_auditoria_sem_truncate'],
      ['votacao_eventos', 'trg_append_only'],
      ['votacao_eventos', 'trg_append_only_truncate'],
      ['votacao_votos', 'trg_append_only'],
      ['votacao_votos', 'trg_append_only_truncate'],
      ['votos_sigilosos', 'trg_append_only'],
      ['votos_sigilosos', 'trg_append_only_truncate'],
      ['discurso_eventos', 'trg_append_only'],
      ['discurso_eventos', 'trg_append_only_truncate'],
      ['sessao_eventos', 'trg_append_only'],
      ['sessao_eventos', 'trg_append_only_truncate'],
      ['sessao_presenca_eventos', 'trg_append_only'],
      ['sessao_presenca_eventos', 'trg_append_only_truncate'],
      ['materias_tramitacoes', 'trg_append_only'],
      ['materias_tramitacoes', 'trg_append_only_truncate'],
      ['votacao_resultados', 'trg_proteger_resultado'],
      ['votacao_resultados', 'trg_proteger_resultado_truncate'],
    ];
    for (const [tabela, trigger] of triggers) {
      await exec(`ALTER TABLE ${tabela} DISABLE TRIGGER ${trigger}`, [], opts);
    }

    // Remove referências que não são CASCADE da sessão.
    await exec(
      `DELETE FROM materias_tramitacoes
        WHERE sessao_id = $1
           OR votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`,
      [id],
      opts,
    );
    await exec('UPDATE votacoes SET votacao_origem_id = NULL WHERE sessao_id = $1 AND votacao_origem_id IS NOT NULL', [id], opts);

    // Remove filhos de votação/discurso explicitamente (também cobertos por cascade, mas deixa intenção clara).
    await exec(`DELETE FROM votacao_eventos WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacao_votos WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votos_sigilosos WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacao_resultados WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacao_participantes WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacao_regras WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacao_materias WHERE votacao_id IN (SELECT id FROM votacoes WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM votacoes WHERE sessao_id = $1`, [id], opts);

    await exec(`DELETE FROM discurso_apartes WHERE discurso_id IN (SELECT id FROM discursos WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM discurso_eventos WHERE discurso_id IN (SELECT id FROM discursos WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM discursos WHERE sessao_id = $1`, [id], opts);
    await exec(`DELETE FROM discurso_inscricoes WHERE sessao_id = $1`, [id], opts);

    await exec(`DELETE FROM pauta_itens WHERE pauta_id IN (SELECT id FROM pautas WHERE sessao_id = $1)`, [id], opts);
    await exec(`DELETE FROM pautas WHERE sessao_id = $1`, [id], opts);

    await exec('DELETE FROM sessao_presenca_eventos WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_presencas WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_participantes WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_secretarios WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_ocorrencias WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_eventos WHERE sessao_id = $1', [id], opts);
    await exec('DELETE FROM sessao_etapas WHERE sessao_id = $1', [id], opts);

    // Remove notificações que referenciam a sessão no payload JSON.
    await exec(
      `DELETE FROM notificacoes
        WHERE (dados ->> 'sessaoId') = $1
           OR (dados ->> 'sessao_id') = $1`,
      [String(id)],
      opts,
    );

    // Mantém registro de auditoria da exclusão, mas remove demais auditorias da sessão.
    await exec("DELETE FROM auditoria WHERE sessao_id = $1 AND acao <> 'sessao.excluida_definitiva'", [id], opts);

    await exec('DELETE FROM sessoes WHERE id = $1', [id], opts);

    for (const [tabela, trigger] of triggers) {
      await exec(`ALTER TABLE ${tabela} ENABLE TRIGGER ${trigger}`, [], opts);
    }
  });

  emitirSessao(id, 'sessao:excluida', { sessaoId: id });
  return { ok: true };
}

export async function cancelarSessao(id, { motivo }, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (!['agendada', 'em_preparacao'].includes(s.situacao)) throw conflict('SESSAO_NAO_CANCELAVEL', 'Somente sessões ainda não iniciadas podem ser canceladas.');
    await exec(`UPDATE sessoes SET situacao = 'cancelada', observacoes = COALESCE(observacoes, '') || $2 WHERE id = $1`, [id, motivo ? `\nCancelamento: ${motivo}` : ''], opts);
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'cancelamento',$2,$3::jsonb,$4) RETURNING id`, [
      id, motivo || 'Sessão cancelada.', JSON.stringify({ motivo: motivo || null }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.cancelada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id, descricao: 'Sessão cancelada.', dados: { motivo: motivo || null }, justificativa: motivo || null, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return obterSessao(id);
}

/* =========================================================================
 * OPERAÇÃO DA SESSÃO
 * ========================================================================= */

export async function iniciarSessao(id, user, meta = {}) {
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (s.situacao === 'em_andamento') throw conflict('SESSAO_JA_INICIADA', 'A sessão já está em andamento.');
    if (!['agendada', 'em_preparacao'].includes(s.situacao)) throw conflict('SESSAO_NAO_INICIAVEL', `A sessão está ${s.situacao} e não pode ser iniciada.`);
    const pauta = await obterPautaSessao(id, { somentePublicada: true }, opts);
    if (!pauta || !(pauta.itens || []).length) {
      throw conflict('PAUTA_NAO_PUBLICADA', 'Inclua ao menos uma matéria e publique a pauta antes de iniciar a sessão.');
    }
    // A ausência de quórum não impede a abertura da sessão: o check-in dos parlamentares
    // ocorre com a sessão já em andamento. O quórum é exigido para a deliberação (abertura de votação).
    const quorum = await calcularQuorumSessao(id, opts);
    const semQuorumAbertura = !quorum.quorumAbertura.atingido;
    const agora = new Date().toISOString();
    const etapas = await q('SELECT * FROM sessao_etapas WHERE sessao_id = $1 ORDER BY ordem', [id], opts);
    const papeis = resolverEtapasPorPapel(etapas);
    const primeira = papeis.abertura || etapas[0] || null;
    if (primeira) {
      await exec(
        `UPDATE sessao_etapas SET status = 'atual', iniciada_em = COALESCE(iniciada_em, $2), responsavel_usuario_id = $3 WHERE id = $1`,
        [primeira.id, agora, user?.id || null],
        opts,
      );
    }
    await exec(
      `UPDATE sessoes SET situacao = 'em_andamento', inicio_em = $2, etapa_atual_chave = $3 WHERE id = $1`,
      [id, agora, primeira?.chave || null],
      opts,
    );
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'abertura',$2,$3::jsonb,$4) RETURNING id`, [
      id, semQuorumAbertura ? 'Sessão aberta (sem quórum de abertura no momento).' : 'Sessão aberta.',
      JSON.stringify({ quorumPresente: quorum.presentes, quorumMinimo: quorum.quorumAbertura.minimo, totalMembros: quorum.totalMembros, semQuorumAbertura }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.iniciada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id,
        descricao: semQuorumAbertura ? 'Sessão iniciada sem quórum de abertura (deliberação bloqueada até atingir o quórum).' : 'Sessão iniciada.',
        dados: { quorumPresente: quorum.presentes, quorumMinimo: quorum.quorumAbertura.minimo, totalMembros: quorum.totalMembros, semQuorumAbertura, primeiraEtapa: primeira?.chave || null },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    const transicao = await aoCompletarPresencasTx(id, { transaction: t, user, meta });
    return { chave: transicao.alterou ? transicao.chave : (primeira?.chave || null), transicao };
  });

  emitirSessao(id, 'sessao:aberta', { sessaoId: id, situacao: 'em_andamento', etapaAtual: res.chave, servidorEm: new Date().toISOString() });
  emitirEtapaAlterada(id, res.transicao);
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return montarEstadoSessaoStaff(id);
}

export async function suspenderSessao(id, { motivo = null } = {}, user, meta = {}) {
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (s.situacao !== 'em_andamento') throw conflict('SESSAO_NAO_SUSPENSAVEL', 'Somente sessão em andamento pode ser suspensa.');
    const votacaoAberta = await q1(`SELECT id, titulo FROM votacoes WHERE sessao_id = $1 AND status = 'aberta' LIMIT 1`, [id], opts);
    if (votacaoAberta) throw conflict('VOTACAO_ABERTA', 'Encerre a votação aberta antes de suspender a sessão.', { votacaoId: votacaoAberta.id });
    const discursoPausado = await pausarDiscursoAtivoPorSistema(id, t);
    const agora = new Date().toISOString();
    await exec(`UPDATE sessoes SET situacao = 'suspensa', suspensa_em = $2, suspensao_motivo = $3 WHERE id = $1`, [id, agora, motivo || null], opts);
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'suspensao',$2,$3::jsonb,$4) RETURNING id`, [
      id, motivo || 'Sessão suspensa.', JSON.stringify({ motivo: motivo || null, discursoPausadoId: discursoPausado?.id || null }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.suspensa', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id, descricao: 'Sessão suspensa.', dados: { motivo: motivo || null, discursoPausadoId: discursoPausado?.id || null }, justificativa: motivo || null, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return { discursoPausadoId: discursoPausado?.id || null };
  });

  emitirSessao(id, 'sessao:suspensa', { sessaoId: id, situacao: 'suspensa', motivo: motivo || null, ...res });
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return montarEstadoSessaoStaff(id);
}

export async function retomarSessao(id, user, meta = {}) {
  const transicao = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (s.situacao !== 'suspensa') throw conflict('SESSAO_NAO_SUSPENSA', 'A sessão não está suspensa.');
    await exec(`UPDATE sessoes SET situacao = 'em_andamento', suspensa_em = NULL WHERE id = $1`, [id], opts);
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'retomada',$2,$3::jsonb,$4) RETURNING id`, [
      id, 'Sessão retomada.', JSON.stringify({ suspensaEm: s.suspensa_em, motivoSuspensao: s.suspensao_motivo }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.retomada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id, descricao: 'Sessão retomada.', dados: { suspensaEm: s.suspensa_em }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    // Presenças ajustadas durante a suspensão podem completar a Abertura.
    return aoCompletarPresencasTx(id, { transaction: t, user, meta });
  });
  emitirSessao(id, 'sessao:retomada', { sessaoId: id, situacao: 'em_andamento' });
  emitirEtapaAlterada(id, transicao);
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return montarEstadoSessaoStaff(id);
}

export async function encerrarSessao(id, { observacao = null } = {}, user, meta = {}) {
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (!['em_andamento', 'suspensa'].includes(s.situacao)) throw conflict('SESSAO_NAO_ENCERRAVEL', 'Somente sessão em andamento ou suspensa pode ser encerrada.');
    const observacaoEncerramento = String(observacao || '').trim() || null;
    if (observacaoEncerramento && observacaoEncerramento.length > 240) {
      throw badRequest('OBSERVACAO_INVALIDA', 'A observação de encerramento deve ter no máximo 240 caracteres.');
    }
    const etapas = await q('SELECT * FROM sessao_etapas WHERE sessao_id = $1 ORDER BY ordem', [id], opts);
    if (papelDaEtapaAtual(s, etapas) !== PAPEIS_ETAPA.ENCERRAMENTO) {
      throw conflict('ETAPA_NAO_HABILITADA', 'A sessão só pode ser encerrada na etapa de Encerramento, após a conclusão das votações.');
    }
    const votacaoAberta = await q1(`SELECT id, titulo FROM votacoes WHERE sessao_id = $1 AND status = 'aberta' LIMIT 1`, [id], opts);
    if (votacaoAberta) throw conflict('VOTACAO_ABERTA', 'Encerre a votação aberta antes de encerrar a sessão.', { votacaoId: votacaoAberta.id });
    const votacaoPreparada = await q1(`SELECT id, titulo FROM votacoes WHERE sessao_id = $1 AND status = 'preparada' LIMIT 1`, [id], opts);
    if (votacaoPreparada) {
      throw conflict('VOTACAO_PENDENTE', 'Conclua ou cancele as votações preparadas antes de encerrar a sessão.', { votacaoId: votacaoPreparada.id });
    }
    const pendencias = await q1(
      `SELECT
         (SELECT count(*)::int FROM discursos WHERE sessao_id = $1 AND status IN ('em_andamento','pausado')) AS discursos_ativos,
         (SELECT count(*)::int FROM discurso_apartes a JOIN discursos d ON d.id = a.discurso_id
           WHERE d.sessao_id = $1 AND a.status IN ('solicitado','autorizado')) AS apartes_pendentes,
         (SELECT count(*)::int FROM discurso_inscricoes WHERE sessao_id = $1 AND status IN ('inscrito','em_fala')) AS inscricoes_pendentes`,
      [id],
      opts,
    );
    const totalPendencias = Number(pendencias?.discursos_ativos || 0)
      + Number(pendencias?.apartes_pendentes || 0)
      + Number(pendencias?.inscricoes_pendentes || 0);
    if (totalPendencias > 0) {
      throw conflict('DISCURSOS_PENDENTES', 'Conclua todos os discursos e apartes antes de encerrar a sessão.', {
        discursosAtivos: Number(pendencias.discursos_ativos || 0),
        apartesPendentes: Number(pendencias.apartes_pendentes || 0),
        inscricoesPendentes: Number(pendencias.inscricoes_pendentes || 0),
      });
    }

    const agora = new Date().toISOString();
    await exec(`UPDATE sessao_etapas SET status = 'concluida', concluida_em = COALESCE(concluida_em, $2) WHERE sessao_id = $1 AND status IN ('atual','pendente')`, [id, agora], opts);
    await exec(`UPDATE sessoes SET situacao = 'encerrada', encerramento_em = $2, encerrado_por = $3, encerramento_observacao = $4 WHERE id = $1`, [id, agora, user?.id || null, observacaoEncerramento || null], opts);

    // Ata automática (pode ser complementada depois)
    const quorum = await calcularQuorumSessao(id, opts);
    const votos = await q(
      `SELECT m.numero, m.ano, tm.sigla AS tipo, r.resultado, r.sim, r.nao, r.abstencao, v.secreta, v.modalidade
         FROM votacoes v JOIN votacao_resultados r ON r.votacao_id = v.id
         JOIN votacao_materias vm ON vm.votacao_id = v.id JOIN materias m ON m.id = vm.materia_id
         JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
        WHERE v.sessao_id = $1 ORDER BY v.encerrada_em`,
      [id],
      opts,
    );
    const pres = await q(`SELECT count(*) FILTER (WHERE status = 'presente' AND (saida_em IS NULL OR retorno_em IS NOT NULL))::int AS presentes FROM sessao_presencas WHERE sessao_id = $1`, [id], opts);
    const linhas = [
      `Ata da ${s.titulo} — Sessão nº ${s.numero}/${s.ano}.`,
      `Aberta em ${new Date(s.inicio_em).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' })} e encerrada em ${new Date(agora).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' })}.`,
      `Quórum de presentes no encerramento: ${pres[0]?.presentes ?? quorum?.presentes ?? 0} de ${quorum?.totalMembros ?? 0} membros.`,
    ];
    if (votos.length) {
      linhas.push('Deliberações:');
      for (const v of votos) {
        linhas.push(`- ${v.tipo} ${v.numero}/${v.ano}: ${String(v.resultado || '').toUpperCase()} (${v.modalidade === 'simbolica' ? 'votação simbólica' : `${v.secreta ? 'secreta' : 'nominal'}: SIM ${v.sim}, NÃO ${v.nao}, ABSTENÇÕES ${v.abstencao}`}).`);
      }
    } else {
      linhas.push('Não houve deliberação eletrônica registrada nesta sessão.');
    }
    const ataGerada = s.ata && s.ata.trim() ? s.ata : linhas.join('\n');
    await exec('UPDATE sessoes SET ata = $2 WHERE id = $1', [id, ataGerada], opts);
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'encerramento',$2,$3::jsonb,$4) RETURNING id`, [
      id, observacaoEncerramento ? `Sessão encerrada. Observação: ${observacaoEncerramento}` : 'Sessão encerrada.', JSON.stringify({ encerramentoEm: agora, presentes: pres[0]?.presentes ?? 0, observacao: observacaoEncerramento || null }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.encerrada', modulo: 'sessoes', entidade: 'sessao', entidadeId: id, sessaoId: id, descricao: 'Sessão encerrada.', dados: { encerramentoEm: agora, presentes: pres[0]?.presentes ?? 0, votacoes: votos.length, observacao: observacaoEncerramento || null }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return { ataGerada, observacao: observacaoEncerramento || null };
  });

  emitirSessao(id, 'sessao:encerrada', { sessaoId: id, situacao: 'encerrada', observacao: res.observacao || null, servidorEm: new Date().toISOString() });
  emitirSessao(id, 'sessao:atualizada', { sessaoId: id });
  return montarEstadoSessaoStaff(id);
}

export async function definirEtapa(sessaoId) {
  const s = await q1('SELECT id FROM sessoes WHERE id = $1 AND excluido_em IS NULL', [sessaoId]);
  if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  throw conflict(
    'ETAPA_AUTOMATICA',
    'As etapas da sessão são definidas automaticamente pelo sistema conforme a presença, as votações e os discursos.',
  );
}

export async function atualizarTelaTelao(sessaoId, { tela }, user, meta = {}) {
  if (!TELAS_TELAO.includes(tela)) throw badRequest('TELA_INVALIDA', 'Tela de telão inválida.');
  const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL', [sessaoId]);
  if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  await exec('UPDATE sessoes SET tela_telao = $2 WHERE id = $1', [sessaoId, tela]);
  await auditar(
    { usuario: user, acao: 'sessao.tela_telao_alterada', modulo: 'painel', entidade: 'sessao', entidadeId: sessaoId, sessaoId, descricao: `Tela forçada no telão: ${tela}.`, dados: { anterior: s.tela_telao, nova: tela }, ip: meta.ip, userAgent: meta.userAgent },
  );
  emitirSessao(sessaoId, 'telao:tela', { sessaoId, tela });
  return { ok: true, tela };
}

export async function registrarOcorrencia(sessaoId, { tipo = 'informacao', descricao, visivelPublico = false }, user, meta = {}) {
  if (!OCORRENCIA_TIPOS.includes(tipo)) throw badRequest('TIPO_OCORRENCIA_INVALIDO', 'Tipo de ocorrência inválido.');
  const texto = String(descricao || '').trim();
  if (texto.length < 3) throw badRequest('DESCRICAO_OBRIGATORIA', 'Descreva a ocorrência.');
  const id = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], opts);
    if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (!['em_andamento', 'suspensa'].includes(s.situacao)) throw conflict('SESSAO_NAO_ABERTA', 'Ocorrências só podem ser registradas com a sessão aberta.');
    const row = await q1(
      `INSERT INTO sessao_ocorrencias (sessao_id, tipo, descricao, visivel_publico, criado_por) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [sessaoId, tipo, texto, Boolean(visivelPublico), user?.id || null],
      opts,
    );
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'ocorrencia',$2,$3::jsonb,$4) RETURNING id`, [
      sessaoId, texto, JSON.stringify({ ocorrenciaId: row.id, tipo, visivelPublico: Boolean(visivelPublico) }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'sessao.ocorrencia', modulo: 'sessoes', entidade: 'sessao_ocorrencia', entidadeId: row.id, sessaoId, descricao: `Ocorrência registrada (${tipo}).`, dados: { tipo, descricao: texto, visivelPublico: Boolean(visivelPublico) }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return row.id;
  });
  emitirSessao(sessaoId, 'ocorrencia:registrada', { sessaoId, ocorrenciaId: id, tipo, visivelPublico: Boolean(visivelPublico) });
  return q1('SELECT * FROM sessao_ocorrencias WHERE id = $1', [id]);
}

export { forbidden };
