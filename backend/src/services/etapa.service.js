import { q, q1, exec } from '../config/database.js';
import { auditar } from './auditoria.service.js';
import { emitirSessao } from '../realtime/events.js';

export const PAPEIS_ETAPA = {
  ABERTURA: 'abertura',
  ORDEM_DO_DIA: 'ordem_do_dia',
  ENCERRAMENTO: 'encerramento',
};

const CHAVES_ABERTURA = new Set(['abertura', 'expediente']);
const CHAVES_ENCERRAMENTO = new Set(['encerramento']);
const CHAVES_ORDEM = new Set([
  'ordem_do_dia', 'deliberacao', 'homenagens', 'explicacoes', 'discussao', 'votacao', 'leitura_ata',
]);

export function papelDaEtapaChave(chave) {
  const c = String(chave || '').toLowerCase();
  if (CHAVES_ABERTURA.has(c)) return PAPEIS_ETAPA.ABERTURA;
  if (CHAVES_ENCERRAMENTO.has(c)) return PAPEIS_ETAPA.ENCERRAMENTO;
  if (CHAVES_ORDEM.has(c)) return PAPEIS_ETAPA.ORDEM_DO_DIA;
  return null;
}

/**
 * Resolve as três etapas canônicas da sessão (Abertura → Ordem do Dia → Encerramento)
 * a partir das etapas configuradas no tipo de sessão, aceitando aliases legados.
 */
export function resolverEtapasPorPapel(etapas = []) {
  const ordenadas = [...etapas].sort((a, b) => Number(a.ordem) - Number(b.ordem));
  if (!ordenadas.length) return { abertura: null, ordem_do_dia: null, encerramento: null };
  const abertura = ordenadas.find((e) => CHAVES_ABERTURA.has(String(e.chave || '').toLowerCase()))
    || ordenadas[0];
  const encerramento = ordenadas.find((e) => CHAVES_ENCERRAMENTO.has(String(e.chave || '').toLowerCase()))
    || ordenadas[ordenadas.length - 1];
  const intermediarias = ordenadas.filter((e) => e.id !== abertura.id && e.id !== encerramento.id);
  const ordem = intermediarias.find((e) => papelDaEtapaChave(e.chave) === PAPEIS_ETAPA.ORDEM_DO_DIA)
    || intermediarias[0]
    || null;
  return { abertura, ordem_do_dia: ordem, encerramento };
}

export function papelDaEtapaAtual(sessao, etapas = []) {
  if (!sessao) return null;
  const atual = etapas.find((e) => e.chave === sessao.etapa_atual_chave)
    || etapas.find((e) => e.status === 'atual')
    || null;
  if (!atual) return null;
  const papeis = resolverEtapasPorPapel(etapas);
  if (papeis.abertura?.id === atual.id) return PAPEIS_ETAPA.ABERTURA;
  if (papeis.ordem_do_dia?.id === atual.id) return PAPEIS_ETAPA.ORDEM_DO_DIA;
  if (papeis.encerramento?.id === atual.id) return PAPEIS_ETAPA.ENCERRAMENTO;
  return papelDaEtapaChave(atual.chave);
}

export async function obterContextoEtapas(sessaoId, opts = {}) {
  const etapas = await q('SELECT * FROM sessao_etapas WHERE sessao_id = $1 ORDER BY ordem', [sessaoId], opts);
  return { etapas, papeis: resolverEtapasPorPapel(etapas) };
}

export async function obterPapelEtapaSessao(sessaoId, opts = {}) {
  const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL', [sessaoId], opts);
  if (!sessao) return { sessao: null, etapas: [], papeis: null, papel: null };
  const { etapas, papeis } = await obterContextoEtapas(sessaoId, opts);
  return { sessao, etapas, papeis, papel: papelDaEtapaAtual(sessao, etapas) };
}

