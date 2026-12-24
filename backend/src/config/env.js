import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../..');

dotenv.config({ path: process.env.ENV_FILE || path.join(backendRoot, '.env') });

const bool = (v, fallback = false) => {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'sim', 'yes', 'on'].includes(String(v).toLowerCase());
};

const nodeEnv = process.env.NODE_ENV || 'development';
const isTest = nodeEnv === 'test';
const isProd = nodeEnv === 'production';

// Render (e outros PaaS) fornecem a URL completa do PostgreSQL em DATABASE_URL.
// Variáveis DB_* explícitas continuam tendo prioridade quando definidas.
let dbFromUrl = null;
if (process.env.DATABASE_URL) {
  let url;
  try {
    url = new URL(process.env.DATABASE_URL);
  } catch {
    throw new Error('DATABASE_URL inválida.');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error('DATABASE_URL deve usar o protocolo postgresql://');
  }
  const sslmode = url.searchParams.get('sslmode') || '';
  dbFromUrl = {
    host: decodeURIComponent(url.hostname),
    port: Number(url.port || 5432),
    name: decodeURIComponent(url.pathname.replace(/^\//, '')),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: ['require', 'verify-ca', 'verify-full'].includes(sslmode),
  };
}

// Em serviços web do Render, RENDER_EXTERNAL_URL é a URL pública HTTPS do serviço.
const renderExternalUrl = (process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '') || null;
const corsPadrao = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...(renderExternalUrl ? [renderExternalUrl] : []),
].join(',');

const jwtSecret = process.env.JWT_SECRET || (isProd ? '' : 'dev-only-jwt-secret-nao-usar-em-producao');
const piiKey = process.env.PII_KEY || (isProd ? '' : '0'.repeat(64));

if (isProd && (!jwtSecret || jwtSecret.length < 32)) {
  throw new Error('JWT_SECRET ausente ou fraco. Defina um segredo com pelo menos 32 caracteres.');
}
if (isProd && !/^[0-9a-fA-F]{64}$/.test(piiKey)) {
  throw new Error('PII_KEY ausente ou inválida. Gere com: openssl rand -hex 32');
}

const storageDir = path.resolve(backendRoot, process.env.STORAGE_DIR || './storage');

export const env = {
  nodeEnv,
  isTest,
  isProd,
  backendRoot,
  port: Number(process.env.PORT || 4000),
  appUrl: process.env.APP_URL || renderExternalUrl || 'http://localhost:5173',
  corsOrigins: (process.env.CORS_ORIGINS || corsPadrao)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  trustProxy: process.env.TRUST_PROXY || (isProd ? '1' : ''),
  db: {
    host: process.env.DB_HOST || dbFromUrl?.host || '/var/run/postgresql',
    port: Number(process.env.DB_PORT || dbFromUrl?.port || 5432),
    name: isTest
      ? process.env.TEST_DB_NAME || 'sigep_test'
      : process.env.DB_NAME || dbFromUrl?.name || 'sigep',
    user: process.env.DB_USER || dbFromUrl?.user || 'harrison',
    password: process.env.DB_PASSWORD ?? dbFromUrl?.password ?? '',
    ssl: bool(process.env.DB_SSL, dbFromUrl?.ssl ?? false),
    logging: bool(process.env.DB_LOGGING, false),
    poolMax: Number(process.env.DB_POOL_MAX || 20),
  },
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRA_EM || '15m',
  refreshExpiresDays: Number(process.env.REFRESH_EXPIRA_DIAS || 7),
  piiKey,
  cookieSecure: bool(process.env.COOKIE_SECURE, isProd),
  storageDir,
  uploadsDir: path.join(storageDir, 'uploads'),
  logsDir: path.join(storageDir, 'logs'),
  adminEmail: process.env.ADMIN_EMAIL || 'admin@camara.local',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminNome: process.env.ADMIN_NOME || 'Administrador do Sistema',
  logLevel: process.env.LOG_LEVEL || (isTest ? 'error' : 'info'),
  timezone: process.env.TZ_INSTITUCIONAL || 'America/Fortaleza',
  // Parâmetros do Argon2id (OWASP). Em testes reduzimos para acelerar.
  argon2: isTest
    ? { memoryCost: 4096, timeCost: 1, parallelism: 1 }
    : { memoryCost: 19456, timeCost: 2, parallelism: 1 },
  maxTentativasLogin: 5,
  bloqueioLoginMinutos: 5,
};

export default env;
