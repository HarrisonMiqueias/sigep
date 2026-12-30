import { Router } from 'express';
import { asyncHandler, badRequest, forbidden, notFound } from '../utils/errors.js';
import { authenticate, exigirTablet } from '../middleware/auth.js';
import { q, q1 } from '../config/database.js';
import { obterSessaoAtiva, registrarPresencaTablet, registrarSaidaTablet, registrarRetornoTablet } from '../services/presenca.service.js';
import { montarEstadoSessaoStaff } from '../services/sessao.service.js';
import { obterVotacao, listarVotacoesSessao } from '../services/votacao.service.js';
import { montarEstadoDiscursos, listarInscricoes, inscrever, solicitarAparte, responderAparte } from '../services/discurso.service.js';
import { calcularQuorumSessao } from '../services/quorum.service.js';
import { uploadFotoMiddleware, salvarFoto } from '../services/uploads.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
const idParam = (req) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  return req.params.id;
};
const sessaoIdParam = (req) => {
  if (!uuidValido(req.params.sessaoId)) throw badRequest('ID_INVALIDO', 'Sessão inválida.');
  return req.params.sessaoId;
};

router.use(authenticate, exigirTablet);

router.post('/foto', uploadFotoMiddleware, asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('ARQUIVO_OBRIGATORIO', 'Selecione uma imagem para enviar (campo "foto").');
  const foto = await salvarFoto(req.file);
  const vereadorId = req.user.vereadorId;
  const atual = await q1(
    'UPDATE vereadores SET foto_url = $2, atualizado_em = now() WHERE id = $1 AND excluido_em IS NULL RETURNING id, foto_url',
    [vereadorId, foto.url],
  );
  if (!atual) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
  res.status(201).json({ url: foto.url });
}));

/**
 * GET /api/tablet/contexto — estado completo para o tablet parlamentar:
 * sessão ativa, presença própria, quórum, votação aberta (com a situação do próprio voto),
 * pronunciamentos e inscrições. O relógio oficial é sempre o do servidor.
 */
router.get('/contexto', asyncHandler(async (req, res) => {
  const vereadorId = req.user.vereadorId;
  const sessao = await obterSessaoAtiva();
  if (!sessao) {
    const vereador = await q1('SELECT id, nome_parlamentar, foto_url FROM vereadores WHERE id = $1', [vereadorId]);
    return res.json({
      vereador: {
        id: vereadorId,
        nome: vereador?.nome_parlamentar || req.user.nome,
        fotoUrl: vereador?.foto_url || null,
      },
      sessao: null,
      presenca: null,
      quorum: null,
      votacaoAberta: null,
      votacoes: [],
      discursos: null,
      inscricoes: [],
      servidorEm: new Date().toISOString(),
    });
  }
  const sessaoId = sessao.id;
  const [estado, quorum, votacoes, discursos, inscricoes] = await Promise.all([
    montarEstadoSessaoStaff(sessaoId),
    calcularQuorumSessao(sessaoId),
    listarVotacoesSessao(sessaoId),
    montarEstadoDiscursos(sessaoId),
    listarInscricoes(sessaoId),
  ]);
  const presenca = (estado.presencas || []).find((p) => p.vereador_id === vereadorId) || null;
  const abertaResumo = votacoes.find((v) => v.status === 'aberta') || null;
  let votacaoAberta = null;
  if (abertaResumo) {
    const completa = await obterVotacao(abertaResumo.id);
    const minha = completa.participantes.find((p) => p.vereador_id === vereadorId) || null;
    const meuVotoPublico = completa.votos?.find((v) => v.vereador_id === vereadorId)?.voto || null;
    votacaoAberta = {
      id: completa.id,
      titulo: completa.titulo,
      modalidade: completa.modalidade,
      secreta: completa.secreta,
      emBloco: completa.em_bloco,
      turno: completa.turno,
      status: completa.status,
      abertaEm: completa.aberta_em,
      encerraEm: completa.encerra_em,
      duracaoSeg: completa.duracao_seg,
      regras: {
        tipoMaioria: completa.regras?.tipo_maioria,
        permitirAbstencao: completa.regras?.permitir_abstencao !== false,
        permitirPresidente: completa.regras?.permitir_presidente !== false,
        quorumPresenca: completa.regras?.quorum_presenca || false,
      },
      materias: completa.materias.map((m) => ({
        materiaId: m.materia_id, numero: m.numero, ano: m.ano, ementa: m.ementa,
        tipoSigla: m.tipo_sigla, tipoNome: m.tipo_nome,
      })),
      minhaParticipacao: minha
        ? { situacao: minha.situacao, motivo: minha.motivo || null, jaVotou: Boolean(minha.votou_em), voto: completa.secreta ? null : meuVotoPublico }
        : null,
      // Em votação aberta, o placar parcial só é exibido em nominal pública
      contagem: completa.secreta || completa.modalidade === 'simbolica' ? null : {
        sim: completa.contagem.sim, nao: completa.contagem.nao, abstencao: completa.contagem.abstencao, totalVotos: completa.contagem.totalVotos,
      },
      totalAptos: completa.totais.totalAptos,
      servidorEm: completa.servidorEm,
    };
  }

  const vereador = await q1('SELECT id, nome_parlamentar, foto_url FROM vereadores WHERE id = $1', [vereadorId]);
  res.json({
    vereador: {
      id: req.user.vereadorId,
      nome: vereador?.nome_parlamentar || req.user.nome,
      fotoUrl: vereador?.foto_url || null,
    },
    sessao: {
      id: sessao.id, numero: sessao.numero, ano: sessao.ano, titulo: sessao.titulo, data: sessao.data,
      tipoNome: sessao.tipo_nome, tipoSigla: sessao.tipo_sigla, situacao: sessao.situacao,
      etapaAtualChave: sessao.etapa_atual_chave, inicioEm: sessao.inicio_em, local: sessao.local,
    },
    etapas: estado.etapas,
    presenca,
    quorum: {
      totalMembros: quorum.totalMembros,
      presentes: quorum.presentes,
      quorumAbertura: quorum.quorumAbertura,
      quorumDeliberacao: quorum.quorumDeliberacao,
      situacaoDeliberacao: quorum.situacaoDeliberacao,
    },
    votacaoAberta,
    votacoes: votacoes.map((v) => ({
      id: v.id, titulo: v.titulo, modalidade: v.modalidade, secreta: v.secreta, status: v.status,
      turno: v.turno, abertaEm: v.aberta_em, encerradaEm: v.encerrada_em,
      resultado: v.resultado || null, sim: v.sim, nao: v.nao, abstencao: v.abstencao, desempateVoto: v.desempate_voto || null,
      materias: v.materias || [],
    })),
    discursos: {
      atual: discursos.atual,
      proximos: discursos.proximos,
      aparteAtivo: discursos.aparteAtivo,
      apartesPendentes: discursos.apartesPendentes,
      inscricoes: (inscricoes || []).map((i) => ({
        id: i.id, ordem: i.ordem, status: i.status, vereador_id: i.vereador_id,
        nome_parlamentar: i.nome_parlamentar, tipo_nome: i.tipo_nome, tempo_solicitado_seg: i.tempo_solicitado_seg,
        minha: i.vereador_id === vereadorId,
      })),
      alertasSeg: discursos.alertasSeg,
    },
    tiposDiscursos: await q(
      `SELECT id, nome, slug, tempo_padrao_seg, tempo_max_seg
         FROM tipos_discursos
        WHERE ativo = true AND excluido_em IS NULL
        ORDER BY nome`,
    ),
    servidorEm: new Date().toISOString(),
  });
}));

