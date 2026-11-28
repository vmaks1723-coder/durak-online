const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

function makeId(len = 8) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
  return id;
}

const CONFIG = {
  PORT: process.env.PORT || 3000,
  MAX_ROOMS: 100,
  MAX_PLAYERS_PER_ROOM: 6,
  CARDS_PER_PLAYER: 6,
  BOT_THINK_TIME: 1500,
};

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_VALUES = { '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14 };

const SUIT_SYMBOLS = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
const SUIT_COLORS = { hearts: '#e74c3c', diamonds: '#e74c3c', clubs: '#2c3e50', spades: '#2c3e50' };

function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank, value: RANK_VALUES[rank], id: makeId() });
    }
  }
  return shuffle(deck);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function canBeat(attackingCard, defendingCard, trump) {
  if (defendingCard.suit === attackingCard.suit && defendingCard.value > attackingCard.value) return true;
  if (defendingCard.suit === trump && attackingCard.suit !== trump) return true;
  return false;
}

const server = http.createServer((req, res) => {
  let filePath = path.join(__dirname, req.url === '/' ? 'durak-index.html' : req.url);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('File not found');
      return;
    }
    const ext = path.extname(filePath);
    const contentType = ext === '.css' ? 'text/css' : ext === '.js' ? 'application/javascript' : 'text/html';
    res.writeHead(200, { 'Content-Type': contentType + '; charset=utf-8' });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });
const rooms = new Map();

function getRoomStateForClient(room, playerId) {
  return {
    id: room.id,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      handCount: p.hand.length,
      isBot: p.isBot,
      isDefender: p.id === room.defenderId,
      isAttacker: p.id === room.attackerId,
      hasWon: p.hasWon,
      isDurak: p.isDurak
    })),
    trump: room.trump,
    trumpCard: room.trumpCard,
    deckCount: room.deck.length,
    discardCount: room.discardPile.length,
    status: room.status,
    table: room.table.map(t => ({
      attack: t.attack,
      defend: t.defend,
      attackerId: t.attackerId,
      defenderId: t.defenderId
    })),
    lastAction: room.lastAction,
    winner: room.winner,
    yourId: playerId
  };
}

function findClientById(id) {
  for (const ws of wss.clients) {
    if (ws.id === id && ws.readyState === WebSocket.OPEN) return ws;
  }
  return null;
}

function broadcastRoom(room) {
  room.players.forEach(p => {
    if (!p.isBot) {
      const ws = findClientById(p.id);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'game_state',
          state: getRoomStateForClient(room, p.id),
          yourHand: p.hand
        }));
      }
    }
  });
}

function createRoom() {
  const id = makeId(8).toUpperCase();
  const room = {
    id, players: [], deck: createDeck(), discardPile: [],
    trump: null, trumpCard: null, table: [],
    attackerId: null, defenderId: null, currentTurn: 0,
    status: 'lobby', lastAction: null, winner: null
  };
  rooms.set(id, room);
  return room;
}

function startGame(room) {
  if (room.players.length < 2) return false;
  room.status = 'playing';
  room.deck = createDeck();
  room.discardPile = [];
  room.table = [];
  room.players.forEach(p => {
    p.hand = [];
    p.hasWon = false;
    p.isDurak = false;
    for (let i = 0; i < CONFIG.CARDS_PER_PLAYER; i++) {
      if (room.deck.length > 0) p.hand.push(room.deck.pop());
    }
  });
  room.trumpCard = room.deck[room.deck.length - 1];
  room.trump = room.trumpCard.suit;
  let minTrumpValue = 999;
  room.attackerId = room.players[0].id;
  room.players.forEach(p => {
    p.hand.forEach(c => {
      if (c.suit === room.trump && c.value < minTrumpValue) {
        minTrumpValue = c.value;
        room.attackerId = p.id;
      }
    });
  });
  room.defenderId = room.players[(room.players.findIndex(p => p.id === room.attackerId) + 1) % room.players.length].id;
  room.currentTurn = room.players.findIndex(p => p.id === room.attackerId);
  room.lastAction = { type: 'game_start', trump: room.trump, trumpCard: room.trumpCard };
  broadcastRoom(room);
  triggerBotIfNeeded(room);
  return true;
}

function getNextPlayerId(room, currentId) {
  const idx = room.players.findIndex(p => p.id === currentId);
  return room.players[(idx + 1) % room.players.length].id;
}

