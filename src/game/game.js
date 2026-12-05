'use strict';

const {
  HAND_SIZE,
  TABLE_LIMIT,
  FIRST_CON_LIMIT,
  MODES,
  MODE_LABELS,
} = require('./constants');
const {
  createDeck,
  shuffle,
  beats,
  isJoker,
  rankKey,
  sortHand,
  cardToJSON,
  cardName,
  SUIT_NAMES,
} = require('./cards');

class GameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GameError';
  }
}

function fail(message) {
  throw new GameError(message);
}

/**
 * Полное серверное состояние одной партии в «Дурака».
 * Все действия валидируются здесь, клиент — только отображение.
 */
class Game {
  /**
   * @param {Array<{id: string, name: string}>} playerDefs порядок мест (по часовой стрелке)
   * @param {'classic'|'transfer'} mode
   * @param {{rng?: () => number}} options
   */
  constructor(playerDefs, mode = MODES.CLASSIC, options = {}) {
    if (!Array.isArray(playerDefs)) fail('Список игроков не передан');
    if (playerDefs.length < 2) fail('Нужно минимум 2 игрока');
    if (playerDefs.length > 4) fail('Максимум 4 игрока');

    this.mode = mode === MODES.TRANSFER ? MODES.TRANSFER : MODES.CLASSIC;
    this.modeLabel = MODE_LABELS[this.mode];
    this.rng = options.rng || Math.random;

    this.players = playerDefs.map((def, seat) => ({
      id: def.id,
      name: def.name,
      seat,
      hand: [],
      out: false,
      place: null,
    }));

    this.deck = shuffle(createDeck(), this.rng);
    this.discard = [];
    this.trumpSuit = null;

    /** @type {Array<{attack: object, defense: object|null}>} */
    this.table = [];

    this.attackerIdx = 0;
    this.defenderIdx = 1;
    this.turnIdx = 0;
    /** 'attack' | 'throwIn' | 'defend' | 'finished' */
    this.phase = 'attack';

    /** Порядок подкидывания в текущем кону (для добора карт). */
    this.thrownIn = [];
    /** Игроки, отказавшиеся подкидывать в этом кону. */
    this.declined = new Set();

    /** Номер кона: 0 — первый кон игры (лимит 5 карт). */
    this.conNumber = 0;

    this.finished = false;
    this.durakId = null;
    this.winners = [];

    this.events = [];
    this.seq = 0;
    this.lastAction = null;
    this.startedAt = Date.now();
    this.finishedAt = null;

    this.deal();
  }

  // ─────────────────────────── раздача ───────────────────────────

  deal() {
    for (let round = 0; round < HAND_SIZE; round += 1) {
      for (const player of this.players) {
        const card = this.deck.shift();
        if (card) player.hand.push(card);
      }
    }

    // Козырь — нижняя карта колоды. Если открылся джокер, меняем его
    // с первой обычной картой сверху, чтобы козырь всегда был понятным.
    const lastIdx = this.deck.length - 1;
    if (lastIdx >= 0 && isJoker(this.deck[lastIdx])) {
      const joker = this.deck[lastIdx];
      const swapIdx = this.deck.findIndex((card, index) => index !== lastIdx && !isJoker(card));
      if (swapIdx !== -1) {
        this.deck[lastIdx] = this.deck[swapIdx];
        this.deck[swapIdx] = joker;
      }
    }

    this.trumpSuit = this.deck.length > 0 ? this.deck[this.deck.length - 1].suit : null;

    for (const player of this.players) sortHand(player.hand, this.trumpSuit);

    const starter = this.pickFirstAttacker();
    this.log(`Козырь — ${SUIT_NAMES[this.trumpSuit] || this.trumpSuit}`);
    this.log(`Первым ходит ${starter.name}`);
    this.lastAction = {
      seq: this.nextSeq(),
      type: 'deal',
      playerId: null,
      cardId: null,
    };

    this.conNumber = 0;
    this.startCon(starter.seat);
  }

  pickFirstAttacker() {
    let best = null;
    for (const player of this.players) {
      for (const card of player.hand) {
        if (isJoker(card) || card.suit !== this.trumpSuit) continue;
        if (!best || card.rank < best.card.rank) {
          best = { player, card };
        }
      }
    }
    if (best) return best.player;

    // Козырей ни у кого нет — ходит игрок с младшей картой (масть по порядку).
    const suitRank = { S: 0, C: 1, D: 2, H: 3, J: 9 };
    let lowest = null;
    for (const player of this.players) {
      for (const card of player.hand) {
        const weight = card.rank * 10 + (suitRank[card.suit] || 0);
        if (!lowest || weight < lowest.weight) lowest = { player, weight };
      }
    }
    return lowest ? lowest.player : this.players[0];
  }

