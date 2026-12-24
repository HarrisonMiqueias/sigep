import { Router } from 'express';
import authRoutes from './auth.routes.js';
import tabletRoutes from './tablet.routes.js';
import estruturaRoutes from './estrutura.routes.js';
import acessoRoutes from './acesso.routes.js';
import sessaoRoutes from './sessao.routes.js';
import materiaRoutes from './materia.routes.js';
import votacaoRoutes from './votacao.routes.js';
import discursoRoutes from './discurso.routes.js';
import publicoRoutes from './publico.routes.js';
import painelRoutes from './painel.routes.js';
import relatoriosRoutes from './relatorios.routes.js';
import adminRoutes from './admin.routes.js';
import uploadsRoutes from './uploads.routes.js';

export function montarRotasApi() {
  const api = Router();
  api.use('/auth', authRoutes);
  api.use('/tablet', tabletRoutes);
  api.use('/', estruturaRoutes);
  api.use('/', acessoRoutes);
  api.use('/sessoes', sessaoRoutes);
  api.use('/', materiaRoutes);
  api.use('/votacoes', votacaoRoutes);
  api.use('/discursos', discursoRoutes);
  api.use('/publico', publicoRoutes);
  api.use('/painel', painelRoutes);
  api.use('/relatorios', relatoriosRoutes);
  api.use('/', adminRoutes);
  api.use('/uploads', uploadsRoutes);
  return api;
}

export default montarRotasApi;
