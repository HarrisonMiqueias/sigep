import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { q, q1 } from '../config/database.js';
import env from '../config/env.js';
import { notFound, badRequest } from '../utils/errors.js';
import { descriptografar } from '../utils/crypto.js';
import { mascararCpf } from '../utils/cpf.js';
import { obterConfig } from './config.service.js';
import { verificarAuditoria } from './auditoria.service.js';

/* =========================================================================
 * INFRAESTRUTURA DE RELATÓRIOS
 * ========================================================================= */

const TZ = String(env.timezone || 'America/Fortaleza').replace(/'/g, "''");
const dh = (expr) => `to_char(${expr} AT TIME ZONE '${TZ}', 'DD/MM/YYYY HH24:MI')`;
const dt = (expr) => `to_char(${expr}, 'DD/MM/YYYY')`;

const col = (chave, titulo, largura = 10, alinhamento = 'left') => ({ chave, titulo, largura, alinhamento });

export const CATALOGO_RELATORIOS = [
  {
    tipo: 'presenca',
    nome: 'Presença por sessão',
    descricao: 'Lista nominal de presenças, ausências, justificativas e registros de origem.',
    colunas: [
      col('sessao', 'Sessão', 8), col('data', 'Data', 9), col('tipo_sessao', 'Tipo', 7),
      col('parlamentar', 'Parlamentar', 18), col('partido', 'Partido', 8), col('status', 'Status', 9),
      col('origem', 'Origem', 8), col('registrado_em', 'Registrado em', 13), col('justificativa', 'Justificativa', 20),
    ],
  },
  {
    tipo: 'votacao_nominal',
    nome: 'Votação nominal (votos públicos)',
    descricao: 'Votos nominais e públicos registrados por parlamentar, com data/hora e partido.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('votacao', 'Votação', 20),
      col('materias', 'Matéria(s)', 16), col('parlamentar', 'Parlamentar', 17), col('partido', 'Partido', 7),
      col('voto', 'Voto', 7), col('registrado_em', 'Registrado em', 12),
    ],
  },
  {
    tipo: 'votacao_secreta',
    nome: 'Votação secreta (totais)',
    descricao: 'Totais consolidados de votações secretas encerradas, sem qualquer identificação de voto.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('votacao', 'Votação', 18),
      col('materias', 'Matéria(s)', 14), col('turno', 'Turno', 5, 'center'), col('resultado', 'Resultado', 9),
      col('sim', 'SIM', 5, 'right'), col('nao', 'NÃO', 5, 'right'), col('abstencao', 'ABST.', 5, 'right'),
      col('total_votos', 'Total', 5, 'right'), col('total_aptos', 'Aptos', 5, 'right'),
      col('total_membros', 'Membros', 6, 'right'), col('desempate_voto', 'Desempate', 7),
      col('encerrada_em', 'Encerrada em', 11), col('hash', 'Hash do resultado', 18),
    ],
  },
  {
    tipo: 'resultado_materia',
    nome: 'Resultado por matéria',
    descricao: 'Resultado consolidado das deliberações por matéria, com placar, critério e hash.',
    colunas: [
      col('sessao', 'Sessão', 6), col('data', 'Data', 7), col('materia', 'Matéria', 11),
      col('ementa', 'Ementa', 24), col('resultado', 'Resultado', 8), col('sim', 'SIM', 5, 'right'),
      col('nao', 'NÃO', 5, 'right'), col('abstencao', 'ABST.', 5, 'right'), col('total_votos', 'Total', 5, 'right'),
      col('turno', 'Turno', 5, 'center'), col('modalidade', 'Modalidade', 7), col('secreta', 'Secreta', 5),
      col('tipo_maioria', 'Maioria', 8), col('base_valor', 'Base', 5, 'right'), col('minimo_votos', 'Mínimo', 5, 'right'),
      col('desempate_voto', 'Desempate', 6), col('criterio', 'Critério', 22),
    ],
  },
  {
    tipo: 'pauta',
    nome: 'Pauta das sessões',
    descricao: 'Itens de pauta por sessão, com etapa, ordem, autores e situação.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('etapa', 'Etapa', 11),
      col('ordem', 'Ordem', 5, 'center'), col('materia', 'Matéria', 11), col('ementa', 'Ementa', 30),
      col('autores', 'Autores', 18), col('item_status', 'Situação do item', 10), col('pauta_status', 'Pauta', 9),
    ],
  },
  {
    tipo: 'sessoes_realizadas',
    nome: 'Sessões realizadas',
    descricao: 'Sessões iniciadas/encerradas com quórum presente, duração e votações realizadas.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('horario', 'Horário', 6, 'center'),
      col('tipo', 'Tipo', 12), col('titulo', 'Título', 20), col('situacao', 'Situação', 9),
      col('inicio_em', 'Início', 11), col('encerramento_em', 'Encerramento', 11),
      col('presentes', 'Presentes', 6, 'right'), col('total_participantes', 'Participantes', 7, 'right'),
      col('votacoes_encerradas', 'Votações', 6, 'right'), col('presidente', 'Presidente', 14),
    ],
  },
  {
    tipo: 'producao_legislativa',
    nome: 'Produção legislativa',
    descricao: 'Matérias protocoladas no período, com tipo, autores e situação atual.',
    colunas: [
      col('materia', 'Matéria', 11), col('tipo', 'Tipo', 13), col('data_apresentacao', 'Apresentação', 9),
      col('ementa', 'Ementa', 36), col('autores', 'Autores', 20), col('situacao', 'Situação', 11),
      col('criado_em', 'Protocolada em', 12),
    ],
  },
  {
    tipo: 'vereadores',
    nome: 'Vereadores e vínculos',
    descricao: 'Cadastro de parlamentares, partido, vaga, legislatura e situação do vínculo.',
    colunas: [
      col('nome_parlamentar', 'Nome parlamentar', 14), col('nome_completo', 'Nome completo', 20),
      col('partido', 'Partido', 7), col('numero_partido', 'Nº partido', 5, 'center'),
      col('vaga_numero', 'Vaga', 4, 'center'), col('legislatura', 'Legislatura', 11),
      col('situacao', 'Situação', 8), col('vinculo_situacao', 'Vínculo', 9), col('email', 'E-mail', 16),
      col('telefone', 'Telefone', 10), col('cpf', 'CPF (mascarado)', 10), col('vinculo_desde', 'Vínculo desde', 9),
    ],
  },
  {
    tipo: 'frequencia',
    nome: 'Frequência parlamentar',
    descricao: 'Comparecimento efetivo por parlamentar nas sessões realizadas no período.',
    colunas: [
      col('parlamentar', 'Parlamentar', 20), col('partido', 'Partido', 8), col('sessoes', 'Sessões', 7, 'right'),
      col('presencas', 'Presenças', 8, 'right'), col('saidas_temporarias', 'Saídas temporárias', 9, 'right'),
      col('justificadas', 'Justificadas', 8, 'right'), col('licenciados', 'Licenciados', 8, 'right'),
      col('ausencias', 'Ausências', 8, 'right'), col('percentual_presenca', 'Presença (%)', 8, 'right'),
    ],
  },
  {
    tipo: 'discursos',
    nome: 'Discursos e tempos de fala',
    descricao: 'Discursos registrados com tempo previsto, tempo utilizado e situação.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('parlamentar', 'Parlamentar', 17),
      col('partido', 'Partido', 7), col('tipo', 'Tipo de discurso', 14), col('materia', 'Matéria', 10),
      col('tempo_previsto_seg', 'Previsto (s)', 8, 'right'), col('tempo_utilizado_seg', 'Utilizado (s)', 8, 'right'),
      col('status', 'Status', 9), col('iniciado_em', 'Início', 11), col('terminado_em', 'Término', 11),
    ],
  },
  {
    tipo: 'apartes',
    nome: 'Apartes',
    descricao: 'Solicitações de aparte, autorizações, tempos e encerramentos.',
    colunas: [
      col('sessao', 'Sessão', 7), col('data', 'Data', 8), col('orador', 'Orador', 18),
      col('aparteante', 'Aparteante', 18), col('partido', 'Partido', 7), col('tempo_seg', 'Tempo (s)', 7, 'right'),
      col('status', 'Status', 9), col('solicitado_em', 'Solicitado em', 11), col('respondido_em', 'Respondido em', 11),
      col('encerrado_em', 'Encerrado em', 11),
    ],
  },
  {
    tipo: 'dispositivos',
    nome: 'Dispositivos autorizados',
    descricao: 'Tablets cadastrados, situação de ativação, vínculo parlamentar e última conexão.',
    colunas: [
      col('nome', 'Tablet', 20), col('situacao', 'Situação', 8), col('parlamentar', 'Parlamentar', 18),
      col('partido', 'Partido', 7), col('ativado_em', 'Ativado em', 11), col('ultima_conexao_em', 'Última conexão', 11),
      col('ultimo_ip', 'Último IP', 11), col('versao_app', 'Versão', 7), col('descricao', 'Descrição', 18),
    ],
  },
  {
    tipo: 'auditoria',
    nome: 'Trilha de auditoria',
    descricao: 'Eventos auditados com usuário, ação, módulo, IP e hash encadeado.',
    colunas: [
      col('id', 'ID', 5, 'right'), col('data_hora', 'Data/hora', 11), col('usuario', 'Usuário', 14),
      col('email', 'E-mail', 14), col('perfil', 'Perfil', 10), col('acao', 'Ação', 16),
      col('modulo', 'Módulo', 8), col('entidade', 'Entidade', 10), col('entidade_id', 'ID entidade', 12),
      col('descricao', 'Descrição', 24), col('ip', 'IP', 9), col('hash', 'Hash', 16),
    ],
  },
  {
    tipo: 'ocorrencias_logs',
    nome: 'Ocorrências e logs do sistema',
    descricao: 'Ocorrências registradas em sessões e logs técnicos do sistema.',
    colunas: [
      col('categoria', 'Categoria', 11), col('tipo', 'Tipo/Nível', 10), col('data_hora', 'Data/hora', 12),
      col('sessao', 'Sessão', 7), col('descricao', 'Descrição', 46), col('visivel_publico', 'Público', 6, 'center'),
    ],
  },
];

