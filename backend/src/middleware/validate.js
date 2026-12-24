import { AppError } from '../utils/errors.js';

/**
 * Valida e sanitiza req[source] com um schema Zod.
 * Campos desconhecidos são descartados (proteção contra mass assignment).
 */
export function validar(schema, fonte = 'body') {
  return (req, res, next) => {
    const resultado = schema.safeParse(req[fonte] ?? {});
    if (!resultado.success) {
      const detalhes = resultado.error.issues.map((i) => ({
        campo: i.path.join('.') || fonte,
        mensagem: i.message,
      }));
      return next(new AppError(422, 'DADOS_INVALIDOS', 'Verifique os campos informados.', detalhes));
    }
    req[fonte] = resultado.data;
    return next();
  };
}

/** Valida query params (valores chegam como string). */
export function validarQuery(schema) {
  return (req, res, next) => {
    const resultado = schema.safeParse(req.query ?? {});
    if (!resultado.success) {
      const detalhes = resultado.error.issues.map((i) => ({
        campo: i.path.join('.') || 'query',
        mensagem: i.message,
      }));
      return next(new AppError(422, 'PARAMETROS_INVALIDOS', 'Parâmetros de consulta inválidos.', detalhes));
    }
    req.queryValidada = resultado.data;
    return next();
  };
}
