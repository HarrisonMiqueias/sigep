import { q, q1, exec, sequelize } from '../config/database.js';
import env from '../config/env.js';
import { conflict, forbidden, notFound, badRequest } from '../utils/errors.js';
import { uuid, paraInt } from '../utils/helpers.js';
import { sha256Hex, jsonCanonico } from '../utils/crypto.js';
import { logger } from '../config/logger.js';
import { auditar } from './auditoria.service.js';
import { obterConfig } from './config.service.js';
import { calcularQuorumSessao } from './quorum.service.js';
import { emitirSessao } from '../realtime/events.js';
import { calcularResultadoVotacao, validarRegrasVotacao } from './votacao.calculo.js';
import {
  PAPEIS_ETAPA, obterPapelEtapaSessao, presencaCompleta, aoConcluirVotacaoTx, emitirEtapaAlterada,
} from './etapa.service.js';

export const VOTOS_VALIDOS = ['sim', 'nao', 'abstencao'];
export const MODALIDADES = ['nominal', 'simbolica'];

let intervaloMotor = null;
let tickEmExecucao = false;

const iso = (d) => new Date(d).toISOString();
const ms = (d) => (d ? new Date(d).getTime() : 0);

/* =========================================================================
 * REGRAS
 * ========================================================================= */

export function normalizarRegras(entrada = {}, cfg = {}) {
  const r = {
    tipo_maioria: entrada.tipoMaioria ?? entrada.tipo_maioria ?? cfg.tipo_maioria_padrao ?? 'simples',
    base_calculo:
      entrada.baseCalculo ?? entrada.base_calculo ?? cfg.base_calculo_padrao ?? 'membros_legislatura',
    fracao_numerador: entrada.fracaoNumerador ?? entrada.fracao_numerador ?? null,
    fracao_denominador: entrada.fracaoDenominador ?? entrada.fracao_denominador ?? null,
    votos_minimos: entrada.votosMinimos ?? entrada.votos_minimos ?? null,
    permitir_abstencao: entrada.permitirAbstencao ?? entrada.permitir_abstencao ?? cfg.permitir_abstencao_padrao ?? true,
    permitir_presidente: entrada.permitirPresidente ?? entrada.permitir_presidente ?? cfg.permitir_presidente_padrao ?? true,
    quorum_presenca: entrada.quorumPresenca ?? entrada.quorum_presenca ?? null,
    desempate: entrada.desempate ?? cfg.desempate_padrao ?? 'rejeicao',
    descricao: entrada.descricao ?? null,
  };
  if (r.tipo_maioria === 'qualificada') {
    if (r.fracao_numerador == null) r.fracao_numerador = 2;
    if (r.fracao_denominador == null) r.fracao_denominador = 3;
  }
  if (r.tipo_maioria !== 'qualificada') {
    r.fracao_numerador = null;
    r.fracao_denominador = null;
  }
  if (r.tipo_maioria !== 'quorum_especifico') r.votos_minimos = null;
  if (r.quorum_presenca === false || r.quorum_presenca === '') r.quorum_presenca = null;
  else if (r.quorum_presenca != null) r.quorum_presenca = paraInt(r.quorum_presenca);
  return r;
}

export function validarRegras(r) {
  const erros = validarRegrasVotacao({
    tipoMaioria: r.tipo_maioria,
    baseCalculo: r.base_calculo,
    fracaoNumerador: r.fracao_numerador,
    fracaoDenominador: r.fracao_denominador,
    votosMinimos: r.votos_minimos,
    desempate: r.desempate,
  });
  if (r.quorum_presenca != null && (!Number.isInteger(r.quorum_presenca) || r.quorum_presenca < 1)) {
    erros.push('O quórum de presença específico deve ser um inteiro positivo.');
  }
  if (r.permitir_abstencao === false && r.tipo_maioria === 'simples') {
    // Permitido: apenas restringe o voto de abstenção.
  }
  if (erros.length) throw badRequest('REGRAS_VOTACAO_INVALIDAS', erros[0], erros);
  return r;
}

/* =========================================================================
 * CONSULTAS
 * ========================================================================= */

export async function obterContagem(votacao, opts = {}) {
  if (votacao.modalidade === 'simbolica') return { sim: 0, nao: 0, abstencao: 0, totalVotos: 0 };
  const tabela = votacao.secreta ? 'votos_sigilosos' : 'votacao_votos';
  const rows = await q(
    `SELECT voto, count(*)::int AS total FROM ${tabela} WHERE votacao_id = $1 GROUP BY voto`,
    [votacao.id],
    opts,
  );
  const c = { sim: 0, nao: 0, abstencao: 0 };
  for (const r of rows) c[r.voto] = Number(r.total);
  return { ...c, totalVotos: c.sim + c.nao + c.abstencao };
}

async function contarParticipantes(votacaoId, opts = {}) {
  const r = await q1(
    `SELECT count(*) FILTER (WHERE situacao = 'apto')::int AS aptos,
            count(*) FILTER (WHERE situacao = 'impedido')::int AS impedidos,
            count(*) FILTER (WHERE situacao = 'ausente')::int AS ausentes,
            count(*) FILTER (WHERE situacao = 'suspenso')::int AS suspensos,
            count(*) FILTER (WHERE votou_em IS NOT NULL)::int AS votaram,
            count(*)::int AS total
       FROM votacao_participantes WHERE votacao_id = $1`,
    [votacaoId],
    opts,
  );
  return r;
}

