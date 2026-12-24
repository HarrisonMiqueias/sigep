import { Router } from 'express';
import { asyncHandler, badRequest } from '../utils/errors.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import { uploadFotoMiddleware, salvarFoto } from '../services/uploads.service.js';
import { auditar } from '../services/auditoria.service.js';

const router = Router();

/**
 * POST /api/uploads/foto — upload de foto oficial (PNG/JPEG/WebP, até 3 MB).
 * O conteúdo é validado pelos bytes reais (assinatura) e salvo com nome aleatório.
 */
router.post(
  '/foto',
  authenticate,
  exigirPermissao('arquivos.enviar'),
  uploadFotoMiddleware,
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('ARQUIVO_OBRIGATORIO', 'Selecione uma imagem para enviar (campo "foto").');
    const foto = await salvarFoto(req.file);
    await auditar({
      usuario: req.user, acao: 'arquivo.foto_enviada', modulo: 'arquivos', entidade: 'upload', entidadeId: foto.url,
      descricao: 'Foto oficial enviada.', dados: { url: foto.url, mime: foto.mime, tamanho: foto.tamanho },
      ip: req.ip || null, userAgent: req.get('user-agent') || null,
    });
    res.status(201).json(foto);
  }),
);

export default router;
