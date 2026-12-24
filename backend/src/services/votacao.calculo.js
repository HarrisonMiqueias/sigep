/**
 * Motor de apuração de votações — funções puras, sem banco, testadas unitariamente.
 *
 * Regras de maioria (configuráveis por votação):
 *  - simples: aprovada se SIM > NÃO (abstenções não são computadas). Empate segue a regra
 *    de desempate configurada (rejeição, aprovação ou voto do Presidente).
 *  - absoluta: aprovada se SIM >= floor(base/2) + 1.
 *  - qualificada: aprovada se SIM >= ceil(base * numerador / denominador).
 *  - quorum_especifico: aprovada se SIM >= votos_minimos.
 *
 * base de cálculo: membros_legislatura | presentes | aptos.
 */

export const TIPOS_MAIORIA = {
  simples: 'Maioria simples',
  absoluta: 'Maioria absoluta',
  qualificada: 'Maioria qualificada',
  quorum_especifico: 'Quórum específico (votos mínimos)',
};

export const BASES_CALCULO = {
  membros_legislatura: 'Membros da legislatura',
  presentes: 'Presentes na votação (aptos + impedidos)',
  aptos: 'Aptos a votar',
};

export const ROTULOS_VOTO = { sim: 'SIM', nao: 'NÃO', abstencao: 'ABSTENÇÃO' };

export const RESULTADOS_FINAIS = ['aprovada', 'rejeitada'];

export function valorBase(baseCalculo, totais = {}) {
  switch (baseCalculo) {
    case 'aptos':
      return Math.max(0, Number(totais.totalAptos) || 0);
    case 'presentes':
      return Math.max(0, (Number(totais.totalAptos) || 0) + (Number(totais.impedidos) || 0));
    case 'membros_legislatura':
    default:
      return Math.max(0, Number(totais.totalMembros) || 0);
  }
}

export function minimoVotosMaioria(regras, baseValor) {
  const tipo = regras?.tipo_maioria || regras?.tipoMaioria || 'simples';
  switch (tipo) {
    case 'absoluta':
      return baseValor === 0 ? 0 : Math.floor(baseValor / 2) + 1;
    case 'qualificada': {
      const num = Math.max(1, Number(regras.fracao_numerador ?? regras.fracaoNumerador ?? 2) || 2);
      const den = Math.max(num, Number(regras.fracao_denominador ?? regras.fracaoDenominador ?? 3) || 3);
      return baseValor === 0 ? 0 : Math.ceil((baseValor * num) / den);
    }
    case 'quorum_especifico':
      return Math.max(1, Number(regras.votos_minimos ?? regras.votosMinimos ?? 1) || 1);
    case 'simples':
    default:
      return null;
  }
}

/**
 * @param {object} p
 * @param {'nominal'|'simbolica'} p.modalidade
 * @param {'aprovada'|'rejeitada'|null} [p.resultadoManual]
 * @param {object} p.regras {tipo_maioria, base_calculo, fracao_numerador, fracao_denominador,
 *   votos_minimos, permitir_abstencao, desempate}
 * @param {{sim:number, nao:number, abstencao:number}} p.contagem
 * @param {{totalMembros:number, totalAptos:number, impedidos:number, quorumExigido:number, quorumPresente:number}} p.totais
 */
