import { q, q1 } from '../config/database.js';
import env from '../config/env.js';
import { notFound } from '../utils/errors.js';
import { obterPainelConfig, obterConfig } from './config.service.js';
import { calcularQuorumSessao, listarPresencasSessao } from './quorum.service.js';
import { obterPautaSessao } from './materia.service.js';
import { obterVotacao, listarVotacoesSessao } from './votacao.service.js';
import { montarEstadoDiscursos } from './discurso.service.js';

/**
 * Derivação da tela do telão no backend:
 *   votação aberta > resultado recente (janela configurável) > discurso em curso > etapa/pauta
 * O operador pode forçar uma tela em `sessoes.tela_telao` (diferente de 'auto').
 */
export function derivarTela({ telaForcada, votacaoAberta, resultadoRecente, discursoAtivo, etapaChave, pautaPublicada }) {
  if (telaForcada && telaForcada !== 'auto') return telaForcada;
  if (votacaoAberta) return 'votacao';
  if (resultadoRecente) return 'resultado';
  if (discursoAtivo) return 'discurso';
  const chave = String(etapaChave || '').toLowerCase();
  if (pautaPublicada && ['ordem_do_dia', 'deliberacao', 'ordem-do-dia'].includes(chave)) return 'pauta';
  return 'sessao';
}

const iso = (d) => (d ? new Date(d).toISOString() : null);

function normalizarResultado(r) {
  if (!r) return null;
  return {
    resultado: r.resultado,
    sim: Number(r.sim),
    nao: Number(r.nao),
    abstencao: Number(r.abstencao),
    ausentes: Number(r.ausentes),
    impedidos: Number(r.impedidos),
    totalVotos: Number(r.total_votos),
    totalAptos: Number(r.total_aptos),
    totalMembros: Number(r.total_membros),
    quorumExigido: Number(r.quorum_exigido),
    quorumPresente: Number(r.quorum_presente),
    tipoMaioria: r.tipo_maioria,
    baseCalculo: r.base_calculo,
    baseValor: r.base_valor == null ? null : Number(r.base_valor),
    minimoVotos: r.minimo_votos == null ? null : Number(r.minimo_votos),
    criterio: r.criterio,
    calculadoEm: r.calculado_em,
    desempateVoto: r.desempate_voto || null,
    desempateEm: r.desempate_em || null,
    hash: r.hash,
  };
}

/** Dados públicos de uma votação (nunca expõe escolha de votação secreta). */
function votacaoPublica(v, { incluirVotosNominais = true } = {}) {
  if (!v) return null;
  const materias = (v.materias || []).map((m) => ({
    materiaId: m.materiaId || m.materia_id,
    pautaItemId: m.pautaItemId || m.pauta_item_id || null,
    numero: m.numero,
    ano: m.ano,
    tipoSigla: m.tipoSigla || m.tipo_sigla,
    ementa: m.ementa,
  }));
  const out = {
    id: v.id,
    sessaoId: v.sessao_id,
    titulo: v.titulo,
    modalidade: v.modalidade,
    secreta: Boolean(v.secreta),
    emBloco: Boolean(v.em_bloco),
    turno: v.turno,
    votacaoOrigemId: v.votacao_origem_id || null,
    status: v.status,
    abertaEm: v.aberta_em,
    encerraEm: v.encerra_em,
    encerradaEm: v.encerrada_em,
    duracaoSeg: v.duracao_seg || null,
    materias,
  };
  if (v.modalidade === 'simbolica') {
    out.resultadoManual = v.status === 'encerrada' ? v.resultado_manual || null : null;
  }
  return out;
}

function votosNominaisPublicos(votos) {
  return (votos || []).map((v) => ({
    vereadorId: v.vereador_id || v.vereadorId,
    nomeParlamentar: v.nome_parlamentar || v.nomeParlamentar,
    partidoSigla: v.partido_sigla || v.partidoSigla || null,
    partidoCor: v.partido_cor || v.partidoCor || null,
    voto: v.voto,
    registradoEm: v.registrado_em || v.registradoEm || null,
  }));
}

