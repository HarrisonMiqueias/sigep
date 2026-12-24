import axios from 'axios';

/**
 * Cliente HTTP único da aplicação.
 * - Access token JWT fica apenas em memória (nunca em localStorage).
 * - Refresh token fica em cookie httpOnly emitido pelo backend (path /api/auth).
 * - Em 401, renova a sessão uma única vez (fila compartilhada) e repete a requisição.
 * - No tablet, as credenciais do dispositivo (deviceId/deviceSecret) são enviadas também
 *   na renovação, como exige o backend para sessões de dispositivo.
 */
export const TABLET_STORAGE_KEY = 'sigep.tablet.credenciais';

let accessToken = null;
let aoExpirarSessao = null;
let promessaRenovacao = null;

const ouvintesToken = new Set();

export function definirAccessToken(token) {
  accessToken = token || null;
  for (const fn of ouvintesToken) {
    try { fn(accessToken); } catch { /* ignore */ }
  }
}

export function obterAccessToken() {
  return accessToken;
}

export function assinarToken(fn) {
  ouvintesToken.add(fn);
  return () => ouvintesToken.delete(fn);
}

export function definirAoExpirarSessao(fn) {
  aoExpirarSessao = fn;
}

export function lerCredenciaisTablet() {
  try {
    const bruto = window.localStorage.getItem(TABLET_STORAGE_KEY);
    if (!bruto) return null;
    const dados = JSON.parse(bruto);
    if (!dados?.deviceId || !dados?.deviceSecret) return null;
    return dados;
  } catch {
    return null;
  }
}

export function salvarCredenciaisTablet(dados) {
  if (!dados) {
    window.localStorage.removeItem(TABLET_STORAGE_KEY);
    return;
  }
  window.localStorage.setItem(TABLET_STORAGE_KEY, JSON.stringify({
    deviceId: dados.deviceId,
    deviceSecret: dados.deviceSecret,
    deviceNome: dados.deviceNome || null,
  }));
}

// Cliente autenticado (envia Bearer quando há token em memória)
export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

// Cliente "cru" para autenticação/renovação (sem interceptores de retry)
const apiAuth = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

api.interceptors.request.use((config) => {
  if (accessToken && !config.semAuth) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

export async function renovarSessao() {
  if (promessaRenovacao) return promessaRenovacao;
  promessaRenovacao = (async () => {
    const creds = lerCredenciaisTablet();
    const body = creds ? { deviceId: creds.deviceId, deviceSecret: creds.deviceSecret } : {};
    const { data } = await apiAuth.post('/auth/refresh', body);
    definirAccessToken(data.accessToken);
    return data;
  })();
  try {
    return await promessaRenovacao;
  } finally {
    promessaRenovacao = null;
  }
}

api.interceptors.response.use(
  (resposta) => resposta,
  async (erro) => {
    const original = erro?.config;
    const status = erro?.response?.status;

    // Rede/offline: não é falha de autenticação; o chamador exibe o erro.
    if (!erro.response) return Promise.reject(erro);

    const url = String(original?.url || '');
    const ehRotaAuth = url.startsWith('/auth/login') || url.startsWith('/auth/refresh') || url.startsWith('/auth/logout');
    const jaTentouRenovar = Boolean(original?._tentouRenovar);

    if (status === 401 && !ehRotaAuth && !jaTentouRenovar && !original?.semRenovacao) {
      original._tentouRenovar = true;
      try {
        await renovarSessao();
        return api.request({ ...original, _tentouRenovar: true });
      } catch (falhaRenovacao) {
        definirAccessToken(null);
        if (typeof aoExpirarSessao === 'function') aoExpirarSessao(falhaRenovacao);
        return Promise.reject(erro);
      }
    }

    if (status === 401 && !ehRotaAuth) {
      definirAccessToken(null);
      if (typeof aoExpirarSessao === 'function') aoExpirarSessao(erro);
    }
    return Promise.reject(erro);
  },
);

export { apiAuth };

/** Extrai uma mensagem amigável de erro do backend (formato { erro: { codigo, mensagem, detalhes } }). */
export function mensagemErro(erro, padrao = 'Não foi possível concluir a operação.') {
  if (!erro) return padrao;
  if (erro.name === 'CanceledError' || erro.code === 'ERR_CANCELED') return null;
  if (!erro.response) {
    if (erro.code === 'ECONNABORTED') return 'O servidor demorou para responder. Tente novamente.';
    return 'Sem comunicação com o servidor. Verifique a rede local e tente novamente.';
  }
  const corpo = erro.response.data;
  const info = corpo?.erro;
  if (info?.mensagem) {
    const detalhes = Array.isArray(info.detalhes) && info.detalhes.length
      ? ` (${info.detalhes.map((d) => (typeof d === 'string' ? d : d.mensagem || d.campo)).join('; ')})`
      : '';
    return `${info.mensagem}${detalhes}`;
  }
  if (erro.response.status === 403) return 'Você não possui permissão para esta operação.';
  if (erro.response.status === 401) return 'Sessão expirada. Entre novamente.';
  if (erro.response.status === 404) return 'Registro não encontrado.';
  if (erro.response.status === 413) return 'Arquivo ou requisição muito grande.';
  if (erro.response.status >= 500) return 'Erro interno do servidor. Tente novamente em instantes.';
  return padrao;
}

export function codigoErro(erro) {
  return erro?.response?.data?.erro?.codigo || null;
}

export function ehErroDeRede(erro) {
  return Boolean(erro) && !erro.response && erro.code !== 'ERR_CANCELED';
}

export default api;
