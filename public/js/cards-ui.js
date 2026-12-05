/* =========================================================================
   cards-ui.js — построение DOM-элементов карт (лицо и рубашка).
   Глобальный объект: window.CardsUI
     CardsUI.create(cardJSON, opts) -> HTMLElement
     CardsUI.back(opts) -> HTMLElement
   cardJSON: { id, rank, suit, color:'red'|'black', label, symbol }
   ========================================================================= */
(function () {
  'use strict';

  // Раскладка «пипсов» (мастей) для числовых карт в процентах.
  const PIP_LAYOUTS = {
    2: [[50, 27], [50, 73]],
    3: [[50, 24], [50, 50], [50, 76]],
    4: [[32, 27], [68, 27], [32, 73], [68, 73]],
    5: [[32, 27], [68, 27], [50, 50], [32, 73], [68, 73]],
    6: [[32, 24], [68, 24], [32, 50], [68, 50], [32, 76], [68, 76]],
    7: [[32, 24], [68, 24], [50, 37], [32, 50], [68, 50], [32, 76], [68, 76]],
    8: [[32, 24], [68, 24], [50, 37], [32, 50], [68, 50], [50, 63], [32, 76], [68, 76]],
    9: [[32, 22], [68, 22], [32, 40], [68, 40], [50, 50], [32, 60], [68, 60], [32, 78], [68, 78]],
    10: [[32, 22], [68, 22], [50, 31], [32, 40], [68, 40], [32, 60], [68, 60], [50, 69], [32, 78], [68, 78]],
  };

  const FACE_RANKS = new Set([11, 12, 13, 14]);

  function isJoker(card) {
    return Boolean(card) && card.suit === 'J';
  }

  function el(tag, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function buildCorner(card) {
    const corner = el('span', 'card__corner');
    const rank = el('b');
    rank.textContent = card.label;
    const suit = el('i');
    suit.textContent = card.symbol;
    corner.appendChild(rank);
    corner.appendChild(suit);
    return corner;
  }

  function buildCenter(card) {
    if (isJoker(card)) {
      const pip = el('span', 'card__pip');
      const star = el('span');
      star.textContent = '★';
      const word = el('span', 'card__joker-word');
      word.textContent = 'JOKER';
      pip.appendChild(star);
      pip.appendChild(word);
      return pip;
    }

    if (card.rank <= 10) {
      const layout = PIP_LAYOUTS[card.rank] || [];
      const pips = el('span', 'card__pips');
      for (const [x, y] of layout) {
        const s = el('span');
        s.textContent = card.symbol;
        s.style.position = 'absolute';
        s.style.left = x + '%';
        s.style.top = y + '%';
        s.style.transform = 'translate(-50%, -50%)';
        // Нижние пипсы переворачиваем — как на настоящих картах.
        if (y > 50) s.style.transform = 'translate(-50%, -50%) rotate(180deg)';
        pips.appendChild(s);
      }
      return pips;
    }

    // Туз и фигуры — крупный центральный символ.
    const pip = el('span', 'card__pip');
    pip.textContent = card.symbol;
    return pip;
  }

  /**
   * Создать карту.
   * @param {object} card
   * @param {object} [opts] {className, animate:'deal'|'play', playable, selected, dim, onClick}
   */
  function create(card, opts) {
    const options = opts || {};
    const classes = ['card'];
    classes.push(card.color === 'red' ? 'card--red' : 'card--black');
    if (isJoker(card)) classes.push('card--joker');
    if (options.className) classes.push(options.className);
    if (options.animate === 'deal') classes.push('card--deal');
    if (options.animate === 'play') classes.push('card--play');
    if (options.playable) classes.push('is-playable');
    if (options.selected) classes.push('is-selected');
    if (options.dim) classes.push('is-dim');

    const node = el('div', classes.join(' '));
    node.dataset.id = card.id;

    const face = el('div', 'card__face');
    const tl = buildCorner(card);
    tl.classList.add('card__corner--tl');
    const br = buildCorner(card);
    br.classList.add('card__corner--br');
    face.appendChild(tl);
    face.appendChild(br);
    face.appendChild(buildCenter(card));
    node.appendChild(face);

    if (typeof options.onClick === 'function') {
      node.addEventListener('click', options.onClick);
    }
    return node;
  }

  /** Рубашка карты. */
  function back(opts) {
    const options = opts || {};
    const classes = ['card', 'card--back'];
    if (options.className) classes.push(options.className);
    if (options.animate === 'deal') classes.push('card--deal');
    const node = el('div', classes.join(' '));
    const face = el('div', 'card__face');
    node.appendChild(face);
    return node;
  }

  window.CardsUI = { create, back, isJoker, PIP_LAYOUTS };
})();