/**
 * Estado público consolidado de uma sessão. Usado pelo telão, portal e
 * assinantes da sala pública (`publico:sessao:{id}`), somente com dados públicos.
 */
export async function montarPainelPublico(sessaoId) {
  const sessao = await q1(
    `SELECT s.id, s.numero, s.ano, s.titulo, s.data, s.horario_previsto, s.local, s.situacao,
            s.etapa_atual_chave, s.inicio_em, s.encerramento_em, s.encerramento_observacao, s.suspensa_em, s.suspensao_motivo,
            s.tela_telao, s.observacoes,
            ts.nome AS tipo_nome, ts.sigla AS tipo_sigla,
            l.numero AS legislatura_numero, l.ano_inicio, l.ano_fim,
            v.nome_parlamentar AS presidente_nome, v.foto_url AS presidente_foto_url
       FROM sessoes s
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       JOIN legislaturas l ON l.id = s.legislatura_id
       LEFT JOIN vereadores v ON v.id = s.presidente_id
      WHERE s.id = $1 AND s.excluido_em IS NULL`,
    [sessaoId],
  );
  if (!sessao) return null;

  const [config, quorum, presencas, pauta, votacoes, discursos, ocorrencias, etapas] = await Promise.all([
    obterPainelConfig(),
    calcularQuorumSessao(sessaoId),
    listarPresencasSessao(sessaoId),
    obterPautaSessao(sessaoId),
    listarVotacoesSessao(sessaoId),
    montarEstadoDiscursos(sessaoId),
    q(
      `SELECT id, tipo, descricao, criado_em FROM sessao_ocorrencias
        WHERE sessao_id = $1 AND visivel_publico = true ORDER BY criado_em DESC LIMIT 20`,
      [sessaoId],
    ),
    q('SELECT id, chave, nome, ordem, status, iniciada_em, concluida_em FROM sessao_etapas WHERE sessao_id = $1 ORDER BY ordem', [sessaoId]),
  ]);

  const agora = Date.now();
  const abertas = votacoes.filter((v) => v.status === 'aberta');
  const votacaoAberta = abertas[0] || null;
  const encerradas = votacoes
    .filter((v) => v.status === 'encerrada' && v.encerrada_em)
    .sort((a, b) => new Date(b.encerrada_em) - new Date(a.encerrada_em));
  const ultimaEncerrada = encerradas[0] || null;
  const janelaResultadoMs = Number(config.tempo_exibicao_resultado_seg || 30) * 1000;
  const resultadoRecente =
    !votacaoAberta &&
    ultimaEncerrada &&
    config.telas_automaticas &&
    agora - new Date(ultimaEncerrada.encerrada_em).getTime() <= janelaResultadoMs
      ? ultimaEncerrada
      : null;
  const discursoAtivo = discursos.atual || null;

  const tela = derivarTela({
    telaForcada: sessao.tela_telao,
    votacaoAberta: Boolean(votacaoAberta),
    resultadoRecente: Boolean(resultadoRecente),
    discursoAtivo: Boolean(discursoAtivo),
    etapaChave: sessao.etapa_atual_chave,
    pautaPublicada: Boolean(pauta && pauta.status === 'publicada'),
  });

  // Votação em exibição: aberta ou a última encerrada (a tela decide como exibir)
  const votacaoFoco = votacaoAberta || ultimaEncerrada || null;
  let votacao = null;
  if (votacaoFoco) {
    const completa = await obterVotacao(votacaoFoco.id);
    votacao = votacaoPublica(completa);
    const publicaNominal = completa.modalidade === 'nominal' && !completa.secreta;
    // Contagem: em nominal pública expõe SIM/NÃO/ABSTENÇÕES; em secreta apenas totais agregados sem identidade
    const contagem = completa.contagem || { sim: 0, nao: 0, abstencao: 0, totalVotos: 0 };
    if (completa.status === 'aberta' && completa.modalidade === 'nominal') {
      votacao.contagem = completa.secreta
        ? { totalVotos: contagem.totalVotos }
        : { sim: contagem.sim, nao: contagem.nao, abstencao: contagem.abstencao, totalVotos: contagem.totalVotos };
      votacao.totais = {
        totalAptos: completa.totais.totalAptos,
        impedidos: completa.totais.impedidos,
        ausentes: completa.totais.ausentes,
        totalMembros: completa.totais.totalMembros,
        votaram: contagem.totalVotos,
      };
      if (publicaNominal) votacao.votos = votosNominaisPublicos(completa.votos);
    } else if (completa.status === 'encerrada') {
      votacao.resultado = normalizarResultado(completa.resultado);
      votacao.contagem = {
        sim: contagem.sim,
        nao: contagem.nao,
        abstencao: contagem.abstencao,
        totalVotos: contagem.totalVotos,
      };
      if (publicaNominal) votacao.votos = votosNominaisPublicos(completa.votos);
    } else {
      // preparada: nada sigiloso
      votacao.contagem = null;
    }
    if (completa.modalidade === 'simbolica' && completa.status === 'encerrada' && completa.resultado) {
      votacao.resultado = { ...(votacao.resultado || {}), resultado: completa.resultado.resultado || completa.resultado_manual };
    }
  }

  const parlamentares = presencas.map((p) => {
    let status = p.status;
    if (p.status === 'presente' && p.saida_em && !p.retorno_em) status = 'ausente_temporario';
    return {
      vereadorId: p.vereador_id,
      nomeParlamentar: p.nome_exibicao || p.nome_parlamentar,
      nomeCompleto: p.nome_completo,
      fotoUrl: p.foto_url,
      partidoSigla: p.partido_sigla,
      partidoNome: p.partido_nome,
      partidoCor: p.partido_cor,
      vagaNumero: p.vaga_numero,
      status,
      presenteEfetivo: Boolean(p.presente_efetivo),
    };
  });

  const resultadoPorMateria = new Map();
  for (const v of votacoes || []) {
    if (v.status !== 'encerrada' || !v.resultado) continue;
    for (const m of v.materias || []) {
      const chave = m.pautaItemId || m.pauta_item_id || m.materiaId || m.materia_id;
      if (chave && !resultadoPorMateria.has(String(chave))) {
        resultadoPorMateria.set(String(chave), v.resultado);
      }
      const materiaId = m.materiaId || m.materia_id;
      if (materiaId && !resultadoPorMateria.has(`materia:${materiaId}`)) {
        resultadoPorMateria.set(`materia:${materiaId}`, v.resultado);
      }
    }
  }

  return {
    sessao: {
      id: sessao.id,
      numero: sessao.numero,
      ano: sessao.ano,
      titulo: sessao.titulo,
      tipoNome: sessao.tipo_nome,
      tipoSigla: sessao.tipo_sigla,
      data: sessao.data,
      horarioPrevisto: sessao.horario_previsto,
      local: sessao.local,
      situacao: sessao.situacao,
      etapaAtualChave: sessao.etapa_atual_chave,
      inicioEm: sessao.inicio_em,
      encerramentoEm: sessao.encerramento_em,
      encerramentoObservacao: sessao.encerramento_observacao || null,
      suspensaEm: sessao.suspensa_em,
      suspensaoMotivo: sessao.suspensao_motivo,
      legislaturaNumero: sessao.legislatura_numero,
      presidenteNome: sessao.presidente_nome,
      presidenteFotoUrl: sessao.presidente_foto_url,
    },
    configuracao: config,
    etapas: etapas.map((e) => ({ id: e.id, chave: e.chave, nome: e.nome, ordem: e.ordem, status: e.status })),
    parlamentares,
    quorum: {
      totalMembros: quorum.totalMembros,
      presentes: quorum.presentes,
      ausentes: quorum.ausentes,
      saidasTemporarias: quorum.saidasTemporarias,
      justificados: quorum.justificados,
      licenciados: quorum.licenciados,
      totalParticipantes: quorum.totalParticipantes,
      quorumAbertura: { minimo: quorum.quorumAbertura.minimo, atingido: quorum.quorumAbertura.atingido, descricao: quorum.quorumAbertura.descricao },
      quorumDeliberacao: { minimo: quorum.quorumDeliberacao.minimo, atingido: quorum.quorumDeliberacao.atingido, descricao: quorum.quorumDeliberacao.descricao },
      situacaoAbertura: quorum.situacaoAbertura,
      situacaoDeliberacao: quorum.situacaoDeliberacao,
    },
    pauta:
      pauta && pauta.status === 'publicada'
        ? {
            id: pauta.id,
            titulo: pauta.titulo,
            status: pauta.status,
            publicadaEm: pauta.publicada_em,
            itens: pauta.itens.map((i) => ({
              id: i.id,
              ordem: i.ordem,
              etapa: i.etapa,
              status: i.status,
              materiaId: i.materia_id,
              numero: i.numero,
              ano: i.ano,
              tipoSigla: i.tipo_sigla,
              tipoNome: i.tipo_nome,
              ementa: i.ementa,
              autores: i.autores,
              materiaSituacao: i.materia_situacao,
              resultadoVotacao: resultadoPorMateria.get(String(i.id))
                || resultadoPorMateria.get(`materia:${i.materia_id}`)
                || null,
            })),
          }
        : null,
    votacao,
    discurso: discursos.atual
      ? {
          id: discursos.atual.id,
          vereadorId: discursos.atual.vereador_id,
          nomeParlamentar: discursos.atual.nome_parlamentar,
          fotoUrl: discursos.atual.foto_url,
          partidoSigla: discursos.atual.partido_sigla,
          partidoCor: discursos.atual.partido_cor,
          tipoNome: discursos.atual.tipo_nome,
          tempoTotalSeg: discursos.atual.tempo_total_seg,
          restanteMs: discursos.atual.restante_ms,
          emAndamento: discursos.atual.em_andamento,
          emAparte: discursos.atual.em_aparte,
          aparteAtivo: discursos.aparteAtivo
            ? {
                id: discursos.aparteAtivo.id,
                nomeParlamentar: discursos.aparteAtivo.nome_parlamentar,
                partidoSigla: discursos.aparteAtivo.partido_sigla,
                tempoSeg: discursos.aparteAtivo.tempo_seg,
                restanteMs: discursos.aparteAtivo.restante_ms,
              }
            : null,
          proximos: (discursos.proximos || []).slice(0, 8).map((p) => ({
            id: p.id,
            ordem: p.ordem,
            nomeParlamentar: p.nome_parlamentar,
            partidoSigla: p.partido_sigla,
            tipoNome: p.tipo_nome,
            tempoSeg: p.tempo_seg,
          })),
          alertasSeg: discursos.alertasSeg,
        }
      : null,
    ocorrencias: ocorrencias.map((o) => ({ id: o.id, tipo: o.tipo, descricao: o.descricao, criadoEm: o.criado_em })),
    tela,
    telaForcada: sessao.tela_telao,
    telaMotivo: {
      votacaoAberta: Boolean(votacaoAberta),
      resultadoRecente: Boolean(resultadoRecente),
      resultadoExibicaoAte: resultadoRecente
        ? iso(new Date(new Date(ultimaEncerrada.encerrada_em).getTime() + janelaResultadoMs))
        : null,
      discursoAtivo: Boolean(discursoAtivo),
      janelaResultadoSeg: config.tempo_exibicao_resultado_seg,
    },
    servidorEm: new Date().toISOString(),
    geradoEm: new Date().toISOString(),
  };
}

