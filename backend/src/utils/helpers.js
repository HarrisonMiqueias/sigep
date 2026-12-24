import { AppError } from './errors.js';

export const uuid = () => crypto.randomUUID();

export const agora = () => new Date();

export const iso = (d = new Date()) => new Date(d).toISOString();

export function paraInt(v, fallback = null) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function paraBool(v, fallback = false) {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  return ['1', 'true', 'sim', 'yes', 'on'].includes(String(v).toLowerCase());
}

export const texto = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
export const textoOuNull = (v) => {
  const t = texto(v);
  return t === '' ? null : t;
};
export const emailNormalizado = (v) => texto(v).toLowerCase();

export function slugify(str) {
  return texto(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function paginacao(query = {}, { limitePadrao = 20, limiteMax = 100 } = {}) {
  const pagina = Math.max(1, paraInt(query.pagina ?? query.page, 1) || 1);
  const limite = Math.min(limiteMax, Math.max(1, paraInt(query.limite ?? query.limit, limitePadrao) || limitePadrao));
  return { pagina, limite, offset: (pagina - 1) * limite };
}

export const respostaLista = (itens, total, { pagina, limite }) => ({
  itens,
  total: Number(total || 0),
  pagina,
  limite,
  totalPaginas: Math.max(1, Math.ceil(Number(total || 0) / limite)),
});

/** Constrói cláusulas WHERE parametrizadas com segurança. */
export class Where {
  constructor() {
    this.parts = [];
    this.params = [];
  }
  add(sqlComPlaceholders) {
    // sqlComPlaceholders usa ? para cada parâmetro; convertemos para $n
    let i = 0;
    const clausula = sqlComPlaceholders.replace(/\?/g, () => `$${this.params.length + (++i)}`);
    this.parts.push(clausula);
    return this;
  }
  param(valor) {
    this.params.push(valor);
    return `$${this.params.length}`;
  }
  where() {
    return this.parts.length ? `WHERE ${this.parts.join(' AND ')}` : '';
  }
}

export function isoOuNull(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function requadroErroValidacao(zodError) {
  return zodError.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message }));
}

export function exigir(condicao, erro) {
  if (!condicao) throw erro;
  return condicao;
}
