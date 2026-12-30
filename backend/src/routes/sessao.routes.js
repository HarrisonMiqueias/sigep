import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, badRequest, notFound, forbidden } from '../utils/errors.js';
import { paginacao, respostaLista, texto } from '../utils/helpers.js';
import { validar } from '../middleware/validate.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import {
  listarSessoes, obterSessao, listarEtapas, listarOcorrencias, montarEstadoSessaoStaff,
  criarSessao, atualizarSessao, atualizarAta, excluirSessao, cancelarSessao,
  iniciarSessao, suspenderSessao, retomarSessao, encerrarSessao,
  definirEtapa, atualizarTelaTelao, registrarOcorrencia, TELAS_TELAO,
} from '../services/sessao.service.js';
import { acaoPresencaOperador } from '../services/presenca.service.js';
import { calcularQuorumSessao, listarPresencasSessao } from '../services/quorum.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const idParam = (req) => {
  const id = req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  }
  return id;
};

const dataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.');
const horaHM = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use o formato HH:MM.');

const sessaoSchema = z.object({
  tipoSessaoId: z.string().uuid('Tipo de sessão inválido.'),
  legislaturaId: z.string().uuid().optional().nullable(),
  data: dataISO,
  horarioPrevisto: horaHM.optional().nullable(),
  local: z.string().max(200).optional().nullable(),
  titulo: z.string().max(240).optional().nullable(),
  numero: z.coerce.number().int().min(1).optional().nullable(),
  presidenteId: z.string().uuid().optional().nullable(),
  observacoes: z.string().max(2000).optional().nullable(),
  secretarios: z.array(z.string().uuid()).optional(),
});

router.get('/', authenticate, exigirPermissao('sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 20, limiteMax: 100 });
  const { itens, total } = await listarSessoes(
    {
      situacao: texto(req.query.situacao) || undefined,
      ano: req.query.ano ? Number(req.query.ano) : undefined,
      legislaturaId: texto(req.query.legislaturaId) || undefined,
      tipoSessaoId: texto(req.query.tipoSessaoId) || undefined,
      dataInicio: texto(req.query.dataInicio) || undefined,
      dataFim: texto(req.query.dataFim) || undefined,
      texto: texto(req.query.texto) || undefined,
    },
    pag,
  );
  res.json(respostaLista(itens, total, pag));
}));

router.post('/', authenticate, exigirPermissao('sessoes.criar'), validar(sessaoSchema), asyncHandler(async (req, res) => {
  res.status(201).json(await criarSessao(req.body, req.user, meta(req)));
}));

router.get('/:id', authenticate, exigirPermissao('sessoes.ver', 'painel.ver', 'presenca.gerenciar'), asyncHandler(async (req, res) => {
  const s = await obterSessao(idParam(req));
  if (!s) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  res.json(s);
}));

router.get('/:id/estado', authenticate, exigirPermissao('sessoes.ver', 'sessoes.operar', 'painel.ver', 'presenca.gerenciar', 'votacoes.ver', 'discursos.ver'), asyncHandler(async (req, res) => {
  const estado = await montarEstadoSessaoStaff(idParam(req));
  if (!estado) throw notFound('SESSAO_NAO_ENCONTRADA', 'Sessão não encontrada.');
  res.json(estado);
}));

router.get('/:id/painel', authenticate, exigirPermissao('painel.ver', 'sessoes.operar'), asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await obterPainelPublico(idParam(req)));
}));

router.put('/:id', authenticate, exigirPermissao('sessoes.editar'), asyncHandler(async (req, res) => {
  res.json(await atualizarSessao(idParam(req), req.body, req.user, meta(req)));
}));

