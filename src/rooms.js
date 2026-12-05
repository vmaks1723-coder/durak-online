'use strict';

const crypto = require('crypto');
const {
  MIN_PLAYERS,
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
  MODES,
  MODE_LABELS,
} = require('./game/constants');
const { Game, GameError } = require('./game/game');

const MAX_NAME_LENGTH = 16;

/** Сколько ждём переподключения игрока в лобби, прежде чем выкинуть. */
const DISCONNECT_GRACE_MS = 60 * 1000;
/** Пустая комната живёт 30 минут, доигранная — 2 часа. */
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const FINISHED_ROOM_TTL_MS = 2 * 60 * 60 * 1000;

function normalizeName(raw, fallback = 'Игрок') {
  const cleaned = String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_NAME_LENGTH);
}

function normalizeCode(raw) {
  return String(raw == null ? '' : raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

function makePlayerId() {
  return crypto.randomBytes(9).toString('base64url');
}

function normalizeMode(raw) {
  return raw === MODES.TRANSFER ? MODES.TRANSFER : MODES.CLASSIC;
}

function normalizeMaxPlayers(raw) {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return MAX_PLAYERS;
  return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, value));
}

class Room {
  constructor({ code, mode, maxPlayers, hostId }) {
    this.code = code;
    this.mode = normalizeMode(mode);
    this.maxPlayers = normalizeMaxPlayers(maxPlayers);
    this.hostId = hostId;
    /** @type {Map<string, {id: string, name: string, socketId: string|null, connected: boolean, joinedAt: number}>} */
    this.players = new Map();
    /** @type {Game|null} */
    this.game = null;
    this.createdAt = Date.now();
    this.touchedAt = Date.now();
    this.emptySince = null;
  }

  touch() {
    this.touchedAt = Date.now();
  }

  get size() {
    return this.players.size;
  }

  get(id) {
    return this.players.get(id) || null;
  }

  addPlayer({ id, name, socketId }) {
    const player = {
      id,
      name: normalizeName(name),
      socketId: socketId || null,
      connected: Boolean(socketId),
      joinedAt: Date.now(),
    };
    this.players.set(id, player);
    this.emptySince = null;
    this.touch();
    return player;
  }

  removePlayer(id) {
    const player = this.players.get(id);
    if (!player) return null;
    this.players.delete(id);
    if (this.players.size === 0) this.emptySince = Date.now();
    this.touch();
    return player;
  }

  setSocket(id, socketId) {
    const player = this.players.get(id);
    if (!player) return null;
    player.socketId = socketId;
    player.connected = Boolean(socketId);
    this.touch();
    return player;
  }

  connectedPlayers() {
    return [...this.players.values()].filter((player) => player.connected);
  }

  hostPlayer() {
    return this.players.get(this.hostId) || null;
  }

  transferHostIfNeeded() {
    if (this.players.has(this.hostId)) return;
    const first = this.players.values().next();
    this.hostId = first.done ? null : first.value.id;
  }

  lobbyState() {
    return {
      kind: 'lobby',
      code: this.code,
      mode: this.mode,
      modeLabel: MODE_LABELS[this.mode],
      maxPlayers: this.maxPlayers,
      minPlayers: MIN_PLAYERS,
      hostId: this.hostId,
      started: Boolean(this.game),
      players: [...this.players.values()].map((player) => ({
        id: player.id,
        name: player.name,
        connected: player.connected,
        isHost: player.id === this.hostId,
      })),
    };
  }

  startGame(starterId) {
    if (this.game && !this.game.finished) throw new GameError('Игра уже идёт');
    if (starterId !== this.hostId) throw new GameError('Начать игру может только создатель комнаты');

    const roster = this.connectedPlayers();
    if (roster.length < MIN_PLAYERS) {
      throw new GameError(`Нужно минимум ${MIN_PLAYERS} игрока онлайн`);
    }
    if (roster.length > this.maxPlayers) {
      throw new GameError('Игроков больше, чем мест в комнате');
    }

    // Подключённые игроки в порядке входа занимают места.
    const seats = [...this.players.values()]
      .filter((player) => player.connected)
      .map((player) => ({ id: player.id, name: player.name }));

    this.game = new Game(seats, this.mode);
    this.touch();
    return this.game;
  }

