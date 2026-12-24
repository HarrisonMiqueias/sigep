import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { obterAccessToken, renovarSessao } from '../api/client.js';
import { useAuth } from './AuthContext.jsx';

const SocketContext = createContext(null);

export const EVENTOS_SESSAO = [
  'sessao:estado', 'sessao:aberta', 'sessao:suspensa', 'sessao:retomada', 'sessao:encerrada',
  'sessao:atualizada', 'sessao:excluida', 'etapa:alterada', 'pauta:atualizada', 'presenca:registrada',
  'quorum:atualizado', 'votacao:aberta', 'votacao:voto', 'votacao:tempo', 'votacao:encerrada',
  'votacao:desempate', 'votacao:cancelada', 'votacoes:atualizada', 'telao:tela', 'discurso:inscricao',
  'discurso:iniciado', 'discurso:pausado', 'discurso:retomado', 'discurso:tempo', 'discurso:encerrado',
  'discurso:alerta', 'discurso:atualizado', 'aparte:solicitado', 'aparte:respondido', 'aparte:encerrado',
  'ocorrencia:registrada', 'publico:estado',
];

export const EVENTOS_PUBLICOS = [
  'publico:estado', 'publico:erro', 'sessao:aberta', 'sessao:suspensa', 'sessao:retomada', 'sessao:encerrada',
  'sessao:atualizada', 'etapa:alterada', 'pauta:atualizada', 'presenca:registrada', 'quorum:atualizado',
  'votacao:aberta', 'votacao:voto', 'votacao:tempo', 'votacao:encerrada', 'votacao:desempate',
  'votacao:cancelada', 'votacoes:atualizada', 'telao:tela', 'discurso:iniciado', 'discurso:pausado',
  'discurso:retomado', 'discurso:tempo', 'discurso:encerrado', 'aparte:solicitado', 'aparte:respondido',
  'aparte:encerrado', 'ocorrencia:registrada',
];

/**
 * Assina a sala de uma sessão (pública ou autenticada) e invoca `aoEvento(nome, payload)`.
 * Reconecta automaticamente, reentra na sala e tenta renovar o JWT quando necessário.
 */
export function useSessaoSocket({ sessaoId, publico = false, ativo = true, aoEvento, aoConectar }) {
  const refEvento = useRef(aoEvento);
  const refConectar = useRef(aoConectar);
  refEvento.current = aoEvento;
  refConectar.current = aoConectar;

  useEffect(() => {
    if (!sessaoId || !ativo) return undefined;
    let encerrado = false;
    let tentativasAuth = 0;

    const socket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 12000,
      auth: { token: obterAccessToken() },
    });

    const entrar = () => {
      if (encerrado) return;
      socket.auth = { token: obterAccessToken() };
      if (publico) {
        socket.emit('entrar:publico', { sessaoId }, (ack) => {
          if (ack?.ok) refConectar.current?.('publico');
        });
        return;
      }
      socket.emit('entrar:sessao', { sessaoId }, async (ack) => {
        if (ack?.ok) {
          tentativasAuth = 0;
          refConectar.current?.('sessao');
          return;
        }
        if (ack?.erro === 'NAO_AUTENTICADO' && tentativasAuth < 2) {
          tentativasAuth += 1;
          try {
            await renovarSessao();
            socket.auth = { token: obterAccessToken() };
            socket.emit('entrar:sessao', { sessaoId }, (ack2) => {
              if (ack2?.ok) {
                tentativasAuth = 0;
                refConectar.current?.('sessao');
              }
            });
          } catch {
            /* sessão realmente expirada: o cliente REST lidará com o redirecionamento */
          }
        }
      });
    };

    const listaEventos = publico ? EVENTOS_PUBLICOS : EVENTOS_SESSAO;
    const ouvintes = {};
    for (const nome of listaEventos) {
      ouvintes[nome] = (payload) => refEvento.current?.(nome, payload);
      socket.on(nome, ouvintes[nome]);
    }
    const aoReceberOla = (info) => {
      if (info?.autenticado) tentativasAuth = 0;
    };
    socket.on('servidor:ola', aoReceberOla);
    socket.on('connect', entrar);
    socket.on('config:atualizada', (payload) => refEvento.current?.('config:atualizada', payload));

    return () => {
      encerrado = true;
      socket.off('connect', entrar);
      socket.off('servidor:ola', aoReceberOla);
      for (const [nome, fn] of Object.entries(ouvintes)) socket.off(nome, fn);
      socket.off('config:atualizada');
      socket.disconnect();
    };
  }, [sessaoId, publico, ativo]);
}

export function SocketProvider({ children }) {
  const { usuario, autenticado } = useAuth();
  const [conectado, setConectado] = useState(false);
  const [ultimoOla, setUltimoOla] = useState(null);
  const [notificacao, setNotificacao] = useState(null);
  const [versaoNotificacoes, setVersaoNotificacoes] = useState(0);

  useEffect(() => {
    if (!autenticado) {
      setConectado(false);
      setUltimoOla(null);
      return undefined;
    }
    const socket = io({
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1200,
      reconnectionDelayMax: 6000,
      auth: { token: obterAccessToken() },
    });
    socket.on('connect', () => setConectado(true));
    socket.on('disconnect', () => setConectado(false));
    socket.on('connect_error', () => setConectado(false));
    socket.on('servidor:ola', (info) => setUltimoOla(info));
    socket.on('config:atualizada', (p) => setNotificacao({ tipo: 'config', ...p }));
    socket.on('notificacao:criada', (p) => {
      setVersaoNotificacoes((v) => v + 1);
      setNotificacao({ tipo: 'notificacao', ...p });
    });
    return () => socket.disconnect();
  }, [autenticado, usuario?.id]);

  const valor = useMemo(() => ({
    conectado, ultimoOla, notificacao, versaoNotificacoes,
    limparNotificacao: () => setNotificacao(null),
  }), [conectado, ultimoOla, notificacao, versaoNotificacoes]);

  return <SocketContext.Provider value={valor}>{children}</SocketContext.Provider>;
}

export function useSocketStatus() {
  const ctx = useContext(SocketContext);
  if (!ctx) return { conectado: false, ultimoOla: null, notificacao: null, versaoNotificacoes: 0, limparNotificacao: () => {} };
  return ctx;
}

export default SocketContext;
