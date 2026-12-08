/**
 * Barre de scroll classique, geste trackpad, désarmement Suivre et clavier PageUp/PageDown/Espace.
 * node --test scripts/pages/editor/confidence-v1/editor-scrollbar-navigation.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.join(__dirname, 'Code-main-editor-IFRAME_V04-confidence.js'), 'utf8');

function extractFunction(name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'fonction absente: ' + name);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('fonction non fermée: ' + name);
}

const api = new Function(
  extractFunction('shouldScrollFollow') + '\n' +
  extractFunction('createFollowController') + '\n' +
  extractFunction('ag_normalizeWheelDelta') + '\n' +
  extractFunction('ag_canScrollInDirection') + '\n' +
  extractFunction('ag_canScrollXInDirection') + '\n' +
  extractFunction('ag_hasMoreContentBelow') + '\n' +
  extractFunction('ag_isScrollbarPointerEvent') + '\n' +
  extractFunction('ag_findScrollableSubcontainer') + '\n' +
  extractFunction('ag_isEditableKeyboardTarget') + '\n' +
  extractFunction('ag_resolveKeyboardScrollDelta') + '\n' +
  extractFunction('ag_shouldResumeHiddenAudio') + '\n' +
  'return { createFollowController, ag_normalizeWheelDelta, ag_canScrollInDirection, ag_canScrollXInDirection, ag_hasMoreContentBelow, ag_isScrollbarPointerEvent, ag_findScrollableSubcontainer, ag_isEditableKeyboardTarget, ag_resolveKeyboardScrollDelta, ag_shouldResumeHiddenAudio };'
)();

test('syntaxe valide et version 1.09.40-assistant-compose', () => {
  assert.doesNotThrow(() => new Function(src));
  assert.equal(src.includes("window.__agiloEditorConfidenceVersion = '1.09.40-assistant-compose'"), true);
});

test('CSS : barre classique 12px ciblée sur les trois scrollports, sans toucher .ed-body ni * ni #rail-list', () => {
  assert.equal(src.includes('#transcriptEditor::-webkit-scrollbar,'), true);
  assert.equal(src.includes('#summaryEditor::-webkit-scrollbar,'), true);
  assert.equal(src.includes('#chatView::-webkit-scrollbar {'), true);
  assert.equal(src.includes('overscroll-behavior: contain;'), true);
  assert.equal(src.includes('@supports (-moz-appearance: none)'), true);
  assert.equal(src.includes('scrollbar-color:'), true);
  assert.equal(src.includes('*::-webkit-scrollbar'), false);
  assert.equal(src.includes('.ed-body::-webkit-scrollbar'), false);
  assert.equal(src.includes('#rail-list::-webkit-scrollbar'), false);
  assert.equal(/\.ed-body\s*\{[^}]*overflow\s*:\s*auto/i.test(src), false);
});

test('createFollowController protège le scroll programmé mais désarme immédiatement sur geste utilisateur', () => {
  let t = 1000;
  const changes = [];
  const follow = api.createFollowController({ now: () => t, onChange: (a) => changes.push(a) });
  assert.equal(follow.armed, true);

  follow.beginProgrammatic(700);
  assert.equal(follow.programmatic, true);

  // Événement scroll pendant l'animation smooth : ne doit pas désarmer
  t = 1300;
  follow.disarm();
  assert.equal(follow.armed, true);

  // Après la fenêtre programmée : un scroll normal (ex. drag barre) désarme
  t = 1800;
  assert.equal(follow.programmatic, false);
  follow.disarm();
  assert.equal(follow.armed, false);
  assert.deepEqual(changes, [false]);

  // Réarmement puis geste utilisateur direct (roue / barre / clavier) pendant smooth scroll : désarme tout de suite
  follow.arm();
  assert.equal(follow.armed, true);
  follow.beginProgrammatic(700);
  t = 1900;
  follow.disarmUser();
  assert.equal(follow.armed, false);
  assert.equal(follow.programmatic, false);
});

test('ag_normalizeWheelDelta et ag_canScrollInDirection', () => {
  assert.equal(api.ag_normalizeWheelDelta(40, 0, 700), 40);
  assert.equal(api.ag_normalizeWheelDelta(3, 1, 700), 48);
  assert.equal(api.ag_normalizeWheelDelta(1, 2, 700), 700);

  const box = { scrollHeight: 2000, clientHeight: 700, scrollTop: 0 };
  assert.equal(api.ag_canScrollInDirection(box, 50), true);
  assert.equal(api.ag_canScrollInDirection(box, -50), false);

  box.scrollTop = 1300;
  assert.equal(api.ag_canScrollInDirection(box, 50), false);
  assert.equal(api.ag_canScrollInDirection(box, -50), true);

  const shortBox = { scrollHeight: 400, clientHeight: 700, scrollTop: 0 };
  assert.equal(api.ag_canScrollInDirection(shortBox, 50), false);
});

test('ag_isScrollbarPointerEvent détecte la prise sur la piste 12px et ignore le texte', () => {
  const sc = {
    offsetWidth: 1000,
    clientWidth: 988,
    offsetHeight: 700,
    clientHeight: 700,
    getBoundingClientRect: () => ({ left: 100, right: 1100, top: 200, bottom: 900 })
  };
  assert.equal(api.ag_isScrollbarPointerEvent({ target: sc, clientX: 1094, clientY: 350 }, sc), true);
  assert.equal(api.ag_isScrollbarPointerEvent({ target: sc, clientX: 500, clientY: 350 }, sc), false);
  assert.equal(api.ag_isScrollbarPointerEvent({ target: {}, clientX: 1094, clientY: 350 }, sc), false);
});

test('ag_findScrollableSubcontainer respecte un pre scrollable, un tableau large, le picker et le rail', () => {
  const body = { nodeType: 1 };
  const doc = {
    body,
    documentElement: {},
    defaultView: {
      getComputedStyle: (n) => n._cs || { overflowY: 'visible', overflowX: 'visible' }
    }
  };
  const scrollport = { nodeType: 1, ownerDocument: doc, parentElement: body };
  const pre = {
    nodeType: 1,
    ownerDocument: doc,
    parentElement: scrollport,
    scrollHeight: 500,
    clientHeight: 150,
    scrollTop: 0,
    scrollWidth: 300,
    clientWidth: 300,
    scrollLeft: 0,
    _cs: { overflowY: 'auto', overflowX: 'auto' },
    matches: () => false
  };
  const code = { nodeType: 1, ownerDocument: doc, parentElement: pre, matches: () => false };

  // Vers le bas : pre peut encore défiler
  assert.equal(api.ag_findScrollableSubcontainer(code, scrollport, 40, 0), pre);
  // Vers le haut à scrollTop=0 : pre est en haut, laisse remonter au volet
  assert.equal(api.ag_findScrollableSubcontainer(code, scrollport, -40, 0), null);

  // Tableau large en horizontal : préservé
  const wide = {
    nodeType: 1,
    ownerDocument: doc,
    parentElement: scrollport,
    scrollHeight: 200,
    clientHeight: 200,
    scrollTop: 0,
    scrollWidth: 1400,
    clientWidth: 800,
    scrollLeft: 0,
    _cs: { overflowY: 'visible', overflowX: 'auto' },
    matches: () => false
  };
  assert.equal(api.ag_findScrollableSubcontainer(wide, scrollport, 0, 40), wide);

  // Picker de locuteur : jamais volé
  const picker = {
    nodeType: 1,
    ownerDocument: doc,
    parentElement: body,
    matches: (sel) => sel.includes('.ag-speaker-picker')
  };
  assert.equal(api.ag_findScrollableSubcontainer(picker, scrollport, 40, 0), picker);
});

test('clavier PageDown / PageUp défilent, Espace reste au lecteur', () => {
  const plainDiv = { nodeType: 1, tagName: 'DIV', isContentEditable: false, closest: () => null };
  const segText = {
    nodeType: 1,
    tagName: 'DIV',
    isContentEditable: true,
    closest: (s) => s.includes('.ag-seg__text') ? {} : null
  };
  const input = { nodeType: 1, tagName: 'INPUT', isContentEditable: false, closest: (s) => s.includes('input') ? {} : null };
  const button = { nodeType: 1, tagName: 'BUTTON', isContentEditable: false, closest: (s) => s.includes('button') ? {} : null };
  const iaChip = { nodeType: 1, tagName: 'DIV', isContentEditable: false, closest: (s) => s.includes('.ia-chip') ? {} : null };

  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageDown' }, 700, plainDiv, false), 595);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageUp' }, 700, plainDiv, false), -595);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space' }, 700, plainDiv, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space', shiftKey: true }, 700, plainDiv, false), 0);

  // Dans un segment éditable ou un champ : bloqué
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageDown' }, 700, segText, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space' }, 700, segText, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageDown' }, 700, input, false), 0);

  // Espace sur un bouton ou .ia-chip laisse le contrôle s'activer, PageDown reste permis
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space' }, 700, button, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space' }, 700, iaChip, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageDown' }, 700, button, false), 595);

  // Modale ouverte ou modificateurs (Alt+flèche, Cmd+Espace) : ignorés
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'PageDown' }, 700, plainDiv, true), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'ArrowRight', altKey: true }, 700, plainDiv, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'ArrowDown' }, 700, plainDiv, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: 'ArrowLeft' }, 700, plainDiv, false), 0);
  assert.equal(api.ag_resolveKeyboardScrollDelta({ key: ' ', code: 'Space', metaKey: true }, 700, plainDiv, false), 0);
});

test('ag_hasMoreContentBelow détecte la suite du document et disparaît en bas ou sur texte court', () => {
  assert.equal(api.ag_hasMoreContentBelow({ scrollHeight: 3000, clientHeight: 1100, scrollTop: 0 }, 16), true);
  assert.equal(api.ag_hasMoreContentBelow({ scrollHeight: 3000, clientHeight: 1100, scrollTop: 1890 }, 16), false);
  assert.equal(api.ag_hasMoreContentBelow({ scrollHeight: 800, clientHeight: 1100, scrollTop: 0 }, 16), false);
});

test('iframe compte rendu, barre suite et bindFollowPause câblés', () => {
  assert.equal(src.includes('idoc.__agiloSummaryScrollBridgeBound'), true);
  assert.equal(src.includes('ifr.__agiloSummaryFitObserver'), true);
  assert.equal(src.includes('ag_isScrollbarPointerEvent(e, sc)'), true);
  assert.equal(src.includes("container.addEventListener('scrollend'"), true);
  assert.equal(src.includes('ag-scroll-more-cue'), true);
  assert.equal(src.includes('Suite de la transcription'), true);
  assert.equal(src.includes('Suite du compte rendu'), true);
  assert.equal(src.includes('function ag_fitEditorScrollportsHeight('), true);
  assert.equal(src.includes('ag_bindEditorHeightFit()'), true);
  assert.equal(src.includes('right: 1.375rem'), true);
  assert.equal(src.includes('min-height: clamp(30rem, calc(100dvh - 9rem), 92dvh)'), true);
  assert.equal(src.includes('max-height: clamp(20rem, calc(100dvh - 15rem), 72dvh)'), true);
  assert.equal(src.includes('min-height: clamp(20rem, calc(100dvh - 14rem), 78dvh)'), false);
  assert.equal(src.includes('max-width: 48rem'), true);
  const fitSrc = extractFunction('ag_fitEditorScrollportsHeight');
  assert.equal(fitSrc.includes("byId('chatView')"), false);
  assert.equal(fitSrc.includes('ag_releaseChatViewHeight()'), true);
  assert.equal(src.includes('function ag_shouldResumeHiddenAudio('), true);
  assert.equal(src.includes('function ag_bindAudioKeepPlaying('), true);
});

test('ag_shouldResumeHiddenAudio ne reprend qu’une lecture voulue, cachée, non terminée', () => {
  assert.equal(api.ag_shouldResumeHiddenAudio({ lectureVoulue: true, pauseVoulue: false, hidden: true, ended: false }), true);
  assert.equal(api.ag_shouldResumeHiddenAudio({ lectureVoulue: true, pauseVoulue: true, hidden: true, ended: false }), false);
  assert.equal(api.ag_shouldResumeHiddenAudio({ lectureVoulue: true, pauseVoulue: false, hidden: false, ended: false }), false);
  assert.equal(api.ag_shouldResumeHiddenAudio({ lectureVoulue: false, pauseVoulue: false, hidden: true, ended: false }), false);
  assert.equal(api.ag_shouldResumeHiddenAudio({ lectureVoulue: true, pauseVoulue: false, hidden: true, ended: true }), false);
});