export async function presencaCompleta(sessaoId, opts = {}) {
  const row = await q1(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status NOT IN ('presente','justificado','licenciado'))::int AS pendentes
       FROM sessao_presencas WHERE sessao_id = $1`,
    [sessaoId],
    opts,
  );
  const total = Number(row?.total || 0);
  const pendentes = Number(row?.pendentes || 0);
  return { completa: total > 0 && pendentes === 0, total, pendentes, ausentes: pendentes };
}

/**
 * Avança a sessão automaticamente para a etapa de determinado papel.
 * Deve ser chamado dentro de uma transação existente (recebe `transaction`).
 */
export async function avancarEtapaTx(sessaoId, papelDestino, { transaction: t, user = null, motivo = null, meta = {} } = {}) {
  const opts = { transaction: t };
  const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], opts);
  if (!s) return { alterou: false };
  if (s.situacao !== 'em_andamento') return { alterou: false };
  const etapas = await q('SELECT * FROM sessao_etapas WHERE sessao_id = $1 ORDER BY ordem', [sessaoId], opts);
  const papeis = resolverEtapasPorPapel(etapas);
  const alvo = papeis[papelDestino];
  if (!alvo) return { alterou: false, motivo: 'ETAPA_NAO_CONFIGURADA' };
  const atual = etapas.find((e) => e.chave === s.etapa_atual_chave)
    || etapas.find((e) => e.status === 'atual')
    || null;
  if (atual && atual.id === alvo.id) return { alterou: false, chave: alvo.chave, nome: alvo.nome };
  if (atual && Number(alvo.ordem) < Number(atual.ordem)) return { alterou: false };

  const agora = new Date().toISOString();
  await exec(
    `UPDATE sessao_etapas
        SET status = 'concluida', concluida_em = COALESCE(concluida_em, $2)
      WHERE sessao_id = $1 AND ordem < $3 AND status <> 'concluida'`,
    [sessaoId, agora, alvo.ordem],
    opts,
  );
  await exec(
    `UPDATE sessao_etapas
        SET status = 'atual', iniciada_em = COALESCE(iniciada_em, $2), concluida_em = NULL,
            responsavel_usuario_id = COALESCE(responsavel_usuario_id, $3)
      WHERE id = $1`,
    [alvo.id, agora, user?.id || null],
    opts,
  );
  await exec('UPDATE sessoes SET etapa_atual_chave = $2 WHERE id = $1', [sessaoId, alvo.chave], opts);
  await q(
    `INSERT INTO sessao_eventos (sessao_id, tipo, descricao, dados, usuario_id)
     VALUES ($1,'etapa',$2,$3::jsonb,$4) RETURNING id`,
    [
      sessaoId,
      `Etapa alterada automaticamente para: ${alvo.nome}.`,
      JSON.stringify({ chave: alvo.chave, nome: alvo.nome, ordem: alvo.ordem, automatico: true, motivo: motivo || null }),
      user?.id || null,
    ],
    opts,
  );
  await auditar(
    {
      usuario: user,
      acao: 'sessao.etapa_alterada',
      modulo: 'sessoes',
      entidade: 'sessao',
      entidadeId: sessaoId,
      sessaoId,
      descricao: `Etapa da sessão alterada automaticamente para "${alvo.nome}".`,
      dados: { chave: alvo.chave, ordem: alvo.ordem, anterior: s.etapa_atual_chave, automatico: true, motivo: motivo || null },
      ip: meta.ip || null,
      userAgent: meta.userAgent || null,
    },
    opts,
  );
  return { alterou: true, chave: alvo.chave, nome: alvo.nome, anterior: s.etapa_atual_chave };
}

export function emitirEtapaAlterada(sessaoId, resultado) {
  if (!resultado?.alterou) return;
  emitirSessao(sessaoId, 'etapa:alterada', {
    sessaoId,
    chave: resultado.chave,
    nome: resultado.nome,
    automatico: true,
  });
  emitirSessao(sessaoId, 'sessao:atualizada', { sessaoId });
}

/**
 * Verifica, dentro de uma transação, se a presença de todos os participantes
 * (presente, justificado ou licenciado) foi concluída e avança Abertura → Ordem do Dia.
 */
export async function aoCompletarPresencasTx(sessaoId, { transaction: t, user = null, meta = {} } = {}) {
  const opts = { transaction: t };
  const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], opts);
  if (!s || s.situacao !== 'em_andamento') return { alterou: false };
  const { etapas } = await obterContextoEtapas(sessaoId, opts);
  if (papelDaEtapaAtual(s, etapas) !== PAPEIS_ETAPA.ABERTURA) return { alterou: false };
  const p = await presencaCompleta(sessaoId, opts);
  if (!p.completa) return { alterou: false };
  return avancarEtapaTx(sessaoId, PAPEIS_ETAPA.ORDEM_DO_DIA, {
    transaction: t,
    user,
    motivo: 'Presença de todos os parlamentares registrada.',
    meta,
  });
}

/**
 * Após o encerramento de uma votação (ou desempate), avança Ordem do Dia → Encerramento
 * quando não restam outras votações preparadas/abertas ou empates pendentes na sessão.
 */
export async function aoConcluirVotacaoTx(sessaoId, { transaction: t, user = null, votacaoId = null, meta = {} } = {}) {
  const opts = { transaction: t };
  const s = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [sessaoId], opts);
  if (!s || s.situacao !== 'em_andamento') return { alterou: false };
  const { etapas } = await obterContextoEtapas(sessaoId, opts);
  if (papelDaEtapaAtual(s, etapas) !== PAPEIS_ETAPA.ORDEM_DO_DIA) return { alterou: false };
  const restantes = await q1(
    `SELECT
       (SELECT count(*)::int FROM votacoes
         WHERE sessao_id = $1 AND status IN ('preparada','aberta') AND ($2::uuid IS NULL OR id <> $2::uuid)) AS votacoes_pendentes,
       (SELECT count(*)::int FROM votacoes v
          JOIN votacao_resultados r ON r.votacao_id = v.id
         WHERE v.sessao_id = $1 AND r.resultado = 'empate' AND r.desempate_voto IS NULL) AS empates_pendentes`,
    [sessaoId, votacaoId],
    opts,
  );
  if (Number(restantes?.votacoes_pendentes || 0) > 0 || Number(restantes?.empates_pendentes || 0) > 0) {
    return { alterou: false };
  }
  return avancarEtapaTx(sessaoId, PAPEIS_ETAPA.ENCERRAMENTO, {
    transaction: t,
    user,
    motivo: 'Votação concluída.',
    meta,
  });
}
