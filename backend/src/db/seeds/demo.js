import { q, q1, exec, sequelize } from '../../config/database.js';
import env from '../../config/env.js';
import { hashSenha } from '../../services/auth.service.js';
import { auditar } from '../../services/auditoria.service.js';
import { salvarConfiguracoes, obterConfig } from '../../services/config.service.js';
import { criptografar, hashCpf, hashCodigoAtivacao, codigoAtivacao } from '../../utils/crypto.js';
import { emailNormalizado, uuid } from '../../utils/helpers.js';

export const DEMO_SENHA = 'Sigep@2026';

const PARTIDOS_DEMO = [
  { nome: 'Partido da Renovação Municipal', sigla: 'PRM', numero: 10, cor: '#1f6feb' },
  { nome: 'Aliança Popular', sigla: 'AP', numero: 20, cor: '#d29922' },
  { nome: 'Movimento Cidadão', sigla: 'MC', numero: 35, cor: '#2da44e' },
];

const VEREADORES_DEMO = [
  ['Ana Carolina Souza', 'Ana Souza'],
  ['Bruno Henrique Almeida', 'Bruno Almeida'],
  ['Carla Regina Mendes', 'Carla Mendes'],
  ['Daniel Ferreira Oliveira', 'Daniel Oliveira'],
  ['Elisa Maria Martins', 'Elisa Martins'],
  ['Felipe Augusto Rocha', 'Felipe Rocha'],
  ['Gabriela Santos Lima', 'Gabriela Lima'],
  ['Henrique Pereira Costa', 'Henrique Costa'],
  ['Isabela Freitas Nunes', 'Isabela Nunes'],
];

function cpfValidoDe(semente) {
  const base = String(semente).padStart(9, '0').slice(-9).split('').map(Number);
  const dv = (arr) => {
    const peso = arr.length + 1;
    const soma = arr.reduce((s, d, i) => s + d * (peso - i), 0);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  base.push(dv(base));
  base.push(dv(base));
  return base.join('');
}

const dataHoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: env.timezone || 'America/Fortaleza' }).format(new Date());

/**
 * Seed demonstrativo (treinamento/apresentação). NUNCA executado automaticamente
 * em produção: requer `seed:demo` explícito e só roda uma vez por banco.
 */
