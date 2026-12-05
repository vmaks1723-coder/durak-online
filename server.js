'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { RoomManager, normalizeCode } = require('./src/rooms');
const { GameError } = require('./src/game/game');
const { MODE_LABELS } = require('./src/game/constants');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.disable('x-powered-by');

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingInterval: 12000,
  pingTimeout: 24000,
  maxHttpBufferSize: 1e5,
});

const rooms = new RoomManager();

// ─────────────────────────── HTTP ───────────────────────────

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    rooms: rooms.size,
    uptime: Math.round(process.uptime()),
    version: '1.0.0',
  });
});

/** Проверка комнаты по коду — для страницы-приглашения. */
app.get('/api/room/:code', (req, res) => {
  const room = rooms.find(req.params.code);
  if (!room) {
    res.status(404).json({ exists: false });
    return;
  }
  res.json({
    exists: true,
    code: room.code,
    mode: room.mode,
    modeLabel: MODE_LABELS[room.mode],
    maxPlayers: room.maxPlayers,
    players: room.size,
    started: Boolean(room.game && !room.game.finished),
  });
});

app.use(express.static(PUBLIC_DIR, {
  index: 'index.html',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
  },
}));

/** Любой другой путь отдаёт приложение (ссылка-приглашение вида /?room=ABCD). */
app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ─────────────────────── рассылка состояния ───────────────────────

function stateFor(room, playerId) {
  const lobby = room.lobbyState();
  if (room.game) {
    return {
      kind: 'game',
      room: lobby,
      game: room.game.stateFor(playerId),
    };
  }
  return { kind: 'lobby', room: lobby };
}

function sendState(room, playerId) {
  const player = room.get(playerId);
  if (!player || !player.socketId) return;
  io.to(player.socketId).emit('state', stateFor(room, playerId));
}

function broadcast(room) {
  for (const player of room.players.values()) sendState(room, player.id);
}

function attach(socket, room, playerId) {
  socket.data.roomCode = room.code;
  socket.data.playerId = playerId;
  socket.join(roomChannel(room.code));
  sendState(room, playerId);
}

function roomChannel(code) {
  return `room:${code}`;
}

function requireContext(socket) {
  const code = socket.data.roomCode;
  const playerId = socket.data.playerId;
  if (!code || !playerId) throw new GameError('Вы не в комнате');
  const room = rooms.find(code);
  if (!room) throw new GameError('Комната больше не существует');
  const player = room.get(playerId);
  if (!player) throw new GameError('Вас нет в этой комнате');
  if (!room.game) throw new GameError('Игра ещё не началась');
  return { room, player, game: room.game, playerId };
}

function requireLobby(socket) {
  const code = socket.data.roomCode;
  const playerId = socket.data.playerId;
  if (!code || !playerId) throw new GameError('Вы не в комнате');
  const room = rooms.find(code);
  if (!room) throw new GameError('Комната больше не существует');
  const player = room.get(playerId);
  if (!player) throw new GameError('Вас нет в этой комнате');
  return { room, player, playerId };
}

/**
 * Обёртка обработчика: ловит игровые ошибки и отдаёт их игроку, не ломая процесс.
 */
function act(socket, ack, handler) {
  try {
    const result = handler();
    if (typeof ack === 'function') ack(Object.assign({ ok: true }, result || {}));
  } catch (error) {
    if (error instanceof GameError) {
      if (typeof ack === 'function') ack({ ok: false, error: error.message });
      else socket.emit('notice', { type: 'error', message: error.message });
      return;
    }
    console.error('[durak] Ошибка обработчика:', error);
    if (typeof ack === 'function') ack({ ok: false, error: 'Внутренняя ошибка сервера' });
  }
}
// ─────────────────────────── Socket.io ───────────────────────────

io.on('connection', (socket) => {
  socket.data.roomCode = null;
  socket.data.playerId = null;

  socket.on('room:create', (payload, ack) => act(socket, ack, () => {
    const { room, player } = rooms.create({
      name: payload && payload.name,
      mode: payload && payload.mode,
      maxPlayers: payload && payload.maxPlayers,
      socketId: socket.id,
    });
    attach(socket, room, player.id);
    return { code: room.code, playerId: player.id, name: player.name };
  }));

  socket.on('room:join', (payload, ack) => act(socket, ack, () => {
    const { room, player, rejoined } = rooms.join({
      code: normalizeCode(payload && payload.code),
      name: payload && payload.name,
      playerId: payload && payload.playerId,
      socketId: socket.id,
    });
    attach(socket, room, player.id);
    broadcast(room);
    return {
      code: room.code,
      playerId: player.id,
      name: player.name,
      rejoined: Boolean(rejoined),
    };
  }));

  socket.on('room:leave', (ack) => act(socket, ack, () => {
    const { room, playerId } = requireLobby(socket);
    rooms.leave(room, playerId);
    socket.leave(roomChannel(room.code));
    socket.data.roomCode = null;
    socket.data.playerId = null;
    broadcast(room);
    return { left: true };
  }));

  socket.on('room:state', (ack) => act(socket, ack, () => {
    const { room, playerId } = requireLobby(socket);
    sendState(room, playerId);
    return { ok: true };
  }));

  socket.on('game:start', (ack) => act(socket, ack, () => {
    const { room, playerId } = requireLobby(socket);
    room.startGame(playerId);
    broadcast(room);
    return { started: true };
  }));

  socket.on('game:rematch', (ack) => act(socket, ack, () => {
    const { room, playerId } = requireLobby(socket);
    room.rematch(playerId);
    broadcast(room);
    return { started: true };
  }));

  socket.on('game:toLobby', (ack) => act(socket, ack, () => {
    const { room, playerId } = requireLobby(socket);
    if (room.hostId !== playerId) throw new GameError('Вернуть всех в лобби может только создатель комнаты');
    room.game = null;
    room.touch();
    broadcast(room);
    return { lobby: true };
  }));

  socket.on('game:attack', (payload, ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.attack(player.id, payload && payload.cardId);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('game:beat', (payload, ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.beat(player.id, payload && payload.attackId, payload && payload.cardId);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('game:transfer', (payload, ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.transfer(player.id, payload && payload.cardId);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('game:take', (ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.take(player.id);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('game:bito', (ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.bito(player.id);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('game:pass', (ack) => act(socket, ack, () => {
    const { room, player, game } = requireContext(socket);
    game.pass(player.id);
    broadcast(room);
    return { ok: true };
  }));

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    const playerId = socket.data.playerId;
    if (!code || !playerId) return;
    const room = rooms.find(code);
    if (!room) return;
    const player = room.get(playerId);
    // Уже переподключился с другого сокета — ничего не делаем.
    if (!player || player.socketId !== socket.id) return;

    rooms.handleDisconnect(room, playerId, (changedRoom) => {
      broadcast(changedRoom);
    });
    broadcast(room);
  });

  socket.on('error', (error) => {
    console.error('[durak] Ошибка сокета:', error && error.message);
  });
});

// ─────────────────────────── запуск ───────────────────────────

const cleanupTimer = setInterval(() => rooms.cleanup(), 5 * 60 * 1000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

function shutdown(signal) {
  console.log(`[durak] Получен ${signal}, останавливаем сервер`);
  io.close(() => {
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 8000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  console.error('[durak] Необработанный reject:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[durak] Необработанное исключение:', error);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[durak] Сервер запущен: http://localhost:${PORT}`);
});

module.exports = { app, server, io, rooms };