function endTurn(room) {
  room.table.forEach(t => {
    room.discardPile.push(t.attack);
    if (t.defend) room.discardPile.push(t.defend);
  });
  room.table = [];
  const allBeaten = room.table.length > 0 && room.table.every(t => t.defend);
  const drawOrder = [];
  let idx = room.players.findIndex(p => p.id === room.attackerId);
  for (let i = 0; i < room.players.length; i++) {
    drawOrder.push(room.players[(idx + i) % room.players.length]);
  }
  drawOrder.forEach(p => {
    while (p.hand.length < CONFIG.CARDS_PER_PLAYER && room.deck.length > 0) {
      p.hand.push(room.deck.pop());
    }
  });
  if (allBeaten) {
    room.attackerId = room.defenderId;
  } else {
    room.attackerId = getNextPlayerId(room, room.defenderId);
  }
  room.defenderId = getNextPlayerId(room, room.attackerId);
  room.currentTurn = room.players.findIndex(p => p.id === room.attackerId);
  room.lastAction = { type: 'turn_end', attackerId: room.attackerId, defenderId: room.defenderId };
  checkWinCondition(room);
  broadcastRoom(room);
  triggerBotIfNeeded(room);
}

function checkWinCondition(room) {
  const activePlayers = room.players.filter(p => p.hand.length > 0);
  if (room.deck.length === 0 && activePlayers.length === 1) {
    activePlayers[0].isDurak = true;
    room.status = 'ended';
    room.winner = null;
    room.lastAction = { type: 'game_end', durakId: activePlayers[0].id };
    broadcastRoom(room);
  } else if (room.deck.length === 0 && activePlayers.length === 0) {
    room.status = 'ended';
    room.winner = 'draw';
    broadcastRoom(room);
  }
}

function triggerBotIfNeeded(room) {
  if (room.status !== 'playing') return;
  const cur = room.players[room.currentTurn];
  if (!cur || !cur.isBot) return;
  setTimeout(() => {
    if (!rooms.has(room.id) || room.status !== 'playing') return;
    botPlay(room);
  }, CONFIG.BOT_THINK_TIME);
}

function botPlay(room) {
  const bot = room.players[room.currentTurn];
  if (!bot || !bot.isBot || room.status !== 'playing') return;
  const isAttacker = bot.id === room.attackerId;
  if (isAttacker) {
    if (room.table.length >= 6) { endTurn(room); return; }
    let playableCard = null;
    if (room.table.length === 0) { playableCard = bot.hand[0]; }
    else {
      const ranks = new Set();
      room.table.forEach(t => { ranks.add(t.attack.rank); if (t.defend) ranks.add(t.defend.rank); });
      playableCard = bot.hand.find(c => ranks.has(c.rank));
    }
    if (playableCard) {
      const cardIdx = bot.hand.indexOf(playableCard);
      const card = bot.hand.splice(cardIdx, 1)[0];
      room.table.push({ attack: card, defend: null, attackerId: bot.id, defenderId: room.defenderId });
      room.lastAction = { type: 'attack', playerId: bot.id, card };
      broadcastRoom(room);
      setTimeout(() => { if (rooms.has(room.id)) { const d = room.players.find(p => p.id === room.defenderId); if (d && d.isBot) botDefend(room); } }, 800);
    } else { endTurn(room); }
  } else { botDefend(room); }
}

wss.on('connection', (ws) => {
  ws.id = makeId();
  ws.roomId = null;
  ws.playerName = null;
  ws.send(JSON.stringify({ type: 'connected', id: ws.id }));
  ws.on('message', (message) => {
    try { handleMessage(ws, JSON.parse(message)); } catch (e) {
      ws.send(JSON.stringify({ type: 'error', message: 'Неверный формат' }));
    }
  });
  ws.on('close', () => handleDisconnect(ws));
  ws.on('error', () => handleDisconnect(ws));
});

function handleDisconnect(ws) {
  if (!ws.roomId) return;
  const room = rooms.get(ws.roomId);
  if (!room) return;
  room.players = room.players.filter(p => p.id !== ws.id);
  if (room.players.length === 0) rooms.delete(ws.roomId);
  else if (room.status === 'playing') { room.status = 'ended'; broadcastRoom(room); }
  ws.roomId = null;
}

