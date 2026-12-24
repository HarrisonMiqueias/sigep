import { Router } from 'express';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { obterPainelPublico } from '../services/painel.service.js';
import { obterPainelConfig } from '../services/config.service.js';

const router = Router();
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));

/** Configuração visual pública do telão. */
router.get('/config', asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPainelConfig());
}));

/** Estado público do telão para a sessão informada (rota usada por /painel-plenario/:sessaoId). */
router.get('/:sessaoId', asyncHandler(async (req, res) => {
  if (!uuidValido(req.params.sessaoId)) throw badRequest('ID_INVALIDO', 'Sessão inválida.');
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPainelPublico(req.params.sessaoId));
}));

export default router;