export async function obterVotacao(id, opts = {}) {
  const votacao = await q1(
    `SELECT v.*, ts.nome AS tipo_sessao_nome, ts.sigla AS tipo_sessao_sigla,
            u.nome AS criado_por_nome, ua.nome AS aberta_por_nome, ue.nome AS encerrada_por_nome,
            vo.titulo AS origem_titulo, vo.turno AS origem_turno
       FROM votacoes v
       JOIN sessoes s ON s.id = v.sessao_id
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       LEFT JOIN usuarios u ON u.id = v.criado_por
       LEFT JOIN usuarios ua ON ua.id = v.aberta_por
       LEFT JOIN usuarios ue ON ue.id = v.encerrada_por
       LEFT JOIN votacoes vo ON vo.id = v.votacao_origem_id
      WHERE v.id = $1 AND s.excluido_em IS NULL`,
    [id],
    opts,
  );
  if (!votacao) return null;

  const [regras, materias, participantes, contagem, resultado, eventos] = await Promise.all([
    q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [id], opts),
    q(
      `SELECT vm.materia_id, vm.pauta_item_id, vm.ordem,
              m.numero, m.ano, m.ementa, m.situacao AS materia_situacao,
              tm.nome AS tipo_nome, tm.sigla AS tipo_sigla,
              pi.ordem AS pauta_ordem, pi.status AS pauta_item_status, pi.etapa AS pauta_etapa
         FROM votacao_materias vm
         JOIN materias m ON m.id = vm.materia_id
         JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
         LEFT JOIN pauta_itens pi ON pi.id = vm.pauta_item_id
        WHERE vm.votacao_id = $1
        ORDER BY vm.ordem`,
      [id],
      opts,
    ),
    q(
      `SELECT vp.id, vp.vereador_id, vp.situacao, vp.motivo, vp.votou_em, vp.criado_em,
              v.nome_parlamentar, v.nome_completo, v.foto_url,
              sp.partido_sigla, sp.partido_nome, sp.partido_cor, sp.numero_partido, sp.vaga_numero
         FROM votacao_participantes vp
         JOIN vereadores v ON v.id = vp.vereador_id
         LEFT JOIN sessao_participantes sp ON sp.sessao_id = $2 AND sp.vereador_id = vp.vereador_id
        WHERE vp.votacao_id = $1
        ORDER BY sp.vaga_numero NULLS LAST, v.nome_parlamentar`,
      [id, votacao.sessao_id],
      opts,
    ),
    obterContagem(votacao, opts),
    q1('SELECT * FROM votacao_resultados WHERE votacao_id = $1', [id], opts),
    q('SELECT id, tipo, dados, usuario_id, criado_em FROM votacao_eventos WHERE votacao_id = $1 ORDER BY id DESC LIMIT 100', [id], opts),
  ]);

  let votos = null;
  if (votacao.modalidade === 'nominal' && !votacao.secreta && (votacao.status === 'aberta' || votacao.status === 'encerrada')) {
    votos = await q(
      `SELECT vv.vereador_id, vv.voto, vv.registrado_em, v.nome_parlamentar,
              sp.partido_sigla, sp.partido_cor, sp.vaga_numero
         FROM votacao_votos vv
         JOIN vereadores v ON v.id = vv.vereador_id
         LEFT JOIN sessao_participantes sp ON sp.sessao_id = $2 AND sp.vereador_id = vv.vereador_id
        WHERE vv.votacao_id = $1
        ORDER BY vv.registrado_em`,
      [id, votacao.sessao_id],
      opts,
    );
  }

  const totais = {
    totalAptos: Number(participantes.filter((p) => p.situacao === 'apto').length),
    impedidos: Number(participantes.filter((p) => p.situacao === 'impedido').length),
    ausentes: Number(participantes.filter((p) => p.situacao === 'ausente' || p.situacao === 'suspenso').length),
    totalMembros: Number(votacao.total_membros_snapshot || 0),
  };

  return {
    ...votacao,
    regras,
    materias,
    participantes,
    votos,
    contagem,
    totais,
    resultado,
    eventos,
    servidorEm: new Date().toISOString(),
  };
}

export async function listarVotacoesSessao(sessaoId, opts = {}) {
  const votacoes = await q(
    `SELECT v.*,
            (SELECT json_agg(json_build_object('materiaId', vm.materia_id, 'pautaItemId', vm.pauta_item_id,
                       'numero', m.numero, 'ano', m.ano, 'tipoSigla', tm.sigla, 'ementa', m.ementa,
                       'materiaSituacao', m.situacao) ORDER BY vm.ordem)
               FROM votacao_materias vm JOIN materias m ON m.id = vm.materia_id
               JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
              WHERE vm.votacao_id = v.id) AS materias,
            r.resultado, r.sim, r.nao, r.abstencao, r.total_votos, r.desempate_voto,
            rg.tipo_maioria, rg.base_calculo, rg.desempate, rg.permitir_abstencao, rg.quorum_presenca,
            (SELECT count(*)::int FROM votacao_participantes vp WHERE vp.votacao_id = v.id) AS total_participantes,
            (SELECT count(*)::int FROM votacao_participantes vp WHERE vp.votacao_id = v.id AND vp.situacao = 'apto') AS total_aptos,
            (SELECT count(*)::int FROM votacao_participantes vp WHERE vp.votacao_id = v.id AND vp.votou_em IS NOT NULL) AS total_votaram,
            (SELECT count(*)::int FROM votacao_participantes vp WHERE vp.votacao_id = v.id AND vp.situacao = 'impedido') AS total_impedidos
       FROM votacoes v
       LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
       LEFT JOIN votacao_regras rg ON rg.votacao_id = v.id
      WHERE v.sessao_id = $1
      ORDER BY v.criado_em DESC`,
    [sessaoId],
    opts,
  );
  return votacoes;
}

/* =========================================================================
 * PREPARAÇÃO
 * ========================================================================= */

function montarTitulo(titulo, materias) {
  if (titulo && String(titulo).trim()) return String(titulo).trim().slice(0, 240);
  if (!materias.length) return 'Votação';
  const primeira = materias[0];
  const base = `${primeira.tipo_sigla} ${primeira.numero}/${primeira.ano}`;
  return materias.length > 1 ? `${base} e outras ${materias.length - 1} matéria(s)` : base;
}

