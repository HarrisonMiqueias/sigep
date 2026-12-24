import { describe, it, expect } from 'vitest';
import {
  calcularResultadoVotacao, minimoVotosMaioria, valorBase, TIPOS_MAIORIA, BASES_CALCULO,
} from '../src/services/votacao.calculo.js';
import { normalizarRegras, validarRegras } from '../src/services/votacao.service.js';
import { calcularMinimoQuorum } from '../src/services/quorum.service.js';

const regras = (extra = {}) => ({
  tipo_maioria: 'simples',
  base_calculo: 'presentes',
  permitir_abstencao: true,
  desempate: 'rejeicao',
  ...extra,
});

const totaisBase = { totalMembros: 9, totalAptos: 7, impedidos: 2 };

describe('Motor de apuração de votações (funções puras)', () => {
  it('calcula os mínimos de maioria absoluta, qualificada e quórum específico', () => {
    // Absoluta = floor(base/2) + 1
    expect(minimoVotosMaioria({ tipo_maioria: 'absoluta' }, 9)).toBe(5);
    expect(minimoVotosMaioria({ tipo_maioria: 'absoluta' }, 8)).toBe(5);
    expect(minimoVotosMaioria({ tipo_maioria: 'absoluta' }, 0)).toBe(0);

    // Qualificada = ceil(base * num / den)
    expect(minimoVotosMaioria({ tipo_maioria: 'qualificada', fracao_numerador: 2, fracao_denominador: 3 }, 9)).toBe(6);
    expect(minimoVotosMaioria({ tipo_maioria: 'qualificada', fracao_numerador: 2, fracao_denominador: 3 }, 10)).toBe(7);
    expect(minimoVotosMaioria({ tipo_maioria: 'qualificada', fracao_numerador: 3, fracao_denominador: 5 }, 10)).toBe(6);
    // Padrão 2/3 quando a fração não é informada
    expect(minimoVotosMaioria({ tipo_maioria: 'qualificada' }, 6)).toBe(4);

    // Quórum específico usa o número absoluto de votos mínimos
    expect(minimoVotosMaioria({ tipo_maioria: 'quorum_especifico', votos_minimos: 7 }, 9)).toBe(7);
    expect(minimoVotosMaioria({ tipo_maioria: 'quorum_especifico', votos_minimos: 0 }, 9)).toBe(1);

    // Maioria simples não tem mínimo fixo
    expect(minimoVotosMaioria({ tipo_maioria: 'simples' }, 9)).toBeNull();
  });

  it('resolve a base de cálculo (membros, presentes com impedidos e aptos)', () => {
    expect(valorBase('membros_legislatura', totaisBase)).toBe(9);
    expect(valorBase('presentes', totaisBase)).toBe(9); // 7 aptos + 2 impedidos
    expect(valorBase('aptos', totaisBase)).toBe(7);
    expect(valorBase('desconhecida', totaisBase)).toBe(9);
    expect(valorBase('presentes', {})).toBe(0);
  });

  it('apura maioria simples ignorando abstenções', () => {
    const aprovada = calcularResultadoVotacao({
      modalidade: 'nominal', regras: regras(), contagem: { sim: 5, nao: 2, abstencao: 2 }, totais: totaisBase,
    });
    expect(aprovada.resultado).toBe('aprovada');
    expect(aprovada.minimo).toBeNull();
    expect(aprovada.baseValor).toBe(9);
    expect(aprovada.criterio).toMatch(/Maioria simples/);
    expect(aprovada.contagem).toEqual({ sim: 5, nao: 2, abstencao: 2, totalVotos: 9 });

    const rejeitada = calcularResultadoVotacao({
      modalidade: 'nominal', regras: regras(), contagem: { sim: 2, nao: 3, abstencao: 4 }, totais: totaisBase,
    });
    expect(rejeitada.resultado).toBe('rejeitada');
  });

  it('aplica as três regras de desempate na maioria simples', () => {
    const contagem = { sim: 4, nao: 4, abstencao: 1 };
    const rejeicao = calcularResultadoVotacao({ modalidade: 'nominal', regras: regras({ desempate: 'rejeicao' }), contagem, totais: totaisBase });
    expect(rejeicao.resultado).toBe('rejeitada');

    const aprovacao = calcularResultadoVotacao({ modalidade: 'nominal', regras: regras({ desempate: 'aprovacao' }), contagem, totais: totaisBase });
    expect(aprovacao.resultado).toBe('aprovada');

    const presidente = calcularResultadoVotacao({ modalidade: 'nominal', regras: regras({ desempate: 'presidente' }), contagem, totais: totaisBase });
    expect(presidente.resultado).toBe('empate');
    expect(presidente.criterio).toMatch(/desempate do Presidente/);
  });

  it('retorna pendente quando não houve votos válidos (somente abstenções)', () => {
    const r = calcularResultadoVotacao({
      modalidade: 'nominal', regras: regras(), contagem: { sim: 0, nao: 0, abstencao: 3 }, totais: totaisBase,
    });
    expect(r.resultado).toBe('pendente');
    expect(r.criterio).toMatch(/Não houve votos válidos/);
  });

  it('apura maioria absoluta pela base de membros da legislatura', () => {
    const cfg = regras({ tipo_maioria: 'absoluta', base_calculo: 'membros_legislatura' });
    const atinge = calcularResultadoVotacao({
      modalidade: 'nominal', regras: cfg, contagem: { sim: 5, nao: 2, abstencao: 1 }, totais: { totalMembros: 9, totalAptos: 8, impedidos: 0 },
    });
    expect(atinge.resultado).toBe('aprovada');
    expect(atinge.minimo).toBe(5);
    expect(atinge.baseValor).toBe(9);

    const naoAtinge = calcularResultadoVotacao({
      modalidade: 'nominal', regras: cfg, contagem: { sim: 4, nao: 2, abstencao: 2 }, totais: { totalMembros: 9, totalAptos: 8, impedidos: 0 },
    });
    expect(naoAtinge.resultado).toBe('rejeitada');
    expect(naoAtinge.minimo).toBe(5);
    expect(naoAtinge.criterio).toMatch(/Mínimo não atingido/);
  });

  it('apura maioria qualificada 2/3 e quórum específico', () => {
    const qualificada = regras({ tipo_maioria: 'qualificada', fracao_numerador: 2, fracao_denominador: 3, base_calculo: 'membros_legislatura' });
    const r1 = calcularResultadoVotacao({
      modalidade: 'nominal', regras: qualificada, contagem: { sim: 6, nao: 2, abstencao: 1 }, totais: { totalMembros: 9, totalAptos: 9, impedidos: 0 },
    });
    expect(r1.resultado).toBe('aprovada');
    expect(r1.minimo).toBe(6);

    const r2 = calcularResultadoVotacao({
      modalidade: 'nominal', regras: qualificada, contagem: { sim: 5, nao: 2, abstencao: 2 }, totais: { totalMembros: 9, totalAptos: 9, impedidos: 0 },
    });
    expect(r2.resultado).toBe('rejeitada');
    expect(r2.minimo).toBe(6);

    const especifico = regras({ tipo_maioria: 'quorum_especifico', votos_minimos: 12, base_calculo: 'aptos' });
    const r3 = calcularResultadoVotacao({
      modalidade: 'nominal', regras: especifico, contagem: { sim: 12, nao: 3, abstencao: 0 }, totais: { totalMembros: 20, totalAptos: 15, impedidos: 0 },
    });
    expect(r3.resultado).toBe('aprovada');
    expect(r3.minimo).toBe(12);
    expect(r3.baseValor).toBe(15);

    const r4 = calcularResultadoVotacao({
      modalidade: 'nominal', regras: especifico, contagem: { sim: 11, nao: 4, abstencao: 0 }, totais: { totalMembros: 20, totalAptos: 15, impedidos: 0 },
    });
    expect(r4.resultado).toBe('rejeitada');
    expect(r4.criterio).toMatch(/Quórum específico/);
  });

  it('considera impedidos na base "presentes"', () => {
    const r = calcularResultadoVotacao({
      modalidade: 'nominal',
      regras: regras({ tipo_maioria: 'absoluta', base_calculo: 'presentes' }),
      contagem: { sim: 5, nao: 2, abstencao: 1 },
      totais: { totalMembros: 15, totalAptos: 8, impedidos: 1 },
    });
    // Presentes = 8 aptos + 1 impedido = 9; maioria absoluta = 5
    expect(r.baseValor).toBe(9);
    expect(r.minimo).toBe(5);
    expect(r.resultado).toBe('aprovada');
  });

  it('votação simbólica depende exclusivamente do resultado declarado pela presidência', () => {
    const pendente = calcularResultadoVotacao({
      modalidade: 'simbolica', regras: regras(), contagem: { sim: 0, nao: 0, abstencao: 0 }, totais: totaisBase,
    });
    expect(pendente.resultado).toBe('pendente');
    expect(pendente.minimo).toBeNull();

    const aprovada = calcularResultadoVotacao({
      modalidade: 'simbolica', resultadoManual: 'aprovada', regras: regras(), contagem: { sim: 0, nao: 0, abstencao: 0 }, totais: totaisBase,
    });
    expect(aprovada.resultado).toBe('aprovada');
    expect(aprovada.criterio).toMatch(/declarado pela presidência/);

    const rejeitada = calcularResultadoVotacao({
      modalidade: 'simbolica', resultadoManual: 'rejeitada', regras: regras(), contagem: { sim: 0, nao: 0, abstencao: 0 }, totais: totaisBase,
    });
    expect(rejeitada.resultado).toBe('rejeitada');
  });

  it('normaliza e valida regras configuráveis', () => {
    const padrao = normalizarRegras({});
    expect(padrao).toMatchObject({
      tipo_maioria: 'simples', base_calculo: 'membros_legislatura', permitir_abstencao: true,
      permitir_presidente: true, desempate: 'rejeicao',
    });

    const qualificada = normalizarRegras({ tipoMaioria: 'qualificada', fracaoNumerador: 3, fracaoDenominador: 5 });
    expect(qualificada.tipo_maioria).toBe('qualificada');
    expect(qualificada.fracao_numerador).toBe(3);
    expect(qualificada.fracao_denominador).toBe(5);
    expect(() => validarRegras(qualificada)).not.toThrow();

    // Padrão 2/3 para qualificada sem fração explícita
    const qualPadrao = normalizarRegras({ tipo_maioria: 'qualificada' });
    expect(qualPadrao.fracao_numerador).toBe(2);
    expect(qualPadrao.fracao_denominador).toBe(3);

    // Fração é limpa quando a maioria não é qualificada e votos_minimos fora de quórum específico
    const limpa = normalizarRegras({ tipo_maioria: 'simples', fracao_numerador: 2, fracao_denominador: 3, votos_minimos: 5 });
    expect(limpa.fracao_numerador).toBeNull();
    expect(limpa.fracao_denominador).toBeNull();
    expect(limpa.votos_minimos).toBeNull();

    const especifico = normalizarRegras({ tipo_maioria: 'quorum_especifico', votos_minimos: 7, quorum_presenca: '8' });
    expect(especifico.votos_minimos).toBe(7);
    expect(especifico.quorum_presenca).toBe(8);
    expect(() => validarRegras(especifico)).not.toThrow();
  });

  it('rejeita regras inválidas com mensagens específicas', () => {
    expect(() => validarRegras(normalizarRegras({ tipo_maioria: 'inexistente' }))).toThrow(/Tipo de maioria inválido/);
    expect(() => validarRegras(normalizarRegras({ base_calculo: 'inexistente' }))).toThrow(/Base de cálculo inválida/);
    expect(() => validarRegras(normalizarRegras({ tipo_maioria: 'qualificada', fracao_numerador: 4, fracao_denominador: 3 }))).toThrow(/fração válida/);
    expect(() => validarRegras(normalizarRegras({ tipo_maioria: 'quorum_especifico', votos_minimos: 0 }))).toThrow(/quantidade mínima de votos/);
    expect(() => validarRegras(normalizarRegras({ desempate: 'sorteio' }))).toThrow(/Regra de desempate inválida/);
    expect(() => validarRegras(normalizarRegras({ quorum_presenca: 0 }))).toThrow(/quórum de presença/);

    expect(Object.keys(TIPOS_MAIORIA)).toEqual(['simples', 'absoluta', 'qualificada', 'quorum_especifico']);
    expect(Object.keys(BASES_CALCULO)).toEqual(['membros_legislatura', 'presentes', 'aptos']);
  });
});

