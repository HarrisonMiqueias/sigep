import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import supertest from 'supertest';
import {
  prepararBancoBase, criarAppTeste, loginStaff, criarEstrutura, prepararSessao, auth, prepararVotacao,
  abrirEEncerrar, SENHA_ADMIN,
} from './helpers.js';
import { q, q1 } from '../src/config/database.js';
import env from '../src/config/env.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const PDF_MINIMO = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');

const lerBinario = (res, cb) => {
  const partes = [];
  res.on('data', (c) => partes.push(Buffer.from(c)));
  res.on('end', () => {
    const buffer = Buffer.concat(partes);
    res.body = buffer;
    cb(null, buffer);
  });
};

const TIPOS_ESPERADOS = [
  'presenca', 'votacao_nominal', 'votacao_secreta', 'resultado_materia', 'pauta', 'sessoes_realizadas',
  'producao_legislativa', 'vereadores', 'frequencia', 'discursos', 'apartes', 'auditoria',
  'ocorrencias_logs',
];

describe('Arquivos, uploads validados e relatórios exportáveis', () => {
  let app;
  let admin;
  let estrutura;
  let cenario;
  let sid;
  let votacaoPublicaId;
  let votacaoSecretaId;

  beforeAll(async () => {
    await prepararBancoBase();
    app = criarAppTeste();
    admin = await loginStaff(app);
    estrutura = await criarEstrutura(app, admin.token, 5);
    cenario = await prepararSessao(app, admin.token, estrutura, { nMaterias: 6, iniciar: true, presenca: true });
    sid = cenario.sessao.id;

    // As duas votações são preparadas na etapa Ordem do Dia antes de qualquer encerramento:
    // enquanto houver votação preparada, a sessão não avança para o Encerramento.
    const pub = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: cenario.materias[0].id }],
      modalidade: 'nominal',
      secreta: false,
      titulo: 'Votação pública para relatórios',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    votacaoPublicaId = pub.id;

    // Votação secreta aprovada por maioria simples (4 SIM, 1 NÃO) — somente totais no relatório
    const sec = await prepararVotacao(app, admin.token, sid, {
      materias: [{ materiaId: cenario.materias[1].id }],
      modalidade: 'nominal',
      secreta: true,
      titulo: 'Votação secreta para relatórios',
      regras: { tipoMaioria: 'simples', baseCalculo: 'presentes', permitirAbstencao: true },
    });
    votacaoSecretaId = sec.id;

    // Votação nominal pública aprovada (3 SIM, 2 NÃO) — encerra automaticamente no último voto
    const fimPub = await abrirEEncerrar(app, admin.token, pub.id, {
      votos: { 0: 'sim', 1: 'sim', 2: 'sim', 3: 'nao', 4: 'nao' },
      corpoEncerrar: { estrutura },
    });
    expect(fimPub.encerrada.resultado.resultado).toBe('aprovada');

    const fimSec = await abrirEEncerrar(app, admin.token, sec.id, {
      votos: { 0: 'sim', 1: 'sim', 2: 'sim', 3: 'sim', 4: 'nao' },
      corpoEncerrar: { estrutura },
    });
    expect(fimSec.encerrada.resultado).toMatchObject({ resultado: 'aprovada', sim: 4, nao: 1, abstencao: 0, total_votos: 5 });
  });

  /* ============================ ARQUIVOS ============================ */

  it('valida upload de foto e documento por conteúdo real, limites e permissões, servindo com cabeçalhos seguros', async () => {
    // Foto PNG válida pelo administrador
    const foto = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', PNG_1X1, { filename: 'retrato.png', contentType: 'image/png' });
    expect(foto.status).toBe(201);
    expect(foto.body.url).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
    expect(foto.body.mime).toBe('image/png');
    expect(foto.body.tamanho).toBe(PNG_1X1.length);
    const caminhoFoto = path.join(env.uploadsDir, path.basename(foto.body.url));
    expect(fs.existsSync(caminhoFoto)).toBe(true);
    expect(fs.readFileSync(caminhoFoto).equals(PNG_1X1)).toBe(true);

    // Servido estaticamente com nosniff e sem execução de script
    const servida = await supertest(app).get(foto.body.url);
    expect(servida.status).toBe(200);
    expect(servida.headers['content-type']).toMatch(/image\/png/);
    expect(servida.headers['x-content-type-options']).toBe('nosniff');

    // Conteúdo falso com extensão/mimetype de imagem é rejeitado
    const falsa = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', Buffer.from('isto não é uma imagem'), { filename: 'falsa.png', contentType: 'image/png' });
    expect(falsa.status).toBe(400);
    expect(falsa.body.erro.codigo).toBe('ARQUIVO_NAO_PERMITIDO');

    // MIMETYPE não suportado é recusado antes do processamento
    const mimetypeRuim = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', Buffer.from('texto puro'), { filename: 'nota.txt', contentType: 'text/plain' });
    expect(mimetypeRuim.status).toBe(400);
    expect(mimetypeRuim.body.erro.codigo).toBe('MIMETYPE_NAO_PERMITIDO');

    // Limite de 3 MB para foto
    const grande = Buffer.alloc(3 * 1024 * 1024 + 16, 0x41);
    PNG_1X1.copy(grande, 0);
    const excedeu = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(admin.token))
      .attach('foto', grande, { filename: 'grande.png', contentType: 'image/png' });
    expect(excedeu.status).toBe(413);
    expect(excedeu.body.erro.codigo).toBe('ARQUIVO_MUITO_GRANDE');
    expect((await supertest(app).get('/api/uploads/foto').set(auth(admin.token))).status).toBe(404);

    // Documento PDF válido anexado à matéria
    const materiaId = cenario.materias[2].id;
    const anexo = await supertest(app)
      .post(`/api/materias/${materiaId}/documentos`)
      .set(auth(admin.token))
      .field('titulo', 'Parecer jurídico completo')
      .field('tipo', 'parecer')
      .attach('arquivo', PDF_MINIMO, { filename: 'parecer.pdf', contentType: 'application/pdf' });
    expect(anexo.status).toBe(201);
    const documentos = anexo.body.documentos || anexo.body.itens || anexo.body;
    expect(Array.isArray(documentos)).toBe(true);
    const doc = documentos.find((d) => d.titulo === 'Parecer jurídico completo');
    expect(doc).toBeTruthy();
    expect(doc).toMatchObject({ tipo: 'parecer', mime: 'application/pdf', nome_original: 'parecer.pdf' });
    expect(doc.arquivo_url).toMatch(/^\/uploads\/[0-9a-f-]+\.pdf$/);
    expect(fs.existsSync(path.join(env.uploadsDir, path.basename(doc.arquivo_url)))).toBe(true);

    // PDF falso ou SVG disfarçado é recusado
    const pdfFalso = await supertest(app)
      .post(`/api/materias/${materiaId}/documentos`)
      .set(auth(admin.token))
      .attach('arquivo', Buffer.from('conteúdo falso'), { filename: 'falso.pdf', contentType: 'application/pdf' });
    expect(pdfFalso.status).toBe(400);
    expect(pdfFalso.body.erro.codigo).toBe('ARQUIVO_NAO_PERMITIDO');
    const svg = await supertest(app)
      .post(`/api/materias/${materiaId}/documentos`)
      .set(auth(admin.token))
      .attach('arquivo', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), {
        filename: 'desenho.pdf', contentType: 'application/pdf',
      });
    expect(svg.status).toBe(400);
    expect(svg.body.erro.codigo).toBe('ARQUIVO_NAO_PERMITIDO');

    // Remoção lógica do documento
    const removido = await supertest(app)
      .delete(`/api/materias/${materiaId}/documentos/${doc.id}`)
      .set(auth(admin.token));
    expect(removido.status).toBe(200);
    const linhaDoc = await q1('SELECT excluido_em FROM materias_documentos WHERE id = $1', [doc.id]);
    expect(linhaDoc.excluido_em).toBeTruthy();

    // Auditoria dos eventos de arquivo
    const acoes = await q(
      `SELECT acao, dados FROM auditoria
        WHERE acao IN ('arquivo.foto_enviada','materia.documento_adicionado','materia.documento_removido')
        ORDER BY id`,
    );
    expect(acoes.map((a) => a.acao)).toEqual(expect.arrayContaining([
      'arquivo.foto_enviada', 'materia.documento_adicionado', 'materia.documento_removido',
    ]));
    const acaoFoto = acoes.find((a) => a.acao === 'arquivo.foto_enviada');
    expect(acaoFoto.dados.url).toBe(foto.body.url);
  });

  it('restringe uploads a quem possui arquivos.enviar / materias.editar', async () => {
    const perfilSemUpload = await supertest(app).post('/api/perfis').set(auth(admin.token)).send({
      nome: 'Somente Dashboard para Arquivos', permissoes: ['dashboard.ver'],
    });
    expect(perfilSemUpload.status).toBe(201);
    const perfis = await supertest(app).get('/api/perfis').set(auth(admin.token));
    const perfil = perfis.body.itens.find((p) => p.nome === 'Somente Dashboard para Arquivos');

    const usuario = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Usuário Sem Upload', email: 'sem.upload@teste.local', senha: 'Acesso@2026', ativo: true,
      deveTrocarSenha: false, perfis: [perfil.id],
    });
    expect(usuario.status).toBe(201);
    const login = await supertest(app).post('/api/auth/login').send({ email: 'sem.upload@teste.local', senha: 'Acesso@2026' });
    expect(login.status).toBe(200);
    const token = login.body.accessToken;

    const negadoFoto = await supertest(app)
      .post('/api/uploads/foto')
      .set(auth(token))
      .attach('foto', PNG_1X1, { filename: 'retrato.png', contentType: 'image/png' });
    expect(negadoFoto.status).toBe(403);
    expect(negadoFoto.body.erro.codigo).toBe('SEM_PERMISSAO');

    const negadoDoc = await supertest(app)
      .post(`/api/materias/${cenario.materias[2].id}/documentos`)
      .set(auth(token))
      .attach('arquivo', PDF_MINIMO, { filename: 'parecer.pdf', contentType: 'application/pdf' });
    expect(negadoDoc.status).toBe(403);

    // Sem autenticação: 401
    expect((await supertest(app).post('/api/uploads/foto').attach('foto', PNG_1X1, 'a.png')).status).toBe(401);
  });

  /* ============================ RELATÓRIOS ============================ */

  it('expõe o catálogo de 13 relatórios e gera dados reais (JSON) para todos os tipos', async () => {
    const catalogo = await supertest(app).get('/api/relatorios/catalogo').set(auth(admin.token));
    expect(catalogo.status).toBe(200);
    expect(catalogo.body.itens).toHaveLength(13);
    expect(catalogo.body.itens.map((r) => r.tipo)).toEqual(TIPOS_ESPERADOS);
    for (const item of catalogo.body.itens) {
      expect(typeof item.nome).toBe('string');
      expect(typeof item.descricao).toBe('string');
      expect(Array.isArray(item.colunas)).toBe(true);
      expect(item.colunas.length).toBeGreaterThan(3);
      for (const c of item.colunas) {
        expect(c).toMatchObject({ chave: expect.any(String), titulo: expect.any(String) });
      }
    }

    // Todos os tipos geram JSON válido com metadados e linhas coerentes
    for (const tipo of TIPOS_ESPERADOS) {
      const r = await supertest(app).get(`/api/relatorios/${tipo}`).set(auth(admin.token));
      expect(r.status, `relatório ${tipo}`).toBe(200);
      expect(r.body.tipo).toBe(tipo);
      expect(typeof r.body.nome).toBe('string');
      expect(typeof r.body.geradoEm).toBe('string');
      expect(typeof r.body.instituicao).toBe('string');
      expect(Array.isArray(r.body.colunas)).toBe(true);
      expect(Array.isArray(r.body.linhas)).toBe(true);
      expect(r.body.totalLinhas).toBe(r.body.linhas.length);
      // Cada linha traz todas as colunas definidas; campos internos não vazam (à exceção de
      // `votacao`, usado como apoio interno pelo relatório de resultado por matéria)
      const chaves = new Set(r.body.colunas.map((c) => c.chave));
      const extrasPermitidos = tipo === 'resultado_materia' ? new Set(['votacao']) : new Set();
      for (const linha of r.body.linhas) {
        for (const c of r.body.colunas) {
          expect(Object.prototype.hasOwnProperty.call(linha, c.chave), `coluna "${c.chave}" ausente em ${tipo}`).toBe(true);
        }
        for (const chave of Object.keys(linha)) {
          if (!chaves.has(chave)) {
            expect(extrasPermitidos.has(chave), `coluna inesperada "${chave}" em ${tipo}`).toBe(true);
          }
        }
      }
    }

    // Conferência de conteúdo real (dados do PostgreSQL, não dados fictícios)
    const presenca = await supertest(app).get(`/api/relatorios/presenca?sessaoId=${sid}`).set(auth(admin.token));
    expect(presenca.status).toBe(200);
    expect(presenca.body.totalLinhas).toBe(5);
    expect(presenca.body.linhas.every((l) => l.status === 'presente')).toBe(true);
    expect(presenca.body.linhas.map((l) => l.parlamentar).sort()).toEqual(
      Array.from({ length: 5 }, (_, i) => `Vereador Teste ${i + 1}`).sort(),
    );

    const nominal = await supertest(app).get(`/api/relatorios/votacao_nominal?sessaoId=${sid}`).set(auth(admin.token));
    expect(nominal.status).toBe(200);
    expect(nominal.body.totalLinhas).toBe(5);
    const votosNominais = nominal.body.linhas.map((l) => l.voto).sort();
    expect(votosNominais).toEqual(['nao', 'nao', 'sim', 'sim', 'sim']);
    expect(nominal.body.linhas.every((l) => l.sessao && l.votacao && l.parlamentar)).toBe(true);
    // Votos secretos nunca aparecem no relatório nominal
    expect(JSON.stringify(nominal.body.linhas)).not.toContain(votacaoSecretaId);

    const secreta = await supertest(app).get(`/api/relatorios/votacao_secreta?sessaoId=${sid}`).set(auth(admin.token));
    expect(secreta.status).toBe(200);
    expect(secreta.body.totalLinhas).toBe(1);
    expect(secreta.body.linhas[0]).toMatchObject({
      sessao: expect.any(String), resultado: 'aprovada', sim: 4, nao: 1, abstencao: 0, total_votos: 5,
      total_aptos: 5, total_membros: 5, turno: 1,
    });
    expect(secreta.body.linhas[0].hash).toMatch(/^[0-9a-f]{64}$/);
    const textoSecreta = JSON.stringify(secreta.body.linhas);
    expect(textoSecreta).not.toMatch(/Vereador Teste/);
    expect(textoSecreta).not.toMatch(/vereadorId|parlamentar/i);

    const resultadoMateria = await supertest(app).get(`/api/relatorios/resultado_materia?sessaoId=${sid}`).set(auth(admin.token));
    expect(resultadoMateria.status).toBe(200);
    expect(resultadoMateria.body.totalLinhas).toBe(2);
    expect(resultadoMateria.body.linhas.every((l) => l.resultado === 'aprovada')).toBe(true);
    expect(resultadoMateria.body.linhas.map((l) => l.secreta).sort()).toEqual(['Não', 'Sim']);

    const pauta = await supertest(app).get(`/api/relatorios/pauta?sessaoId=${sid}`).set(auth(admin.token));
    expect(pauta.status).toBe(200);
    expect(pauta.body.totalLinhas).toBe(6);
    expect(pauta.body.linhas.map((l) => l.ordem)).toEqual([1, 2, 3, 4, 5, 6]);

    const sessoes = await supertest(app).get('/api/relatorios/sessoes_realizadas').set(auth(admin.token));
    expect(sessoes.status).toBe(200);
    const sessaoRel = sessoes.body.linhas.find((l) => l.sessao.startsWith(String(cenario.sessao.numero)));
    expect(sessaoRel).toMatchObject({ presentes: 5, total_participantes: 5, votacoes_encerradas: 2, situacao: 'em_andamento' });

    const vereadores = await supertest(app).get('/api/relatorios/vereadores').set(auth(admin.token));
    expect(vereadores.status).toBe(200);
    expect(vereadores.body.totalLinhas).toBe(5);

    const frequencia = await supertest(app).get(`/api/relatorios/frequencia?sessaoId=${sid}`).set(auth(admin.token));
    expect(frequencia.status).toBe(200);
    expect(frequencia.body.totalLinhas).toBe(5);
    for (const l of frequencia.body.linhas) {
      expect(l.presencas).toBeGreaterThanOrEqual(1);
      expect(Number(l.percentual_presenca)).toBeGreaterThan(0);
    }

    const auditoria = await supertest(app).get('/api/relatorios/auditoria').set(auth(admin.token));
    expect(auditoria.status).toBe(200);
    expect(auditoria.body.totalLinhas).toBeGreaterThan(20);

    // Filtros: por votação específica e período
    const secretaFiltrada = await supertest(app).get(`/api/relatorios/votacao_secreta?votacaoId=${votacaoSecretaId}`).set(auth(admin.token));
    expect(secretaFiltrada.status).toBe(200);
    expect(secretaFiltrada.body.totalLinhas).toBe(1);
    const nominalPorVotacao = await supertest(app).get(`/api/relatorios/votacao_nominal?votacaoId=${votacaoPublicaId}`).set(auth(admin.token));
    expect(nominalPorVotacao.status).toBe(200);
    expect(nominalPorVotacao.body.totalLinhas).toBe(5);
    const hoje = new Date().toISOString().slice(0, 10);
    const presencaPeriodo = await supertest(app).get(`/api/relatorios/presenca?dataInicio=${hoje}&dataFim=${hoje}`).set(auth(admin.token));
    expect(presencaPeriodo.status).toBe(200);
    expect(presencaPeriodo.body.totalLinhas).toBe(5);
    const futuro = await supertest(app).get('/api/relatorios/presenca?dataInicio=2099-01-01&dataFim=2099-12-31').set(auth(admin.token));
    expect(futuro.status).toBe(200);
    expect(futuro.body.totalLinhas).toBe(0);

    // Validações
    const desconhecido = await supertest(app).get('/api/relatorios/relatorio_que_nao_existe').set(auth(admin.token));
    expect(desconhecido.status).toBe(404);
    expect(desconhecido.body.erro.codigo).toBe('RELATORIO_NAO_ENCONTRADO');
    const dataInvalida = await supertest(app).get('/api/relatorios/presenca?dataInicio=01/01/2026').set(auth(admin.token));
    expect(dataInvalida.status).toBe(400);
    expect(dataInvalida.body.erro.codigo).toBe('DATA_INVALIDA');
    const formatoInvalido = await supertest(app).get('/api/relatorios/presenca?formato=docx').set(auth(admin.token));
    expect(formatoInvalido.status).toBe(400);
    expect(formatoInvalido.body.erro.codigo).toBe('FORMATO_INVALIDO');
  });

  it('exporta em CSV, XLSX, PDF e JSON para download com cabeçalhos e assinaturas de arquivo corretos', async () => {
    // CSV: BOM UTF-8, separador ';', aspas e conteúdo real
    const csv = await supertest(app)
      .get(`/api/relatorios/presenca?formato=csv&sessaoId=${sid}`)
      .set(auth(admin.token))
      .buffer(true)
      .parse(lerBinario);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(csv.headers['content-disposition']).toMatch(/^attachment; filename="sigep-presenca-\d{8}-\d{6}\.csv"$/);
    expect(csv.headers['cache-control']).toBe('no-store');
    const csvBuf = csv.body;
    expect(csvBuf[0]).toBe(0xef);
    expect(csvBuf[1]).toBe(0xbb);
    expect(csvBuf[2]).toBe(0xbf);
    const csvTexto = csvBuf.toString('utf8').replace(/^\uFEFF/, '');
    const linhasCsv = csvTexto.trim().split('\r\n');
    expect(linhasCsv[0]).toBe('"Sessão";"Data";"Tipo";"Parlamentar";"Partido";"Status";"Origem";"Registrado em";"Justificativa"');
    expect(linhasCsv).toHaveLength(1 + 5);
    expect(csvTexto).toContain('"Vereador Teste 1"');
    expect(csvTexto).toContain('"presente"');

    // XLSX: arquivo ZIP (assinatura PK) com tamanho compatível com planilha Excel
    const xlsx = await supertest(app)
      .get('/api/relatorios/votacao_nominal?formato=xlsx')
      .set(auth(admin.token))
      .buffer(true)
      .parse(lerBinario);
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(xlsx.headers['content-disposition']).toMatch(/^attachment; filename="sigep-votacao_nominal-\d{8}-\d{6}\.xlsx"$/);
    expect(xlsx.body[0]).toBe(0x50);
    expect(xlsx.body[1]).toBe(0x4b);
    expect(xlsx.body.length).toBeGreaterThan(2000);

    // PDF: assinatura %PDF- e tamanho mínimo de um documento gerado
    const pdf = await supertest(app)
      .get(`/api/relatorios/votacao_secreta?formato=pdf&sessaoId=${sid}`)
      .set(auth(admin.token))
      .buffer(true)
      .parse(lerBinario);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^attachment; filename="sigep-votacao_secreta-\d{8}-\d{6}\.pdf"$/);
    expect(pdf.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.body.length).toBeGreaterThan(2000);
    // PDF não incorpora nomes de parlamentares em relatório secreto (conteúdo é gerado só das colunas)
    const conteudoPdf = pdf.body.toString('latin1');
    expect(conteudoPdf).not.toContain('Vereador Teste');

    // JSON para download: attachment com JSON estruturado completo
    const jsonDl = await supertest(app)
      .get(`/api/relatorios/votacao_nominal?formato=json&download=1&sessaoId=${sid}`)
      .set(auth(admin.token))
      .buffer(true)
      .parse(lerBinario);
    expect(jsonDl.status).toBe(200);
    expect(jsonDl.headers['content-type']).toMatch(/^application\/json; charset=utf-8/);
    expect(jsonDl.headers['content-disposition']).toMatch(/^attachment; filename="sigep-votacao_nominal-.*\.json"$/);
    const relJson = JSON.parse(jsonDl.body.toString('utf8'));
    expect(relJson.tipo).toBe('votacao_nominal');
    expect(relJson.linhas).toHaveLength(5);

    // JSON interativo (sem download=1) não é anexo
    const jsonInterativo = await supertest(app)
      .get(`/api/relatorios/votacao_nominal?sessaoId=${sid}`)
      .set(auth(admin.token));
    expect(jsonInterativo.status).toBe(200);
    expect(jsonInterativo.headers['content-disposition']).toBeUndefined();
    expect(jsonInterativo.body.linhas).toHaveLength(5);

    // Exportações registradas na auditoria com tipo, formato e filtros
    const logsExport = await q(
      "SELECT dados FROM auditoria WHERE acao = 'relatorio.exportado' ORDER BY id",
    );
    expect(logsExport.length).toBeGreaterThanOrEqual(4);
    const formatos = logsExport.map((l) => l.dados.formato);
    expect(formatos).toEqual(expect.arrayContaining(['csv', 'xlsx', 'pdf', 'json']));
    const csvLog = logsExport.find((l) => l.dados.formato === 'csv');
    expect(csvLog.dados).toMatchObject({ tipo: 'presenca', filtros: { sessaoId: sid }, totalLinhas: 5 });
    expect(csvLog.dados.arquivo).toMatch(/^sigep-presenca-.*\.csv$/);

    // Relatórios secretos exportados não carregam escolhas individuais
    const linhaCsv = csvTexto.split('\r\n')[1];
    expect(linhaCsv.split(';')).toHaveLength(9);
  });

  it('exige relatorios.ver para consultar e relatorios.exportar para qualquer exportação', async () => {
    // Perfil com relatorios.ver, sem relatorios.exportar
    const pLeitura = await supertest(app).post('/api/perfis').set(auth(admin.token)).send({
      nome: 'Leitura de Relatórios', permissoes: ['relatorios.ver'],
    });
    expect(pLeitura.status).toBe(201);
    const pSem = await supertest(app).post('/api/perfis').set(auth(admin.token)).send({
      nome: 'Sem Relatórios', permissoes: ['dashboard.ver'],
    });
    expect(pSem.status).toBe(201);
    const perfis = (await supertest(app).get('/api/perfis').set(auth(admin.token))).body.itens;
    const perfilLeitura = perfis.find((p) => p.nome === 'Leitura de Relatórios');
    const perfilSem = perfis.find((p) => p.nome === 'Sem Relatórios');

    const uLeitura = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Usuário Leitor de Relatórios', email: 'leitor.relatorios@teste.local', senha: 'Acesso@2026',
      ativo: true, deveTrocarSenha: false, perfis: [perfilLeitura.id],
    });
    expect(uLeitura.status).toBe(201);
    const uSem = await supertest(app).post('/api/usuarios').set(auth(admin.token)).send({
      nome: 'Usuário Sem Relatórios', email: 'sem.relatorios@teste.local', senha: 'Acesso@2026',
      ativo: true, deveTrocarSenha: false, perfis: [perfilSem.id],
    });
    expect(uSem.status).toBe(201);

    const loginLeitura = await supertest(app).post('/api/auth/login').send({ email: 'leitor.relatorios@teste.local', senha: 'Acesso@2026' });
    expect(loginLeitura.status).toBe(200);
    const tokenLeitura = loginLeitura.body.accessToken;
    const loginSem = await supertest(app).post('/api/auth/login').send({ email: 'sem.relatorios@teste.local', senha: 'Acesso@2026' });
    expect(loginSem.status).toBe(200);
    const tokenSem = loginSem.body.accessToken;

    // Leitura: catálogo e JSON funcionam
    expect((await supertest(app).get('/api/relatorios/catalogo').set(auth(tokenLeitura))).status).toBe(200);
    const leitura = await supertest(app).get(`/api/relatorios/presenca?sessaoId=${sid}`).set(auth(tokenLeitura));
    expect(leitura.status).toBe(200);
    expect(leitura.body.totalLinhas).toBe(5);

    // Exportação negada sem relatorios.exportar (csv, xlsx, pdf e json como anexo)
    for (const query of ['formato=csv', 'formato=xlsx', 'formato=pdf', 'formato=json&download=1']) {
      const negado = await supertest(app).get(`/api/relatorios/presenca?${query}`).set(auth(tokenLeitura));
      expect(negado.status, query).toBe(403);
      expect(negado.body.erro.codigo).toBe('SEM_PERMISSAO');
    }
    // Nenhuma exportação do usuário restrito foi auditada
    const auditoriaNegada = await q1(
      "SELECT count(*)::int AS total FROM auditoria WHERE acao = 'relatorio.exportado' AND usuario_email = 'leitor.relatorios@teste.local'",
    );
    expect(auditoriaNegada.total).toBe(0);

    // Sem permissão alguma de relatórios: nem catálogo nem consulta
    expect((await supertest(app).get('/api/relatorios/catalogo').set(auth(tokenSem))).status).toBe(403);
    expect((await supertest(app).get('/api/relatorios/presenca').set(auth(tokenSem))).status).toBe(403);
    expect((await supertest(app).get('/api/relatorios/presenca?formato=csv').set(auth(tokenSem))).status).toBe(403);

    // Sem autenticação: 401
    expect((await supertest(app).get('/api/relatorios/catalogo')).status).toBe(401);
    expect((await supertest(app).get('/api/relatorios/presenca')).status).toBe(401);

    // Cadeia de auditoria continua íntegra após os testes
    const verificado = await supertest(app).get('/api/auditoria/verificar').set(auth(admin.token));
    expect(verificado.status).toBe(200);
    expect(verificado.body.ok).toBe(true);
  });
});
