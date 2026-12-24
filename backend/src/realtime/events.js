/**
 * Registro do Socket.IO e funções de emissão de eventos.
 * As salas:
 *   sessao:{sessaoId}          — equipe autenticada (staff) acompanhando a sessão
 *   publico:sessao:{sessaoId}  — telão, portal e cidadãos (somente dados públicos)
 *   dispositivo:{dispositivoId}— tablet específico
 *   usuario:{usuarioId}        — notificações individuais
 *   staff                      — equipe (eventos de dispositivos)
 *   publico:global             — portal (configurações públicas)
 */
let ioRef = null;

export function setIo(io) {
  ioRef = io;
}

export function getIo() {
  return ioRef;
}

export function emitirSessao(sessaoId, evento, payload = {}, { publico = true } = {}) {
  const io = getIo();
  if (!io || !sessaoId) return;
  io.to(`sessao:${sessaoId}`).emit(evento, payload);
  if (publico) io.to(`publico:sessao:${sessaoId}`).emit(evento, payload);
}

export function emitirSessaoPublica(sessaoId, evento, payload = {}) {
  const io = getIo();
  if (!io || !sessaoId) return;
  io.to(`publico:sessao:${sessaoId}`).emit(evento, payload);
}

export function emitirStaff(evento, payload = {}) {
  const io = getIo();
  if (!io) return;
  io.to('staff').emit(evento, payload);
}

export function emitirUsuario(usuarioId, evento, payload = {}) {
  const io = getIo();
  if (!io || !usuarioId) return;
  io.to(`usuario:${usuarioId}`).emit(evento, payload);
}

export function emitirDispositivo(dispositivoId, evento, payload = {}) {
  const io = getIo();
  if (!io || !dispositivoId) return;
  io.to(`dispositivo:${dispositivoId}`).emit(evento, payload);
}

export function emitirGlobal(evento, payload = {}) {
  const io = getIo();
  if (!io) return;
  io.emit(evento, payload);
}
