import { q } from '../config/database.js';

export const CONFIG_PADRAO = {
  instituicao: {
    nome: 'Câmara Municipal',
    sigla: '',
    municipio: '',
    uf: '',
    brasao_url: null,
    logo_url: null,
    endereco: '',
    telefone: '',
    email: '',
    site: '',
  },
  sessao: {
    quorum_abertura: { tipo: 'maioria_absoluta' },
    quorum_deliberacao: { tipo: 'maioria_absoluta' },
  },
  votacao: {
    tipo_maioria_padrao: 'simples',
    base_calculo_padrao: 'membros_legislatura',
    permitir_abstencao_padrao: true,
    permitir_presidente_padrao: true,
    desempate_padrao: 'rejeicao',
  },
  discurso: {
    tempo_padrao_seg: 600,
    alertas_seg: [60, 30],
    aparte_tempo_padrao_seg: 60,
    solicitar_fala_tablet: true,
    solicitar_aparte_tablet: true,
  },
  seguranca: {
    senha_minima_caracteres: 8,
  },
  sistema: {
    modo_demonstracao: false,
    versao: '1.0.0',
  },
};

const deepMerge = (base, extra) => {
  if (extra === null || extra === undefined) return base;
  if (Array.isArray(base) || Array.isArray(extra)) return extra;
  if (typeof base === 'object' && typeof extra === 'object') {
    const out = { ...base };
    for (const k of Object.keys(extra)) {
      out[k] = k in base ? deepMerge(base[k], extra[k]) : extra[k];
    }
    return out;
  }
  return extra;
};

export async function obterConfig(chave, opts = {}) {
  const padrao = CONFIG_PADRAO[chave];
  const row = (await q('SELECT valor FROM configuracoes WHERE chave = $1', [chave], opts))[0];
  return row ? deepMerge(structuredClone(padrao ?? {}), row.valor) : structuredClone(padrao ?? {});
}

export async function listarConfiguracoes(opts = {}) {
  const rows = await q('SELECT chave, valor, descricao, atualizado_em, atualizado_por FROM configuracoes', [], opts);
  const mapa = {};
  for (const chave of Object.keys(CONFIG_PADRAO)) mapa[chave] = structuredClone(CONFIG_PADRAO[chave]);
  const meta = {};
  for (const r of rows) {
    mapa[r.chave] = deepMerge(structuredClone(CONFIG_PADRAO[r.chave] ?? {}), r.valor);
    meta[r.chave] = { atualizadoEm: r.atualizado_em, descricao: r.descricao };
  }
  return { valores: mapa, meta };
}

/**
 * Salva configurações (merge por chave de topo). Retorna as chaves alteradas.
 */
export async function salvarConfiguracoes(mapa, usuarioId, opts = {}) {
  const alteradas = [];
  for (const [chave, valor] of Object.entries(mapa || {})) {
    if (!(chave in CONFIG_PADRAO)) continue;
    const row = (await q('SELECT valor FROM configuracoes WHERE chave = $1', [chave], opts))[0];
    const padrao = CONFIG_PADRAO[chave];
    const atual = row ? deepMerge(structuredClone(padrao ?? {}), row.valor) : structuredClone(padrao ?? {});
    const novo = deepMerge(atual, valor);
    if (row && JSON.stringify(novo) === JSON.stringify(atual)) continue;
    await q(
      `INSERT INTO configuracoes (chave, valor, atualizado_em, atualizado_por)
       VALUES ($1, $2::jsonb, now(), $3)
       ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
      [chave, JSON.stringify(novo), usuarioId ?? null],
      opts,
    );
    alteradas.push({ chave, anterior: row ? atual : null, novo });
  }
  return alteradas;
}

export const PAINEL_PADRAO = {
  nome_institucional: null,
  brasao_url: null,
  logo_url: null,
  cor_primaria: '#0b2545',
  cor_secundaria: '#c9a227',
  cor_fundo: '#07172e',
  cor_destaque: '#e8b93a',
  layout_parlamentares: 'grade',
  tempo_exibicao_resultado_seg: 30,
  telas_automaticas: true,
  resolucao: 'auto',
  mostrar_fotos: true,
};

export const CAMPOS_PAINEL = Object.keys(PAINEL_PADRAO);

export async function obterPainelConfig(opts = {}) {
  const [row, inst] = await Promise.all([
    q('SELECT * FROM configuracoes_painel WHERE id = 1', [], opts).then((r) => r[0]),
    obterConfig('instituicao', opts),
  ]);
  const cfg = { ...PAINEL_PADRAO, ...(row || {}) };
  return {
    nome_institucional: cfg.nome_institucional || inst.nome || 'Câmara Municipal',
    sigla: inst.sigla || '',
    municipio: inst.municipio || '',
    uf: inst.uf || '',
    brasao_url: cfg.brasao_url || inst.brasao_url || null,
    logo_url: cfg.logo_url || inst.logo_url || null,
    cor_primaria: cfg.cor_primaria,
    cor_secundaria: cfg.cor_secundaria,
    cor_fundo: cfg.cor_fundo,
    cor_destaque: cfg.cor_destaque,
    layout_parlamentares: cfg.layout_parlamentares,
    tempo_exibicao_resultado_seg: Number(cfg.tempo_exibicao_resultado_seg),
    telas_automaticas: Boolean(cfg.telas_automaticas),
    resolucao: cfg.resolucao,
    mostrar_fotos: Boolean(cfg.mostrar_fotos),
    atualizado_em: cfg.atualizado_em || null,
  };
}

export async function salvarPainelConfig(dados, usuarioId, opts = {}) {
  const atual = await obterPainelConfig(opts);
  const sets = [];
  const params = [];
  for (const campo of CAMPOS_PAINEL) {
    if (!(campo in dados)) continue;
    params.push(dados[campo] === '' && campo !== 'nome_institucional' ? null : dados[campo]);
    sets.push(`${campo} = $${params.length}`);
  }
  if (!sets.length) return atual;
  params.push(usuarioId ?? null);
  const sql = `UPDATE configuracoes_painel SET ${sets.join(', ')}, atualizado_por = $${params.length} WHERE id = 1`;
  // configuracoes_painel não usa o helper q para UPDATE; usamos RETURNING para compatibilidade
  await q(`${sql} RETURNING id`, params, opts);
  return obterPainelConfig(opts);
}
