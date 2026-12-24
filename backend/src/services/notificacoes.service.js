import { q } from '../config/database.js';
import { uuid } from '../utils/helpers.js';

/** Cria uma notificação para um usuário específico. */
export async function notificarUsuario(usuarioId, { tipo, titulo, mensagem, dados }, opts = {}) {
  if (!usuarioId) return null;
  const id = uuid();
  await q(
    `INSERT INTO notificacoes (id, usuario_id, tipo, titulo, mensagem, dados)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id`,
    [id, usuarioId, tipo, titulo, mensagem ?? null, dados ? JSON.stringify(dados) : null],
    opts,
  );
  return id;
}

/** Notifica todos os usuários ativos que possuem determinada permissão (via perfil). */
export async function notificarPorPermissao(chavePermissao, notificacao, opts = {}) {
  const usuarios = await q(
    `SELECT DISTINCT u.id
       FROM usuarios u
       JOIN usuario_perfis up ON up.usuario_id = u.id
       JOIN perfis p ON p.id = up.perfil_id
       LEFT JOIN perfil_permissoes pp ON pp.perfil_id = p.id
       LEFT JOIN permissoes pe ON pe.id = pp.permissao_id
      WHERE u.ativo = true AND u.excluido_em IS NULL
        AND (p.superadmin = true OR pe.chave = $1)`,
    [chavePermissao],
    opts,
  );
  const ids = [];
  for (const u of usuarios) {
    const id = await notificarUsuario(u.id, notificacao, opts);
    if (id) ids.push(u.id);
  }
  return ids;
}
