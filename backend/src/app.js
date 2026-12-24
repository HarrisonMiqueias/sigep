import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import env from './config/env.js';
import { q1 } from './config/database.js';
import { montarRotasApi } from './routes/index.js';
import { rotaNaoEncontrada, tratarErros } from './middleware/error.js';
import { garantirDiretorioUploads } from './services/uploads.service.js';

export function criarApp() {
  const app = express();

  if (env.trustProxy) app.set('trust proxy', env.trustProxy);
  app.disable('x-powered-by');

  // Cabeçalhos de segurança. CSP restritiva é aplicada também aos arquivos servidos.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'", ...env.corsOrigins],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: env.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    }),
  );

  const origensPermitidas = new Set(env.corsOrigins);
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        if (origensPermitidas.has(origin)) return cb(null, true);
        if (!env.isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Device-Id', 'X-Device-Secret', 'X-Requested-With'],
      maxAge: 600,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Limite geral de requisições por IP (proteção contra abuso/força bruta)
  const limiteGeral = rateLimit({
    windowMs: 60 * 1000,
    limit: env.isTest ? 20000 : 1200,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { erro: { codigo: 'MUITAS_REQUISICOES', mensagem: 'Muitas requisições em pouco tempo. Aguarde e tente novamente.' } },
  });
  app.use('/api', limiteGeral);

  // Logs de acesso básicos (sem corpo de requisição)
  app.use('/api', (req, res, next) => {
    const inicio = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      try {
        // eslint-disable-next-line no-console
        if (process.env.HTTP_LOG === '1') {
          console.log(`[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} ${Date.now() - inicio}ms`);
        }
      } catch { /* ignore */ }
    });
    next();
  });

  // Arquivos enviados: nomes aleatórios, sem listagem de diretório e com nosniff
  const uploadsDir = env.uploadsDir;
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use(
    '/uploads',
    express.static(uploadsDir, {
      index: false,
      dotfiles: 'deny',
      fallthrough: false,
      maxAge: '7d',
      immutable: true,
      setHeaders(res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    }),
  );

  app.get('/api/health', async (req, res) => {
    let banco = false;
    try {
      await q1('SELECT 1 AS ok');
      banco = true;
    } catch { /* banco indisponível */ }
    res.status(banco ? 200 : 503).json({
      status: banco ? 'ok' : 'degradado',
      banco,
      versao: '1.0.0',
      ambiente: env.nodeEnv,
      servidorEm: new Date().toISOString(),
    });
  });

  app.use('/api', montarRotasApi());

  // Em produção (ex.: Render), o próprio backend pode servir o build do frontend,
  // mantendo frontend, API, uploads e Socket.IO na mesma origem.
  const frontendDist = path.resolve(
    process.env.FRONTEND_DIST || path.join(env.backendRoot, '..', 'frontend', 'dist'),
  );
  const frontendIndex = path.join(frontendDist, 'index.html');
  if (!env.isTest && fs.existsSync(frontendIndex)) {
    app.use(
      express.static(frontendDist, {
        index: false,
        dotfiles: 'deny',
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/uploads') ||
        req.path.startsWith('/socket.io') ||
        path.extname(req.path)
      ) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(frontendIndex);
    });
  }

  app.use(rotaNaoEncontrada);
  app.use(tratarErros);

  return app;
}

export default criarApp;
