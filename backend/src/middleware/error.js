import { ZodError } from 'zod';
import multer from 'multer';
import { AppError } from '../utils/errors.js';
import { logger } from '../config/logger.js';
import { exec } from '../config/database.js';

export function rotaNaoEncontrada(req, res, next) {
  next(new AppError(404, 'ROTA_NAO_ENCONTRADA', `Rota não encontrada: ${req.method} ${req.originalUrl}`));
}

// eslint-disable-next-line no-unused-vars
export function tratarErros(err, req, res, next) {
  let status = 500;
  let codigo = 'ERRO_INTERNO';
  let mensagem = 'Erro interno do servidor. Tente novamente ou contate o administrador.';
  let detalhes;

  if (err instanceof AppError) {
    ({ status, code: codigo, message: mensagem, details: detalhes } = err);
  } else if (err instanceof ZodError) {
    status = 422;
    codigo = 'DADOS_INVALIDOS';
    mensagem = 'Verifique os campos informados.';
    detalhes = err.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message }));
  } else if (err?.name === 'SequelizeUniqueConstraintError') {
    status = 409;
    codigo = 'REGISTRO_DUPLICADO';
    mensagem = 'Já existe um registro com os dados informados.';
    detalhes = (err.errors || []).map((e) => ({ campo: e.path, mensagem: e.message }));
  } else if (err?.name === 'SequelizeForeignKeyConstraintError') {
    status = 409;
    codigo = 'REGISTRO_EM_USO';
    mensagem = 'Operação não permitida: o registro está relacionado a outros registros.';
  } else if (err?.name === 'SequelizeDatabaseError' || err?.parent) {
    const pgCode = err.parent?.code || err.original?.code;
    if (pgCode === '23505') {
      status = 409;
      codigo = 'REGISTRO_DUPLICADO';
      mensagem = 'Já existe um registro com os dados informados.';
    } else if (pgCode === '23503') {
      status = 409;
      codigo = 'REGISTRO_EM_USO';
      mensagem = 'Operação não permitida: existem registros relacionados.';
    } else if (pgCode === '23514' || pgCode === '23502') {
      status = 422;
      codigo = 'DADOS_INCONSISTENTES';
      mensagem = 'Os dados informados violam uma regra de integridade do banco.';
    } else if (pgCode === '55000') {
      status = 409;
      codigo = 'REGISTRO_PROTEGIDO';
      mensagem = 'Registro protegido: histórico e registros de votação não podem ser alterados ou excluídos.';
    } else if (pgCode === '22P02') {
      status = 400;
      codigo = 'FORMATO_INVALIDO';
      mensagem = 'Identificador ou valor em formato inválido.';
    } else {
      status = 500;
      codigo = 'ERRO_BANCO';
      mensagem = 'Erro ao acessar o banco de dados.';
    }
  } else if (err instanceof multer.MulterError) {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    codigo = err.code === 'LIMIT_FILE_SIZE' ? 'ARQUIVO_MUITO_GRANDE' : 'ARQUIVO_INVALIDO';
    mensagem =
      err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo excede o tamanho máximo permitido.' : 'Falha no envio do arquivo.';
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    codigo = 'REQUISICAO_MUITO_GRANDE';
    mensagem = 'Conteúdo da requisição excede o limite permitido.';
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    status = 400;
    codigo = 'JSON_INVALIDO';
    mensagem = 'Corpo da requisição em JSON inválido.';
  }

  if (status >= 500) {
    logger.error('Erro não tratado na requisição', {
      metodo: req.method,
      rota: req.originalUrl,
      usuarioId: req.user?.id || null,
      erro: err?.message,
      stack: err?.stack,
    });
    exec(
      'INSERT INTO logs_sistema (nivel, origem, mensagem, contexto) VALUES ($1,$2,$3,$4::jsonb)',
      ['error', 'http', String(err?.message || err), JSON.stringify({ rota: req.originalUrl, metodo: req.method, stack: err?.stack?.split('\n').slice(0, 6) })],
    ).catch(() => {});
  } else if (status === 403) {
    logger.warn('Acesso negado', { metodo: req.method, rota: req.originalUrl, usuarioId: req.user?.id || null, codigo });
  }

  if (res.headersSent) return;
  res.status(status).json({
    erro: {
      codigo,
      mensagem,
      ...(detalhes !== undefined ? { detalhes } : {}),
    },
  });
}