  // ─────────────────────────── утилиты ───────────────────────────

  nextSeq() {
    this.seq += 1;
    return this.seq;
  }

  log(text) {
    this.events.push({ seq: this.nextSeq(), text, at: Date.now() });
    if (this.events.length > 120) this.events.shift();
  }

  playerIndex(playerId) {
    const idx = this.players.findIndex((player) => player.id === playerId);
    if (idx === -1) fail('Вы не участвуете в этой игре');
    return idx;
  }

  getPlayer(playerId) {
    return this.players[this.playerIndex(playerId)];
  }

  activeIndices() {
    const result = [];
    this.players.forEach((player, index) => {
      if (!player.out) result.push(index);
    });
    return result;
  }

  nextActive(fromIdx) {
    const total = this.players.length;
    for (let step = 1; step <= total; step += 1) {
      const idx = (fromIdx + step) % total;
      if (!this.players[idx].out) return idx;
    }
    return -1;
  }

  visibleTrumpCard() {
    if (this.deck.length === 0) return null;
    return this.deck[this.deck.length - 1];
  }

  /** Лимит карт на столе: 5 в первом кону, 6 в остальных, и не больше, чем может отбить защитник. */
  tableLimit() {
    const defender = this.players[this.defenderIdx];
    if (!defender) return TABLE_LIMIT;
    const covered = this.table.filter((pair) => pair.defense).length;
    const base = this.conNumber === 0 ? FIRST_CON_LIMIT : TABLE_LIMIT;
    return Math.max(1, Math.min(base, defender.hand.length + covered));
  }

  ranksOnTable() {
    const ranks = new Set();
    for (const pair of this.table) {
      ranks.add(rankKey(pair.attack));
      if (pair.defense) ranks.add(rankKey(pair.defense));
    }
    return ranks;
  }

  unbeatenPairs() {
    return this.table.filter((pair) => !pair.defense);
  }

  canThrowInNow(idx) {
    const player = this.players[idx];
    if (!player || player.out) return false;
    if (idx === this.defenderIdx) return false;
    if (player.hand.length === 0) return false;
    if (this.table.length === 0) return false;
    if (this.table.length >= this.tableLimit()) return false;
    const ranks = this.ranksOnTable();
    return player.hand.some((card) => ranks.has(rankKey(card)));
  }

  /**
   * Передать ход следующему подкидывающему, либо защитнику, либо атакующему.
   */
  advanceTurn(fromIdx) {
    if (this.finished) return;
    this.phase = 'attack';
    const total = this.players.length;
    for (let step = 1; step <= total; step += 1) {
      const idx = (fromIdx + step) % total;
      if (idx === this.defenderIdx) continue;
      if (this.declined.has(this.players[idx].id)) continue;
      if (!this.canThrowInNow(idx)) continue;
      this.phase = 'throwIn';
      this.turnIdx = idx;
      return;
    }

    if (this.unbeatenPairs().length > 0) {
      this.phase = 'defend';
      this.turnIdx = this.defenderIdx;
      return;
    }

    this.phase = 'attack';
    this.turnIdx = this.attackerIdx;
  }

  startCon(attackerIdx) {
    this.table = [];
    this.thrownIn = [];
    this.declined.clear();
    this.attackerIdx = attackerIdx;
    this.defenderIdx = this.nextActive(attackerIdx);
    this.phase = 'attack';
    this.turnIdx = attackerIdx;
  }

  findCard(player, cardId) {
    const card = player.hand.find((item) => item.id === cardId);
    if (!card) fail('Этой карты нет в руке');
    return card;
  }

  removeCard(player, cardId) {
    const cardIdx = player.hand.findIndex((item) => item.id === cardId);
    if (cardIdx === -1) fail('Этой карты нет в руке');
    return player.hand.splice(cardIdx, 1)[0];
  }

  assertPlaying() {
    if (this.finished) fail('Игра уже закончена');
  }

  // ─────────────────────────── ходы ───────────────────────────

