/** Efectos de sonido sintetizados (sin archivos) y vibración. Se pueden silenciar. */
let ctx = null;
let effects = null;
let speaking = false;
let muted = (() => { try { return localStorage.getItem('bn.muted') === '1'; } catch { return false; } })();

function setEffectGain() {
  if (!effects) return;
  const t = ctx.currentTime;
  effects.gain.cancelScheduledValues(t);
  if (muted) effects.gain.setValueAtTime(0, t);
  else effects.gain.setTargetAtTime(speaking ? 0.45 : 1, t, 0.06);
}

function tone(freq, start, dur, type = 'sine', gain = 0.06) {
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(effects);
  osc.onended = () => { osc.disconnect(); g.disconnect(); };
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

const SOUNDS = {
  miss: () => { tone(220, 0, 0.18, 'sine', 0.05); },
  hit: () => { tone(160, 0, 0.12, 'sawtooth', 0.07); tone(90, 0.05, 0.2, 'square', 0.05); },
  sunk: () => { tone(140, 0, 0.15, 'sawtooth', 0.08); tone(100, 0.12, 0.2, 'sawtooth', 0.08); tone(60, 0.28, 0.4, 'square', 0.07); },
  turn: () => { tone(660, 0, 0.08, 'triangle', 0.05); tone(880, 0.09, 0.1, 'triangle', 0.05); },
  win: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.2, 'triangle', 0.06)); },
  lose: () => { [392, 330, 262].forEach((f, i) => tone(f, i * 0.16, 0.25, 'sine', 0.06)); },
};
const VIBRATE = { hit: 40, sunk: [60, 40, 90], turn: 25 };

export const sound = {
  get muted() { return muted; },
  context({ allowAutoplay = false } = {}) {
    if (ctx) return ctx;
    const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioContext || (!allowAutoplay && globalThis.navigator?.userActivation?.hasBeenActive === false)) return null;
    try {
      ctx = new AudioContext();
      effects = ctx.createGain();
      effects.gain.value = muted ? 0 : speaking ? 0.45 : 1;
      effects.connect(ctx.destination);
    } catch { ctx = effects = null; }
    return ctx;
  },
  async unlock() {
    if (muted || globalThis.document?.hidden) return;
    const audio = this.context();
    if (audio && audio.state !== 'running') await audio.resume().catch(() => {});
  },
  duck(on) { speaking = on; setEffectGain(); },
  toggle() {
    muted = !muted;
    try { localStorage.setItem('bn.muted', muted ? '1' : '0'); } catch { /* sin almacenamiento */ }
    setEffectGain();
    return muted;
  },
  play(name) {
    if (muted || globalThis.document?.hidden) return;
    if (VIBRATE[name]) globalThis.navigator?.vibrate?.(VIBRATE[name]);
    const audio = this.context();
    if (audio?.state === 'running') SOUNDS[name]?.();
    else this.unlock(); // Los efectos de una acción pasada no se encolan mientras el audio está bloqueado.
  },
};