describe('Cálculo de quórum (funções puras)', () => {
  it('calcula maioria absoluta, maioria qualificada e número fixo', () => {
    expect(calcularMinimoQuorum({ tipo: 'maioria_absoluta' }, 9)).toMatchObject({ tipo: 'maioria_absoluta', minimo: 5 });
    expect(calcularMinimoQuorum({ tipo: 'maioria_absoluta' }, 10)).toMatchObject({ minimo: 6 });
    expect(calcularMinimoQuorum({ tipo: 'maioria_absoluta' }, 0)).toMatchObject({ minimo: 0 });

    expect(calcularMinimoQuorum({ tipo: 'maioria_qualificada', fracao: { numerador: 2, denominador: 3 } }, 9)).toMatchObject({
      tipo: 'maioria_qualificada', minimo: 6, fracao: { numerador: 2, denominador: 3 },
    });
    // Denominador nunca é menor que o numerador
    expect(calcularMinimoQuorum({ tipo: 'maioria_qualificada', fracao: { numerador: 3, denominador: 2 } }, 9).minimo).toBe(9);

    expect(calcularMinimoQuorum({ tipo: 'numero_fixo', numero: 7 }, 9)).toMatchObject({ tipo: 'numero_fixo', minimo: 7 });
    expect(calcularMinimoQuorum({ tipo: 'numero_fixo', numero: -3 }, 9).minimo).toBe(0);
  });
});
