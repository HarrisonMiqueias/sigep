import { AppError } from './errors.js';

export const soDigitos = (v) => String(v ?? '').replace(/\D+/g, '');

/** Validação completa de CPF (dígitos verificadores). */
export function cpfValido(cpf) {
  const d = soDigitos(cpf);
  if (d.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(d)) return false;
  const calc = (ate) => {
    let soma = 0;
    for (let i = 0; i < ate; i++) soma += Number(d[i]) * (ate + 1 - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

export function validarCpf(cpf) {
  if (!cpfValido(cpf)) throw new AppError(422, 'CPF_INVALIDO', 'CPF inválido. Verifique os dígitos informados.');
  return soDigitos(cpf);
}

export function mascararCpf(cpfDigitos) {
  const d = soDigitos(cpfDigitos);
  if (d.length !== 11) return '***.***.***-**';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export function formatarCpf(cpfDigitos) {
  const d = soDigitos(cpfDigitos);
  if (d.length !== 11) return '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}
