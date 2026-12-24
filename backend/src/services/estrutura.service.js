import { q, q1, exec, sequelize } from '../config/database.js';
import { conflict, notFound, badRequest, forbidden } from '../utils/errors.js';
import { paraInt, paraBool, texto, textoOuNull, slugify, emailNormalizado } from '../utils/helpers.js';
import { validarCpf, mascararCpf, formatarCpf } from '../utils/cpf.js';
import { hashCpf, criptografar, descriptografar } from '../utils/crypto.js';
import { auditar } from './auditoria.service.js';

export const CARGOS_MESA = ['presidente', 'vice_presidente', 'primeiro_secretario', 'segundo_secretario', 'terceiro_secretario'];
export const SITUACOES_VINCULO = ['exercicio', 'licenciado', 'afastado', 'suplente', 'encerrado'];
export const SITUACOES_VEREADOR = ['ativo', 'afastado', 'licenciado', 'encerrado'];

const mapVeredorSituacaoParaVinculo = {
  ativo: 'exercicio',
  afastado: 'afastado',
  licenciado: 'licenciado',
  encerrado: 'encerrado',
};

/* =========================================================================
 * PARTIDOS
 * ========================================================================= */

export async function listarPartidos(filtros = {}, pag = { limite: 100, offset: 0 }) {
  const params = [];
  const where = ['p.excluido_em IS NULL'];
  if (filtros.texto) {
    params.push(`%${filtros.texto}%`);
    where.push(`(p.nome ILIKE $${params.length} OR p.sigla ILIKE $${params.length})`);
  }
  if (filtros.ativo !== undefined) {
    params.push(paraBool(filtros.ativo));
    where.push(`p.ativo = $${params.length}`);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const total = await q1(`SELECT count(*)::int AS total FROM partidos p ${w}`, params);
  const itens = await q(
    `SELECT p.*, (SELECT count(*)::int FROM vereadores_legislaturas vl WHERE vl.partido_id = p.id AND vl.data_fim IS NULL) AS total_vinculos_abertos
       FROM partidos p ${w}
      ORDER BY p.numero, p.sigla
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pag.limite, pag.offset],
  );
  return { itens, total: Number(total.total || 0) };
}

export async function criarPartido(dados, user, meta = {}) {
  const nome = texto(dados.nome);
  const sigla = texto(dados.sigla).toUpperCase();
  const numero = paraInt(dados.numero);
  if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome do partido.');
  if (sigla.length < 2 || sigla.length > 20) throw badRequest('SIGLA_INVALIDA', 'Informe a sigla do partido (2 a 20 caracteres).');
  if (!numero || numero < 1 || numero > 99) throw badRequest('NUMERO_INVALIDO', 'O número do partido deve estar entre 1 e 99.');
  const dupS = await q1('SELECT id FROM partidos WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [sigla]);
  if (dupS) throw conflict('PARTIDO_JA_EXISTE', 'Já existe um partido com esta sigla.');
  const dupN = await q1('SELECT id FROM partidos WHERE numero = $1 AND excluido_em IS NULL', [numero]);
  if (dupN) throw conflict('PARTIDO_JA_EXISTE', 'Já existe um partido com este número.');
  const row = await sequelize.transaction(async (t) => {
    const r = await q1(
      `INSERT INTO partidos (nome, sigla, numero, cor, logo_url, ativo) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [nome, sigla, numero, textoOuNull(dados.cor), textoOuNull(dados.logoUrl), dados.ativo === undefined ? true : Boolean(dados.ativo)],
      { transaction: t },
    );
    await auditar(
      { usuario: user, acao: 'partido.criado', modulo: 'partidos', entidade: 'partido', entidadeId: r.id, descricao: `Partido cadastrado: ${sigla} (${nome}).`, dados: { nome, sigla, numero, cor: r.cor }, ip: meta.ip, userAgent: meta.userAgent },
      { transaction: t },
    );
    return r;
  });
  return row;
}

export async function atualizarPartido(id, dados, user, meta = {}) {
  const atual = await q1('SELECT * FROM partidos WHERE id = $1 AND excluido_em IS NULL', [id]);
  if (!atual) throw notFound('PARTIDO_NAO_ENCONTRADO', 'Partido não encontrado.');
  const nome = dados.nome !== undefined ? texto(dados.nome) : atual.nome;
  const sigla = dados.sigla !== undefined ? texto(dados.sigla).toUpperCase() : atual.sigla;
  const numero = dados.numero !== undefined ? paraInt(dados.numero) : atual.numero;
  if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome do partido.');
  if (sigla.length < 2 || sigla.length > 20) throw badRequest('SIGLA_INVALIDA', 'Sigla inválida.');
  if (!numero || numero < 1 || numero > 99) throw badRequest('NUMERO_INVALIDO', 'Número do partido inválido.');
  if (sigla !== atual.sigla) {
    const dup = await q1('SELECT id FROM partidos WHERE upper(sigla) = upper($1) AND excluido_em IS NULL AND id <> $2', [sigla, id]);
    if (dup) throw conflict('PARTIDO_JA_EXISTE', 'Já existe um partido com esta sigla.');
  }
  if (numero !== atual.numero) {
    const dup = await q1('SELECT id FROM partidos WHERE numero = $1 AND excluido_em IS NULL AND id <> $2', [numero, id]);
    if (dup) throw conflict('PARTIDO_JA_EXISTE', 'Já existe um partido com este número.');
  }
  await sequelize.transaction(async (t) => {
    const r = await q1(
      `UPDATE partidos SET nome = $2, sigla = $3, numero = $4, cor = $5, logo_url = $6, ativo = $7 WHERE id = $1 RETURNING *`,
      [id, nome, sigla, numero, dados.cor !== undefined ? textoOuNull(dados.cor) : atual.cor, dados.logoUrl !== undefined ? textoOuNull(dados.logoUrl) : atual.logo_url, dados.ativo !== undefined ? Boolean(dados.ativo) : atual.ativo],
      { transaction: t },
    );
    await auditar(
      { usuario: user, acao: 'partido.atualizado', modulo: 'partidos', entidade: 'partido', entidadeId: id, descricao: `Partido atualizado: ${sigla}.`, dados: { antes: { nome: atual.nome, sigla: atual.sigla, numero: atual.numero, ativo: atual.ativo }, depois: { nome, sigla, numero, ativo: r.ativo } }, ip: meta.ip, userAgent: meta.userAgent },
      { transaction: t },
    );
  });
  return q1('SELECT * FROM partidos WHERE id = $1', [id]);
}

