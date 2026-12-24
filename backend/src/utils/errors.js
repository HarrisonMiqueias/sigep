export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expected = true;
  }
}

export const badRequest = (code, message, details) => new AppError(400, code, message, details);
export const unauthorized = (code, message, details) => new AppError(401, code, message, details);
export const forbidden = (code, message, details) => new AppError(403, code, message, details);
export const notFound = (code = 'NAO_ENCONTRADO', message = 'Registro não encontrado.', details) =>
  new AppError(404, code, message, details);
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const unprocessable = (code, message, details) => new AppError(422, code, message, details);
export const tooMany = (code, message, details) => new AppError(429, code, message, details);

export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
