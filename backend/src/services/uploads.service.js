import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import env from '../config/env.js';
import { badRequest } from '../utils/errors.js';
import { uuid } from '../utils/helpers.js';

export const MAX_FOTO_BYTES = 3 * 1024 * 1024;
export const MAX_DOCUMENTO_BYTES = 15 * 1024 * 1024;

const assinaturas = {
  png: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a,
  jpeg: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  pdf: (b) => b.length > 5 && b.subarray(0, 5).toString('ascii') === '%PDF-',
};

const META = {
  png: { ext: 'png', mime: 'image/png' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  webp: { ext: 'webp', mime: 'image/webp' },
  pdf: { ext: 'pdf', mime: 'application/pdf' },
};

export function detectarTipoArquivo(buffer) {
  for (const [tipo, teste] of Object.entries(assinaturas)) {
    if (teste(buffer)) return META[tipo];
  }
  return null;
}

function nomeOriginalSeguro(nome) {
  return path
    .basename(String(nome || 'arquivo'))
    .replace(/[\u0000-\u001f\u007f"'<>|:*?\\/]/g, '_')
    .slice(0, 180);
}

export async function garantirDiretorioUploads() {
  await fsp.mkdir(env.uploadsDir, { recursive: true });
}

/** Valida o conteúdo real do arquivo (assinatura binária), ignorando o mimetype declarado pelo cliente. */
export function validarConteudo(buffer, permitidos) {
  if (!buffer || !buffer.length) throw badRequest('ARQUIVO_VAZIO', 'O arquivo enviado está vazio.');
  const meta = detectarTipoArquivo(buffer);
  const aliases = { jpg: ['jpg', 'jpeg'], jpeg: ['jpg', 'jpeg'] };
  const permitido = meta && permitidos.some((p) => (aliases[p] || [p]).includes(meta.ext));
  if (!permitido) {
    throw badRequest(
      'ARQUIVO_NAO_PERMITIDO',
      `Tipo de arquivo não permitido. Formatos aceitos: ${[...new Set(permitidos.map((p) => (p === 'jpg' ? 'jpeg' : p)))].map((p) => p.toUpperCase()).join(', ')}.`,
    );
  }
  return meta;
}

/**
 * Salva um arquivo validado em STORAGE_DIR/uploads com nome aleatório (nunca usa o nome do cliente no caminho).
 * @returns {{url: string, nomeOriginal: string, mime: string, tamanho: number}}
 */
export async function salvarArquivo(buffer, originalname, permitidos = ['png', 'jpeg', 'webp', 'pdf']) {
  const meta = validarConteudo(buffer, permitidos);
  await garantirDiretorioUploads();
  const nome = `${uuid()}.${meta.ext}`;
  await fsp.writeFile(path.join(env.uploadsDir, nome), buffer, { flag: 'wx', mode: 0o640 });
  return {
    url: `/uploads/${nome}`,
    nomeOriginal: nomeOriginalSeguro(originalname),
    mime: meta.mime,
    tamanho: buffer.length,
  };
}

/** Salva especificamente uma foto oficial (somente imagem raster; sem SVG). */
export async function salvarFoto(file) {
  if (!file?.buffer) throw badRequest('ARQUIVO_OBRIGATORIO', 'Selecione uma foto para enviar.');
  const permitidos = ['png', 'jpeg', 'webp'];
  const salvo = await salvarArquivo(file.buffer, file.originalname, permitidos);
  return salvo;
}

/** Remove um arquivo previamente salvo a partir da URL pública `/uploads/<nome>`. */
export async function removerArquivoPorUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const m = /^\/uploads\/([a-f0-9-]+\.(?:png|jpg|webp|pdf))$/i.exec(url.trim());
  if (!m) return false;
  const alvo = path.resolve(env.uploadsDir, m[1]);
  const base = path.resolve(env.uploadsDir) + path.sep;
  if (!alvo.startsWith(base)) return false;
  try {
    await fsp.unlink(alvo);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

function criarUploader(limiteBytes) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limiteBytes, files: 1, fields: 12 },
    fileFilter: (req, file, cb) => {
      // Filtro inicial pelo mimetype declarado; a validação definitiva usa os bytes reais.
      const aceitos = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'application/octet-stream'];
      if (aceitos.includes(file.mimetype)) return cb(null, true);
      return cb(badRequest('MIMETYPE_NAO_PERMITIDO', 'Tipo de arquivo não suportado. Envie PNG, JPEG, WebP ou PDF.'));
    },
  });
}

/** Middleware de upload de foto (campo `foto`, até 3 MB). */
export const uploadFotoMiddleware = criarUploader(MAX_FOTO_BYTES).single('foto');

/** Middleware de upload de documento (campo `arquivo`, até 15 MB). */
export const uploadDocumentoMiddleware = criarUploader(MAX_DOCUMENTO_BYTES).single('arquivo');

/** Lê um arquivo salvo (para download autenticado, se necessário). */
export function caminhoSeguroUpload(nome) {
  if (!/^[a-f0-9-]+\.(?:png|jpg|webp|pdf)$/i.test(String(nome || ''))) return null;
  const alvo = path.resolve(env.uploadsDir, nome);
  if (!alvo.startsWith(path.resolve(env.uploadsDir) + path.sep)) return null;
  if (!fs.existsSync(alvo)) return null;
  return alvo;
}
