import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, notFound, badRequest, forbidden } from '../utils/errors.js';
import { uuid, paraInt, paraBool, texto, textoOuNull, emailNormalizado } from '../utils/helpers.js';
import { tokenAleatorio } from '../utils/crypto.js';
import { auditar } from './auditoria.service.js';
import { hashSenha, validarForcaSenha } from './auth.service.js';

/* =========================================================================
 * PERFIS E PERMISSÕES
 * ========================================================================= */

export async function catalogoPermissoes() {
  const rows = await q('SELECT chave, modulo, descricao FROM permissoes ORDER BY modulo, chave');
  const grupos = {};
  for (const r of rows) (grupos[r.modulo] ||= []).push({ chave: r.chave, descricao: r.descricao });
  return { permissoes: rows, grupos };
}

export async function listarPerfis() {
  return q(
    `SELECT p.id, p.nome, p.descricao, p.sistema, p.superadmin, p.criado_em, p.atualizado_em,
            COALESCE((SELECT json_agg(pe.chave ORDER BY pe.chave) FROM perfil_permissoes pp JOIN permissoes pe ON pe.id = pp.permissao_id WHERE pp.perfil_id = p.id), '[]'::json) AS permissoes,
            (SELECT count(*)::int FROM usuario_perfis up JOIN usuarios u ON u.id = up.usuario_id AND u.excluido_em IS NULL WHERE up.perfil_id = p.id) AS total_usuarios
       FROM perfis p ORDER BY p.superadmin DESC, p.sistema DESC, p.nome`,
  );
}

export async function obterPerfil(id, opts = {}) {
  const p = await q1('SELECT * FROM perfis WHERE id = $1', [id], opts);
  if (!p) return null;
  const permissoes = await q(
    'SELECT pe.chave FROM perfil_permissoes pp JOIN permissoes pe ON pe.id = pp.permissao_id WHERE pp.perfil_id = $1 ORDER BY pe.chave',
    [id],
    opts,
  );
  return { ...p, permissoes: permissoes.map((x) => x.chave) };
}

async function validarPermissoesChaves(chaves, opts = {}) {
  if (!Array.isArray(chaves)) throw badRequest('PERMISSOES_INVALIDAS', 'Lista de permissões inválida.');
  const unicas = [...new Set(chaves)];
  const existentes = await q('SELECT id, chave FROM permissoes', [], opts);
  const mapa = new Map(existentes.map((p) => [p.chave, p.id]));
  const invalidas = unicas.filter((c) => !mapa.has(c));
  if (invalidas.length) throw badRequest('PERMISSOES_INVALIDAS', `Permissões desconhecidas: ${invalidas.join(', ')}.`);
  return unicas.map((c) => ({ chave: c, id: mapa.get(c) }));
}

