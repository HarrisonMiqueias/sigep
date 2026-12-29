import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, notFound, badRequest } from '../utils/errors.js';
import { uuid, paraInt } from '../utils/helpers.js';
import { auditar } from './auditoria.service.js';
import { emitirSessao } from '../realtime/events.js';

export const SITUACOES_MATERIA = [
  'apresentada', 'em_tramitacao', 'aguardando_votacao', 'em_discussao', 'em_votacao',
  'aprovada', 'rejeitada', 'arquivada', 'retirada', 'adiada',
];
export const ETAPAS_PAUTA = ['expediente', 'ordem_do_dia'];
export const STATUS_PAUTA_ITEM = ['pendente', 'em_discussao', 'discutida', 'em_votacao', 'votada', 'retirada', 'adiada'];

/* =========================================================================
 * MATÉRIAS
 * ========================================================================= */

export async function listarMaterias(filtros = {}, pag = { pagina: 1, limite: 20, offset: 0 }) {
  const where = ['m.excluido_em IS NULL'];
  const params = [];
  const add = (sql, valor) => {
    params.push(valor);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (filtros.tipoMateriaId) add('m.tipo_materia_id = ?', filtros.tipoMateriaId);
  if (filtros.situacao) add('m.situacao = ?', filtros.situacao);
  if (filtros.ano) add('m.ano = ?', paraInt(filtros.ano));
  if (filtros.numero) add('m.numero = ?', paraInt(filtros.numero));
  if (filtros.comissaoId) add('m.comissao_id = ?', filtros.comissaoId);
  if (filtros.texto) {
    const t = `%${String(filtros.texto).trim()}%`;
    params.push(t);
    where.push(`(m.ementa ILIKE $${params.length} OR CAST(m.numero AS text) ILIKE $${params.length} OR tm.sigla ILIKE $${params.length})`);
  }
  const base = `FROM materias m JOIN tipos_materias tm ON tm.id = m.tipo_materia_id LEFT JOIN comissoes c ON c.id = m.comissao_id`;
  const w = `WHERE ${where.join(' AND ')}`;
  const total = await q1(`SELECT count(*)::int AS total ${base} ${w}`, params);
  const itens = await q(
    `SELECT m.*, tm.nome AS tipo_nome, tm.sigla AS tipo_sigla, c.nome AS comissao_nome, c.sigla AS comissao_sigla,
            (SELECT string_agg(COALESCE(v.nome_parlamentar, ma.nome_autor), ', ' ORDER BY ma.ordem)
               FROM materias_autores ma LEFT JOIN vereadores v ON v.id = ma.vereador_id
              WHERE ma.materia_id = m.id) AS autores,
            (SELECT count(*)::int FROM materias_documentos d WHERE d.materia_id = m.id AND d.excluido_em IS NULL) AS total_documentos
       ${base} ${w}
      ORDER BY m.ano DESC, m.numero DESC, m.criado_em DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pag.limite, pag.offset],
  );
  return { itens, total: Number(total.total || 0) };
}

export async function obterMateria(id, opts = {}) {
  const m = await q1(
    `SELECT m.*, tm.nome AS tipo_nome, tm.sigla AS tipo_sigla, c.nome AS comissao_nome, c.sigla AS comissao_sigla,
            u.nome AS criado_por_nome
       FROM materias m
       JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
       LEFT JOIN comissoes c ON c.id = m.comissao_id
       LEFT JOIN usuarios u ON u.id = m.criado_por
      WHERE m.id = $1 AND m.excluido_em IS NULL`,
    [id],
    opts,
  );
  if (!m) return null;
  const [autores, documentos, tramitacoes, votacoes] = await Promise.all([
    q(
      `SELECT ma.*, v.nome_parlamentar, v.nome_completo, v.foto_url
         FROM materias_autores ma LEFT JOIN vereadores v ON v.id = ma.vereador_id
        WHERE ma.materia_id = $1 ORDER BY ma.ordem, ma.criado_em`,
      [id],
      opts,
    ),
    q('SELECT * FROM materias_documentos WHERE materia_id = $1 AND excluido_em IS NULL ORDER BY criado_em DESC', [id], opts),
    q(
      `SELECT mt.*, s.numero AS sessao_numero, s.ano AS sessao_ano, u.nome AS usuario_nome
         FROM materias_tramitacoes mt LEFT JOIN sessoes s ON s.id = mt.sessao_id LEFT JOIN usuarios u ON u.id = mt.usuario_id
        WHERE mt.materia_id = $1 ORDER BY mt.criado_em DESC, mt.id DESC`,
      [id],
      opts,
    ),
    q(
      `SELECT v.id, v.titulo, v.modalidade, v.secreta, v.turno, v.status, v.aberta_em, v.encerrada_em,
              r.resultado, r.sim, r.nao, r.abstencao, r.total_votos, r.desempate_voto
         FROM votacao_materias vm JOIN votacoes v ON v.id = vm.votacao_id
         LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
        WHERE vm.materia_id = $1 ORDER BY v.criado_em DESC`,
      [id],
      opts,
    ),
  ]);
  return { ...m, autores, documentos, tramitacoes, votacoes };
}

export async function criarMateria(dados, user, meta = {}) {
  const id = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const tipo = await q1('SELECT * FROM tipos_materias WHERE id = $1 AND excluido_em IS NULL', [dados.tipoMateriaId], opts);
    if (!tipo) throw notFound('TIPO_MATERIA_NAO_ENCONTRADO', 'Tipo de matéria não encontrado.');
    const ano = paraInt(dados.ano, new Date().getFullYear()) || new Date().getFullYear();
    if (ano < 2000 || ano > 2100) throw badRequest('ANO_INVALIDO', 'Ano inválido.');
    let numero = dados.numero != null ? paraInt(dados.numero) : null;
    if (!numero) {
      const prox = await q1('SELECT COALESCE(MAX(numero), 0) + 1 AS proximo FROM materias WHERE tipo_materia_id = $1 AND ano = $2 AND excluido_em IS NULL', [tipo.id, ano], opts);
      numero = Number(prox.proximo);
    }
    if (numero < 1) throw badRequest('NUMERO_INVALIDO', 'Número da matéria inválido.');
    const dup = await q1('SELECT id FROM materias WHERE tipo_materia_id = $1 AND ano = $2 AND numero = $3 AND excluido_em IS NULL', [tipo.id, ano, numero], opts);
    if (dup) throw conflict('MATERIA_JA_EXISTE', `Já existe ${tipo.sigla} ${numero}/${ano}.`);
    const ementa = String(dados.ementa || '').trim();
    if (ementa.length < 10) throw badRequest('EMENTA_INVALIDA', 'Informe a ementa da matéria (mínimo 10 caracteres).');
    if (dados.comissaoId) {
      const c = await q1('SELECT id FROM comissoes WHERE id = $1 AND excluido_em IS NULL', [dados.comissaoId], opts);
      if (!c) throw notFound('COMISSAO_NAO_ENCONTRADA', 'Comissão informada não encontrada.');
    }
    const situacao = dados.situacao && SITUACOES_MATERIA.includes(dados.situacao) ? dados.situacao : 'apresentada';
    const nova = await q1(
      `INSERT INTO materias (id, numero, ano, tipo_materia_id, ementa, texto_integral, data_apresentacao, comissao_id, situacao, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),$8,$9,$10) RETURNING id`,
      [uuid(), numero, ano, tipo.id, ementa, dados.textoIntegral || null, dados.dataApresentacao || null, dados.comissaoId || null, situacao, user?.id || null],
      opts,
    );
    const autores = Array.isArray(dados.autores) ? dados.autores : [];
    for (let i = 0; i < autores.length; i++) {
      const a = autores[i];
      if (a.vereadorId) {
        const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [a.vereadorId], opts);
        if (!v) throw notFound('AUTOR_NAO_ENCONTRADO', 'Vereador autor não encontrado.');
      } else if (!String(a.nomeAutor || '').trim()) continue;
      await exec(
        `INSERT INTO materias_autores (materia_id, vereador_id, nome_autor, tipo, ordem) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [nova.id, a.vereadorId || null, a.nomeAutor || null, a.tipo === 'coautor' ? 'coautor' : 'autor', i],
        opts,
      );
    }
    await q(`INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, usuario_id) VALUES ($1,$2,$3,$4) RETURNING id`, [
      nova.id, situacao, `Matéria protocolada (${tipo.sigla} ${numero}/${ano}).`, user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'materia.criada', modulo: 'materias', entidade: 'materia', entidadeId: nova.id,
        descricao: `Matéria cadastrada: ${tipo.sigla} ${numero}/${ano}.`, dados: { tipo: tipo.sigla, numero, ano, ementa, situacao, comissaoId: dados.comissaoId || null, autores: autores.length }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return nova.id;
  });
  return obterMateria(id);
}