export async function prepararVotacao(dados, user, meta = {}) {
  const cfg = await obterConfig('votacao');
  const modalidade = dados.modalidade || 'nominal';
  if (!MODALIDADES.includes(modalidade)) throw badRequest('MODALIDADE_INVALIDA', 'Modalidade de votação inválida.');
  const secreta = Boolean(dados.secreta);
  if (modalidade === 'simbolica' && secreta) throw badRequest('SIMBOLICA_NAO_SECRETA', 'Votação simbólica não pode ser secreta.');
  const turno = paraInt(dados.turno, 1) || 1;
  if (![1, 2].includes(turno)) throw badRequest('TURNO_INVALIDO', 'O turno deve ser 1 ou 2.');
  if (turno === 2 && !dados.votacaoOrigemId) throw badRequest('ORIGEM_OBRIGATORIA', 'Informe a votação de 1º turno para o 2º turno.');
  const regras = validarRegras(normalizarRegras(dados.regras || {}, cfg));

  const itens = Array.isArray(dados.materias) ? dados.materias : [];
  if (!itens.length) throw badRequest('MATERIAS_OBRIGATORIAS', 'Selecione ao menos uma matéria para a votação.');

  const criada = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [dados.sessaoId], opts);
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao !== 'em_andamento') {
      throw conflict('SESSAO_NAO_HABILITADA', 'A votação só pode ser preparada com a sessão em andamento.', {
        situacao: sessao.situacao,
      });
    }
    const presenca = await presencaCompleta(sessao.id, opts);
    if (!presenca.completa) {
      throw conflict(
        'PRESENCA_INCOMPLETA',
        'Registre a presença ou justifique a ausência de todos os parlamentares antes de preparar a votação.',
        { pendentes: presenca.pendentes, total: presenca.total },
      );
    }
    const contextoEtapa = await obterPapelEtapaSessao(sessao.id, opts);
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ORDEM_DO_DIA) {
      throw conflict(
        'ETAPA_NAO_HABILITADA',
        'A votação só pode ser preparada na etapa Ordem do Dia, após a conclusão do registro de presenças.',
        { etapaAtual: contextoEtapa.papel },
      );
    }

    if (turno === 2) {
      const origem = await q1('SELECT * FROM votacoes WHERE id = $1 AND sessao_id = $2', [dados.votacaoOrigemId, sessao.id], opts);
      if (!origem) throw notFound('VOTACAO_ORIGEM_NAO_ENCONTRADA', 'Votação de 1º turno não encontrada nesta sessão.');
      if (origem.turno !== 1) throw conflict('ORIGEM_INVALIDA', 'A votação de origem deve ser de 1º turno.');
      if (origem.status !== 'encerrada') throw conflict('ORIGEM_NAO_ENCERRADA', 'A votação de 1º turno ainda não foi encerrada.');
    }

    const pauta = await q1('SELECT * FROM pautas WHERE sessao_id = $1', [sessao.id], opts);
    const materiasResolvidas = [];
    for (let i = 0; i < itens.length; i++) {
      const item = itens[i];
      const materiaId = item.materiaId || item.materia_id;
      if (!materiaId) throw badRequest('MATERIA_OBRIGATORIA', 'Cada item da votação deve informar a matéria.');
      if (materiasResolvidas.some((m) => m.materiaId === materiaId)) throw conflict('MATERIA_DUPLICADA', 'A mesma matéria não pode aparecer duas vezes na votação.');
      const materia = await q1(
        `SELECT m.id, m.numero, m.ano, m.ementa, m.situacao, tm.sigla AS tipo_sigla
           FROM materias m JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
          WHERE m.id = $1 AND m.excluido_em IS NULL`,
        [materiaId],
        opts,
      );
      if (!materia) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria informada não encontrada.');
      let pautaItemId = item.pautaItemId || item.pauta_item_id || null;
      const pautaItem = pauta
        ? await q1('SELECT * FROM pauta_itens WHERE pauta_id = $1 AND materia_id = $2', [pauta.id, materiaId], opts)
        : null;
      if (pautaItemId) {
        if (!pautaItem || pautaItem.id !== pautaItemId) throw conflict('PAUTA_ITEM_INVALIDO', 'O item de pauta não pertence à pauta desta sessão ou não corresponde à matéria.');
      } else if (pautaItem) {
        pautaItemId = pautaItem.id;
      }
      materiasResolvidas.push({ materiaId, pautaItemId, ordem: i, ...materia });
    }

    const id = uuid();
    const titulo = montarTitulo(dados.titulo, materiasResolvidas);
    const duracao = dados.duracaoSeg == null || dados.duracaoSeg === '' ? null : paraInt(dados.duracaoSeg);
    if (duracao != null && (duracao < 5 || duracao > 7200)) throw badRequest('DURACAO_INVALIDA', 'A duração da votação deve estar entre 5 e 7200 segundos.');

    await q(
      `INSERT INTO votacoes
         (id, sessao_id, titulo, modalidade, secreta, em_bloco, turno, votacao_origem_id, status, duracao_seg, criado_por, observacao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'preparada',$9,$10,$11) RETURNING id`,
      [id, sessao.id, titulo, modalidade, secreta, Boolean(dados.emBloco), turno, dados.votacaoOrigemId || null, duracao, user?.id || null, dados.observacao || null],
      opts,
    );
    await q(
      `INSERT INTO votacao_regras
         (votacao_id, tipo_maioria, base_calculo, fracao_numerador, fracao_denominador, votos_minimos,
          permitir_abstencao, quorum_presenca, permitir_presidente, desempate, descricao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [id, regras.tipo_maioria, regras.base_calculo, regras.fracao_numerador, regras.fracao_denominador, regras.votos_minimos,
        regras.permitir_abstencao, regras.quorum_presenca, regras.permitir_presidente, regras.desempate, regras.descricao],
      opts,
    );
    for (const m of materiasResolvidas) {
      await exec(
        `INSERT INTO votacao_materias (votacao_id, materia_id, pauta_item_id, ordem) VALUES ($1,$2,$3,$4)`,
        [id, m.materiaId, m.pautaItemId || null, m.ordem],
        opts,
      );
    }

    // Snapshot inicial de participantes conforme presença efetiva na sessão
    await exec(
      `INSERT INTO votacao_participantes (votacao_id, vereador_id, situacao)
       SELECT $1, sp.vereador_id,
              CASE WHEN sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL) THEN 'apto' ELSE 'ausente' END
         FROM sessao_presencas sp WHERE sp.sessao_id = $2`,
      [id, sessao.id],
      opts,
    );

    const impedimentos = Array.isArray(dados.impedimentos) ? dados.impedimentos : [];
    for (const imp of impedimentos) {
      const motivo = String(imp.motivo || '').trim();
      if (motivo.length < 5) throw badRequest('MOTIVO_OBRIGATORIO', 'Informe o motivo do impedimento (mínimo 5 caracteres).');
      const r = await q1(
        `UPDATE votacao_participantes SET situacao = 'impedido', motivo = $3
          WHERE votacao_id = $1 AND vereador_id = $2 AND situacao = 'apto' RETURNING id`,
        [id, imp.vereadorId, motivo],
        opts,
      );
      if (!r) throw conflict('IMPEDIMENTO_INVALIDO', 'Só é possível impedir parlamentar presente (apto) na votação.');
    }

    await q(
      `INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,'preparada',$2::jsonb,$3) RETURNING id`,
      [id, JSON.stringify({ modalidade, secreta, turno, emBloco: Boolean(dados.emBloco), materias: materiasResolvidas.map((m) => m.materiaId), regras }), user?.id || null],
      opts,
    );
    await auditar(
      {
        usuario: user,
        acao: 'votacao.preparada',
        modulo: 'votacoes',
        entidade: 'votacao',
        entidadeId: id,
        sessaoId: sessao.id,
        descricao: `Votação preparada: ${titulo}.`,
        dados: { modalidade, secreta, emBloco: Boolean(dados.emBloco), turno, materias: materiasResolvidas.map((m) => m.materiaId), regras, duracaoSeg: duracao },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      opts,
    );
    return { id, sessaoId: sessao.id };
  });

  emitirSessao(criada.sessaoId, 'votacoes:atualizada', { sessaoId: criada.sessaoId, votacaoId: criada.id, acao: 'preparada' });
  return obterVotacao(criada.id);
}

export async function atualizarPreparacao(id, dados, user, meta = {}) {
  const sessaoId = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (v.status !== 'preparada') throw conflict('VOTACAO_NAO_PREPARADA', 'Somente votações em preparação podem ser alteradas.');
    const modalidade = dados.modalidade ?? v.modalidade;
    const secreta = dados.secreta ?? v.secreta;
    if (!MODALIDADES.includes(modalidade)) throw badRequest('MODALIDADE_INVALIDA', 'Modalidade inválida.');
    if (modalidade === 'simbolica' && secreta) throw badRequest('SIMBOLICA_NAO_SECRETA', 'Votação simbólica não pode ser secreta.');
    const cfg = await obterConfig('votacao', opts);
    const atuais = await q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [id], opts);
    const regras = validarRegras(normalizarRegras({ ...atuais, ...(dados.regras || {}) }, cfg));
    const duracao = dados.duracaoSeg === undefined ? v.duracao_seg : dados.duracaoSeg === null || dados.duracaoSeg === '' ? null : paraInt(dados.duracaoSeg);
    if (duracao != null && (duracao < 5 || duracao > 7200)) throw badRequest('DURACAO_INVALIDA', 'A duração deve estar entre 5 e 7200 segundos.');
    const titulo = dados.titulo && String(dados.titulo).trim() ? String(dados.titulo).trim().slice(0, 240) : v.titulo;
    await exec(
      `UPDATE votacoes SET titulo = $2, modalidade = $3, secreta = $4, em_bloco = $5, duracao_seg = $6, observacao = $7 WHERE id = $1`,
      [id, titulo, modalidade, Boolean(secreta), dados.emBloco ?? v.em_bloco, duracao, dados.observacao ?? v.observacao],
      opts,
    );
    await exec(
      `UPDATE votacao_regras SET tipo_maioria=$2, base_calculo=$3, fracao_numerador=$4, fracao_denominador=$5,
              votos_minimos=$6, permitir_abstencao=$7, quorum_presenca=$8, permitir_presidente=$9, desempate=$10, descricao=$11
        WHERE votacao_id = $1`,
      [id, regras.tipo_maioria, regras.base_calculo, regras.fracao_numerador, regras.fracao_denominador, regras.votos_minimos,
        regras.permitir_abstencao, regras.quorum_presenca, regras.permitir_presidente, regras.desempate, regras.descricao],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'votacao.preparacao_alterada', modulo: 'votacoes', entidade: 'votacao', entidadeId: id, sessaoId: v.sessao_id,
        descricao: 'Preparação da votação alterada.', dados: { modalidade, secreta, duracaoSeg: duracao, regras }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return v.sessao_id;
  });
  emitirSessao(sessaoId, 'votacoes:atualizada', { sessaoId, votacaoId: id, acao: 'atualizada' });
  return obterVotacao(id);
}

/* =========================================================================
 * IMPEDIMENTOS
 * ========================================================================= */

export async function alterarImpedimento(votacaoId, { vereadorId, impedido, motivo }, user, meta = {}) {
  const just = String(motivo || '').trim();
  const sessaoId = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [votacaoId], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (!['preparada', 'aberta'].includes(v.status)) throw conflict('VOTACAO_ENCERRADA', 'A votação já foi encerrada.');
    const p = await q1('SELECT * FROM votacao_participantes WHERE votacao_id = $1 AND vereador_id = $2 FOR UPDATE', [votacaoId, vereadorId], opts);
    if (!p) throw notFound('PARTICIPANTE_NAO_ENCONTRADO', 'Parlamentar não integra esta votação.');
    if (impedido) {
      if (p.votou_em) throw conflict('PARLAMENTAR_JA_VOTOU', 'O parlamentar já registrou voto nesta votação.');
      if (p.situacao !== 'apto') throw conflict('IMPEDIMENTO_INVALIDO', 'Somente parlamentar apto pode ser declarado impedido.');
      if (just.length < 5) throw badRequest('MOTIVO_OBRIGATORIO', 'Informe o motivo do impedimento (mínimo 5 caracteres).');
      await exec(`UPDATE votacao_participantes SET situacao = 'impedido', motivo = $3 WHERE votacao_id = $1 AND vereador_id = $2`, [votacaoId, vereadorId, just], opts);
    } else {
      if (p.situacao !== 'impedido') throw conflict('SEM_IMPEDIMENTO', 'O parlamentar não está impedido.');
      const presenca = await q1('SELECT * FROM sessao_presencas WHERE sessao_id = $1 AND vereador_id = $2', [v.sessao_id, vereadorId], opts);
      const presente = presenca && presenca.status === 'presente' && (presenca.saida_em === null || presenca.retorno_em !== null);
      await exec(`UPDATE votacao_participantes SET situacao = $3, motivo = NULL WHERE votacao_id = $1 AND vereador_id = $2`, [votacaoId, vereadorId, presente ? 'apto' : 'ausente'], opts);
    }
    await q(
      `INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,$2,$3::jsonb,$4) RETURNING id`,
      [votacaoId, impedido ? 'impedimento_registrado' : 'impedimento_liberado', JSON.stringify({ vereadorId, motivo: impedido ? just : null }), user?.id || null],
      opts,
    );
    await auditar(
      { usuario: user, acao: impedido ? 'votacao.impedimento' : 'votacao.impedimento_liberado', modulo: 'votacoes', entidade: 'votacao_participante',
        entidadeId: p.id, sessaoId: v.sessao_id, descricao: impedido ? 'Impedimento registrado em votação.' : 'Impedimento liberado em votação.',
        dados: { votacaoId, vereadorId, motivo: impedido ? just : null }, justificativa: impedido ? just : null, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return v.sessao_id;
  });
  emitirSessao(sessaoId, 'votacoes:atualizada', { sessaoId, votacaoId, acao: 'impedimento' });
  return obterVotacao(votacaoId);
}

/* =========================================================================
 * ABERTURA
 * ========================================================================= */

export async function abrirVotacao(id, user, meta = {}) {
  const aberta = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (v.status === 'aberta') throw conflict('VOTACAO_JA_ABERTA', 'A votação já está aberta.');
    if (v.status !== 'preparada') throw conflict('VOTACAO_NAO_PREPARADA', 'Somente votações preparadas podem ser abertas.');
    const sessao = await q1('SELECT * FROM sessoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [v.sessao_id], opts);
    if (!sessao) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
    if (sessao.situacao !== 'em_andamento') {
      throw conflict('SESSAO_NAO_ABERTA', 'A votação só pode ser aberta com a sessão em andamento.', { situacao: sessao.situacao });
    }
    const contextoEtapa = await obterPapelEtapaSessao(sessao.id, opts);
    if (contextoEtapa.papel !== PAPEIS_ETAPA.ORDEM_DO_DIA) {
      throw conflict('ETAPA_NAO_HABILITADA', 'A votação só pode ser aberta na etapa Ordem do Dia.', { etapaAtual: contextoEtapa.papel });
    }
    const outra = await q1(`SELECT id, titulo FROM votacoes WHERE sessao_id = $1 AND status = 'aberta' LIMIT 1`, [sessao.id], opts);
    if (outra) throw conflict('VOTACAO_EM_CURSO', 'Já existe uma votação aberta nesta sessão. Encerre-a antes de abrir outra.', { votacaoId: outra.id });

    const quorum = await calcularQuorumSessao(sessao.id, opts);
    if (!quorum.quorumDeliberacao.atingido) {
      throw conflict('SEM_QUORUM_DELIBERACAO', `Não há quórum de deliberação para abrir a votação. ${quorum.situacaoDeliberacao}.`, { quorum });
    }
    const regras = await q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [id], opts);
    if (regras?.quorum_presenca && quorum.presentes < regras.quorum_presenca) {
      throw conflict('SEM_QUORUM_ESPECIFICO', `Esta votação exige ao menos ${regras.quorum_presenca} parlamentares presentes (presentes: ${quorum.presentes}).`, { quorum });
    }

    // Atualiza o snapshot de participantes conforme a presença efetiva no momento da abertura
    await exec(
      `UPDATE votacao_participantes vp
          SET situacao = CASE
                WHEN EXISTS (SELECT 1 FROM sessao_presencas sp WHERE sp.sessao_id = $2 AND sp.vereador_id = vp.vereador_id
                              AND sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL))
                  THEN CASE WHEN vp.situacao = 'impedido' THEN 'impedido' ELSE 'apto' END
                ELSE 'ausente' END
        WHERE vp.votacao_id = $1`,
      [id, sessao.id],
      opts,
    );
    const total = await q1(
      `SELECT count(*) FILTER (WHERE situacao = 'apto')::int AS aptos,
              count(*) FILTER (WHERE situacao = 'impedido')::int AS impedidos
         FROM votacao_participantes WHERE votacao_id = $1`,
      [id],
      opts,
    );
    if (Number(total.aptos) < 1) throw conflict('SEM_APTOS', 'Não há parlamentares aptos a votar (todos ausentes ou impedidos).');

    const agora = new Date();
    const encerraEm = v.duracao_seg ? new Date(agora.getTime() + Number(v.duracao_seg) * 1000) : null;
    await exec(
      `UPDATE votacoes SET status = 'aberta', aberta_em = $2, aberta_por = $3, encerra_em = $4,
              quorum_presente_abertura = $5, total_membros_snapshot = $6
        WHERE id = $1`,
      [id, agora.toISOString(), user?.id || null, encerraEm ? encerraEm.toISOString() : null, quorum.presentes, quorum.totalMembros],
      opts,
    );
    await exec(
      `UPDATE pauta_itens pi SET status = 'em_votacao'
         FROM pautas p, votacao_materias vm
        WHERE pi.pauta_id = p.id AND p.sessao_id = $2 AND vm.votacao_id = $1 AND vm.pauta_item_id = pi.id`,
      [id, sessao.id],
      opts,
    );
    await exec(
      `UPDATE materias m SET situacao = 'em_votacao' FROM votacao_materias vm WHERE vm.votacao_id = $1 AND vm.materia_id = m.id`,
      [id],
      opts,
    );
    await q(
      `INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,'aberta',$2::jsonb,$3) RETURNING id`,
      [id, JSON.stringify({ encerraEm: encerraEm ? encerraEm.toISOString() : null, duracaoSeg: v.duracao_seg || null, quorumPresente: quorum.presentes, totalMembros: quorum.totalMembros, aptos: total.aptos, impedidos: total.impedidos }), user?.id || null],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'votacao.aberta', modulo: 'votacoes', entidade: 'votacao', entidadeId: id, sessaoId: sessao.id,
        descricao: `Votação aberta: ${v.titulo}.`,
        dados: { modalidade: v.modalidade, secreta: v.secreta, turno: v.turno, duracaoSeg: v.duracao_seg || null, aptos: total.aptos, impedidos: total.impedidos, quorumPresente: quorum.presentes },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return { sessaoId: sessao.id, encerraEm: encerraEm ? encerraEm.toISOString() : null, titulo: v.titulo, modalidade: v.modalidade, secreta: v.secreta };
  });

  emitirSessao(aberta.sessaoId, 'votacao:aberta', {
    sessaoId: aberta.sessaoId, votacaoId: id, titulo: aberta.titulo, modalidade: aberta.modalidade, secreta: aberta.secreta,
    encerraEm: aberta.encerraEm, servidorEm: new Date().toISOString(),
  });
  emitirSessao(aberta.sessaoId, 'votacoes:atualizada', { sessaoId: aberta.sessaoId, votacaoId: id, acao: 'aberta' });
  return obterVotacao(id);
}

/* =========================================================================
 * VOTOS (tablet)
 * ========================================================================= */

export async function registrarVoto({ votacaoId, voto, votoNormalizado }, user, meta = {}) {
  const escolha = voto ?? votoNormalizado;
  if (!VOTOS_VALIDOS.includes(escolha)) throw badRequest('VOTO_INVALIDO', 'Voto inválido. Utilize sim, nao ou abstencao.');
  if (!user?.vereadorId) {
    throw forbidden('VOTO_SOMENTE_PARLAMENTAR', 'O voto só pode ser registrado por um parlamentar autenticado.');
  }

  const pre = await q1('SELECT * FROM votacoes WHERE id = $1', [votacaoId]);
  if (!pre) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
  if (pre.status === 'encerrada' && pre.modalidade !== 'simbolica') {
    const p = await q1('SELECT votou_em FROM votacao_participantes WHERE votacao_id = $1 AND vereador_id = $2', [votacaoId, user.vereadorId]);
    if (p?.votou_em) {
      if (pre.secreta) {
        throw conflict('VOTO_JA_REGISTRADO', 'Seu voto já foi registrado nesta votação.', { votoSecreto: true });
      }
      const existente = await q1('SELECT voto FROM votacao_votos WHERE votacao_id = $1 AND vereador_id = $2', [votacaoId, user.vereadorId]);
      if (existente) {
        if (existente.voto === escolha) {
          return { ok: true, voto: escolha, jaRegistrado: true, votacaoId, votacaoEncerrada: false };
        }
        throw conflict('VOTO_JA_REGISTRADO', 'Você já registrou seu voto nesta votação com outra opção.');
      }
    }
  }
  if (pre.status !== 'aberta') throw conflict('VOTACAO_NAO_ABERTA', 'A votação não está aberta para receber votos.', { status: pre.status });
  if (pre.modalidade === 'simbolica') {
    throw conflict(
      'VOTACAO_SIMBOLICA_SEM_VOTO',
      'Votação simbólica não recebe votos individuais: o resultado é declarado pela presidência.',
    );
  }
  if (pre.encerra_em && new Date(pre.encerra_em).getTime() <= Date.now()) {
    await encerrarVotacao(votacaoId, null, { sistema: true, motivo: 'tempo_esgotado' }).catch((e) => logger.error('Falha ao encerrar votação expirada', { erro: e.message }));
    throw conflict('VOTACAO_ENCERRADA', 'O tempo da votação se esgotou.');
  }

  const resultado = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [votacaoId], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (v.status !== 'aberta') throw conflict('VOTACAO_NAO_ABERTA', 'A votação não está aberta para receber votos.');
    if (v.encerra_em && new Date(v.encerra_em).getTime() <= Date.now()) throw conflict('VOTACAO_ENCERRADA', 'O tempo da votação se esgotou.');

    const regras = await q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [votacaoId], opts);
    if (regras && regras.permitir_abstencao === false && escolha === 'abstencao') {
      throw conflict('ABSTENCAO_NAO_PERMITIDA', 'A abstenção não é permitida nas regras desta votação.');
    }

    const p = await q1('SELECT * FROM votacao_participantes WHERE votacao_id = $1 AND vereador_id = $2 FOR UPDATE', [votacaoId, user.vereadorId], opts);
    if (!p) throw forbidden('NAO_PARTICIPANTE', 'Você não integra a lista de votantes desta votação.');
    if (p.situacao === 'impedido') throw forbidden('VOTANTE_IMPEDIDO', `Seu voto está impedido nesta votação.${p.motivo ? ` Motivo: ${p.motivo}` : ''}`);
    if (p.situacao === 'suspenso') throw forbidden('VOTANTE_SUSPENSO', 'Seu direito de voto está suspenso nesta votação.');
    if (p.situacao !== 'apto') throw forbidden('VOTANTE_AUSENTE', 'Você não está registrado como presente/apto nesta votação. Registre sua presença e aguarde a atualização.');

    if (!v.secreta) {
      const existente = await q1('SELECT voto FROM votacao_votos WHERE votacao_id = $1 AND vereador_id = $2', [votacaoId, user.vereadorId], opts);
      if (existente) {
        if (existente.voto === escolha) return { jaRegistrado: true, voto: escolha, sessaoId: v.sessao_id, votacao: v };
        throw conflict('VOTO_JA_REGISTRADO', 'Você já registrou seu voto nesta votação com outra opção.');
      }
    } else if (p.votou_em) {
      throw conflict('VOTO_JA_REGISTRADO', 'Seu voto já foi registrado nesta votação.', { votoSecreto: true });
    }

    const agora = new Date();
    if (v.secreta) {
      await q('INSERT INTO votos_sigilosos (id, votacao_id, voto) VALUES ($1,$2,$3) RETURNING id', [uuid(), votacaoId, escolha], opts);
    } else {
      await q(
        `INSERT INTO votacao_votos (id, votacao_id, vereador_id, voto, ip, sessao_autenticacao_id, registrado_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [uuid(), votacaoId, user.vereadorId, escolha, meta.ip || null, user.sessaoId || null, agora.toISOString()],
        opts,
      );
    }
    await exec('UPDATE votacao_participantes SET votou_em = $3 WHERE votacao_id = $1 AND vereador_id = $2', [votacaoId, user.vereadorId, agora.toISOString()], opts);
    await q(
      `INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,$2,$3::jsonb,$4) RETURNING id`,
      [votacaoId, v.secreta ? 'voto_registrado' : 'voto', v.secreta ? '{}' : JSON.stringify({ vereadorId: user.vereadorId, voto: escolha }), v.secreta ? null : user.id],
      opts,
    );
    await auditar(
      {
        usuario: user,
        acao: v.secreta ? 'votacao.voto_secreto' : 'votacao.voto',
        modulo: 'votacoes',
        entidade: 'votacao',
        entidadeId: votacaoId,
        sessaoId: v.sessao_id,
        descricao: v.secreta ? 'Voto secreto registrado (escolha não auditada).' : 'Voto registrado.',
        dados: v.secreta ? { modalidade: 'nominal', secreta: true } : { vereadorId: user.vereadorId, voto: escolha, modalidade: v.modalidade },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      opts,
    );
    const progresso = await q1(
      `SELECT count(*) FILTER (WHERE situacao = 'apto')::int AS aptos,
              count(*) FILTER (WHERE situacao = 'apto' AND votou_em IS NOT NULL)::int AS votaram
         FROM votacao_participantes WHERE votacao_id = $1`,
      [votacaoId],
      opts,
    );
    const deveEncerrar = Number(progresso.aptos) > 0 && Number(progresso.votaram) >= Number(progresso.aptos);
    return { jaRegistrado: false, voto: escolha, sessaoId: v.sessao_id, votacao: v, deveEncerrar };
  });

  if (!resultado.jaRegistrado) {
    const contagem = await obterContagem(resultado.votacao);
    const publico = !resultado.votacao.secreta;
    emitirSessao(resultado.sessaoId, 'votacao:voto', {
      sessaoId: resultado.sessaoId,
      votacaoId,
      modalidade: resultado.votacao.modalidade,
      secreta: resultado.votacao.secreta,
      totalVotos: contagem.totalVotos,
      // Em votação aberta (nominal pública) divulgamos a escolha; em secreta, apenas a contagem.
      contagem: resultado.votacao.modalidade === 'nominal' ? (publico ? contagem : { totalVotos: contagem.totalVotos }) : null,
      ...(resultado.votacao.modalidade === 'nominal' && publico ? { vereadorId: user.vereadorId, voto: resultado.voto } : {}),
    });
    emitirSessao(resultado.sessaoId, 'votacoes:atualizada', { sessaoId: resultado.sessaoId, votacaoId, acao: 'voto' });
    if (resultado.deveEncerrar) {
      try {
        await encerrarVotacao(votacaoId, null, { sistema: true, motivo: 'todos_votaram' }, meta);
      } catch (e) {
        if (e?.codigo !== 'VOTACAO_NAO_ABERTA' && e?.codigo !== 'VOTACAO_NAO_ENCONTRADA') {
          logger.error('Falha ao encerrar votação automaticamente após o último voto', { erro: e.message, votacaoId });
        }
      }
    }
  }
  return {
    ok: true,
    voto: resultado.voto,
    jaRegistrado: resultado.jaRegistrado,
    votacaoId,
    votacaoEncerrada: Boolean(resultado.deveEncerrar),
  };
}

