import { Umzug, SequelizeStorage } from 'umzug';
import sequelize from '../config/database.js';
import env from '../config/env.js';
import m001 from './migrations/001_seguranca_parlamentar.js';
import m002 from './migrations/002_sessoes_materias_pautas.js';
import m003 from './migrations/003_votacoes_discursos.js';
import m004 from './migrations/004_integridade_triggers.js';
import m005 from './migrations/005_mesa_diretora.js';
import m006 from './migrations/006_sessao_participantes_snapshot.js';
import m007 from './migrations/007_remover_dispositivos.js';
import m008 from './migrations/008_etapas_automaticas.js';
import m009 from './migrations/009_sessao_observacao_encerramento.js';
import m010 from './migrations/010_auditoria_autorizacao_exclusao.js';

export const MIGRACOES = [m001, m002, m003, m004, m005, m006, m007, m008, m009, m010];

export function criarUmzug() {
  return new Umzug({
    migrations: MIGRACOES.map((m) => ({
      name: m.name,
      up: async () => m.up({ context: sequelize.getQueryInterface() }),
      down: async () => m.down({ context: sequelize.getQueryInterface() }),
    })),
    context: sequelize.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize, tableName: 'migrations' }),
    logger: env.isTest ? undefined : console,
  });
}

export async function rodarMigrations() {
  const umzug = criarUmzug();
  const aplicadas = await umzug.up();
  return aplicadas.map((m) => m.name);
}

export async function desfazerUltima() {
  const umzug = criarUmzug();
  const desfeitas = await umzug.down();
  return desfeitas.map((m) => m.name);
}

export async function statusMigrations() {
  const umzug = criarUmzug();
  const executadas = await umzug.executed();
  const pendentes = await umzug.pending();
  return {
    executadas: executadas.map((m) => m.name),
    pendentes: pendentes.map((m) => m.name),
  };
}

/** Recria o schema public do banco atual (USO EXCLUSIVO: desenvolvimento/testes). */
export async function resetarSchema() {
  if (env.isProd) throw new Error('resetarSchema não é permitido em produção.');
  await sequelize.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
}
