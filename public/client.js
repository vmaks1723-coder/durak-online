const SUIT_SYMBOLS = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
const RANK_NAMES = { 2:'2',3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A' };
let socket = null, myId = null, myHand = [], gameState = null, selectedCardId = null;
const io = window.io;

function log(msg) { const el = document.getElementById('log'); if (el) el.textContent = msg; }
function notify(msg) { const n = document.getElementById('notification'); n.textContent = msg; n.classList.add('show'); setTimeout(() => n.classList.remove('show'), 3000); }

function connect() {
  socket = io();
  socket.on('connect', () => { myId = socket.id; console.log('connected', myId); });
  socket.on('disconnect', () => { showScreen('lobby'); notify('Отключено'); });
  socket.on('room_created', (data) => { myHand = data.yourHand || []; showScreen('game'); render(data.state); });
  socket.on('room_joined', (data) => { myHand = data.yourHand || []; showScreen('game'); render(data.state); });
  socket.on('game_state', (data) => { gameState = data.state; myHand = data.yourHand || []; render(data.state); });
  socket.on('error', (data) => { notify(data.message || 'Ошибка'); });
  socket.on('room_left', () => { showScreen('lobby'); });
}

function showScreen(name) {
  document.getElementById('lobby').style.display = name === 'lobby' ? 'flex' : 'none';
  document.getElementById('game').style.display = name === 'game' ? 'flex' : 'none';
  document.getElementById('resultModal').classList.remove('active');
  selectedCardId = null;
  if (name === 'lobby') refreshRoomsList();
}

async function refreshRoomsList() {
  try {
    const res = await fetch('/api/rooms');
    const rooms = await res.json();
    const list = document.getElementById('roomsList');
    list.innerHTML = '';
    rooms.forEach(r => {
      const btn = document.createElement('button');
      btn.className = 'btn secondary';
      btn.style.width = '100%';
      btn.style.justifyContent = 'flex-start';
      btn.textContent = `🚪 ${r.name} (${r.players}/${r.maxPlayers})`;
      btn.onclick = () => joinRoomById(r.id);
      list.appendChild(btn);
    });
  } catch (e) {
    console.log('Не удалось загрузить список комнат', e);
  }
}

function joinRoomById(roomId) {
  const name = document.getElementById('playerName').value.trim() || 'Игрок';
  socket.emit('join_room', { roomId, name });
}

function createRoom() {
  const name = document.getElementById('playerName').value.trim() || 'Игрок';
  const mode = document.getElementById('modeSelect').value;
  const max = document.getElementById('maxPlayersSelect').value;
  socket.emit('create_room', { name, mode, maxPlayers: max, playerName: name });
}
function joinRoom() {
  const code = document.getElementById('joinRoomId').value.trim().toUpperCase();
  const name = document.getElementById('playerName').value.trim() || 'Игрок';
  if (!code) return notify('Введите код комнаты');
  socket.emit('join_room', { roomId: code, name });
}
function leaveRoom() {
  socket.emit('leave_room'); showScreen('lobby');
}
function startGame() { socket.emit('start_game'); }
function addBot() { socket.emit('add_bot'); }

function selectCard(el, cardId) {
  document.querySelectorAll('#hand .card').forEach(c => c.classList.remove('selected'));
  el.classList.add('selected');
  selectedCardId = cardId;
  updateButtons();
}

function endAttack() { socket.emit('end_attack'); }
function takeCards() { socket.emit('take_cards'); }
function transferCard() {
  const sel = document.querySelector('#hand .card.selected');
  if (!sel) return notify('Выберите карту для передачи');
  socket.emit('defend', { attackCardId: gameState.table[gameState.table.length-1].attack.id, defendCardId: selectedCardId });
}
function cardHtml(c, isMyHand, isTop) {
  const suitCls = c.suit;
  const top = isTop ? ' top-rank' : '';
  const suitSym = SUIT_SYMBOLS[c.suit];
  const rankSym = RANK_NAMES[c.rank];
  const cls = 'card ' + suitCls + (isMyHand ? ' clickable' : '') + top;
  const onclick = isMyHand ? ` onclick="selectCard(this, '${c.id}')"` : '';
  return `<div class="${cls}"${onclick}>
    <div class="card-suit">${suitSym}</div>
    <div class="card-rank">${rankSym}</div>
    <div class="card-rank top-rank">${rankSym}</div>
    <div class="card-suit top-rank">${suitSym}</div>
  </div>`;
}
function renderBack() { return `<div class="card-back"></div>`; }

function render(state) {
  document.getElementById('turnIndicator').textContent = state.status === 'lobby' ? 'Лобби' : (state.status === 'ended' ? 'Игра окончена' : 'Игра в процессе');
  const trumpEl = document.getElementById('trumpSuit');
  if (state.trump) { trumpEl.textContent = SUIT_SYMBOLS[state.trump]; document.getElementById('trumpCardDisplay').textContent = state.trumpCard ? RANK_NAMES[state.trumpCard.rank] : ''; }
  else { trumpEl.textContent = '?'; document.getElementById('trumpCardDisplay').textContent = ''; }

  // Игроки
  const row = document.getElementById('playersRow'); row.innerHTML = '';
  state.players.forEach(p => {
    const seat = document.createElement('div'); seat.className = 'player-seat';
    let cls = '';
    if (p.id === myId) cls = ' me';
    if (p.id === state.currentDefenderId) cls = ' defender';
    if (p.id === state.currentAttackerId) cls = ' attacker';
    seat.innerHTML = `<div class="player-name${cls}">${p.name}${p.isBot ? ' (бот)' : ''}</div><div class="hand-count">${p.handCount} карт${p.isDurak ? ' — ДУРАК' : ''}${p.hasWon ? ' — ПОБЕДИТЕЛЬ' : ''}</div>`;
    row.appendChild(seat);
  });

  // Стол
  const tableEl = document.getElementById('cardsOnTable'); tableEl.innerHTML = '';
  state.table.forEach(t => {
    const pair = document.createElement('div'); pair.className = 'table-card-pair';
    pair.innerHTML = cardHtml(t.attack, false, false) + (t.defend ? cardHtml(t.defend, false, false) : '<div class="attack-arrow">↓</div>');
    tableEl.appendChild(pair);
  });

  // Рука
  const handEl = document.getElementById('hand'); handEl.innerHTML = '';
  const isMyTurn = state.status === 'playing' && (myId === state.currentAttackerId || myId === state.currentDefenderId);
  const last = state.table[state.table.length - 1];
  myHand.forEach((c, idx) => {
    let canPlay = false;
    if (isMyTurn) {
      if (myId === state.currentAttackerId) {
        canPlay = state.table.length === 0 || (state.mode === 'podkidnoy' || state.mode === 'perevodnoy') && /* подкидка проверяется сервером */ true;
      } else {
        canPlay = last && !last.defend;
      }
    }
    const cls = canPlay ? ' clickable' : '';
    handEl.innerHTML += cardHtml(c, true, idx === myHand.length - 1 && false);
    // 위의 cardHtml уже добавил onclick; для некликабельных уберём через CSS (pointer-events)
    const cardEl = handEl.lastElementChild;
    if (!canPlay) cardEl.style.pointerEvents = 'none';
    else cardEl.onclick = () => selectCard(cardEl, c.id);
  });
  updateButtons(state);
}

function updateButtons(state) {
  const stateRef = state || gameState;
  if (!stateRef) return;
  const isAttacker = myId === stateRef.currentAttackerId;
  const isDefender = myId === stateRef.currentDefenderId;
  const btnEnd = document.getElementById('btnEnd');
  const btnTake = document.getElementById('btnTake');
  const btnTransfer = document.getElementById('btnTransfer');
  const hasSelected = !!selectedCardId;
  if (btnEnd) btnEnd.disabled = !(isAttacker && stateRef.status === 'playing' && stateRef.table.length > 0 && stateRef.table.every(t => t.defend));
  if (btnTake) btnTake.disabled = !(isDefender && stateRef.status === 'playing');
  if (btnTransfer) {
    const last = stateRef.table[stateRef.table.length - 1];
    btnTransfer.disabled = !(stateRef.mode === 'perevodnoy' && isDefender && last && !last.defend && hasSelected && !stateRef.table.some(t => t.defend));
  }
}
connect();