/* =========================================================================
 * ENCERRAMENTO / RESULTADO
 * ========================================================================= */

async function finalizarMaterias(t, sessaoId, votacaoId, resultado, user, { manterEmVotacao = false } = {}) {
  const opts = { transaction: t };
  const materias = await q('SELECT materia_id, pauta_item_id FROM votacao_materias WHERE votacao_id = $1', [votacaoId], opts);
  const situacaoMateria = manterEmVotacao ? 'em_votacao' : resultado;
  for (const m of materias) {
    if (m.pauta_item_id) {
      await exec(
        `UPDATE pauta_itens SET status = $2 WHERE id = $1`,
        [m.pauta_item_id, manterEmVotacao ? 'em_votacao' : 'votada'],
        opts,
      );
    }
    await exec('UPDATE materias SET situacao = $2 WHERE id = $1', [m.materia_id, situacaoMateria], opts);
    await q(
      `INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, sessao_id, votacao_id, usuario_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [
        m.materia_id,
        situacaoMateria,
        manterEmVotacao
          ? 'Votação encerrada em empate; aguardando voto de desempate do Presidente.'
          : `Votação eletrônica encerrada — resultado: ${resultado === 'aprovada' ? 'APROVADA' : 'REJEITADA'}.`,
        sessaoId,
        votacaoId,
        user?.id || null,
      ],
      opts,
    );
  }
  return materias;
}

export async function encerrarVotacao(id, user, { sistema = false, motivo = null, resultadoManual = null } = {}, meta = {}) {
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (v.status === 'encerrada' && sistema) return { jaEncerrada: true, sessaoId: v.sessao_id };
    if (v.status !== 'aberta') throw conflict('VOTACAO_NAO_ABERTA', 'Somente votações abertas podem ser encerradas.', { status: v.status });

    const regras = await q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [id], opts);
    const contagem = await obterContagem(v, opts);
    const partes = await contarParticipantes(id, opts);
    const quorum = await calcularQuorumSessao(v.sessao_id, opts);
    const totalMembros = Number(v.total_membros_snapshot || quorum.totalMembros || 0);
    const totalAptos = Number(partes.aptos || 0);
    const impedidos = Number(partes.impedidos || 0);
    const ausentes = Number(partes.ausentes || 0) + Number(partes.suspensos || 0);

    let resultado, minimo = null, baseValor = null, criterio;
    let manual = v.resultado_manual;
    if (v.modalidade === 'simbolica') {
      manual = resultadoManual ?? manual;
      if (!['aprovada', 'rejeitada'].includes(manual)) {
        throw conflict('RESULTADO_MANUAL_OBRIGATORIO', 'Em votação simbólica, informe o resultado declarado pela presidência (aprovada ou rejeitada).');
      }
      const calc = calcularResultadoVotacao({ modalidade: 'simbolica', resultadoManual: manual, regras, contagem, totais: {} });
      resultado = calc.resultado;
      criterio = calc.criterio;
    } else {
      const calc = calcularResultadoVotacao({
        modalidade: 'nominal',
        regras,
        contagem,
        totais: { totalMembros, totalAptos, impedidos },
      });
      resultado = calc.resultado;
      minimo = calc.minimo;
      baseValor = calc.baseValor;
      criterio = calc.criterio;
      if (resultado === 'pendente') {
        resultado = 'rejeitada';
        criterio = 'Não houve votos válidos (SIM/NÃO); a proposição não alcançou aprovação. ' + criterio;
      }
    }

    const agora = new Date();
    const desempatePendente = resultado === 'empate';
    const dadosHash = {
      votacao_id: id,
      resultado,
      sim: contagem.sim,
      nao: contagem.nao,
      abstencao: contagem.abstencao,
      ausentes,
      impedidos,
      total_votos: contagem.totalVotos,
      total_aptos: totalAptos,
      total_membros: totalMembros,
      quorum_exigido: Number(quorum.quorumDeliberacao.minimo || 0),
      quorum_presente: Number(quorum.presentes || 0),
      tipo_maioria: regras?.tipo_maioria || null,
      base_calculo: regras?.base_calculo || null,
      base_valor: baseValor,
      minimo_votos: minimo,
      criterio,
      calculado_em: agora.toISOString(),
    };
    const hash = sha256Hex(jsonCanonico(dadosHash));
    await q(
      `INSERT INTO votacao_resultados
         (id, votacao_id, resultado, sim, nao, abstencao, ausentes, impedidos, total_votos, total_aptos, total_membros,
          quorum_exigido, quorum_presente, tipo_maioria, base_calculo, base_valor, minimo_votos, criterio, calculado_em, calculado_por, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [uuid(), id, resultado, contagem.sim, contagem.nao, contagem.abstencao, ausentes, impedidos, contagem.totalVotos, totalAptos, totalMembros,
        dadosHash.quorum_exigido, dadosHash.quorum_presente, dadosHash.tipo_maioria, dadosHash.base_calculo, baseValor, minimo, criterio, agora.toISOString(), user?.id || null, hash],
      opts,
    );
    await exec(
      `UPDATE votacoes SET status = 'encerrada', encerrada_em = $2, encerrada_por = $3, encerra_em = COALESCE(encerra_em, $2), resultado_manual = $4 WHERE id = $1`,
      [id, agora.toISOString(), user?.id || null, v.modalidade === 'simbolica' ? manual : v.resultado_manual],
      opts,
    );

    await finalizarMaterias(t, v.sessao_id, id, resultado, user, { manterEmVotacao: desempatePendente });

    await q(
      `INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,'encerrada',$2::jsonb,$3) RETURNING id`,
      [id, JSON.stringify({ resultado, sim: contagem.sim, nao: contagem.nao, abstencao: contagem.abstencao, totalVotos: contagem.totalVotos, sistema, motivo: motivo || null, desempatePendente }), user?.id || null],
      opts,
    );
    await auditar(
      {
        usuario: sistema ? { nome: 'Sistema (automático)' } : user,
        usuarioNome: sistema ? 'Sistema (automático)' : undefined,
        acao: 'votacao.encerrada',
        modulo: 'votacoes',
        entidade: 'votacao',
        entidadeId: id,
        sessaoId: v.sessao_id,
        descricao: `Votação encerrada (${resultado === 'empate' ? 'empate — aguardando desempate' : resultado}).`,
        dados: { resultado, sim: contagem.sim, nao: contagem.nao, abstencao: contagem.abstencao, totalVotos: contagem.totalVotos, modalidade: v.modalidade, secreta: v.secreta, turno: v.turno, sistema, motivo: motivo || null, hashResultado: hash },
        ip: meta.ip,
        userAgent: meta.userAgent,
      },
      opts,
    );
    const transicao = desempatePendente
      ? { alterou: false }
      : await aoConcluirVotacaoTx(v.sessao_id, { transaction: t, user, votacaoId: id, meta });
    return { jaEncerrada: false, sessaoId: v.sessao_id, resultado, contagem, modalidade: v.modalidade, secreta: v.secreta, desempatePendente, titulo: v.titulo, transicao };
  });

  if (!res.jaEncerrada) {
    emitirSessao(res.sessaoId, 'votacao:encerrada', {
      sessaoId: res.sessaoId, votacaoId: id, resultado: res.resultado, contagem: res.contagem,
      modalidade: res.modalidade, secreta: res.secreta, desempatePendente: res.desempatePendente, titulo: res.titulo,
      motivo: motivo || (sistema ? 'tempo_esgotado' : null),
      servidorEm: new Date().toISOString(),
    });
    emitirSessao(res.sessaoId, 'votacoes:atualizada', { sessaoId: res.sessaoId, votacaoId: id, acao: 'encerrada' });
    emitirEtapaAlterada(res.sessaoId, res.transicao);
  }
  return res.jaEncerrada ? { ok: true, jaEncerrada: true } : obterVotacao(id);
}