export async function atualizarMateria(id, dados, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT * FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    const ementa = dados.ementa !== undefined ? String(dados.ementa).trim() : m.ementa;
    if (ementa.length < 10) throw badRequest('EMENTA_INVALIDA', 'Informe a ementa da matéria (mínimo 10 caracteres).');
    let situacao = m.situacao;
    if (dados.situacao !== undefined && dados.situacao !== m.situacao) {
      if (!SITUACOES_MATERIA.includes(dados.situacao)) throw badRequest('SITUACAO_INVALIDA', 'Situação de matéria inválida.');
      if (['em_votacao', 'aprovada', 'rejeitada'].includes(m.situacao) && !['em_votacao', 'aprovada', 'rejeitada'].includes(dados.situacao)) {
        throw conflict('SITUACAO_PROTEGIDA', 'Situação definida por votação não pode ser alterada manualmente.');
      }
      situacao = dados.situacao;
    }
    if (dados.comissaoId) {
      const c = await q1('SELECT id FROM comissoes WHERE id = $1 AND excluido_em IS NULL', [dados.comissaoId], opts);
      if (!c) throw notFound('COMISSAO_NAO_ENCONTRADA', 'Comissão informada não encontrada.');
    }
    await exec(
      `UPDATE materias SET ementa = $2, texto_integral = COALESCE($3, texto_integral), data_apresentacao = COALESCE($4::date, data_apresentacao),
              comissao_id = $5, situacao = $6 WHERE id = $1`,
      [id, ementa, dados.textoIntegral !== undefined ? dados.textoIntegral : m.texto_integral, dados.dataApresentacao || null, dados.comissaoId !== undefined ? dados.comissaoId || null : m.comissao_id, situacao],
      opts,
    );
    if (situacao !== m.situacao) {
      await q(`INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, usuario_id) VALUES ($1,$2,$3,$4) RETURNING id`, [
        id, situacao, `Situação alterada de "${m.situacao}" para "${situacao}".`, user?.id || null,
      ], opts);
    }
    await auditar(
      { usuario: user, acao: 'materia.atualizada', modulo: 'materias', entidade: 'materia', entidadeId: id,
        descricao: 'Matéria atualizada.', dados: { situacaoAnterior: m.situacao, situacaoNova: situacao, campos: Object.keys(dados) }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(id);
}

export async function excluirMateria(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT * FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    const emUso = await q1(
      `SELECT (SELECT count(*) FROM votacao_materias WHERE materia_id = $1)::int AS votacoes,
              (SELECT count(*) FROM pauta_itens WHERE materia_id = $1)::int AS pauta`,
      [id],
      opts,
    );
    if (Number(emUso.votacoes) > 0 || Number(emUso.pauta) > 0) {
      throw conflict('MATERIA_POSSUI_HISTORICO', 'Matéria já vinculada a pauta ou votação: não pode ser excluída (use arquivamento ou retirada).');
    }
    await exec('UPDATE materias SET excluido_em = now() WHERE id = $1', [id], opts);
    await auditar(
      { usuario: user, acao: 'materia.excluida', modulo: 'materias', entidade: 'materia', entidadeId: id,
        descricao: `Matéria excluída: ${m.numero}/${m.ano}.`, dados: { numero: m.numero, ano: m.ano }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

export async function adicionarAutor(materiaId, { vereadorId = null, nomeAutor = null, tipo = 'autor' }, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT id FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [materiaId], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    if (vereadorId) {
      const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [vereadorId], opts);
      if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
    } else if (!String(nomeAutor || '').trim()) throw badRequest('AUTOR_OBRIGATORIO', 'Informe o vereador ou o nome do autor.');
    const prox = await q1('SELECT COALESCE(MAX(ordem), -1) + 1 AS proximo FROM materias_autores WHERE materia_id = $1', [materiaId], opts);
    const dup = vereadorId ? await q1('SELECT id FROM materias_autores WHERE materia_id = $1 AND vereador_id = $2', [materiaId, vereadorId], opts) : null;
    if (dup) throw conflict('AUTOR_DUPLICADO', 'Vereador já consta como autor/coautor desta matéria.');
    await exec(`INSERT INTO materias_autores (materia_id, vereador_id, nome_autor, tipo, ordem) VALUES ($1,$2,$3,$4,$5)`, [
      materiaId, vereadorId || null, nomeAutor ? String(nomeAutor).trim() : null, tipo === 'coautor' ? 'coautor' : 'autor', prox.proximo,
    ], opts);
    await auditar(
      { usuario: user, acao: 'materia.autor_adicionado', modulo: 'materias', entidade: 'materia', entidadeId: materiaId, descricao: 'Autor/coautor adicionado à matéria.', dados: { vereadorId: vereadorId || null, nomeAutor: nomeAutor || null, tipo }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(materiaId);
}

export async function removerAutor(materiaId, autorId, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const a = await q1('SELECT * FROM materias_autores WHERE id = $1 AND materia_id = $2 FOR UPDATE', [autorId, materiaId], opts);
    if (!a) throw notFound('AUTOR_NAO_ENCONTRADO', 'Autor não encontrado nesta matéria.');
    await exec('DELETE FROM materias_autores WHERE id = $1', [autorId], opts);
    await auditar(
      { usuario: user, acao: 'materia.autor_removido', modulo: 'materias', entidade: 'materia', entidadeId: materiaId, descricao: 'Autor/coautor removido da matéria.', dados: { autorId, vereadorId: a.vereador_id, nomeAutor: a.nome_autor }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(materiaId);
}

export async function registrarTramitacao(materiaId, { situacao = null, descricao, sessaoId = null }, user, meta = {}) {
  const texto = String(descricao || '').trim();
  if (texto.length < 3) throw badRequest('DESCRICAO_OBRIGATORIA', 'Descreva a tramitação.');
  if (situacao && !SITUACOES_MATERIA.includes(situacao)) throw badRequest('SITUACAO_INVALIDA', 'Situação inválida.');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT * FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [materiaId], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    if (['aprovada', 'rejeitada'].includes(m.situacao) && situacao && situacao !== m.situacao) {
      throw conflict('SITUACAO_PROTEGIDA', 'Situação definida por votação não pode ser alterada manualmente.');
    }
    let sessao = null;
    if (sessaoId) {
      sessao = await q1('SELECT id FROM sessoes WHERE id = $1 AND excluido_em IS NULL', [sessaoId], opts);
      if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão informada não encontrada.');
    }
    await q(`INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, sessao_id, usuario_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [
      materiaId, situacao, texto, sessaoId || null, user?.id || null,
    ], opts);
    if (situacao && situacao !== m.situacao) await exec('UPDATE materias SET situacao = $2 WHERE id = $1', [materiaId, situacao], opts);
    await auditar(
      { usuario: user, acao: 'materia.tramitacao', modulo: 'materias', entidade: 'materia', entidadeId: materiaId,
        descricao: `Tramitação registrada: ${texto.slice(0, 120)}`, dados: { situacao: situacao || null, descricao: texto, sessaoId: sessaoId || null, situacaoAnterior: m.situacao }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(materiaId);
}

export async function adicionarDocumento(materiaId, arquivo, { titulo, tipo = 'anexo' } = {}, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT id FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [materiaId], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    const tituloDoc = String(titulo || arquivo.nomeOriginal || 'Documento').trim().slice(0, 200);
    await q(
      `INSERT INTO materias_documentos (materia_id, tipo, titulo, arquivo_url, nome_original, mime, tamanho_bytes, criado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [materiaId, tipo, tituloDoc, arquivo.url, arquivo.nomeOriginal || null, arquivo.mime || null, arquivo.tamanho || null, user?.id || null],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'materia.documento_adicionado', modulo: 'materias', entidade: 'materia', entidadeId: materiaId, descricao: 'Documento anexado à matéria.', dados: { titulo: tituloDoc, arquivoUrl: arquivo.url, mime: arquivo.mime, tamanho: arquivo.tamanho }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(materiaId);
}

export async function removerDocumento(materiaId, documentoId, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const d = await q1('SELECT * FROM materias_documentos WHERE id = $1 AND materia_id = $2 AND excluido_em IS NULL FOR UPDATE', [documentoId, materiaId], opts);
    if (!d) throw notFound('DOCUMENTO_NAO_ENCONTRADO', 'Documento não encontrado.');
    await exec('UPDATE materias_documentos SET excluido_em = now() WHERE id = $1', [documentoId], opts);
    await auditar(
      { usuario: user, acao: 'materia.documento_removido', modulo: 'materias', entidade: 'materia', entidadeId: materiaId, descricao: 'Documento removido da matéria.', dados: { documentoId, titulo: d.titulo, arquivoUrl: d.arquivo_url }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterMateria(materiaId);
}

/* =========================================================================
 * PAUTA
 * ========================================================================= */

export async function obterPautaSessao(sessaoId, { somentePublicada = false } = {}, opts = {}) {
  const pauta = await q1(
    `SELECT p.*, s.numero AS sessao_numero, s.ano AS sessao_ano, s.situacao AS sessao_situacao
       FROM pautas p JOIN sessoes s ON s.id = p.sessao_id
      WHERE p.sessao_id = $1 AND s.excluido_em IS NULL`,
    [sessaoId],
    opts,
  );
  if (!pauta) return null;
  if (somentePublicada && pauta.status !== 'publicada') return null;
  const itens = await q(
    `SELECT pi.*, m.numero, m.ano, m.ementa, m.situacao AS materia_situacao,
            tm.nome AS tipo_nome, tm.sigla AS tipo_sigla, m.texto_integral IS NOT NULL AS possui_texto,
            (SELECT string_agg(COALESCE(v.nome_parlamentar, ma.nome_autor), ', ' ORDER BY ma.ordem)
               FROM materias_autores ma LEFT JOIN vereadores v ON v.id = ma.vereador_id
              WHERE ma.materia_id = m.id) AS autores
       FROM pauta_itens pi
       JOIN materias m ON m.id = pi.materia_id
       JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
      WHERE pi.pauta_id = $1
      ORDER BY pi.ordem`,
    [pauta.id],
    opts,
  );
  return { ...pauta, itens };
}

async function lockSessaoPauta(sessaoId, t) {
  const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], { transaction: t });
  if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  if (!['agendada', 'em_preparacao', 'em_andamento', 'suspensa'].includes(s.situacao)) {
    throw conflict('PAUTA_NAO_EDITAVEL', 'A pauta não pode ser alterada em uma sessão encerrada ou cancelada.');
  }
  let pauta = await q1('SELECT * FROM pautas WHERE sessao_id = $1 FOR UPDATE', [sessaoId], { transaction: t });
  if (!pauta) {
    pauta = await q1(`INSERT INTO pautas (sessao_id, titulo, status) VALUES ($1,'Pauta da sessão','rascunho') RETURNING *`, [sessaoId], { transaction: t });
  }
  return { sessao: s, pauta };
}

export async function adicionarItemPauta(sessaoId, { materiaId, etapa = 'ordem_do_dia', observacao = null }, user, meta = {}) {
  if (!ETAPAS_PAUTA.includes(etapa)) throw badRequest('ETAPA_INVALIDA', 'Etapa da pauta inválida.');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const { pauta } = await lockSessaoPauta(sessaoId, t);
    const m = await q1('SELECT * FROM materias WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [materiaId], opts);
    if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
    if (['aprovada', 'rejeitada', 'arquivada', 'retirada'].includes(m.situacao)) throw conflict('MATERIA_JA_VOTADA', 'Matéria encerrada não pode ser incluída novamente na pauta.');
    const dup = await q1('SELECT id FROM pauta_itens WHERE pauta_id = $1 AND materia_id = $2', [pauta.id, materiaId], opts);
    if (dup) throw conflict('MATERIA_JA_NA_PAUTA', 'A matéria já está incluída nesta pauta.');
    const prox = await q1('SELECT COALESCE(MAX(ordem), 0) + 1 AS proximo FROM pauta_itens WHERE pauta_id = $1', [pauta.id], opts);
    const item = await q1(
      `INSERT INTO pauta_itens (pauta_id, materia_id, ordem, etapa, status, observacao) VALUES ($1,$2,$3,$4,'pendente',$5) RETURNING id`,
      [pauta.id, materiaId, prox.proximo, etapa, observacao || null],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'pauta.item_incluido', modulo: 'pauta', entidade: 'pauta_item', entidadeId: item.id, sessaoId,
        descricao: 'Item incluído na pauta da sessão.', dados: { pautaId: pauta.id, materiaId, ordem: prox.proximo, etapa }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(sessaoId, 'pauta:atualizada', { sessaoId });
  return obterPautaSessao(sessaoId);
}

export async function atualizarItemPauta(sessaoId, itemId, { etapa, status, observacao }, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const { pauta } = await lockSessaoPauta(sessaoId, t);
    const item = await q1('SELECT * FROM pauta_itens WHERE id = $1 AND pauta_id = $2 FOR UPDATE', [itemId, pauta.id], opts);
    if (!item) throw notFound('ITEM_PAUTA_NAO_ENCONTRADO', 'Item de pauta não encontrado.');
    const novaEtapa = etapa ?? item.etapa;
    if (!ETAPAS_PAUTA.includes(novaEtapa)) throw badRequest('ETAPA_INVALIDA', 'Etapa da pauta inválida.');
    let novoStatus = status ?? item.status;
    if (status !== undefined && status !== item.status) {
      if (['em_votacao', 'votada'].includes(item.status)) throw conflict('ITEM_PAUTA_PROTEGIDO', 'Item em votação ou já votado não pode ter o status alterado manualmente.');
      if (!['pendente', 'retirada', 'adiada'].includes(status)) throw badRequest('STATUS_INVALIDO', 'Status manual inválido para item de pauta.');
    }
    await exec('UPDATE pauta_itens SET etapa = $2, status = $3, observacao = $4 WHERE id = $1', [itemId, novaEtapa, novoStatus, observacao !== undefined ? observacao : item.observacao], opts);
    await auditar(
      { usuario: user, acao: 'pauta.item_atualizado', modulo: 'pauta', entidade: 'pauta_item', entidadeId: itemId, sessaoId,
        descricao: 'Item da pauta atualizado.', dados: { etapaAnterior: item.etapa, etapaNova: novaEtapa, statusAnterior: item.status, statusNovo: novoStatus }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(sessaoId, 'pauta:atualizada', { sessaoId });
  return obterPautaSessao(sessaoId);
}

export async function removerItemPauta(sessaoId, itemId, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const { pauta } = await lockSessaoPauta(sessaoId, t);
    const item = await q1('SELECT * FROM pauta_itens WHERE id = $1 AND pauta_id = $2 FOR UPDATE', [itemId, pauta.id], opts);
    if (!item) throw notFound('ITEM_PAUTA_NAO_ENCONTRADO', 'Item de pauta não encontrado.');
    if (['em_votacao', 'votada'].includes(item.status)) throw conflict('ITEM_PAUTA_PROTEGIDO', 'Item em votação ou já votado não pode ser removido.');
    await exec('DELETE FROM pauta_itens WHERE id = $1', [itemId], opts);
    await auditar(
      { usuario: user, acao: 'pauta.item_removido', modulo: 'pauta', entidade: 'pauta_item', entidadeId: itemId, sessaoId,
        descricao: 'Item removido da pauta.', dados: { pautaId: pauta.id, materiaId: item.materia_id, ordem: item.ordem }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(sessaoId, 'pauta:atualizada', { sessaoId });
  return obterPautaSessao(sessaoId);
}

export async function reordenarPauta(sessaoId, { ids }, user, meta = {}) {
  if (!Array.isArray(ids) || !ids.length) throw badRequest('ORDEM_OBRIGATORIA', 'Informe a nova ordem dos itens.');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const { pauta } = await lockSessaoPauta(sessaoId, t);
    const itens = await q('SELECT id, ordem FROM pauta_itens WHERE pauta_id = $1 FOR UPDATE', [pauta.id], opts);
    const unicos = [...new Set(ids)];
    if (unicos.length !== ids.length || unicos.length !== itens.length || !itens.every((i) => unicos.includes(i.id))) {
      throw conflict('ORDEM_INVALIDA', 'A nova ordem deve conter exatamente todos os itens da pauta, sem repetição.');
    }
    for (let i = 0; i < unicos.length; i++) {
      await exec('UPDATE pauta_itens SET ordem = $2 WHERE id = $1', [unicos[i], i + 1], opts);
    }
    await auditar(
      { usuario: user, acao: 'pauta.reordenada', modulo: 'pauta', entidade: 'pauta', entidadeId: pauta.id, sessaoId,
        descricao: 'Ordem dos itens da pauta alterada.', dados: { ordem: unicos }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(sessaoId, 'pauta:atualizada', { sessaoId });
  return obterPautaSessao(sessaoId);
}

export async function publicarPauta(sessaoId, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const { pauta } = await lockSessaoPauta(sessaoId, t);
    if (pauta.status === 'publicada') throw conflict('PAUTA_JA_PUBLICADA', 'A pauta já foi publicada.');
    const total = await q1('SELECT count(*)::int AS total FROM pauta_itens WHERE pauta_id = $1', [pauta.id], opts);
    if (Number(total.total) === 0) throw conflict('PAUTA_VAZIA', 'Inclua ao menos uma matéria antes de publicar a pauta.');
    await exec(`UPDATE pautas SET status = 'publicada', publicada_em = now() WHERE id = $1`, [pauta.id], opts);
    await q(`INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id) VALUES ($1,'pauta_publicada','Pauta da sessão publicada.',$2::jsonb,$3) RETURNING id`, [
      sessaoId, JSON.stringify({ pautaId: pauta.id, itens: Number(total.total) }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'pauta.publicada', modulo: 'pauta', entidade: 'pauta', entidadeId: pauta.id, sessaoId,
        descricao: 'Pauta da sessão publicada.', dados: { itens: Number(total.total) }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  emitirSessao(sessaoId, 'pauta:atualizada', { sessaoId });
  return obterPautaSessao(sessaoId);
}