function handleMessage(ws, data) {
  switch (data.type) {
    case 'create_room': {
      const room = createRoom();
      room.players.push({ id: ws.id, name: data.name || 'Игрок', hand: [], isBot: false });
      ws.roomId = room.id; ws.playerName = data.name || 'Игрок';
      ws.send(JSON.stringify({
        type: 'room_created', roomId: room.id, playerId: ws.id,
        state: getRoomStateForClient(room, ws.id), yourHand: []
      }));
      break;
    }
    case 'join_room': {
      const room = rooms.get(data.roomId.toUpperCase());
      if (!room || room.status !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: 'Комната не найдена или игра началась' }));
        return;
      }
      if (room.players.length >= CONFIG.MAX_PLAYERS_PER_ROOM) {
        ws.send(JSON.stringify({ type: 'error', message: 'Комната заполнена' }));
        return;
      }
      room.players.push({ id: ws.id, name: data.name || 'Игрок', hand: [], isBot: false });
      ws.roomId = data.roomId.toUpperCase(); ws.playerName = data.name || 'Игрок';
      ws.send(JSON.stringify({
        type: 'room_joined', roomId: room.id, playerId: ws.id,
        state: getRoomStateForClient(room, ws.id), yourHand: []
      }));
      broadcastRoom(room);
      break;
    }
    case 'add_bot': {
      const room = rooms.get(ws.roomId);
      if (!room || room.status !== 'lobby') return;
      room.players.push({ id: 'bot_' + makeId(6), name: 'Бот', hand: [], isBot: true });
      broadcastRoom(room);
      break;
    }
    case 'start_game': {
      const room = rooms.get(ws.roomId);
      if (!room) return;
      startGame(room);
      break;
    }
    case 'attack': {
      const room = rooms.get(ws.roomId);
      if (!room || room.status !== 'playing' || ws.id !== room.attackerId) return;
      const player = room.players.find(p => p.id === ws.id);
      const card = player.hand.find(c => c.id === data.cardId);
      if (!card) return;
      if (room.table.length > 0) {
        const ranks = new Set();
        room.table.forEach(t => { ranks.add(t.attack.rank); if (t.defend) ranks.add(t.defend.rank); });
        if (!ranks.has(card.rank)) {
          ws.send(JSON.stringify({ type: 'error', message: 'Не тот достоинство' }));
          return;
        }
      }
      if (room.table.length >= 6) return;
      const idx = player.hand.indexOf(card);
      player.hand.splice(idx, 1);
      room.table.push({ attack: card, defend: null, attackerId: ws.id, defenderId: room.defenderId });
      room.lastAction = { type: 'attack', playerId: ws.id, card };
      broadcastRoom(room);
      break;
    }
    case 'defend': {
      const room = rooms.get(ws.roomId);
      if (!room || room.status !== 'playing' || ws.id !== room.defenderId) return;
      const t = room.table.find(x => x.attack.id === data.attackCardId && !x.defend);
      if (!t) return;
      const player = room.players.find(p => p.id === ws.id);
      const card = player.hand.find(c => c.id === data.defendCardId);
      if (!card || !canBeat(t.attack, card, room.trump)) return;
      const idx = player.hand.indexOf(card);
      player.hand.splice(idx, 1);
      t.defend = card;
      room.lastAction = { type: 'defend', playerId: ws.id, card };
      broadcastRoom(room);
      if (room.table.every(x => x.defend)) setTimeout(() => { const r = rooms.get(ws.roomId); if (r) endTurn(r); }, 800);
      break;
    }
    case 'take_cards': {
      const room = rooms.get(ws.roomId);
      if (!room || room.status !== 'playing' || ws.id !== room.defenderId) return;
      const player = room.players.find(p => p.id === ws.id);
      room.table.forEach(t => { player.hand.push(t.attack); if (t.defend) player.hand.push(t.defend); });
      room.table = [];
      room.lastAction = { type: 'take_cards', playerId: ws.id };
      broadcastRoom(room);
      setTimeout(() => { const r = rooms.get(ws.roomId); if (r) endTurn(r); }, 800);
      break;
    }
    case 'leave_room': handleDisconnect(ws); break;
  }
}

server.listen(CONFIG.PORT, '0.0.0.0', () => {
  console.log('✅ Дурак сервер на порту ' + CONFIG.PORT);
});