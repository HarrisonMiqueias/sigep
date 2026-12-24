import { Router } from 'express';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { texto } from '../utils/helpers.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  listarInscricoes, montarEstadoDiscursos, inscrever, reordenarInscricoes, cancelarInscricao,
  iniciarDiscurso, pausarDiscurso, retomarDiscurso, adicionarTempoDiscurso, encerrarDiscurso,
  solicitarAparte, responderAparte, encerrarAparte,
} from '../services/discurso.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
const idParam = (req) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  return req.params.id;
};
const sessaoQuery = (req) => {
  const s = texto(req.query.sessaoId);
  if (!uuidValido(s)) throw badRequest('SESSAO_OBRIGATORIA', 'Informe a sessão.');
  return s;
};

/** GET /api/discursos?sessaoId=... — estado do painel de discursos e inscrições. */
router.get('/', authenticate, exigirPermissao('discursos.ver', 'discursos.operar', 'sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const sessaoId = sessaoQuery(req);
  const [estado, inscricoes] = await Promise.all([
    montarEstadoDiscursos(sessaoId),
    listarInscricoes(sessaoId, { somenteAtivas: req.query.todas !== '1' }),
  ]);
  res.json({ ...estado, inscricoes });
}));

router.post('/inscricoes', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  const d = req.body || {};
  if (!d.sessaoId || !d.tipoDiscursoId) throw badRequest('DADOS_INCOMPLETOS', 'Informe sessão, parlamentar e tipo de pronunciamento.');
  const inscricao = await inscrever(
    { sessaoId: d.sessaoId, vereadorId: d.vereadorId, tipoDiscursoId: d.tipoDiscursoId, materiaId: d.materiaId || null, tempoSolicitadoSeg: d.tempoSolicitadoSeg ?? null },
    req.user,
    meta(req),
  );
  res.status(201).json(inscricao);
}));

router.put('/inscricoes/reordenar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  const { sessaoId, ids } = req.body || {};
  if (!uuidValido(sessaoId) || !Array.isArray(ids)) throw badRequest('DADOS_INVALIDOS', 'Informe a sessão e a nova ordem.');
  res.json(await reordenarInscricoes(sessaoId, { ids }, req.user, meta(req)));
}));

router.delete('/inscricoes/:id', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await cancelarInscricao(idParam(req), req.user, meta(req)));
}));

router.post('/iniciar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.status(201).json(await iniciarDiscurso(req.body || {}, req.user, meta(req)));
}));

router.post('/:id/pausar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await pausarDiscurso(idParam(req), req.user, meta(req)));
}));

router.post('/:id/retomar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await retomarDiscurso(idParam(req), req.user, meta(req)));
}));

router.post('/:id/tempo', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await adicionarTempoDiscurso(idParam(req), req.body?.segundos, req.user, meta(req)));
}));

router.post('/:id/encerrar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await encerrarDiscurso(idParam(req), req.user, { motivo: req.body?.motivo || null }, meta(req)));
}));

router.post('/:id/apartes', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.status(201).json(await solicitarAparte({ discursoId: idParam(req), tempoSeg: req.body?.tempoSeg ?? null }, req.user, meta(req)));
}));

router.post('/apartes/:id/responder', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await responderAparte(idParam(req), { autorizar: Boolean(req.body?.autorizar), tempoSeg: req.body?.tempoSeg ?? null }, req.user, meta(req)));
}));

router.post('/apartes/:id/encerrar', authenticate, exigirPermissao('discursos.operar'), asyncHandler(async (req, res) => {
  res.json(await encerrarAparte(idParam(req), req.user, meta(req)));
}));

export default router;
