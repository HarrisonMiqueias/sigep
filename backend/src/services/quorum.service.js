import { q, q1 } from '../config/database.js';
import { obterConfig } from './config.service.js';

export const TIPOS_QUORUM = {
  maioria_absoluta: 'Maioria absoluta dos membros',
  maioria_qualificada: 'Maioria qualificada dos membros',
  numero_fixo: 'Número fixo de parlamentares',
};

/**
 * Calcula o número mínimo de parlamentares para um quórum.
 * @param {{tipo?: string, fracao?: {numerador:number, denominador:number}, numero?: number}} config
 * @param {number} totalMembros
 */
export function calcularMinimoQuorum(config, totalMembros) {
  const total = Math.max(0, Number(totalMembros) || 0);
  const tipo = config?.tipo || 'maioria_absoluta';

  if (tipo === 'numero_fixo') {
    const n = Math.max(0, Math.trunc(Number(config?.numero) || 0));
    return { tipo, minimo: n, descricao: `${n} parlamentar(es)` };
  }
  if (tipo === 'maioria_qualificada') {
    const numerador = Math.max(1, Math.trunc(Number(config?.fracao?.numerador) || 2));
    const denominador = Math.max(numerador, Math.trunc(Number(config?.fracao?.denominador) || 3));
    const minimo = total === 0 ? 0 : Math.ceil((total * numerador) / denominador);
    return {
      tipo,
      fracao: { numerador, denominador },
      minimo,
      descricao: `${numerador}/${denominador} dos membros (${minimo})`,
    };
  }
  // maioria_absoluta (padrão): primeiro inteiro acima da metade
  const minimo = total === 0 ? 0 : Math.floor(total / 2) + 1;
  return { tipo: 'maioria_absoluta', minimo, descricao: `maioria absoluta dos membros (${minimo})` };
}

/** Total de cadeiras (membros) de uma legislatura. */
export async function totalMembrosLegislatura(legislaturaId, opts = {}) {
  const row = await q1(
    `SELECT COALESCE(
              NULLIF(l.numero_vagas, 0),
              (SELECT count(DISTINCT vl.vaga_numero)
                 FROM vereadores_legislaturas vl
                 JOIN vereadores v ON v.id = vl.vereador_id AND v.excluido_em IS NULL
                WHERE vl.legislatura_id = l.id),
              0)::int AS total_membros
       FROM legislaturas l
      WHERE l.id = $1`,
    [legislaturaId],
    opts,
  );
  return Number(row?.total_membros || 0);
}

/** Ocupantes atuais (vínculos abertos) de uma legislatura. */
export async function ocupantesAtuaisLegislatura(legislaturaId, opts = {}) {
  return q(
    `SELECT v.id AS vereador_id, v.nome_completo, v.nome_parlamentar, v.foto_url, v.situacao AS situacao_vereador,
            vl.id AS vinculo_id, vl.vaga_numero, vl.situacao AS situacao_vinculo,
            vl.data_inicio, vl.substituto_de_id, vl.partido_id,
            p.nome AS partido_nome, p.sigla AS partido_sigla, p.numero AS numero_partido, p.cor AS partido_cor
       FROM vereadores_legislaturas vl
       JOIN vereadores v ON v.id = vl.vereador_id AND v.excluido_em IS NULL
       JOIN partidos p ON p.id = vl.partido_id
      WHERE vl.legislatura_id = $1 AND vl.data_fim IS NULL
      ORDER BY vl.vaga_numero`,
    [legislaturaId],
    opts,
  );
}

/**
 * Calcula o quórum de uma sessão: totais de presença e requisitos de abertura/deliberação.
 */