  /**
   * Ход картой: начало кона (атакующий) или подкидывание (атакующий / соседи).
   */
  attack(playerId, cardId) {
    this.assertPlaying();
    const idx = this.playerIndex(playerId);
    const player = this.players[idx];
    if (player.out) fail('Вы уже вышли из игры');
    if (idx === this.defenderIdx) fail('Защищающийся не может подкидывать');

    const card = this.findCard(player, cardId);

    if (this.table.length === 0) {
      if (idx !== this.attackerIdx) fail('Первым ходит атакующий');
      if (this.phase !== 'attack' || this.turnIdx !== idx) fail('Сейчас не ваш ход');
    } else {
      if (this.phase !== 'attack' && this.phase !== 'throwIn') fail('Сейчас не ваш ход');
      if (this.turnIdx !== idx) fail('Сейчас не ваш ход');
      if (this.table.length >= this.tableLimit()) {
        fail(`На столе уже максимум карт (${this.tableLimit()})`);
      }
      const ranks = this.ranksOnTable();
      if (!ranks.has(rankKey(card))) {
        fail('Подкидывать можно только карты того же достоинства, что уже на столе');
      }
    }

    this.removeCard(player, cardId);
    this.table.push({ attack: card, defense: null });
    if (!this.thrownIn.includes(idx)) this.thrownIn.push(idx);
    sortHand(player.hand, this.trumpSuit);
    this.lastAction = {
      seq: this.nextSeq(),
      type: this.table.length === 1 ? 'attack' : 'throwIn',
      playerId,
      cardId,
    };
    this.log(`${player.name}: ${cardName(card)}`);
    this.advanceTurn(idx);
  }

  /**
   * Отбить карту: защищающийся кладёт старшую карту той же масти или козырь.
   */
  beat(playerId, attackCardId, cardId) {
    this.assertPlaying();
    const idx = this.playerIndex(playerId);
    if (idx !== this.defenderIdx) fail('Отбиваться может только защищающийся');
    if (this.phase !== 'defend' || this.turnIdx !== idx) fail('Сейчас не ваш ход');

    const pair = this.table.find((item) => item.attack.id === attackCardId && !item.defense);
    if (!pair) fail('Эта карта уже отбита или её нет на столе');

    const player = this.players[idx];
    const card = this.findCard(player, cardId);
    if (!beats(card, pair.attack, this.trumpSuit)) {
      fail(`${cardName(card)} не бьёт ${cardName(pair.attack)}`);
    }

    this.removeCard(player, cardId);
    pair.defense = card;
    sortHand(player.hand, this.trumpSuit);
    this.lastAction = {
      seq: this.nextSeq(),
      type: 'beat',
      playerId,
      cardId,
    };
    this.log(`${player.name} отбивает ${cardName(pair.attack)} → ${cardName(card)}`);
    this.advanceTurn(idx);
  }

  /**
   * Перевод (только в переводном режиме): защищающийся переводит атаку
   * на следующего игрока картой того же достоинства.
   */
  transfer(playerId, cardId) {
    this.assertPlaying();
    if (this.mode !== MODES.TRANSFER) fail('Перевод доступен только в переводном режиме');
    const idx = this.playerIndex(playerId);
    if (idx !== this.defenderIdx) fail('Переводить может только защищающийся');
    if (this.phase !== 'defend' || this.turnIdx !== idx) fail('Сейчас не ваш ход');

    const player = this.players[idx];
    const card = this.findCard(player, cardId);

    if (this.table.some((pair) => pair.defense)) {
      fail('Вы уже начали отбиваться — перевод невозможен');
    }
    const ranks = this.ranksOnTable();
    if (!ranks.has(rankKey(card))) {
      fail('Переводить можно только картой того же достоинства');
    }

    const nextDefenderIdx = this.nextActive(idx);
    if (nextDefenderIdx === -1 || nextDefenderIdx === idx) fail('Переводить некому');
    if (nextDefenderIdx === this.attackerIdx) fail('Нельзя перевести атаку обратно на себя');

    const nextDefender = this.players[nextDefenderIdx];
    if (nextDefender.hand.length < this.table.length + 1) {
      fail(`У игрока ${nextDefender.name} не хватает карт для отбоя`);
    }

    this.removeCard(player, cardId);
    this.table.push({ attack: card, defense: null });
    sortHand(player.hand, this.trumpSuit);

    this.attackerIdx = idx;
    this.defenderIdx = nextDefenderIdx;
    this.thrownIn = [idx];
    this.declined.clear();
    this.phase = 'defend';
    this.turnIdx = nextDefenderIdx;

    this.lastAction = {
      seq: this.nextSeq(),
      type: 'transfer',
      playerId,
      cardId,
    };
    this.log(`${player.name} переводит на ${nextDefender.name}: ${cardName(card)}`);
  }

