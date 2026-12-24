/** Funções de formatação e rótulos institucionais (pt-BR). */

export const ROTULOS = {
  sessaoSituacao: {
    agendada: 'Agendada',
    em_preparacao: 'Em preparação',
    em_andamento: 'Em andamento',
    suspensa: 'Suspensa',
    encerrada: 'Encerrada',
    cancelada: 'Cancelada',
  },
  votacaoStatus: {
    preparada: 'Preparada',
    aberta: 'Aberta',
    encerrada: 'Encerrada',
    cancelada: 'Cancelada',
  },
  resultado: {
    aprovada: 'Aprovada',
    rejeitada: 'Rejeitada',
    empate: 'Empate',
    inconclusivo: 'Inconclusivo',
    sem_quorum: 'Sem quórum',
    pendente: 'Pendente',
  },
  modalidade: {
    nominal: 'Nominal',
    simbolica: 'Simbólica',
  },
  maioria: {
    simples: 'Maioria simples',
    absoluta: 'Maioria absoluta',
    qualificada: 'Maioria qualificada',
    quorum_especifico: 'Quórum específico',
  },
  baseCalculo: {
    presentes: 'Presentes',
    membros_legislatura: 'Membros da legislatura',
    aptos: 'Aptos',
  },
  desempate: {
    rejeicao: 'Mantém rejeição (empate rejeita)',
    aprovacao: 'Mantém aprovação (empate aprova)',
    presidente: 'Voto de desempate do Presidente',
  },
  vereadorSituacao: {
    ativo: 'Ativo',
    licenciado: 'Licenciado',
    afastado: 'Afastado',
    encerrado: 'Encerrado',
  },
  materiaSituacao: {
    apresentada: 'Apresentada',
    em_tramitacao: 'Em tramitação',
    aguardando_votacao: 'Aguardando votação',
    em_discussao: 'Em discussão',
    em_votacao: 'Em votação',
    aprovada: 'Aprovada',
    rejeitada: 'Rejeitada',
    arquivada: 'Arquivada',
    retirada: 'Retirada',
    adiada: 'Adiada',
  },
  presencaStatus: {
    pendente: 'Pendente',
    presente: 'Presente',
    ausente: 'Ausente',
    justificado: 'Justificado',
    licenciado: 'Licenciado',
  },
  dispositivoSituacao: {
    pendente: 'Pendente de ativação',
    ativo: 'Ativo',
    bloqueado: 'Bloqueado',
    inativo: 'Inativo',
  },
  pautaStatus: {
    rascunho: 'Rascunho',
    publicada: 'Publicada',
  },
  pautaItemStatus: {
    pendente: 'Pendente',
    em_discussao: 'Em discussão',
    discutida: 'Discutida',
    em_votacao: 'Em votação',
    votada: 'Votada',
    retirada: 'Retirada',
    adiada: 'Adiada',
  },
  cargoMesa: {
    presidente: 'Presidente',
    vice_presidente: 'Vice-Presidente',
    primeiro_secretario: '1º Secretário',
    segundo_secretario: '2º Secretário',
    terceiro_secretario: '3º Secretário',
  },
  voto: {
    sim: 'SIM',
    nao: 'NÃO',
    abstencao: 'ABSTENÇÃO',
  },
  telaTelao: {
    auto: 'Automática (regra do sistema)',
    sessao: 'Sessão',
    pauta: 'Pauta',
    quorum: 'Quórum / Presença',
    votacao: 'Votação',
    resultado: 'Resultado',
    discurso: 'Discurso',
  },
  discursoStatus: {
    inscrito: 'Inscrito',
    em_andamento: 'Em andamento',
    pausado: 'Pausado',
    concluido: 'Concluído',
    cancelado: 'Cancelado',
  },
  aparteStatus: {
    solicitado: 'Solicitado',
    autorizado: 'Autorizado',
    negado: 'Negado',
    encerrado: 'Encerrado',
    cancelado: 'Cancelado',
  },
  notificacaoTipo: {
    aviso: 'Aviso',
    aparte_solicitado: 'Aparte',
    sessao: 'Sessão',
    votacao: 'Votação',
  },
};

export function rotulo(grupo, valor, padrao = '—') {
  if (valor === null || valor === undefined || valor === '') return padrao;
  return ROTULOS[grupo]?.[valor] || String(valor);
}

const dataHoraFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const dataFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const horaFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const horaCurtaFmt = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Fortaleza',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatarDataHora(valor, padrao = '—') {
  if (!valor) return padrao;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return padrao;
  return dataHoraFmt.format(d);
}

export function formatarData(valor, padrao = '—') {
  if (!valor) return padrao;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) {
    const [a, m, d] = String(valor).split('-');
    return `${d}/${m}/${a}`;
  }
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return padrao;
  return dataFmt.format(d);
}

export function formatarHora(valor, padrao = '—') {
  if (!valor) return padrao;
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(String(valor))) return String(valor).slice(0, 5);
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return padrao;
  return horaFmt.format(d);
}

export function formatarHoraCurta(valor, padrao = '—') {
  if (!valor) return padrao;
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(String(valor))) return String(valor).slice(0, 5);
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return padrao;
  return horaCurtaFmt.format(d);
}

export function formatarSegundos(total, { compacto = false } = {}) {
  const n = Math.max(0, Math.floor(Number(total) || 0));
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${mm}:${ss}`;
  if (compacto) return `${m}:${ss}`;
  return `${String(m).padStart(2, '0')}:${ss}`;
}

export function formatarMs(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return formatarSegundos(total);
}

export function formatarDuracaoHumana(seg) {
  const n = Math.max(0, Math.floor(Number(seg) || 0));
  if (n < 60) return `${n}s`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  if (m < 60) return s ? `${m}min ${s}s` : `${m}min`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}min` : `${h}h`;
}

export function formatarBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function iniciais(nome) {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return '?';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase();
}

export function nomeMateria(m = {}) {
  const sigla = m.tipo_sigla || m.tipoSigla || m.sigla || '';
  const numero = m.numero ?? m.materia_numero ?? '';
  const ano = m.ano ?? m.materia_ano ?? '';
  return `${sigla} ${numero}/${ano}`.trim();
}

export function hojeISO() {
  const agora = new Date();
  const y = agora.getFullYear();
  const m = String(agora.getMonth() + 1).padStart(2, '0');
  const d = String(agora.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isoParaInput(valor) {
  if (!valor) return '';
  const s = String(valor);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/** Converte a resposta de erro de API em objeto campo -> mensagem (quando houver detalhes Zod). */
export function detalhesPorCampo(erro) {
  const detalhes = erro?.response?.data?.erro?.detalhes;
  const mapa = {};
  if (Array.isArray(detalhes)) {
    for (const d of detalhes) {
      if (d && typeof d === 'object' && d.campo) mapa[String(d.campo).split('.')[0]] = d.mensagem || 'Valor inválido.';
    }
  }
  return mapa;
}

// Gera um segredo aleatório forte (>= 48 caracteres) para ativação do tablet no cliente.
export function gerarSegredoDispositivo(tamanho = 48) {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(tamanho);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < tamanho; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let saida = '';
  for (let i = 0; i < tamanho; i++) saida += alfabeto[bytes[i] % alfabeto.length];
  return saida;
}

export function extrairMensagemArquivo(aceita) {
  return aceita === 'image/*' ? 'PNG, JPEG ou WebP até 3 MB' : 'PDF, PNG, JPEG ou WebP até 15 MB';
}
