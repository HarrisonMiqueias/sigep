import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { q, q1, exec, sequelize } from '../config/database.js';
import env from '../config/env.js';
import { unauthorized, forbidden, tooMany } from '../utils/errors.js';
import { emailNormalizado, uuid, iso } from '../utils/helpers.js';
import {
  tokenAleatorio,
  hashToken,
  hashSegredoDispositivo,
  iguaisSeguro,
  sha256Hex,
} from '../utils/crypto.js';
import { auditar } from './auditoria.service.js';
import { carregarUsuario, temAcessoAdministrativo, pode } from '../middleware/auth.js';

export const hashSenha = (senha) =>
  argon2.hash(senha, {
    type: argon2.argon2id,
    memoryCost: env.argon2.memoryCost,
    timeCost: env.argon2.timeCost,
    parallelism: env.argon2.parallelism,
  });

export async function verificarSenha(hash, senha) {
  try {
    return await argon2.verify(hash, senha);
  } catch {
    return false;
  }
}

const perfisTexto = (u) => (Array.isArray(u.perfis) ? u.perfis.join(', ') : u.perfil || null);

/** Monta o objeto público do usuário autenticado (nunca inclui senha). */
export async function montarUsuarioAutorizado(usuarioRow, { deviceId = null } = {}) {
  const base = {
    id: usuarioRow.id,
    nome: usuarioRow.nome,
    email: usuarioRow.email,
    ativo: usuarioRow.ativo,
    deveTrocarSenha: Boolean(usuarioRow.deveTrocarSenha ?? usuarioRow.deve_trocar_senha),
    perfis: usuarioRow.perfis || [],
    superadmin: Boolean(usuarioRow.superadmin),
    permissoes: usuarioRow.permissoes || [],
    vereador: null,
    dispositivo: null,
  };
  if (usuarioRow.vereadorId ?? usuarioRow.vereador_id) {
    const vereadorId = usuarioRow.vereadorId ?? usuarioRow.vereador_id;
    base.vereador = await q1(
      `SELECT v.id, v.nome_completo, v.nome_parlamentar, v.foto_url, v.situacao,
              p.sigla AS partido_sigla, p.nome AS partido_nome, p.cor AS partido_cor, p.numero AS numero_partido,
              vl.vaga_numero, l.numero AS legislatura_numero
         FROM vereadores v
         LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = v.id AND vl.data_fim IS NULL
         LEFT JOIN partidos p ON p.id = vl.partido_id
         LEFT JOIN legislaturas l ON l.id = vl.legislatura_id
        WHERE v.id = $1 AND v.excluido_em IS NULL
        ORDER BY vl.data_inicio DESC NULLS LAST
        LIMIT 1`,
      [vereadorId],
    );
  }
  if (deviceId) {
    base.dispositivo = await q1(
      'SELECT id, nome, situacao, vereador_id FROM dispositivos WHERE id = $1 AND excluido_em IS NULL',
      [deviceId],
    );
  }
  return base;
}

export async function validarDispositivoCredenciais(deviceId, deviceSecret) {
  if (!deviceId || !deviceSecret) {
    throw unauthorized('DISPOSITIVO_NAO_INFORMADO', 'Identificação do tablet não informada.');
  }
  const dev = await q1('SELECT * FROM dispositivos WHERE id = $1 AND excluido_em IS NULL', [deviceId]);
  if (!dev) throw unauthorized('DISPOSITIVO_INVALIDO', 'Tablet não reconhecido.');
  if (dev.situacao === 'bloqueado') {
    throw forbidden('DISPOSITIVO_BLOQUEADO', 'Tablet bloqueado. Procure o operador do plenário.');
  }
  if (dev.situacao !== 'ativo' || !dev.segredo_hash || !dev.ativado_em) {
    throw forbidden('DISPOSITIVO_NAO_ATIVADO', 'Tablet ainda não ativado. Informe o código de ativação.');
  }
  if (!iguaisSeguro(dev.segredo_hash, hashSegredoDispositivo(String(deviceSecret)))) {
    throw unauthorized('DISPOSITIVO_INVALIDO', 'Credenciais do tablet inválidas.');
  }
  if (!dev.vereador_id) {
    throw forbidden('DISPOSITIVO_SEM_VEREADOR', 'Tablet sem parlamentar vinculado. Procure a administração.');
  }
  return dev;
}