export function calcularResultadoVotacao({ modalidade, resultadoManual = null, regras, contagem, totais }) {
  const sim = Math.max(0, Number(contagem?.sim) || 0);
  const nao = Math.max(0, Number(contagem?.nao) || 0);
  const abstencao = Math.max(0, Number(contagem?.abstencao) || 0);
  const totalVotos = sim + nao + abstencao;
  const tipo = regras?.tipo_maioria || regras?.tipoMaioria || 'simples';
  const baseCalculo = regras?.base_calculo || regras?.baseCalculo || 'membros_legislatura';
  const desempate = regras?.desempate || 'rejeicao';

  if (modalidade === 'simbolica') {
    if (resultadoManual !== 'aprovada' && resultadoManual !== 'rejeitada') {
      return {
        resultado: 'pendente',
        minimo: null,
        baseValor: null,
        criterio: 'Votação simbólica ainda sem resultado declarado pela presidência.',
        contagem: { sim, nao, abstencao, totalVotos },
      };
    }
    return {
      resultado: resultadoManual,
      minimo: null,
      baseValor: null,
      criterio:
        `Votação simbólica — resultado declarado pela presidência: ` +
        `${resultadoManual === 'aprovada' ? 'APROVADA' : 'REJEITADA'}.`,
      contagem: { sim, nao, abstencao, totalVotos },
    };
  }

  const baseValor = valorBase(baseCalculo, totais);
  const baseTxt = BASES_CALCULO[baseCalculo] || baseCalculo;

  if (sim + nao === 0) {
    return {
      resultado: 'pendente',
      minimo: null,
      baseValor,
      criterio: `Não houve votos válidos (SIM/NÃO). Abstenções: ${abstencao}. Base de cálculo: ${baseTxt} = ${baseValor}.`,
      contagem: { sim, nao, abstencao, totalVotos },
    };
  }

  if (tipo === 'simples') {
    if (sim > nao) {
      return {
        resultado: 'aprovada',
        minimo: null,
        baseValor,
        criterio: `Maioria simples: SIM (${sim}) superou NÃO (${nao}). Abstenções não são computadas (${abstencao}).`,
        contagem: { sim, nao, abstencao, totalVotos },
      };
    }
    if (nao > sim) {
      return {
        resultado: 'rejeitada',
        minimo: null,
        baseValor,
        criterio: `Maioria simples: NÃO (${nao}) superou SIM (${sim}). Abstenções não são computadas (${abstencao}).`,
        contagem: { sim, nao, abstencao, totalVotos },
      };
    }
    // Empate
    if (desempate === 'aprovacao') {
      return {
        resultado: 'aprovada',
        minimo: null,
        baseValor,
        criterio: `Maioria simples com empate (SIM ${sim} x NÃO ${nao}): regra de desempate prevê aprovação.`,
        contagem: { sim, nao, abstencao, totalVotos },
      };
    }
    if (desempate === 'presidente') {
      return {
        resultado: 'empate',
        minimo: null,
        baseValor,
        criterio: `Empate (SIM ${sim} x NÃO ${nao}): aguarda voto de desempate do Presidente.`,
        contagem: { sim, nao, abstencao, totalVotos },
      };
    }
    return {
      resultado: 'rejeitada',
      minimo: null,
      baseValor,
      criterio: `Maioria simples com empate (SIM ${sim} x NÃO ${nao}): regra de desempate prevê rejeição.`,
      contagem: { sim, nao, abstencao, totalVotos },
    };
  }

  const minimo = minimoVotosMaioria({ ...regras, tipo_maioria: tipo }, baseValor);
  const aprovada = sim >= minimo;
  let descricaoRegra = '';
  if (tipo === 'absoluta') descricaoRegra = `Maioria absoluta de ${baseTxt}: mínimo ${minimo}`;
  else if (tipo === 'qualificada') {
    const num = regras?.fracao_numerador ?? regras?.fracaoNumerador ?? 2;
    const den = regras?.fracao_denominador ?? regras?.fracaoDenominador ?? 3;
    descricaoRegra = `Maioria qualificada (${num}/${den}) de ${baseTxt}: mínimo ${minimo}`;
  } else descricaoRegra = `Quórum específico: mínimo de ${minimo} voto(s) SIM`;

  return {
    resultado: aprovada ? 'aprovada' : 'rejeitada',
    minimo,
    baseValor,
    criterio:
      `${descricaoRegra}. SIM: ${sim}, NÃO: ${nao}, Abstenções: ${abstencao}. ` +
      `${aprovada ? 'Mínimo atingido' : 'Mínimo não atingido'}.`,
    contagem: { sim, nao, abstencao, totalVotos },
  };
}

/** Valida a coerência das regras antes de persistir. */
export function validarRegrasVotacao(regras) {
  const erros = [];
  const tipo = regras?.tipoMaioria;
  if (!['simples', 'absoluta', 'qualificada', 'quorum_especifico'].includes(tipo)) {
    erros.push('Tipo de maioria inválido.');
  }
  if (!['membros_legislatura', 'presentes', 'aptos'].includes(regras?.baseCalculo || 'membros_legislatura')) {
    erros.push('Base de cálculo inválida.');
  }
  if (tipo === 'qualificada') {
    const num = Number(regras?.fracaoNumerador);
    const den = Number(regras?.fracaoDenominador);
    if (!Number.isInteger(num) || !Number.isInteger(den) || num < 1 || den < 1 || num > den) {
      erros.push('Para maioria qualificada informe uma fração válida (ex.: 2/3 ou 3/5).');
    }
  }
  if (tipo === 'quorum_especifico') {
    const min = Number(regras?.votosMinimos);
    if (!Number.isInteger(min) || min < 1) erros.push('Informe a quantidade mínima de votos SIM (inteiro positivo).');
  }
  if (!['rejeicao', 'aprovacao', 'presidente'].includes(regras?.desempate || 'rejeicao')) {
    erros.push('Regra de desempate inválida.');
  }
  return erros;
}
