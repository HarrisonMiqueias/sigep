import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Setup global dos testes: recria o schema do banco de testes (sigep_test),
 * aplica todas as migrations e executa o seed base. O banco de desenvolvimento
 * nunca é utilizado (NODE_ENV=test definido em vitest.config.js).
 */
export default async function globalSetup() {
  process.env.NODE_ENV = 'test';
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const storageTest = path.join(backendRoot, 'storage-test');
  fs.rmSync(storageTest, { recursive: true, force: true });

  const { resetarSchema, rodarMigrations } = await import('../../src/db/migrator.js');
  const { executarSeedBase } = await import('../../src/db/seeds/base.js');
  const { sequelize } = await import('../../src/config/database.js');

  await resetarSchema();
  await rodarMigrations();
  await executarSeedBase();
  await sequelize.close();
}