  /** «Сыграть ещё раз»: тот же состав, новая раздача. */
  rematch(starterId) {
    if (!this.game) throw new GameError('Игра ещё не начиналась');
    if (!this.game.finished) throw new GameError('Сначала доиграйте партию');
    if (starterId !== this.hostId) throw new GameError('Начать новую игру может только создатель комнаты');

    const seats = [...this.players.values()]
      .filter((player) => player.connected)
      .map((player) => ({ id: player.id, name: player.name }));

    if (seats.length < MIN_PLAYERS) throw new GameError(`Нужно минимум ${MIN_PLAYERS} игрока онлайн`);

    this.game = new Game(seats, this.mode);
    this.touch();
    return this.game;
  }

  isExpired(now = Date.now()) {
    if (this.players.size === 0) {
      return this.emptySince !== null && now - this.emptySince > EMPTY_ROOM_TTL_MS;
    }
    if (this.game && this.game.finished) {
      return now - this.touchedAt > FINISHED_ROOM_TTL_MS;
    }
    return false;
  }

  /**
   * Игрок отвалился: в лобби даём время вернуться, в игре — держим место.
   */
  scheduleCleanup(onRemove) {
    const timers = [];
    for (const player of this.players.values()) {
      if (player.connected || !player.socketId) continue;
      timers.push(player.id);
    }
    return timers;
  }
}

class RoomManager {
  constructor() {
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    /** @type {Map<string, NodeJS.Timeout>} */
    this.disconnectTimers = new Map();
  }

  get size() {
    return this.rooms.size;
  }

  generateCode() {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new GameError('Не удалось создать комнату, попробуйте ещё раз');
  }

  create({ name, mode, maxPlayers, socketId }) {
    const code = this.generateCode();
    const hostId = makePlayerId();
    const room = new Room({ code, mode, maxPlayers, hostId });
    room.addPlayer({ id: hostId, name, socketId });
    this.rooms.set(code, room);
    return { room, player: room.get(hostId) };
  }

  find(rawCode) {
    return this.rooms.get(normalizeCode(rawCode)) || null;
  }

  /**
   * Вход в комнату. Если передан playerId и он есть в комнате — это переподключение.
   */
  join({ code, name, playerId, socketId }) {
    const room = this.find(code);
    if (!room) throw new GameError('Комната не найдена — проверьте код');
    room.touch();

    if (playerId && room.get(playerId)) {
      const player = room.get(playerId);
      if (name) player.name = normalizeName(name, player.name);
      room.setSocket(player.id, socketId);
      this.cancelRemoval(player.id);
      return { room, player, rejoined: true };
    }

    if (room.game) {
      const existing = [...room.players.values()].find(
        (player) => !player.connected && player.name.toLowerCase() === normalizeName(name).toLowerCase(),
      );
      if (existing) {
        room.setSocket(existing.id, socketId);
        return { room, player: existing, rejoined: true };
      }
      throw new GameError('Игра уже началась, вход только по личной ссылке');
    }

    if (room.size >= room.maxPlayers) throw new GameError('В комнате нет свободных мест');

    const id = makePlayerId();
    const player = room.addPlayer({ id, name, socketId });
    return { room, player, rejoined: false };
  }

  cancelRemoval(playerId) {
    const timer = this.disconnectTimers.get(playerId);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(playerId);
    }
  }

  /**
   * Отключение сокета. Возвращает комнату и признак удаления игрока.
   */
  handleDisconnect(room, playerId, onPlayerRemoved) {
    const player = room.get(playerId);
    if (!player) return;
    room.setSocket(playerId, null);

    // В игре место сохраняем: игрок может вернуться по личной ссылке.
    if (room.game && !room.game.finished) return;

    this.cancelRemoval(playerId);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(playerId);
      const stillThere = room.get(playerId);
      if (stillThere && !stillThere.connected) {
        room.removePlayer(playerId);
        room.transferHostIfNeeded();
        if (onPlayerRemoved) onPlayerRemoved(room, playerId);
      }
    }, DISCONNECT_GRACE_MS);
    if (typeof timer.unref === 'function') timer.unref();
    this.disconnectTimers.set(playerId, timer);
  }

  leave(room, playerId) {
    this.cancelRemoval(playerId);
    const removed = room.removePlayer(playerId);
    room.transferHostIfNeeded();
    if (room.players.size === 0) this.rooms.delete(room.code);
    return removed;
  }

  delete(code) {
    this.rooms.delete(code);
  }

  cleanup() {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (room.isExpired(now)) this.rooms.delete(code);
    }
  }
}

module.exports = {
  Room,
  RoomManager,
  normalizeName,
  normalizeCode,
  normalizeMode,
  normalizeMaxPlayers,
  makePlayerId,
  DISCONNECT_GRACE_MS,
  MAX_NAME_LENGTH,
};
