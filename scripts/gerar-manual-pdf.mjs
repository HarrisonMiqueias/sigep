#!/usr/bin/env node
/**
 * Gera o PDF oficial do Manual do Usuário do SIGEP a partir de:
 *  - frontend/src/data/manual.js (conteúdo das seções)
 *  - frontend/public/manual/*.svg (ilustrações, convertidas para PNG via LibreOffice)
 *
 * Uso: node scripts/gerar-manual-pdf.mjs
 * Saída: frontend/public/manual/manual-do-usuario-sigep.pdf
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { SECOES } from '../frontend/src/data/manual.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const PDFDocument = require(path.join(raiz, 'backend/node_modules/pdfkit'));

const publicManual = path.join(raiz, 'frontend/public/manual');
const pngDir = process.env.MANUAL_PNG_DIR || path.join(os.tmpdir(), 'manual-png');
const saida = path.join(publicManual, 'manual-do-usuario-sigep.pdf');

// ---------- 1. Converter SVGs em PNG (cache em /tmp/manual-png) ----------
fs.mkdirSync(pngDir, { recursive: true });
for (const secao of SECOES) {
  if (!secao.imagem) continue;
  const svg = path.join(raiz, 'frontend/public', secao.imagem.replace(/^\//, ''));
  const png = path.join(pngDir, path.basename(svg, '.svg') + '.png');
  const precisa = !fs.existsSync(png) || fs.statSync(png).mtimeMs < fs.statSync(svg).mtimeMs;
  if (precisa) {
    try {
      execFileSync('libreoffice', ['--headless', '--convert-to', 'png', '--outdir', pngDir, svg], { stdio: 'ignore', timeout: 45000 });
    } catch (e) {
      console.warn(`Aviso: não foi possível converter ${svg} com LibreOffice: ${e.message}`);
    }
  }
}

// ---------- 2. Helpers de desenho ----------
const C = {
  navy: '#0b2545', deep: '#06172e', navy2: '#123a66', gold: '#c9a227', gold2: '#e8b93a',
  text: '#172338', body: '#344054', muted: '#5b6b82', border: '#dde4ee', bg: '#f7f9fc',
  green: '#1c7c54', greenBg: '#e4f4ec', amber: '#b54708', amberBg: '#fff8e6', amberBorder: '#f3dfa5',
  blue: '#175cd3', blueBg: '#e8f1fd', white: '#ffffff',
};

const limpar = (s) => String(s || '')
  .replace(/→/g, '->')
  .replace(/−/g, '-')
  .replace(/✓/g, 'OK')
  .replace(/[\u2028\u2029]/g, ' ');

const doc = new PDFDocument({
  size: 'A4',
  autoFirstPage: false,
  bufferPages: true,
  compress: true,
  margins: { top: 66, bottom: 58, left: 46, right: 46 },
  info: {
    Title: 'Manual do Usuário — SIGEP',
    Author: 'SIGEP — Sistema Integrado de Gestão Eletrônica do Plenário',
    Subject: 'Manual completo do usuário do SIGEP',
    Keywords: 'SIGEP, manual, plenário, votação, sessão, tablet, auditoria',
  },
});

const ML = 46;
const MR = 46;
const MT = 66;
const MB = 58;
const pageW = () => doc.page.width;
const pageH = () => doc.page.height;
const largura = () => pageW() - ML - MR;

const paginasMeta = []; // { titulo: string|null }
let secaoAtual = null;
doc.on('pageAdded', () => { paginasMeta.push({ titulo: secaoAtual }); });

function novaPagina(titulo = null) {
  secaoAtual = titulo;
  doc.addPage();
  doc.y = MT;
  return doc.bufferedPageRange().count - 1;
}

function fonte(bold, size, color = C.body) {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  return doc;
}

function paragrafo(texto, { size = 9.6, bold = false, color = C.body, width = largura(), x = ML, lineGap = 2.4, align = 'left' } = {}) {
  fonte(bold, size, color);
  doc.text(limpar(texto), x, doc.y, { width, lineGap, align });
  return doc.y;
}

function garantirEspaco(altura) {
  if (doc.y + altura > pageH() - MB) {
    secaoAtual = paginasMeta[paginasMeta.length - 1]?.titulo || secaoAtual;
    doc.addPage();
    doc.y = MT;
  }
}

function tituloBloco(texto) {
  garantirEspaco(30);
  doc.moveDown(0.55);
  fonte(true, 11, C.navy);
  doc.text(limpar(texto), ML, doc.y, { width: largura(), lineGap: 1.5 });
  doc.moveDown(0.35);
}

function itemNumerado(numero, texto) {
  const w = largura();
  const textoW = w - 36;
  fonte(false, 9.2, C.body);
  const hTexto = doc.heightOfString(limpar(texto), { width: textoW, lineGap: 2.2 });
  const boxH = Math.max(30, hTexto + 14);
  garantirEspaco(boxH + 6);
  const y = doc.y;
  doc.roundedRect(ML, y, w, boxH, 6).fillAndStroke(C.bg, '#e8edf4');
  doc.circle(ML + 17, y + 16, 8.5).fill(C.navy);
  fonte(true, 7.8, C.white);
  doc.text(String(numero), ML + 10.5, y + 12.7, { width: 13, align: 'center', lineBreak: false });
  fonte(false, 9.2, C.body);
  doc.text(limpar(texto), ML + 32, y + 7.5, { width: textoW, lineGap: 2.2 });
  doc.y = y + boxH + 6;
}

function cartao(titulo, texto) {
  const w = largura();
  const innerW = w - 30;
  fonte(true, 9.2, C.navy);
  const hT = doc.heightOfString(limpar(titulo), { width: innerW });
  fonte(false, 8.6, C.muted);
  const hX = doc.heightOfString(limpar(texto), { width: innerW, lineGap: 2 });
  const boxH = hT + hX + 19;
  garantirEspaco(boxH + 7);
  const y = doc.y;
  doc.roundedRect(ML, y, w, boxH, 6).fillAndStroke(C.white, C.border);
  doc.rect(ML, y, 3, boxH).fill(C.gold);
  fonte(true, 9.2, C.navy);
  doc.text(limpar(titulo), ML + 14, y + 8, { width: innerW });
  fonte(false, 8.6, C.muted);
  doc.text(limpar(texto), ML + 14, y + 8 + hT + 2, { width: innerW, lineGap: 2 });
  doc.y = y + boxH + 7;
}

function calloutDica(texto) {
  const w = largura();
  const innerW = w - 30;
  const conteudo = `Dica: ${texto}`;
  fonte(false, 9, '#5c4308');
  const h = doc.heightOfString(limpar(conteudo), { width: innerW, lineGap: 2.2 });
  const boxH = h + 16;
  garantirEspaco(boxH + 8);
  const y = doc.y;
  doc.roundedRect(ML, y, w, boxH, 6).fillAndStroke(C.amberBg, C.amberBorder);
  fonte(true, 9, C.amber);
  doc.text('!', ML + 10, y + 8, { width: 12, align: 'center', lineBreak: false });
  fonte(false, 9, '#5c4308');
  doc.text(limpar(conteudo), ML + 24, y + 8, { width: innerW, lineGap: 2.2 });
  doc.y = y + boxH + 8;
}

function desenharIlustracao(secao) {
  if (!secao.imagem) return;
  const png = path.join(pngDir, path.basename(secao.imagem, '.svg') + '.png');
  if (!fs.existsSync(png)) return;
  const w = largura();
  const h = Math.round(w * (680 / 1200));
  const capH = 26;
  garantirEspaco(h + capH + 16);
  const y = doc.y;
  doc.image(png, ML, y, { width: w, height: h });
  doc.lineWidth(0.8).roundedRect(ML, y, w, h, 6).stroke(C.border);
  fonte(false, 8, C.muted);
  doc.text(limpar(secao.legenda || secao.titulo), ML + 2, y + h + 6, { width: w - 4, lineGap: 1 });
  doc.y = y + h + capH + 12;
}

// ---------- 3. Capa ----------
novaPagina(null);
doc.page.margins.bottom = 0;
{
  const W = pageW();
  const H = pageH();
  const grad = doc.linearGradient(0, 0, W, H);
  grad.stop(0, '#0b2545').stop(0.62, '#123a66').stop(1, '#06172e');
  doc.rect(0, 0, W, H).fill(grad);
  // Elementos decorativos
  doc.save();
  doc.fillOpacity(0.08).fill('#e8b93a').circle(W - 70, 150, 170).fill();
  doc.fillOpacity(0.06).fill('#ffffff').circle(80, H - 110, 210).fill();
  doc.restore();
  // Escudo / marca
  const gold = doc.linearGradient(56, 70, 106, 120);
  gold.stop(0, C.gold2).stop(1, C.gold);
  doc.roundedRect(56, 70, 50, 50, 12).fill(gold);
  fonte(true, 26, C.deep);
  doc.text('S', 56, 80, { width: 50, align: 'center', lineBreak: false });
  fonte(true, 21, C.white);
  doc.text('SIGEP', 120, 74, { width: 300 });
  fonte(false, 8.6, '#9fb3cd');
  doc.text('SISTEMA INTEGRADO DE GESTÃO ELETRÔNICA DO PLENÁRIO', 120, 102, { width: 380 });

  // Selo
  doc.roundedRect(56, 196, 212, 28, 14).fillOpacity(1).fill('#173a63').fillOpacity(1);
  doc.roundedRect(56, 196, 212, 28, 14).lineWidth(0.8).stroke('#8a6d1e');
  fonte(true, 8.8, '#f3d77a');
  doc.text('MANUAL DO USUÁRIO · VERSÃO 1.0', 56, 205, { width: 212, align: 'center', lineBreak: false });

  fonte(true, 34, C.white);
  doc.text('Manual do usuário', 56, 248, { width: W - 112, lineGap: 2 });
  fonte(true, 34, C.gold2);
  doc.text('SIGEP', 56, 290, { width: W - 112 });

  fonte(false, 12.2, '#d5e1f1');
  doc.text(
    'Guia completo de todas as funções do sistema: acesso e segurança, sessões, presença e quórum, votações auditáveis, discursos e apartes, matérias e pauta, tablets dos parlamentares, telão do plenário, portal público, relatórios, auditoria, configurações, usuários e notificações.',
    56, 354, { width: W - 112, lineGap: 4.5 }
  );

  // Blocos de destaque
  const blocos = [
    ['18', 'seções explicadas passo a passo'],
    ['16', 'ilustrações dos módulos do sistema'],
    ['55', 'permissões e perfis documentados'],
  ];
  const bw = (W - 112 - 24) / 3;
  blocos.forEach(([n, t], i) => {
    const x = 56 + i * (bw + 12);
    const y = 476;
    doc.save();
    doc.fillOpacity(0.09).roundedRect(x, y, bw, 86, 10).fill('#ffffff');
    doc.strokeOpacity(0.28).lineWidth(0.7).roundedRect(x, y, bw, 86, 10).stroke('#ffffff');
    doc.restore();
    fonte(true, 24, C.gold2);
    doc.text(n, x + 14, y + 14, { width: bw - 28 });
    fonte(false, 8.6, '#cdd8e8');
    doc.text(t, x + 14, y + 48, { width: bw - 28, lineGap: 1.5 });
  });

  // Sumário resumido na capa
  fonte(true, 10.5, C.gold2);
  doc.text('O QUE VOCÊ ENCONTRA NESTE MANUAL', 56, 606, { width: W - 112 });
  const itens = [
    'Operação completa da sessão plenária: etapas, quórum, presença, pauta, ata e ocorrências',
    'Votações nominais, secretas, simbólicas e em bloco com regras de maioria, turnos e desempate',
    'Discursos com cronômetro oficial no servidor, fila de inscrições e apartes',
    'Ativação e gestão de tablets, modo tablet do parlamentar, telão e portal público',
    'Relatórios oficiais em CSV, XLSX e PDF, trilha de auditoria com hash SHA-256 e configurações',
  ];
  let y = 628;
  for (const item of itens) {
    fonte(true, 9.2, C.gold2);
    doc.text('•', 56, y, { lineBreak: false });
    fonte(false, 9.2, '#d5e1f1');
    doc.text(item, 68, y, { width: W - 124, lineGap: 1.5 });
    y = doc.y + 3;
  }

  // Rodapé da capa
  doc.rect(56, H - 78, W - 112, 1).fillOpacity(0.25).fill('#ffffff').fillOpacity(1);
  fonte(false, 8.6, '#9fb3cd');
  doc.text('Documento institucional · gerado pelo próprio sistema', 56, H - 66, { width: 280 });
  doc.text('Acesso online: /admin/manual', 56, H - 66, { width: W - 112, align: 'right' });
}
doc.page.margins.bottom = MB;

// ---------- 4. Sumário (conteúdo desenhado após saber as páginas) ----------
const indiceSumario = novaPagina('Sumário');
// Guardamos a posição de início das seções
const paginasSecoes = {};

// ---------- 5. Seções ----------
for (const secao of SECOES) {
  paginasSecoes[secao.id] = novaPagina(secao.titulo);
  const w = largura();

  // Cabeçalho da seção
  doc.roundedRect(ML, doc.y, 34, 24, 6).fill(C.navy);
  fonte(true, 9, C.white);
  doc.text(secao.numero, ML, doc.y + 7, { width: 34, align: 'center', lineBreak: false });
  fonte(true, 8.5, C.gold);
  doc.text('SEÇÃO', ML + 42, doc.y + 8, { width: 60, lineBreak: false });
  doc.y += 30;

  fonte(true, 20, C.navy);
  doc.text(limpar(secao.titulo), ML, doc.y, { width: w, lineGap: 1.5 });
  doc.moveDown(0.25);
  if (secao.caminho) {
    fonte(true, 8.6, C.blue);
    doc.text(limpar(secao.caminho), ML, doc.y, { width: w });
  }
  doc.moveDown(0.5);
  doc.rect(ML, doc.y, 54, 3).fill(C.gold);
  doc.moveDown(0.7);

  // Resumo
  paragrafo(secao.resumo, { size: 10, color: C.body, lineGap: 3 });
  doc.moveDown(0.7);

  // Ilustração
  desenharIlustracao(secao);

  // Passo a passo
  if (secao.passos?.length) {
    tituloBloco('Como usar — passo a passo');
    secao.passos.forEach((p, i) => itemNumerado(i + 1, p));
  }

  // Checklist / rotina
  if (secao.checklist?.length) {
    for (const fase of secao.checklist) {
      tituloBloco(fase.fase);
      for (const item of fase.itens) {
        garantirEspaco(24);
        const y = doc.y;
        doc.circle(ML + 6, y + 5, 2.6).fill(C.green);
        fonte(false, 9.2, C.body);
        doc.text(limpar(item), ML + 16, y, { width: w - 16, lineGap: 2.2 });
        doc.y = Math.max(doc.y, y + 14) + 4;
      }
    }
  }

  // Recursos / funcionalidades
  if (secao.recursos?.length) {
    tituloBloco('Funcionalidades e detalhes');
    for (const r of secao.recursos) cartao(r.titulo, r.texto);
  }

  // FAQ
  if (secao.faq?.length) {
    tituloBloco('Perguntas frequentes');
    for (const f of secao.faq) {
      const ww = largura() - 26;
      fonte(true, 9.3, C.navy);
      const hP = doc.heightOfString(limpar(f.pergunta), { width: ww, lineGap: 1.5 });
      fonte(false, 8.9, C.body);
      const hR = doc.heightOfString(limpar(f.resposta), { width: ww, lineGap: 2.2 });
      const boxH = hP + hR + 22;
      garantirEspaco(boxH + 7);
      const y = doc.y;
      doc.roundedRect(ML, y, largura(), boxH, 6).fillAndStroke(C.white, C.border);
      fonte(true, 9.3, C.navy);
      doc.text(limpar(f.pergunta), ML + 12, y + 8, { width: ww, lineGap: 1.5 });
      fonte(false, 8.9, C.body);
      doc.text(limpar(f.resposta), ML + 12, y + 8 + hP + 3, { width: ww, lineGap: 2.2 });
      doc.y = y + boxH + 7;
    }
  }

  // Dica
  if (secao.dica) {
    doc.moveDown(0.35);
    calloutDica(secao.dica);
  }
}

// ---------- 6. Desenhar Sumário com números de página ----------
{
  doc.switchToPage(indiceSumario);
  doc.y = MT;
  fonte(true, 22, C.navy);
  doc.text('Sumário', ML, MT, { width: largura() });
  doc.moveDown(0.35);
  doc.rect(ML, doc.y, 54, 3).fill(C.gold);
  doc.y += 16;
  fonte(false, 9.2, C.muted);
  doc.text('Clique em qualquer seção no PDF para navegar até ela (quando suportado pelo leitor).', ML, doc.y, { width: largura() });
  doc.y += 18;
  const totalPaginas = doc.bufferedPageRange().count;
  for (const secao of SECOES) {
    garantirEspaco(26);
    const y = doc.y;
    const pagina = (paginasSecoes[secao.id] ?? 0) + 1;
    doc.roundedRect(ML, y, largura(), 24, 5).fillAndStroke(C.bg, '#e8edf4');
    fonte(true, 8.2, C.gold);
    doc.text(secao.numero, ML + 10, y + 8, { width: 24, lineBreak: false });
    fonte(true, 9.4, C.navy);
    doc.text(limpar(secao.titulo), ML + 38, y + 7, { width: largura() - 100, lineBreak: false });
    fonte(true, 9, C.muted);
    doc.text(`p. ${pagina}`, ML + largura() - 56, y + 7.5, { width: 46, align: 'right', lineBreak: false });
    doc.y = y + 29;
  }
  fonte(false, 8.2, C.muted);
  doc.text(`Total: ${SECOES.length} seções · ${totalPaginas} páginas · gerado em ${new Date().toLocaleDateString('pt-BR')}`, ML, doc.y + 8, { width: largura() });
}

// ---------- 7. Cabeçalho e rodapé em todas as páginas internas ----------
const range = doc.bufferedPageRange();
for (let i = 0; i < range.count; i++) {
  doc.switchToPage(range.start + i);
  const meta = paginasMeta[i];
  if (!meta || !meta.titulo) continue; // capa sem cabeçalho/rodapé
  const oldBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  const W = doc.page.width;
  const H = doc.page.height;
  // Cabeçalho
  fonte(false, 7.8, C.muted);
  doc.text('SIGEP · Manual do usuário', ML, 28, { width: 200, lineBreak: false });
  const tituloCurto = meta.titulo.length > 52 ? `${meta.titulo.slice(0, 49)}...` : meta.titulo;
  doc.text(limpar(tituloCurto), W - MR - 300, 28, { width: 300, align: 'right', lineBreak: false });
  doc.moveTo(ML, 42).lineTo(W - MR, 42).lineWidth(0.6).stroke(C.border);
  // Rodapé
  doc.moveTo(ML, H - 38).lineTo(W - MR, H - 38).lineWidth(0.6).stroke(C.border);
  fonte(false, 7.6, C.muted);
  doc.text('Sistema Integrado de Gestão Eletrônica do Plenário', ML, H - 30, { width: 320, lineBreak: false });
  fonte(true, 8, C.navy);
  doc.text(`Página ${i + 1} de ${range.count}`, W - MR - 120, H - 30, { width: 120, align: 'right', lineBreak: false });
  doc.page.margins.bottom = oldBottom;
}

// ---------- 8. Salvar ----------
fs.mkdirSync(path.dirname(saida), { recursive: true });
const stream = fs.createWriteStream(saida);
doc.pipe(stream);
doc.end();
await new Promise((resolve, reject) => {
  stream.on('finish', resolve);
  stream.on('error', reject);
});
const stat = fs.statSync(saida);
console.log(`PDF gerado: ${saida} (${(stat.size / 1024).toFixed(0)} KB)`);
