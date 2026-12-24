import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  api, apiAuth, definirAccessToken, definirAoExpirarSessao, lerCredenciaisTablet,
  mensagemErro, renovarSessao, salvarCredenciaisTablet,
} from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [usuario, setUsuario] = useState(null);
  const [contexto, setContexto] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erroSessao, setErroSessao] = useState(null);
  const montado = useRef(true);

  const aplicarUsuario = useCallback((u, ctx = null) => {
    setUsuario(u || null);
    if (ctx !== null) setContexto(ctx);
  }, []);

  const limparSessao = useCallback(() => {
    definirAccessToken(null);
    setUsuario(null);
    setContexto(null);
  }, []);

  useEffect(() => {
    definirAoExpirarSessao(() => {
      if (!montado.current) return;
      limparSessao();
      setErroSessao('Sua sessão expirou. Entre novamente.');
    });
    return () => definirAoExpirarSessao(null);
  }, [limparSessao]);

  const carregarMe = useCallback(async (tokenRecebido) => {
    if (tokenRecebido) definirAccessToken(tokenRecebido);
    const { data } = await api.get('/auth/me');
    if (!montado.current) return null;
    aplicarUsuario(data.usuario, data.contextoServidor);
    return data;
  }, [aplicarUsuario]);

  // Sessão inicial: tenta renovar via cookie httpOnly (o access token nunca é persistido).
  useEffect(() => {
    montado.current = true;
    (async () => {
      try {
        // renovarSessao() compartilha uma única chamada de refresh (evita rotacionar
        // o token duas vezes no StrictMode do React em desenvolvimento).
        await renovarSessao();
        await carregarMe();
      } catch {
        /* sem sessão ativa */
      } finally {
        if (montado.current) setCarregando(false);
      }
    })();
    return () => { montado.current = false; };
  }, [carregarMe]);

  const login = useCallback(async ({ email, senha, deviceId = null, deviceSecret = null, tablet = false }) => {
    setErroSessao(null);
    const payload = { email, senha };
    if (deviceId && deviceSecret) {
      payload.deviceId = deviceId;
      payload.deviceSecret = deviceSecret;
    }
    let data;
    try {
      const resp = await apiAuth.post('/auth/login', payload);
      data = resp.data;
    } catch (e) {
      throw new Error(mensagemErro(e, 'Não foi possível entrar.'));
    }
    definirAccessToken(data.accessToken);
    if (tablet && deviceId && deviceSecret) {
      salvarCredenciaisTablet({ deviceId, deviceSecret, deviceNome: data.usuario?.dispositivo?.nome });
    }
    try {
      await carregarMe(data.accessToken);
    } catch {
      aplicarUsuario(data.usuario, null);
    }
    return data.usuario;
  }, [aplicarUsuario, carregarMe]);

  const sair = useCallback(async () => {
    try {
      await apiAuth.post('/auth/logout', {});
    } catch {
      /* logout local mesmo sem rede */
    }
    limparSessao();
  }, [limparSessao]);

  const atualizarUsuario = useCallback(async () => {
    try {
      return await carregarMe();
    } catch {
      return null;
    }
  }, [carregarMe]);

  const temPermissao = useCallback((...chaves) => {
    if (!usuario) return false;
    if (usuario.superadmin) return true;
    const lista = usuario.permissoes || [];
    return chaves.flat().some((c) => lista.includes(c));
  }, [usuario]);

  const valor = useMemo(() => ({
    usuario,
    contexto,
    carregando,
    autenticado: Boolean(usuario),
    erroSessao,
    limparErroSessao: () => setErroSessao(null),
    login,
    sair,
    atualizarUsuario,
    temPermissao,
    ehTablet: Boolean(usuario?.dispositivo?.id || usuario?.dispositivo),
    ehAdmin: Boolean(usuario && (usuario.superadmin || (usuario.permissoes || []).some((p) => !p.startsWith('tablet.')))),
  }), [usuario, contexto, carregando, erroSessao, login, sair, atualizarUsuario, temPermissao]);

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
