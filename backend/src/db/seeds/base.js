import { q, q1, exec, sequelize } from '../../config/database.js';
import env from '../../config/env.js';
import { CATALOGO_PERMISSOES, PERFIS_PADRAO } from '../../config/permissoes.js';
import { CONFIG_PADRAO, salvarConfiguracoes } from '../../services/config.service.js';
import { hashSenha } from '../../services/auth.service.js';
import { auditar } from '../../services/auditoria.service.js';
import { emailNormalizado } from '../../utils/helpers.js';

export const TIPOS_SESSOES_BASE = [
  {
    nome: 'Sessão Ordinária',
    sigla: 'SO',
    etapas: [
      { chave: 'expediente', nome: 'Expediente' },
      { chave: 'ordem_do_dia', nome: 'Ordem do Dia' },
      { chave: 'explicacoes', nome: 'Explicações Pessoais' },
      { chave: 'encerramento', nome: 'Encerramento' },
    ],
  },
  {
    nome: 'Sessão Extraordinária',
    sigla: 'SE',
    etapas: [
      { chave: 'abertura', nome: 'Abertura' },
      { chave: 'ordem_do_dia', nome: 'Ordem do Dia' },
      { chave: 'encerramento', nome: 'Encerramento' },
    ],
  },
  {
    nome: 'Sessão Solene',
    sigla: 'SS',
    etapas: [
      { chave: 'abertura', nome: 'Abertura' },
      { chave: 'homenagens', nome: 'Homenagens' },
      { chave: 'encerramento', nome: 'Encerramento' },
    ],
  },
  {
    nome: 'Sessão Especial',
    sigla: 'SESP',
    etapas: [
      { chave: 'abertura', nome: 'Abertura' },
      { chave: 'deliberacao', nome: 'Deliberação' },
      { chave: 'encerramento', nome: 'Encerramento' },
    ],
  },
];

export const TIPOS_MATERIAS_BASE = [
  ['Projeto de Lei', 'PL'],
  ['Projeto de Lei Complementar', 'PLC'],
  ['Proposta de Emenda à Lei Orgânica', 'PELO'],
  ['Projeto de Decreto Legislativo', 'PDL'],
  ['Projeto de Resolução', 'PR'],
  ['Requerimento', 'REQ'],
  ['Indicação', 'IND'],
  ['Moção', 'MOC'],
  ['Parecer', 'PAR'],
];

export const TIPOS_DISCURSOS_BASE = [
  { nome: 'Explicação Pessoal', slug: 'explicacao-pessoal', tempo_padrao_seg: 300, tempo_max_seg: 600 },
  { nome: 'Considerações Finais', slug: 'consideracoes-finais', tempo_padrao_seg: 300, tempo_max_seg: 600 },
  { nome: 'Ordem do Dia', slug: 'ordem-do-dia', tempo_padrao_seg: 600, tempo_max_seg: 1200 },
  { nome: 'Tribuna Livre', slug: 'tribuna-livre', tempo_padrao_seg: 600, tempo_max_seg: 900 },
  { nome: 'Homenagem', slug: 'homenagem', tempo_padrao_seg: 600, tempo_max_seg: 1200 },
];

