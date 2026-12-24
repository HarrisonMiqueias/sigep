import fs from 'node:fs';
import path from 'node:path';
import winston from 'winston';
import env from './env.js';

fs.mkdirSync(env.logsDir, { recursive: true });

const { combine, timestamp, printf, json, errors } = winston.format;

const consoleFormat = printf(({ level, message, timestamp: ts, stack, ...meta }) => {
  const extras = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  return `${ts} [${level}] ${stack || message}${extras}`;
});

export const logger = winston.createLogger({
  level: env.logLevel,
  format: combine(timestamp(), errors({ stack: true }), json()),
  defaultMeta: { servico: 'sigep-backend' },
  transports: [
    new winston.transports.File({
      filename: path.join(env.logsDir, 'erros.log'),
      level: 'error',
      maxsize: 5 * 1024 * 1024,
      maxFiles: 5,
      tailable: true,
    }),
    new winston.transports.File({
      filename: path.join(env.logsDir, 'aplicacao.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 10,
      tailable: true,
    }),
  ],
  exitOnError: false,
});

if (!env.isTest) {
  logger.add(
    new winston.transports.Console({
      format: combine(timestamp({ format: 'HH:mm:ss' }), winston.format.colorize(), consoleFormat),
    }),
  );
}

export default logger;