const POR_TIPO = Object.fromEntries(CATALOGO_RELATORIOS.map((r) => [r.tipo, r]));

function novoFiltro() {
  const params = [];
  const where = ['1=1'];
  return {
    params,
    where,
    p(valor) {
      params.push(valor);
      return `$${params.length}`;
    },
    add(clausula) {
      where.push(clausula);
    },
    whereSql() {
      return where.join(' AND ');
    },
  };
}

const dataValida = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function filtrarData(f, filtros, expr) {
  if (dataValida(filtros.dataInicio)) f.add(`${expr} >= ${f.p(filtros.dataInicio)}::date`);
  if (dataValida(filtros.dataFim)) f.add(`${expr} <= ${f.p(filtros.dataFim)}::date`);
}

function filtrarTimestamp(f, filtros, expr) {
  if (dataValida(filtros.dataInicio)) f.add(`(${expr} AT TIME ZONE '${TZ}')::date >= ${f.p(filtros.dataInicio)}::date`);
  if (dataValida(filtros.dataFim)) f.add(`(${expr} AT TIME ZONE '${TZ}')::date <= ${f.p(filtros.dataFim)}::date`);
}

function filtroSessaoOuLeg(f, filtros) {
  if (filtros.sessaoId) f.add(`s.id = ${f.p(filtros.sessaoId)}`);
  if (filtros.legislaturaId) f.add(`s.legislatura_id = ${f.p(filtros.legislaturaId)}`);
}