async function upsertTipoSessao(t, opts) {
  const row = await q1('SELECT id FROM tipos_sessoes WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [t.sigla], opts);
  if (row) return row.id;
  const nova = await q1(
    `INSERT INTO tipos_sessoes (nome, sigla, etapas) VALUES ($1,$2,$3::jsonb) RETURNING id`,
    [t.nome, t.sigla, JSON.stringify(t.etapas)],
    opts,
  );
  return nova.id;
}

/**
 * Seed base (instalação): permissões, perfis padrão, administrador inicial,
 * configurações, tipos de referência e registro inicial de auditoria.
 * Idempotente — não sobrescreve dados já ajustados pela administração.
 */
export async function executarSeedBase() {
  const resultado = { permissoes: 0, perfis: 0, admin: null, criado: {}, config: 0 };

  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };

    // ---------- Permissões ----------
    for (const [chave, modulo, descricao] of CATALOGO_PERMISSOES) {
      await exec(
        `INSERT INTO permissoes (chave, modulo, descricao) VALUES ($1,$2,$3)
         ON CONFLICT (chave) DO UPDATE SET modulo = EXCLUDED.modulo, descricao = EXCLUDED.descricao`,
        [chave, modulo, descricao],
        opts,
      );
      resultado.permissoes += 1;
    }
    const permMap = new Map((await q('SELECT id, chave FROM permissoes', [], opts)).map((p) => [p.chave, p.id]));

    // ---------- Perfis padrão ----------
    for (const p of PERFIS_PADRAO) {
      let perfil = await q1('SELECT id, superadmin FROM perfis WHERE lower(nome) = lower($1)', [p.nome], opts);
      if (!perfil) {
        perfil = await q1(
          `INSERT INTO perfis (nome, descricao, sistema, superadmin) VALUES ($1,$2,true,$3) RETURNING id, superadmin`,
          [p.nome, p.descricao, Boolean(p.superadmin)],
          opts,
        );
        for (const chave of new Set(p.permissoes)) {
          const permissaoId = permMap.get(chave);
          if (!permissaoId) continue;
          await exec(
            'INSERT INTO perfil_permissoes (perfil_id, permissao_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
            [perfil.id, permissaoId],
            opts,
          );
        }
        resultado.perfis += 1;
      } else if (p.superadmin && !perfil.superadmin) {
        await exec('UPDATE perfis SET superadmin = true WHERE id = $1', [perfil.id], opts);
      }
    }
    const perfilSuper = await q1('SELECT id FROM perfis WHERE superadmin = true ORDER BY sistema DESC, criado_em LIMIT 1', [], opts);

    // ---------- Administrador inicial ----------
    const adminEmail = emailNormalizado(env.adminEmail);
    let admin = await q1('SELECT id, nome, email FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL', [adminEmail], opts);
    if (!admin) {
      const senha = env.adminPassword || (env.isProd ? '' : 'Sigep@2026');
      if (!senha) {
        throw new Error('ADMIN_PASSWORD é obrigatório em produção para criar o administrador inicial.');
      }
      const hash = await hashSenha(senha);
      admin = await q1(
        `INSERT INTO usuarios (nome, email, senha_hash, ativo, deve_trocar_senha)
         VALUES ($1,$2,$3,true,false) RETURNING id, nome, email`,
        [env.adminNome, adminEmail, hash],
        opts,
      );
      if (perfilSuper) {
        await exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [admin.id, perfilSuper.id], opts);
      }
      resultado.admin = { id: admin.id, email: admin.email, criado: true };
    } else {
      const temPerfil = await q1(
        `SELECT 1 AS ok FROM usuario_perfis up JOIN perfis p ON p.id = up.perfil_id WHERE up.usuario_id = $1 AND p.superadmin = true LIMIT 1`,
        [admin.id],
        opts,
      );
      if (!temPerfil && perfilSuper) {
        await exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [admin.id, perfilSuper.id], opts);
      }
      resultado.admin = { id: admin.id, email: admin.email, criado: false };
    }

    // ---------- Configurações padrão ----------
    const configInicial = await q('SELECT chave FROM configuracoes', [], opts);
    const existentes = new Set(configInicial.map((c) => c.chave));
    const faltantes = Object.fromEntries(Object.entries(CONFIG_PADRAO).filter(([k]) => !existentes.has(k)));
    if (Object.keys(faltantes).length) {
      const alteradas = await salvarConfiguracoes(faltantes, admin.id, opts);
      resultado.config = alteradas.length;
    }
    await exec(
      'UPDATE configuracoes_painel SET nome_institucional = COALESCE(NULLIF(nome_institucional, \'\'), $1) WHERE id = 1',
      ['Câmara Municipal'],
      opts,
    );

    // ---------- Tipos de referência ----------
    for (const ts of TIPOS_SESSOES_BASE) {
      const antes = await q1('SELECT id FROM tipos_sessoes WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [ts.sigla], opts);
      await upsertTipoSessao(ts, opts);
      if (!antes) resultado.criado.tiposSessoes = (resultado.criado.tiposSessoes || 0) + 1;
    }
    for (const [nome, sigla] of TIPOS_MATERIAS_BASE) {
      const antes = await q1('SELECT id FROM tipos_materias WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [sigla], opts);
      if (!antes) {
        await q1('INSERT INTO tipos_materias (nome, sigla) VALUES ($1,$2) RETURNING id', [nome, sigla], opts);
        resultado.criado.tiposMaterias = (resultado.criado.tiposMaterias || 0) + 1;
      }
    }
    for (const td of TIPOS_DISCURSOS_BASE) {
      const antes = await q1('SELECT id FROM tipos_discursos WHERE slug = $1 AND excluido_em IS NULL', [td.slug], opts);
      if (!antes) {
        await q1(
          `INSERT INTO tipos_discursos (nome, slug, tempo_padrao_seg, tempo_max_seg) VALUES ($1,$2,$3,$4) RETURNING id`,
          [td.nome, td.slug, td.tempo_padrao_seg, td.tempo_max_seg],
          opts,
        );
        resultado.criado.tiposDiscursos = (resultado.criado.tiposDiscursos || 0) + 1;
      }
    }

    // ---------- Registro inicial de auditoria (apenas na primeira instalação) ----------
    const totalAuditoria = await q1('SELECT count(*)::int AS total FROM auditoria', [], opts);
    if (Number(totalAuditoria.total) === 0) {
      await auditar(
        {
          usuario: { id: admin.id, nome: admin.nome, email: admin.email, perfis: ['Superadministrador'] },
          acao: 'sistema.instalacao',
          modulo: 'sistema',
          entidade: 'banco',
          descricao: 'Instalação inicial do SIGEP concluída (seed base).',
          dados: { permissoes: resultado.permissoes, perfis: PERFIS_PADRAO.length, versao: CONFIG_PADRAO.sistema.versao },
        },
        opts,
      );
    }
  });

  return resultado;
}

export default executarSeedBase;
