import jwt from 'jsonwebtoken';
import { q1 } from '../config/database.js';
import env from '../config/env.js';
import { AppError, unauthorized, forbidden } from '../utils/errors.js';

/** Carrega usuário com perfis e permissões efetivas. */
export async function carregarUsuario(id, opts = {}) {
  const row = await q1(
    `SELECT u.id, u.nome, u.email, u.ativo, u.vereador_id, u.deve_trocar_senha,
            COALESCE(array_agg(DISTINCT p.nome) FILTER (WHERE p.id IS NOT NULL), '{}') AS perfis,
            COALESCE(bool_or(p.superadmin), false) AS superadmin,
            COALESCE(array_agg(DISTINCT pe.chave) FILTER (WHERE pe.chave IS NOT NULL), '{}') AS permissoes
       FROM usuarios u
       LEFT JOIN usuario_perfis up ON up.usuario_id = u.id
       LEFT JOIN perfis p ON p.id = up.perfil_id
       LEFT JOIN perfil_permissoes pp ON pp.perfil_id = p.id
       LEFT JOIN permissoes pe ON pe.id = pp.permissao_id
      WHERE u.id = $1 AND u.excluido_em IS NULL
      GROUP BY u.id`,
    [id],
    opts,
  );
  if (!row) return null;
  return {
    id: row.id,
    nome: row.nome,
    email: row.email,
    ativo: row.ativo,
    vereadorId: row.vereador_id,
    deveTrocarSenha: row.deve_trocar_senha,
    perfis: row.perfis || [],
    superadmin: Boolean(row.superadmin),
    permissoes: row.permissoes || [],
  };
}

export const pode = (user, chave) => Boolean(user && (user.superadmin || (user.permissoes || []).includes(chave)));

/** Middleware de autenticação: valida JWT, sessão, usuário e vínculo do dispositivo. */
export async function authenticate(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    const [tipo, token] = header.split(' ');
    if (tipo !== 'Bearer' || !token) {
      throw unauthorized('NAO_AUTENTICADO', 'Token de acesso ausente.');
    }
    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret, { issuer: 'sigep', algorithms: ['HS256'] });
    } catch (e) {
      if (e.name === 'TokenExpiredError') {
        throw unauthorized('TOKEN_EXPIRADO', 'Sessão expirada. Renove a autenticação.');
      }
      throw unauthorized('TOKEN_INVALIDO', 'Token de acesso inválido.');
    }
    if (payload.typ !== 'access') throw unauthorized('TOKEN_INVALIDO', 'Tipo de token inválido.');

    const sessao = await q1('SELECT * FROM sessoes_autenticacao WHERE id = $1', [payload.sid]);
    if (!sessao || sessao.revogado_em) {
      throw unauthorized('SESSAO_ENCERRADA', 'Sessão de autenticação encerrada. Entre novamente.');
    }
    if (new Date(sessao.expira_em) < new Date()) {
      throw unauthorized('SESSAO_EXPIRADA', 'Sessão de autenticação expirada. Entre novamente.');
    }

    const usuario = await carregarUsuario(payload.sub);
    if (!usuario) throw unauthorized('USUARIO_INVALIDO', 'Usuário não encontrado ou removido.');
    if (!usuario.ativo) throw forbidden('USUARIO_INATIVO', 'Usuário desativado. Procure a administração.');

    let dispositivo = null;
    if (payload.did) {
      if (sessao.dispositivo_id !== payload.did) {
        throw unauthorized('DISPOSITIVO_INVALIDO', 'Vínculo do dispositivo não confere com a sessão.');
      }
      dispositivo = await q1('SELECT * FROM dispositivos WHERE id = $1 AND excluido_em IS NULL', [payload.did]);
      if (!dispositivo || dispositivo.situacao !== 'ativo') {
        throw forbidden('DISPOSITIVO_BLOQUEADO', 'Tablet bloqueado ou inativo. Procure o operador do plenário.');
      }
      if (!usuario.vereadorId || dispositivo.vereador_id !== usuario.vereadorId) {
        throw forbidden('DISPOSITIVO_NAO_VINCULADO', 'Este tablet não está vinculado ao parlamentar autenticado.');
      }
    }

    req.user = {
      id: usuario.id,
      nome: usuario.nome,
      email: usuario.email,
      ativo: usuario.ativo,
      vereadorId: usuario.vereadorId,
      deveTrocarSenha: usuario.deveTrocarSenha,
      perfis: usuario.perfis,
      superadmin: usuario.superadmin,
      permissoes: usuario.permissoes,
      sessaoId: sessao.id,
      deviceId: payload.did || null,
      dispositivo,
      ip: req.ip || req.socket?.remoteAddress || null,
      userAgent: req.get('user-agent') || null,
    };
    next();
  } catch (e) {
    next(e);
  }
}

/** Exige pelo menos uma das permissões informadas. */
export function exigirPermissao(...chaves) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized('NAO_AUTENTICADO', 'Autenticação obrigatória.'));
    if (chaves.some((c) => pode(req.user, c))) return next();
    return next(
      forbidden('SEM_PERMISSAO', 'Você não possui permissão para executar esta operação.', { requer: chaves }),
    );
  };
}

/** Exige sessão de tablet válida (JWT com dispositivo + vereador vinculados). */
export function exigirTablet(req, res, next) {
  if (!req.user) return next(unauthorized('NAO_AUTENTICADO', 'Autenticação obrigatória.'));
  if (!req.user.deviceId || !req.user.dispositivo) {
    return next(forbidden('SESSAO_TABLET_OBRIGATORIA', 'Esta operação exige um tablet ativado e autenticado.'));
  }
  if (!req.user.vereadorId || req.user.dispositivo.vereador_id !== req.user.vereadorId) {
    return next(forbidden('DISPOSITIVO_NAO_VINCULADO', 'Tablet sem vínculo válido com parlamentar.'));
  }
  if (!pode(req.user, 'tablet.usar')) {
    return next(forbidden('SEM_PERMISSAO', 'Perfil sem permissão para uso do tablet parlamentar.'));
  }
  return next();
}

/** Usuário com acesso à administração (possui ao menos uma permissão fora do tablet). */
export function temAcessoAdministrativo(user) {
  return Boolean(user.superadmin || (user.permissoes || []).some((p) => p !== 'tablet.usar'));
}

export { AppError };