/** Retorna o painel público ou lança 404. */
export async function obterPainelPublico(sessaoId) {
  const painel = await montarPainelPublico(sessaoId);
  if (!painel) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  return painel;
}

/** Configuração e dados públicos para o portal (sem exigir autenticação). */
export async function obterPortalHome() {
  const [painelCfg, instituicao, cfgSistema, sessoes, aoVivo] = await Promise.all([
    obterPainelConfig(),
    obterConfig('instituicao'),
    obterConfig('sistema'),
    q(
      `SELECT s.id, s.numero, s.ano, s.titulo, s.data, s.horario_previsto, s.local, s.situacao,
              ts.nome AS tipo_nome, ts.sigla AS tipo_sigla,
              (SELECT count(*)::int FROM pauta_itens pi JOIN pautas p ON p.id = pi.pauta_id WHERE p.sessao_id = s.id AND p.status = 'publicada') AS total_itens_pauta,
              EXISTS (SELECT 1 FROM pautas p WHERE p.sessao_id = s.id AND p.status = 'publicada') AS pauta_publicada
         FROM sessoes s JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
        WHERE s.excluido_em IS NULL AND s.situacao NOT IN ('cancelada')
        ORDER BY (s.situacao IN ('em_andamento','suspensa')) DESC, s.data DESC, s.horario_previsto DESC
        LIMIT 30`,
    ),
    q1(
      `SELECT s.id FROM sessoes s
        WHERE s.excluido_em IS NULL AND s.situacao IN ('em_andamento','suspensa')
        ORDER BY s.inicio_em DESC NULLS LAST LIMIT 1`,
    ),
  ]);

  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: env.timezone }).format(new Date());
  const mapear = (s) => ({
    id: s.id,
    numero: s.numero,
    ano: s.ano,
    titulo: s.titulo,
    data: s.data,
    horarioPrevisto: s.horario_previsto,
    local: s.local,
    situacao: s.situacao,
    tipoNome: s.tipo_nome,
    tipoSigla: s.tipo_sigla,
    pautaPublicada: Boolean(s.pauta_publicada),
    totalItensPauta: Number(s.total_itens_pauta || 0),
  });
  return {
    instituicao: {
      nome: instituicao.nome || painelCfg.nome_institucional,
      sigla: instituicao.sigla || '',
      municipio: instituicao.municipio || '',
      uf: instituicao.uf || '',
      brasaoUrl: painelCfg.brasao_url,
      logoUrl: painelCfg.logo_url,
      corPrimaria: painelCfg.cor_primaria,
      corSecundaria: painelCfg.cor_secundaria,
      corFundo: painelCfg.cor_fundo,
      corDestaque: painelCfg.cor_destaque,
      modoDemonstracao: Boolean(cfgSistema.modo_demonstracao),
    },
    sessaoAoVivoId: aoVivo?.id || null,
    sessoes: sessoes.map(mapear),
    proximas: sessoes.filter((s) => ['agendada', 'em_preparacao'].includes(s.situacao) && String(s.data) >= hoje).slice(0, 10).map(mapear),
    realizadas: sessoes.filter((s) => s.situacao === 'encerrada').slice(0, 10).map(mapear),
    servidorEm: new Date().toISOString(),
  };
}

