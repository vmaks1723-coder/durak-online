'use strict';

const { SUITS, RANKS } = require('./constants');

const PLAYED_SUITS = [SUITS.SPADES, SUITS.CLUBS, SUITS.DIAMONDS, SUITS.HEARTS];

const RANK_LABELS = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
  [RANKS.JOKER_BLACK]: 'JK',
  [RANKS.JOKER_RED]: 'JK',
};

const SUIT_SYMBOLS = {
  [SUITS.SPADES]: '♠',
  [SUITS.CLUBS]: '♣',
  [SUITS.DIAMONDS]: '♦',
  [SUITS.HEARTS]: '♥',
  [SUITS.JOKER]: '★',
};

const SUIT_NAMES = {
  [SUITS.SPADES]: 'пики',
  [SUITS.CLUBS]: 'трефы',
  [SUITS.DIAMONDS]: 'бубны',
  [SUITS.HEARTS]: 'черви',
};

const RED_SUITS = new Set([SUITS.DIAMONDS, SUITS.HEARTS]);

const SUIT_SORT_ORDER = {
  [SUITS.SPADES]: 0,
  [SUITS.CLUBS]: 1,
  [SUITS.DIAMONDS]: 2,
  [SUITS.HEARTS]: 3,
};

function createDeck() {
  const deck = [];
  for (const suit of PLAYED_SUITS) {
    for (let rank = 2; rank <= 14; rank += 1) {
      deck.push({ id: `${suit}${rank}`, rank, suit });
    }
  }
  deck.push({ id: `J${RANKS.JOKER_BLACK}`, rank: RANKS.JOKER_BLACK, suit: SUITS.JOKER, color: 'black' });
  deck.push({ id: `J${RANKS.JOKER_RED}`, rank: RANKS.JOKER_RED, suit: SUITS.JOKER, color: 'red' });
  return deck;
}

function shuffle(items, rng = Math.random) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function isJoker(card) {
  return Boolean(card) && card.suit === SUITS.JOKER;
}

function isRed(card) {
  if (isJoker(card)) return card.color === 'red';
  return RED_SUITS.has(card.suit);
}

function cardStrength(card) {
  return card.rank;
}

function rankKey(card) {
  return isJoker(card) ? 'JOKER' : String(card.rank);
}

function rankLabel(card) {
  return RANK_LABELS[card.rank] || String(card.rank);
}

function suitSymbol(card) {
  return SUIT_SYMBOLS[card.suit] || '';
}

function cardName(card) {
  if (isJoker(card)) return card.color === 'red' ? 'Красный джокер' : 'Чёрный джокер';
  return `${rankLabel(card)}${suitSymbol(card)}`;
}

function beats(candidate, target, trumpSuit) {
  if (!candidate || !target) return false;
  const candidateJoker = isJoker(candidate);
  const targetJoker = isJoker(target);

  if (candidateJoker) {
    if (targetJoker) return candidate.rank > target.rank;
    return true;
  }
  if (targetJoker) return false;

  if (candidate.suit === target.suit) {
    return candidate.rank > target.rank;
  }
  if (candidate.suit === trumpSuit) {
    return true;
  }
  return false;
}

function sortHand(hand, trumpSuit) {
  hand.sort((a, b) => {
    const groupA = isJoker(a) ? 5 : (a.suit === trumpSuit ? 4 : SUIT_SORT_ORDER[a.suit]);
    const groupB = isJoker(b) ? 5 : (b.suit === trumpSuit ? 4 : SUIT_SORT_ORDER[b.suit]);
    if (groupA !== groupB) return groupA - groupB;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.id.localeCompare(b.id);
  });
  return hand;
}

function cardToJSON(card) {
  if (!card) return null;
  return {
    id: card.id,
    rank: card.rank,
    suit: card.suit,
    color: isRed(card) ? 'red' : 'black',
    label: rankLabel(card),
    symbol: suitSymbol(card),
  };
}

module.exports = {
  PLAYED_SUITS,
  RANK_LABELS,
  SUIT_SYMBOLS,
  SUIT_NAMES,
  createDeck,
  shuffle,
  isJoker,
  isRed,
  cardStrength,
  rankKey,
  rankLabel,
  suitSymbol,
  cardName,
  beats,
  sortHand,
  cardToJSON,
};
