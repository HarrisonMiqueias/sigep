import crypto from 'node:crypto';
import env from '../config/env.js';

const piiKeyBuf = Buffer.from(env.piiKey, 'hex');
const hmacPepper = crypto.createHash('sha256').update(`sigep-token-pepper:${env.jwtSecret}`).digest();

export const sha256Hex = (texto) => crypto.createHash('sha256').update(String(texto)).digest('hex');

/** HMAC-SHA256 com pepper do servidor — usado para tokens, segredos e CPF. */
export function hmacHex(texto, purpose = 'token') {
  return crypto.createHmac('sha256', hmacPepper).update(`${purpose}:${texto}`).digest('hex');
}

export const hashToken = (token) => hmacHex(token, 'token');
export const hashSegredoDispositivo = (segredo) => hmacHex(segredo, 'device-secret');
export const hashCodigoAtivacao = (codigo) => hmacHex(String(codigo).trim().toUpperCase(), 'device-code');
export const hashCpf = (cpfDigitos) => hmacHex(String(cpfDigitos), 'cpf');

/** Comparação em tempo constante de dois hex/texto. */
export function iguaisSeguro(a, b) {
  const ba = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function tokenAleatorio(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

/** Código de ativação legível (sem caracteres ambíguos). */
export function codigoAtivacao(tamanho = 8) {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(tamanho);
  let out = '';
  for (let i = 0; i < tamanho; i++) out += alfabeto[bytes[i] % alfabeto.length];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** Criptografia AES-256-GCM para dados pessoais sensíveis (CPF). */
export function criptografar(texto) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', piiKeyBuf, iv);
  const enc = Buffer.concat([cipher.update(String(texto), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${Buffer.concat([iv, tag, enc]).toString('base64')}`;
}

export function descriptografar(payload) {
  if (!payload || !String(payload).startsWith('v1:')) return null;
  try {
    const buf = Buffer.from(String(payload).slice(3), 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', piiKeyBuf, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** JSON canônico (chaves ordenadas recursivamente) para hashes determinísticos. */
export function canonizar(valor) {
  if (valor === null || valor === undefined) return valor ?? null;
  if (valor instanceof Date) return valor.toISOString();
  if (Array.isArray(valor)) return valor.map(canonizar);
  if (typeof valor === 'object') {
    if (typeof valor.toISOString === 'function') return valor.toISOString();
    const out = {};
    for (const k of Object.keys(valor).sort()) {
      if (valor[k] !== undefined) out[k] = canonizar(valor[k]);
    }
    return out;
  }
  return valor;
}

export const jsonCanonico = (valor) => JSON.stringify(canonizar(valor));