function assinarAccessToken(usuarioId, sessaoId, deviceId = null) {
  return jwt.sign(
    { sub: usuarioId, sid: sessaoId, ...(deviceId ? { did: deviceId } : {}), typ: 'access' },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn, issuer: 'sigep', algorithm: 'HS256' },
  );
}

async function criarSessaoAutenticacao({ usuarioId, dispositivoId, familiaId, ip, userAgent }) {
  const id = uuid();
  const familia = familiaId || uuid();
  const refreshToken = tokenAleatorio(48);
  const expiraEm = new Date(Date.now() + env.refreshExpiresDays * 24 * 60 * 60 * 1000);
  await exec(
    `INSERT INTO sessoes_autenticacao
       (id, usuario_id, dispositivo_id, familia_id, refresh_token_hash, expira_em, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, usuarioId, dispositivoId || null, familia, hashToken(refreshToken), expiraEm.toISOString(), ip || null, userAgent || null],
  );
  return { id, familiaId: familia, refreshToken, expiraEm };
}

export async function login({ email, senha, deviceId, deviceSecret }, meta = {}) {
  const emailNorm = emailNormalizado(email);
  const ip = meta.ip || null;
  const userAgent = meta.userAgent || null;

  const row = await q1(
    `SELECT u.*, v.id AS v_vereador_id FROM usuarios u
       LEFT JOIN vereadores v ON v.id = u.vereador_id AND v.excluido_em IS NULL
      WHERE lower(u.email) = $1 AND u.excluido_em IS NULL`,
    [emailNorm],
  );

  const falhaCredenciais = async (motivo) => {
    await auditar({
      usuarioEmail: emailNorm,
      acao: 'auth.login_falhou',
      modulo: 'auth',
      descricao: 'Tentativa de login sem sucesso.',
      dados: { motivo },
      ip,
      userAgent,
      dispositivoId: deviceId || null,
    });
    throw unauthorized('CREDENCIAIS_INVALIDAS', 'E-mail ou senha inválidos.');
  };

  if (!row) {
    // Custo equivalente para dificultar enumeração de usuários
    await hashSenha('senha-inexistente-' + Date.now()).catch(() => {});
    await falhaCredenciais('usuario_inexistente');
  }
  if (!row.ativo) throw forbidden('USUARIO_INATIVO', 'Usuário desativado. Procure a administração.');

  if (row.bloqueado_ate && new Date(row.bloqueado_ate) > new Date()) {
    const minutos = Math.max(1, Math.ceil((new Date(row.bloqueado_ate) - new Date()) / 60000));
    throw tooMany(
      'USUARIO_BLOQUEADO_TEMPORARIAMENTE',
      `Muitas tentativas sem sucesso. Tente novamente em ${minutos} minuto(s).`,
    );
  }

  const senhaOk = await verificarSenha(row.senha_hash, String(senha));
  if (!senhaOk) {
    let novasTentativas = Number(row.tentativas_falhas || 0) + 1;
    let bloqueadoAte = null;
    if (novasTentativas >= env.maxTentativasLogin) {
      bloqueadoAte = new Date(Date.now() + env.bloqueioLoginMinutos * 60000);
      novasTentativas = 0;
    }
    await exec('UPDATE usuarios SET tentativas_falhas = $1, bloqueado_ate = $2 WHERE id = $3', [
      novasTentativas,
      bloqueadoAte ? bloqueadoAte.toISOString() : null,
      row.id,
    ]);
    await falhaCredenciais(bloqueadoAte ? 'senha_incorreta_bloqueio' : 'senha_incorreta');
  }

  const usuario = await carregarUsuario(row.id);
  if (!usuario) throw unauthorized('CREDENCIAIS_INVALIDAS', 'E-mail ou senha inválidos.');

  const modoTablet = Boolean(deviceId || deviceSecret);
  let dispositivo = null;
  if (modoTablet) {
    dispositivo = await validarDispositivoCredenciais(deviceId, deviceSecret);
    if (!usuario.vereadorId || dispositivo.vereador_id !== usuario.vereadorId) {
      await auditar({
        usuario,
        acao: 'auth.login_falhou',
        modulo: 'auth',
        descricao: 'Login em tablet vinculado a outro parlamentar.',
        dados: { motivo: 'dispositivo_de_outro_parlamentar', dispositivoId: dispositivo.id },
        ip,
        userAgent,
      });
      throw forbidden(
        'DISPOSITIVO_DE_OUTRO_PARLAMENTAR',
        'Este tablet está vinculado a outro parlamentar. O acesso foi bloqueado.',
      );
    }
    if (!pode(usuario, 'tablet.usar')) {
      throw forbidden('SEM_PERMISSAO', 'Usuário sem permissão para utilizar o tablet parlamentar.');
    }
  } else if (!temAcessoAdministrativo(usuario)) {
    throw forbidden('USE_O_TABLET', 'Este usuário é parlamentar. Utilize o tablet vinculado para acessar.');
  }

  await exec(
    `UPDATE usuarios SET tentativas_falhas = 0, bloqueado_ate = NULL, ultimo_login_em = now() WHERE id = $1`,
    [row.id],
  );

  const sessao = await criarSessaoAutenticacao({
    usuarioId: usuario.id,
    dispositivoId: dispositivo?.id || null,
    ip,
    userAgent,
  });

  if (dispositivo) {
    await exec(
      'UPDATE dispositivos SET ultima_conexao_em = now(), ultimo_ip = $1, user_agent = $2 WHERE id = $3',
      [ip, userAgent, dispositivo.id],
    );
  }

  await auditar({
    usuario,
    acao: 'auth.login',
    modulo: 'auth',
    entidade: 'usuario',
    entidadeId: usuario.id,
    descricao: modoTablet ? 'Login realizado pelo tablet parlamentar.' : 'Login realizado na administração.',
    dados: { modo: modoTablet ? 'tablet' : 'admin', dispositivoId: dispositivo?.id || null },
    ip,
    userAgent,
    dispositivoId: dispositivo?.id || null,
  });

  const accessToken = assinarAccessToken(usuario.id, sessao.id, dispositivo?.id || null);
  return {
    accessToken,
    refreshToken: sessao.refreshToken,
    refreshExpiraEm: sessao.expiraEm.toISOString(),
    usuario: await montarUsuarioAutorizado(usuario, { deviceId: dispositivo?.id || null }),
  };
}

export async function renovarSessao(refreshToken, meta = {}) {
  if (!refreshToken) throw unauthorized('REFRESH_AUSENTE', 'Sessão de renovação ausente. Entre novamente.');
  const hash = hashToken(refreshToken);
  const sessao = await q1('SELECT * FROM sessoes_autenticacao WHERE refresh_token_hash = $1', [hash]);
  if (!sessao) throw unauthorized('REFRESH_INVALIDO', 'Sessão de renovação inválida. Entre novamente.');

  if (sessao.revogado_em) {
    // Reutilização de token já rotacionado: revoga toda a família (detecção de roubo de sessão)
    await exec(
      `UPDATE sessoes_autenticacao SET revogado_em = now(), motivo_revogacao = 'reuso_detectado'
        WHERE familia_id = $1 AND revogado_em IS NULL`,
      [sessao.familia_id],
    );
    await auditar({
      usuarioId: sessao.usuario_id,
      acao: 'auth.refresh_reutilizado',
      modulo: 'auth',
      descricao: 'Token de renovação reutilizado. Sessão revogada por segurança.',
      dados: { sessaoId: sessao.id, familiaId: sessao.familia_id },
      ip: meta.ip || null,
      userAgent: meta.userAgent || null,
    });
    throw unauthorized('REFRESH_REUTILIZADO', 'Sessão encerrada por segurança. Entre novamente.');
  }
  if (new Date(sessao.expira_em) < new Date()) {
    throw unauthorized('REFRESH_EXPIRADO', 'Sua sessão expirou. Entre novamente.');
  }

  const usuario = await carregarUsuario(sessao.usuario_id);
  if (!usuario) throw unauthorized('REFRESH_INVALIDO', 'Usuário não encontrado.');
  if (!usuario.ativo) throw forbidden('USUARIO_INATIVO', 'Usuário desativado.');

  let dispositivo = null;
  if (sessao.dispositivo_id) {
    try {
      dispositivo = await validarDispositivoCredenciais(meta.deviceId, meta.deviceSecret);
    } catch (e) {
      await exec(
        `UPDATE sessoes_autenticacao SET revogado_em = now(), motivo_revogacao = 'dispositivo_invalidado' WHERE id = $1 AND revogado_em IS NULL`,
        [sessao.id],
      );
      throw e;
    }
    if (dispositivo.id !== sessao.dispositivo_id) {
      throw unauthorized('DISPOSITIVO_INVALIDO', 'Tablet diferente do utilizado no login.');
    }
    if (dispositivo.vereador_id !== usuario.vereadorId) {
      throw forbidden('DISPOSITIVO_DE_OUTRO_PARLAMENTAR', 'Tablet não vinculado ao parlamentar desta sessão.');
    }
  } else if (!temAcessoAdministrativo(usuario)) {
    throw forbidden('USE_O_TABLET', 'Utilize o tablet vinculado para acessar.');
  }

  // Rotação atômica do refresh token
  const novaSessao = await sequelize.transaction(async (t) => {
    const atual = await q1('SELECT * FROM sessoes_autenticacao WHERE id = $1 FOR UPDATE', [sessao.id], { transaction: t });
    if (!atual || atual.revogado_em) throw unauthorized('REFRESH_INVALIDO', 'Sessão de renovação inválida.');
    const nova = await criarSessaoAutenticacao({
      usuarioId: usuario.id,
      dispositivoId: dispositivo?.id || null,
      familiaId: atual.familia_id,
      ip: meta.ip || null,
      userAgent: meta.userAgent || null,
    });
    await exec(
      `UPDATE sessoes_autenticacao SET revogado_em = now(), substituido_por = $1, motivo_revogacao = 'rotacao' WHERE id = $2`,
      [nova.id, atual.id],
      { transaction: t },
    );
    return nova;
  });

  if (dispositivo) {
    await exec('UPDATE dispositivos SET ultima_conexao_em = now(), ultimo_ip = $1 WHERE id = $2', [
      meta.ip || null,
      dispositivo.id,
    ]);
  }

  const accessToken = assinarAccessToken(usuario.id, novaSessao.id, dispositivo?.id || null);
  return {
    accessToken,
    refreshToken: novaSessao.refreshToken,
    refreshExpiraEm: novaSessao.expiraEm.toISOString(),
    usuario: await montarUsuarioAutorizado(usuario, { deviceId: dispositivo?.id || null }),
  };
}

export async function logout(refreshToken, meta = {}) {
  if (!refreshToken) return { encerrado: false };
  const sessao = await q1('SELECT * FROM sessoes_autenticacao WHERE refresh_token_hash = $1', [hashToken(refreshToken)]);
  if (!sessao) return { encerrado: false };
  if (!sessao.revogado_em) {
    await exec(
      `UPDATE sessoes_autenticacao SET revogado_em = now(), motivo_revogacao = 'logout' WHERE id = $1`,
      [sessao.id],
    );
  }
  const usuario = await carregarUsuario(sessao.usuario_id);
  await auditar({
    usuario: usuario || { id: sessao.usuario_id },
    acao: 'auth.logout',
    modulo: 'auth',
    entidade: 'usuario',
    entidadeId: sessao.usuario_id,
    descricao: 'Logout realizado.',
    ip: meta.ip || null,
    userAgent: meta.userAgent || null,
    dispositivoId: sessao.dispositivo_id || null,
  });
  return { encerrado: true };
}

export function validarForcaSenha(senha, { email, nome } = {}) {
  if (typeof senha !== 'string' || senha.length < 8) {
    throw forbidden('SENHA_FRACA', 'A senha deve ter pelo menos 8 caracteres.');
  }
  if (senha.length > 128) throw forbidden('SENHA_INVALIDA', 'A senha é muito longa.');
  const baixa = senha.toLowerCase();
  if (['12345678', 'senha123', 'password', 'sigep123', 'admin123'].includes(baixa)) {
    throw forbidden('SENHA_FRACA', 'Escolha uma senha menos previsível.');
  }
  if (email && baixa.includes(String(email).split('@')[0].toLowerCase())) {
    throw forbidden('SENHA_FRACA', 'A senha não pode conter o seu e-mail.');
  }
  if (nome && baixa === String(nome).toLowerCase()) {
    throw forbidden('SENHA_FRACA', 'A senha não pode ser igual ao seu nome.');
  }
  return true;
}

export async function alterarSenha(usuarioReq, { senhaAtual, novaSenha }) {
  const row = await q1('SELECT * FROM usuarios WHERE id = $1 AND excluido_em IS NULL', [usuarioReq.id]);
  if (!row) throw unauthorized('USUARIO_INVALIDO', 'Usuário não encontrado.');
  const ok = await verificarSenha(row.senha_hash, String(senhaAtual));
  if (!ok) throw unauthorized('SENHA_ATUAL_INCORRETA', 'Senha atual incorreta.');
  validarForcaSenha(novaSenha, { email: row.email, nome: row.nome });
  if (String(senhaAtual) === String(novaSenha)) {
    throw forbidden('SENHA_REPETIDA', 'A nova senha deve ser diferente da senha atual.');
  }
  const hash = await hashSenha(novaSenha);
  await exec('UPDATE usuarios SET senha_hash = $1, deve_trocar_senha = false, tentativas_falhas = 0, bloqueado_ate = NULL WHERE id = $2', [
    hash,
    row.id,
  ]);
  await exec(
    `UPDATE sessoes_autenticacao SET revogado_em = now(), motivo_revogacao = 'troca_senha'
      WHERE usuario_id = $1 AND revogado_em IS NULL AND id <> $2`,
    [row.id, usuarioReq.sessaoId],
  );
  await auditar({
    usuario: usuarioReq,
    acao: 'auth.senha_alterada',
    modulo: 'auth',
    entidade: 'usuario',
    entidadeId: row.id,
    descricao: 'Usuário alterou a própria senha.',
    ip: usuarioReq.ip,
    userAgent: usuarioReq.userAgent,
  });
  return { ok: true };
}

export const cookieRefreshOpcoes = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: env.cookieSecure,
  path: '/api/auth',
});

export function definirCookieRefresh(res, token, expiraEm) {
  res.cookie('sigep_refresh', token, {
    ...cookieRefreshOpcoes(),
    maxAge: new Date(expiraEm).getTime() - Date.now(),
  });
}

export function limparCookieRefresh(res) {
  res.clearCookie('sigep_refresh', cookieRefreshOpcoes());
}

export { perfisTexto, iso, sha256Hex };
