const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.status(200).json({ status: 'OK', time: new Date().toISOString() }));
app.get('/api/rooms', (req, res) => {
  const roomsList = [];
  for (const [roomId, room] of rooms) {
    roomsList.push({
      id: roomId,
      name: room.players[0] ? room.players[0].name + ' комната' : 'Комната',
      players: room.players.filter(p => !p.isBot).length,
      maxPlayers: room.maxPlayers
    });
  }
  res.json(roomsList);
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, pingTimeout: 60000, pingInterval: 25000 });
const PORT = process.env.PORT || 3000;

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const RANK_NAMES = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const SUIT_SYMBOLS = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
const MODES = ['podkidnoy', 'perevodnoy'];
const MAX_CARDS_ON_TABLE = 6;
const INITIAL_HAND_SIZE = 6;
const BOT_THINK_MS = 1200;
const DISCONNECT_GRACE_MS = 30000;

function createDeck() { const d = []; let id = 0; for (const s of SUITS) for (const r of RANKS) d.push({ id: `c${id++}`, suit: s, rank: r }); return d; }
function shuffle(d) { for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; }
function canBeat(a, d, t) { if (!a || !d) return false; if (d.suit === a.suit && d.rank > a.rank) return true; if (d.suit === t && a.suit !== t) return true; return false; }
function ranksOnTable(t) { const s = new Set(); for (const x of t) { s.add(x.attack.rank); if (x.defend) s.add(x.defend.rank); } return s; }
function nextPlayerClockwise(players, id) { const i = players.findIndex(p => p.id === id); if (i === -1) return players[0] ? players[0].id : null; return players[(i + 1) % players.length].id; }
function activePlayers(r) { return r.players.filter(p => p.connected); }
function roomStateFor(r) {
  return { roomId: r.roomId, players: r.players.map(p => ({ id: p.id, name: p.name, isBot: p.isBot, handCount: p.hand.length, isDurak: !!p.isDurak, hasWon: !!p.hasWon })), deckCount: r.deck.length, trump: r.trump ? r.trump.suit : null, trumpCard: r.trumpCard ? { rank: r.trumpCard.rank, suit: r.trumpCard.suit } : null, currentAttackerId: r.currentAttackerId, currentDefenderId: r.currentDefenderId, table: r.table.map(x => ({ attack: x.attack, defend: x.defend, attackerId: x.attackerId })), status: r.status, mode: r.mode, lastAction: r.lastAction, winner: r.winner, durak: r.durak };
}
function handForPlayer(r, pid) { const p = r.players.find(x => x.id === pid); return p ? p.hand : []; }
function createRoom(rid, name, mode, max, cid) { return { roomId: rid, mode, maxPlayers: max, players: [{ id: cid, name, isBot: false, hand: [], connected: true, isDurak: false, hasWon: false }], deck: [], trump: null, trumpCard: null, currentAttackerId: null, currentDefenderId: null, table: [], status: 'lobby', lastAction: 'Комната создана', winner: null, durak: null, disconnectTimers: {} }; }
function startRoomGame(r) {
  if (r.players.length < 2) return false;
  r.deck = shuffle(createDeck()); r.table = []; r.status = 'playing'; r.winner = null; r.durak = null; r.lastAction = 'Игра началась';
  for (let i = 0; i < INITIAL_HAND_SIZE; i++) for (const p of r.players) if (r.deck.length > 0) p.hand.push(r.deck.pop());
  r.trumpCard = r.deck.pop(); r.trump = r.trumpCard.suit;
  let fa = null; let mtr = 999; for (const p of r.players) { const tc = p.hand.filter(c => c.suit === r.trump); if (tc.length > 0) { const mn = Math.min(...tc.map(c => c.rank)); if (mn < mtr) { mtr = mn; fa = p.id; } } }
  if (!fa) fa = r.players[0].id;
  r.currentAttackerId = fa; r.currentDefenderId = nextPlayerClockwise(r.players, fa); return true;
}
function refillHands(r) {
  const ord = []; let cur = r.currentAttackerId; const pm = new Map(r.players.map(p => [p.id, p]));
  do { ord.push(cur); cur = nextPlayerClockwise(r.players, cur); } while (cur !== r.currentDefenderId && ord.length < r.players.length * 2);
  if (!ord.includes(r.currentDefenderId)) ord.push(r.currentDefenderId);
  for (const pid of ord) { const p = pm.get(pid); while (p.hand.length < INITIAL_HAND_SIZE && r.deck.length > 0) p.hand.push(r.deck.pop()); }
}
function resolveBiTO(r) { r.table = []; r.lastAction = 'Бито'; const od = r.currentDefenderId; r.currentAttackerId = od; r.currentDefenderId = nextPlayerClockwise(r.players, od); refillHands(r); checkGameEnd(r); }
function resolveTake(r) { const df = r.players.find(p => p.id === r.currentDefenderId); for (const t of r.table) { df.hand.push(t.attack); if (t.defend) df.hand.push(t.defend); } r.table = []; r.lastAction = 'Беру'; r.currentDefenderId = nextPlayerClockwise(r.players, r.currentDefenderId); refillHands(r); checkGameEnd(r); }
function checkGameEnd(r) { const ac = activePlayers(r); if (r.deck.length === 0) { const wc = ac.filter(p => p.hand.length > 0); if (wc.length <= 1) { r.status = 'ended'; if (wc.length === 0) { r.winner = null; r.durak = null; ac.forEach(p => p.hasWon = true); } else { r.winner = wc[0].id; ac.forEach(p => { if (p.id !== wc[0].id) p.hasWon = true; }); } const d = ac.find(p => p.hand.length > 0 && p.id !== r.winner); if (d) { r.durak = d.id; d.isDurak = true; } return true; } } const eh = ac.find(p => p.hand.length === 0); if (eh && r.deck.length === 0) { r.status = 'ended'; r.winner = eh.id; eh.hasWon = true; ac.forEach(p => { if (p.id !== eh.id && p.hand.length > 0) { p.isDurak = true; r.durak = p.id; } }); return true; } return false; }
function canAddCard(c, r) { if (r.table.length >= MAX_CARDS_ON_TABLE) return false; const df = r.players.find(p => p.id === r.currentDefenderId); if (r.table.length >= df.hand.length) return false; return ranksOnTable(r.table).has(c.rank); }
function processAttack(r, pid, cid) {
  const p = r.players.find(x => x.id === pid); if (!p || r.status !== 'playing') return { ok: false, error: 'Невозможно атаковать' };
  if (p.id !== r.currentAttackerId) return { ok: false, error: 'Не ваша очередь атаковать' };
  const i = p.hand.findIndex(c => c.id === cid); if (i === -1) return { ok: false, error: 'Карта не найдена' };
  const card = p.hand[i];
  if (r.table.length === 0) { p.hand.splice(i, 1); r.table.push({ attack: card, defend: null, attackerId: pid }); r.lastAction = p.name + ' атакует ' + RANK_NAMES[card.rank] + SUIT_SYMBOLS[card.suit]; io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true }; }
  if (!canAddCard(card, r)) return { ok: false, error: 'Нельзя подкинуть' };
  p.hand.splice(i, 1); r.table.push({ attack: card, defend: null, attackerId: pid }); r.lastAction = p.name + ' подкидывает ' + RANK_NAMES[card.rank] + SUIT_SYMBOLS[card.suit]; io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true };
}
function processDefend(r, pid, acId, dcId) {
  const p = r.players.find(x => x.id === pid); if (!p || r.status !== 'playing') return { ok: false, error: 'Невозможно отбиться' };
  if (p.id !== r.currentDefenderId) return { ok: false, error: 'Вы не защищаетесь' };
  const last = r.table[r.table.length - 1]; if (!last || last.defend) return { ok: false, error: 'Карта уже отбита' };
  const di = p.hand.findIndex(c => c.id === dcId); if (di === -1) return { ok: false, error: 'Карта защиты не найдена' };
  const dc = p.hand[di]; if (!canBeat(last.attack, dc, r.trump)) return { ok: false, error: 'Не побивает' };
  if (r.mode === 'perevodnoy' && dc.rank === last.attack.rank && !r.table.some(x => x.defend)) {
    p.hand.splice(di, 1); last.defend = dc; r.lastAction = p.name + ' переводит ' + RANK_NAMES[dc.rank] + SUIT_SYMBOLS[dc.suit];
    r.currentDefenderId = nextPlayerClockwise(r.players, pid); r.table.push({ attack: dc, defend: null, attackerId: pid });
    io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true };
  }
  p.hand.splice(di, 1); last.defend = dc; r.lastAction = p.name + ' отбивается ' + RANK_NAMES[dc.rank] + SUIT_SYMBOLS[dc.suit]; io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true };
}
function processTakeCards(r, pid) { const p = r.players.find(x => x.id === pid); if (!p || r.status !== 'playing') return { ok: false, error: 'Невозможно взять' }; if (p.id !== r.currentDefenderId) return { ok: false, error: 'Вы не защищаетесь' }; resolveTake(r); io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true }; }
function processEndAttack(r, pid) { if (pid !== r.currentAttackerId) return { ok: false, error: 'Не ваша очередь' }; if (r.table.length === 0) return { ok: false, error: 'Пустой стол' }; if (!r.table.every(x => x.defend)) return { ok: false, error: 'Не все отбиты' }; resolveBiTO(r); io.to(r.roomId).emit('game_state', roomStateFor(r)); checkBots(r); return { ok: true }; }
function checkBots(r) { if (r.status !== 'playing') return; const cur = r.players.find(p => p.id === r.currentAttackerId || p.id === r.currentDefenderId); if (!cur || !cur.isBot) return; if (cur.botTimer) clearTimeout(cur.botTimer); cur.botTimer = setTimeout(() => makeBotMove(r, cur), BOT_THINK_MS); }
function makeBotMove(r, b) { if (r.status !== 'playing') return; if (b.id === r.currentAttackerId) { if (r.table.length === 0) { const c = b.hand[Math.floor(Math.random() * b.hand.length)]; processAttack(r, b.id, c.id); } else { const ad = b.hand.filter(c => canAddCard(c, r)); if (ad.length > 0 && r.table.length < MAX_CARDS_ON_TABLE) { const c = ad[Math.floor(Math.random() * ad.length)]; processAttack(r, b.id, c.id); } else processEndAttack(r, b.id); } } else if (b.id === r.currentDefenderId) { const last = r.table[r.table.length - 1]; if (!last || last.defend) return; const bt = b.hand.filter(c => canBeat(last.attack, c, r.trump)); if (bt.length > 0) { const c = bt[Math.floor(Math.random() * bt.length)]; processDefend(r, b.id, last.attack.id, c.id); } else processTakeCards(r, b.id); } }
function addBot(r) { if (r.players.length >= r.maxPlayers || r.status !== 'lobby') return false; const id = 'bot_' + Date.now(); r.players.push({ id, name: 'Бот ' + (r.players.filter(p => p.isBot).length + 1), isBot: true, hand: [], connected: true, isDurak: false, hasWon: false }); io.to(r.roomId).emit('game_state', roomStateFor(r)); return true; }
const rooms = new Map(); function genId() { let id; do { id = Math.random().toString(36).substring(2, 8).toUpperCase(); } while (rooms.has(id)); return id; }
io.on('connection', (socket) => { console.log('conn', socket.id);
  socket.on('create_room', ({ name, mode, maxPlayers, playerName }) => { const pn = (playerName || name || 'Игрок').trim() || 'Игрок'; const modeOk = MODES.includes(mode) ? mode : 'podkidnoy'; const mx = Math.min(Math.max(Number(maxPlayers) || 2, 2), 6); const rid = genId(); const r = createRoom(rid, pn, modeOk, mx, socket.id); rooms.set(rid, r); socket.join(rid); socket.data.rid = rid; socket.data.pid = socket.id; socket.emit('room_created', { state: roomStateFor(r), yourHand: handForPlayer(r, socket.id) }); });
  socket.on('join_room', ({ roomId, name }) => { const r = rooms.get(roomId); if (!r) return socket.emit('error', { message: 'Комната не найдена' }); if (r.status !== 'lobby') return socket.emit('error', { message: 'Игра уже идёт' }); if (r.players.length >= r.maxPlayers) return socket.emit('error', { message: 'Заполнено' }); const pn = (name || 'Игрок').trim() || 'Игрок'; const p = { id: socket.id, name: pn, isBot: false, hand: [], connected: true, isDurak: false, hasWon: false }; r.players.push(p); socket.join(roomId); socket.data.rid = roomId; socket.data.pid = socket.id; socket.emit('room_joined', { state: roomStateFor(r), yourHand: handForPlayer(r, socket.id) }); socket.to(roomId).emit('game_state', roomStateFor(r)); });
  socket.on('start_game', () => { const r = rooms.get(socket.data.rid); if (!r) return; if (r.status !== 'lobby') return socket.emit('error', { message: 'Уже играет' }); if (r.players.length < 2) return socket.emit('error', { message: 'Нужно 2+ игроков' }); if (!startRoomGame(r)) return socket.emit('error', { message: 'Ошибка старта' }); io.to(socket.data.rid).emit('game_state', roomStateFor(r)); checkBots(r); });
  socket.on('add_bot', () => { const r = rooms.get(socket.data.rid); if (!r) return; if (addBot(r)) io.to(socket.data.rid).emit('game_state', roomStateFor(r)); });
  socket.on('attack', ({ cardId }) => { const r = rooms.get(socket.data.rid); if (!r) return; const res = processAttack(r, socket.id, cardId); if (!res.ok) socket.emit('error', { message: res.error }); });
  socket.on('defend', ({ attackCardId, defendCardId }) => { const r = rooms.get(socket.data.rid); if (!r) return; const res = processDefend(r, socket.id, attackCardId, defendCardId); if (!res.ok) socket.emit('error', { message: res.error }); });
  socket.on('take_cards', () => { const r = rooms.get(socket.data.rid); if (!r) return; const res = processTakeCards(r, socket.id); if (!res.ok) socket.emit('error', { message: res.error }); });
  socket.on('end_attack', () => { const r = rooms.get(socket.data.rid); if (!r) return; const res = processEndAttack(r, socket.id); if (!res.ok) socket.emit('error', { message: res.error }); });
  socket.on('leave_room', () => { cleanup(socket); socket.emit('room_left'); });
  socket.on('disconnect', () => { cleanup(socket); console.log('disc', socket.id); });
  function cleanup(s) { const rid = s.data.rid; if (!rid) return; const r = rooms.get(rid); if (r) { const p = r.players.find(x => x.id === s.id); if (p) p.connected = false; if (r.disconnectTimers[s.id]) clearTimeout(r.disconnectTimers[s.id]); r.disconnectTimers[s.id] = setTimeout(() => { const rr = rooms.get(rid); if (!rr) return; rr.players = rr.players.filter(x => x.id !== s.id); if (rr.players.length === 0) rooms.delete(rid); else if (rr.status === 'playing') { checkGameEnd(rr); io.to(rid).emit('game_state', roomStateFor(rr)); checkBots(rr); } }, DISCONNECT_GRACE_MS); s.leave(rid); } s.data.rid = null; }
});
server.listen(PORT, '0.0.0.0', () => console.log('Server on :' + PORT));