import { Router } from 'express';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { obterPainelPublico, obterPortalHome } from '../services/painel.service.js';

const router = Router();
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));

router.get('/portal', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPortalHome());
}));

router.get('/sessoes/:id/painel', asyncHandler(async (req, res) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Sessão inválida.');
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPainelPublico(req.params.id));
}));

router.get('/sessoes/:id', asyncHandler(async (req, res) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Sessão inválida.');
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPainelPublico(req.params.id));
}));

export default router;
