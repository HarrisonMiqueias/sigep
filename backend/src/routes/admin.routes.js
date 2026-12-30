import { Router } from 'express';
import { asyncHandler, badRequest, forbidden } from '../utils/errors.js';
import { q, q1, exec, sequelize } from '../config/database.js';
import { authenticate, exigirPermissao } from '../middleware/auth.js';
import { verificarAuditoria, auditar } from '../services/auditoria.service.js';
import { obterDashboard } from '../services/painel.service.js';
import {
  listarConfiguracoes, salvarConfiguracoes, obterPainelConfig, salvarPainelConfig, obterConfig, CONFIG_PADRAO, CAMPOS_PAINEL,
} from '../services/config.service.js';
import { paginacao, respostaLista } from '../utils/helpers.js';
import { getIo } from '../realtime/events.js';
import { notificarUsuario } from '../services/notificacoes.service.js';

const router = Router();
const meta = (req) => ({ ip: req.ip || null, userAgent: req.get('user-agent') || null });
const uuidValido = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));

/* -------------------------------- DASHBOARD -------------------------------- */
router.get('/dashboard', authenticate, exigirPermissao('dashboard.ver'), asyncHandler(async (req, res) => {
  res.json(await obterDashboard());
}));

/* -------------------------------- AUDITORIA -------------------------------- */
router.get('/auditoria', authenticate, exigirPermissao('auditoria.ver'), asyncHandler(async (req, res) => {
  const pag = paginacao(req.query, { limitePadrao: 30, limiteMax: 100 });
  const where = ['1=1'];
  const params = [];
  const add = (sql, valor) => { params.push(valor); where.push(sql.replace('?', `$${params.length}`)); };
  if (req.query.modulo) add('a.modulo = ?', String(req.query.modulo));
  if (req.query.acao) add('a.acao ILIKE ?', `%${String(req.query.acao)}%`);
  if (req.query.usuarioId && uuidValido(req.query.usuarioId)) add('a.usuario_id = ?', req.query.usuarioId);
  if (req.query.sessaoId && uuidValido(req.query.sessaoId)) add('a.sessao_id = ?', req.query.sessaoId);
  if (req.query.situacao === 'falha') where.push(`(a.acao ILIKE '%falh%' OR a.acao ILIKE '%negad%' OR a.acao ILIKE '%bloque%' OR a.acao ILIKE '%inval%')`);
  if (req.query.texto) {
    const t = `%${String(req.query.texto).trim()}%`;
    params.push(t);
    where.push(`(COALESCE(a.usuario_nome, '') ILIKE $${params.length} OR COALESCE(a.usuario_email, '') ILIKE $${params.length} OR a.acao ILIKE $${params.length} OR COALESCE(a.descricao, '') ILIKE $${params.length})`);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [total, itens, cfgAuditoria] = await Promise.all([
    q1(`SELECT count(*)::int AS total FROM auditoria a ${w}`, params),
    q(
      `SELECT a.id, a.criado_em, a.usuario_id, a.usuario_nome, a.usuario_email, a.perfil, a.acao, a.modulo, a.entidade,
              a.entidade_id, a.descricao, a.dados, a.ip, a.user_agent, a.sessao_id, a.justificativa,
              a.hash_anterior, a.hash
         FROM auditoria a ${w} ORDER BY a.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pag.limite, pag.offset],
    ),
    q1("SELECT valor FROM configuracoes WHERE chave = 'auditoria'"),
  ]);
  res.json({
    ...respostaLista(itens, total.total, pag),
    autorizarExcluirHistorico: Boolean(cfgAuditoria?.valor?.autorizar_excluir_historico),
  });
}));

router.delete('/auditoria/historico', authenticate, exigirPermissao('auditoria.ver'), asyncHandler(async (req, res) => {
  const cfg = await q1("SELECT valor FROM configuracoes WHERE chave = 'auditoria'");
  const autorizado = Boolean(cfg?.valor?.autorizar_excluir_historico);
  if (!autorizado) {
    throw forbidden('EXCLUSAO_HISTORICO_NAO_AUTORIZADA', 'A exclusão do histórico de auditoria não está autorizada nesta instalação.');
  }
  const total = await q1('SELECT count(*)::int AS total FROM auditoria');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const triggers = [
      ['auditoria', 'trg_append_only'],
      ['auditoria', 'trg_append_only_truncate'],
      ['auditoria', 'trg_auditoria_sem_delete'],
      ['auditoria', 'trg_auditoria_sem_truncate'],
    ];
    for (const [tabela, trigger] of triggers) {
      await exec(`ALTER TABLE ${tabela} DISABLE TRIGGER ${trigger}`, [], opts);
    }
    try {
      await exec('DELETE FROM auditoria', [], opts);
    } finally {
      for (const [tabela, trigger] of triggers) {
        await exec(`ALTER TABLE ${tabela} ENABLE TRIGGER ${trigger}`, [], opts);
      }
    }
  });
  await auditar({
    usuario: req.user,
    acao: 'auditoria.historico_excluido',
    modulo: 'auditoria',
    entidade: 'auditoria',
    entidadeId: null,
    descricao: `Histórico de auditoria excluído (${total?.total || 0} registro(s)).`,
    dados: { totalExcluido: total?.total || 0 },
    ip: req.ip || null,
    userAgent: req.get('user-agent') || null,
  }).catch(() => {});
  res.json({ ok: true, totalExcluido: total?.total || 0 });
}));

router.get('/auditoria/verificar', authenticate, exigirPermissao('auditoria.ver'), asyncHandler(async (req, res) => {
  const resultado = await verificarAuditoria();
  if (!resultado.ok) {
    // A divergência é registrada em logs_sistema (fora da trilha de auditoria):
    // gravar na própria trilha comprometida agravaria a inconsistência detectada.
    await exec(
      'INSERT INTO logs_sistema (nivel, origem, mensagem, contexto) VALUES ($1,$2,$3,$4::jsonb)',
      [
        'error',
        'auditoria',
        `Divergência detectada na cadeia de auditoria: ${resultado.motivo}.`,
        JSON.stringify({ motivo: resultado.motivo, id: resultado.id || null, total: resultado.total ?? resultado.totalConferido ?? null, usuarioId: req.user?.id || null, ip: req.ip || null }),
      ],
    ).catch(() => {});
  }
  res.json(resultado);
}));

/* ------------------------------ CONFIGURAÇÕES ------------------------------ */
router.get('/configuracoes', authenticate, exigirPermissao('configuracoes.ver', 'configuracoes.editar'), asyncHandler(async (req, res) => {
  const [config, painel] = await Promise.all([listarConfiguracoes(), obterPainelConfig()]);
  res.json({ ...config, painel, chavesConhecidas: Object.keys(CONFIG_PADRAO) });
}));

router.put('/configuracoes', authenticate, exigirPermissao('configuracoes.editar'), asyncHandler(async (req, res) => {
  const { painel, ...mapa } = req.body || {};
  const alteracoes = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const alteradas = await salvarConfiguracoes(mapa, req.user.id, opts);
    if (painel && typeof painel === 'object') {
      const antes = await obterPainelConfig(opts);
      const mudou = CAMPOS_PAINEL.some((campo) => {
        if (!(campo in painel)) return false;
        const bruto = painel[campo];
        const novoValor = bruto === '' && campo !== 'nome_institucional' ? null : bruto;
        return (antes[campo] ?? null) !== (novoValor ?? null);
      });
      if (mudou) {
        const depois = await salvarPainelConfig(painel, req.user.id, opts);
        alteradas.push({ chave: 'painel', anterior: antes, novo: depois });
      }
    }
    if (alteradas.length) {
      await auditar({
        usuario: req.user, acao: 'configuracoes.atualizadas', modulo: 'configuracoes', entidade: 'configuracao',
        descricao: `Configurações atualizadas: ${alteradas.map((a) => a.chave).join(', ')}.`,
        dados: { chaves: alteradas.map((a) => a.chave) }, ...meta(req),
      }, opts);
    }
    return alteradas;
  });
  // Configuração pública do telão/portal pode mudar: avisa clientes
  const io = getIo();
  if (io) io.emit('config:atualizada', { servidorEm: new Date().toISOString() });
  res.json({ alteradas: alteracoes.length, chaves: alteracoes.map((a) => a.chave), config: await listarConfiguracoes(), painel: await obterPainelConfig() });
}));

/* ------------------------------- NOTIFICAÇÕES ------------------------------ */
router.get('/notificacoes', authenticate, asyncHandler(async (req, res) => {
  const rows = await q(
    `SELECT id, tipo, titulo, mensagem, dados, lida_em, criado_em FROM notificacoes
      WHERE usuario_id = $1 ORDER BY (lida_em IS NOT NULL), criado_em DESC LIMIT 50`,
    [req.user.id],
  );
  const naoLidas = rows.filter((r) => !r.lida_em).length;
  res.json({ itens: rows, naoLidas });
}));

router.post('/notificacoes/:id/lida', authenticate, asyncHandler(async (req, res) => {
  if (!uuidValido(req.params.id)) throw badRequest('ID_INVALIDO', 'Identificador inválido.');
  await q(
    'UPDATE notificacoes SET lida_em = now() WHERE id = $1 AND usuario_id = $2 RETURNING id',
    [req.params.id, req.user.id],
  );
  res.json({ ok: true });
}));

router.post('/notificacoes/marcar-todas-lidas', authenticate, asyncHandler(async (req, res) => {
  await q('UPDATE notificacoes SET lida_em = now() WHERE usuario_id = $1 AND lida_em IS NULL RETURNING id', [req.user.id]);
  res.json({ ok: true });
}));

// Aviso administrativo opcional: cria notificação para o próprio usuário ou outro (com permissão)
router.post('/notificacoes', authenticate, exigirPermissao('notificacoes.usar'), asyncHandler(async (req, res) => {
  const { usuarioId, tipo = 'aviso', titulo, mensagem, dados } = req.body || {};
  const destino = usuarioId || req.user.id;
  if (!uuidValido(destino)) throw badRequest('USUARIO_INVALIDO', 'Destinatário inválido.');
  if (!titulo || String(titulo).trim().length < 2) throw badRequest('TITULO_OBRIGATORIO', 'Informe o título da notificação.');
  const id = await notificarUsuario(destino, { tipo, titulo: String(titulo).trim().slice(0, 160), mensagem: mensagem || null, dados }, {});
  const io = getIo();
  if (io) io.to(`usuario:${destino}`).emit('notificacao:criada', { id });
  res.status(201).json({ id });
}));

export default router;