const LIMITE_PADRAO = 5000;

/* =========================================================================
 * CONSULTAS POR TIPO DE RELATÓRIO
 * ========================================================================= */

async function relPresenca(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.vereadorId) f.add(`sp.vereador_id = ${f.p(filtros.vereadorId)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  if (filtros.situacao) f.add(`sp.status = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, ts.sigla AS tipo_sessao,
            v.nome_parlamentar AS parlamentar, COALESCE(spart.partido_sigla, p.sigla, '') AS partido,
            sp.status, sp.origem, ${dh('sp.registrado_em')} AS registrado_em, COALESCE(sp.justificativa, '') AS justificativa
       FROM sessao_presencas sp
       JOIN sessoes s ON s.id = sp.sessao_id AND s.excluido_em IS NULL
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       JOIN vereadores v ON v.id = sp.vereador_id
       LEFT JOIN sessao_participantes spart ON spart.sessao_id = sp.sessao_id AND spart.vereador_id = sp.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = sp.vereador_id AND vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
      WHERE ${f.whereSql()}
      ORDER BY s.data DESC, s.numero DESC, spart.vaga_numero NULLS LAST, v.nome_parlamentar
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relVotacaoNominal(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.votacaoId) f.add(`v.id = ${f.p(filtros.votacaoId)}`);
  if (filtros.vereadorId) f.add(`vv.vereador_id = ${f.p(filtros.vereadorId)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  if (filtros.situacao) f.add(`vv.voto = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, v.titulo AS votacao,
            COALESCE(mat.materias, '') AS materias, ver.nome_parlamentar AS parlamentar,
            COALESCE(part.partido_sigla, p.sigla, '') AS partido, vv.voto, ${dh('vv.registrado_em')} AS registrado_em
       FROM votacao_votos vv
       JOIN votacoes v ON v.id = vv.votacao_id AND v.modalidade = 'nominal' AND v.secreta = false
       JOIN sessoes s ON s.id = v.sessao_id AND s.excluido_em IS NULL
       JOIN vereadores ver ON ver.id = vv.vereador_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = s.id AND part.vereador_id = vv.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = vv.vereador_id AND vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
       LEFT JOIN LATERAL (
         SELECT string_agg(tm.sigla || ' ' || m.numero || '/' || m.ano, ', ' ORDER BY vm.ordem) AS materias
           FROM votacao_materias vm JOIN materias m ON m.id = vm.materia_id JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
          WHERE vm.votacao_id = v.id
       ) mat ON true
      WHERE ${f.whereSql()}
      ORDER BY s.data DESC, v.encerrada_em DESC NULLS LAST, part.vaga_numero NULLS LAST, ver.nome_parlamentar
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relVotacaoSecreta(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.votacaoId) f.add(`v.id = ${f.p(filtros.votacaoId)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, v.titulo AS votacao,
            COALESCE(mat.materias, '') AS materias, v.turno,
            COALESCE(r.resultado, v.status) AS resultado,
            COALESCE(r.sim, 0) AS sim, COALESCE(r.nao, 0) AS nao, COALESCE(r.abstencao, 0) AS abstencao,
            COALESCE(r.total_votos, 0) AS total_votos, COALESCE(r.total_aptos, 0) AS total_aptos,
            COALESCE(r.total_membros, 0) AS total_membros,
            COALESCE(r.desempate_voto, '') AS desempate_voto,
            ${dh('v.encerrada_em')} AS encerrada_em, COALESCE(r.hash, '') AS hash
       FROM votacoes v
       JOIN sessoes s ON s.id = v.sessao_id AND s.excluido_em IS NULL
       LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
       LEFT JOIN LATERAL (
         SELECT string_agg(tm.sigla || ' ' || m.numero || '/' || m.ano, ', ' ORDER BY vm.ordem) AS materias
           FROM votacao_materias vm JOIN materias m ON m.id = vm.materia_id JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
          WHERE vm.votacao_id = v.id
       ) mat ON true
      WHERE v.secreta = true AND v.modalidade = 'nominal' AND v.status IN ('encerrada','cancelada') AND ${f.whereSql()}
      ORDER BY s.data DESC, v.encerrada_em DESC NULLS LAST
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relResultadoMateria(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.votacaoId) f.add(`v.id = ${f.p(filtros.votacaoId)}`);
  if (filtros.materiaId) f.add(`m.id = ${f.p(filtros.materiaId)}`);
  if (filtros.situacao) f.add(`COALESCE(r.resultado, v.status) = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data,
            (tm.sigla || ' ' || m.numero || '/' || m.ano) AS materia, m.ementa,
            v.titulo AS votacao, COALESCE(r.resultado, v.status) AS resultado,
            COALESCE(r.sim, 0) AS sim, COALESCE(r.nao, 0) AS nao, COALESCE(r.abstencao, 0) AS abstencao,
            COALESCE(r.total_votos, 0) AS total_votos, v.turno, v.modalidade,
            CASE WHEN v.secreta THEN 'Sim' ELSE 'Não' END AS secreta,
            COALESCE(r.tipo_maioria, rg.tipo_maioria, '') AS tipo_maioria,
            r.base_valor, r.minimo_votos, COALESCE(r.desempate_voto, '') AS desempate_voto,
            COALESCE(r.criterio, '') AS criterio
       FROM votacoes v
       JOIN sessoes s ON s.id = v.sessao_id AND s.excluido_em IS NULL
       JOIN votacao_materias vm ON vm.votacao_id = v.id
       JOIN materias m ON m.id = vm.materia_id
       JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
       LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
       LEFT JOIN votacao_regras rg ON rg.votacao_id = v.id
      WHERE v.status = 'encerrada' AND ${f.whereSql()}
      ORDER BY s.data DESC, v.encerrada_em DESC NULLS LAST, vm.ordem
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relPauta(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.statusPauta) f.add(`p.status = ${f.p(filtros.statusPauta)}`);
  if (filtros.situacao) f.add(`pi.status = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, pi.etapa, pi.ordem,
            (tm.sigla || ' ' || m.numero || '/' || m.ano) AS materia, m.ementa,
            COALESCE((SELECT string_agg(COALESCE(va.nome_parlamentar, ma.nome_autor), ', ' ORDER BY ma.ordem)
                        FROM materias_autores ma LEFT JOIN vereadores va ON va.id = ma.vereador_id
                       WHERE ma.materia_id = m.id), '') AS autores,
            pi.status AS item_status, p.status AS pauta_status
       FROM sessoes s
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       JOIN pautas p ON p.sessao_id = s.id
       JOIN pauta_itens pi ON pi.pauta_id = p.id
       JOIN materias m ON m.id = pi.materia_id
       JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
      WHERE s.excluido_em IS NULL AND ${f.whereSql()}
      ORDER BY s.data DESC, s.numero DESC, pi.ordem
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relSessoesRealizadas(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  if (filtros.legislaturaId) f.add(`s.legislatura_id = ${f.p(filtros.legislaturaId)}`);
  if (filtros.sessaoId) f.add(`s.id = ${f.p(filtros.sessaoId)}`);
  if (filtros.situacao) f.add(`s.situacao = ${f.p(filtros.situacao)}`);
  else f.add(`s.situacao IN ('em_andamento','suspensa','encerrada')`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, to_char(s.horario_previsto, 'HH24:MI') AS horario,
            ts.nome AS tipo, s.titulo, s.situacao, ${dh('s.inicio_em')} AS inicio_em, ${dh('s.encerramento_em')} AS encerramento_em,
            (SELECT count(*)::int FROM sessao_presencas sp WHERE sp.sessao_id = s.id AND sp.status = 'presente'
                AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL)) AS presentes,
            (SELECT count(*)::int FROM sessao_presencas sp WHERE sp.sessao_id = s.id) AS total_participantes,
            (SELECT count(*)::int FROM votacoes v WHERE v.sessao_id = s.id AND v.status = 'encerrada') AS votacoes_encerradas,
            COALESCE(vp.nome_parlamentar, '') AS presidente
       FROM sessoes s
       JOIN tipos_sessoes ts ON ts.id = s.tipo_sessao_id
       LEFT JOIN vereadores vp ON vp.id = s.presidente_id
      WHERE s.excluido_em IS NULL AND ${f.whereSql()}
      ORDER BY s.data DESC, s.numero DESC
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relProducaoLegislativa(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 'm.data_apresentacao');
  if (filtros.ano) f.add(`m.ano = ${f.p(Number(filtros.ano))}`);
  if (filtros.tipoMateriaId) f.add(`m.tipo_materia_id = ${f.p(filtros.tipoMateriaId)}`);
  if (filtros.situacao) f.add(`m.situacao = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (tm.sigla || ' ' || m.numero || '/' || m.ano) AS materia, tm.nome AS tipo,
            ${dt('m.data_apresentacao')} AS data_apresentacao, m.ementa,
            COALESCE((SELECT string_agg(COALESCE(va.nome_parlamentar, ma.nome_autor), ', ' ORDER BY ma.ordem)
                        FROM materias_autores ma LEFT JOIN vereadores va ON va.id = ma.vereador_id
                       WHERE ma.materia_id = m.id), '') AS autores,
            m.situacao, ${dh('m.criado_em')} AS criado_em
       FROM materias m JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
      WHERE m.excluido_em IS NULL AND ${f.whereSql()}
      ORDER BY m.ano DESC, m.data_apresentacao DESC, tm.sigla, m.numero
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relVereadores(filtros) {
  const f = novoFiltro();
  if (filtros.situacao) f.add(`v.situacao = ${f.p(filtros.situacao)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  if (filtros.legislaturaId) f.add(`vl.legislatura_id = ${f.p(filtros.legislaturaId)}`);
  const rows = await q(
    `SELECT v.nome_parlamentar, v.nome_completo, COALESCE(p.sigla, '') AS partido, vl.numero_partido, vl.vaga_numero,
            CASE WHEN l.id IS NOT NULL THEN (l.numero || ' (' || l.ano_inicio || '-' || l.ano_fim || ')') ELSE '' END AS legislatura,
            v.situacao, COALESCE(vl.situacao, '') AS vinculo_situacao, COALESCE(v.email, '') AS email,
            COALESCE(v.telefone, '') AS telefone, ${dt('vl.data_inicio')} AS vinculo_desde, v.cpf_criptografado
       FROM vereadores v
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = v.id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
       LEFT JOIN legislaturas l ON l.id = vl.legislatura_id
      WHERE v.excluido_em IS NULL AND ${f.whereSql()}
      ORDER BY v.nome_parlamentar
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  const linhas = rows.map(({ cpf_criptografado, ...r }) => ({ ...r, cpf: mascararCpf(descriptografar(cpf_criptografado) || '') }));
  return { linhas };
}

async function relFrequencia(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.vereadorId) f.add(`sp.vereador_id = ${f.p(filtros.vereadorId)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  const rows = await q(
    `SELECT v.nome_parlamentar AS parlamentar, COALESCE(p.sigla, '') AS partido,
            count(*)::int AS sessoes,
            count(*) FILTER (WHERE sp.status = 'presente' AND (sp.saida_em IS NULL OR sp.retorno_em IS NOT NULL))::int AS presencas,
            count(*) FILTER (WHERE sp.status = 'presente' AND sp.saida_em IS NOT NULL AND sp.retorno_em IS NULL)::int AS saidas_temporarias,
            count(*) FILTER (WHERE sp.status = 'justificado')::int AS justificadas,
            count(*) FILTER (WHERE sp.status = 'licenciado')::int AS licenciados,
            count(*) FILTER (WHERE sp.status = 'ausente')::int AS ausencias
       FROM sessao_presencas sp
       JOIN sessoes s ON s.id = sp.sessao_id AND s.excluido_em IS NULL AND s.situacao IN ('em_andamento','suspensa','encerrada')
       JOIN vereadores v ON v.id = sp.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = sp.vereador_id AND vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
      WHERE ${f.whereSql()}
      GROUP BY v.id, v.nome_parlamentar, p.sigla
      ORDER BY parlamentar
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  const linhas = rows.map((r) => {
    const base = Math.max(1, Number(r.sessoes) - Number(r.licenciados));
    return { ...r, percentual_presenca: Math.round((Number(r.presencas) / base) * 1000) / 10 };
  });
  return { linhas };
}

async function relDiscursos(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.vereadorId) f.add(`d.vereador_id = ${f.p(filtros.vereadorId)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  if (filtros.situacao) f.add(`d.status = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, v.nome_parlamentar AS parlamentar,
            COALESCE(part.partido_sigla, p.sigla, '') AS partido, td.nome AS tipo,
            COALESCE(tm.sigla || ' ' || m.numero || '/' || m.ano, '') AS materia, d.tempo_total_seg AS tempo_previsto_seg,
            GREATEST(0, d.tempo_total_seg - (CASE WHEN d.status = 'em_andamento' AND d.termina_em IS NOT NULL
                THEN GREATEST(0, CEIL(EXTRACT(EPOCH FROM (d.termina_em - now()))::numeric))::int
                ELSE CEIL(d.restante_ms / 1000.0)::int END))::int AS tempo_utilizado_seg,
            d.status, ${dh('d.iniciado_em')} AS iniciado_em, ${dh('d.terminado_em')} AS terminado_em
       FROM discursos d
       JOIN sessoes s ON s.id = d.sessao_id AND s.excluido_em IS NULL
       JOIN vereadores v ON v.id = d.vereador_id
       JOIN tipos_discursos td ON td.id = d.tipo_discurso_id
       LEFT JOIN materias m ON m.id = d.materia_id
       LEFT JOIN tipos_materias tm ON tm.id = m.tipo_materia_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = s.id AND part.vereador_id = d.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = d.vereador_id AND vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
      WHERE ${f.whereSql()}
      ORDER BY s.data DESC, d.iniciado_em DESC
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relApartes(filtros) {
  const f = novoFiltro();
  filtrarData(f, filtros, 's.data');
  filtroSessaoOuLeg(f, filtros);
  if (filtros.situacao) f.add(`a.status = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT (s.numero || '/' || s.ano) AS sessao, ${dt('s.data')} AS data, vd.nome_parlamentar AS orador,
            va.nome_parlamentar AS aparteante, COALESCE(part.partido_sigla, p.sigla, '') AS partido,
            a.tempo_seg, a.status, ${dh('a.solicitado_em')} AS solicitado_em,
            ${dh('a.respondido_em')} AS respondido_em, ${dh('a.encerrado_em')} AS encerrado_em
       FROM discurso_apartes a
       JOIN discursos disc ON disc.id = a.discurso_id
       JOIN sessoes s ON s.id = disc.sessao_id AND s.excluido_em IS NULL
       JOIN vereadores vd ON vd.id = disc.vereador_id
       JOIN vereadores va ON va.id = a.vereador_id
       LEFT JOIN sessao_participantes part ON part.sessao_id = s.id AND part.vereador_id = a.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = a.vereador_id AND vl.legislatura_id = s.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
      WHERE ${f.whereSql()}
      ORDER BY s.data DESC, a.solicitado_em DESC
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relDispositivos(filtros) {
  const f = novoFiltro();
  if (filtros.situacao) f.add(`d.situacao = ${f.p(filtros.situacao)}`);
  if (filtros.partidoId) f.add(`vl.partido_id = ${f.p(filtros.partidoId)}`);
  if (filtros.legislaturaId) f.add(`vl.legislatura_id = ${f.p(filtros.legislaturaId)}`);
  const linhas = await q(
    `SELECT d.nome, d.situacao, COALESCE(v.nome_parlamentar, '') AS parlamentar, COALESCE(p.sigla, '') AS partido,
            ${dh('d.ativado_em')} AS ativado_em, ${dh('d.ultima_conexao_em')} AS ultima_conexao_em,
            COALESCE(d.ultimo_ip, '') AS ultimo_ip, COALESCE(d.versao_app, '') AS versao_app, COALESCE(d.descricao, '') AS descricao
       FROM dispositivos d
       LEFT JOIN vereadores v ON v.id = d.vereador_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = d.vereador_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
      WHERE d.excluido_em IS NULL AND ${f.whereSql()}
      ORDER BY (d.situacao = 'ativo') DESC, d.nome
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

async function relAuditoria(filtros) {
  const f = novoFiltro();
  filtrarTimestamp(f, filtros, 'a.criado_em');
  if (filtros.usuarioId) f.add(`a.usuario_id = ${f.p(filtros.usuarioId)}`);
  if (filtros.sessaoId) f.add(`a.sessao_id = ${f.p(filtros.sessaoId)}`);
  if (filtros.modulo) f.add(`a.modulo = ${f.p(filtros.modulo)}`);
  if (filtros.entidade) f.add(`a.entidade = ${f.p(filtros.entidade)}`);
  if (filtros.situacao) f.add(`a.acao ILIKE ${f.p(`%${filtros.situacao}%`)}`);
  if (filtros.texto) {
    const t = `%${String(filtros.texto).trim()}%`;
    const p = f.p(t);
    f.add(`(COALESCE(a.usuario_nome, '') ILIKE ${p} OR COALESCE(a.usuario_email, '') ILIKE ${p} OR a.acao ILIKE ${p} OR COALESCE(a.descricao, '') ILIKE ${p})`);
  }
  const linhas = await q(
    `SELECT a.id, ${dh('a.criado_em')} AS data_hora, COALESCE(a.usuario_nome, '(sistema)') AS usuario,
            COALESCE(a.usuario_email, '') AS email, COALESCE(a.perfil, '') AS perfil, a.acao,
            COALESCE(a.modulo, '') AS modulo, COALESCE(a.entidade, '') AS entidade,
            COALESCE(a.entidade_id, '') AS entidade_id, COALESCE(a.descricao, '') AS descricao,
            COALESCE(a.ip, '') AS ip, a.hash
       FROM auditoria a
      WHERE ${f.whereSql()}
      ORDER BY a.id DESC
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  const integridade = await verificarAuditoria();
  return { linhas, resumo: { integridade } };
}

async function relOcorrenciasLogs(filtros) {
  const f = novoFiltro();
  filtrarTimestamp(f, filtros, 'x.criado_em');
  if (filtros.sessaoId) f.add(`x.sessao_id = ${f.p(filtros.sessaoId)}`);
  if (filtros.situacao) f.add(`x.categoria = ${f.p(filtros.situacao)}`);
  const linhas = await q(
    `SELECT x.categoria, x.tipo, ${dh('x.criado_em')} AS data_hora, x.sessao, x.descricao, x.visivel_publico
       FROM (
         SELECT 'Ocorrência' AS categoria, o.tipo AS tipo, o.criado_em, (s.numero || '/' || s.ano) AS sessao,
                o.sessao_id, o.descricao, CASE WHEN o.visivel_publico THEN 'Sim' ELSE 'Não' END AS visivel_publico
           FROM sessao_ocorrencias o JOIN sessoes s ON s.id = o.sessao_id
         UNION ALL
         SELECT 'Log do sistema' AS categoria, l.nivel AS tipo, l.criado_em, '' AS sessao, NULL::uuid AS sessao_id,
                (COALESCE(l.origem || ': ', '') || l.mensagem) AS descricao, '' AS visivel_publico
           FROM logs_sistema l
       ) x
      WHERE ${f.whereSql()}
      ORDER BY x.criado_em DESC
      LIMIT ${LIMITE_PADRAO}`,
    f.params,
  );
  return { linhas };
}

const CONSULTAS = {
  presenca: relPresenca,
  votacao_nominal: relVotacaoNominal,
  votacao_secreta: relVotacaoSecreta,
  resultado_materia: relResultadoMateria,
  pauta: relPauta,
  sessoes_realizadas: relSessoesRealizadas,
  producao_legislativa: relProducaoLegislativa,
  vereadores: relVereadores,
  frequencia: relFrequencia,
  discursos: relDiscursos,
  apartes: relApartes,
  dispositivos: relDispositivos,
  auditoria: relAuditoria,
  ocorrencias_logs: relOcorrenciasLogs,
};

/** Gera os dados tabulares de um relatório. */
export async function gerarRelatorio(tipo, filtros = {}) {
  const def = POR_TIPO[tipo];
  if (!def) throw notFound('RELATORIO_NAO_ENCONTRADO', `Relatório desconhecido: ${tipo}.`);
  const consulta = CONSULTAS[tipo];
  const [resultado, instituicao] = await Promise.all([consulta(filtros), obterConfig('instituicao')]);
  const linhas = resultado.linhas || [];
  const agora = new Date().toISOString();
  const titulo = def.nome;
  const periodo = { dataInicio: filtros.dataInicio || null, dataFim: filtros.dataFim || null };
  return {
    tipo,
    nome: def.nome,
    descricao: def.descricao,
    titulo,
    geradoEm: agora,
    periodo,
    filtros: Object.fromEntries(Object.entries(filtros).filter(([, v]) => v !== undefined && v !== null && v !== '')),
    instituicao: instituicao?.nome || 'Câmara Municipal',
    colunas: def.colunas,
    linhas,
    totalLinhas: linhas.length,
    ...(resultado.resumo ? { resumo: resultado.resumo } : {}),
  };
}

/* =========================================================================
 * EXPORTAÇÃO
 * ========================================================================= */

function formatarValor(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function textoRelatorio(v) {
  const s = String(formatarValor(v));
  return s.replace(/\r?\n/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

export function relatorioParaJson(rel) {
  return Buffer.from(JSON.stringify(rel, null, 2), 'utf8');
}

export function relatorioParaCsv(rel) {
  const escapar = (v) => {
    const s = String(formatarValor(v)).replace(/"/g, '""');
    return `"${s}"`;
  };
  const linhas = [rel.colunas.map((c) => escapar(c.titulo)).join(';')];
  for (const row of rel.linhas) {
    linhas.push(rel.colunas.map((c) => escapar(row[c.chave])).join(';'));
  }
  return Buffer.from(`\uFEFF${linhas.join('\r\n')}\r\n`, 'utf8');
}

export async function relatorioParaXlsx(rel) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIGEP';
  wb.company = rel.instituicao;
  wb.title = rel.nome;
  wb.created = new Date(rel.geradoEm);
  const nomeAba = rel.nome.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Relatório';
  const ws = wb.addWorksheet(nomeAba, {
    views: [{ state: 'frozen', ySplit: 1 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = rel.colunas.map((c) => ({
    header: c.titulo,
    key: c.chave,
    width: Math.min(50, Math.max(10, Number(c.largura || 10) + 3)),
  }));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B2545' } };
  header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  header.height = 24;
  for (const row of rel.linhas) {
    const valores = {};
    for (const c of rel.colunas) {
      const v = row[c.chave];
      valores[c.chave] = typeof v === 'number' ? v : v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'Sim' : 'Não') : String(v);
    }
    const r = ws.addRow(valores);
    rel.colunas.forEach((c, i) => {
      const cell = r.getCell(i + 1);
      cell.alignment = { vertical: 'top', horizontal: c.alinhamento || 'left', wrapText: true };
      cell.font = { size: 9 };
      if (row[c.chave] instanceof Date) cell.numFmt = 'dd/mm/yyyy hh:mm';
    });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rel.linhas.length + 1), column: rel.colunas.length } };

  const info = wb.addWorksheet('Informações');
  info.columns = [{ width: 28 }, { width: 90 }];
  const pares = [
    ['Relatório', rel.nome],
    ['Instituição', rel.instituicao],
    ['Gerado em', new Date(rel.geradoEm).toLocaleString('pt-BR', { timeZone: env.timezone })],
    ['Registros', String(rel.totalLinhas)],
    ['Data inicial', rel.periodo.dataInicio || '(sem filtro)'],
    ['Data final', rel.periodo.dataFim || '(sem filtro)'],
    ['Filtros adicionais', JSON.stringify(rel.filtros)],
    ['Descrição', rel.descricao],
  ];
  for (const [k, v] of pares) {
    const r = info.addRow([k, v]);
    r.getCell(1).font = { bold: true };
    r.getCell(2).alignment = { wrapText: true };
  }
  if (rel.resumo?.integridade) {
    info.addRow([]);
    info.addRow(['Integridade da auditoria', rel.resumo.integridade.ok ? 'ÍNTEGRA' : `DIVERGENTE (${rel.resumo.integridade.motivo})`]);
    info.addRow(['Total conferido', String(rel.resumo.integridade.total ?? '')]);
    info.addRow(['Último hash', String(rel.resumo.integridade.ultimoHash || '')]);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

const PDF_MAX_LINHAS = 2000;

export function relatorioParaPdf(rel) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 28,
        bufferPages: true,
        info: { Title: rel.nome, Author: 'SIGEP', Subject: rel.descricao },
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const left = doc.page.margins.left;
      const right = doc.page.margins.right;
      const larguraUtil = doc.page.width - left - right;
      const somaPesos = rel.colunas.reduce((s, c) => s + Number(c.largura || 10), 0);
      const cols = rel.colunas.map((c) => ({ ...c, w: (Number(c.largura || 10) / somaPesos) * larguraUtil }));
      const fontSize = 7.2;
      const padding = 3;

      const desenharCabecalhoTabela = (y) => {
        const h = 18;
        doc.save();
        doc.rect(left, y, larguraUtil, h).fill('#0b2545');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(fontSize);
        let x = left;
        for (const c of cols) {
          doc.text(textoRelatorio(c.titulo), x + padding, y + 5, { width: c.w - padding * 2, align: c.alinhamento || 'left', lineBreak: false, ellipsis: true });
          x += c.w;
        }
        doc.restore();
        doc.strokeColor('#c9d1d9').lineWidth(0.5).moveTo(left, y + h).lineTo(left + larguraUtil, y + h).stroke();
        return y + h;
      };

      const desenharTitulo = () => {
        doc.fillColor('#0b2545').font('Helvetica-Bold').fontSize(14).text(rel.instituicao, left, 26, { width: larguraUtil });
        doc.font('Helvetica-Bold').fontSize(11).text(rel.nome, left, 44, { width: larguraUtil });
        const partes = [`Gerado em ${new Date(rel.geradoEm).toLocaleString('pt-BR', { timeZone: env.timezone })}`, `Registros: ${rel.totalLinhas}`];
        if (rel.periodo.dataInicio || rel.periodo.dataFim) {
          partes.push(`Período: ${rel.periodo.dataInicio || '...'} a ${rel.periodo.dataFim || '...'}`);
        }
        doc.font('Helvetica').fontSize(8).fillColor('#444444').text(partes.join('  |  '), left, 60, { width: larguraUtil });
        return 78;
      };

      let y = desenharTitulo();
      y = desenharCabecalhoTabela(y);
      const bottom = () => doc.page.height - doc.page.margins.bottom - 14;
      const limite = Math.min(rel.linhas.length, PDF_MAX_LINHAS);

      for (let i = 0; i < limite; i++) {
        const row = rel.linhas[i];
        const textos = cols.map((c) => textoRelatorio(row[c.chave]));
        doc.font('Helvetica').fontSize(fontSize);
        const alturaLinha =
          Math.max(
            ...cols.map((c, idx) => doc.heightOfString(textos[idx] || ' ', { width: c.w - padding * 2, align: c.alinhamento || 'left' })),
          ) +
          padding * 2;
        if (y + alturaLinha > bottom()) {
          doc.addPage();
          y = desenharCabecalhoTabela(doc.page.margins.top);
        }
        if (i % 2 === 1) doc.save().rect(left, y, larguraUtil, alturaLinha).fill('#f4f6f8').restore();
        doc.fillColor('#111111').font('Helvetica').fontSize(fontSize);
        let x = left;
        cols.forEach((c, idx) => {
          doc.text(textos[idx] || '', x + padding, y + padding, { width: c.w - padding * 2, align: c.alinhamento || 'left', lineBreak: true });
          x += c.w;
        });
        doc.strokeColor('#dfe3e8').lineWidth(0.4).moveTo(left, y + alturaLinha).lineTo(left + larguraUtil, y + alturaLinha).stroke();
        y += alturaLinha;
      }

      if (rel.linhas.length === 0) {
        doc.fillColor('#555555').font('Helvetica-Oblique').fontSize(9).text('Nenhum registro encontrado para os filtros informados.', left, y + 10);
      } else if (rel.linhas.length > PDF_MAX_LINHAS) {
        doc.fillColor('#555555').font('Helvetica-Oblique').fontSize(8).text(
          `Exibindo os primeiros ${PDF_MAX_LINHAS} de ${rel.linhas.length} registros. Utilize CSV ou Excel para a lista completa.`,
          left,
          Math.min(y + 6, bottom() - 10),
          { width: larguraUtil },
        );
      }

      if (rel.resumo?.integridade) {
        const integ = rel.resumo.integridade;
        doc.fillColor(integ.ok ? '#1a7f37' : '#b42318').font('Helvetica-Bold').fontSize(8).text(
          `Integridade da trilha de auditoria: ${integ.ok ? 'ÍNTEGRA' : 'DIVERGENTE — ' + (integ.motivo || '')} (${integ.total ?? 0} registros conferidos)`,
          left,
          26,
          { width: larguraUtil, align: 'right' },
        );
      }

      // Rodapé numerado em todas as páginas
      const range = doc.bufferedPageRange();
      const totalPaginas = range.count;
      for (let p = 0; p < totalPaginas; p++) {
        doc.switchToPage(range.start + p);
        doc.fillColor('#666666').font('Helvetica').fontSize(7.5).text(
          `SIGEP - ${rel.nome} - Página ${p + 1} de ${totalPaginas}`,
          left,
          doc.page.height - doc.page.margins.bottom + 4,
          { width: larguraUtil, align: 'center', lineBreak: false },
        );
      }
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Exporta um relatório já gerado no formato solicitado.
 * @returns {{buffer: Buffer, contentType: string, extensao: string, nomeArquivo: string}}
 */
export async function exportarRelatorio(rel, formato = 'json') {
  const fmt = String(formato || 'json').toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const base = `sigep-${rel.tipo}-${stamp}`;
  if (fmt === 'json') return { buffer: relatorioParaJson(rel), contentType: 'application/json; charset=utf-8', extensao: 'json', nomeArquivo: `${base}.json` };
  if (fmt === 'csv') return { buffer: relatorioParaCsv(rel), contentType: 'text/csv; charset=utf-8', extensao: 'csv', nomeArquivo: `${base}.csv` };
  if (fmt === 'xlsx' || fmt === 'excel') {
    return {
      buffer: await relatorioParaXlsx(rel),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      extensao: 'xlsx',
      nomeArquivo: `${base}.xlsx`,
    };
  }
  if (fmt === 'pdf') return { buffer: await relatorioParaPdf(rel), contentType: 'application/pdf', extensao: 'pdf', nomeArquivo: `${base}.pdf` };
  throw badRequest('FORMATO_INVALIDO', 'Formato de exportação inválido. Utilize json, csv, xlsx ou pdf.');
}

export { POR_TIPO as RELATORIOS_POR_TIPO, enviarRelatorio };

function enviarRelatorio(res, arquivo) {
  res.setHeader('Content-Type', arquivo.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${arquivo.nomeArquivo}"`);
  res.setHeader('Content-Length', arquivo.buffer.length);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(arquivo.buffer);
}
