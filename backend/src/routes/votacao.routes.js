import { Router } from 'express';
import { asyncHandler, badRequest, notFound } from '../utils/errors.js';
import { texto } from '../utils/helpers.js';
import { authenticate, exigirPermissao, exigirTablet } from '../middleware/auth.js';
import { q } from '../config/database.js';
import {
  prepararVotacao, atualizarPreparacao, alterarImpedimento, abrirVotacao, registrarVoto,
  encerrarVotacao, cancelarVotacao, registrarDesempate, obterVotacao, listarVotacoesSessao,
} from '../services/votacao.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
const idParam = (req) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  return req.params.id;
};

/** GET /api/votacoes?sessaoId=... — lista votações da sessão (ou recentes, sem filtro). */
router.get('/', authenticate, exigirPermissao('votacoes.ver', 'sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const sessaoId = texto(req.query.sessaoId);
  if (sessaoId) {
    if (!uuidValido(sessaoId)) throw badRequest('ID_INVALIDO', 'Sessão inválida.');
    return res.json({ itens: await listarVotacoesSessao(sessaoId) });
  }
  const itens = await q(
    `SELECT v.id, v.sessao_id, v.titulo, v.modalidade, v.secreta, v.em_bloco, v.turno, v.status,
            v.aberta_em, v.encerra_em, v.encerrada_em, s.numero AS sessao_numero, s.ano AS sessao_ano, s.data AS sessao_data,
            r.resultado, r.sim, r.nao, r.abstencao, r.total_votos, r.desempate_voto
       FROM votacoes v JOIN sessoes s ON s.id = v.sessao_id
       LEFT JOIN votacao_resultados r ON r.votacao_id = v.id
      WHERE s.excluido_em IS NULL ${req.query.status ? 'AND v.status = $1' : ''}
      ORDER BY COALESCE(v.encerrada_em, v.aberta_em, v.criado_em) DESC LIMIT 50`,
    req.query.status ? [texto(req.query.status)] : [],
  );
  return res.json({ itens });
}));

router.post('/', authenticate, exigirPermissao('votacoes.preparar'), asyncHandler(async (req, res) => {
  res.status(201).json(await prepararVotacao(req.body || {}, req.user, meta(req)));
}));

router.get('/:id', authenticate, exigirPermissao('votacoes.ver', 'sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const v = await obterVotacao(idParam(req));
  if (!v) throw notFound('VOTACAO_NAO_ENCONTRADA', 'Votação não encontrada.');
  res.json(v);
}));

router.put('/:id', authenticate, exigirPermissao('votacoes.preparar'), asyncHandler(async (req, res) => {
  res.json(await atualizarPreparacao(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.post('/:id/impedimentos', authenticate, exigirPermissao('votacoes.impedir'), asyncHandler(async (req, res) => {
  const { vereadorId, impedido, motivo } = req.body || {};
  if (!vereadorId) throw badRequest('VEREADOR_OBRIGATORIO', 'Informe o parlamentar.');
  res.json(await alterarImpedimento(idParam(req), { vereadorId, impedido: impedido !== false, motivo }, req.user, meta(req)));
}));

router.post('/:id/abrir', authenticate, exigirPermissao('votacoes.abrir'), asyncHandler(async (req, res) => {
  res.json(await abrirVotacao(idParam(req), req.user, meta(req)));
}));

// O voto só pode ser registrado por tablet ativado e vinculado ao parlamentar (sessão de tablet)
router.post('/:id/votos', authenticate, exigirPermissao('tablet.usar'), exigirTablet, asyncHandler(async (req, res) => {
  const resultado = await registrarVoto(
    { votacaoId: idParam(req), voto: req.body?.voto ?? req.body?.votoNormalizado },
    req.user,
    meta(req),
  );
  res.status(201).json(resultado);
}));

router.post('/:id/encerrar', authenticate, exigirPermissao('votacoes.encerrar'), asyncHandler(async (req, res) => {
  const { resultadoManual, motivo } = req.body || {};
  res.json(await encerrarVotacao(idParam(req), req.user, { resultadoManual, motivo }, meta(req)));
}));

router.post('/:id/cancelar', authenticate, exigirPermissao('votacoes.cancelar'), asyncHandler(async (req, res) => {
  res.json(await cancelarVotacao(idParam(req), { motivo: req.body?.motivo || null }, req.user, meta(req)));
}));

router.post('/:id/desempate', authenticate, exigirPermissao('votacoes.desempate'), asyncHandler(async (req, res) => {
  res.json(await registrarDesempate(idParam(req), { voto: req.body?.voto }, req.user, meta(req)));
}));

export default router;
