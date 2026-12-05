'use strict';

const assert = require('assert');
const { Game, GameError } = require('../src/game/game');
const { beats, createDeck, isJoker } = require('../src/game/cards');

const S = 'S';
const C = 'C';
const D = 'D';
const H = 'H';

function card(suit, rank) {
  return { id: `${suit}${rank}`, rank, suit };
}

const blackJoker = { id: 'J15', rank: 15, suit: 'J', color: 'black' };
const redJoker = { id: 'J16', rank: 16, suit: 'J', color: 'red' };

let passed = 0;

function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

console.log('Правила сравнения карт');

check('колода состоит из 54 уникальных карт', () => {
  const deck = createDeck();
  assert.strictEqual(deck.length, 54);
  assert.strictEqual(new Set(deck.map((c) => c.id)).size, 54);
  assert.strictEqual(deck.filter(isJoker).length, 2);
});

check('старшая карта той же масти бьёт младшую', () => {
  assert.strictEqual(beats(card(S, 10), card(S, 9), H), true);
  assert.strictEqual(beats(card(S, 9), card(S, 10), H), false);
  assert.strictEqual(beats(card(S, 9), card(S, 9), H), false);
});

check('козырь бьёт некозырную карту любой масти', () => {
  assert.strictEqual(beats(card(H, 2), card(S, 14), H), true);
  assert.strictEqual(beats(card(H, 2), card(C, 14), H), true);
});

check('некозырная карта не бьёт козырь', () => {
  assert.strictEqual(beats(card(S, 14), card(H, 2), H), false);
});

check('козырь бьётся только старшим козырем', () => {
  assert.strictEqual(beats(card(H, 10), card(H, 9), H), true);
  assert.strictEqual(beats(card(H, 9), card(H, 10), H), false);
});

check('джокер бьёт любую карту, включая козырного туза', () => {
  assert.strictEqual(beats(blackJoker, card(H, 14), H), true);
  assert.strictEqual(beats(redJoker, card(H, 14), H), true);
  assert.strictEqual(beats(redJoker, card(S, 2), H), true);
});

check('джокера нельзя побить обычной картой', () => {
  assert.strictEqual(beats(card(H, 14), blackJoker, H), false);
  assert.strictEqual(beats(card(S, 14), redJoker, H), false);
});

check('красный джокер старше чёрного', () => {
  assert.strictEqual(beats(redJoker, blackJoker, H), true);
  assert.strictEqual(beats(blackJoker, redJoker, H), false);
  assert.strictEqual(beats(blackJoker, blackJoker, H), false);
});

// ────────────────────────── полные партии ──────────────────────────

function totalCards(game) {
  let total = game.deck.length + game.discard.length;
  for (const player of game.players) total += player.hand.length;
  for (const pair of game.table) {
    total += 1;
    if (pair.defense) total += 1;
  }
  return total;
}