export async function excluirPartido(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const p = await q1('SELECT * FROM partidos WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!p) throw notFound('PARTIDO_NAO_ENCONTRADO', 'Partido não encontrado.');
    const uso = await q1('SELECT count(*)::int AS total FROM vereadores_legislaturas WHERE partido_id = $1 AND data_fim IS NULL', [id], opts);
    if (Number(uso.total) > 0) throw conflict('PARTIDO_EM_USO', 'O partido possui vínculos parlamentares vigentes e não pode ser excluído. Desative-o.');
    await exec('UPDATE partidos SET excluido_em = now(), ativo = false WHERE id = $1', [id], opts);
    await auditar(
      { usuario: user, acao: 'partido.excluido', modulo: 'partidos', entidade: 'partido', entidadeId: id, descricao: `Partido excluído: ${p.sigla}.`, dados: { nome: p.nome, sigla: p.sigla, numero: p.numero }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

/* =========================================================================
 * LEGISLATURAS
 * ========================================================================= */

export async function listarLegislaturas() {
  return q(
    `SELECT l.*,
            (SELECT count(DISTINCT vl.vaga_numero)::int FROM vereadores_legislaturas vl
               JOIN vereadores v ON v.id = vl.vereador_id AND v.excluido_em IS NULL
              WHERE vl.legislatura_id = l.id AND vl.data_fim IS NULL) AS vagas_ocupadas,
            (SELECT count(*)::int FROM sessoes s WHERE s.legislatura_id = l.id AND s.excluido_em IS NULL) AS total_sessoes
       FROM legislaturas l
      WHERE l.excluido_em IS NULL
      ORDER BY l.ativa DESC, l.ano_inicio DESC, l.numero DESC`,
  );
}

async function validarLegislatura(dados, atual = null) {
  const numero = dados.numero !== undefined ? paraInt(dados.numero) : atual?.numero;
  const anoInicio = dados.anoInicio !== undefined ? paraInt(dados.anoInicio) : atual ? Number(String(atual.ano_inicio).slice(0, 4)) : null;
  const anoFim = dados.anoFim !== undefined ? paraInt(dados.anoFim) : atual ? Number(String(atual.ano_fim).slice(0, 4)) : null;
  if (!numero || numero < 1) throw badRequest('NUMERO_INVALIDO', 'Número da legislatura inválido.');
  if (!anoInicio || anoInicio < 1900 || !anoFim || anoFim < anoInicio) throw badRequest('PERIODO_INVALIDO', 'Informe um período válido (ano final maior ou igual ao inicial).');
  const numeroVagas = dados.numeroVagas !== undefined ? (dados.numeroVagas === null || dados.numeroVagas === '' ? null : paraInt(dados.numeroVagas)) : atual?.numero_vagas ?? null;
  if (numeroVagas !== null && numeroVagas < 1) throw badRequest('VAGAS_INVALIDAS', 'O número de vagas deve ser positivo.');
  return {
    numero, anoInicio, anoFim, numeroVagas,
    dataInicio: dados.dataInicio !== undefined ? dados.dataInicio || null : atual?.data_inicio ?? null,
    dataFim: dados.dataFim !== undefined ? dados.dataFim || null : atual?.data_fim ?? null,
    observacao: dados.observacao !== undefined ? textoOuNull(dados.observacao) : atual?.observacao ?? null,
    ativa: dados.ativa !== undefined ? Boolean(dados.ativa) : Boolean(atual?.ativa),
  };
}

export async function criarLegislatura(dados, user, meta = {}) {
  const v = await validarLegislatura(dados);
  const dup = await q1('SELECT id FROM legislaturas WHERE numero = $1 AND excluido_em IS NULL', [v.numero]);
  if (dup) throw conflict('LEGISLATURA_JA_EXISTE', 'Já existe uma legislatura com este número.');
  const row = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    if (v.ativa) await exec('UPDATE legislaturas SET ativa = false WHERE ativa = true AND excluido_em IS NULL', [], opts);
    const r = await q1(
      `INSERT INTO legislaturas (numero, ano_inicio, ano_fim, data_inicio, data_fim, numero_vagas, ativa, observacao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [v.numero, v.anoInicio, v.anoFim, v.dataInicio, v.dataFim, v.numeroVagas, v.ativa, v.observacao],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'legislatura.criada', modulo: 'legislaturas', entidade: 'legislatura', entidadeId: r.id, descricao: `Legislatura ${v.numero} (${v.anoInicio}-${v.anoFim}) cadastrada.`, dados: v, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return r;
  });
  return row;
}

export async function atualizarLegislatura(id, dados, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const atual = await q1('SELECT * FROM legislaturas WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!atual) throw notFound('LEGISLATURA_NAO_ENCONTRADA', 'Legislatura não encontrada.');
    const v = await validarLegislatura(dados, atual);
    if (v.numero !== atual.numero) {
      const dup = await q1('SELECT id FROM legislaturas WHERE numero = $1 AND excluido_em IS NULL AND id <> $2', [v.numero, id], opts);
      if (dup) throw conflict('LEGISLATURA_JA_EXISTE', 'Já existe uma legislatura com este número.');
    }
    if (v.numeroVagas !== null) {
      const ocupadas = await q1('SELECT count(DISTINCT vaga_numero)::int AS total FROM vereadores_legislaturas WHERE legislatura_id = $1 AND data_fim IS NULL', [id], opts);
      if (Number(ocupadas.total) > v.numeroVagas) throw conflict('VAGAS_INSUFICIENTES', `Há ${ocupadas.total} vagas ocupadas; o número de vagas não pode ser menor.`);
    }
    if (v.ativa) await exec('UPDATE legislaturas SET ativa = false WHERE ativa = true AND excluido_em IS NULL AND id <> $1', [id], opts);
    await exec(
      `UPDATE legislaturas SET numero = $2, ano_inicio = $3, ano_fim = $4, data_inicio = $5, data_fim = $6, numero_vagas = $7, ativa = $8, observacao = $9 WHERE id = $1`,
      [id, v.numero, v.anoInicio, v.anoFim, v.dataInicio, v.dataFim, v.numeroVagas, v.ativa, v.observacao],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'legislatura.atualizada', modulo: 'legislaturas', entidade: 'legislatura', entidadeId: id, descricao: `Legislatura ${v.numero} atualizada.`, dados: { antes: { numero: atual.numero, ativa: atual.ativa, numeroVagas: atual.numero_vagas }, depois: v }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return q1('SELECT * FROM legislaturas WHERE id = $1', [id]);
}

export async function excluirLegislatura(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const l = await q1('SELECT * FROM legislaturas WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!l) throw notFound('LEGISLATURA_NAO_ENCONTRADA', 'Legislatura não encontrada.');
    const uso = await q1(
      `SELECT (SELECT count(*) FROM vereadores_legislaturas WHERE legislatura_id = $1)::int AS vinculos,
              (SELECT count(*) FROM sessoes WHERE legislatura_id = $1 AND excluido_em IS NULL)::int AS sessoes`,
      [id],
      opts,
    );
    if (Number(uso.vinculos) > 0 || Number(uso.sessoes) > 0) {
      throw conflict('LEGISLATURA_EM_USO', 'Legislatura possui vínculos parlamentares ou sessões e não pode ser excluída.');
    }
    await exec('UPDATE legislaturas SET excluido_em = now(), ativa = false WHERE id = $1', [id], opts);
    await auditar(
      { usuario: user, acao: 'legislatura.excluida', modulo: 'legislaturas', entidade: 'legislatura', entidadeId: id, descricao: `Legislatura ${l.numero} excluída.`, dados: { numero: l.numero, anoInicio: l.ano_inicio, anoFim: l.ano_fim }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

/* =========================================================================
 * VEREADORES E VÍNCULOS
 * ========================================================================= */

export async function listarVereadores(filtros = {}, pag = { pagina: 1, limite: 20, offset: 0 }) {
  const where = ['v.excluido_em IS NULL'];
  const params = [];
  const add = (sql, valor) => {
    params.push(valor);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (filtros.situacao) add('v.situacao = ?', filtros.situacao);
  if (filtros.texto) {
    const t = `%${filtros.texto}%`;
    params.push(t);
    where.push(`(v.nome_completo ILIKE $${params.length} OR v.nome_parlamentar ILIKE $${params.length} OR v.email ILIKE $${params.length})`);
  }
  if (filtros.partidoId) add('vl.partido_id = ?', filtros.partidoId);
  if (filtros.legislaturaId) add('vl.legislatura_id = ?', filtros.legislaturaId);
  // Considera o vínculo aberto da legislatura informada (ou o mais recente em aberto)
  const joinVl = filtros.legislaturaId
    ? `LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = v.id AND vl.legislatura_id = $${(() => { params.push(filtros.legislaturaId); return params.length; })()}`
    : `LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = v.id AND vl.data_fim IS NULL`;
  // Remove duplicação caso legislaturaId tenha sido adicionado via add acima
  // (mantemos a cláusula para filtrar apenas quem tem vínculo na legislatura)
  const w = `WHERE ${where.join(' AND ')}`;
  const base = `FROM vereadores v ${joinVl} LEFT JOIN partidos p ON p.id = vl.partido_id LEFT JOIN legislaturas l ON l.id = vl.legislatura_id`;
  const total = await q1(`SELECT count(DISTINCT v.id)::int AS total ${base} ${w}`, params);
  const itens = await q(
    `SELECT * FROM (
       SELECT DISTINCT ON (v.id) v.id, v.nome_completo, v.nome_parlamentar, v.foto_url, v.email, v.telefone, v.situacao, v.criado_em,
              v.cpf_criptografado, vl.id AS vinculo_id, vl.legislatura_id, vl.partido_id, vl.vaga_numero, vl.situacao AS situacao_vinculo,
              vl.data_inicio AS vinculo_inicio, l.numero AS legislatura_numero,
              p.sigla AS partido_sigla, p.nome AS partido_nome, p.cor AS partido_cor,
              u.email AS usuario_email, u.ativo AS usuario_ativo
         ${base}
         LEFT JOIN usuarios u ON u.vereador_id = v.id AND u.excluido_em IS NULL
         ${w}
        ORDER BY v.id, vl.data_inicio DESC NULLS LAST
     ) lista
     ORDER BY lista.nome_parlamentar
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pag.limite, pag.offset],
  );
  return {
    itens: itens.map(({ cpf_criptografado, ...r }) => ({ ...r, cpf_mascarado: mascararCpf(descriptografar(cpf_criptografado)) })),
    total: Number(total.total || 0),
  };
}

export async function obterVereador(id, opts = {}) {
  const v = await q1('SELECT * FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [id], opts);
  if (!v) return null;
  const [vinculos, usuario] = await Promise.all([
    q(
      `SELECT vl.*, l.numero AS legislatura_numero, l.ano_inicio, l.ano_fim,
              p.nome AS partido_nome, p.sigla AS partido_sigla, p.cor AS partido_cor,
              vs.nome_parlamentar AS substituto_de_nome
         FROM vereadores_legislaturas vl
         JOIN legislaturas l ON l.id = vl.legislatura_id
         JOIN partidos p ON p.id = vl.partido_id
         LEFT JOIN vereadores vs ON vs.id = vl.substituto_de_id
        WHERE vl.vereador_id = $1
        ORDER BY vl.data_inicio DESC, vl.criado_em DESC`,
      [id],
      opts,
    ),
    q1('SELECT id, nome, email, ativo FROM usuarios WHERE vereador_id = $1 AND excluido_em IS NULL', [id], opts),
  ]);
  const cpf = descriptografar(v.cpf_criptografado);
  const { cpf_criptografado, cpf_hash, ...resto } = v;
  return { ...resto, cpf_mascarado: mascararCpf(cpf), vinculos, usuario };
}

export async function obterCpfVereador(id, user, meta = {}) {
  const v = await q1('SELECT id, nome_completo, cpf_criptografado FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [id]);
  if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
  const cpf = descriptografar(v.cpf_criptografado) || '';
  await auditar({
    usuario: user, acao: 'vereador.cpf_consultado', modulo: 'vereadores', entidade: 'vereador', entidadeId: id,
    descricao: 'CPF completo consultado.', dados: { vereadorId: id, nome: v.nome_completo }, ip: meta.ip, userAgent: meta.userAgent,
  });
  return { cpf, cpf_formatado: formatarCpf(cpf) };
}

async function criarVinculoTx(vereadorId, dados, user, meta, t) {
  const opts = { transaction: t };
  const legislaturaId = dados.legislaturaId;
  const partidoId = dados.partidoId;
  if (!legislaturaId || !partidoId) throw badRequest('VINCULO_INCOMPLETO', 'Informe legislatura e partido do vínculo parlamentar.');
  const leg = await q1('SELECT * FROM legislaturas WHERE id = $1 AND excluido_em IS NULL', [legislaturaId], opts);
  if (!leg) throw notFound('LEGISLATURA_NAO_ENCONTRADA', 'Legislatura não encontrada.');
  const partido = await q1('SELECT * FROM partidos WHERE id = $1 AND excluido_em IS NULL', [partidoId], opts);
  if (!partido) throw notFound('PARTIDO_NAO_ENCONTRADO', 'Partido não encontrado.');
  let vagaNumero = paraInt(dados.vagaNumero);
  let substitutoDeId = dados.substitutoDeId || null;
  const dataInicio = dados.dataInicio || new Date().toISOString().slice(0, 10);
  let legislaturaFinal = leg.id;

  if (substitutoDeId) {
    const antigo = await q1('SELECT * FROM vereadores_legislaturas WHERE id = $1 AND data_fim IS NULL FOR UPDATE', [substitutoDeId], opts);
    if (!antigo) throw notFound('VINCULO_SUBSTITUIDO_NAO_ENCONTRADO', 'Vínculo a ser substituído não encontrado ou já encerrado.');
    if (antigo.vereador_id === vereadorId) throw conflict('SUBSTITUICAO_INVALIDA', 'O parlamentar não pode substituir a si mesmo.');
    legislaturaFinal = antigo.legislatura_id;
    vagaNumero = antigo.vaga_numero;
    const fim = new Date(`${dataInicio}T12:00:00Z`);
    fim.setUTCDate(fim.getUTCDate() - 1);
    const dataFimAntigo = fim.toISOString().slice(0, 10);
    if (new Date(`${dataFimAntigo}T12:00:00Z`) < new Date(`${new Date(antigo.data_inicio).toISOString().slice(0, 10)}T12:00:00Z`)) {
      throw conflict('DATA_SUBSTITUICAO_INVALIDA', 'A data de início da substituição deve ser posterior ao início do mandato substituído.');
    }
    await exec(`UPDATE vereadores_legislaturas SET data_fim = $2, situacao = 'encerrado' WHERE id = $1`, [antigo.id, dataFimAntigo], opts);
  }

  if (!vagaNumero || vagaNumero < 1) throw badRequest('VAGA_INVALIDA', 'Informe o número da vaga (cadeira) na legislatura.');
  if (leg.numero_vagas && vagaNumero > leg.numero_vagas) throw badRequest('VAGA_INVALIDA', `A legislatura possui ${leg.numero_vagas} vagas.`);
  const ocupada = await q1('SELECT id, vereador_id FROM vereadores_legislaturas WHERE legislatura_id = $1 AND vaga_numero = $2 AND data_fim IS NULL', [legislaturaFinal, vagaNumero], opts);
  if (ocupada) throw conflict('VAGA_OCUPADA', 'A vaga informada já está ocupada nesta legislatura. Utilize a substituição para trocar o titular.');
  const numeroPartido = dados.numeroPartido != null && dados.numeroPartido !== '' ? paraInt(dados.numeroPartido) : Number(partido.numero);
  const situacao = SITUACOES_VINCULO.includes(dados.situacao) ? dados.situacao : 'exercicio';
  const row = await q1(
    `INSERT INTO vereadores_legislaturas
       (vereador_id, legislatura_id, partido_id, numero_partido, vaga_numero, situacao, data_inicio, substituto_de_id, observacao)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [vereadorId, legislaturaFinal, partido.id, numeroPartido, vagaNumero, situacao, dataInicio, substitutoDeId, textoOuNull(dados.observacao)],
    opts,
  );
  await auditar(
    { usuario: user, acao: substitutoDeId ? 'vereador.substituicao' : 'vereador.vinculo_criado', modulo: 'vereadores', entidade: 'vereador_legislatura', entidadeId: row.id,
      descricao: substitutoDeId ? 'Vínculo parlamentar por substituição registrado.' : 'Vínculo parlamentar registrado.',
      dados: { vereadorId, legislaturaId: legislaturaFinal, partidoId: partido.id, partidoSigla: partido.sigla, vagaNumero, numeroPartido, situacao, dataInicio, substitutoDeId },
      ip: meta.ip, userAgent: meta.userAgent },
    opts,
  );
  return row;
}

export async function criarVereador(dados, user, meta = {}) {
  const nomeCompleto = texto(dados.nomeCompleto);
  const nomeParlamentar = texto(dados.nomeParlamentar);
  if (nomeCompleto.length < 5) throw badRequest('NOME_INVALIDO', 'Informe o nome completo do vereador.');
  if (nomeParlamentar.length < 2) throw badRequest('NOME_PARLAMENTAR_INVALIDO', 'Informe o nome parlamentar.');
  const cpf = validarCpf(dados.cpf);
  const cpfHash = hashCpf(cpf);
  const dup = await q1('SELECT id FROM vereadores WHERE cpf_hash = $1 AND excluido_em IS NULL', [cpfHash]);
  if (dup) throw conflict('CPF_JA_CADASTRADO', 'Já existe um vereador cadastrado com este CPF.');
  const email = textoOuNull(dados.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('EMAIL_INVALIDO', 'E-mail inválido.');
  const situacao = SITUACOES_VEREADOR.includes(dados.situacao) ? dados.situacao : 'ativo';

  const id = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1(
      `INSERT INTO vereadores (nome_completo, nome_parlamentar, foto_url, cpf_hash, cpf_criptografado, email, telefone, data_nascimento, situacao, observacao)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [nomeCompleto, nomeParlamentar, textoOuNull(dados.fotoUrl), cpfHash, criptografar(cpf), email ? emailNormalizado(email) : null, textoOuNull(dados.telefone), dados.dataNascimento || null, situacao, textoOuNull(dados.observacao)],
      opts,
    );
    if (dados.vinculo) await criarVinculoTx(v.id, dados.vinculo, user, meta, t);
    await auditar(
      { usuario: user, acao: 'vereador.criado', modulo: 'vereadores', entidade: 'vereador', entidadeId: v.id,
        descricao: `Vereador cadastrado: ${nomeParlamentar}.`, dados: { nomeCompleto, nomeParlamentar, email, situacao, comVinculo: Boolean(dados.vinculo) }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return v.id;
  });
  return obterVereador(id);
}

export async function atualizarVereador(id, dados, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM vereadores WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
    const nomeCompleto = dados.nomeCompleto !== undefined ? texto(dados.nomeCompleto) : v.nome_completo;
    const nomeParlamentar = dados.nomeParlamentar !== undefined ? texto(dados.nomeParlamentar) : v.nome_parlamentar;
    if (nomeCompleto.length < 5) throw badRequest('NOME_INVALIDO', 'Informe o nome completo do vereador.');
    if (nomeParlamentar.length < 2) throw badRequest('NOME_PARLAMENTAR_INVALIDO', 'Informe o nome parlamentar.');
    const situacao = dados.situacao !== undefined ? dados.situacao : v.situacao;
    if (!SITUACOES_VEREADOR.includes(situacao)) throw badRequest('SITUACAO_INVALIDA', 'Situação do vereador inválida.');
    const email = dados.email !== undefined ? textoOuNull(dados.email) : v.email;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('EMAIL_INVALIDO', 'E-mail inválido.');
    await exec(
      `UPDATE vereadores SET nome_completo = $2, nome_parlamentar = $3, foto_url = $4, email = $5, telefone = $6,
              data_nascimento = $7, situacao = $8, observacao = $9 WHERE id = $1`,
      [id, nomeCompleto, nomeParlamentar, dados.fotoUrl !== undefined ? textoOuNull(dados.fotoUrl) : v.foto_url, email ? emailNormalizado(email) : null,
        dados.telefone !== undefined ? textoOuNull(dados.telefone) : v.telefone, dados.dataNascimento !== undefined ? dados.dataNascimento || null : v.data_nascimento,
        situacao, dados.observacao !== undefined ? textoOuNull(dados.observacao) : v.observacao],
      opts,
    );
    if (situacao !== v.situacao) {
      await exec(`UPDATE vereadores_legislaturas SET situacao = $2 WHERE vereador_id = $1 AND data_fim IS NULL`, [id, mapVeredorSituacaoParaVinculo[situacao]], opts);
    }
    await auditar(
      { usuario: user, acao: 'vereador.atualizado', modulo: 'vereadores', entidade: 'vereador', entidadeId: id,
        descricao: `Vereador atualizado: ${nomeParlamentar}.`, dados: { situacaoAnterior: v.situacao, situacaoNova: situacao, nomeParlamentar, email }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return obterVereador(id);
}

export async function excluirVereador(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const v = await q1('SELECT * FROM vereadores WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
    const uso = await q1(
      `SELECT (SELECT count(*) FROM usuarios WHERE vereador_id = $1 AND excluido_em IS NULL)::int AS usuarios,
              (SELECT count(*) FROM sessao_participantes WHERE vereador_id = $1)::int AS sessoes,
              (SELECT count(*) FROM votacao_votos WHERE vereador_id = $1)::int AS votos,
              (SELECT count(*) FROM votacao_participantes WHERE vereador_id = $1)::int AS participacoes`,
      [id],
      opts,
    );
    if (Number(uso.usuarios) > 0) throw conflict('VEREADOR_COM_USUARIO', 'Exclua ou desvincule o usuário do vereador antes de excluí-lo.');
    if (Number(uso.sessoes) + Number(uso.participacoes) + Number(uso.votos) > 0) {
      throw conflict('VEREADOR_COM_HISTORICO', 'Vereador possui histórico legislativo/eletrônico e não pode ser excluído.');
    }
    await exec('UPDATE vereadores SET excluido_em = now(), situacao = $2 WHERE id = $1', [id, 'encerrado'], opts);
    await exec(`UPDATE vereadores_legislaturas SET data_fim = COALESCE(data_fim, CURRENT_DATE), situacao = 'encerrado' WHERE vereador_id = $1`, [id], opts);
    await auditar(
      { usuario: user, acao: 'vereador.excluido', modulo: 'vereadores', entidade: 'vereador', entidadeId: id, descricao: `Vereador excluído: ${v.nome_parlamentar}.`, dados: { nomeCompleto: v.nome_completo, nomeParlamentar: v.nome_parlamentar }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

export async function criarVinculo(vereadorId, dados, user, meta = {}) {
  const id = await sequelize.transaction(async (t) => {
    const v = await q1('SELECT id FROM vereadores WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [vereadorId], { transaction: t });
    if (!v) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
    const row = await criarVinculoTx(vereadorId, dados, user, meta, t);
    return row.id;
  });
  return { vinculoId: id, vereador: await obterVereador(vereadorId) };
}

export async function encerrarVinculo(vinculoId, { dataFim, observacao } = {}, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const vl = await q1('SELECT * FROM vereadores_legislaturas WHERE id = $1 AND data_fim IS NULL FOR UPDATE', [vinculoId], opts);
    if (!vl) throw notFound('VINCULO_NAO_ENCONTRADO', 'Vínculo aberto não encontrado.');
    const fim = dataFim || new Date().toISOString().slice(0, 10);
    if (new Date(`${fim}T12:00:00Z`) < new Date(`${new Date(vl.data_inicio).toISOString().slice(0, 10)}T12:00:00Z`)) {
      throw badRequest('DATA_INVALIDA', 'A data de encerramento não pode ser anterior ao início do vínculo.');
    }
    await exec(`UPDATE vereadores_legislaturas SET data_fim = $2, situacao = 'encerrado', observacao = COALESCE($3, observacao) WHERE id = $1`, [vinculoId, fim, observacao || null], opts);
    const aberto = await q1('SELECT count(*)::int AS total FROM vereadores_legislaturas WHERE vereador_id = $1 AND data_fim IS NULL', [vl.vereador_id], opts);
    if (Number(aberto.total) === 0) await exec(`UPDATE vereadores SET situacao = 'encerrado' WHERE id = $1`, [vl.vereador_id], opts);
    await auditar(
      { usuario: user, acao: 'vereador.vinculo_encerrado', modulo: 'vereadores', entidade: 'vereador_legislatura', entidadeId: vinculoId,
        descricao: 'Vínculo parlamentar encerrado.', dados: { vereadorId: vl.vereador_id, legislaturaId: vl.legislatura_id, vagaNumero: vl.vaga_numero, dataFim: fim }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return vl.vereador_id;
  });
  return { ok: true };
}

/* =========================================================================
 * MESA DIRETORA
 * ========================================================================= */

export async function listarMesa({ legislaturaId } = {}) {
  const params = [];
  let filtro = '';
  if (legislaturaId) { params.push(legislaturaId); filtro = 'WHERE m.legislatura_id = $1'; }
  return q(
    `SELECT m.*, v.nome_parlamentar, v.nome_completo, v.foto_url,
            p.sigla AS partido_sigla, p.nome AS partido_nome, p.cor AS partido_cor,
            l.numero AS legislatura_numero, l.ano_inicio, l.ano_fim
       FROM mesa_diretora m
       JOIN vereadores v ON v.id = m.vereador_id
       JOIN legislaturas l ON l.id = m.legislatura_id
       LEFT JOIN vereadores_legislaturas vl ON vl.vereador_id = m.vereador_id AND vl.legislatura_id = m.legislatura_id AND vl.data_fim IS NULL
       LEFT JOIN partidos p ON p.id = vl.partido_id
       ${filtro}
      ORDER BY (m.data_fim IS NOT NULL), l.ano_inicio DESC,
               array_position(ARRAY['presidente','vice_presidente','primeiro_secretario','segundo_secretario','terceiro_secretario'], m.cargo)`,
    params,
  );
}

const LABEL_CARGO = {
  presidente: 'Presidente', vice_presidente: 'Vice-Presidente', primeiro_secretario: '1º Secretário',
  segundo_secretario: '2º Secretário', terceiro_secretario: '3º Secretário',
};

export async function criarMembroMesa(dados, user, meta = {}) {
  const { legislaturaId, vereadorId, cargo } = dados;
  if (!CARGOS_MESA.includes(cargo)) throw badRequest('CARGO_INVALIDO', 'Cargo da mesa diretora inválido.');
  const row = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const [leg, ver] = await Promise.all([
      q1('SELECT id FROM legislaturas WHERE id = $1 AND excluido_em IS NULL', [legislaturaId], opts),
      q1('SELECT id, nome_parlamentar FROM vereadores WHERE id = $1 AND excluido_em IS NULL', [vereadorId], opts),
    ]);
    if (!leg) throw notFound('LEGISLATURA_NAO_ENCONTRADA', 'Legislatura não encontrada.');
    if (!ver) throw notFound('VEREADOR_NAO_ENCONTRADO', 'Vereador não encontrado.');
    const ocupado = await q1('SELECT id FROM mesa_diretora WHERE legislatura_id = $1 AND cargo = $2 AND data_fim IS NULL', [legislaturaId, cargo], opts);
    if (ocupado) throw conflict('CARGO_OCUPADO', `O cargo de ${LABEL_CARGO[cargo]} já está ocupado nesta legislatura.`);
    const dataInicio = dados.dataInicio || new Date().toISOString().slice(0, 10);
    const r = await q1(
      `INSERT INTO mesa_diretora (legislatura_id, vereador_id, cargo, data_inicio, observacao) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [legislaturaId, vereadorId, cargo, dataInicio, textoOuNull(dados.observacao)],
      opts,
    );
    await auditar(
      { usuario: user, acao: 'mesa.membro_empossado', modulo: 'mesa', entidade: 'mesa_diretora', entidadeId: r.id,
        descricao: `${ver.nome_parlamentar} empossado(a) como ${LABEL_CARGO[cargo]}.`, dados: { legislaturaId, vereadorId, cargo, dataInicio }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
    return r;
  });
  return row;
}

export async function atualizarMembroMesa(id, { dataFim, observacao }, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT * FROM mesa_diretora WHERE id = $1 FOR UPDATE', [id], opts);
    if (!m) throw notFound('MEMBRO_MESA_NAO_ENCONTRADO', 'Membro da mesa diretora não encontrado.');
    let novoFim = m.data_fim;
    if (dataFim !== undefined) {
      if (dataFim) {
        const inicio = new Date(m.data_inicio).toISOString().slice(0, 10);
        if (new Date(`${dataFim}T12:00:00Z`) < new Date(`${inicio}T12:00:00Z`)) throw badRequest('DATA_INVALIDA', 'A data de encerramento não pode ser anterior ao início.');
      }
      novoFim = dataFim || null;
    }
    await exec('UPDATE mesa_diretora SET data_fim = $2, observacao = $3 WHERE id = $1', [id, novoFim, observacao !== undefined ? textoOuNull(observacao) : m.observacao], opts);
    await auditar(
      { usuario: user, acao: novoFim && !m.data_fim ? 'mesa.membro_encerrado' : 'mesa.membro_atualizado', modulo: 'mesa', entidade: 'mesa_diretora', entidadeId: id,
        descricao: novoFim && !m.data_fim ? `Exercício de ${LABEL_CARGO[m.cargo]} encerrado.` : 'Registro da mesa diretora atualizado.',
        dados: { cargo: m.cargo, vereadorId: m.vereador_id, dataFimAnterior: m.data_fim, dataFimNova: novoFim }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return q1('SELECT * FROM mesa_diretora WHERE id = $1', [id]);
}

export async function excluirMembroMesa(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const m = await q1('SELECT * FROM mesa_diretora WHERE id = $1 FOR UPDATE', [id], opts);
    if (!m) throw notFound('MEMBRO_MESA_NAO_ENCONTRADO', 'Membro da mesa diretora não encontrado.');
    if (!m.data_fim) throw conflict('ENCERRE_PRIMEIRO', 'Encerre o exercício do cargo antes de excluir o registro.');
    await exec('DELETE FROM mesa_diretora WHERE id = $1', [id], opts);
    await auditar(
      { usuario: user, acao: 'mesa.registro_excluido', modulo: 'mesa', entidade: 'mesa_diretora', entidadeId: id, descricao: 'Registro histórico da mesa diretora excluído.', dados: { legislaturaId: m.legislatura_id, vereadorId: m.vereador_id, cargo: m.cargo }, ip: meta.ip, userAgent: meta.userAgent },
      opts,
    );
  });
  return { ok: true };
}

/* =========================================================================
 * COMISSÕES
 * ========================================================================= */

export async function listarComissoes(filtros = {}) {
  const params = [];
  const where = ['c.excluido_em IS NULL'];
  if (filtros.texto) { params.push(`%${filtros.texto}%`); where.push(`(c.nome ILIKE $${params.length} OR c.sigla ILIKE $${params.length})`); }
  if (filtros.ativo !== undefined) { params.push(paraBool(filtros.ativo)); where.push(`c.ativo = $${params.length}`); }
  return q(
    `SELECT c.*, (SELECT count(*)::int FROM materias m WHERE m.comissao_id = c.id AND m.excluido_em IS NULL) AS total_materias
       FROM comissoes c WHERE ${where.join(' AND ')} ORDER BY c.sigla`,
    params,
  );
}

export async function criarComissao(dados, user, meta = {}) {
  const nome = texto(dados.nome);
  const sigla = texto(dados.sigla).toUpperCase();
  if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome da comissão.');
  if (sigla.length < 2 || sigla.length > 20) throw badRequest('SIGLA_INVALIDA', 'Sigla da comissão inválida.');
  const dup = await q1('SELECT id FROM comissoes WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [sigla]);
  if (dup) throw conflict('COMISSAO_JA_EXISTE', 'Já existe uma comissão com esta sigla.');
  const r = await sequelize.transaction(async (t) => {
    const row = await q1('INSERT INTO comissoes (nome, sigla, ativo) VALUES ($1,$2,$3) RETURNING *', [nome, sigla, dados.ativo === undefined ? true : Boolean(dados.ativo)], { transaction: t });
    await auditar({ usuario: user, acao: 'comissao.criada', modulo: 'comissoes', entidade: 'comissao', entidadeId: row.id, descricao: `Comissão cadastrada: ${sigla}.`, dados: { nome, sigla }, ip: meta.ip, userAgent: meta.userAgent }, { transaction: t });
    return row;
  });
  return r;
}

export async function atualizarComissao(id, dados, user, meta = {}) {
  const atual = await q1('SELECT * FROM comissoes WHERE id = $1 AND excluido_em IS NULL', [id]);
  if (!atual) throw notFound('COMISSAO_NAO_ENCONTRADA', 'Comissão não encontrada.');
  const nome = dados.nome !== undefined ? texto(dados.nome) : atual.nome;
  const sigla = dados.sigla !== undefined ? texto(dados.sigla).toUpperCase() : atual.sigla;
  if (nome.length < 2) throw badRequest('NOME_INVALIDO', 'Nome inválido.');
  if (sigla.length < 2) throw badRequest('SIGLA_INVALIDA', 'Sigla inválida.');
  if (sigla !== atual.sigla) {
    const dup = await q1('SELECT id FROM comissoes WHERE upper(sigla) = upper($1) AND excluido_em IS NULL AND id <> $2', [sigla, id]);
    if (dup) throw conflict('COMISSAO_JA_EXISTE', 'Já existe uma comissão com esta sigla.');
  }
  await sequelize.transaction(async (t) => {
    const r = await q1('UPDATE comissoes SET nome = $2, sigla = $3, ativo = $4 WHERE id = $1 RETURNING *', [id, nome, sigla, dados.ativo !== undefined ? Boolean(dados.ativo) : atual.ativo], { transaction: t });
    await auditar({ usuario: user, acao: 'comissao.atualizada', modulo: 'comissoes', entidade: 'comissao', entidadeId: id, descricao: `Comissão atualizada: ${sigla}.`, dados: { antes: { nome: atual.nome, sigla: atual.sigla, ativo: atual.ativo }, depois: { nome, sigla, ativo: r.ativo } }, ip: meta.ip, userAgent: meta.userAgent }, { transaction: t });
  });
  return q1('SELECT * FROM comissoes WHERE id = $1', [id]);
}

export async function excluirComissao(id, user, meta = {}) {
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const c = await q1('SELECT * FROM comissoes WHERE id = $1 AND excluido_em IS NULL FOR UPDATE', [id], opts);
    if (!c) throw notFound('COMISSAO_NAO_ENCONTRADA', 'Comissão não encontrada.');
    await exec('UPDATE comissoes SET excluido_em = now(), ativo = false WHERE id = $1', [id], opts);
    await auditar({ usuario: user, acao: 'comissao.excluida', modulo: 'comissoes', entidade: 'comissao', entidadeId: id, descricao: `Comissão excluída: ${c.sigla}.`, dados: { nome: c.nome, sigla: c.sigla }, ip: meta.ip, userAgent: meta.userAgent }, opts);
  });
  return { ok: true };
}

/* =========================================================================
 * TIPOS (sessão, matéria, discurso)
 * ========================================================================= */

const TIPOS = {
  tipos_sessoes: { acao: 'Tipo de sessão', modulo: 'tipos_sessoes' },
  tipos_materias: { acao: 'Tipo de matéria', modulo: 'tipos_materias' },
  tipos_discursos: { acao: 'Tipo de discurso', modulo: 'tipos_discursos' },
};

function validarEtapasSessao(etapas) {
  if (!Array.isArray(etapas) || !etapas.length) throw badRequest('ETAPAS_INVALIDAS', 'Informe ao menos uma etapa para o tipo de sessão.');
  if (etapas.length > 20) throw badRequest('ETAPAS_INVALIDAS', 'Máximo de 20 etapas por tipo de sessão.');
  const vistas = new Set();
  return etapas.map((e, i) => {
    const chave = slugify(e.chave || e.nome || '');
    const nome = texto(e.nome);
    if (!chave || chave.length > 60) throw badRequest('ETAPAS_INVALIDAS', `Etapa ${i + 1}: informe a chave.`);
    if (!nome) throw badRequest('ETAPAS_INVALIDAS', `Etapa ${i + 1}: informe o nome.`);
    if (vistas.has(chave)) throw badRequest('ETAPAS_INVALIDAS', `Etapa repetida: ${chave}.`);
    vistas.add(chave);
    return { chave, nome };
  });
}

async function validarTipo(tabela, dados, atual = null) {
  const nome = dados.nome !== undefined ? texto(dados.nome) : atual?.nome;
  if (!nome || nome.length < 2) throw badRequest('NOME_INVALIDO', 'Informe o nome do tipo.');
  if (tabela === 'tipos_discursos') {
    const slug = dados.slug !== undefined ? slugify(dados.slug) : atual?.slug || slugify(nome);
    if (!slug) throw badRequest('SLUG_INVALIDO', 'Informe um identificador (slug) válido.');
    const tempoPadrao = dados.tempoPadraoSeg !== undefined ? paraInt(dados.tempoPadraoSeg) : atual?.tempo_padrao_seg;
    const tempoMax = dados.tempoMaxSeg !== undefined ? (dados.tempoMaxSeg === null || dados.tempoMaxSeg === '' ? null : paraInt(dados.tempoMaxSeg)) : atual?.tempo_max_seg ?? null;
    if (!tempoPadrao || tempoPadrao < 5 || tempoPadrao > 7200) throw badRequest('TEMPO_INVALIDO', 'Tempo padrão deve estar entre 5 e 7200 segundos.');
    if (tempoMax !== null && (tempoMax < tempoPadrao || tempoMax > 7200)) throw badRequest('TEMPO_INVALIDO', 'Tempo máximo deve ser maior ou igual ao padrão e no máximo 7200 segundos.');
    return { nome, slug, tempo_padrao_seg: tempoPadrao, tempo_max_seg: tempoMax, ativo: dados.ativo !== undefined ? Boolean(dados.ativo) : atual ? atual.ativo : true };
  }
  const sigla = dados.sigla !== undefined ? texto(dados.sigla).toUpperCase() : atual?.sigla;
  if (!sigla || sigla.length < 1 || sigla.length > 15) throw badRequest('SIGLA_INVALIDA', 'Informe a sigla do tipo (até 15 caracteres).');
  const out = { nome, sigla, ativo: dados.ativo !== undefined ? Boolean(dados.ativo) : atual ? atual.ativo : true };
  if (tabela === 'tipos_sessoes') {
    out.etapas = dados.etapas !== undefined ? validarEtapasSessao(dados.etapas) : atual?.etapas;
    if (!out.etapas || !Array.isArray(out.etapas) || !out.etapas.length) throw badRequest('ETAPAS_INVALIDAS', 'Informe as etapas do tipo de sessão.');
  }
  return out;
}

export async function listarTipos(tabela, { incluirInativos = false } = {}) {
  if (!TIPOS[tabela]) throw badRequest('TIPO_INVALIDO', 'Catálogo inválido.');
  const where = incluirInativos ? 'excluido_em IS NULL' : 'excluido_em IS NULL AND ativo = true';
  const ordem = tabela === 'tipos_discursos' ? 'nome' : 'sigla';
  return q(`SELECT * FROM ${tabela} WHERE ${where} ORDER BY ${ordem}`);
}

export async function criarTipo(tabela, dados, user, meta = {}) {
  if (!TIPOS[tabela]) throw badRequest('TIPO_INVALIDO', 'Catálogo inválido.');
  const v = await validarTipo(tabela, dados);
  const siglaOuSlug = tabela === 'tipos_discursos' ? v.slug : v.sigla;
  const col = tabela === 'tipos_discursos' ? 'slug' : 'sigla';
  const dup = await q1(`SELECT id FROM ${tabela} WHERE lower(${col}) = lower($1) AND excluido_em IS NULL`, [siglaOuSlug]);
  if (dup) throw conflict('TIPO_JA_EXISTE', `Já existe um registro com este ${col === 'slug' ? 'slug' : 'sigla'}.`);
  const row = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    let r;
    if (tabela === 'tipos_sessoes') {
      r = await q1('INSERT INTO tipos_sessoes (nome, sigla, etapas, ativo) VALUES ($1,$2,$3::jsonb,$4) RETURNING *', [v.nome, v.sigla, JSON.stringify(v.etapas), v.ativo], opts);
    } else if (tabela === 'tipos_materias') {
      r = await q1('INSERT INTO tipos_materias (nome, sigla, ativo) VALUES ($1,$2,$3) RETURNING *', [v.nome, v.sigla, v.ativo], opts);
    } else {
      r = await q1('INSERT INTO tipos_discursos (nome, slug, tempo_padrao_seg, tempo_max_seg, ativo) VALUES ($1,$2,$3,$4,$5) RETURNING *', [v.nome, v.slug, v.tempo_padrao_seg, v.tempo_max_seg, v.ativo], opts);
    }
    await auditar({ usuario: user, acao: 'tipo.criado', modulo: TIPOS[tabela].modulo, entidade: tabela, entidadeId: r.id, descricao: `${TIPOS[tabela].acao} cadastrado: ${v.nome}.`, dados: { tabela, ...v }, ip: meta.ip, userAgent: meta.userAgent }, opts);
    return r;
  });
  return row;
}

export async function atualizarTipo(tabela, id, dados, user, meta = {}) {
  if (!TIPOS[tabela]) throw badRequest('TIPO_INVALIDO', 'Catálogo inválido.');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const atual = await q1(`SELECT * FROM ${tabela} WHERE id = $1 AND excluido_em IS NULL FOR UPDATE`, [id], opts);
    if (!atual) throw notFound('TIPO_NAO_ENCONTRADO', 'Registro não encontrado.');
    const v = await validarTipo(tabela, dados, atual);
    const siglaOuSlug = tabela === 'tipos_discursos' ? v.slug : v.sigla;
    const col = tabela === 'tipos_discursos' ? 'slug' : 'sigla';
    const dup = await q1(`SELECT id FROM ${tabela} WHERE lower(${col}) = lower($1) AND excluido_em IS NULL AND id <> $2`, [siglaOuSlug, id], opts);
    if (dup) throw conflict('TIPO_JA_EXISTE', 'Já existe um registro com esta identificação.');
    if (tabela === 'tipos_discursos' && v.tempo_max_seg !== null && v.tempo_max_seg < v.tempo_padrao_seg) throw badRequest('TEMPO_INVALIDO', 'Tempo máximo menor que o padrão.');
    if (tabela === 'tipos_sessoes') {
      await exec('UPDATE tipos_sessoes SET nome = $2, sigla = $3, etapas = $4::jsonb, ativo = $5 WHERE id = $1', [id, v.nome, v.sigla, JSON.stringify(v.etapas), v.ativo], opts);
      // Sessões ainda não iniciadas têm suas etapas reajustadas para refletir o tipo
      await exec(
        `UPDATE sessao_etapas se SET nome = (e->>'nome'), chave = (e->>'chave'), ordem = (e->>'ordem')::int
           FROM sessoes s, jsonb_array_elements($2::jsonb) WITH ORDINALITY AS x(e, ord)
          WHERE se.sessao_id = s.id AND s.tipo_sessao_id = $1 AND s.situacao IN ('agendada','em_preparacao')
            AND se.ordem = x.ord AND s.excluido_em IS NULL`,
        [id, JSON.stringify(v.etapas.map((e, i) => ({ ...e, ordem: i + 1 })))],
        opts,
      ).catch(() => {});
    } else if (tabela === 'tipos_materias') {
      await exec('UPDATE tipos_materias SET nome = $2, sigla = $3, ativo = $4 WHERE id = $1', [id, v.nome, v.sigla, v.ativo], opts);
    } else {
      await exec('UPDATE tipos_discursos SET nome = $2, slug = $3, tempo_padrao_seg = $4, tempo_max_seg = $5, ativo = $6 WHERE id = $1', [id, v.nome, v.slug, v.tempo_padrao_seg, v.tempo_max_seg, v.ativo], opts);
    }
    await auditar({ usuario: user, acao: 'tipo.atualizado', modulo: TIPOS[tabela].modulo, entidade: tabela, entidadeId: id, descricao: `${TIPOS[tabela].acao} atualizado: ${v.nome}.`, dados: { tabela, ...v }, ip: meta.ip, userAgent: meta.userAgent }, opts);
  });
  return q1(`SELECT * FROM ${tabela} WHERE id = $1`, [id]);
}

export async function excluirTipo(tabela, id, user, meta = {}) {
  if (!TIPOS[tabela]) throw badRequest('TIPO_INVALIDO', 'Catálogo inválido.');
  await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const atual = await q1(`SELECT * FROM ${tabela} WHERE id = $1 AND excluido_em IS NULL FOR UPDATE`, [id], opts);
    if (!atual) throw notFound('TIPO_NAO_ENCONTRADO', 'Registro não encontrado.');
    await exec(`UPDATE ${tabela} SET excluido_em = now(), ativo = false WHERE id = $1`, [id], opts);
    await auditar({ usuario: user, acao: 'tipo.excluido', modulo: TIPOS[tabela].modulo, entidade: tabela, entidadeId: id, descricao: `${TIPOS[tabela].acao} excluído: ${atual.nome}.`, dados: { tabela, nome: atual.nome, sigla: atual.sigla || atual.slug }, ip: meta.ip, userAgent: meta.userAgent }, opts);
  });
  return { ok: true };
}

export { forbidden, emailNormalizado };
