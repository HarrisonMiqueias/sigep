import { q, q1, exec, sequelize } from '../config/database.js';
import { canonizar, jsonCanonico, sha256Hex } from '../utils/crypto.js';

export const HASH_GENESIS = '0'.repeat(64);

/** Reconstrói o hash de uma linha de auditoria a partir dos campos persistidos. */
export function calcularHashAuditoria(row) {
  const base = {
    hash_anterior: row.hash_anterior,
    criado_em: new Date(row.criado_em).toISOString(),
    usuario_id: row.usuario_id ?? null,
    usuario_nome: row.usuario_nome ?? null,
    usuario_email: row.usuario_email ?? null,
    perfil: row.perfil ?? null,
    acao: row.acao,
    modulo: row.modulo ?? null,
    entidade: row.entidade ?? null,
    entidade_id: row.entidade_id ?? null,
    descricao: row.descricao ?? null,
    dados: canonizar(row.dados ?? null),
    ip: row.ip ?? null,
    user_agent: row.user_agent ?? null,
    dispositivo_id: row.dispositivo_id ?? null,
    sessao_id: row.sessao_id ?? null,
    justificativa: row.justificativa ?? null,
  };
  return sha256Hex(jsonCanonico(base));
}

/**
 * Registra um evento na trilha de auditoria com encadeamento de hashes.
 * Deve ser chamado DENTRO da mesma transação da operação auditada sempre que possível.
 *
 * @param {object} entrada { usuario, usuarioId, usuarioNome, usuarioEmail, perfil, acao, modulo,
 *   entidade, entidadeId, descricao, dados, ip, userAgent, dispositivoId, sessaoId, justificativa }
 * @param {object} opts { transaction }
 */
export async function auditar(entrada, opts = {}) {
  const executar = async (transaction) => {
    // Serializa a escrita da cadeia (advisory lock transacional + linha de checkpoint)
    await q('SELECT pg_advisory_xact_lock(732001)', [], { transaction });
    const integ = await q1('SELECT * FROM auditoria_integridade WHERE id = 1 FOR UPDATE', [], { transaction });

    const criadoEm = entrada.criadoEm ? new Date(entrada.criadoEm) : new Date();
    const u = entrada.usuario || {};
    const dados = entrada.dados === undefined || entrada.dados === null ? null : canonizar(entrada.dados);
    const perfis = Array.isArray(u.perfis) ? u.perfis.join(', ') : u.perfil ?? u.perfilNome ?? entrada.perfil ?? null;

    const row = {
      criado_em: criadoEm,
      usuario_id: u.id ?? entrada.usuarioId ?? null,
      usuario_nome: u.nome ?? entrada.usuarioNome ?? null,
      usuario_email: u.email ?? entrada.usuarioEmail ?? null,
      perfil: perfis || null,
      acao: entrada.acao,
      modulo: entrada.modulo ?? null,
      entidade: entrada.entidade ?? null,
      entidade_id: entrada.entidadeId != null ? String(entrada.entidadeId) : null,
      descricao: entrada.descricao ?? null,
      dados,
      ip: entrada.ip ?? null,
      user_agent: entrada.userAgent ?? null,
      dispositivo_id: entrada.dispositivoId ?? null,
      sessao_id: entrada.sessaoId ?? null,
      justificativa: entrada.justificativa ?? null,
      hash_anterior: integ.ultimo_hash,
    };
    row.hash = calcularHashAuditoria(row);

    const inserida = await q1(
      `INSERT INTO auditoria
        (criado_em, usuario_id, usuario_nome, usuario_email, perfil, acao, modulo, entidade, entidade_id,
         descricao, dados, ip, user_agent, dispositivo_id, sessao_id, justificativa, hash_anterior, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,$18)
       RETURNING id`,
      [
        criadoEm.toISOString(),
        row.usuario_id,
        row.usuario_nome,
        row.usuario_email,
        row.perfil,
        row.acao,
        row.modulo,
        row.entidade,
        row.entidade_id,
        row.descricao,
        dados === null ? null : JSON.stringify(dados),
        row.ip,
        row.user_agent,
        row.dispositivo_id,
        row.sessao_id,
        row.justificativa,
        row.hash_anterior,
        row.hash,
      ],
      { transaction },
    );

    await exec(
      `UPDATE auditoria_integridade
          SET ultimo_id = $1, ultimo_hash = $2, total = total + 1, atualizado_em = now()
        WHERE id = 1`,
      [inserida.id, row.hash],
      { transaction },
    );

    return { id: Number(inserida.id), hash: row.hash, criadoEm: criadoEm.toISOString() };
  };

  if (opts.transaction) return executar(opts.transaction);
  return sequelize.transaction(executar);
}

/** Extrai os metadados de auditoria da requisição HTTP. */
export function metaAuditoria(req) {
  return {
    ip: req.ip || req.socket?.remoteAddress || null,
    userAgent: req.get('user-agent') || null,
    dispositivoId: req.user?.deviceId || null,
  };
}

/** Atalho: audita usando o usuário autenticado da requisição. */
export async function auditarReq(req, entrada, opts = {}) {
  return auditar(
    {
      usuario: req.user || null,
      ...metaAuditoria(req),
      ...entrada,
      dispositivoId: entrada.dispositivoId ?? req.user?.deviceId ?? null,
    },
    opts,
  );
}

/**
 * Verifica a integridade de toda a cadeia de auditoria, recalculando cada hash.
 */
export async function verificarAuditoria() {
  const integ = await q1('SELECT * FROM auditoria_integridade WHERE id = 1');
  let ultimoId = 0;
  let anterior = HASH_GENESIS;
  let total = 0;
  const lote = 1000;

  for (;;) {
    const linhas = await q('SELECT * FROM auditoria WHERE id > $1 ORDER BY id ASC LIMIT $2', [ultimoId, lote]);
    if (!linhas.length) break;
    for (const row of linhas) {
      if (row.hash_anterior !== anterior) {
        return {
          ok: false,
          motivo: 'ENCADEAMENTO_INTERROMPIDO',
          id: Number(row.id),
          totalConferido: total,
          mensagem: `O registro ${row.id} não referencia o hash do registro anterior.`,
          conferidoEm: new Date().toISOString(),
        };
      }
      const esperado = calcularHashAuditoria(row);
      if (row.hash !== esperado) {
        return {
          ok: false,
          motivo: 'HASH_DIVERGENTE',
          id: Number(row.id),
          totalConferido: total,
          mensagem: `O conteúdo do registro ${row.id} não corresponde ao hash armazenado.`,
          conferidoEm: new Date().toISOString(),
        };
      }
      anterior = row.hash;
      ultimoId = Number(row.id);
      total += 1;
    }
  }

  const consistente =
    Number(integ.ultimo_id) === ultimoId && integ.ultimo_hash === anterior && Number(integ.total) === total;

  return {
    ok: consistente,
    motivo: consistente ? null : 'CHECKPOINT_DIVERGENTE',
    mensagem: consistente
      ? 'Trilha de auditoria íntegra: todos os hashes e o encadeamento foram conferidos.'
      : 'O checkpoint de integridade não corresponde à trilha persistida.',
    total,
    ultimoId,
    ultimoHash: anterior,
    checkpoint: {
      ultimoId: Number(integ.ultimo_id),
      ultimoHash: integ.ultimo_hash,
      total: Number(integ.total),
    },
    conferidoEm: new Date().toISOString(),
  };
}