export async function criarPerfil(dados, ator, meta = {}) {
  const nome = texto(dados.nome);
  if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome do perfil.');
  if (dados.superadmin && !ator?.superadmin) throw forbidden('SOMENTE_SUPERADMIN', 'Somente um superadministrador pode criar perfis com acesso irrestrito.');
  const id = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const dup = await q1('SELECT id FROM perfis WHERE lower(nome) = lower($1)', [nome], opts);
    if (dup) throw conflict('PERFIL_JA_EXISTE', 'Já existe um perfil com este nome.');
    const perms = await validarPermissoesChaves(dados.permissoes || [], opts);
    const r = await q1(
      'INSERT INTO perfis (nome, descricao, sistema, superadmin) VALUES ($1,$2,false,$3) RETURNING id',
      [nome, textoOuNull(dados.descricao), Boolean(dados.superadmin)],
      opts,
    );
    for (const p of perms) await exec('INSERT INTO perfil_permissoes (perfil_id, permissao_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [r.id, p.id], opts);
    await auditar(
      { usuario: ator, acao: 'perfil.criado', modulo: 'perfis', entidade: 'perfil', entidadeId: r.id, descricao: `Perfil criado: ${nome}.`, dados: { nome, descricao: dados.descricao || null, superadmin: Boolean(dados.superadmin), permissoes: perms.map((p) => p.chave) }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return r.id;
  });
  return obterPerfil(id);
}

export async function atualizarPerfil(id, dados, ator, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const p = await q1('SELECT * FROM perfis WHERE id = $1 FOR UPDATE', [id], opts);
    if (!p) throw notFound('PERFIL_NAO_ENCONTRADO', 'Perfil não encontrado.');
    const nome = dados.nome !== undefined ? texto(dados.nome) : p.nome;
    if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome do perfil.');
    if (p.sistema && nome !== p.nome) throw conflict('PERFIL_SISTEMA', 'Perfis padrão do sistema não podem ser renomeados.');
    if (nome !== p.nome) {
      const dup = await q1('SELECT id FROM perfis WHERE lower(nome) = lower($1) AND id <> $2', [nome, id], opts);
      if (dup) throw conflict('PERFIL_JA_EXISTE', 'Já existe um perfil com este nome.');
    }
    let superadmin = p.superadmin;
    if (dados.superadmin !== undefined && Boolean(dados.superadmin) !== p.superadmin) {
      if (!ator?.superadmin) throw forbidden('SOMENTE_SUPERADMIN', 'Somente um superadministrador pode alterar o acesso irrestrito.');
      if (p.superadmin && !dados.superadmin) {
        const outros = await q1('SELECT count(*)::int AS total FROM perfis WHERE superadmin = true AND id <> $1', [id], opts);
        if (Number(outros.total) === 0) throw conflict('ULTIMO_SUPERADMIN', 'Não é possível remover o acesso irrestrito do último perfil superadministrador.');
      }
      superadmin = Boolean(dados.superadmin);
    }
    let perms = null;
    if (dados.permissoes !== undefined) perms = await validarPermissoesChaves(dados.permissoes, opts);
    const antes = await q('SELECT pe.chave FROM perfil_permissoes pp JOIN permissoes pe ON pe.id = pp.permissao_id WHERE pp.perfil_id = $1 ORDER BY pe.chave', [id], opts);

    await exec('UPDATE perfis SET nome = $2, descricao = $3, superadmin = $4 WHERE id = $1', [id, nome, dados.descricao !== undefined ? textoOuNull(dados.descricao) : p.descricao, superadmin], opts);
    if (perms) {
      await exec('DELETE FROM perfil_permissoes WHERE perfil_id = $1', [id], opts);
      for (const perm of perms) await exec('INSERT INTO perfil_permissoes (perfil_id, permissao_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, perm.id], opts);
    }
    await auditar(
      { usuario: ator, acao: 'perfil.atualizado', modulo: 'perfis', entidade: 'perfil', entidadeId: id, descricao: `Perfil atualizado: ${nome}.`,
        dados: { nomeAnterior: p.nome, nome, superadminAnterior: p.superadmin, superadmin, permissoesAnteriores: antes.map((x) => x.chave), permissoesNovas: perms ? perms.map((x) => x.chave) : undefined },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterPerfil(id);
}

export async function excluirPerfil(id, ator, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const p = await q1('SELECT * FROM perfis WHERE id = $1 FOR UPDATE', [id], opts);
    if (!p) throw notFound('PERFIL_NAO_ENCONTRADO', 'Perfil não encontrado.');
    if (p.sistema) throw conflict('PERFIL_SISTEMA', 'Perfis padrão do sistema não podem ser excluídos.');
    const uso = await q1('SELECT count(*)::int AS total FROM usuario_perfis WHERE perfil_id = $1', [id], opts);
    if (Number(uso.total) > 0) throw conflict('PERFIL_EM_USO', 'Perfil está atribuído a usuários e não pode ser excluído.');
    await exec('DELETE FROM perfis WHERE id = $1', [id], opts);
    await auditar({ usuario: ator, acao: 'perfil.excluido', modulo: 'perfis', entidade: 'perfil', entidadeId: id, descricao: `Perfil excluído: ${p.nome}.`, dados: { nome: p.nome, descricao: p.descricao }, ip: meta.ip, userAgent: meta.userAgent }, opts);
  });
  return { ok: true };
}

/* =========================================================================
 * USUÁRIOS
 * ========================================================================= */

export async function listarUsuarios(filtros = {}, pag = { pagina: 1, limite: 20, offset: 0 }) {
  const where = ['u.excluido_em IS NULL'];
  const params = [];
  if (filtros.texto) {
    params.push(`%${filtros.texto}%`);
    where.push(`(u.nome ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }
  if (filtros.ativo !== undefined) { params.push(paraBool(filtros.ativo)); where.push(`u.ativo = $${params.length}`); }
  if (filtros.perfilId) { params.push(filtros.perfilId); where.push(`EXISTS (SELECT 1 FROM usuario_perfis up WHERE up.usuario_id = u.id AND up.perfil_id = $${params.length})`); }
  const w = `WHERE ${where.join(' AND ')}`;
  const total = await q1(`SELECT count(*)::int AS total FROM usuarios u ${w}`, params);
  const itens = await q(
    `SELECT u.id, u.nome, u.email, u.ativo, u.deve_trocar_senha, u.vereador_id, u.ultimo_login_em, u.bloqueado_ate, u.criado_em,
            v.nome_parlamentar AS vereador_nome,
            COALESCE((SELECT json_agg(json_build_object('id', p.id, 'nome', p.nome, 'superadmin', p.superadmin) ORDER BY p.nome)
                        FROM usuario_perfis up JOIN perfis p ON p.id = up.perfil_id WHERE up.usuario_id = u.id), '[]'::json) AS perfis
       FROM usuarios u LEFT JOIN vereadores v ON v.id = u.vereador_id
       ${w}
      ORDER BY u.nome
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pag.limite, pag.offset],
  );
  return { itens, total: Number(total.total || 0) };
}

export async function obterUsuario(id, opts = {}) {
  const u = await q1(
    `SELECT u.id, u.nome, u.email, u.ativo, u.deve_trocar_senha, u.vereador_id, u.ultimo_login_em, u.tentativas_falhas, u.bloqueado_ate, u.criado_em, u.atualizado_em,
            v.nome_parlamentar AS vereador_nome,
            COALESCE((SELECT json_agg(json_build_object('id', p.id, 'nome', p.nome, 'superadmin', p.superadmin) ORDER BY p.nome)
                        FROM usuario_perfis up JOIN perfis p ON p.id = up.perfil_id WHERE up.usuario_id = u.id), '[]'::json) AS perfis
       FROM usuarios u LEFT JOIN vereadores v ON v.id = u.vereador_id
      WHERE u.id = $1 AND u.excluido_em IS NULL`,
    [id],
    opts,
  );
  return u;
}

async function validarPerfisIds(ids, ator, opts = {}) {
  if (!Array.isArray(ids) || !ids.length) throw badRequest('PERFIS_OBRIGATORIOS', 'Selecione ao menos um perfil para o usuário.');
  const unicos = [...new Set(ids)];
  const perfis = await q('SELECT id, nome, superadmin FROM perfis WHERE id = ANY($1::uuid[])', [unicos], opts);
  if (perfis.length !== unicos.length) throw badRequest('PERFIL_INVALIDO', 'Um ou mais perfis informados não existem.');
  const temSuper = perfis.some((p) => p.superadmin);
  if (temSuper && !ator?.superadmin) throw forbidden('SOMENTE_SUPERADMIN', 'Somente um superadministrador pode atribuir perfis de superadministrador.');
  return { ids: unicos, perfis, temSuper };
}

async function usuarioEhSuperadmin(usuarioId, opts = {}) {
  const r = await q1(
    `SELECT EXISTS (SELECT 1 FROM usuario_perfis up JOIN perfis p ON p.id = up.perfil_id WHERE up.usuario_id = $1 AND p.superadmin = true) AS eh`,
    [usuarioId],
    opts,
  );
  return Boolean(r?.eh);
}

async function contarOutrosSuperadmins(usuarioId, opts = {}) {
  const r = await q1(
    `SELECT count(DISTINCT u.id)::int AS total FROM usuarios u
       JOIN usuario_perfis up ON up.usuario_id = u.id JOIN perfis p ON p.id = up.perfil_id
      WHERE p.superadmin = true AND u.ativo = true AND u.excluido_em IS NULL AND u.id <> $1`,
    [usuarioId],
    opts,
  );
  return Number(r.total || 0);
}

const revogarSessoesUsuario = (usuarioId, motivo, opts = {}) =>
  exec(`UPDATE sessoes_autenticacao SET revogado_em = now(), motivo_revogacao = $2 WHERE usuario_id = $1 AND revogado_em IS NULL`, [usuarioId, motivo], opts);

export async function criarUsuario(dados, ator, meta = {}) {
  const nome = texto(dados.nome);
  const email = emailNormalizado(dados.email);
  if (nome.length < 3) throw badRequest('NOME_INVALIDO', 'Informe o nome do usuário.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('EMAIL_INVALIDO', 'E-mail inválido.');
  const senha = String(dados.senha || '');
  validarForcaSenha(senha, { email, nome });
  const ativo = dados.ativo === undefined ? true : Boolean(dados.ativo);
  const deveTrocarSenha = dados.deveTrocarSenha === undefined ? true : Boolean(dados.deveTrocarSenha);
  const senhaHash = await hashSenha(senha);

  const id = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const dup = await q1('SELECT id FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL', [email], opts);
    if (dup) throw conflict('EMAIL_JA_CADASTRADO', 'Já existe um usuário com este e-mail.');
    const perfis = await validarPerfisIds(dados.perfis, ator, opts);
    let vereadorId = dados.vereadorId || null;
    if (vereadorId) {
      const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [vereadorId], opts);
      if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador vinculado não encontrado.');
      const outro = await q1('SELECT id FROM usuarios WHERE vereador_id = $1 AND excluido_em IS NULL', [vereadorId], opts);
      if (outro) throw conflict('VEREADOR_JA_POSSUI_USUARIO', 'Este vereador já possui um usuário vinculado.');
    }
    const u = await q1(
      `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha, vereador_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [nome, email, senhaHash, ativo, deveTrocarSenha, vereadorId],
      opts,
    );
    for (const pid of perfis.ids) await exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2)', [u.id, pid], opts);
    await auditar(
      { usuario: ator, acao: 'usuario.criado', modulo: 'usuarios', entidade: 'usuario', entidadeId: u.id, descricao: `Usuário criado: ${nome} (${email}).`,
        dados: { nome, email, ativo, perfis: perfis.perfis.map((p) => p.nome), vereadorId, deveTrocarSenha }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return u.id;
  });
  return obterUsuario(id);
}

export async function atualizarUsuario(id, dados, ator, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const u = await q1('SELECT * FROM usuarios WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!u) throw notFound('USUARIO_NAO_ENCONTRADO', 'Usuário não encontrado.');
    const nome = dados.nome !== undefined ? texto(dados.nome) : u.nome;
    if (nome.length < 3) throw badRequest('NOME_INVALIDO', 'Informe o nome do usuário.');
    const email = dados.email !== undefined ? emailNormalizado(dados.email) : u.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('EMAIL_INVALIDO', 'E-mail inválido.');
    const ativo = dados.ativo !== undefined ? Boolean(dados.ativo) : u.ativo;
    const eraSuper = await usuarioEhSuperadmin(id, opts);
    if (ator?.id === id && !ativo) throw conflict('NAO_DESATIVE_SE_MESMO', 'Você não pode desativar o próprio usuário.');
    let perfis = null;
    if (dados.perfis !== undefined) perfis = await validarPerfisIds(dados.perfis, ator, opts);
    let vereadorId = dados.vereadorId !== undefined ? dados.vereadorId || null : u.vereador_id;
    const perfilMudou = perfis !== null;
    const vereadorMudou = (dados.vereadorId !== undefined) && (vereadorId !== u.vereador_id);
    if (perfilMudou && eraSuper && !perfis.temSuper) {
      if (await contarOutrosSuperadmins(id, opts) === 0) throw conflict('ULTIMO_SUPERADMIN', 'Não é possível remover o perfil de superadministrador do último usuário com esse acesso.');
    }
    if (ativo && !u.ativo) {
      // reativação ok
    }
    if (!ativo && u.ativo && eraSuper) {
      if (await contarOutrosSuperadmins(id, opts) === 0) throw conflict('ULTIMO_SUPERADMIN', 'Não é possível desativar o último superadministrador ativo.');
    }
    if (email !== u.email) {
      const dup = await q1('SELECT id FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL AND id <> $2', [email, id], opts);
      if (dup) throw conflict('EMAIL_JA_CADASTRADO', 'Já existe um usuário com este e-mail.');
    }
    if (vereadorMudou && vereadorId) {
      const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [vereadorId], opts);
      if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador vinculado não encontrado.');
      const outro = await q1('SELECT id FROM usuarios WHERE vereador_id = $1 AND excluido_em IS NULL AND id <> $2', [vereadorId, id], opts);
      if (outro) throw conflict('VEREADOR_JA_POSSUI_USUARIO', 'Este vereador já possui outro usuário vinculado.');
    }
    await exec(
      `UPDATE usuarios SET nome = $2, email = $3, ativo = $4, deve_trocar_senha = $5, vereador_id = $6 WHERE id = $1`,
      [id, nome, email, ativo, dados.deveTrocarSenha !== undefined ? Boolean(dados.deveTrocarSenha) : u.deve_trocar_senha, vereadorId],
      opts,
    );
    if (dados.bloquear === true) await exec('UPDATE usuarios SET bloqueado_ate = NULL, tentativas_falhas = 0 WHERE id = $1', [id], opts);
    if (perfis) {
      await exec('DELETE FROM usuario_perfis WHERE usuario_id = $1', [id], opts);
      for (const pid of perfis.ids) await exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2)', [id, pid], opts);
    }
    if ((!ativo && u.ativo) || perfilMudou || vereadorMudou) await revogarSessoesUsuario(id, 'dados_alterados', opts);
    await auditar(
      { usuario: ator, acao: 'usuario.atualizado', modulo: 'usuarios', entidade: 'usuario', entidadeId: id, descricao: `Usuário atualizado: ${nome}.`,
        dados: { nomeAnterior: u.nome, nome, emailAnterior: u.email, email, ativoAnterior: u.ativo, ativo, perfisNovos: perfis ? perfis.perfis.map((p) => p.nome) : undefined, vereadorId, sessoesRevogadas: (!ativo && u.ativo) || perfilMudou || vereadorMudou },
        ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterUsuario(id);
}

export async function redefinirSenha(id, { novaSenha } = {}, ator, meta = {}) {
  const temporaria = novaSenha && String(novaSenha).length ? String(novaSenha) : `Sg#${tokenAleatorio(5)}aA1`;
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const u = await q1('SELECT * FROM usuarios WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!u) throw notFound('USUARIO_NAO_ENCONTRADO', 'Usuário não encontrado.');
    validarForcaSenha(temporaria, { email: u.email, nome: u.nome });
    const hash = await hashSenha(temporaria);
    await exec('UPDATE usuarios SET senha_hash = $2, deve_trocar_senha = true, tentativas_falhas = 0, bloqueado_ate = NULL WHERE id = $1', [id, hash], opts);
    await revogarSessoesUsuario(id, 'senha_redefinida', opts);
    await auditar(
      { usuario: ator, acao: 'usuario.senha_redefinida', modulo: 'usuarios', entidade: 'usuario', entidadeId: id, descricao: `Senha do usuário ${u.email} redefinida pela administração.`, dados: { usuarioAlvo: u.email, deveTrocarSenha: true }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true, senhaTemporaria: temporaria, deveTrocarSenha: true };
}

export async function excluirUsuario(id, ator, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const u = await q1('SELECT * FROM usuarios WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!u) throw notFound('USUARIO_NAO_ENCONTRADO', 'Usuário não encontrado.');
    if (ator?.id === id) throw conflict('NAO_EXCLUA_SE_MESMO', 'Você não pode excluir o próprio usuário.');
    if (await usuarioEhSuperadmin(id, opts) && (await contarOutrosSuperadmins(id, opts)) === 0) {
      throw conflict('ULTIMO_SUPERADMIN', 'Não é possível excluir o último superadministrador ativo.');
    }
    await revogarSessoesUsuario(id, 'usuario_excluido', opts);
    await exec('UPDATE usuarios SET ativo = false, excluido_em = now(), bloqueado_ate = NULL WHERE id = $1', [id], opts);
    await auditar(
      { usuario: ator, acao: 'usuario.excluido', modulo: 'usuarios', entidade: 'usuario', entidadeId: id, descricao: `Usuário excluído: ${u.nome} (${u.email}).`, dados: { nome: u.nome, email: u.email }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

export { uuid, paraInt };
