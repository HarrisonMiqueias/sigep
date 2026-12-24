import http from 'node:http';
import env from './config/env.js';
import { logger } from './config/logger.js';
import { sequelize } from './config/database.js';
import { criarApp } from './app.js';
import { configurarSocket } from './realtime/socket.js';
import { iniciarMotorDiscursos, pararMotorDiscursos } from './services/discurso.service.js';
import { iniciarMotorVotacoes, pararMotorVotacoes } from './services/votacao.service.js';
import { garantirDiretorioUploads } from './services/uploads.service.js';

export async function iniciarServidor(port = env.port) {
  await sequelize.authenticate();
  await garantirDiretorioUploads();

  const app = criarApp();
  const httpServer = http.createServer(app);
  const io = configurarSocket(httpServer);

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '0.0.0.0', () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  // Motores oficiais de tempo (discurso e encerramento automático de votações) rodam no servidor
  iniciarMotorDiscursos();
  iniciarMotorVotacoes();

  const endereco = httpServer.address();
  const portaEfetiva = typeof endereco === 'object' && endereco ? endereco.port : port;
  logger.info(`SIGEP backend iniciado em http://localhost:${portaEfetiva} (${env.nodeEnv})`);

  let encerrando = false;
  const encerrar = async (sinal) => {
    if (encerrando) return;
    encerrando = true;
    logger.info(`Encerrando servidor (${sinal})...`);
    pararMotorDiscursos();
    pararMotorVotacoes();
    await new Promise((resolve) => io.close(() => resolve()));
    await new Promise((resolve) => httpServer.close(() => resolve()));
    await sequelize.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => encerrar('SIGINT'));
  process.on('SIGTERM', () => encerrar('SIGTERM'));

  return { app, httpServer, io, porta: portaEfetiva };
}

// Execução direta: node src/server.js
const executadoDiretamente = process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1]}`).pathname;
if (executadoDiretamente) {
  iniciarServidor().catch((erro) => {
    logger.error('Falha fatal ao iniciar o servidor', { erro: erro.message, stack: erro.stack });
    process.exit(1);
  });
}
