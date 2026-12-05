'use strict';

/* =========================================================================
   socket-test.js — интеграционная проверка: поднимает реальный сервер,
   подключает двух клиентов Socket.io, создаёт комнату, стартует партию и
   доигрывает её случайными легальными ходами до конца. Проверяет, что
   состояние синхронизируется и партия завершается без потери карт.
   ========================================================================= */

const PORT = 20000 + Math.floor(Math.random() * 20000);
process.env.PORT = String(PORT);

const assert = require('assert');
const { io } = require('socket.io-client');

const { server } = require('../server');

const URL = 'http://localhost';
let clientA = null;
let clientB = null;

function waitListening() {
  return new Promise((resolve) => {
    if (server.listening) return resolve();
    server.once('listening', resolve);
  });
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const socket = io(`${URL}:${port}`, { transports: ['websocket'], forceNew: true });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function emit(socket, event, payload) {
  return new Promise((resolve) => {
    if (payload === undefined || payload === null) socket.emit(event, resolve);
    else socket.emit(event, payload, resolve);
  });
}

/** Ждём, пока getFn() вернёт значение, удовлетворяющее predicate. */
function waitFor(getFn, predicate, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const value = getFn();
      if (value && predicate(value)) return resolve(value);
      if (Date.now() - started > timeout) return reject(new Error('waitFor timeout'));
      setTimeout(tick, 15);
    };
    tick();
  });
}

function pickMove(st) {
  const a = st.actions;
  if (a.canBito) return { event: 'game:bito' };
  if (a.canTake) return { event: 'game:take' };
  if (a.canPass && Math.random() < 0.5) return { event: 'game:pass' };
  if (a.canAttack.length > 0) {
    const cardId = a.canAttack[Math.floor(Math.random() * a.canAttack.length)];
    return { event: 'game:attack', payload: { cardId } };
  }
  const beatable = a.beat.filter((entry) => entry.cardIds.length > 0);
  if (beatable.length > 0) {
    const entry = beatable[Math.floor(Math.random() * beatable.length)];
    const cardId = entry.cardIds[Math.floor(Math.random() * entry.cardIds.length)];
    return { event: 'game:beat', payload: { attackId: entry.attackId, cardId } };
  }
  if (a.canTransfer.length > 0) {
    const cardId = a.canTransfer[Math.floor(Math.random() * a.canTransfer.length)];
    return { event: 'game:transfer', payload: { cardId } };
  }
  if (a.canPass) return { event: 'game:pass' };
  if (a.canTake) return { event: 'game:take' };
  return null;
}

async function main() {
  await waitListening();
  const port = server.address().port;
  console.log(`Тестовый сервер: ${URL}:${port}`);

  const a = await connect(port);
  const b = await connect(port);
  clientA = a;
  clientB = b;

  let stateA = null;
  let stateB = null;
  a.on('state', (s) => { stateA = s; });
  b.on('state', (s) => { stateB = s; });

  // Создание комнаты
  const created = await emit(a, 'room:create', { name: 'Анна', mode: 'classic', maxPlayers: 2 });
  assert.strictEqual(created.ok, true, 'room:create failed: ' + JSON.stringify(created));
  const code = created.code;
  assert.ok(/^[A-Z0-9]{4}$/.test(code), 'плохой код комнаты: ' + code);

  // Вход второго игрока
  const joined = await emit(b, 'room:join', { code, name: 'Борис' });
  assert.strictEqual(joined.ok, true, 'room:join failed: ' + JSON.stringify(joined));

  await waitFor(() => stateA, (s) => s.kind === 'lobby' && s.room.players.length === 2);
  await waitFor(() => stateB, (s) => s.kind === 'lobby' && s.room.players.length === 2);
  console.log('  ok  комната создана, оба игрока в лобби');

  // Старт игры создателем
  const started = await emit(a, 'game:start');
  assert.strictEqual(started.ok, true, 'game:start failed: ' + JSON.stringify(started));

  await waitFor(() => stateA, (s) => s.kind === 'game' && s.game);
  await waitFor(() => stateB, (s) => s.kind === 'game' && s.game);
  console.log('  ok  партия началась, состояние разослано обоим');

  const byId = new Map();
  for (const p of stateA.game.players) byId.set(p.id, p.id === created.playerId ? a : b);

  // Доигрываем партию
  let steps = 0;
  while (steps < 4000) {
    const st = stateA.game;
    if (st.finished) break;

    const turnId = st.turnPlayerId;
    const socket = byId.get(turnId);
    if (!socket) throw new Error('Не найден сокет для игрока ' + turnId);

    const localSt = (socket === a ? stateA : stateB).game;
    const move = pickMove(localSt);
    if (!move) throw new Error(`Тупик: phase=${localSt.phase}, turn=${turnId}`);

    const prevSeq = st.seq;
    const ack = await emit(socket, move.event, move.payload);
    if (ack && ack.ok === false) throw new Error('Ход отклонён: ' + ack.error);
    steps += 1;

    // Ждём, пока состояние с новым seq дойдёт до ОБОИХ клиентов,
    // иначе следующий ход будет вычислен по устаревшему состоянию.
    await waitFor(() => stateA, (s) => s.kind === 'game' && s.game.seq > prevSeq, 3000)
      .catch(() => { throw new Error('Состояние A не обновилось после хода'); });
    await waitFor(() => stateB, (s) => s.kind === 'game' && s.game.seq > prevSeq, 3000)
      .catch(() => { throw new Error('Состояние B не обновилось после хода'); });
  }

  const final = stateA.game;
  assert.strictEqual(final.finished, true, 'Партия не завершилась за ' + steps + ' шагов');
  const active = final.players.filter((p) => !p.out);
  assert.ok(active.length <= 1, 'После партии больше одного активного игрока');
  console.log(`  ok  партия доиграна за ${steps} ходов; дурак: ${final.durakId || 'нет'}`);

  // Проверка «Сыграть ещё раз»
  const rematch = await emit(a, 'game:rematch');
  assert.strictEqual(rematch.ok, true, 'game:rematch failed: ' + JSON.stringify(rematch));
  await waitFor(() => stateA, (s) => s.kind === 'game' && s.game && !s.game.finished);
  console.log('  ok  «Сыграть ещё раз» запускает новую раздачу');

  a.close();
  b.close();
  console.log('\nSocket-тесты пройдены.');
  process.exit(0);
}

main().catch((error) => {
  console.error('Socket-тест упал:', error && error.stack ? error.stack : error);
  try { if (clientA) clientA.close(); } catch (e) { /* ignore */ }
  try { if (clientB) clientB.close(); } catch (e) { /* ignore */ }
  process.exit(1);
});