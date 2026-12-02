import { $, add, clear, el } from './dom.js';
import { settings } from './settings.js';
import { onSpeech, speak, speechPending, stopSpeaking } from './voice.js';
import { militaryText } from './military-voice.js';

/**
 * Narración de voz para los hitos del combate. El contexto y la lectura guiada están en la ficha de misión.
 * Los textos vienen del servidor (backend/src/content); aquí solo se decide cuándo mostrarlos.
 */

/**
 * Eventos de narración que ya ocurrieron en esta partida (pura: solo mira el estado que envía el servidor).
 * @param {object} s  estado de la sala
 * @param {'A'|'B'|null} me
 * @returns {string[]} claves en orden de aparición (ver EVENT_KEYS del servidor)
 */
export function eventsReached(s, me) {
  if (!s?.mission || !me || !s.game) return [];
  const g = s.game;
  const enemy = me === 'A' ? 'B' : 'A';
  const mine = g.boards?.[me]?.fleet ?? [];
  const theirs = g.boards?.[enemy]?.fleet ?? [];
  const total = theirs.length;
  const sunk = theirs.filter((u) => u.sunk).length;
  const lost = mine.filter((u) => u.sunk).length;
  const out = [];
  if (s.status === 'battle' || s.status === 'over') out.push('start');
  if ((g.stats?.[me]?.hits ?? 0) >= 1) out.push('firstHit');
  if (sunk >= 1) out.push('firstSunk');
  if (lost >= 1) out.push('firstLoss');
  if (total >= 2 && sunk * 2 >= total && sunk < total) out.push('half');
  if (sunk >= 1 && total - sunk === 1) out.push('last');
  if (s.status === 'over') out.push(g.winner === me ? 'win' : 'lose');
  return out;
}

const CAMPAIGN_PORTRAITS = new Set(['chaco', 'siglo19', 'corso', 'litoral']);

/** Retrato pixel art de seis cuadros. CSS anima la boca mientras se reproduce la voz. */
export class Avatar {
  constructor(node) { this.node = node; }

  setCampaign(id) {
    const available = CAMPAIGN_PORTRAITS.has(id);
    if (this.node && id !== this.campaign) {
      this.node.hidden = !available;
      this.node.style.backgroundImage = available ? `url("img/narrador-${id}.png")` : '';
      this.campaign = id;
    }
    return available;
  }

  setTalking(on) {
    this.node?.classList.toggle('talking', on);
  }
}

/** Datos, resultado histórico y fuentes de una historia, dentro de `box`. Todo se arma sin innerHTML. */
export function renderStoryDetails(box, story) {
  clear(box);
  if (!story) return box;
  add(box,
    el('p', { class: 'story-real' }, story.real),
    story.date ? el('p', { class: 'muted small' }, `${story.date} · ${story.place}`) : null,
    story.facts?.length ? el('ul', { class: 'story-facts' }, story.facts.map((f) => el('li', {}, f))) : null);
  if (story.glossary?.length) {
    add(box, el('h4', {}, 'Glosario'), el('dl', { class: 'story-gloss' }, story.glossary.flatMap((g) => [el('dt', {}, g.term), el('dd', {}, g.def)])));
  }
  if (story.sources?.length) {
    box.append(el('h4', {}, 'Fuentes consultadas'),
      el('ul', { class: 'story-sources' }, story.sources.map((s) => el('li', {},
        s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.title) : s.title))));
  }
  return box;
}

/**
 * Preguntas de comprensión (modo aula). Las respuestas correctas NO están en el navegador: `grade(answers)` las manda al
 * servidor (POST /api/quiz) y recibe `{ correct, total, details:[{ok, right, why}], saved, newAchievements }`.
 * @param {HTMLElement} box
 * @param {{q:string, options:string[]}[]} quiz
 * @param {(answers:number[]) => Promise<object>} grade
 * @param {(result:object) => void} [onDone]
 */
