import { Sequelize, QueryTypes } from 'sequelize';
import env from './env.js';

/**
 * Conexão Sequelize/PostgreSQL. O Sequelize é utilizado como ORM/gerenciador de
 * conexão e transações; as migrations usam SQL versionado e as consultas de
 * negócio usam SQL parametrizado ($1, $2, ...) para precisão e desempenho.
 */
export const sequelize = new Sequelize(env.db.name, env.db.user, env.db.password || undefined, {
  host: env.db.host,
  port: env.db.host.startsWith('/') ? undefined : env.db.port,
  dialect: 'postgres',
  logging: env.db.logging ? (msg) => console.debug('[sql]', msg) : false,
  define: { underscored: true, timestamps: false },
  dialectOptions: env.db.ssl
    ? { ssl: { require: true, rejectUnauthorized: false } }
    : {},
  pool: { max: env.db.poolMax, min: Math.min(2, env.db.poolMax), acquire: 30000, idle: 10000 },
});

/** Executa uma consulta que retorna linhas. */
export async function q(sql, params = [], opts = {}) {
  return sequelize.query(sql, {
    bind: params,
    type: QueryTypes.SELECT,
    transaction: opts.transaction,
  });
}

/** Retorna a primeira linha ou null. */
export async function q1(sql, params = [], opts = {}) {
  const linhas = await q(sql, params, opts);
  return linhas[0] ?? null;
}

/** Executa comando sem retorno de linhas. */
export async function exec(sql, params = [], opts = {}) {
  await sequelize.query(sql, {
    bind: params,
    type: QueryTypes.RAW,
    transaction: opts.transaction,
  });
}

/** Executa múltiplos comandos SQL sem parâmetros (migrations). */
export async function raw(sql) {
  return sequelize.query(sql);
}

export async function testarConexao() {
  await sequelize.authenticate();
  await q('SELECT 1 AS ok');
}

export default sequelize;