export async function executarSeedDemo() {
  const cfgSistema = await obterConfig('sistema');
  const jaExiste = Boolean(cfgSistema?.modo_demonstracao);
  if (jaExiste) return { jaExecutado: true, mensagem: 'Os dados de demonstração já foram carregados neste banco.' };

  const hoje = dataHoje();
  const ano = Number(hoje.slice(0, 4));

  const resumo = await sequelize.transaction(async (t) => {
    const opts = { transaction: t };
    const admin = await q1('SELECT id, nome, email FROM usuarios WHERE lower(email) = $1 AND excluido_em IS NULL', [emailNormalizado(env.adminEmail)], opts);
    if (!admin) throw new Error('Execute o seed base antes do seed demonstrativo.');

    const perfilVereador = await q1(`SELECT id FROM perfis WHERE nome = 'Vereador'`, [], opts);
    const perfilOperador = await q1(`SELECT id FROM perfis WHERE nome = 'Operador do Plenário'`, [], opts);
    if (!perfilVereador || !perfilOperador) throw new Error('Perfis padrão ausentes: execute o seed base.');

    // ---------- Partidos ----------
    const partidos = {};
    for (const p of PARTIDOS_DEMO) {
      const row = await q1(
        `INSERT INTO partidos (nome, sigla, numero, cor) VALUES ($1,$2,$3,$4) RETURNING id`,
        [p.nome, p.sigla, p.numero, p.cor],
        opts,
      );
      partidos[p.sigla] = { ...p, id: row.id };
    }

    // ---------- Legislatura ----------
    const legislatura = await q1(
      `INSERT INTO legislaturas (numero, ano_inicio, ano_fim, data_inicio, data_fim, numero_vagas, ativa, observacao)
       VALUES (1, $1, $2, $3, $4, 9, true, 'Legislatura de demonstração') RETURNING id`,
      [ano, ano + 3, `${ano}-01-01`, `${ano + 3}-12-31`],
      opts,
    );

    // ---------- Vereadores, vínculos, usuários e tablets ----------
    const senhaDemoHash = await hashSenha(DEMO_SENHA);
    const vereadores = [];
    const tablets = [];
    const periodo = `${ano}-01-01`;
    const expiraCodigo = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    for (let i = 0; i < VEREADORES_DEMO.length; i++) {
      const [nomeCompleto, nomeParlamentar] = VEREADORES_DEMO[i];
      const partido = partidos[PARTIDOS_DEMO[Math.floor(i / 3)].sigla];
      const cpf = cpfValidoDe(10000000 + i * 7917);
      const email = `vereador${i + 1}@camara.local`;

      const v = await q1(
        `INSERT INTO vereadores (nome_completo, nome_parlamentar, cpf_hash, cpf_criptografado, email, situacao)
         VALUES ($1,$2,$3,$4,$5,'ativo') RETURNING id`,
        [nomeCompleto, nomeParlamentar, hashCpf(cpf), criptografar(cpf), email],
        opts,
      );
      await exec(
        `INSERT INTO vereadores_legislaturas
           (vereador_id, legislatura_id, partido_id, numero_partido, vaga_numero, situacao, data_inicio)
         VALUES ($1,$2,$3,$4,$5,'exercicio',$6)`,
        [v.id, legislatura.id, partido.id, partido.numero, i + 1, periodo],
        opts,
      );
      const u = await q1(
        `INSERT INTO usuarios (nome, email, senha_hash, ativo, vereador_id) VALUES ($1,$2,$3,true,$4) RETURNING id`,
        [nomeParlamentar, email, senhaDemoHash, v.id],
        opts,
      );
      await exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2)', [u.id, perfilVereador.id], opts);

      const codigo = codigoAtivacao();
      const dev = await q1(
        `INSERT INTO dispositivos (nome, descricao, vereador_id, codigo_ativacao_hash, codigo_ativacao_expira_em, situacao)
         VALUES ($1,$2,$3,$4,$5,'pendente') RETURNING id`,
        [`Tablet ${String(i + 1).padStart(2, '0')} — ${nomeParlamentar}`, 'Tablet parlamentar de demonstração', v.id, hashCodigoAtivacao(codigo), expiraCodigo],
        opts,
      );
      vereadores.push({ id: v.id, nome: nomeParlamentar, email, usuarioId: u.id, dispositivoId: dev.id, partido: partido.sigla });
      tablets.push({ dispositivoId: dev.id, nome: `Tablet ${String(i + 1).padStart(2, '0')} — ${nomeParlamentar}`, vereador: nomeParlamentar, email, codigoAtivacao: codigo });
    }

    // ---------- Mesa diretora ----------
    const mesa = [
      [0, 'presidente'],
      [1, 'vice_presidente'],
      [2, 'primeiro_secretario'],
      [3, 'segundo_secretario'],
    ];
    for (const [idx, cargo] of mesa) {
      await exec(
        `INSERT INTO mesa_diretora (legislatura_id, vereador_id, cargo, data_inicio) VALUES ($1,$2,$3,$4)`,
        [legislatura.id, vereadores[idx].id, cargo, periodo],
        opts,
      );
    }

    // ---------- Operador de plenário (demonstração de perfil) ----------
    await q1(
      `INSERT INTO usuarios (nome, email, senha_hash, ativo) VALUES ($1,$2,$3,true) RETURNING id`,
      ['Operador do Plenário', 'operador@camara.local', senhaDemoHash],
      opts,
    ).then((u) => exec('INSERT INTO usuario_perfis (usuario_id, perfil_id) VALUES ($1,$2)', [u.id, perfilOperador.id], opts));

    // ---------- Matérias ----------
    const tipoMat = async (sigla) =>
      (await q1('SELECT id, nome FROM tipos_materias WHERE upper(sigla) = upper($1) AND excluido_em IS NULL', [sigla], opts)).id;
    const criarMateria = async ({ numero, tipo, ementa, situacao, autorIdx, coautores = [] }) => {
      const tm = await tipoMat(tipo);
      const m = await q1(
        `INSERT INTO materias (numero, ano, tipo_materia_id, ementa, data_apresentacao, situacao, criado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [numero, ano, tm, ementa, hoje, situacao, admin.id],
        opts,
      );
      await exec(
        `INSERT INTO materias_autores (materia_id, vereador_id, tipo, ordem) VALUES ($1,$2,'autor',0)`,
        [m.id, vereadores[autorIdx].id],
        opts,
      );
      for (let c = 0; c < coautores.length; c++) {
        await exec(
          `INSERT INTO materias_autores (materia_id, vereador_id, tipo, ordem) VALUES ($1,$2,'coautor',$3)`,
          [m.id, vereadores[coautores[c]].id, c + 1],
          opts,
        );
      }
      await q(
        `INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, usuario_id) VALUES ($1,'apresentada','Matéria protocolada na Secretaria Legislativa.',$2) RETURNING id`,
        [m.id, admin.id],
        opts,
      );
      return m.id;
    };

    const mPl1 = await criarMateria({
      numero: 1, tipo: 'PL', situacao: 'aguardando_votacao', autorIdx: 0, coautores: [1],
      ementa: 'Dispõe sobre a denominação da via pública que especifica e dá outras providências.',
    });
    const mPl2 = await criarMateria({
      numero: 2, tipo: 'PL', situacao: 'aguardando_votacao', autorIdx: 3, coautores: [4],
      ementa: 'Institui o Programa Municipal de Incentivo à Cultura e ao Patrimônio Local.',
    });
    const mPlc1 = await criarMateria({
      numero: 1, tipo: 'PLC', situacao: 'aguardando_votacao', autorIdx: 6, coautores: [7],
      ementa: 'Altera dispositivos do Código de Posturas do Município relativos à ocupação de passeios públicos.',
    });
    const mPdl1 = await criarMateria({
      numero: 1, tipo: 'PDL', situacao: 'apresentada', autorIdx: 1,
      ementa: 'Concede Título de Cidadão Honorário do Município à personalidade que especifica.',
    });
    const mReq1 = await criarMateria({
      numero: 1, tipo: 'REQ', situacao: 'apresentada', autorIdx: 4,
      ementa: 'Requer informações ao Poder Executivo sobre os serviços da rede municipal de saúde.',
    });

    // ---------- Sessão ordinária agendada com pauta publicada ----------
    const tipoSessao = await q1(`SELECT id, etapas FROM tipos_sessoes WHERE sigla = 'SO' AND excluido_em IS NULL`, [], opts);
    if (!tipoSessao) throw new Error('Tipo de sessão ordinária ausente: execute o seed base.');

    const sessao = await q1(
      `INSERT INTO sessoes
         (numero, ano, tipo_sessao_id, legislatura_id, titulo, data, horario_previsto, local, presidente_id, situacao, criado_por, observacoes)
       VALUES (1, $1, $2, $3, 'Sessão Ordinária de demonstração', $4, '09:00', 'Plenário da Câmara Municipal', $5, 'agendada', $6, 'Sessão criada pelo seed demonstrativo.')
       RETURNING id`,
      [ano, tipoSessao.id, legislatura.id, hoje, vereadores[0].id, admin.id],
      opts,
    );

    const etapas = Array.isArray(tipoSessao.etapas) ? tipoSessao.etapas : [{ chave: 'abertura', nome: 'Abertura' }, { chave: 'encerramento', nome: 'Encerramento' }];
    for (let i = 0; i < etapas.length; i++) {
      await exec(
        `INSERT INTO sessao_etapas (sessao_id, chave, nome, ordem, status)
         VALUES ($1,$2,$3,$4,$5)`,
        [sessao.id, etapas[i].chave, etapas[i].nome, i + 1, i === 0 ? 'atual' : 'pendente'],
        opts,
      );
    }

    await exec(
      `INSERT INTO sessao_participantes (sessao_id, vereador_id, partido_sigla, partido_nome, numero_partido, vaga_numero, tipo)
       SELECT $1, vl.vereador_id, p.sigla, p.nome, vl.numero_partido, vl.vaga_numero, 'membro'
         FROM vereadores_legislaturas vl JOIN partidos p ON p.id = vl.partido_id
        WHERE vl.legislatura_id = $2 AND vl.data_fim IS NULL`,
      [sessao.id, legislatura.id],
      opts,
    );
    await exec(
      `INSERT INTO sessao_presencas (sessao_id, vereador_id, status, origem)
       SELECT $1, vereador_id, 'ausente', 'sistema' FROM sessao_participantes WHERE sessao_id = $1`,
      [sessao.id],
      opts,
    );
    await exec(
      `INSERT INTO sessao_secretarios (sessao_id, vereador_id, cargo) VALUES ($1,$2,'primeiro_secretario'), ($1,$3,'segundo_secretario')`,
      [sessao.id, vereadores[2].id, vereadores[3].id],
      opts,
    );

    const pauta = await q1(
      `INSERT INTO pautas (sessao_id, titulo, status, publicada_em, criado_por) VALUES ($1,$2,'publicada', now(), $3) RETURNING id`,
      [sessao.id, 'Pauta da Sessão Ordinária', admin.id],
      opts,
    );
    const itens = [mPl1, mPl2, mPlc1];
    for (let i = 0; i < itens.length; i++) {
      await exec(
        `INSERT INTO pauta_itens (pauta_id, materia_id, ordem, etapa, status) VALUES ($1,$2,$3,'ordem_do_dia','pendente')`,
        [pauta.id, itens[i], i + 1],
        opts,
      );
      await q(
        `INSERT INTO materias_tramitacoes (materia_id, situacao, descricao, sessao_id, usuario_id)
         VALUES ($1,'aguardando_votacao','Incluída na pauta da sessão ordinária.',$2,$3) RETURNING id`,
        [itens[i], sessao.id, admin.id],
        opts,
      );
    }

    // ---------- Identidade institucional e modo demonstração ----------
    await salvarConfiguracoes(
      {
        instituicao: {
          nome: 'Câmara Municipal de Vila Horizonte',
          sigla: 'CMVH',
          municipio: 'Vila Horizonte',
          uf: 'CE',
          endereco: 'Praça da Cidadania, 100 — Centro',
          telefone: '(00) 0000-0000',
          email: 'contato@camara.local',
        },
        sistema: { modo_demonstracao: true },
      },
      admin.id,
      opts,
    );
    await exec(
      `UPDATE configuracoes_painel SET nome_institucional = 'Câmara Municipal de Vila Horizonte' WHERE id = 1`,
      [],
      opts,
    );

    await auditar(
      {
        usuario: admin,
        acao: 'sistema.seed_demo',
        modulo: 'sistema',
        entidade: 'banco',
        descricao: 'Dados de demonstração carregados (partidos, vereadores, tablets, matérias e sessão).',
        dados: { legislaturaId: legislatura.id, sessaoId: sessao.id, vereadores: vereadores.length, materias: 5 },
      },
      opts,
    );

    return {
      legislaturaId: legislatura.id,
      sessaoId: sessao.id,
      dataSessao: hoje,
      adminEmail: admin.email,
      operadorEmail: 'operador@camara.local',
      senhaDemo: DEMO_SENHA,
      emailsVereadores: vereadores.map((v) => v.email),
      tablets,
    };
  });

  return { jaExecutado: false, ...resumo };
}

export default executarSeedDemo;