function randomOf(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function pickMove(game) {
  const idx = game.turnIdx;
  if (idx < 0) return null;
  const player = game.players[idx];
  const actions = game.legalActionsFor(idx);
  const isDefender = idx === game.defenderIdx;

  if (game.phase === 'defend' && isDefender) {
    const options = actions.beat.filter((entry) => entry.cardIds.length > 0);
    if (options.length > 0 && Math.random() < 0.85) {
      const option = randomOf(options);
      const cardId = randomOf(option.cardIds);
      return () => game.beat(player.id, option.attackId, cardId);
    }
    return () => game.take(player.id);
  }

  if (actions.canAttack.length > 0 && Math.random() < 0.8) {
    const cardId = randomOf(actions.canAttack);
    return () => game.attack(player.id, cardId);
  }

  if (actions.canPass) return () => game.pass(player.id);
  if (actions.canBito) return () => game.bito(player.id);
  if (actions.canAttack.length > 0) {
    const cardId = randomOf(actions.canAttack);
    return () => game.attack(player.id, cardId);
  }
  if (isDefender) return () => game.take(player.id);
  return null;
}

function playGame(playerCount, mode) {
  const defs = [];
  for (let i = 0; i < playerCount; i += 1) defs.push({ id: `p${i}`, name: `Игрок${i}` });
  const game = new Game(defs, mode);

  let steps = 0;
  while (!game.finished) {
    steps += 1;
    if (steps > 4000) throw new Error(`Партия не завершилась за 4000 шагов (${playerCount} игр., ${mode})`);
    assert.strictEqual(totalCards(game), 54, 'Карты потерялись или задублировались');

    const move = pickMove(game);
    if (!move) throw new Error(`Тупик: phase=${game.phase}, turn=${game.turnIdx}, defender=${game.defenderIdx}`);
    move();
  }

  assert.strictEqual(totalCards(game), 54, 'После партии карт не 54');
  const active = game.players.filter((p) => !p.out);
  assert.ok(active.length <= 1, 'После игры осталось больше одного активного игрока');
  if (game.durakId) {
    const durak = game.players.find((p) => p.id === game.durakId);
    assert.ok(durak.hand.length > 0 || game.players.length === 2, 'Дурак без карт');
  }
  return { steps, game };
}

console.log('Полные партии (случайные ходы)');

const gamesPerConfig = 250;
const configs = [
  [2, 'classic'],
  [3, 'classic'],
  [4, 'classic'],
  [2, 'transfer'],
  [3, 'transfer'],
  [4, 'transfer'],
];

let maxSteps = 0;
for (const [count, mode] of configs) {
  const results = [];
  for (let i = 0; i < gamesPerConfig; i += 1) {
    results.push(playGame(count, mode));
  }
  const avg = Math.round(results.reduce((sum, r) => sum + r.steps, 0) / results.length);
  maxSteps = Math.max(maxSteps, ...results.map((r) => r.steps));
  const withDurak = results.filter((r) => r.game.durakId).length;
  console.log(`  ok  ${count} игрока, ${mode}: ${gamesPerConfig} партий, ~${avg} шагов, дурак в ${withDurak}`);
  passed += 1;
}

// ───────────────────── точечные проверки правил ─────────────────────

console.log('Точечные правила');

check('перевод запрещён в подкидном режиме', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'classic');
  // Принудительно ставим стол с шестёркой и ход защитника
  const defender = game.players[game.defenderIdx];
  defender.hand = [card(S, 6), card(S, 7), card(S, 8)];
  game.table = [{ attack: card(H, 6), defense: null }];
  game.phase = 'defend';
  game.turnIdx = game.defenderIdx;
  assert.throws(() => game.transfer(defender.id, `${S}7`), GameError);
});

check('перевод работает в переводном режиме', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], 'transfer');
  const defender = game.players[game.defenderIdx];
  defender.hand = [card(S, 6), card(S, 7), card(S, 8)];
  game.players.forEach((p) => { p.hand = p.hand.slice(0, 6); });
  defender.hand = [card(S, 6), card(S, 7), card(S, 8)];
  game.table = [{ attack: card(H, 6), defense: null }];
  game.phase = 'defend';
  game.turnIdx = game.defenderIdx;
  const before = game.attackerIdx;
  game.transfer(defender.id, `${S}6`);
  assert.strictEqual(game.attackerIdx, game.defenderIdx === before ? before : game.attackerIdx);
  assert.strictEqual(game.table.length, 2);
  assert.ok(game.players[game.attackerIdx].id === defender.id);
});

check('нельзя подкидывать карту другого достоинства', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'classic');
  const attacker = game.players[game.attackerIdx];
  game.players.forEach((p) => { p.hand = [card(S, 6), card(S, 7)]; });
  game.attackerIdx = attacker.seat;
  game.table = [{ attack: card(H, 6), defense: null }];
  game.phase = 'attack';
  game.turnIdx = attacker.seat;
  assert.throws(() => game.attack(attacker.id, `${S}7`), GameError);
});

check('нельзя бить неподходящей картой', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'classic');
  const defender = game.players[game.defenderIdx];
  defender.hand = [card(S, 5), card(C, 14)];
  game.trumpSuit = H;
  game.table = [{ attack: card(S, 6), defense: null }];
  game.phase = 'defend';
  game.turnIdx = game.defenderIdx;
  // Туз треф не козырь и не та масть
  assert.throws(() => game.beat(defender.id, `${S}6`, `${C}14`), GameError);
});

check('«Бито» невозможно, пока есть неотбитые карты', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'classic');
  const attacker = game.players[game.attackerIdx];
  game.table = [{ attack: card(S, 6), defense: null }];
  assert.throws(() => game.bito(attacker.id), GameError);
});

check('лимит первого кона — 5 карт', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'classic');
  game.conNumber = 0;
  game.table = [];
  game.players[game.defenderIdx].hand = new Array(6).fill(0).map((_, i) => card(S, 2 + i));
  assert.strictEqual(game.tableLimit(), 5);
  game.conNumber = 1;
  assert.strictEqual(game.tableLimit(), 6);
});

check('лимит стола не больше карт защитника', () => {
  const game = new Game([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'classic');
  game.conNumber = 5;
  game.table = [];
  game.players[game.defenderIdx].hand = [card(S, 2), card(S, 3)];
  assert.strictEqual(game.tableLimit(), 2);
});

console.log(`\nВсе проверки пройдены: ${passed} (максимум шагов в партии: ${maxSteps})`);