  /** Защищающийся забирает все карты со стола. */
  take(playerId) {
    this.assertPlaying();
    const idx = this.playerIndex(playerId);
    if (idx !== this.defenderIdx) fail('Взять карты может только защищающийся');
    if (this.table.length === 0) fail('Стол пуст');

    const player = this.players[idx];
    this.lastAction = { seq: this.nextSeq(), type: 'take', playerId, cardId: null };
    this.log(`${player.name}: «Беру»`);
    this.endCon(true);
  }

  /** Атакующий закрывает кон: все карты отбиты. */
  bito(playerId) {
    this.assertPlaying();
    const idx = this.playerIndex(playerId);
    if (idx !== this.attackerIdx) fail('Сказать «Бито» может только атакующий');
    if (this.table.length === 0) fail('Стол пуст');
    if (this.unbeatenPairs().length > 0) fail('Есть неотбитые карты — «Бито» невозможно');

    const player = this.players[idx];
    this.lastAction = { seq: this.nextSeq(), type: 'bito', playerId, cardId: null };
    this.log(`${player.name}: «Бито»`);
    this.endCon(false);
  }

  /** Отказ от подкидывания в текущем кону. */
  pass(playerId) {
    this.assertPlaying();
    const idx = this.playerIndex(playerId);
    if (idx === this.defenderIdx) fail('Защищающийся не подкидывает');
    if (this.phase !== 'throwIn' || this.turnIdx !== idx) fail('Сейчас не ваш ход');

    this.declined.add(this.players[idx].id);
    this.lastAction = { seq: this.nextSeq(), type: 'pass', playerId, cardId: null };
    this.log(`${this.players[idx].name}: больше не подкидываю`);
    this.advanceTurn(idx);
  }

  // ─────────────────────── завершение кона ───────────────────────

  endCon(took) {
    const defender = this.players[this.defenderIdx];
    const attacker = this.players[this.attackerIdx];

    const tableCards = [];
    for (const pair of this.table) {
      tableCards.push(pair.attack);
      if (pair.defense) tableCards.push(pair.defense);
    }

    if (took) {
      defender.hand.push(...tableCards);
    } else {
      this.discard.push(...tableCards);
    }

    // Добор: сначала первый ходивший, затем подкидывавшие по очереди, последним — защищавшийся.
    const refillOrder = [];
    const pushUnique = (index) => {
      if (index >= 0 && !refillOrder.includes(index)) refillOrder.push(index);
    };
    pushUnique(this.attackerIdx);
    for (const index of this.thrownIn) pushUnique(index);
    pushUnique(this.defenderIdx);

    this.table = [];
    this.declined.clear();
    this.refill(refillOrder);
    this.markOutPlayers();

    let nextAttackerIdx;
    if (took) {
      nextAttackerIdx = this.nextActive(this.defenderIdx);
    } else if (defender.out) {
      nextAttackerIdx = this.nextActive(this.defenderIdx);
    } else {
      nextAttackerIdx = this.defenderIdx;
    }

    this.conNumber += 1;

    if (this.isGameOver()) {
      this.finish();
      return;
    }

    if (nextAttackerIdx === -1 || this.players[nextAttackerIdx].out) {
      nextAttackerIdx = this.players.findIndex((player) => !player.out);
    }

    this.startCon(nextAttackerIdx);
    this.log(`Ход переходит к ${this.players[nextAttackerIdx].name}`);
  }

  refill(order) {
    for (const index of order) {
      const player = this.players[index];
      if (!player || player.out) continue;
      while (player.hand.length < HAND_SIZE && this.deck.length > 0) {
        player.hand.push(this.deck.shift());
      }
      sortHand(player.hand, this.trumpSuit);
    }
  }

  markOutPlayers() {
    if (this.deck.length > 0) return;
    let changed = true;
    while (changed) {
      changed = false;
      for (const player of this.players) {
        if (player.out) continue;
        if (player.hand.length > 0) continue;
        player.out = true;
        player.place = this.winners.length + 1;
        this.winners.push(player.id);
        this.log(`${player.name} выходит из игры`);
        changed = true;
      }
    }
  }

  isGameOver() {
    return this.players.filter((player) => !player.out).length <= 1;
  }

  finish() {
    this.finished = true;
    this.phase = 'finished';
    this.turnIdx = -1;
    const active = this.players.filter((player) => !player.out);

    if (active.length === 1) {
      const loser = active[0];
      loser.place = this.players.length;
      this.durakId = loser.id;
      this.log(`${loser.name} — дурак!`);
    } else {
      this.durakId = null;
      this.log('Игра окончена — дурака нет');
    }

    this.finishedAt = Date.now();
    this.lastAction = { seq: this.nextSeq(), type: 'finish', playerId: null, cardId: null };
  }

