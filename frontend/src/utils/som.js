/**
 * Sinais sonoros do SIGEP (alertas de tempo e encerramento).
 * Usa a Web Audio API para não depender de arquivos de áudio externos.
 * O navegador só libera o áudio após uma interação do usuário; por isso
 * expomos `desbloquearAudio()` e um botão "Ativar som" no telão.
 */
let contexto = null;
let desbloqueado = false;
let mudo = false;
let ultimoFim = 0;
let ultimoAlerta = 0;
const ouvintes = new Set();

const suportado = () => typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);

function notificar() {
  for (const fn of ouvintes) {
    try { fn(); } catch { /* ignore */ }
  }
}

function garantirContexto() {
  if (!suportado()) return null;
  if (!contexto) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      contexto = new AC();
      contexto.onstatechange = () => {
        desbloqueado = contexto?.state === 'running';
        notificar();
      };
    } catch {
      return null;
    }
  }
  return contexto;
}

export function obterEstadoSom() {
  return {
    suportado: suportado(),
    desbloqueado: desbloqueado || contexto?.state === 'running',
    mudo,
  };
}

export function assinarEstadoSom(fn) {
  ouvintes.add(fn);
  return () => ouvintes.delete(fn);
}

export async function desbloquearAudio() {
  const ctx = garantirContexto();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') await ctx.resume();
  } catch { /* ignore */ }
  desbloqueado = ctx.state === 'running';
  notificar();
  return desbloqueado;
}

export function definirMudo(valor) {
  mudo = Boolean(valor);
  notificar();
}

function tocar(notas) {
  if (mudo) return;
  const ctx = garantirContexto();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const base = ctx.currentTime + 0.02;
  for (const [freq, inicio, duracao, tipo = 'triangle', volume = 0.22] of notas) {
    const osc = ctx.createOscillator();
    const ganho = ctx.createGain();
    osc.type = tipo;
    osc.frequency.setValueAtTime(freq, base + inicio);
    ganho.gain.setValueAtTime(0.0001, base + inicio);
    ganho.gain.exponentialRampToValueAtTime(volume, base + inicio + 0.02);
    ganho.gain.exponentialRampToValueAtTime(0.0001, base + inicio + duracao);
    osc.connect(ganho);
    ganho.connect(ctx.destination);
    osc.start(base + inicio);
    osc.stop(base + inicio + duracao + 0.03);
  }
}

/** Aviso curto nos limiares de tempo (60s, 30s etc.). */
export function somAlerta() {
  const agora = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (agora - ultimoAlerta < 900) return;
  ultimoAlerta = agora;
  tocar([
    [880, 0, 0.16, 'triangle', 0.2],
    [880, 0.24, 0.16, 'triangle', 0.2],
  ]);
}

/** Sinal de tempo esgotado (mais longo e distinto). */
export function somFimTempo() {
  const agora = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (agora - ultimoFim < 1800) return;
  ultimoFim = agora;
  tocar([
    [988, 0, 0.28, 'triangle', 0.28],
    [784, 0.34, 0.28, 'triangle', 0.28],
    [988, 0.68, 0.5, 'triangle', 0.28],
  ]);
}

/** Reproduz um pequeno clique de confirmação (opcional). */
export function somConfirmacao() {
  tocar([[660, 0, 0.12, 'sine', 0.14]]);
}