router.put('/:id/ata', authenticate, exigirPermissao('sessoes.editar', 'sessoes.operar'), asyncHandler(async (req, res) => {
  res.json(await atualizarAta(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.delete('/:id', authenticate, asyncHandler(async (req, res) => {
  if (!req.user?.superadmin) throw forbidden('SOMENTE_SUPERADMIN', 'Somente o superadministrador pode excluir sessões.');
  res.json(await excluirSessao(idParam(req), req.user, meta(req)));
}));

router.post('/:id/cancelar', authenticate, exigirPermissao('sessoes.cancelar'), asyncHandler(async (req, res) => {
  const motivo = String(req.body?.motivo || '').trim();
  if (motivo.length < 5) throw badRequest('MOTIVO_OBRIGATORIO', 'Informe o motivo do cancelamento (mínimo 5 caracteres).');
  res.json(await cancelarSessao(idParam(req), { motivo }, req.user, meta(req)));
}));

router.post('/:id/iniciar', authenticate, exigirPermissao('sessoes.iniciar'), asyncHandler(async (req, res) => {
  res.json(await iniciarSessao(idParam(req), req.user, meta(req)));
}));

router.post('/:id/suspender', authenticate, exigirPermissao('sessoes.suspender'), asyncHandler(async (req, res) => {
  res.json(await suspenderSessao(idParam(req), { motivo: req.body?.motivo || null }, req.user, meta(req)));
}));

router.post('/:id/retomar', authenticate, exigirPermissao('sessoes.retomar'), asyncHandler(async (req, res) => {
  res.json(await retomarSessao(idParam(req), req.user, meta(req)));
}));

router.post('/:id/encerrar', authenticate, exigirPermissao('sessoes.encerrar'), asyncHandler(async (req, res) => {
  res.json(await encerrarSessao(idParam(req), { observacao: req.body?.observacao || null }, req.user, meta(req)));
}));

router.post('/:id/etapa', authenticate, exigirPermissao('sessoes.operar'), asyncHandler(async (req, res) => {
  res.json(await definirEtapa(idParam(req), req.body || {}, req.user, meta(req)));
}));

router.get('/:id/etapas', authenticate, exigirPermissao('sessoes.ver', 'painel.ver'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarEtapas(idParam(req)) });
}));

router.put('/:id/tela', authenticate, exigirPermissao('sessoes.operar', 'painel.configurar'), asyncHandler(async (req, res) => {
  const tela = String(req.body?.tela || '');
  if (!TELAS_TELAO.includes(tela)) throw badRequest('TELA_INVALIDA', 'Tela de telão inválida.');
  res.json(await atualizarTelaTelao(idParam(req), { tela }, req.user, meta(req)));
}));

router.get('/:id/ocorrencias', authenticate, exigirPermissao('sessoes.ver', 'sessoes.operar'), asyncHandler(async (req, res) => {
  res.json({ itens: await listarOcorrencias(idParam(req)) });
}));

router.post('/:id/ocorrencias', authenticate, exigirPermissao('sessoes.operar'), asyncHandler(async (req, res) => {
  const descricao = String(req.body?.descricao || '').trim();
  if (descricao.length < 3) throw badRequest('DESCRICAO_OBRIGATORIA', 'Descreva a ocorrência.');
  res.status(201).json(await registrarOcorrencia(idParam(req), req.body, req.user, meta(req)));
}));

/* -------------------------------- PRESENÇA -------------------------------- */
router.get('/:id/presencas', authenticate, exigirPermissao('presenca.gerenciar', 'sessoes.ver', 'sessoes.operar'), asyncHandler(async (req, res) => {
  const sessaoId = idParam(req);
  const [presencas, quorum] = await Promise.all([listarPresencasSessao(sessaoId), calcularQuorumSessao(sessaoId)]);
  res.json({ presencas, quorum });
}));

router.post('/:id/presenca', authenticate, exigirPermissao('presenca.gerenciar'), asyncHandler(async (req, res) => {
  const { vereadorId, acao, justificativa } = req.body || {};
  if (!vereadorId) throw badRequest('VEREADOR_OBRIGATORIO', 'Informe o parlamentar.');
  const resultado = await acaoPresencaOperador({ sessaoId: idParam(req), vereadorId, acao, justificativa }, req.user, meta(req));
  res.json(resultado);
}));

export default router;
