import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { q1, exec } from '../config/database.js';
import env from '../config/env.js';
import { logger } from '../config/logger.js';
import { carregarUsuario, temAcessoAdministrativo, pode } from '../middleware/auth.js';
import { setIo } from './events.js';
import { montarPainelPublico } from '../services/painel.service.js';
import { montarEstadoSessaoStaff } from '../services/sessao.service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const salaPublica = (id) => `publico:sessao:${id}`;
const salaStaff = (id) => `sessao:${id}`;
const salaUsuario = (id) => `usuario:${id}`;
const salaDispositivo = (id) => `dispositivo:${id}`;

function extrairToken(socket) {
  const authToken = socket.handshake.auth?.token;
  if (authToken) return String(authToken).replace(/^Bearer\s+/i, '');
  const header = socket.handshake.headers?.authorization;
  if (header && /^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '');
  return null;
}

/** Valida o JWT do socket com as mesmas garantias do REST (sessão ativa, usuário, dispositivo). */
async function autenticarSocket(socket) {
  const token = extrairToken(socket);
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { issuer: 'sigep', algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (payload.typ !== 'access') return null;
  const sessao = await q1('SELECT * FROM sessoes_autenticacao WHERE id = $1', [payload.sid]);
  if (!sessao || sessao.revogado_em || new Date(sessao.expira_em) < new Date()) return null;
  const usuario = await carregarUsuario(payload.sub);
  if (!usuario || !usuario.ativo) return null;

  let dispositivo = null;
  if (payload.did) {
    if (sessao.dispositivo_id !== payload.did) return null;
    dispositivo = await q1('SELECT * FROM dispositivos WHERE id = $1 AND excluido_em IS NULL', [payload.did]);
    if (!dispositivo || dispositivo.situacao !== 'ativo') return null;
    if (!usuario.vereadorId || dispositivo.vereador_id !== usuario.vereadorId) return null;
  }

  return {
    usuario: {
      id: usuario.id,
      nome: usuario.nome,
      email: usuario.email,
      perfis: usuario.perfis,
      superadmin: usuario.superadmin,
      permissoes: usuario.permissoes,
      vereadorId: usuario.vereadorId,
      temAcessoAdmin: temAcessoAdministrativo(usuario),
    },
    sessaoAutenticacaoId: sessao.id,
    deviceId: payload.did || null,
    dispositivo,
  };
}

async function podeEntrarSessaoStaff(ctx, sessaoId) {
  if (!ctx) return false;
  const { usuario } = ctx;
  if (ctx.deviceId) {
    // Tablet parlamentar só acompanha sessão da qual participa
    if (!usuario.vereadorId) return false;
    const part = await q1('SELECT 1 AS ok FROM sessao_participantes WHERE sessao_id = $1 AND vereador_id = $2', [
      sessaoId,
      usuario.vereadorId,
    ]);
    return Boolean(part);
  }
  return (
    usuario.superadmin ||
    pode(usuario, 'sessoes.ver') ||
    pode(usuario, 'sessoes.operar') ||
    pode(usuario, 'painel.ver')
  );
}

export function configurarSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (env.corsOrigins.includes(origin)) return cb(null, true);
        if (!env.isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    },
    // Atraso de reconexão com jitter para suportar quedas de rede sem sobrecarregar o servidor
    pingInterval: 20000,
    pingTimeout: 15000,
    maxHttpBufferSize: 256 * 1024,
  });

  setIo(io);

  io.on('connection', async (socket) => {
    let ctx = null;
    try {
      ctx = await autenticarSocket(socket);
    } catch (e) {
      logger.warn('Falha ao autenticar socket', { erro: e.message });
    }
    socket.data.ctx = ctx;
    socket.data.salas = new Set();

    socket.emit('servidor:ola', {
      socketId: socket.id,
      autenticado: Boolean(ctx),
      usuario: ctx
        ? { id: ctx.usuario.id, nome: ctx.usuario.nome, vereadorId: ctx.usuario.vereadorId, tablet: Boolean(ctx.deviceId) }
        : null,
      servidorEm: new Date().toISOString(),
      versao: '1.0.0',
    });

    if (!ctx) {
      socket.emit('auth:aviso', {
        codigo: 'CONEXAO_PUBLICA',
        mensagem: 'Conexão pública: apenas dados do telão/portal são transmitidos.',
      });
    } else {
      socket.join(salaUsuario(ctx.usuario.id));
      socket.data.salas.add(salaUsuario(ctx.usuario.id));
      if (ctx.usuario.temAcessoAdmin) {
        socket.join('staff');
        socket.data.salas.add('staff');
      }
      if (ctx.deviceId) {
        socket.join(salaDispositivo(ctx.deviceId));
        socket.data.salas.add(salaDispositivo(ctx.deviceId));
        // Atualiza presença de conexão do tablet (melhor esforço)
        exec('UPDATE dispositivos SET ultima_conexao_em = now(), ultimo_ip = $1 WHERE id = $2', [
          socket.handshake.address || null,
          ctx.deviceId,
        ]).catch(() => {});
      }
    }

    const entrarSala = (sala) => {
      socket.join(sala);
      socket.data.salas.add(sala);
    };
    const sairSala = (sala) => {
      socket.leave(sala);
      socket.data.salas.delete(sala);
    };

    socket.on('entrar:publico', async (payload = {}, ack) => {
      try {
        const sessaoId = String(payload?.sessaoId || '');
        if (!UUID_RE.test(sessaoId)) return ack?.({ ok: false, erro: 'SESSAO_INVALIDA' });
        // Um socket público acompanha uma sessão por vez
        for (const s of [...socket.data.salas]) {
          if (s.startsWith('publico:sessao:')) sairSala(s);
        }
        entrarSala(salaPublica(sessaoId));
        const estado = await montarPainelPublico(sessaoId);
        if (!estado) {
          sairSala(salaPublica(sessaoId));
          socket.emit('publico:erro', { codigo: 'SESSAO_NAO_ENCONTRADA', sessaoId });
          return ack?.({ ok: false, erro: 'SESSAO_NAO_ENCONTRADA' });
        }
        socket.emit('publico:estado', estado);
        return ack?.({ ok: true, sessaoId, sala: salaPublica(sessaoId), servidorEm: new Date().toISOString() });
      } catch (e) {
        logger.error('Erro em entrar:publico', { erro: e.message });
        return ack?.({ ok: false, erro: 'ERRO_INTERNO' });
      }
    });

    socket.on('entrar:sessao', async (payload = {}, ack) => {
      try {
        if (!ctx) return ack?.({ ok: false, erro: 'NAO_AUTENTICADO' });
        const sessaoId = String(payload?.sessaoId || '');
        if (!UUID_RE.test(sessaoId)) return ack?.({ ok: false, erro: 'SESSAO_INVALIDA' });
        const permitido = await podeEntrarSessaoStaff(ctx, sessaoId);
        if (!permitido) return ack?.({ ok: false, erro: 'SEM_PERMISSAO' });
        entrarSala(salaStaff(sessaoId));
        if (!ctx.deviceId) {
          const estado = await montarEstadoSessaoStaff(sessaoId);
          if (estado) socket.emit('sessao:estado', estado);
        }
        return ack?.({ ok: true, sessaoId, sala: salaStaff(sessaoId), servidorEm: new Date().toISOString() });
      } catch (e) {
        logger.error('Erro em entrar:sessao', { erro: e.message });
        return ack?.({ ok: false, erro: 'ERRO_INTERNO' });
      }
    });

    socket.on('sair:sala', (payload = {}, ack) => {
      const sala = String(payload?.sala || '');
      const permitidas = [...socket.data.salas];
      if (!permitidas.includes(sala)) return ack?.({ ok: false, erro: 'SALA_INVALIDA' });
      if (sala === 'staff' || sala === salaUsuario(ctx?.usuario?.id)) {
        return ack?.({ ok: false, erro: 'SALA_FIXA' });
      }
      sairSala(sala);
      return ack?.({ ok: true });
    });

    socket.on('ping', (payload, ack) => {
      const resposta = { servidorEm: new Date().toISOString(), eco: payload?.eco ?? null };
      if (typeof ack === 'function') ack(resposta);
      else socket.emit('pong', resposta);
    });

    socket.on('disconnect', (motivo) => {
      socket.data.salas?.clear();
      if (ctx?.deviceId) {
        // Registro leve de desconexão do tablet para diagnóstico
        logger.debug('Tablet desconectado', { dispositivoId: ctx.deviceId, motivo });
      }
    });
  });

  return io;
}

export default configurarSocket;