export function renderQuiz(box, quiz, grade, onDone = () => {}) {
  clear(box);
  if (!quiz?.length) return box;
  const answers = quiz.map(() => null);
  const check = el('button', { type: 'button', class: 'btn small primary', disabled: true }, 'Comprobar');
  const result = el('p', { class: 'quiz-result', role: 'status' });
  quiz.forEach((q, i) => {
    const name = `quiz-${i}-${Math.random().toString(36).slice(2, 7)}`;
    box.append(el('fieldset', { class: 'quiz-q' },
      el('legend', {}, q.q),
      q.options.map((opt, k) => el('label', { class: 'quiz-opt' },
        el('input', { type: 'radio', name, value: String(k), onchange: () => { answers[i] = k; check.disabled = answers.some((a) => a === null); } }),
        el('span', {}, opt))),
      el('p', { class: 'quiz-why muted small', hidden: true })));
  });
  check.addEventListener('click', async () => {
    check.disabled = true;
    result.textContent = 'Comprobando…';
    let r;
    try { r = await grade(answers.slice()); } catch (err) {
      result.textContent = err?.code === 'sin_conexion' ? 'Necesitas conexión para comprobar las respuestas.' : 'No se pudo comprobar. Inténtalo de nuevo.';
      check.disabled = false;
      return;
    }
    [...box.querySelectorAll('.quiz-q')].forEach((fs, i) => {
      const d = r.details[i];
      fs.classList.add(d.ok ? 'right' : 'wrong');
      fs.querySelectorAll('.quiz-opt')[d.right]?.classList.add('is-right');
      const why = fs.querySelector('.quiz-why');
      why.hidden = false;
      why.textContent = `${d.ok ? '✓ Correcto. ' : '✗ '}${d.why}`;
      fs.querySelectorAll('input').forEach((inp) => { inp.disabled = true; });
    });
    result.textContent = `${r.correct} de ${r.total} correctas. ${r.saved ? 'Tu resultado quedó guardado.' : 'Inicia sesión para guardar tu resultado.'}`;
    onDone(r);
  });
  box.append(check, result);
  return box;
}

/** Voz y retrato de combate, sin controles encima del tablero. */
export class Narrator {
  /** @param {{getStory:(m:object)=>object|null}} deps */
  constructor({ getStory }) {
    this.getStory = getStory;
    this.key = null;
    this.phase = null;
    this.fired = new Set();
    this.scope = Symbol();
    this.slot = $('#narrator');
    this.avatar = new Avatar($('#n-avatar'));
    this.unsubscribe = onSpeech((on, scope) => {
      if (scope !== this.scope) return;
      this.avatar.setTalking(on);
      if (!on && this.phase === 'over' && this.slot) this.slot.hidden = true;
    });
  }

  reset() {
    stopSpeaking(this.scope);
    this.key = null;
    this.phase = null;
    this.fired.clear();
    this.avatar.setTalking(false);
    if (this.slot) this.slot.hidden = true;
  }

  destroy() {
    this.reset();
    this.unsubscribe();
  }

  update(s, me) {
    const key = s?.mission ? `${s.room}:${s.round}:${s.mission.campaignId}:${s.mission.missionId}` : null;
    if (key !== this.key) {
      this.reset();
      this.key = key;
    }
    this.phase = s?.status ?? null;
    const story = key ? this.getStory(s.mission) : null;
    const portrait = this.avatar.setCampaign(s?.mission?.campaignId ?? null);
    const activePhase = s?.status === 'battle' || s?.status === 'over';
    const narrate = story && (me === 'A' || me === 'B') && settings.get().narration;
    if (!narrate || !activePhase) {
      stopSpeaking(this.scope);
      if (this.slot) this.slot.hidden = true;
      return;
    }
    const fresh = eventsReached(s, me).filter((k) => !this.fired.has(k));
    for (const event of fresh) this.fired.add(event);
    const event = fresh.findLast((k) => story.events?.[k]);
    const terminal = event === 'win' || event === 'lose';
    if (event && (terminal || !speechPending())) speak(militaryText(story.events[event], event), { scope: this.scope });
    if (this.slot) this.slot.hidden = !(portrait && (s.status === 'battle' || speechPending(this.scope)));
  }
}
