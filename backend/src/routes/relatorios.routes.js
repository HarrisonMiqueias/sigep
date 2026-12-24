import { Router } from 'express';
import { asyncHandler, badRequest, forbidden } from '../utils/errors.js';
import { authenticate, exigirPermissao, pode } from '../middleware/auth.js';
import { CATALOGO_RELATORIOS, gerarRelatorio, exportarRelatorio, enviarRelatorio } from '../services/relatorios.service.js';
import { auditar } from '../services/auditoria.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });

const FILTROS = [
  'dataInicio', 'dataFim', 'sessaoId', 'legislaturaId', 'vereadorId', 'partidoId', 'situacao',
  'votacaoId', 'materiaId', 'ano', 'tipoMateriaId', 'usuarioId', 'modulo', 'entidade', 'texto', 'statusPauta',
];

router.get('/catalogo', authenticate, exigirPermissao('relatorios.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: CATALOGO_RELATORIOS });
}));

router.get('/:tipo', authenticate, exigirPermissao('relatorios.ver'), asyncHandler(async (req, res) => {
  const formato = String(req.query.formato || 'json').toLowerCase();
  const filtros = {};
  for (const chave of FILTROS) {
    if (req.query[chave] !== undefined && req.query[chave] !== '') filtros[chave] = String(req.query[chave]);
  }
  if (filtros.dataInicio && !/^\d{4}-\d{2}-\d{2}$/.test(filtros.dataInicio)) throw badRequest('DATA_INVALIDA', 'Data inicial inválida (AAAA-MM-DD).');
  if (filtros.dataFim && !/^\d{4}-\d{2}-\d{2}$/.test(filtros.dataFim)) throw badRequest('DATA_INVALIDA', 'Data final inválida (AAAA-MM-DD).');

  const exportar = !(formato === 'json' && req.query.download !== '1');
  if (exportar && !pode(req.user, 'relatorios.exportar')) {
    throw forbidden('SEM_PERMISSAO', 'Você não possui permissão para exportar relatórios.');
  }

  const rel = await gerarRelatorio(req.params.tipo, filtros);
  if (!exportar) return res.json(rel);

  const arquivo = await exportarRelatorio(rel, formato);
  await auditar({
    usuario: req.user,
    acao: 'relatorio.exportado',
    modulo: 'relatorios',
    entidade: 'relatorio',
    entidadeId: req.params.tipo,
    descricao: `Relatório exportado: ${rel.nome} (${formato.toUpperCase()}, ${rel.totalLinhas} registro(s)).`,
    dados: { tipo: req.params.tipo, formato, filtros, totalLinhas: rel.totalLinhas, arquivo: arquivo.nomeArquivo },
    ...meta(req),
  });
  return enviarRelatorio(res, arquivo);
}));

export default router;
