import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/errors.js';
import { paginacao, respostaLista, paraBool, texto } from '../utils/helpers.js';
import { validar, validarQuery } from '../middleware/validate.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  listarPartidos, criarPartido, atualizarPartido, excluirPartido,
  listarLegislaturas, criarLegislatura, atualizarLegislatura, excluirLegislatura,
  listarVereadores, obterVereador, obterCpfVereador, criarVereador, atualizarVereador, excluirVereador,
  criarVinculo, encerrarVinculo,
  listarMesa, criarMembroMesa, atualizarMembroMesa, excluirMembroMesa,
  listarComissoes, criarComissao, atualizarComissao, excluirComissao,
  listarTipos, criarTipo, atualizarTipo, excluirTipo,
} from '../services/estrutura.service.js';
import { notFound, badRequest } from '../utils/errors.js';
import { q1 } from '../config/database.js';
import { auditar } from '../services/auditoria.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const idParam = (req) => {
  const id = req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  }
  return id;
};

/* ------------------------------ PARTIDOS ------------------------------ */
router.get('/partidos', authenticate, exigirPermissao('partidos.ver'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 100, limiteMax: 200 });
  const { itens, total } = await listarPartidos(
    { texto: texto(req.query.texto) || undefined, ativo: req.query.ativo !== undefined ? paraBool(req.query.ativo) : undefined },
    pag,
  );
  res.json(respostaLista(itens, total, pag));
}));
router.post('/partidos', authenticate, exigirPermissao('partidos.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarPartido(req.body, req.user, meta(req)));
}));
router.put('/partidos/:id', authenticate, exigirPermissao('partidos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarPartido(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/partidos/:id', authenticate, exigirPermissao('partidos.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirPartido(idParam(req), req.user, meta(req)));
}));

/* ---------------------------- LEGISLATURAS ---------------------------- */
router.get('/legislaturas', authenticate, exigirPermissao('legislaturas.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarLegislaturas() });
}));
router.post('/legislaturas', authenticate, exigirPermissao('legislaturas.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarLegislatura(req.body, req.user, meta(req)));
}));
router.put('/legislaturas/:id', authenticate, exigirPermissao('legislaturas.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarLegislatura(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/legislaturas/:id', authenticate, exigirPermissao('legislaturas.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirLegislatura(idParam(req), req.user, meta(req)));
}));

/* ------------------------------ VEREADORES ----------------------------- */
router.get('/vereadores', authenticate, exigirPermissao('vereadores.ver', 'sessoes.ver', 'discursos.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 50, limiteMax: 200 });
  const { itens, total } = await listarVereadores(
    {
      texto: texto(req.query.texto) || undefined,
      situacao: texto(req.query.situacao) || undefined,
      partidoId: texto(req.query.partidoId) || undefined,
      legislaturaId: texto(req.query.legislaturaId) || undefined,
      incluirExcluidos: paraBool(req.query.incluirExcluidos, false),
    },
    pag,
  );
  res.json(respostaLista(itens, total, pag));
}));
router.get('/vereadores/:id', authenticate, exigirPermissao('vereadores.ver', 'sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const v = await obterVereador(idParam(req));
  if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
  res.json(v);
}));
router.get('/vereadores/:id/cpf', authenticate, exigirPermissao('vereadores.ver_cpf'), asyncHandler(async (req, res) => {
  res.json(await obterCpfVereador(idParam(req), req.user, meta(req)));
}));
router.post('/vereadores', authenticate, exigirPermissao('vereadores.criar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarVereador(req.body, req.user, meta(req)));
}));
router.put('/vereadores/:id', authenticate, exigirPermissao('vereadores.editar'), asyncHandler(async (req, res) => {
  res.json(await atualizarVereador(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/vereadores/:id', authenticate, exigirPermissao('vereadores.excluir'), asyncHandler(async (req, res) => {
  res.json(await excluirVereador(idParam(req), req.user, meta(req)));
}));
router.post('/vereadores/:id/vinculos', authenticate, exigirPermissao('vereadores.editar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarVinculo(idParam(req), req.body, req.user, meta(req)));
}));
router.post('/vinculos/:id/encerrar', authenticate, exigirPermissao('vereadores.editar'), asyncHandler(async (req, res) => {
  res.json(await encerrarVinculo(idParam(req), req.body, req.user, meta(req)));
}));

/* ---------------------------- MESA DIRETORA ---------------------------- */
router.get('/mesa-diretora', authenticate, exigirPermissao('mesa.ver', 'sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarMesa({ legislaturaId: texto(req.query.legislaturaId) || undefined }) });
}));
router.post('/mesa-diretora', authenticate, exigirPermissao('mesa.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarMembroMesa(req.body, req.user, meta(req)));
}));
router.put('/mesa-diretora/:id', authenticate, exigirPermissao('mesa.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarMembroMesa(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/mesa-diretora/:id', authenticate, exigirPermissao('mesa.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirMembroMesa(idParam(req), req.user, meta(req)));
}));

/* ------------------------------- COMISSÕES ----------------------------- */
router.get('/comissoes', authenticate, exigirPermissao('comissoes.ver', 'materias.ver', 'sessoes.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarComissoes({ texto: texto(req.query.texto) || undefined }) });
}));
router.post('/comissoes', authenticate, exigirPermissao('comissoes.gerenciar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarComissao(req.body, req.user, meta(req)));
}));
router.put('/comissoes/:id', authenticate, exigirPermissao('comissoes.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await atualizarComissao(idParam(req), req.body, req.user, meta(req)));
}));
router.delete('/comissoes/:id', authenticate, exigirPermissao('comissoes.gerenciar'), asyncHandler(async (req, res) => {
  res.json(await excluirComissao(idParam(req), req.user, meta(req)));
}));

/* ------------------------------- TIPOS -------------------------------- */
const TIPOS = {
  'tipos-sessoes': { tabela: 'tipos_sessoes', ver: ['sessoes.ver', 'painel.ver'], gerenciar: 'configuracoes.editar' },
  'tipos-materias': { tabela: 'tipos_materias', ver: ['materias.ver', 'sessoes.ver'], gerenciar: 'materias.editar' },
  'tipos-discursos': { tabela: 'tipos_discursos', ver: ['discursos.ver', 'discursos.operar'], gerenciar: 'discursos.gerenciar' },
};
for (const [rota, cfg] of Object.entries(TIPOS)) {
  router.get(`/${rota}`, authenticate, exigirPermissao(...cfg.ver), asyncHandler(async (req, res) => {
    res.json({ itens: await listarTipos(cfg.tabela, { incluirInativos: paraBool(req.query.incluirInativos, false) }) });
  }));
  router.post(`/${rota}`, authenticate, exigirPermissao(cfg.gerenciar), asyncHandler(async (req, res) => {
    res.status(201).json(await criarTipo(cfg.tabela, req.body, req.user, meta(req)));
  }));
  router.put(`/${rota}/:id`, authenticate, exigirPermissao(cfg.gerenciar), asyncHandler(async (req, res) => {
    res.json(await atualizarTipo(cfg.tabela, idParam(req), req.body, req.user, meta(req)));
  }));
  router.delete(`/${rota}/:id`, authenticate, exigirPermissao(cfg.gerenciar), asyncHandler(async (req, res) => {
    res.json(await excluirTipo(cfg.tabela, idParam(req), req.user, meta(req)));
  }));
}

export default router;
