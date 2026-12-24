import { Router } from 'express';
import { asyncHandler, badRequest, notFound } from '../utils/errors.js';
import { paginacao, respostaLista, texto } from '../utils/helpers.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  listarMaterias, obterMateria, criarMateria, atualizarMateria, excluirMateria,
  adicionarAutor, removerAutor, registrarTramitacao, adicionarDocumento, removerDocumento,
  obterPautaSessao, adicionarItemPauta, atualizarItemPauta, removerItemPauta, reordenarPauta, publicarPauta,
} from '../services/materia.service.js';
import { uploadDocumentoMiddleware, salvarArquivo } from '../services/uploads.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
const idParam = (req) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  return req.params.id;
};
const subId = (req, nome) => {
  const v = req.params[nome];
  if (!uuidValido(v)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  return v;
};
const sd = (nome) => (typeof nome === 'string' ? nome.trim().toLowerCase() : '');

/* -------------------------------- MATÉRIAS -------------------------------- */
router.get('/materias', authenticate, exigirPermissao('materias.ver', 'sessoes.ver', 'pauta.editar'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 20, limiteMax: 100 });
  const { itens, total } = await listarMaterias(
    {
      tipoMateriaId: texto(req.query.tipoMateriaId) || undefined,
      situacao: texto(req.query.situacao) || undefined,
      ano: req.query.ano ? Number(req.query.ano) : undefined,
      numero: req.query.numero ? Number(req.query.numero) : undefined,
      comissaoId: texto(req.query.comissaoId) || undefined,
      texto: texto(req.query.texto) || undefined,
    },
    pag,
  );
  res.json(respostaLista(itens, total, pag));
}));

router.post('/materias', authenticate, exigirPermissao('materias.criar'), asyncHandler(async (req, res) => {
  res.status(201).json(await criarMateria(req.body || {}, req.user, meta(req)));
}));

router.get('/materias/:id', authenticate, exigirPermissao('materias.ver', 'pauta.editar', 'votacoes.ver'), asyncHandler(async (req, res) => {
  const m = await obterMateria(idParam(req));
  if (!m) throw notFound('MATERIA_NAO_ENCONTRADA', 'Matéria não encontrada.');
  res.json(m);
}));

router.put('/materias/:id', authenticate, exigirPermissao('materias.editar'), asyncHandler(async (req, res) => {
  res.json(await atualizarMateria(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.delete('/materias/:id', authenticate, exigirPermissao('materias.excluir'), asyncHandler(async (req, res) => {
  res.json(await excluirMateria(idParam(req), req.user, meta(req)));
}));

router.post('/materias/:id/autores', authenticate, exigirPermissao('materias.editar'), asyncHandler(async (req, res) => {
  res.status(201).json(await adicionarAutor(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.delete('/materias/:id/autores/:autorId', authenticate, exigirPermissao('materias.editar'), asyncHandler(async (req, res) => {
  res.json(await removerAutor(idParam(req), subId(req, 'autorId'), req.user, meta(req)));
}));

router.post('/materias/:id/tramitacoes', authenticate, exigirPermissao('materias.editar'), asyncHandler(async (req, res) => {
  res.status(201).json(await registrarTramitacao(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.post(
  '/materias/:id/documentos',
  authenticate,
  exigirPermissao('materias.editar'),
  uploadDocumentoMiddleware,
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('ARQUIVO_OBRIGATORIO', 'Selecione um arquivo para anexar.');
    const arquivo = await salvarArquivo(req.file.buffer, req.file.originalname, ['pdf', 'png', 'jpeg', 'webp']);
    const resultado = await adicionarDocumento(
      idParam(req),
      arquivo,
      { titulo: req.body?.titulo, tipo: req.body?.tipo || 'anexo' },
      req.user,
      meta(req),
    );
    res.status(201).json(resultado);
  }),
);

router.delete('/materias/:id/documentos/:documentoId', authenticate, exigirPermissao('materias.editar'), asyncHandler(async (req, res) => {
  res.json(await removerDocumento(idParam(req), subId(req, 'documentoId'), req.user, meta(req)));
}));

/* ---------------------------------- PAUTA --------------------------------- */
router.get('/pautas/:id', authenticate, exigirPermissao('sessoes.ver', 'pauta.editar', 'votacoes.preparar', 'painel.ver'), asyncHandler(async (req, res) => {
  const sessaoId = idParam(req);
  res.json({ pauta: await obterPautaSessao(sessaoId) });
}));

router.post('/pautas/:id/itens', authenticate, exigirPermissao('pauta.editar'), asyncHandler(async (req, res) => {
  res.status(201).json(await adicionarItemPauta(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.put('/pautas/:id/itens/:itemId', authenticate, exigirPermissao('pauta.editar'), asyncHandler(async (req, res) => {
  res.json(await atualizarItemPauta(idParam(req), subId(req, 'itemId'), req.body || {}, req.user, meta(req)));
}));

router.delete('/pautas/:id/itens/:itemId', authenticate, exigirPermissao('pauta.editar'), asyncHandler(async (req, res) => {
  res.json(await removerItemPauta(idParam(req), subId(req, 'itemId'), req.user, meta(req)));
}));

router.put('/pautas/:id/reordenar', authenticate, exigirPermissao('pauta.editar'), asyncHandler(async (req, res) => {
  res.json(await reordenarPauta(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.post('/pautas/:id/publicar', authenticate, exigirPermissao('pauta.publicar'), asyncHandler(async (req, res) => {
  res.json(await publicarPauta(idParam(req), req.user, meta(req)));
}));

export default router;
