/** Narración de misiones, modo aula (preguntas) y detalle de fuentes. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { getStory, publicStory } from '../../backend/src/content/index.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, { url: 'http://localhost/' });
Object.assign(globalThis, { document: dom.window.document, window: dom.window, location: dom.window.location, localStorage: dom.window.localStorage });
const { Narrator, eventsReached, renderQuiz, renderStoryDetails } = await import('../public/js/narrator.js');
const { clipId, loadClips, speakable } = await import('../public/js/voice.js');
const { militaryText } = await import('../public/js/military-voice.js');
const { gradeQuiz } = await import('../../backend/src/domain/quiz.js');
const { settings } = await import('../public/js/settings.js');
const $ = (s) => document.querySelector(s);

const fleet = (n, sunk = 0) => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, length: 2, sunk: i < sunk }));
const state = ({ status = 'battle', enemy = fleet(4), mine = fleet(4), hits = 0, winner = null, round = 1 } = {}) => ({
  room: 'ABCD', round, status, you: 'A', mission: { campaignId: 'chaco', missionId: 1 },
  game: { winner, boards: { A: { fleet: mine }, B: { fleet: enemy } }, stats: { A: { hits }, B: { hits: 0 } } },
});

test('eventsReached: cada hito aparece cuando le toca y nunca antes', () => {
  assert.deepEqual(eventsReached(state(), 'A'), ['start']);
  assert.deepEqual(eventsReached(state({ status: 'placing' }), 'A'), []);
  assert.deepEqual(eventsReached(state({ hits: 1 }), 'A'), ['start', 'firstHit']);
  assert.deepEqual(eventsReached(state({ hits: 2, enemy: fleet(4, 1) }), 'A'), ['start', 'firstHit', 'firstSunk']);
  assert.deepEqual(eventsReached(state({ hits: 5, enemy: fleet(4, 2) }), 'A'), ['start', 'firstHit', 'firstSunk', 'half']);
  assert.deepEqual(eventsReached(state({ hits: 8, enemy: fleet(4, 3) }), 'A'), ['start', 'firstHit', 'firstSunk', 'half', 'last']);
  assert.ok(eventsReached(state({ mine: fleet(4, 1) }), 'A').includes('firstLoss'));
  assert.deepEqual(eventsReached(state({ status: 'over', winner: 'A', enemy: fleet(4, 4), hits: 9 }), 'A').slice(-1), ['win']);
  assert.deepEqual(eventsReached(state({ status: 'over', winner: 'B', mine: fleet(4, 4) }), 'A').slice(-1), ['lose']);
});

test('eventsReached: sin misión, sin jugador o sin partida no hay narración', () => {
  assert.deepEqual(eventsReached({ ...state(), mission: null }, 'A'), []);
  assert.deepEqual(eventsReached(state(), null), []);
  assert.deepEqual(eventsReached({ status: 'battle', mission: {}, game: null }, 'A'), []);
});

test('«a medias» no se dispara con una sola unidad ni cuando ya se hundió todo', () => {
  assert.ok(!eventsReached(state({ enemy: fleet(1, 0) }), 'A').includes('half'));
  assert.ok(!eventsReached(state({ status: 'over', winner: 'A', enemy: fleet(3, 3) }), 'A').includes('half'));
});

test('renderStoryDetails: muestra datos y fuentes, con enlaces seguros y sin interpretar HTML', () => {
  const box = document.createElement('div');
  renderStoryDetails(box, { real: 'Resultado: X', date: '1932', place: 'Chaco', facts: ['<img src=x onerror=alert(1)> dato'],
    sources: [{ title: 'Fuente <b>uno</b>', url: 'https://example.org/a' }, { title: 'Libro sin enlace' }] });
  assert.equal(box.querySelectorAll('img, b').length, 0, 'el HTML se muestra como texto');
  assert.match(box.textContent, /<img src=x onerror=alert\(1\)> dato/);
  const a = box.querySelector('a');
  assert.equal(a.getAttribute('href'), 'https://example.org/a');
  assert.equal(a.getAttribute('rel'), 'noopener noreferrer');
  assert.equal(a.getAttribute('target'), '_blank');
  assert.equal(box.querySelectorAll('.story-sources li').length, 2);
  renderStoryDetails(box, null);
  assert.equal(box.children.length, 0);
});

test('renderQuiz: se habilita al responder todo, pide la corrección al servidor y marca lo correcto', async () => {
  const quiz = publicStory(getStory('siglo19', 1)).quiz;
  assert.ok(quiz.every((q) => !('answer' in q) && !('why' in q)), 'el navegador no recibe respuestas');
  const box = document.createElement('div');
  document.body.append(box);
  const asked = [];
  let result = null;
  const grade = async (answers) => { asked.push(answers); return { ...gradeQuiz('siglo19', 1, answers), saved: true, newAchievements: [] }; };
  renderQuiz(box, quiz, grade, (r) => { result = r; });
  const check = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Comprobar');
  assert.equal(check.disabled, true);
  const real = getStory('siglo19', 1).quiz;
  const pick = (q, k) => { const input = box.querySelectorAll('.quiz-q')[q].querySelectorAll('input')[k]; input.checked = true; input.dispatchEvent(new dom.window.Event('change')); };
  pick(0, real[0].answer);
  assert.equal(check.disabled, true, 'falta una pregunta');
  pick(1, (real[1].answer + 1) % real[1].options.length);
  assert.equal(check.disabled, false);
  check.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(asked, [[real[0].answer, (real[1].answer + 1) % real[1].options.length]]);
  assert.equal(result.correct, 1);
  assert.match(box.textContent, /1 de 2 correctas\. Tu resultado quedó guardado/);
  assert.equal(box.querySelectorAll('.quiz-q.right').length, 1);
  assert.equal(box.querySelectorAll('.quiz-q.wrong').length, 1);
  assert.equal(box.querySelectorAll('.quiz-opt.is-right').length, 2, 'se marca la opción correcta de cada pregunta');
  assert.ok([...box.querySelectorAll('input')].every((i) => i.disabled), 'no se puede cambiar después de comprobar');
  box.remove();
});

test('renderQuiz: si falla la conexión avisa y deja reintentar; un invitado ve el aviso de no guardado', async () => {
  const quiz = publicStory(getStory('chaco', 5)).quiz;
  const box = document.createElement('div');
  document.body.append(box);
  let fail = true;
  const grade = async (answers) => {
    if (fail) { const e = new Error('x'); e.code = 'sin_conexion'; throw e; }
    return { ...gradeQuiz('chaco', 5, answers), saved: false, newAchievements: [] };
  };
  renderQuiz(box, quiz, grade);
  box.querySelectorAll('.quiz-q').forEach((fs) => { const i = fs.querySelector('input'); i.checked = true; i.dispatchEvent(new dom.window.Event('change')); });
  const check = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Comprobar');
  check.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.match(box.textContent, /Necesitas conexión/);
  assert.equal(check.disabled, false, 'se puede reintentar');
  fail = false;
  check.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.match(box.textContent, /Inicia sesión para guardar/);
  box.remove();
});

test('Narrator liga el retrato a los MP3 de combate, reproduce victoria/derrota al terminar y no repite', async () => {
  settings.reset();
  const story = publicStory(getStory('chaco', 1));
  const n = new Narrator({ getStory: () => story });
  const audios = [];
  const talking = () => $('#n-avatar').classList.contains('talking');
  globalThis.Audio = class {
    constructor(src) { this.src = src; audios.push(this); }
    play() { return Promise.resolve(); }
    pause() { this.paused = true; }
  };
  const clips = Object.entries(story.events).map(([event, text]) => clipId(speakable(militaryText(text, event))));
  const winId = clipId(speakable(militaryText(story.events.win, 'win')));
  const loseId = clipId(speakable(militaryText(story.events.lose, 'lose')));
  await loadClips(async () => ({ ok: true, json: async () => ({ clips }) }));
  try {
    n.update(state({ status: 'placing' }), 'A');
    assert.equal(audios.length, 0);
    assert.equal(talking(), false);
    n.update(state(), 'A');
    assert.equal(audios.length, 1);
    assert.equal(audios[0].playbackRate, 1.4);
    assert.equal(talking(), false, 'una solicitud pendiente no activa la boca');
    audios[0].onplaying();
    assert.equal(talking(), true);
    n.update(state({ hits: 1 }), 'A');
    assert.equal(audios.length, 1, 'un hito durante otra lectura no abre un segundo reproductor');
    audios[0].onended();
    assert.equal(talking(), false);
    n.update(state({ hits: 1 }), 'A');
    assert.equal(audios.length, 1, 'un estado repetido no vuelve a leer el hito');
    n.update(state({ hits: 2, enemy: fleet(4, 1) }), 'A');
    audios[1].onplaying();
    assert.equal(talking(), true);

    // Fin de misión (victoria): interrumpe el hito previo de combate y reproduce el clip de victoria sin ocultarse antes de tiempo.
    n.update(state({ hits: 8, status: 'over', winner: 'A', enemy: fleet(4, 4) }), 'A');
    assert.equal(audios.length, 3);
    assert.equal(audios[1].paused, true, 'corta el clip previo de combate para dar paso al cierre');
    assert.ok(audios[2].src.includes(`${winId}.mp3`), 'reproduce el MP3 militar de victoria');
    assert.equal(audios[2].playbackRate, 1.4, 'mantiene velocidad 1.4×');
    assert.equal($('#narrator').hidden, false, 'mantiene el contenedor del retrato disponible durante el cierre');
    audios[2].onplaying();
    assert.equal(talking(), true);

    // Nuevas actualizaciones de estado en 'over' (voto de revancha, guardado de progreso...) no repiten ni cortan la narración.
    n.update(state({ hits: 8, status: 'over', winner: 'A', enemy: fleet(4, 4) }), 'A');
    assert.equal(audios.length, 3, 'no repite el audio de victoria');
    assert.equal(audios[2].paused, undefined, 'no interrumpe la narración en curso');
    audios[2].onended();
    assert.equal(talking(), false);
    assert.equal($('#narrator').hidden, true, 'al terminar la narración de cierre el retrato se retira');

    // Segunda ronda (derrota) y corte limpio al desactivar narración o cambiar a colocación.
    n.update(state({ round: 2, status: 'placing' }), 'A');
    assert.equal($('#narrator').hidden, true);
    n.update(state({ round: 2, status: 'over', winner: 'B', mine: fleet(4, 4) }), 'A');
    assert.equal(audios.length, 4);
    assert.ok(audios[3].src.includes(`${loseId}.mp3`), 'reproduce el MP3 militar de derrota');
    assert.equal(audios[3].playbackRate, 1.4);
    audios[3].onplaying();
    settings.set({ narration: false });
    n.update(state({ round: 2, status: 'over', winner: 'B', mine: fleet(4, 4) }), 'A');
    assert.equal(audios[3].paused, true);
    assert.equal($('#narrator').hidden, true);
    n.update({ ...state(), mission: null }, 'A');
    assert.equal(audios.length, 4);
  } finally {
    n.destroy();
    settings.reset();
    delete globalThis.Audio;
  }
});

test('Narrator reproduce el cierre en la última misión de campaña y existen los 40 clips de fin de misión', async () => {
  settings.reset();
  const vozIndex = JSON.parse(readFileSync(new URL('../public/audio/voz/index.json', import.meta.url), 'utf8'));
  const diskClips = new Set(vozIndex.clips);
  const { publicCampaigns } = await import('../../backend/src/domain/campaigns.js');
  const allCampaigns = publicCampaigns();
  let checked = 0;
  for (const camp of allCampaigns) {
    for (const m of camp.missions) {
      const story = publicStory(getStory(camp.id, m.id));
      for (const ev of ['win', 'lose']) {
        const id = clipId(speakable(militaryText(story.events[ev], ev)));
        assert.ok(diskClips.has(id), `falta clip ${ev} para ${camp.id}#${m.id} (${id})`);
        checked += 1;
      }
    }
  }
  assert.equal(checked, 40);

  // Probar específicamente la última misión de Guerra del Chaco (misión 6 de 6).
  const lastStory = publicStory(getStory('chaco', 6));
  const n = new Narrator({ getStory: () => lastStory });
  const audios = [];
  globalThis.Audio = class {
    constructor(src) { this.src = src; audios.push(this); }
    play() { return Promise.resolve(); }
    pause() { this.paused = true; }
  };
  await loadClips(async () => ({ ok: true, json: async () => vozIndex }));
  try {
    const lastState = {
      ...state({ status: 'over', winner: 'A', enemy: fleet(4, 4), hits: 10 }),
      mission: { campaignId: 'chaco', missionId: 6 },
    };
    const expectedWin = clipId(speakable(militaryText(lastStory.events.win, 'win')));
    n.update(lastState, 'A');
    assert.equal(audios.length, 1);
    assert.ok(audios[0].src.includes(`${expectedWin}.mp3`));
    assert.equal(audios[0].playbackRate, 1.4);
    n.reset();
    assert.equal(audios[0].paused, true, 'abandonar pantalla detiene el audio');
  } finally {
    n.destroy();
    settings.reset();
    delete globalThis.Audio;
  }
});
