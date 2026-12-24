import { defineConfig } from 'vitest/config';

// A configuração é avaliada antes de qualquer módulo da aplicação ser importado.
process.env.NODE_ENV = 'test';
process.env.ADMIN_EMAIL = 'admin@camara.local';
process.env.ADMIN_PASSWORD = 'Sigep@2026';
process.env.STORAGE_DIR = './storage-test';
process.env.LOG_LEVEL = 'silent';
process.env.HTTP_LOG = '0';
process.env.TEST_DB_NAME = 'sigep_test';
process.env.APP_URL = 'http://localhost:5173';
process.env.CORS_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    globalSetup: ['./tests/setup/globalSetup.js'],
    globalTeardown: ['./tests/setup/globalTeardown.js'],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 45000,
    hookTimeout: 90000,
    teardownTimeout: 30000,
  },
});
