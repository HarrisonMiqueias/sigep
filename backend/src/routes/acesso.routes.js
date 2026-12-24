import { Router } from 'express';
import { asyncHandler } from '../utils/errors.js';
import { paginacao, respostaLista, paraBool, texto } from '../utils/helpers.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  catalogoPermissoes, listarPerfis, obterPerfil, criarPerfil, atualizarPerfil, excluirPerfil,
  listarUsuarios, obterUsuario, criarUsuario, atualizarUsuario, redefinirSenha, excluirUsuario,
  listarDispositivos, obterDispositivo, criarDispositivo, atualizarDispositivo, vincularDispositivo,
  regenerarCodigoAtivacao, bloquearDispositivo, desbloquearDispositivo, desvincularDispositivo,
  excluirDispositivo, ativarDispositivo,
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

/* -------------------------------- DISPOSITIVOS ------------------------------ */
// Ativação pública do tablet: consome código de ativação + segredo gerado no cliente
router.post('/dispositivos/ativar', asyncHandler(async (req, res) => {
  const { codigoAtivacao: codigo, deviceSecret, versaoApp } = req.body || {};
  const resultado = await ativarDispositivo({ codigoAtivacao: codigo, deviceSecret }, { ...meta(req), versaoApp });
  res.json(resultado);
}));

router.get('/dispositivos', authenticate, exigirPermissao('dispositivos.ver', 'dispositivos.gerenciar', 'sessoes.operar'), asyncHandler(async (req, res) => {
  res.json({
    itens: await listarDispositivos({
      situacao: texto(req.query.situacao) || undefined,
      texto: texto(req.query.texto) || undefined,
    }),
  });
}));
router.get('/dispositivos/:id', authenticate, exigirPermissao('dispositivos.ver', 'dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  const d = await obterDispositivo(idParam(req));
  if (!d) throw notFound('DISPOSITIVO_NAO_ENCONTRADO', 'Dispositivo não encontrado.');
  res.json(d);
}));
router.post('/dispositivos', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarDispositivo(req.body, req.user, meta(req)));
}));
router.put('/dispositivos/:id', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarDispositivo(idParam(req), req.body, req.user, meta(req)));
}));
router.post('/dispositivos/:id/vincular', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await vincularDispositivo(idParam(req), req.body, req.user, meta(req)));
}));
router.post('/dispositivos/:id/regenerar-codigo', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await regenerarCodigoAtivacao(idParam(req), req.user, meta(req)));
}));
router.post('/dispositivos/:id/bloquear', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await bloquearDispositivo(idParam(req), req.user, meta(req)));
}));
router.post('/dispositivos/:id/desbloquear', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await desbloquearDispositivo(idParam(req), req.user, meta(req)));
}));
router.post('/dispositivos/:id/desvincular', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await desvincularDispositivo(idParam(req), req.user, meta(req)));
}));
router.delete('/dispositivos/:id', authenticate, exigirPermissao('dispositivos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirDispositivo(idParam(req), req.user, meta(req)));
}));

export default router;