export async function cancelarVotacao(id, { motivo = null } = {}, user, meta = {}) {
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (!['preparada', 'aberta'].includes(v.status)) throw conflict('VOTACAO_NAO_CANCELAVEL', 'Somente votações preparadas ou abertas podem ser canceladas.');
    const partes = await contarParticipantes(id, opts);
    if (v.status === 'aberta' && Number(partes.votaram) > 0) {
      throw conflict('VOTACAO_POSSUI_VOTOS', 'A votação já possui votos registrados e não pode ser cancelada.');
    }
    const agora = new Date();
    await exec(`UPDATE votacoes SET status = 'cancelada', encerrada_em = $2, encerrada_por = $3 WHERE id = $1`, [id, agora.toISOString(), user?.id || null], opts);
    await exec(
      `UPDATE pauta_itens pi SET status = 'pendente' FROM pautas p, votacao_materias vm
        WHERE pi.pauta_id = p.id AND p.sessao_id = $2 AND vm.votacao_id = $1 AND vm.pauta_item_id = pi.id AND pi.status = 'em_votacao'`,
      [id, v.sessao_id],
      opts,
    );
    await exec(
      `UPDATE materias m SET situacao = 'aguardando_votacao' FROM votacao_materias vm
        WHERE vm.votacao_id = $1 AND vm.materia_id = m.id AND m.situacao = 'em_votacao'`,
      [id],
      opts,
    );
    await q(`INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,'cancelada',$2::jsonb,$3) RETURNING id`, [
      id, JSON.stringify({ motivo: motivo || null }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'votacao.cancelada', modulo: 'votacoes', entidade: 'votacao', entidadeId: id, sessaoId: v.sessao_id,
        descricao: 'Votação cancelada sem votos.', dados: { motivo: motivo || null, statusAnterior: v.status, titulo: v.titulo }, justificativa: motivo || null, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    const transicao = await aoConcluirVotacaoTx(v.sessao_id, { transaction: t, user, votacaoId: id, meta });
    return { sessaoId: v.sessao_id, transicao };
  });
  emitirSessao(res.sessaoId, 'votacao:cancelada', { sessaoId: res.sessaoId, votacaoId: id });
  emitirSessao(res.sessaoId, 'votacoes:atualizada', { sessaoId: res.sessaoId, votacaoId: id, acao: 'cancelada' });
  emitirEtapaAlterada(res.sessaoId, res.transicao);
  return obterVotacao(id);
}

export async function registrarDesempate(id, { voto }, user, meta = {}) {
  if (!['sim', 'nao'].includes(voto)) throw badRequest('VOTO_INVALIDO', 'O voto de desempate deve ser sim ou nao.');
  const res = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM votacoes WHERE id = $1 FOR UPDATE', [id], opts);
    if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
    if (v.status !== 'encerrada') throw conflict('VOTACAO_NAO_ENCERRADA', 'A votação precisa estar encerrada para o desempate.');
    const regras = await q1('SELECT * FROM votacao_regras WHERE votacao_id = $1', [id], opts);
    if (regras?.desempate !== 'presidente') throw conflict('SEM_DESEMPATE_PRESIDENTE', 'As regras desta votação não preveem voto de desempate pelo Presidente.');
    const r = await q1('SELECT * FROM votacao_resultados WHERE votacao_id = $1 FOR UPDATE', [id], opts);
    if (!r) throw notFound('RESULTADO_NAO_ENCONTRADO', 'Resultado da votação não encontrado.');
    if (r.resultado !== 'empate' || r.desempate_voto) throw conflict('SEM_EMPATE_PENDENTE', 'Não há empate pendente de desempate nesta votação.');
    const agora = new Date();
    const novo = voto === 'sim' ? 'aprovada' : 'rejeitada';
    await exec(
      `UPDATE votacao_resultados SET resultado = $2, desempate_voto = $3, desempate_por = $4, desempate_em = $5 WHERE votacao_id = $1`,
      [id, novo, voto, user?.id || null, agora.toISOString()],
      opts,
    );
    await finalizarMaterias(t, v.sessao_id, id, novo, user, { manterEmVotacao: false });
    await q(`INSERT INTO votacao_eventos (votacao_id, tipo, dados, usuario_id) VALUES ($1,'desempate',$2::jsonb,$3) RETURNING id`, [
      id, JSON.stringify({ voto, resultado: novo }), user?.id || null,
    ], opts);
    await auditar(
      { usuario: user, acao: 'votacao.desempate', modulo: 'votacoes', entidade: 'votacao', entidadeId: id, sessaoId: v.sessao_id,
        descricao: `Voto de desempate proferido pelo Presidente: ${voto.toUpperCase()} — resultado ${novo}.`,
        dados: { votacaoId: id, votoDesempate: voto, resultadoNovo: novo, empate: { sim: r.sim, nao: r.nao } }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    const transicao = await aoConcluirVotacaoTx(v.sessao_id, { transaction: t, user, votacaoId: id, meta });
    return { sessaoId: v.sessao_id, transicao };
  });
  emitirSessao(res.sessaoId, 'votacao:desempate', { sessaoId: res.sessaoId, votacaoId: id, resultado: voto === 'sim' ? 'aprovada' : 'rejeitada', voto });
  emitirSessao(res.sessaoId, 'votacoes:atualizada', { sessaoId: res.sessaoId, votacaoId: id, acao: 'desempate' });
  emitirEtapaAlterada(res.sessaoId, res.transicao);
  return obterVotacao(id);
}

/* =========================================================================
 * MOTOR DE TEMPO DAS VOTAÇÕES
 * ========================================================================= */

export async function executarTickVotacoes() {
  if (tickEmExecucao) return;
  tickEmExecucao = true;
  try {
    const agora = new Date();
    const expiradas = await q(`SELECT id FROM votacoes WHERE status = 'aberta' AND encerra_em IS NOT NULL AND encerra_em <= $1`, [agora.toISOString()]);
    for (const v of expiradas) {
      await encerrarVotacao(v.id, null, { sistema: true, motivo: 'tempo_esgotado' }).catch((e) =>
        logger.error('Falha ao encerrar votação automaticamente', { erro: e.message, votacaoId: v.id }),
      );
    }
    const abertas = await q(`SELECT id, sessao_id, encerra_em FROM votacoes WHERE status = 'aberta'`);
    for (const v of abertas) {
      if (!v.encerra_em) continue;
      emitirSessao(v.sessao_id, 'votacao:tempo', {
        sessaoId: v.sessao_id, votacaoId: v.id, restanteMs: Math.max(0, ms(v.encerra_em) - Date.now()),
        encerraEm: iso(v.encerra_em), servidorEm: new Date().toISOString(),
      });
    }
  } catch (e) {
    logger.error('Erro no motor de votações', { erro: e.message });
  } finally {
    tickEmExecucao = false;
  }
}

export function iniciarMotorVotacoes() {
  if (intervaloMotor) return;
  intervaloMotor = setInterval(() => {
    executarTickVotacoes().catch(() => {});
  }, 1000);
  if (typeof intervaloMotor.unref === 'function') intervaloMotor.unref();
  setTimeout(() => executarTickVotacoes().catch(() => {}), 150).unref?.();
}

export function pararMotorVotacoes() {
  if (intervaloMotor) {
    clearInterval(intervaloMotor);
    intervaloMotor = null;
  }
}

export { sha256Hex, uuid, env };
