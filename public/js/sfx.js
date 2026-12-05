/* =========================================================================
   sfx.js — лёгкие звуки на Web Audio API без внешних файлов.
   Шелест бумаги при ходе/отбое/доборе и короткие сигналы победы/поражения.
   Глобальный объект: window.sfx  (sfx.play('card'), sfx.toggle()).
   ========================================================================= */
(function () {
  'use strict';

  const STORAGE_KEY = 'durak:sound';
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let enabled = loadEnabled();

  function loadEnabled() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v === null ? true : v === '1';
    } catch (e) {
      return true;
    }
  }

  function saveEnabled() {
    try {
      localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
    } catch (e) {
      /* ignore */
    }
  }

  /** Создать AudioContext по первому действию пользователя. */
  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      noiseBuffer = buildNoise(ctx, 1.2);
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  /** Белый шум — основа «бумажного» шелеста. */
  function buildNoise(audioCtx, seconds) {
    const rate = audioCtx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = audioCtx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /**
   * Шелест: шум через полосовой фильтр с огибающей.
   * @param {object} o {dur, freq, q, gain, type}
   */
  function rustle(o) {
    if (!ensure()) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;

    const band = ctx.createBiquadFilter();
    band.type = o.type || 'bandpass';
    band.frequency.value = o.freq;
    band.Q.value = o.q || 0.9;

    const gain = ctx.createGain();
    const peak = o.gain || 0.5;
    const dur = o.dur || 0.18;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(band);
    band.connect(gain);
    gain.connect(master);
    src.start(now, Math.random() * 0.4, dur + 0.05);
    src.stop(now + dur + 0.06);
  }

  /** Короткий тон. */
  function tone(freq, start, dur, peak, type) {
    if (!ctx) return;
    const now = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak || 0.25, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  const PRESETS = {
    // Выложить карту на стол — короткий чёткий шелест.
    card() {
      rustle({ dur: 0.16, freq: 2600, q: 0.8, gain: 0.5 });
      rustle({ dur: 0.1, freq: 1400, q: 1.2, gain: 0.22 });
    },
    // Добор из колоды — мягче и чуть длиннее.
    deal() {
      rustle({ dur: 0.22, freq: 2000, q: 0.7, gain: 0.4 });
    },
    // Отбивание — ниже и плотнее.
    beat() {
      rustle({ dur: 0.2, freq: 1500, q: 0.9, gain: 0.55 });
      tone(180, 0, 0.08, 0.08, 'triangle');
    },
    // «Беру» — уходящий вниз свист бумаги.
    take() {
      rustle({ dur: 0.34, freq: 1200, q: 0.6, gain: 0.5, type: 'lowpass' });
    },
    // Перетасовка/раздача — серия быстрых шелестов.
    shuffle() {
      for (let i = 0; i < 5; i += 1) {
        setTimeout(() => rustle({ dur: 0.08, freq: 2200 + i * 120, gain: 0.28 }), i * 55);
      }
    },
    // Победа — восходящее арпеджио.
    win() {
      ensure();
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.28, 0.22, 'triangle'));
    },
    // Поражение — нисходящий минор.
    lose() {
      ensure();
      [392, 330, 262].forEach((f, i) => tone(f, i * 0.14, 0.34, 0.22, 'sawtooth'));
    },
    // Клик интерфейса.
    click() {
      tone(660, 0, 0.05, 0.12, 'square');
    },
  };

  function play(name) {
    if (!enabled) return;
    const preset = PRESETS[name];
    if (!preset) return;
    try {
      preset();
    } catch (e) {
      /* звук не критичен */
    }
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    saveEnabled();
    if (enabled) ensure();
    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  function isEnabled() {
    return enabled;
  }

  // Разблокировать звук первым жестом пользователя.
  const unlock = () => {
    ensure();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);

  window.sfx = { play, toggle, setEnabled, isEnabled };
})();