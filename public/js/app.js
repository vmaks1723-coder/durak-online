/* =========================================================================
   app.js — клиентская логика: подключение Socket.io, экраны (главная,
   лобби, игра), отрисовка состояния, действия игрока, звук и анимации.
   Сервер — единственный источник истины; клиент только отображает.
   ========================================================================= */
(function () {
  'use strict';

  const socket = io();
  const $ = (id) => document.getElementById(id);

  const SESSION_KEY = 'durak:session';
  const NAME_KEY = 'durak:name';

  const state = {
    screen: 'home',
    data: null,
    renderedSeq: -1,
    renderedStartedAt: 0,
    finishedShownAt: 0,
    soundOn: window.sfx.isEnabled(),
    session: loadSession(),
    lastTick: 0,
  };

  // ─────────────────────────── утилиты ───────────────────────────

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    try {
      if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  function loadName() {
    try {
      return localStorage.getItem(NAME_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function saveName(name) {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch (e) {
      /* ignore */
    }
  }

  let toastTimer = null;
  function showToast(message, isError) {
    const toast = $('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle('is-error', Boolean(isError));
    toast.hidden = false;
    // перезапуск анимации
    void toast.offsetWidth;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('is-visible');
      setTimeout(() => {
        toast.hidden = true;
      }, 260);
    }, 2600);
  }

  /** Отправить событие с подтверждением; показать ошибку сервера.
   *  События без данных (game:start, game:take, …) сервер ждёт как (ack),
   *  поэтому payload не передаём, чтобы ack оказался первым аргументом. */
  function call(event, payload) {
    return new Promise((resolve) => {
      const ack = (result) => {
        if (result && result.ok === false) {
          showToast(result.error || 'Не удалось выполнить действие', true);
          if (window.sfx) window.sfx.play('lose');
        }
        resolve(result || {});
      };
      if (payload === undefined || payload === null) socket.emit(event, ack);
      else socket.emit(event, payload, ack);
    });
  }

  function setScreen(name) {
    if (state.screen === name) return;
    state.screen = name;
    $('screen-home').hidden = name !== 'home';
    $('screen-lobby').hidden = name !== 'lobby';
    $('screen-game').hidden = name !== 'game';
  }

  function myPlayer(st) {
    if (!st || st.you == null || st.you < 0) return null;
    return st.players[st.you] || null;
  }

  // ─────────────────────────── Socket.io ───────────────────────────

  socket.on('connect', () => {
    // Переподключение: если есть сохранённая сессия — пробуем вернуться.
    if (state.session && state.screen === 'home') {
      call('room:join', {
        code: state.session.code,
        playerId: state.session.playerId,
        name: state.session.name,
      });
    }
  });

  socket.on('disconnect', (reason) => {
    if (reason === 'io server disconnect') return;
    showToast('Соединение потеряно. Переподключаемся…', true);
  });

  socket.on('connect_error', () => {
    showToast('Нет связи с сервером', true);
  });

  socket.on('state', (data) => {
    state.data = data;
    if (data.kind === 'game') {
      setScreen('game');
      renderGame(data);
    } else {
      setScreen('lobby');
      renderLobby(data.room);
    }
  });

  socket.on('notice', (notice) => {
    if (!notice) return;
    showToast(notice.message || '', notice.type === 'error');
  });

  // ─────────────────────────── Главный экран ───────────────────────────

  function initHome() {
    const nameInput = $('input-name');
    nameInput.value = loadName();

    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (roomParam) {
      $('input-code').value = roomParam;
      setTimeout(() => nameInput.focus(), 60);
    }

    $('form-create').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim() || 'Игрок';
      saveName(name);
      const mode = document.querySelector('input[name="mode"]:checked').value;
      const maxPlayers = Number(document.querySelector('input[name="maxPlayers"]:checked').value);
      if (window.sfx) window.sfx.play('click');
      const ack = await call('room:create', { name, mode, maxPlayers });
      if (ack && ack.ok) {
        saveSession({ code: ack.code, playerId: ack.playerId, name: ack.name });
      }
    });

    $('form-join').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim() || 'Игрок';
      saveName(name);
      const code = $('input-code').value;
      if (code.length < 4) {
        showToast('Введите 4-значный код комнаты', true);
        return;
      }
      if (window.sfx) window.sfx.play('click');
      const ack = await call('room:join', { code, name });
      if (ack && ack.ok) {
        saveSession({ code: ack.code, playerId: ack.playerId, name: ack.name });
      }
    });

    $('btn-rules').addEventListener('click', () => openModal('modal-rules'));
    $('btn-rules-close').addEventListener('click', () => closeModal('modal-rules'));
  }

  // ─────────────────────────── Лобби ───────────────────────────

  function inviteLink(code) {
    return `${window.location.origin}${window.location.pathname}?room=${code}`;
  }

  function renderLobby(room) {
    if (!room) return;
    const me = state.session ? state.session.playerId : null;
    const isHost = room.hostId === me;

    $('lobby-code').textContent = room.code;
    $('lobby-mode').textContent = room.modeLabel;
    $('lobby-seats').textContent = `${room.players.length} / ${room.maxPlayers}`;
    $('hud-code').textContent = room.code;

    const list = $('lobby-players');
    list.innerHTML = '';
    for (const player of room.players) {
      list.appendChild(playerRow(player, me));
    }
    for (let i = room.players.length; i < room.maxPlayers; i += 1) {
      const empty = document.createElement('li');
      empty.className = 'player-row is-empty';
      empty.textContent = 'свободное место';
      list.appendChild(empty);
    }

    const link = inviteLink(room.code);
    $('lobby-link').value = link;

    const startBtn = $('btn-start');
    const enough = room.players.filter((p) => p.connected).length >= room.minPlayers;
    startBtn.disabled = !isHost || !enough;
    startBtn.textContent = isHost ? 'Начать игру' : 'Ждём создателя…';

    let hint;
    if (isHost) {
      hint = enough ? 'Все на месте — можно начинать!' : `Ждём игроков (нужно ${room.minPlayers})…`;
    } else {
      hint = 'Ожидаем, пока создатель начнёт игру';
    }
    $('lobby-hint').textContent = hint;

    updateSoundButtons();
  }

  function playerRow(player, me) {
    const li = document.createElement('li');
    li.className = 'player-row' + (player.connected ? '' : ' is-off');

    const avatar = document.createElement('span');
    avatar.className = 'player-row__avatar';
    avatar.textContent = (player.name || '?').charAt(0);

    const name = document.createElement('span');
    name.className = 'player-row__name';
    name.appendChild(document.createTextNode(player.name));
    if (player.isHost) {
      const em = document.createElement('em');
      em.textContent = 'создатель';
      name.appendChild(em);
    } else if (player.id === me) {
      const em = document.createElement('em');
      em.textContent = 'это вы';
      name.appendChild(em);
    }

    const tag = document.createElement('span');
    tag.className = 'player-row__tag';
    const dot = document.createElement('span');
    dot.className = 'player-row__dot';
    tag.appendChild(dot);
    tag.appendChild(document.createTextNode(player.connected ? 'в сети' : 'отошёл'));

    li.appendChild(avatar);
    li.appendChild(name);
    li.appendChild(tag);
    return li;
  }

  // ─────────────────────────── Игра ───────────────────────────

  function roleText(player) {
    if (player.out) return 'вышел';
    if (player.isAttacker) return 'атакует';
    if (player.isDefender) return 'защищается';
    return '';
  }

  function renderGame(data) {
    const st = data.game;
    const room = data.room;
    const me = myPlayer(st);
    const meId = me ? me.id : null;

    $('hud-code').textContent = room.code;
    $('hud-mode').textContent = `${st.modeLabel} · кон ${st.conNumber + 1}`;

    handleProgress(st);

    renderOpponents(st, meId);
    renderStatus(st, me, meId);
    renderDeck(st);
    renderTable(st);
    renderHand(st, me);
    renderActions(st, me);
    renderSeat(me, st);
    renderLog(st);

    if (st.finished && st.startedAt !== state.finishedShownAt) {
      state.finishedShownAt = st.startedAt;
      showResult(st, me, room);
    }

    updateSoundButtons();
  }

  /** Звук и анимация нового действия. */
  function handleProgress(st) {
    if (st.startedAt !== state.renderedStartedAt) {
      state.renderedStartedAt = st.startedAt;
      state.renderedSeq = -1;
      if (window.sfx) window.sfx.play('shuffle');
    }

    const la = st.lastAction;
    if (la && la.seq !== state.renderedSeq) {
      const first = state.renderedSeq === -1;
      state.renderedSeq = la.seq;
      if (first) return; // раздача уже озвучена
      switch (la.type) {
        case 'attack':
        case 'throwIn':
        case 'transfer':
          if (window.sfx) window.sfx.play('card');
          break;
        case 'beat':
          if (window.sfx) window.sfx.play('beat');
          break;
        case 'take':
          if (window.sfx) window.sfx.play('take');
          break;
        case 'bito':
          if (window.sfx) window.sfx.play('deal');
          break;
        default:
          break;
      }
    }
  }

  function renderOpponents(st, meId) {
    const box = $('opponents');
    box.innerHTML = '';
    for (const player of st.players) {
      if (player.id === meId) continue;
      box.appendChild(opponentPod(player));
    }
  }

  function opponentPod(player) {
    const pod = document.createElement('div');
    pod.className = 'opponent';
    if (player.isTurn) pod.classList.add('is-turn');
    if (player.out) pod.classList.add('is-out');
    if (player.isAttacker) pod.classList.add('is-attacker');
    if (player.isDefender) pod.classList.add('is-defender');

    const avatar = document.createElement('div');
    avatar.className = 'opponent__avatar';
    avatar.appendChild(document.createTextNode((player.name || '?').charAt(0)));
    const count = document.createElement('span');
    count.className = 'opponent__count';
    count.textContent = String(player.handCount);
    avatar.appendChild(count);

    const name = document.createElement('div');
    name.className = 'opponent__name';
    name.textContent = player.name;

    const role = document.createElement('div');
    role.className = 'opponent__role';
    role.textContent = player.isTurn ? 'думает…' : roleText(player);

    pod.appendChild(avatar);
    pod.appendChild(name);
    pod.appendChild(role);

    if (!player.out && player.handCount > 0) {
      const mini = document.createElement('div');
      mini.className = 'opponent__mini';
      const shown = Math.min(player.handCount, 5);
      for (let i = 0; i < shown; i += 1) {
        mini.appendChild(window.CardsUI.back());
      }
      pod.appendChild(mini);
    }
    return pod;
  }

  function renderStatus(st, me, meId) {
    const line = $('status-line');
    if (st.finished) {
      line.textContent = 'Партия окончена';
      return;
    }
    const turn = st.players.find((p) => p.id === st.turnPlayerId);
    const isMyTurn = turn && turn.id === meId;
    if (isMyTurn) {
      if (st.phase === 'defend') {
        line.textContent = 'Ваш ход — отбивайтесь, переводите или берите';
      } else if (st.table.length === 0) {
        line.textContent = 'Ваш ход — ходите картой';
      } else {
        line.textContent = 'Ваш ход — подкидывайте карту того же достоинства';
      }
    } else if (turn) {
      const role = turn.isDefender ? 'отбивается' : 'ходит';
      line.textContent = `${turn.name} ${role}…`;
    } else {
      line.textContent = '…';
    }
  }

  function renderDeck(st) {
    const zone = $('deck-zone');
    zone.innerHTML = '';
    if (st.deckCount > 0) {
      const stack = document.createElement('div');
      stack.className = 'deck-zone__stack';
      stack.appendChild(window.CardsUI.back());
      stack.appendChild(window.CardsUI.back());
      zone.appendChild(stack);

      if (st.trumpCard) {
        const trump = window.CardsUI.create(st.trumpCard, { className: 'deck-zone__trump' });
        zone.appendChild(trump);
      }
      const label = document.createElement('div');
      label.className = 'deck-zone__label';
      label.textContent = `${st.deckCount} в колоде`;
      zone.appendChild(label);
    } else {
      const empty = document.createElement('div');
      empty.className = 'deck-zone__empty';
      empty.textContent = 'Колода пуста';
      zone.appendChild(empty);
    }
  }

  function animateId(st) {
    const la = st.lastAction;
    if (!la || state.renderedSeq !== la.seq) return null;
    if (['attack', 'throwIn', 'beat', 'transfer'].includes(la.type)) return la.cardId;
    return null;
  }

  function renderTable(st) {
    const box = $('table-cards');
    box.innerHTML = '';
    const animId = animateId(st);
    st.table.forEach((pair, index) => {
      const wrap = document.createElement('div');
      wrap.className = 'table-pair' + (pair.defense ? ' is-beaten' : '');

      const attack = window.CardsUI.create(pair.attack, {
        animate: pair.attack.id === animId ? 'play' : null,
      });
      wrap.appendChild(attack);

      if (pair.defense) {
        const defense = window.CardsUI.create(pair.defense, {
          className: 'card--defense',
          animate: pair.defense.id === animId ? 'play' : null,
        });
        wrap.appendChild(defense);
      }
      // лёгкий разброс, чтобы стол не выглядел сеткой
      wrap.style.transform = `rotate(${(index % 2 === 0 ? -1 : 1) * (1 + (index % 3))}deg)`;
      box.appendChild(wrap);
    });
  }

  function playableSet(st) {
    const a = st.actions;
    const set = new Set();
    for (const id of a.canAttack) set.add(id);
    for (const id of a.canTransfer) set.add(id);
    for (const entry of a.beat) {
      for (const id of entry.cardIds) set.add(id);
    }
    return set;
  }

  function renderHand(st, me) {
    const box = $('my-hand');
    box.innerHTML = '';
    if (!me || !me.hand) return;
    const playable = playableSet(st);
    const isNew = st.startedAt === state.renderedStartedAt;
    for (const card of me.hand) {
      const canPlay = playable.has(card.id);
      const node = window.CardsUI.create(card, {
        className: 'card--hand',
        playable: canPlay,
        dim: !canPlay,
        animate: isNew && state.renderedSeq === -1 ? 'deal' : null,
        onClick: () => onCardClick(card.id),
      });
      box.appendChild(node);
    }
  }

  function onCardClick(cardId) {
    const st = state.data && state.data.game;
    if (!st) return;
    const a = st.actions;

    if (a.canTransfer.includes(cardId)) {
      if (window.sfx) window.sfx.play('card');
      call('game:transfer', { cardId });
      return;
    }
    if (a.canAttack.includes(cardId)) {
      if (window.sfx) window.sfx.play('card');
      call('game:attack', { cardId });
      return;
    }
    const beatEntry = a.beat.find((entry) => entry.cardIds.includes(cardId));
    if (beatEntry) {
      if (window.sfx) window.sfx.play('beat');
      call('game:beat', { attackId: beatEntry.attackId, cardId });
      return;
    }
    // Клик по недоступной карте — мягкий сигнал.
    showToast('Сейчас этой картой ходить нельзя', true);
  }

  function renderActions(st, me) {
    const box = $('actions');
    box.innerHTML = '';
    if (st.finished) return;
    const a = st.actions;

    if (a.canBito) box.appendChild(actionBtn('Бито', 'btn--primary', () => call('game:bito')));
    if (a.canTake) box.appendChild(actionBtn('Беру', 'btn--danger', () => call('game:take')));
    if (a.canPass) box.appendChild(actionBtn('Пас', 'btn--ghost', () => call('game:pass')));
  }

  function actionBtn(label, style, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ' + style;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      if (window.sfx) window.sfx.play('click');
      onClick();
    });
    return btn;
  }

  function renderSeat(me, st) {
    const box = $('my-seat');
    box.innerHTML = '';
    if (!me) return;
    box.appendChild(document.createTextNode('Вы — '));
    const b = document.createElement('b');
    b.textContent = me.name;
    box.appendChild(b);
    if (me.out) {
      const role = document.createElement('span');
      role.className = 'role';
      role.textContent = me.place ? `место ${me.place}` : 'вышли';
      box.appendChild(role);
      return;
    }
    if (me.isAttacker || me.isDefender) {
      const role = document.createElement('span');
      role.className = 'role ' + (me.isAttacker ? 'role--attacker' : 'role--defender');
      role.textContent = me.isAttacker ? 'атакуете' : 'защищаетесь';
      box.appendChild(role);
    }
  }

  function renderLog(st) {
    const list = $('log-list');
    list.innerHTML = '';
    for (const entry of st.log) {
      const li = document.createElement('li');
      li.textContent = entry.text;
      list.appendChild(li);
    }
    list.scrollTop = list.scrollHeight;
  }

  // ─────────────────────────── Результат ───────────────────────────

  function showResult(st, me, room) {
    const meId = me ? me.id : null;
    const isHost = room.hostId === meId;
    const iAmDurak = st.durakId && st.durakId === meId;

    const title = $('result-title');
    if (iAmDurak) title.textContent = 'Вы — дурак!';
    else if (st.durakId) {
      const durak = st.players.find((p) => p.id === st.durakId);
      title.textContent = `${durak ? durak.name : 'Игрок'} — дурак!`;
    } else title.textContent = 'Ничья — дурака нет';

    const list = $('result-list');
    list.innerHTML = '';
    const ordered = st.players.slice().sort((a, b) => {
      const pa = a.place || 99;
      const pb = b.place || 99;
      return pa - pb;
    });
    for (const player of ordered) {
      const li = document.createElement('li');
      if (player.id === st.durakId) li.classList.add('is-durak');

      const place = document.createElement('span');
      place.className = 'result__place';
      place.textContent = player.place ? String(player.place) : '—';

      const name = document.createElement('span');
      name.className = 'result__name';
      name.textContent = player.name + (player.id === meId ? ' (вы)' : '');

      const badge = document.createElement('span');
      badge.className = 'result__badge';
      if (player.id === st.durakId) badge.textContent = 'дурак';
      else if (player.out) badge.textContent = 'победитель';

      li.appendChild(place);
      li.appendChild(name);
      li.appendChild(badge);
      list.appendChild(li);
    }

    const actions = $('result-actions');
    actions.innerHTML = '';
    if (isHost) {
      actions.appendChild(actionBtn('Сыграть ещё раз', 'btn--primary', () => {
        closeModal('modal-result');
        call('game:rematch');
      }));
      actions.appendChild(actionBtn('Вернуть всех в лобби', 'btn--outline', () => {
        closeModal('modal-result');
        call('game:toLobby');
      }));
    } else {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = 'Создатель может начать новую партию';
      actions.appendChild(hint);
    }

    if (iAmDurak && window.sfx) window.sfx.play('lose');
    else if (window.sfx) window.sfx.play('win');

    openModal('modal-result');
  }

  // ─────────────────────────── Модальные окна / звук ───────────────────────────

  function openModal(id) {
    const modal = $(id);
    if (modal) modal.hidden = false;
  }

  function closeModal(id) {
    const modal = $(id);
    if (modal) modal.hidden = true;
  }

  function updateSoundButtons() {
    const on = state.soundOn;
    for (const id of ['btn-sound', 'btn-lobby-sound']) {
      const btn = $(id);
      if (!btn) continue;
      btn.classList.toggle('is-off', !on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.textContent = on ? '♪' : '♪';
    }
  }

  function initSound() {
    const toggle = () => {
      state.soundOn = window.sfx.toggle();
      updateSoundButtons();
      if (state.soundOn) window.sfx.play('click');
    };
    $('btn-sound').addEventListener('click', toggle);
    $('btn-lobby-sound').addEventListener('click', toggle);
    updateSoundButtons();
  }

  // ─────────────────────────── Навигация ───────────────────────────

  function leaveRoom() {
    call('room:leave');
    saveSession(null);
    state.data = null;
    state.renderedSeq = -1;
    state.renderedStartedAt = 0;
    closeModal('modal-result');
    setScreen('home');
  }

  function initNav() {
    $('btn-lobby-back').addEventListener('click', leaveRoom);
    $('btn-exit').addEventListener('click', () => {
      if (window.confirm('Выйти из комнаты? Партия будет продолжена без вас.')) leaveRoom();
    });

    $('btn-start').addEventListener('click', () => call('game:start'));

    $('btn-copy').addEventListener('click', async () => {
      const input = $('lobby-link');
      try {
        await navigator.clipboard.writeText(input.value);
        showToast('Ссылка скопирована');
      } catch (e) {
        input.select();
        try {
          document.execCommand('copy');
          showToast('Ссылка скопирована');
        } catch (err) {
          showToast('Скопируйте ссылку вручную', true);
        }
      }
    });

    $('btn-log').addEventListener('click', () => {
      $('log-panel').hidden = !$('log-panel').hidden;
    });
    $('btn-log-close').addEventListener('click', () => {
      $('log-panel').hidden = true;
    });
  }

  // ─────────────────────────── Старт ───────────────────────────

  initHome();
  initSound();
  initNav();

  // Если вкладка была скрыта и вернулась — синхронизируемся.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.screen !== 'home' && state.session) {
      call('room:state');
    }
  });
})();