/** Resumo do dashboard administrativo. */
export async function obterDashboard() {
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: env.timezone }).format(new Date());
  const ano = Number(hoje.slice(0, 4));
  const [vereadores, sessoes, materias, votacoes, proximas, ultimasVotacoes, porPartido, porSituacaoMateria] =
    await Promise.all([
      q1(
        `SELECT count(*) FILTER (WHERE situacao = 'ativo')::int AS ativos,
                count(*) FILTER (WHERE situacao = 'licenciado')::int AS licenciados,
                count(*) FILTER (WHERE situacao = 'afastado')::int AS afastados,
                count(*)::int AS total
           FROM vereadores WHERE excluido_em IS NULL`,
      ),
      q1(
        `SELECT count(*) FILTER (WHERE situacao = 'agendada')::int AS agendadas,
                count(*) FILTER (WHERE situacao = 'em_andamento')::int AS em_andamento,
                count(*) FILTER (WHERE situacao = 'suspensa')::int AS suspensas,
                count(*) FILTER (WHERE situacao = 'encerrada' AND ano = $1)::int AS encerradas_ano,
                count(*) FILTER (WHERE data = $2::date AND situacao NOT IN ('cancelada'))::int AS hoje
           FROM sessoes WHERE excluido_em IS NULL`,
        [ano, hoje],
      ),
      q1(
        `SELECT count(*) FILTER (WHERE situacao IN ('apresentada','em_tramitacao'))::int AS em_tramitacao,
                count(*) FILTER (WHERE situacao IN ('aguardando_votacao','em_discussao','em_votacao'))::int AS aguardando_votacao,
                count(*) FILTER (WHERE situacao = 'aprovada')::int AS aprovadas,
                count(*) FILTER (WHERE situacao = 'rejeitada')::int AS rejeitadas,
                count(*) FILTER (WHERE situacao = 'arquivada')::int AS arquivadas,
                count(*)::int AS total
           FROM materias WHERE excluido_em IS NULL`,
      ),
      q1(
        `SELECT count(*) FILTER (WHERE status = 'aberta')::int AS abertas,
                count(*) FILTER (WHERE status = 'encerrada')::int AS encerradas,
                count(*) FILTER (WHERE status = 'preparada')::int AS preparadas
           FROM votacoes`,
      ),
      q(
        `SELECT s.id, s.numero, s.ano, s.titulo, s.data, s.horario_previsto, s.local, s.situacao,
                ts.nome AS tipo_nome, ts.sigla AS tipo_sigla
           FROM sessoes s JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
          WHERE s.excluido_em IS NULL AND s.situacao IN ('agendada','em_preparacao') AND s.data >= $1::date
          ORDER BY s.data, s.horario_previsto LIMIT 6`,
        [hoje],
      ),
      q(
        `SELECT v.id, v.titulo, v.modalidade, v.secreta, v.turno, v.status, v.aberta_em, v.encerrada_em,
                s.numero AS sessao_numero, s.ano AS sessao_ano,
                r.resultado, r.sim, r.nao, r.abstencao
           FROM votacoes v JOIN sessoes s ON s.id = v.sessao_id
           LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
          WHERE v.status IN ('aberta','encerrada') AND s.excluido_em IS NULL
          ORDER BY COALESCE(v.encerrada_em, v.aberta_em) DESC NULLS LAST LIMIT 8`,
      ),
      q(
        `SELECT p.sigla, p.nome, p.cor, count(v.id)::int AS total
           FROM partidos p
           LEFT JOIN vereadores_legislaturas vl ON vl.partido_id = p.id AND vl.data_fim IS NULL
           LEFT JOIN vereadores v ON v.id = vl.vereador_id AND v.excluido_em IS NULL
          WHERE p.excluido_em IS NULL
          GROUP BY p.id, p.sigla, p.nome, p.cor ORDER BY total DESC, p.sigla`,
      ),
      q(`SELECT situacao, count(*)::int AS total FROM materias WHERE excluido_em IS NULL GROUP BY situacao ORDER BY total DESC`),
    ]);

  return {
    hoje,
    ano,
    vereadores,
    sessoes,
    materias,
    votacoes,
    proximasSessoes: proximas,
    ultimasVotacoes,
    vereadoresPorPartido: porPartido,
    materiasPorSituacao: porSituacaoMateria,
    servidorEm: new Date().toISOString(),
  };
}

export { votacaoPublica, normalizarResultado };
