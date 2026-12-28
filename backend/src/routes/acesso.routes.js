import { Router } from 'express';
import { asyncHandler } from '../utils/errors.js';
import { paginacao, respostaLista, paraBool, texto } from '../utils/helpers.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  catalogoPermissoes, listarPerfis, obterPerfil, criarPerfil, atualizarPerfil, excluirPerfil,
  listarUsuarios, obterUsuario, criarUsuario, atualizarUsuario, redefinirSenha, excluirUsuario,
} from '../services/acesso.service.js';
import { notFound, badRequest } from '../utils/errors.js';


const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const idParam = (req) => {
  const id = req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  }
  return id;
};

/* --------------------------- PERFIS / PERMISSÕES --------------------------- */
router.get('/permissoes', authenticate, asyncHandler(async (req, res) => {
  res.json({ itens: await catalogoPermissoes() });
}));

router.get('/perfis', authenticate, exigirPermissao('perfis.ver', 'usuarios.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarPerfis() });
}));
router.get('/perfis/:id', authenticate, exigirPermissao('perfis.ver', 'usuarios.ver'), asyncHandler(async (req, res) => {
  const p = await obterPerfil(idParam(req));
  if (!p) throw notFound('PERFIL_NAO_ENCONTRADO', 'Perfil não encontrado.');
  res.json(p);
}));
router.post('/perfis', authenticate, exigirPermissao('perfis.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarPerfil(req.body, req.user, meta(req)));
}));
router.put('/perfis/:id', authenticate, exigirPermissao('perfis.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarPerfil(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/perfis/:id', authenticate, exigirPermissao('perfis.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirPerfil(idParam(req), req.user, meta(req)));
}));

/* --------------------------------- USUÁRIOS -------------------------------- */
router.get('/usuarios', authenticate, exigirPermissao('usuarios.ver'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 20, limiteMax: 100 });
  const { itens, total } = await listarUsuarios(
    {
      texto: texto(req.query.texto) || undefined,
      ativo: req.query.ativo !== undefined && req.query.ativo !== '' ? paraBool(req.query.ativo) : undefined,
      perfilId: texto(req.query.perfilId) || undefined,
    },
    pag,
  );
  res.json(respostaLista(itens, total, pag));
}));
router.get('/usuarios/:id', authenticate, exigirPermissao('usuarios.ver'), asyncHandler(async (req, res) => {
  const u = await obterUsuario(idParam(req));
  if (!u) throw notFound('USUARIO_NAO_ENCONTRADO', 'Usuário não encontrado.');
  res.json(u);
}));
router.post('/usuarios', authenticate, exigirPermissao('usuarios.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarUsuario(req.body, req.user, meta(req)));
}));
router.put('/usuarios/:id', authenticate, exigirPermissao('usuarios.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarUsuario(idParam(req), req.body, req.user, meta(req)));
}));
router.post('/usuarios/:id/redefinir-senha', authenticate, exigirPermissao('usuarios.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await redefinirSenha(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/usuarios/:id', authenticate, exigirPermissao('usuarios.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirUsuario(idParam(req), req.user, meta(req)));
}));

export default router;
