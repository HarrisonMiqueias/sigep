import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/errors.js';
import { validar } from '../middleware/validate.js';
import { authenticate } from '../middleware/auth.js';
import {
  alterarSenha,
  definirCookieRefresh,
  limparCookieRefresh,
  login,
  logout,
  montarUsuarioAutorizado,
  renovarSessao,
} from '../services/auth.service.js';
import { obterConfig } from '../services/config.service.js';

const router = Router();

const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });

const loginSchema = z.object({
  email: z.string().trim().email('Informe um e-mail válido.').max(160),
  senha: z.string().min(1, 'Informe a senha.').max(200),
});

const refreshSchema = z.object({
  refreshToken: z.string().max(512).optional().nullable(),
});

/** POST /api/auth/login — login por e-mail e senha (administração ou acesso parlamentar). */
router.post(
  '/login',
  validar(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, senha } = req.body;
    const resultado = await login({ email, senha }, meta(req));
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
    const resultado = await renovarSessao(token, meta(req));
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
    const usuario = await montarUsuarioAutorizado(req.user);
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