export async function calcularQuorumSessao(sessaoId, opts = {}) {
  const sessao = await q1(
    `SELECT s.id, s.legislatura_id, s.situacao,
            COALESCE(
              NULLIF(l.numero_vagas, 0),
              (SELECT count(DISTINCT vl.vaga_numero)
                 FROM vereadores_legislaturas vl
                 JOIN vereadores v ON v.id = vl.vereador_id AND v.excluido_em IS NULL
                WHERE vl.legislatura_id = s.legislatura_id),
              0)::int AS total_membros
       FROM sessoes s
       JOIN legislaturas l ON l.id = s.legislatura_id
      WHERE s.id = $1 AND s.excluido_em IS NULL`,
    [sessaoId],
    opts,
  );
  if (!sessao) return null;

  const c = await q1(
    `SELECT
        count(*) FILTER (WHERE sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL))::int AS presentes,
        count(*) FILTER (WHERE sp.status = 'presente' AND sp.saida_em IS NOT NULL AND sp.retorno_em IS NULL)::int AS saidas_temporarias,
        count(*) FILTER (WHERE sp.status = 'justificado')::int AS justificados,
        count(*) FILTER (WHERE sp.status = 'licenciado')::int AS licenciados,
        count(*) FILTER (WHERE sp.status = 'ausente')::int AS ausentes_registrados,
        count(*)::int AS total_participantes
       FROM sessao_presencas sp
      WHERE sp.sessao_id = $1`,
    [sessaoId],
    opts,
  );

  const totalMembros = Number(sessao.total_membros || 0);
  const presentes = Number(c.presentes || 0);
  const saidasTemporarias = Number(c.saidas_temporarias || 0);
  const justificados = Number(c.justificados || 0);
  const licenciados = Number(c.licenciados || 0);
  const ausentesRegistrados = Number(c.ausentes_registrados || 0);
  const ausentes = Math.max(ausentesRegistrados + saidasTemporarias, totalMembros - presentes - justificados - licenciados);

  const cfg = await obterConfig('sessao', opts);
  const abertura = calcularMinimoQuorum(cfg?.quorum_abertura, totalMembros);
  const deliberacao = calcularMinimoQuorum(cfg?.quorum_deliberacao, totalMembros);

  const quorumAbertura = { ...abertura, atingido: presentes >= abertura.minimo };
  const quorumDeliberacao = { ...deliberacao, atingido: presentes >= deliberacao.minimo };

  return {
    sessaoId,
    totalMembros,
    presentes,
    ausentes,
    saidasTemporarias,
    justificados,
    licenciados,
    totalParticipantes: Number(c.total_participantes || 0),
    quorumAbertura,
    quorumDeliberacao,
    situacaoAbertura: quorumAbertura.atingido
      ? 'Quórum de abertura atingido'
      : `Sem quórum de abertura (faltam ${Math.max(0, abertura.minimo - presentes)})`,
    situacaoDeliberacao: quorumDeliberacao.atingido
      ? 'Quórum de deliberação atingido'
      : `Sem quórum de deliberação (faltam ${Math.max(0, deliberacao.minimo - presentes)})`,
    atualizadoEm: new Date().toISOString(),
  };
}

/** Lista nominal de presenças da sessão com dados do parlamentar. */
export async function listarPresencasSessao(sessaoId, opts = {}) {
  return q(
    `SELECT sp.id, sp.sessao_id, sp.vereador_id, sp.status, sp.origem, sp.registrado_em,
            sp.registrado_por_usuario_id, sp.dispositivo_id, sp.justificativa, sp.saida_em, sp.retorno_em,
            (sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL)) AS presente_efetivo,
            sp.saida_em IS NOT NULL AND sp.retorno_em IS NULL AS em_saida_temporaria,
            v.nome_completo, v.nome_parlamentar, v.foto_url, v.situacao AS situacao_vereador,
            COALESCE(part.nome_parlamentar, v.nome_parlamentar) AS nome_exibicao,
            part.foto_url AS foto_exibicao,
            part.partido_sigla, part.partido_nome, part.numero_partido, part.vaga_numero, part.partido_cor,
            sp.observacao
       FROM sessao_presencas sp
       JOIN sessao_participantes part ON part.sessao_id = sp.sessao_id AND part.vereador_id = sp.vereador_id
       JOIN vereadores v ON v.id = sp.vereador_id
      WHERE sp.sessao_id = $1
      ORDER BY part.vaga_numero NULLS LAST, v.nome_parlamentar`,
    [sessaoId],
    opts,
  );
}