  // ─────────────────────── состояние для клиента ───────────────────────

  legalActionsFor(idx) {
    const empty = {
      canAttack: [],
      canTransfer: [],
      beat: [],
      canTake: false,
      canBito: false,
      canPass: false,
    };
    if (idx < 0 || this.finished) return empty;
    const player = this.players[idx];
    if (!player || player.out) return empty;

    const result = {
      canAttack: [],
      canTransfer: [],
      beat: [],
      canTake: false,
      canBito: false,
      canPass: false,
    };

    const isMyAttackTurn = this.turnIdx === idx && (this.phase === 'attack' || this.phase === 'throwIn');
    const canAddMore = this.table.length < this.tableLimit();

    if (isMyAttackTurn && idx !== this.defenderIdx && canAddMore) {
      if (this.table.length === 0) {
        if (idx === this.attackerIdx) {
          result.canAttack = player.hand.map((card) => card.id);
        }
      } else {
        const ranks = this.ranksOnTable();
        result.canAttack = player.hand
          .filter((card) => ranks.has(rankKey(card)))
          .map((card) => card.id);
      }
    }

    if (this.phase === 'throwIn' && this.turnIdx === idx && idx !== this.defenderIdx) {
      result.canPass = true;
    }

    if (idx === this.defenderIdx) {
      if (this.table.length > 0) result.canTake = true;

      if (this.phase === 'defend' && this.turnIdx === idx) {
        for (const pair of this.table) {
          if (pair.defense) continue;
          const cardIds = player.hand
            .filter((card) => beats(card, pair.attack, this.trumpSuit))
            .map((card) => card.id);
          result.beat.push({ attackId: pair.attack.id, cardIds });
        }

        if (this.mode === MODES.TRANSFER && !this.table.some((pair) => pair.defense)) {
          const nextDefenderIdx = this.nextActive(idx);
          const nextOk = nextDefenderIdx !== -1
            && nextDefenderIdx !== this.attackerIdx
            && this.players[nextDefenderIdx].hand.length >= this.table.length + 1;
          if (nextOk) {
            const ranks = this.ranksOnTable();
            result.canTransfer = player.hand
              .filter((card) => ranks.has(rankKey(card)))
              .map((card) => card.id);
          }
        }
      }
    }

    if (idx === this.attackerIdx && this.table.length > 0 && this.unbeatenPairs().length === 0) {
      result.canBito = true;
    }

    return result;
  }

  stateFor(viewerId) {
    const viewerIdx = viewerId ? this.players.findIndex((player) => player.id === viewerId) : -1;
    const revealAll = this.finished;

    const players = this.players.map((player) => ({
      id: player.id,
      name: player.name,
      seat: player.seat,
      handCount: player.hand.length,
      out: player.out,
      place: player.place,
      isAttacker: player.seat === this.attackerIdx,
      isDefender: player.seat === this.defenderIdx,
      isTurn: player.seat === this.turnIdx && !this.finished,
      declined: this.declined.has(player.id),
      hand: revealAll || player.seat === viewerIdx
        ? player.hand.map(cardToJSON)
        : null,
    }));

    return {
      mode: this.mode,
      modeLabel: this.modeLabel,
      phase: this.phase,
      finished: this.finished,
      durakId: this.durakId,
      winners: this.winners.slice(),
      seq: this.seq,
      you: viewerIdx,
      players,
      table: this.table.map((pair) => ({
        attack: cardToJSON(pair.attack),
        defense: cardToJSON(pair.defense),
      })),
      deckCount: this.deck.length,
      discardCount: this.discard.length,
      trumpSuit: this.trumpSuit,
      trumpCard: cardToJSON(this.visibleTrumpCard()),
      tableLimit: this.tableLimit(),
      conNumber: this.conNumber,
      attackerId: this.attackerIdx >= 0 ? this.players[this.attackerIdx].id : null,
      defenderId: this.defenderIdx >= 0 ? this.players[this.defenderIdx].id : null,
      turnPlayerId: this.turnIdx >= 0 ? this.players[this.turnIdx].id : null,
      actions: this.legalActionsFor(viewerIdx),
      lastAction: this.lastAction,
      log: this.events.slice(-30),
      startedAt: this.startedAt,
    };
  }
}

module.exports = { Game, GameError };
