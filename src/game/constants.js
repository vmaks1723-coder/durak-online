'use strict';

/** Размер руки, до которого добираются карты. */
const HAND_SIZE = 6;

/** Максимум карт на столе за кон (обычный кон). */
const TABLE_LIMIT = 6;

/** Максимум карт на столе в первом кону игры («первый отбой»). */
const FIRST_CON_LIMIT = 5;

/** Режимы игры. */
const MODES = {
  CLASSIC: 'classic',
  TRANSFER: 'transfer',
};

const MODE_LABELS = {
  [MODES.CLASSIC]: 'Подкидной',
  [MODES.TRANSFER]: 'Переводной',
};

/** Масти. 'J' — джокер. */
const SUITS = {
  SPADES: 'S',
  CLUBS: 'C',
  DIAMONDS: 'D',
  HEARTS: 'H',
  JOKER: 'J',
};

/** Достоинства: 2..14 (A = 14), 15 — чёрный джокер, 16 — красный джокер. */
const RANKS = {
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
  SIX: 6,
  SEVEN: 7,
  EIGHT: 8,
  NINE: 9,
  TEN: 10,
  JACK: 11,
  QUEEN: 12,
  KING: 13,
  ACE: 14,
  JOKER_BLACK: 15,
  JOKER_RED: 16,
};

/** Минимум/максимум игроков в комнате. */
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 4;

/** Длина кода комнаты. */
const ROOM_CODE_LENGTH = 4;

/** Алфавит кода комнаты (без похожих символов: 0/O, 1/I/L). */
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

module.exports = {
  HAND_SIZE,
  TABLE_LIMIT,
  FIRST_CON_LIMIT,
  MODES,
  MODE_LABELS,
  SUITS,
  RANKS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  ROOM_CODE_LENGTH,
  ROOM_CODE_ALPHABET,
};
