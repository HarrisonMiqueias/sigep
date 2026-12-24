import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/errors.js';
import { validar } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import {
  alterarSenha,
  cookieRefreshOpcoes,
  definirCookieRefresh,
  limparCookieRefresh,
  login,
  logout,
  montarUsuarioAutorizado,
  renovarSessao,
} from '../services/auth.service.js';
import { obterConfig } from '../services/config.service.js';
import { q1 } from '../config/database.js';
import { auditar } from '../services/auditoria.service.js';

const router = Router();

const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const dispositivoInfo = () => ({
  deviceId: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'true' ? true : undefined,
  secure: cookieRefreshOpcoes().secure,
  sameSite: cookieRefreshOpcoes().sameSite,
});

const loginSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').max(160),
  senha: z.string().min(1, 'Informe a senha.').max(200),
  deviceId: z.string().trim().max(80).optional().nullable(),
  deviceSecret: z.string().max(256).optional().nullable(),
});

const refreshSchema = z.object({
  refreshToken: z.string().max(512).optional().nullable(),
  deviceId: z.string().trim().max(80).optional().nullable(),
  deviceSecret: z.string().max(256).optional().nullable(),
});

function credenciaisTablet(req, body = {}) {
  return {
    deviceId: body.deviceId || req.get('x-device-id') || req.body?.deviceId || null,
    deviceSecret: body.deviceSecret || req.get('x-device-secret') || req.body?.deviceSecret || null,
  };
}

/** POST /api/auth/login — login administrativo ou login do tablet (com deviceId/deviceSecret). */
router.post(
  '/login',
  validar(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, senha, deviceId, deviceSecret } = req.body;
    const resultado = await login({ email, senha, deviceId, deviceSecret }, meta(req));
    definirCookieRefresh(res, resultado.refreshToken, resultado.refreshExpiraEm);
    res.json({
      accessToken: resultado.accessToken,
      refreshExpiraEm: resultado.refreshExpiraEm,
      usuario: resultado.usuario,
    });
  }),
);

/** POST /api/auth/refresh — renova o access token via refresh token rotativo no cookie httpOnly. */
router.post(
  '/refresh',
  validar(refreshSchema),
  asyncHandler(async (req, res) => {
    const token = req.cookies?.sigep_refresh || req.body?.refreshToken || null;
    const { deviceId, deviceSecret } = credenciaisTablet(req, req.body);
    const resultado = await renovarSessao(token, { ...meta(req), deviceId, deviceSecret });
    definirCookieRefresh(res, resultado.refreshToken, resultado.refreshExpiraEm);
    res.json({
      accessToken: resultado.accessToken,
      refreshExpiraEm: resultado.refreshExpiraEm,
      usuario: resultado.usuario,
    });
  }),
);

/** POST /api/auth/logout — revoga a sessão atual e limpa o cookie. */
router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = req.cookies?.sigep_refresh || req.body?.refreshToken || null;
    const resultado = await logout(token, meta(req));
    limparCookieRefresh(res);
    res.json(resultado);
  }),
);

/** GET /api/auth/me — dados do usuário autenticado e configuração mínima da interface. */
router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const usuario = await montarUsuarioAutorizado(req.user, { deviceId: req.user.deviceId });
    const [sistema, instituicao] = await Promise.all([
      obterConfig('sistema', { transaction: undefined }).catch(() => ({})),
      obterConfig('instituicao').catch(() => ({})),
    ]);
    res.json({
      usuario,
      contextoServidor: {
        servidorEm: new Date().toISOString(),
        modoDemonstracao: Boolean(sistema.modo_demonstracao),
        instituicao: { nome: instituicao.nome || 'Câmara Municipal', sigla: instituicao.sigla || '' },
      },
    });
  }),
);

/** POST /api/auth/alterar-senha — troca de senha pelo próprio usuário autenticado. */
router.post(
  '/alterar-senha',
  authenticate,
  validar(
    z.object({
      senhaAtual: z.string().min(1, 'Informe a senha atual.').max(200),
      novaSenha: z.string().min(8, 'A nova senha deve ter ao menos 8 caracteres.').max(200),
    }),
  ),
  asyncHandler(async (req, res) => {
    const resultado = await alterarSenha(req.user, req.body);
    // Auditoria da troca é registrada pelo serviço
    res.json(resultado);
  }),
);

export default router;