/* ------------------------------- PRESENÇA ------------------------------- */
router.post('/sessoes/:sessaoId/presenca', asyncHandler(async (req, res) => {
  const r = await registrarPresencaTablet({ sessaoId: sessaoIdParam(req), user: req.user, ip: req.ip, userAgent: req.get('user-agent') || null });
  res.status(201).json(r);
}));
router.post('/sessoes/:sessaoId/saida', asyncHandler(async (req, res) => {
  res.json(await registrarSaidaTablet({ sessaoId: sessaoIdParam(req), user: req.user, ip: req.ip, userAgent: req.get('user-agent') || null }));
}));
router.post('/sessoes/:sessaoId/retorno', asyncHandler(async (req, res) => {
  res.json(await registrarRetornoTablet({ sessaoId: sessaoIdParam(req), user: req.user, ip: req.ip, userAgent: req.get('user-agent') || null }));
}));

/* ------------------------------ DISCURSOS ------------------------------- */
router.post('/discursos/inscricoes', asyncHandler(async (req, res) => {
  const d = req.body || {};
  if (!uuidValido(d.sessaoId) || !uuidValido(d.tipoDiscursoId)) throw badRequest('DADOS_INCOMPLETOS', 'Informe a sessão e o tipo de pronunciamento.');
  const inscricao = await inscrever(
    { sessaoId: d.sessaoId, vereadorId: req.user.vereadorId, tipoDiscursoId: d.tipoDiscursoId, materiaId: d.materiaId || null, tempoSolicitadoSeg: d.tempoSolicitadoSeg ?? null },
    req.user,
    meta(req),
  );
  res.status(201).json(inscricao);
}));

router.post('/discursos/:id/apartes', asyncHandler(async (req, res) => {
  res.status(201).json(await solicitarAparte({ discursoId: idParam(req), tempoSeg: req.body?.tempoSeg ?? null }, req.user, meta(req)));
}));

router.post('/discursos/apartes/:id/responder', asyncHandler(async (req, res) => {
  const aparteId = idParam(req);
  const aparte = await q1(
    `SELECT a.id, d.vereador_id AS orador_id FROM discurso_apartes a JOIN discursos d ON d.id = a.discurso_id WHERE a.id = $1`,
    [aparteId],
  );
  if (!aparte) throw notFound('APARTE_NAO_ENCONTRADO', 'Aparte não encontrado.');
  if (aparte.orador_id !== req.user.vereadorId) throw forbidden('SOMENTE_ORADOR', 'Somente o orador pode responder a este aparte.');
  res.json(await responderAparte(aparteId, { autorizar: Boolean(req.body?.autorizar), tempoSeg: req.body?.tempoSeg ?? null }, req.user, meta(req)));
}));

export default router;
