// Agilotext - Main Editor (Transcript Editor Principal)
// BRANCHE TEST CONFIDENCE — ne pas remplacer V04 prod
// Prod : ../Code-main-editor-IFRAME_V04.js (inchangé)
// ⚠️ Ce fichier est chargé depuis GitHub (confidence-v1)
// Correspond à: code-main-editor dans Webflow

(function ready(fn) {
  if (document.readyState !== 'loading') fn();
  else document.addEventListener('DOMContentLoaded', fn, { once: true });
})(() => {
  'use strict';

  const API_BASE = 'https://api.agilotext.com/api/v1';
  const editorRoot = document.getElementById('editorRoot');
  const SOFT_CANCEL = true;

  const EDITION = (function () {
    const raw = window.AGILO_EDITION
      || new URLSearchParams(location.search).get('edition')
      || editorRoot?.dataset.edition
      || localStorage.getItem('agilo:edition')
      || 'ent';
    const v = String(raw || '').toLowerCase().trim();
    if (['enterprise', 'entreprise', 'business', 'team', 'ent'].includes(v)) return 'ent';
    if (v.startsWith('pro')) return 'pro';
    if (v.startsWith('free') || v === 'gratuit') return 'free';
    return 'ent';
  })();

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const byId = (id) => document.getElementById(id);
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const waitFrames = (n = 1) => new Promise(res => {
    const step = i => i ? requestAnimationFrame(() => step(i - 1)) : res();
    step(Math.max(1, n));
  });

  // JSON Nico -> UI
  const msToSec = ms => Math.max(0, (+ms || 0) / 1000);
  const decodeNL = s => String(s || '')
    .replace(/\\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
  function mapNicoJsonToSegments(j) {
    const arr = Array.isArray(j?.segments) ? j.segments : [];
    return arr.map((r, i) => ({
      id: r.id != null ? String(r.id) : null,
      start: msToSec(r.milli_start),
      end: Number.isFinite(r.milli_end) ? msToSec(r.milli_end) : null,
      milliStart: Number.isFinite(+r.milli_start) ? +r.milli_start : null,
      milliEnd: Number.isFinite(+r.milli_end) ? +r.milli_end : null,
      speaker: String(r.speaker || '').trim(),
      text: decodeNL(r.text)
    }));
  }


  function isVisible(el) {
    if (!el) return false;
    const cs = getComputedStyle(el);
    return !el.hasAttribute('hidden') && cs.display !== 'none' && cs.visibility !== 'hidden';
  }
  function tokenKey(email, edition) {
    return `agilo:token:${String(edition || 'ent').toLowerCase()}:${String(email || '').toLowerCase()}`;
  }

  // ⚡️ CUSTOM SCROLL HELPER
  function agiloFindScrollContainer(el) {
    for (let p = el?.parentElement; p; p = p.parentElement) {
      if (p === document.body || p === document.documentElement) break;
      const cs = getComputedStyle(p);
      const oy = cs.overflowY || cs.overflow;
      const ox = cs.overflowX || cs.overflow;
      const scrollableY = (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 2;
      const scrollableX = (ox === 'auto' || ox === 'scroll' || ox === 'overlay') && p.scrollWidth > p.clientWidth + 2;
      if (scrollableY || scrollableX) return p;
    }
    return null;
  }
  function agiloIsOutOfView(el, container, { top = 100, bottom = 120 } = {}) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!container || container === document.body || container === document.documentElement) {
      return (r.top < top) || (r.bottom > innerHeight - bottom);
    }
    const c = container.getBoundingClientRect();
    return (r.top < c.top + top) || (r.bottom > c.bottom - bottom);
  }
  function agiloScrollIntoView(el, { behavior = 'smooth', block = 'center', allowWindow = true } = {}) {
    if (!el) return;
    const pane = el.closest('.edtr-pane, .ag-panel, #pane-transcript, #pane-summary, #pane-chat');
    const container = agiloFindScrollContainer(el) || agiloFindScrollContainer(pane) || pane;
    if (container && container !== document.body && container !== document.documentElement) {
      const r = el.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      const currentScroll = container.scrollTop;
      const relTop = r.top - c.top;
      const desiredRelTop = (container.clientHeight / 2) - (el.offsetHeight / 2);
      container.scrollTo({ top: currentScroll + relTop - desiredRelTop, behavior });
      return;
    }
    if (allowWindow) {
      el.scrollIntoView({ behavior, block });
    }
  }

  function trimSplitNewlines(left, right) {
    const leftClean = String(left ?? '').replace(/\n+$/, '');
    const rightClean = String(right ?? '').replace(/^\n+/, '');
    return { left: leftClean, right: rightClean };
  }
  function shouldScrollFollow(armed, outOfView) {
    return !!armed && !!outOfView;
  }
  function resolveActiveSegmentIndex(currentTime, segments, activeSeg) {
    if (!Array.isArray(segments) || !segments.length) return -1;
    const t = Number(currentTime) || 0;
    const inSeg = (s) => Number.isFinite(s.start) && Number.isFinite(s.end) && t >= s.start && t < s.end;
    let k = activeSeg;
    if (k < 0 || !inSeg(segments[k])) k = segments.findIndex(inSeg);
    return k;
  }
  function foldSpeakerSearch(s) {
    return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }
  function displaySpeakerLabel(raw) {
    const t = String(raw ?? '').trim();
    if (!t) return '';
    let m = /^(?:speaker|locuteur|spk)[\s._-]+s(\d+)$/i.exec(t);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > 0) return 'Intervenant ' + n;
    }
    m = /^(?:speaker|locuteur|spk)[\s._-]+(\d+)$/i.exec(t);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > 0) return 'Intervenant ' + n;
    }
    m = /^(?:speaker|locuteur|spk)[\s._-]+([a-z])$/i.exec(t);
    if (m) {
      const n = m[1].toUpperCase().charCodeAt(0) - 64;
      if (n >= 1 && n <= 26) return 'Intervenant ' + n;
    }
    return t;
  }
  function isJunkSpeakerLabel(s) {
    const t = String(s ?? '').trim();
    if (!t) return true;
    return /^(speaker|locuteur|spk)[\s._-]*\d+$/i.test(t);
  }
  var SPEAKER_NAME_PARTICLES = { de: 1, du: 1, des: 1, van: 1, von: 1, di: 1, le: 1 };
  function isPersonNameLabel(s) {
    return !isJunkSpeakerLabel(s);
  }
  function splitPersonName(label) {
    const parts = String(label || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return { prenom: '', nom: '' };
    if (parts.length === 1) return { prenom: parts[0], nom: '' };
    let nomStart = parts.length - 1;
    if (parts.length >= 3 && SPEAKER_NAME_PARTICLES[String(parts[parts.length - 2]).toLowerCase()]) {
      nomStart = parts.length - 2;
    }
    return {
      prenom: parts.slice(0, nomStart).join(' '),
      nom: parts.slice(nomStart).join(' ')
    };
  }
  function joinPersonName(prenom, nom) {
    const a = String(prenom || '').trim();
    const b = String(nom || '').trim();
    if (a && b) return a + ' ' + b;
    return a || b;
  }
  function filterSpeakerRoster(names, query) {
    const list = Array.isArray(names) ? names : [];
    const q = foldSpeakerSearch(query);
    if (!q) return list.slice();
    return list.filter((n) => foldSpeakerSearch(n).includes(q));
  }
  function shouldCreateSpeakerFromQuery(query, names) {
    const q = foldSpeakerSearch(String(query ?? '').trim());
    if (!q) return false;
    const list = Array.isArray(names) ? names : [];
    return !list.some((n) => foldSpeakerSearch(n) === q);
  }
  function speakerRosterStorageKey(jobId) {
    const id = String(jobId ?? '').trim();
    if (!id) return '';
    return 'agilo:speaker-roster:' + id;
  }
  function computePopoverPlace({ anchor, size, viewport, pad, stickyBottom } = {}) {
    const a = anchor || {};
    const w = Number(size && size.width) || 0;
    const h = Number(size && size.height) || 0;
    const vw = Number(viewport && viewport.width) || 0;
    const vh = Number(viewport && viewport.height) || 0;
    const p = Number.isFinite(Number(pad)) ? Number(pad) : 8;
    const minTop = Math.max(0, Number(stickyBottom) || 0) + p;
    let left = Number(a.left) || 0;
    left = Math.max(p, Math.min(left, vw - w - p));
    let top = (Number(a.bottom) || 0) + p;
    if (top + h > vh - p) top = (Number(a.top) || 0) - h - p;
    top = Math.max(minTop, Math.min(top, vh - h - p));
    return { top, left };
  }
  function anchorVisibleInPane(anchor, pane) {
    const a = anchor || {};
    const view = pane || {};
    const ar = {
      left: Number(a.left) || 0,
      top: Number(a.top) || 0,
      right: Number.isFinite(Number(a.right)) ? Number(a.right) : (Number(a.left) || 0),
      bottom: Number.isFinite(Number(a.bottom)) ? Number(a.bottom) : (Number(a.top) || 0)
    };
    const pr = {
      left: Number(view.left) || 0,
      top: Number(view.top) || 0,
      right: Number.isFinite(Number(view.right)) ? Number(view.right) : Infinity,
      bottom: Number.isFinite(Number(view.bottom)) ? Number(view.bottom) : Infinity
    };
    return !(ar.right <= pr.left || ar.left >= pr.right || ar.bottom <= pr.top || ar.top >= pr.bottom);
  }
  function clampOffset(n, max) {
    const m = Math.max(0, Number(max) || 0);
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(0, Math.min(Math.floor(v), m));
  }
  function sliceTextAt(text, offset) {
    const s = String(text ?? '');
    const off = clampOffset(offset, s.length);
    return { left: s.slice(0, off), right: s.slice(off) };
  }
  function computeMidStart(start, end) {
    const hasS = start != null && start !== '' && Number.isFinite(Number(start));
    const hasE = end != null && end !== '' && Number.isFinite(Number(end));
    if (!hasS && !hasE) return null;
    const s = hasS ? Number(start) : 0;
    const e = hasE ? Number(end) : (hasS ? Number(start) + 1 : 1);
    return Math.round((s + e) / 2);
  }
  function hasSpeakerLabels(segments) {
    const list = Array.isArray(segments) ? segments : [];
    const speakers = list.map((seg) => String((seg && seg.speaker) || '').trim());
    const unique = [];
    const seen = Object.create(null);
    speakers.forEach((name) => {
      if (seen[name]) return;
      seen[name] = 1;
      unique.push(name);
    });
    if (unique.length === 1 && (unique[0] === '' || unique[0] === 'Speaker_A')) return false;
    return unique.length > 1 || (unique.length === 1 && unique[0] !== '' && unique[0] !== 'Speaker_A');
  }
  function createFollowController(opts) {
    let armed = true;
    let programmatic = false;
    let programmaticUntil = 0;
    const now = opts && typeof opts.now === 'function' ? opts.now : () => Date.now();
    const onChange = opts && typeof opts.onChange === 'function' ? opts.onChange : null;
    function setArmed(next) {
      const v = !!next;
      if (armed === v) return;
      armed = v;
      if (onChange) onChange(armed);
    }
    function isProgrammatic() {
      return programmatic || (programmaticUntil > 0 && now() < programmaticUntil);
    }
    return {
      get armed() { return armed; },
      get programmatic() { return isProgrammatic(); },
      arm() { setArmed(true); },
      disarm() { if (!isProgrammatic()) setArmed(false); },
      disarmUser() {
        programmatic = false;
        programmaticUntil = 0;
        setArmed(false);
      },
      beginProgrammatic(ms) {
        const dur = Number(ms);
        if (Number.isFinite(dur) && dur > 0) {
          programmaticUntil = Math.max(programmaticUntil, now() + dur);
        } else {
          programmatic = true;
        }
      },
      endProgrammatic() {
        programmatic = false;
        programmaticUntil = 0;
      },
      shouldScroll(outOfView) { return shouldScrollFollow(armed, outOfView); }
    };
  }
  function ag_normalizeWheelDelta(delta, deltaMode, pageHeight) {
    const d = Number(delta) || 0;
    if (!d) return 0;
    if (deltaMode === 1) return d * 16;
    if (deltaMode === 2) return d * (Number(pageHeight) > 0 ? Number(pageHeight) : 600);
    return d;
  }
  function ag_canScrollInDirection(el, deltaY) {
    if (!el || !deltaY) return false;
    const sh = Number(el.scrollHeight) || 0;
    const ch = Number(el.clientHeight) || 0;
    if (sh <= ch + 1) return false;
    const st = Number(el.scrollTop) || 0;
    if (deltaY > 0) return (st + ch) < (sh - 1);
    return st > 1;
  }
  function ag_hasMoreContentBelow(el, threshold) {
    if (!el) return false;
    const gap = Number.isFinite(Number(threshold)) ? Number(threshold) : 16;
    const sh = Number(el.scrollHeight) || 0;
    const ch = Number(el.clientHeight) || 0;
    if (ch <= 0 || sh <= ch + gap) return false;
    const st = Number(el.scrollTop) || 0;
    return (st + ch) < (sh - gap);
  }
  function ag_rootRemPx() {
    try {
      const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (fs > 0) return fs;
    } catch { /* ignore */ }
    return 16;
  }
  function ag_releaseChatViewHeight() {
    const chat = byId('chatView');
    if (!chat || !chat.style) return;
    chat.style.removeProperty('height');
    chat.style.removeProperty('min-height');
    chat.style.removeProperty('max-height');
  }
  function ag_fitEditorScrollportsHeight() {
    ag_releaseChatViewHeight();
    const winH = Number(window.innerHeight) || 0;
    const rem = ag_rootRemPx();
    if (winH < 20 * rem) return;
    const bottomPad = Math.round(1.125 * rem);
    const floorMin = Math.round(30 * rem);
    const targets = [
      pickTranscriptEl(),
      pickSummaryEl()
    ].filter(Boolean);
    targets.forEach((el) => {
      const pane = el.closest('.edtr-pane, .ag-panel');
      if (pane && !isVisible(pane)) return;
      const topRaw = el.getBoundingClientRect().top;
      if (!Number.isFinite(topRaw)) return;
      const visibleTop = Math.max(0, topRaw);
      let floor = winH - bottomPad;
      const rail = byId('rail-list');
      if (rail) {
        const rb = rail.getBoundingClientRect().bottom;
        if (Number.isFinite(rb) && rb > visibleTop + (15 * rem)) {
          floor = Math.max(floor, Math.min(rb, winH - Math.round(0.5 * rem)));
        }
      }
      const next = Math.max(floorMin, Math.floor(floor - visibleTop));
      el.style.setProperty('height', next + 'px', 'important');
      el.style.setProperty('min-height', next + 'px', 'important');
      el.style.setProperty('max-height', 'none', 'important');
    });
    ag_refreshScrollMoreCues();
  }
  function ag_bindEditorHeightFit() {
    if (window.__agiloEditorHeightFitBound) return;
    window.__agiloEditorHeightFitBound = true;
    let timer = 0;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        ag_fitEditorScrollportsHeight();
      }, 40);
    };
    window.addEventListener('resize', schedule, { passive: true });
    document.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('#tab-transcript, #tab-summary, #tab-chat, [role="tab"]')) {
        schedule();
        setTimeout(ag_fitEditorScrollportsHeight, 180);
        setTimeout(ag_fitEditorScrollportsHeight, 450);
      }
    }, true);
    try {
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(schedule);
        const dock = byId('ag-editor-chrome-dock') || byId('agilo-audio-wrap');
        if (dock) ro.observe(dock);
        const main = document.querySelector('main.ed-main');
        if (main) ro.observe(main);
      }
    } catch { /* ignore */ }
    schedule();
    setTimeout(ag_fitEditorScrollportsHeight, 200);
    setTimeout(ag_fitEditorScrollportsHeight, 700);
  }
  function ag_canScrollXInDirection(el, deltaX) {
    if (!el || !deltaX) return false;
    const sw = Number(el.scrollWidth) || 0;
    const cw = Number(el.clientWidth) || 0;
    if (sw <= cw + 1) return false;
    const sl = Number(el.scrollLeft) || 0;
    if (deltaX > 0) return (sl + cw) < (sw - 1);
    return sl > 1;
  }
  function ag_isScrollbarPointerEvent(e, sc) {
    if (!e || !sc || e.target !== sc) return false;
    if (typeof sc.getBoundingClientRect !== 'function') return false;
    const rect = sc.getBoundingClientRect();
    let bl = 0, br = 0, bt = 0, bb = 0;
    try {
      const cs = getComputedStyle(sc);
      bl = parseFloat(cs.borderLeftWidth) || 0;
      br = parseFloat(cs.borderRightWidth) || 0;
      bt = parseFloat(cs.borderTopWidth) || 0;
      bb = parseFloat(cs.borderBottomWidth) || 0;
    } catch { /* ignore */ }
    const sbW = (Number(sc.offsetWidth) || 0) - (Number(sc.clientWidth) || 0) - bl - br;
    const sbH = (Number(sc.offsetHeight) || 0) - (Number(sc.clientHeight) || 0) - bt - bb;
    if (sbW >= 4 && e.clientX >= (rect.left + bl + sc.clientWidth) && e.clientX <= rect.right) return true;
    if (sbH >= 4 && e.clientY >= (rect.top + bt + sc.clientHeight) && e.clientY <= rect.bottom) return true;
    return false;
  }
  function ag_findScrollableSubcontainer(target, boundary, deltaY, deltaX) {
    const start = target && target.nodeType === 1 ? target : target && target.parentElement;
    if (!start) return null;
    const win = (start.ownerDocument && start.ownerDocument.defaultView) || (typeof window !== 'undefined' ? window : null);
    const getCS = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : (typeof getComputedStyle === 'function' ? getComputedStyle : null);
    const body = start.ownerDocument && start.ownerDocument.body;
    const docEl = start.ownerDocument && start.ownerDocument.documentElement;
    const vertical = Math.abs(deltaY || 0) >= Math.abs(deltaX || 0);
    for (let node = start; node && node !== boundary && node !== body && node !== docEl; node = node.parentElement) {
      if (node.matches && node.matches('.ag-speaker-picker, .ag-rename-menu, .agilo-correction-modal, .ed-rail, #rail-list')) {
        return node;
      }
      if (!getCS) continue;
      const cs = getCS(node);
      if (!cs) continue;
      if (vertical && deltaY) {
        const oy = cs.overflowY || cs.overflow;
        if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && ag_canScrollInDirection(node, deltaY)) {
          return node;
        }
      } else if (!vertical && deltaX) {
        const ox = cs.overflowX || cs.overflow;
        if ((ox === 'auto' || ox === 'scroll' || ox === 'overlay') && ag_canScrollXInDirection(node, deltaX)) {
          return node;
        }
      }
    }
    return null;
  }
  function ag_isEditableKeyboardTarget(target, key) {
    if (!target || target.nodeType !== 1) return false;
    if (target.isContentEditable) return true;
    if (typeof target.closest === 'function') {
      if (target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .ag-seg__text, .ag-plain, input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"]')) {
        return true;
      }
      if (key === ' ' && target.closest('button, a, summary, .ia-chip, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], audio, video')) {
        return true;
      }
    }
    const tag = String(target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (key === ' ' && (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || tag === 'AUDIO' || tag === 'VIDEO')) return true;
    return false;
  }
  function ag_resolveKeyboardScrollDelta(e, clientHeight, target, hasModalOpen) {
    if (!e || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || hasModalOpen) return 0;
    const isPageDown = e.key === 'PageDown';
    const isPageUp = e.key === 'PageUp';
    if (!isPageDown && !isPageUp) return 0;
    if (ag_isEditableKeyboardTarget(target, e.key)) return 0;
    const step = Math.max(120, Math.round((Number(clientHeight) || 600) * 0.85));
    if (isPageDown) return step;
    return -step;
  }
  function ag_shouldResumeHiddenAudio(state) {
    const s = state || {};
    return !!s.lectureVoulue && !s.pauseVoulue && !!s.hidden && !s.ended;
  }
  window.AgiloTranscriptComfort = window.AgiloTranscriptComfort || {
    trimSplitNewlines, shouldScrollFollow, resolveActiveSegmentIndex,
    foldSpeakerSearch, isJunkSpeakerLabel, filterSpeakerRoster, shouldCreateSpeakerFromQuery, speakerRosterStorageKey,
    computePopoverPlace, anchorVisibleInPane,
    clampOffset, sliceTextAt, computeMidStart, hasSpeakerLabels,
    createFollowController,
    ag_normalizeWheelDelta, ag_canScrollInDirection, ag_canScrollXInDirection, ag_hasMoreContentBelow,
    ag_isScrollbarPointerEvent, ag_findScrollableSubcontainer,
    ag_isEditableKeyboardTarget, ag_resolveKeyboardScrollDelta, ag_shouldResumeHiddenAudio
  };

  function dispatchTranscriptFollow(armed) {
    try {
      document.dispatchEvent(new CustomEvent('agilo:transcript-follow', { detail: { armed: !!armed } }));
    } catch { /* ignore */ }
  }
  function removePaneFollowLeftover() {
    const css = document.getElementById('agilo-transcript-follow-css');
    if (css) css.remove();
    const leftover = document.getElementById('agilo-transcript-follow');
    if (!leftover) return;
    if (leftover.closest('#agilo-audio-sticky')) return;
    if (leftover.closest('#agilo-audio-wrap')) return;
    if (leftover.closest('#ag-editor-chrome-dock')) return;
    if (leftover.closest('#pane-transcript')) leftover.remove();
  }
  function ag_disarmTranscriptFollowUser() {
    const follow = window.AgiloTranscriptFollow;
    if (!follow) return;
    if (typeof follow.disarmUser === 'function') follow.disarmUser();
    else follow.disarm();
  }
  function bindFollowPause(sc) {
    const follow = window.AgiloTranscriptFollow;
    if (!follow || !sc || sc.__followPauseBound) return;
    sc.__followPauseBound = true;
    const pauseUser = () => ag_disarmTranscriptFollowUser();
    sc.addEventListener('wheel', pauseUser, { passive: true });
    sc.addEventListener('touchmove', pauseUser, { passive: true });
    sc.addEventListener('pointerdown', (e) => {
      if (ag_isScrollbarPointerEvent(e, sc)) {
        sc.__agiloUserScrollIntentUntil = Date.now() + 2500;
        pauseUser();
      }
    }, { passive: true });
    sc.addEventListener('scroll', () => {
      if (sc.__agiloUserScrollIntentUntil && Date.now() < sc.__agiloUserScrollIntentUntil) {
        pauseUser();
        return;
      }
      follow.disarm();
    }, { passive: true });
  }
  function ag_getActiveEditorScrollport(doc) {
    const d = doc || document;
    const pairs = [
      [d.getElementById('pane-transcript'), d.getElementById('transcriptEditor') || d.getElementById('ag-transcript') || d.querySelector('[data-editor="transcript"]')],
      [d.getElementById('pane-summary'), d.getElementById('summaryEditor') || d.getElementById('ag-summary') || d.querySelector('[data-editor="summary"]')],
      [d.getElementById('pane-chat'), d.getElementById('chatView')]
    ];
    for (let i = 0; i < pairs.length; i++) {
      const pane = pairs[i][0];
      const inner = pairs[i][1];
      if (!pane || !isVisible(pane)) continue;
      if (inner && inner.scrollHeight > inner.clientHeight + 1) return inner;
      if (pane.scrollHeight > pane.clientHeight + 1) return pane;
      return inner || pane;
    }
    return null;
  }
  function ag_isTranscriptScrollport(el) {
    if (!el) return false;
    return el === pickTranscriptEl() || el.id === 'pane-transcript';
  }
  function ag_scrollPaneByKeyboard(e, scrollport, hasModalOpen) {
    if (!scrollport || scrollport.scrollHeight <= scrollport.clientHeight + 1) return false;
    const delta = ag_resolveKeyboardScrollDelta(e, scrollport.clientHeight, e.target, !!hasModalOpen);
    if (!delta) return false;
    if (ag_isTranscriptScrollport(scrollport)) ag_disarmTranscriptFollowUser();
    const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try {
      scrollport.scrollBy({ top: delta, behavior: reduceMotion ? 'auto' : 'smooth' });
    } catch {
      scrollport.scrollTop += delta;
    }
    e.preventDefault();
    return true;
  }
  function ag_bindEditorScrollNavigation() {
    if (window.__agiloEditorScrollNavBound) return;
    window.__agiloEditorScrollNavBound = true;
    const attachWheelToMain = () => {
      const mainEl = document.querySelector('main.ed-main') || document.querySelector('.ed-main');
      if (!mainEl || mainEl.__agiloWheelRouterBound) return !!mainEl;
      mainEl.__agiloWheelRouterBound = true;
      mainEl.addEventListener('wheel', (e) => {
        if (e.ctrlKey || e.defaultPrevented) return;
        const scrollport = ag_getActiveEditorScrollport(document);
        if (!scrollport || scrollport.scrollHeight <= scrollport.clientHeight + 1) return;
        const dy = ag_normalizeWheelDelta(e.deltaY, e.deltaMode, scrollport.clientHeight);
        const dx = ag_normalizeWheelDelta(e.deltaX, e.deltaMode, scrollport.clientWidth);
        if (!dy || Math.abs(dx) > Math.abs(dy)) return;
        if (ag_findScrollableSubcontainer(e.target, scrollport, dy, dx)) return;
        if (scrollport.contains(e.target)) {
          if (ag_isTranscriptScrollport(scrollport)) ag_disarmTranscriptFollowUser();
          return;
        }
        if (ag_canScrollInDirection(scrollport, dy)) {
          if (ag_isTranscriptScrollport(scrollport)) ag_disarmTranscriptFollowUser();
          scrollport.scrollTop += dy;
          e.preventDefault();
        }
      }, { passive: false });
      return true;
    };
    if (!attachWheelToMain()) {
      let tries = 0;
      const timer = setInterval(() => {
        tries++;
        if (attachWheelToMain() || tries > 40) clearInterval(timer);
      }, 250);
    }
    const te = pickTranscriptEl();
    if (te) bindFollowPause(te);
    const pt = byId('pane-transcript');
    if (pt) bindFollowPause(pt);
    document.addEventListener('keydown', (e) => {
      const hasModalOpen = !!document.querySelector('.ag-speaker-picker, .ag-rename-menu, .agilo-correction-modal');
      const scrollport = ag_getActiveEditorScrollport(document);
      ag_scrollPaneByKeyboard(e, scrollport, hasModalOpen);
    });
    ag_initScrollMoreCues();
    ag_bindEditorHeightFit();
    if (!ag_bindAudioKeepPlaying()) {
      let audioTries = 0;
      const audioTimer = setInterval(() => {
        audioTries++;
        if (ag_bindAudioKeepPlaying() || audioTries > 40) clearInterval(audioTimer);
      }, 250);
    }
  }
  function ag_bindAudioKeepPlaying() {
    if (window.__agiloAudioKeepBound) return true;
    const audio = byId('agilo-audio');
    if (!audio) return false;
    window.__agiloAudioKeepBound = true;
    let lectureVoulue = !audio.paused && !audio.ended;
    let pauseVoulue = false;
    let triedWhileHidden = false;
    const markUserPause = () => {
      pauseVoulue = true;
      lectureVoulue = false;
    };
    const markUserPlayIntent = () => {
      if (audio.paused || audio.ended) pauseVoulue = false;
      else markUserPause();
    };
    document.addEventListener('click', (e) => {
      const hit = e.target && e.target.closest && e.target.closest('#agilo-play, [data-act="play"]');
      if (hit) markUserPlayIntent();
    }, true);
    document.addEventListener('keydown', (e) => {
      if ((e.key !== ' ' && e.code !== 'Space') || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const tag = String(e.target && e.target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.target && e.target.closest && e.target.closest('#pane-transcript .ag-seg__text, button, a, [role="button"]')) return;
      markUserPlayIntent();
    }, true);
    window.addEventListener('agilo:beforeload', () => {
      markUserPause();
      triedWhileHidden = false;
    });
    audio.addEventListener('play', () => {
      lectureVoulue = true;
      pauseVoulue = false;
    });
    audio.addEventListener('ended', () => {
      lectureVoulue = false;
      pauseVoulue = true;
      triedWhileHidden = false;
    });
    const resume = () => {
      const playAttempt = audio.play();
      if (playAttempt && typeof playAttempt.catch === 'function') playAttempt.catch(() => {});
    };
    audio.addEventListener('pause', () => {
      const hidden = document.hidden || document.visibilityState === 'hidden';
      if (triedWhileHidden) return;
      if (!ag_shouldResumeHiddenAudio({ lectureVoulue, pauseVoulue, hidden, ended: audio.ended })) return;
      triedWhileHidden = true;
      resume();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const stillWanted = lectureVoulue && !pauseVoulue && !audio.ended && audio.paused;
      triedWhileHidden = false;
      if (stillWanted) resume();
    });
    return true;
  }
  function ag_refreshScrollMoreCues() {
    document.querySelectorAll('.ag-scroll-more-cue').forEach((btn) => {
      if (typeof btn.__agiloSyncCue === 'function') btn.__agiloSyncCue();
    });
  }
  function ag_attachScrollMoreCue(scrollport, label) {
    if (!scrollport || !scrollport.parentElement || scrollport.__agiloScrollCueBound) return;
    scrollport.__agiloScrollCueBound = true;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ag-scroll-more-cue';
    btn.hidden = true;
    btn.setAttribute('aria-label', label);
    btn.innerHTML =
      '<svg class="ag-scroll-more-cue__ico" viewBox="0 0 18 18" aria-hidden="true">' +
      '<polyline points="4.25 6.75 9 11.5 13.75 6.75" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>' +
      '<span>' + label + '</span>';
    const sync = () => {
      const pane = scrollport.closest('.edtr-pane, .ag-panel');
      if (pane && !isVisible(pane)) {
        btn.hidden = true;
        return;
      }
      btn.hidden = !ag_hasMoreContentBelow(scrollport, 16);
    };
    btn.__agiloSyncCue = sync;
    btn.addEventListener('click', () => {
      if (ag_isTranscriptScrollport(scrollport)) ag_disarmTranscriptFollowUser();
      const step = Math.max(180, Math.round((scrollport.clientHeight || 600) * 0.7));
      const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      try {
        scrollport.scrollBy({ top: step, behavior: reduceMotion ? 'auto' : 'smooth' });
      } catch {
        scrollport.scrollTop += step;
      }
    });
    scrollport.parentElement.insertBefore(btn, scrollport.nextSibling);
    scrollport.addEventListener('scroll', sync, { passive: true });
    try {
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(sync);
        ro.observe(scrollport);
      }
      let syncTimer = 0;
      const scheduleSync = () => {
        if (syncTimer) return;
        syncTimer = setTimeout(() => { syncTimer = 0; sync(); }, 16);
      };
      const mo = new MutationObserver(scheduleSync);
      mo.observe(scrollport, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
      const pane = scrollport.closest('.edtr-pane, .ag-panel');
      if (pane) {
        const pmo = new MutationObserver(() => { sync(); setTimeout(sync, 160); });
        pmo.observe(pane, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
      }
    } catch { /* ignore */ }
    window.addEventListener('resize', sync, { passive: true });
    requestAnimationFrame(sync);
    setTimeout(sync, 250);
  }
  function ag_initScrollMoreCues() {
    const mount = () => {
      const te = pickTranscriptEl();
      const se = pickSummaryEl();
      if (te) ag_attachScrollMoreCue(te, 'Suite de la transcription');
      if (se) ag_attachScrollMoreCue(se, 'Suite du compte rendu');
      return !!(te && se);
    };
    if (!mount()) {
      let tries = 0;
      const timer = setInterval(() => {
        tries++;
        if (mount() || tries > 30) clearInterval(timer);
      }, 300);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ag_bindEditorScrollNavigation);
  else ag_bindEditorScrollNavigation();
  function applySplitTrimNearCaret() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const n = sel.anchorNode;
    const el = n && (n.nodeType === 1 ? n : n.parentElement);
    const seg = el && el.closest && el.closest('.ag-seg');
    if (!seg) return;
    const prev = (seg.previousElementSibling && seg.previousElementSibling.classList.contains('ag-seg'))
      ? seg.previousElementSibling : null;
    const nextBox = seg.querySelector('.ag-seg__text');
    const prevBox = prev && prev.querySelector('.ag-seg__text');
    if (!nextBox) return;
    const cleaned = trimSplitNewlines(prevBox ? prevBox.textContent : '', nextBox.textContent || '');
    if (prevBox && prevBox.textContent !== cleaned.left) prevBox.textContent = cleaned.left;
    if (nextBox.textContent !== cleaned.right) nextBox.textContent = cleaned.right;
    try { if (typeof window.syncDomToModel === 'function') window.syncDomToModel(); } catch { }
  }
  function bindSplitTrim() {
    if (document.__agiloSplitTrimBound) return;
    document.__agiloSplitTrimBound = true;
    document.addEventListener('click', (e) => {
      if (!e.target.closest || !e.target.closest('.ag-ux-plus')) return;
      if (e.target.closest('.ag-speaker-picker')) return;
      startPlusSpeakerFlow(e);
    }, true);
    document.addEventListener('keydown', (e) => {
      if (!isPlusSpeakerShortcut(e)) return;
      startPlusSpeakerFlow(e);
    }, true);
  }

  function pickTranscriptEl() {
    return byId('transcriptEditor') || byId('ag-transcript') || document.querySelector('[data-editor="transcript"]') || null;
  }
  function pickSummaryEl() {
    return byId('summaryEditor') || byId('ag-summary') || document.querySelector('[data-editor="summary"]') || null;
  }
  const editors = {
    transcript: pickTranscriptEl(),
    summary: pickSummaryEl(),
    conversation: byId('conversationEditor') || byId('ag-conversation') || null
  };

  if (!window.__agiloSummaryMailCopyListener) {
    window.__agiloSummaryMailCopyListener = true;
    window.addEventListener('message', (ev) => {
      try {
        const d = ev.data;
        if (!d || typeof d !== 'object') return;
        if (d.type === 'agilo:summary-mail-copy' && d.ok) {
          if (typeof window.toast === 'function') {
            window.toast(d.mode === 'html' ? 'HTML du mail copié dans le presse-papier' : 'Texte du mail copié');
          }
          return;
        }
        if (d.type === 'agilo:summary-open-chat') {
          if (typeof openChatTab === 'function') openChatTab();
        }
      } catch (_) { }
    });
  }

  /** Clés V3_STRUCT (templates type Valtus) : hors de cette liste, les lignes sont du corps multi-lignes. */
  const __AGILO_V3_STRUCT_KEYS = new Set([
    'candidate_name', 'candidate_gender', 'client_name', 'client_company', 'mission_title', 'role_title',
    'years_exp', 'tjm', 'dispo', 'dispo_literal', 'mobility',
    'bullet1_title', 'bullet1_body', 'bullet2_title', 'bullet2_body', 'bullet3_title', 'bullet3_body',
    'closing_reco'
  ]);

  function agiloParseV3StructInner(raw) {
    if (!raw || !String(raw).trim()) return null;
    const lines = String(raw).replace(/\r/g, '').split('\n');
    const out = {};
    let curKey = null;
    const buf = [];
    const flush = () => {
      if (curKey) out[curKey] = buf.join('\n').trim();
      buf.length = 0;
    };
    for (const line of lines) {
      const m = line.match(/^([a-z][a-z0-9_]*)\s*:\s*(.*)$/i);
      const key = m && m[1] ? m[1].toLowerCase() : '';
      if (m && __AGILO_V3_STRUCT_KEYS.has(key)) {
        flush();
        curKey = key;
        buf.push(m[2] != null ? m[2] : '');
      } else if (curKey) {
        buf.push(line);
      }
    }
    flush();
    return out;
  }

  /** Document iframe ou nœud racine du compte-rendu (ex. #summaryEditor en injection directe). */
  function agiloFindV3StructInRoot(root) {
    if (!root) return null;
    const walkTop = root.nodeType === 9
      ? (root.body || root.documentElement)
      : root;
    if (!walkTop) return null;
    const doc = root.nodeType === 9 ? root : root.ownerDocument;
    if (!doc) return null;
    try {
      const w = doc.createTreeWalker(walkTop, NodeFilter.SHOW_COMMENT, null, false);
      let n;
      while ((n = w.nextNode())) {
        const d = n.data || '';
        if (d.indexOf('V3_STRUCT') !== -1) {
          return d
            .replace(/^\s*V3_STRUCT\s*/i, '')
            .replace(/\s*END_V3_STRUCT\s*$/i, '')
            .trim();
        }
      }
    } catch (e) { /* ignore */ }
    try {
      const html = root.nodeType === 9
        ? (root.documentElement && root.documentElement.innerHTML)
        : (walkTop.innerHTML || (walkTop.textContent && String(root.outerHTML || '')) || '');
      if (html) {
        const m = String(html).match(/V3_STRUCT\s*([\s\S]*?)\s*END_V3_STRUCT/);
        if (m) return m[1].trim();
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  /** Chaîne complète côté API (le round-trip innerHTML de sanitizeHtml efface souvent les commentaires). */
  function agiloFindV3StructInHtmlString(s) {
    if (!s || typeof s !== 'string') return null;
    const m = s.match(/<!--\s*V3_STRUCT\s*([\s\S]*?)\s*END_V3_STRUCT\s*-->/i) ||
      s.match(/V3_STRUCT\s*([\s\S]*?)\s*END_V3_STRUCT/);
    return m ? m[1].trim() : null;
  }

  function agiloEnsureCompteRenduEmailBlockCss(idoc) {
    try {
      if (!idoc.head || idoc.querySelector('link[data-agilo-email-block-css]')) return;
      const link = idoc.createElement('link');
      link.rel = 'stylesheet';
      link.setAttribute('data-agilo-email-block-css', '1');
      link.href = 'https://cdn.jsdelivr.net/gh/Agilotext/Agilotext-Scripts-Public@e689423c29b83ec2c261b729e58b1b49bcb98e75/scripts/pages/editor/agilo-iframe-email-block.css?v=e689423c';
      idoc.head.appendChild(link);
    } catch (e) {
      if (window.AGILO_DEBUG) console.warn('[agilo] email block css', e);
    }
  }

  function agiloV3DataToSubjectLine(data) {
    const segs = ['Présentation de profil'];
    if (data.candidate_name) segs.push('— ' + data.candidate_name);
    if (data.role_title) segs.push('— ' + data.role_title);
    if (data.client_company) segs.push('— ' + data.client_company);
    return segs.join(' ');
  }

  function agiloV3DataToBodyPlain(data) {
    if (!data) return '';
    const lines = ['Bonjour,', ''];
    for (let i = 1; i <= 3; i++) {
      const t = data['bullet' + i + '_title'];
      const b = data['bullet' + i + '_body'];
      if (t) {
        lines.push(t);
        if (b) lines.push(b);
        lines.push('');
      } else if (b) {
        lines.push(b, '');
      }
    }
    const info = [];
    if (data.tjm) info.push('TJM (indicatif) : ' + data.tjm + ' €/jour');
    if (data.dispo_literal || data.dispo) info.push('Disponibilité : ' + (data.dispo_literal || data.dispo));
    if (data.mobility) info.push('Mobilité : ' + data.mobility);
    if (info.length) {
      lines.push(info.join(' · '));
      lines.push('');
    }
    if (data.closing_reco) {
      lines.push(data.closing_reco);
      lines.push('');
    }
    lines.push('Cordialement,');
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function agiloEscHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function agiloSimpleMdInline(text) {
    return agiloEscHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function agiloSimpleMarkdownToHtml(md) {
    const src = String(md == null ? '' : md).replace(/\r/g, '');
    if (!src.trim()) return '';
    const lines = src.split('\n');
    const out = [];
    let inUl = false;
    let inOl = false;
    const closeLists = function () {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (inOl) { out.push('</ol>'); inOl = false; }
    };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i] || '';
      const line = raw.trim();
      if (!line) { closeLists(); continue; }
      const hu = line.match(/^(#{1,6})\s+(.*)$/);
      if (hu) {
        closeLists();
        const lvl = Math.min(6, hu[1].length);
        out.push('<h' + lvl + '>' + agiloSimpleMdInline(hu[2]) + '</h' + lvl + '>');
        continue;
      }
      const lu = line.match(/^[-*]\s+(.*)$/);
      if (lu) {
        if (inOl) { out.push('</ol>'); inOl = false; }
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push('<li>' + agiloSimpleMdInline(lu[1]) + '</li>');
        continue;
      }
      const lo = line.match(/^\d+\.\s+(.*)$/);
      if (lo) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        if (!inOl) { out.push('<ol>'); inOl = true; }
        out.push('<li>' + agiloSimpleMdInline(lo[1]) + '</li>');
        continue;
      }
      closeLists();
      out.push('<p>' + agiloSimpleMdInline(line) + '</p>');
    }
    closeLists();
    return out.join('\n');
  }

  function agiloV3DataToBodyDisplayHtml(data) {
    if (!data) return '';
    const parts = ['<p>' + agiloEscHtml('Bonjour,') + '</p>'];
    for (let i = 1; i <= 3; i++) {
      const t = data['bullet' + i + '_title'];
      const b = data['bullet' + i + '_body'];
      if (t) parts.push('<p><strong>' + agiloSimpleMdInline(t) + '</strong></p>');
      if (b) parts.push('<div class="agilo-v3-mail-bodypre">' + agiloSimpleMarkdownToHtml(b) + '</div>');
    }
    const info = [];
    if (data.tjm) info.push('TJM (indicatif) : ' + data.tjm + ' €/jour');
    if (data.dispo_literal || data.dispo) info.push('Disponibilité : ' + (data.dispo_literal || data.dispo));
    if (data.mobility) info.push('Mobilité : ' + data.mobility);
    if (info.length) parts.push('<p>' + agiloEscHtml(info.join(' · ')) + '</p>');
    if (data.closing_reco) parts.push('<div class="agilo-v3-mail-bodypre">' + agiloSimpleMarkdownToHtml(data.closing_reco) + '</div>');
    parts.push('<p>' + agiloEscHtml('Cordialement,') + '</p>');
    return parts.join('\n');
  }

  function agiloWireCompteRenduEmailBlock(targetDoc, block, subject, bodyPlain) {
    if (!targetDoc || !block) return;
    const su = String(subject || '').trim();
    const bt = String(bodyPlain || '');
    const copyText = 'Objet : ' + su + '\n\n' + bt;
    const gmailUrl = 'https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent(su) + '&body=' + encodeURIComponent(bt);
    const outlookUrl = 'https://outlook.office.com/mail/deeplink/compose?subject=' + encodeURIComponent(su) + '&body=' + encodeURIComponent(bt);
    const mailtoUrl = 'mailto:?subject=' + encodeURIComponent(su) + '&body=' + encodeURIComponent(bt);
    const copyBtn = block.querySelector('.agilo-email-btn-copy');
    const openConversationBtn = block.querySelector('.agilo-summary-open-chat-btn');
    const directGmail = block.querySelector('a[data-agilo-mail-app="gmail"]');
    const directOutlook = block.querySelector('a[data-agilo-mail-app="outlook"]');
    const directDefault = block.querySelector('a[data-agilo-mail-app="default"]');
    const copyIconDefault = copyBtn ? copyBtn.innerHTML : '';
    const copyIconChecked = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="agilo-email-icon copy-icon paste"><path fill="none" d="M0 0h24v24H0z"></path><path fill="currentColor" d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"></path></svg>';
    const toastFn = typeof window.toast === 'function' ? window.toast : function () { };
    if (copyBtn) copyBtn.addEventListener('click', function (e) {
      e.preventDefault();
      (async function () {
        try {
          const copyPlainText = async function () {
            if (navigator.clipboard && window.isSecureContext && typeof navigator.clipboard.writeText === 'function') {
              await navigator.clipboard.writeText(copyText);
              return;
            }
            const ta = document.createElement('textarea');
            ta.value = copyText;
            ta.style.cssText = 'position:fixed;left:-9999px;';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
          };

          let copyMode = 'text';
          const bodyNode = block.querySelector('.agilo-email-block-body');
          const htmlBody = bodyNode ? String(bodyNode.innerHTML || '').trim() : '';
          const htmlPayload = '<div>'
            + '<p><strong>Objet :</strong> ' + agiloEscHtml(su) + '</p>'
            + htmlBody
            + '</div>';

          if (
            navigator.clipboard && window.isSecureContext
            && typeof navigator.clipboard.write === 'function'
            && typeof window.ClipboardItem !== 'undefined'
            && htmlBody
          ) {
            const item = new ClipboardItem({
              'text/plain': new Blob([copyText], { type: 'text/plain' }),
              'text/html': new Blob([htmlPayload], { type: 'text/html' })
            });
            await navigator.clipboard.write([item]);
            copyMode = 'html';
          } else {
            await copyPlainText();
          }

          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'agilo:summary-mail-copy', ok: true, mode: copyMode }, '*');
            }
          } catch (err) { }
          copyBtn.classList.add('agilo-email-btn-copied');
          copyBtn.innerHTML = copyIconChecked;
          toastFn(copyMode === 'html' ? 'Mail copié (mise en forme conservée)' : 'Texte du mail copié');
          setTimeout(function () {
            copyBtn.classList.remove('agilo-email-btn-copied');
            copyBtn.innerHTML = copyIconDefault;
          }, 2000);
        } catch (err) {
          toastFn('Échec de la copie');
        }
      })();
    });
    if (openConversationBtn) {
      openConversationBtn.addEventListener('click', function (e) {
        e.preventDefault();
        try {
          if (typeof openChatTab === 'function') {
            openChatTab();
            return;
          }
        } catch (_) { }
        try {
          if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: 'agilo:summary-open-chat' }, '*');
          }
        } catch (_) { }
      });
    }
    if (directGmail) {
      directGmail.href = gmailUrl;
      directGmail.target = '_blank';
      directGmail.rel = 'noopener noreferrer';
    }
    if (directOutlook) {
      directOutlook.href = outlookUrl;
      directOutlook.target = '_blank';
      directOutlook.rel = 'noopener noreferrer';
    }
    if (directDefault) {
      directDefault.href = mailtoUrl;
      directDefault.removeAttribute('target');
    }
  }

  /**
   * Même présentation que l’e-mail de l’onglet Conversation (carte, copie, menu Gmail/Outlook/mailto).
   */
  function agiloBuildCompteRenduConversationEmailFromV3(targetDoc, data, subject, bodyPlain) {
    const esc = (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const block = targetDoc.createElement('div');
    block.className = 'mail-ready agilo-email-block agilo-email-block--in-summary';
    block.setAttribute('data-agilo-mail-from', 'v3-struct');
    block.setAttribute('data-agilo-v3-compte-rendu-mail', '1');

    const header = targetDoc.createElement('div');
    header.className = 'agilo-email-block-header';
    const label = targetDoc.createElement('span');
    label.className = 'agilo-email-block-label';
    label.textContent = 'Email';
    const tools = targetDoc.createElement('div');
    tools.className = 'agilo-email-block-tools';
    const copyBtn = targetDoc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'agilo-email-btn agilo-email-btn-copy';
    copyBtn.setAttribute('aria-label', 'Copier le mail');
    copyBtn.setAttribute('title', 'Copier le mail');
    copyBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" class="agilo-email-icon copy-icon"><path fill="none" d="M0 0h24v24H0z"></path><rect fill="none" height="24" width="24"></rect><path fill="currentColor" d="M18,2H9C7.9,2,7,2.9,7,4v12c0,1.1,0.9,2,2,2h9c1.1,0,2-0.9,2-2V4C20,2.9,19.1,2,18,2z M18,16H9V4h9V16z M3,15v-2h2v2H3z M3,9.5h2v2H3V9.5z M10,20h2v2h-2V20z M3,18.5v-2h2v2H3z M5,22c-1.1,0-2-0.9-2-2h2V22z M8.5,22h-2v-2h2V22z M13.5,22L13.5,22l0-2h2v0C15.5,21.1,14.6,22,13.5,22z M5,6L5,6l0,2H3v0C3,6.9,3.9,6,5,6z"></path></svg>';
    const directWrap = targetDoc.createElement('div');
    directWrap.className = 'agilo-email-direct-links';
    const gmailSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="52 42 88 66" width="20" height="20" class="agilo-email-logo-gmail"><path fill="#4285f4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6"/><path fill="#34a853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15"/><path fill="#fbbc04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2"/><path fill="#ea4335" d="M72 74V48l24 18 24-18v26L96 92"/><path fill="#c5221f" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2"/></svg>';
    const outlookSvg = '<img src="https://cdn.prod.website-files.com/6815bee5a9c0b57da18354fb/6995e36911a4849150741ca6_Microsoft_Office_Outlook_(2018%E2%80%932024).svg" width="20" height="20" alt="" class="agilo-email-logo-outlook">';
    const defaultMailSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="none" class="agilo-email-logo-default"><path fill-rule="evenodd" clip-rule="evenodd" fill="currentColor" d="M3.75 5.25L3 6V18L3.75 18.75H20.25L21 18V6L20.25 5.25H3.75ZM4.5 7.6955V17.25H19.5V7.69525L11.9999 14.5136L4.5 7.6955ZM18.3099 6.75H5.68986L11.9999 12.4864L18.3099 6.75Z"/></svg>';
    [
      { app: 'gmail', label: 'Gmail', icon: gmailSvg },
      { app: 'outlook', label: 'Outlook', icon: outlookSvg },
      { app: 'default', label: 'Mail', icon: defaultMailSvg }
    ].forEach(function (item) {
      const a = targetDoc.createElement('a');
      a.href = '#';
      a.className = 'agilo-email-btn agilo-email-btn-link';
      a.setAttribute('data-agilo-mail-app', item.app);
      a.setAttribute('aria-label', item.label);
      a.setAttribute('title', item.label);
      a.innerHTML = '<span class="agilo-email-icon">' + item.icon + '</span><span class="agilo-email-link-label">' + item.label + '</span>';
      directWrap.appendChild(a);
    });
    tools.appendChild(copyBtn);
    tools.appendChild(directWrap);
    header.appendChild(label);
    header.appendChild(tools);
    const subjLine = targetDoc.createElement('div');
    subjLine.className = 'agilo-email-block-subject';
    subjLine.innerHTML = '<span class="agilo-email-block-subject-label">Objet</span> ' + esc(subject);
    const bodyWrap = targetDoc.createElement('div');
    bodyWrap.className = 'agilo-email-block-body agilo-email-block-body--md';
    bodyWrap.innerHTML = agiloV3DataToBodyDisplayHtml(data);
    const hint = targetDoc.createElement('div');
    hint.className = 'agilo-email-summary-hint';
    hint.innerHTML = '<p class="agilo-email-summary-hint__text">Pour modifier / copier-coller avant envoi, ouvrez l\'onglet Conversation.</p>';
    const openConversationBtn = targetDoc.createElement('button');
    openConversationBtn.type = 'button';
    openConversationBtn.className = 'agilo-email-btn agilo-summary-open-chat-btn';
    openConversationBtn.setAttribute('aria-label', 'Ouvrir la conversation');
    openConversationBtn.textContent = 'Ouvrir Conversation';
    hint.appendChild(openConversationBtn);
    block.appendChild(header);
    block.appendChild(subjLine);
    block.appendChild(bodyWrap);
    block.appendChild(hint);
    agiloWireCompteRenduEmailBlock(targetDoc, block, subject, bodyPlain);
    return block;
  }

  /**
   * Comptes rendus avec mail uniquement dans &lt;!--V3_STRUCT--&gt; (souvent effacé par sanitizeHtml) :
   * construit la carte e-mail (comme l’onglet Conversation).
   * @param {Document|Element} ctx Document iframe ou conteneur du compte-rendu.
   * @param {string} [rawHtml] HTML brut reçu (injection directe, pour retrouver le bloc si le DOM a perdu les commentaires).
   */
  function agiloMaterializeV3StructMailIfMissing(ctx, rawHtml) {
    try {
      if (!ctx) return;
      const isDoc = ctx.nodeType === 9;
      const searchRoot = isDoc ? (ctx.body || ctx.documentElement) : ctx;
      if (!searchRoot) return;
      if (searchRoot.querySelector('[data-agilo-v3-compte-rendu-mail]')) return;
      if (searchRoot.querySelector('.mail-ready .agilo-email-block')) return;

      var shells = searchRoot.querySelectorAll('.mail-ready');
      for (var si = 0; si < shells.length; si++) {
        var s = shells[si];
        if (s.querySelector('.agilo-email-block')) continue;
        if (s.getAttribute('data-agilo-v3-compte-rendu-mail')) continue;
        var t = (s.textContent || '').replace(/\s/g, ' ').trim();
        if (t.length < 2) s.remove();
      }

      var src = agiloFindV3StructInRoot(isDoc ? ctx : searchRoot);
      if (!src && rawHtml) src = agiloFindV3StructInHtmlString(rawHtml);
      if (!src) return;
      const data = agiloParseV3StructInner(src);
      if (!data) return;
      if (!data.candidate_name && !data.bullet1_title && !data.bullet1_body) return;
      const internal = searchRoot.querySelector('.internal-report');
      if (!internal || !internal.parentNode) return;
      const targetDoc = isDoc ? ctx : (ctx.ownerDocument || document);
      agiloEnsureCompteRenduEmailBlockCss(targetDoc);
      const subject = agiloV3DataToSubjectLine(data);
      const bodyPlain = agiloV3DataToBodyPlain(data);
      const block = agiloBuildCompteRenduConversationEmailFromV3(targetDoc, data, subject, bodyPlain);
      internal.parentNode.insertBefore(block, internal);
      const ab = searchRoot.querySelector('.report-card > .actions-bar');
      if (ab) ab.style.setProperty('display', 'none');
    } catch (e) {
      if (window.AGILO_DEBUG) console.warn('[agilo] materialize v3 struct mail', e);
    }
  }

  /**
   * Compte-rendu HTML (document complet) : le bloc .mail-ready doit apparaître tôt
   * (souvent déplacé sous le long .internal-report par erreur de génération).
   */
  function agiloReorderCompteRenduMailBlock(idoc) {
    try {
      if (!idoc || !idoc.body) return;
      const mail = idoc.querySelector('.mail-ready');
      const internal = idoc.querySelector('.internal-report');
      if (!mail || !internal) return;
      if (internal.compareDocumentPosition(mail) & Node.DOCUMENT_POSITION_FOLLOWING) {
        internal.parentNode.insertBefore(mail, internal);
      }
    } catch (e) {
      if (window.AGILO_DEBUG) console.warn('[agilo] reorder mail block', e);
    }
  }

  /**
   * Surcharge copyMailText / copyMailHtml (templates Valtus & co.) : sélecteur élargi + feedback.
   * S’exécute dans le document de l’iframe.
   */
  function agiloInjectCompteRenduCopyBridge(idoc) {
    if (!idoc || !idoc.body) return;
    const s = idoc.createElement('script');
    s.setAttribute('data-agilo', 'compte-rendu-copy-bridge');
    s.textContent = [
      '(function(){',
      'function _find(){',
      '  var a=document.querySelector(".mail-ready"); if(a) return a;',
      '  a=document.querySelector("[data-agilo-summary-mail]"); if(a) return a;',
      '  var q=document.querySelectorAll(".zone-title, .report-card h2, .report-card h3, .v3-notes h2, .v3-notes h3");',
      '  for(var i=0;i<q.length;i++){ var tx=(q[i].textContent||"").toLowerCase();',
      '    if(/mail|e-?mail|courrier|message|objet\\s*:/.test(tx)&&/pr[eê]t|cop|adress|cher\\s+/.test(tx)){',
      '      var p=q[i].closest("section,article,div"); if(p) return p; } }',
      '  return null;',
      '}',
      'function _ok(mode){ try{ if(window.parent&&window.parent!==window) window.parent.postMessage({type:"agilo:summary-mail-copy",ok:true,mode:mode||"text"},"*");}catch(e){} }',
      'function _fail(){ try{ if(window.parent&&window.parent!==window) window.parent.postMessage({type:"agilo:summary-mail-copy",ok:false,mode:"text"},"*");}catch(e){} }',
      'function _cb(t,mode){ if(navigator.clipboard&&window.isSecureContext) return navigator.clipboard.writeText(t).then(function(){_ok(mode);}).catch(function(){_legacy(t,mode);}); _legacy(t,mode); }',
      'function _legacy(t,mode){ var ta=document.createElement("textarea"); ta.value=t; ta.style.cssText="position:fixed;left:-9999px;"; document.body.appendChild(ta); ta.select(); try{ document.execCommand("copy"); _ok(mode);}catch(e){} document.body.removeChild(ta); }',
      'window.copyMailText=function(){ var el=_find(); if(!el){ alert("Aucun bloc « mail prêt à copier » détecté (souvent la classe .mail-ready manque dans le HTML généré).\\nSélectionnez le texte à la main, ou corrigez le modèle côté serveur."); _fail(); return; }',
      '  try{ el.scrollIntoView({block:"nearest",behavior:"smooth"});}catch(x){} var t=(el.innerText||el.textContent||"").replace(/\\r\\n/g,"\\n").trim(); _cb(t,"text"); };',
      'window.copyMailHtml=function(){ var el=_find(); if(!el){ window.copyMailText(); return; } try{ el.scrollIntoView({block:"nearest",behavior:"smooth"});}catch(x){} var h=(el.outerHTML||"").trim(); _cb(h,"html"); };',
      '})();'
    ].join('');
    idoc.body.appendChild(s);
  }

  // ✅ ISOLATION : Fonction pour injecter le summary dans un iframe si contient des styles globaux
  // ⚠️ IMPORTANT : Placée APRÈS la déclaration de editors et pickSummaryEl()
  function injectSummaryContent(html) {
    const el = editors.summary || pickSummaryEl();
    if (!el || !html) return;

    // Détecter si le HTML contient des styles globaux problématiques
    const hasGlobalStyles = html.includes('<head') ||
      html.includes('<body') ||
      /\*\s*\{/.test(html) ||
      /body\s*\{/.test(html);

    if (hasGlobalStyles) {
      // ✅ STOCKER le HTML brut pour le PDF (Aspose ne peut pas accéder à l'iframe)
      el.setAttribute('data-raw-html', html);
      el.setAttribute('data-is-iframe', 'true');

      // Isoler dans un iframe
      const iframe = document.createElement('iframe');
      iframe.className = 'ag-summary-iframe';
      iframe.style.cssText = 'width:100%; border:none; min-height:max(600px,100svh); background:white;';

      // Vider summaryEditor avant d'ajouter l'iframe
      el.innerHTML = '';
      el.appendChild(iframe);

      // Écrire le contenu dans l'iframe (plus fiable que srcdoc)
      iframe.onload = function () {
        try {
          const idoc = this.contentDocument || this.contentWindow.document;
          idoc.open();
          idoc.write(html);
          idoc.close();

          agiloMaterializeV3StructMailIfMissing(idoc);
          agiloReorderCompteRenduMailBlock(idoc);
          agiloInjectCompteRenduCopyBridge(idoc);

          const ifr = this;
          const resolveSummarySvhFloorPx = () => {
            try {
              const probe = document.createElement('div');
              probe.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:100svh;visibility:hidden;pointer-events:none;';
              document.documentElement.appendChild(probe);
              const h = Math.round(probe.getBoundingClientRect().height);
              probe.remove();
              if (h > 200) return h;
            } catch (e) { /* ignore */ }
            return Math.round(
              typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 880
            );
          };
          const summarySvhFloorPx = resolveSummarySvhFloorPx();
          const scheduleSummaryIframeFit = () => {
            try {
              const body = idoc.body;
              if (!body) return;
              const paneSummary = byId('pane-summary');
              if (paneSummary && !isVisible(paneSummary)) return;
              const root = idoc.documentElement;
              const measured = Math.max(
                body.scrollHeight,
                body.offsetHeight,
                root ? root.scrollHeight : 0,
                root ? root.offsetHeight : 0
              );
              const nextH = Math.max(measured + 24, summarySvhFloorPx);
              ifr.style.height = nextH + 'px';
              ifr.style.minHeight = summarySvhFloorPx + 'px';
              ag_refreshScrollMoreCues();
            } catch (e) {
              console.warn('[Editor] Erreur ajustement hauteur iframe:', e);
            }
          };
          [0, 120, 450, 1400].forEach((ms) => setTimeout(scheduleSummaryIframeFit, ms));
          try {
            const paneSummary = byId('pane-summary');
            if (paneSummary && !ifr.__agiloSummaryFitObserver) {
              const obs = new MutationObserver(() => {
                if (isVisible(paneSummary)) {
                  scheduleSummaryIframeFit();
                  setTimeout(scheduleSummaryIframeFit, 120);
                }
              });
              obs.observe(paneSummary, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
              ifr.__agiloSummaryFitObserver = obs;
            }
            if (typeof ResizeObserver === 'function' && idoc.body && !ifr.__agiloSummaryResizeObserver) {
              const ro = new ResizeObserver(() => scheduleSummaryIframeFit());
              ro.observe(idoc.body);
              ifr.__agiloSummaryResizeObserver = ro;
            }
          } catch { /* ignore */ }
          if (idoc.__agiloSummaryWheelHandler) {
            try { idoc.removeEventListener('wheel', idoc.__agiloSummaryWheelHandler); } catch { /* ignore */ }
          }
          if (idoc.__agiloSummaryKeyHandler) {
            try { idoc.removeEventListener('keydown', idoc.__agiloSummaryKeyHandler); } catch { /* ignore */ }
          }
          idoc.__agiloSummaryWheelHandler = (e) => {
            if (e.ctrlKey || e.defaultPrevented) return;
            const scrollport = ag_getActiveEditorScrollport(document) || pickSummaryEl() || byId('pane-summary');
            if (!scrollport) return;
            const dy = ag_normalizeWheelDelta(e.deltaY, e.deltaMode, scrollport.clientHeight);
            const dx = ag_normalizeWheelDelta(e.deltaX, e.deltaMode, scrollport.clientWidth);
            if (!dy || Math.abs(dx) > Math.abs(dy)) return;
            if (ag_findScrollableSubcontainer(e.target, idoc.body, dy, dx)) return;
            if (idoc.body && idoc.body.scrollHeight > (ifr.clientHeight + 30)) {
              scheduleSummaryIframeFit();
            }
            if (ag_canScrollInDirection(scrollport, dy)) {
              scrollport.scrollTop += dy;
              e.preventDefault();
            }
          };
          idoc.__agiloSummaryKeyHandler = (e) => {
            const hasModalOpen = !!document.querySelector('.ag-speaker-picker, .ag-rename-menu, .agilo-correction-modal');
            const scrollport = ag_getActiveEditorScrollport(document) || pickSummaryEl() || byId('pane-summary');
            ag_scrollPaneByKeyboard(e, scrollport, hasModalOpen);
          };
          idoc.addEventListener('wheel', idoc.__agiloSummaryWheelHandler, { passive: false });
          idoc.addEventListener('keydown', idoc.__agiloSummaryKeyHandler);
          idoc.__agiloSummaryScrollBridgeBound = true;
        } catch (e) {
          console.error('[Editor] Erreur écriture iframe:', e);
          // Fallback : utiliser srcdoc si contentDocument ne fonctionne pas
          try {
            this.srcdoc = html;
          } catch (e2) {
            console.error('[Editor] Erreur srcdoc fallback:', e2);
            // Ne jamais injecter le HTML riche dans le parent : fuite CSS globale
            // (historique : barre d'onglets qui disparaît sur Chromium).
            el.removeAttribute('data-raw-html');
            el.setAttribute('data-is-iframe', 'false');
            el.setAttribute('data-iframe-failed', 'true');
            el.innerHTML =
              '<div class="ag-alert ag-alert--warn" role="alert">' +
              'Impossible d’afficher ce compte rendu de façon isolée. Rechargez la page ou régénérez le compte rendu.' +
              '</div>';
          }
        }
      };

      // Déclencher le chargement si l'iframe est déjà chargé
      if (iframe.contentDocument) {
        iframe.onload();
      }
    } else {
      // ✅ STOCKER aussi le HTML brut pour les templates simples (cohérence)
      el.setAttribute('data-raw-html', html);
      el.setAttribute('data-is-iframe', 'false');

      // ✅ Injection directe (templates simples) - Sanitizer UNIQUEMENT ici
      el.innerHTML = sanitizeHtml(html);
      agiloMaterializeV3StructMailIfMissing(el, html);
    }

    // Appliquer les attributs readonly
    el.setAttribute('contenteditable', 'false');
    el.setAttribute('readonly', 'true');
    el.style.userSelect = 'text';
    el.style.cursor = 'default';
    el.classList.add('ag-summary-readonly');
  }

  // ✅ DÉTECTION ET CORRECTION DU PROBLÈME DE CACHE
  // Vérifie si le HTML devrait être dans un iframe mais ne l'est pas (problème de cache)
  function checkAndFixCacheIssue(html) {
    // Ne vérifier qu'une seule fois par chargement de page
    if (window.__agiloCacheCheckDone) return false;

    const summaryEl = editors.summary || pickSummaryEl();
    if (!summaryEl || !html) return false;

    // Vérifier si on a déjà été rechargé à cause du cache (éviter les boucles infinies)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('_cache_bust') || urlParams.has('_force_reload')) {
      window.__agiloCacheCheckDone = true;
      return false;
    }

    // Détecter si le HTML devrait être dans un iframe
    const shouldBeIframe = html.includes('<head') ||
      html.includes('<body') ||
      /\*\s*\{/.test(html) ||
      /body\s*\{/.test(html);

    if (!shouldBeIframe) return false; // Pas de problème si pas besoin d'iframe

    // Vérifier l'état actuel
    const isIframe = summaryEl.getAttribute('data-is-iframe');
    const hasIframeElement = summaryEl.querySelector('iframe.ag-summary-iframe');

    // Si le HTML devrait être dans un iframe mais ne l'est pas → problème de cache
    if (shouldBeIframe && (isIframe !== 'true' || !hasIframeElement)) {
      console.warn('[Editor] ⚠️ Problème de cache détecté : iframe manquant alors que requis. Rechargement avec cache-buster...');

      // Afficher un message à l'utilisateur (optionnel)
      if (window.toast) {
        window.toast('Mise à jour nécessaire, rechargement en cours...', { duration: 2000 });
      }

      // Marquer comme fait pour éviter les appels multiples
      window.__agiloCacheCheckDone = true;

      // Recharger avec cache-buster après un court délai
      setTimeout(() => {
        const url = new URL(window.location.href);
        url.searchParams.set('_cache_bust', Date.now().toString());
        url.searchParams.set('_force_reload', '1');
        // Utiliser replace pour éviter d'ajouter une entrée dans l'historique
        window.location.replace(url.toString());
      }, 500);

      return true;
    }

    return false;
  }

  // ✅ FONCTION GLOBALE : Récupérer le HTML brut pour le PDF (Aspose)
  // Cette fonction est utilisée par le backend pour récupérer le HTML complet
  // même si le contenu est dans un iframe
  window.getSummaryContentForPDF = function () {
    const summaryEditor = document.getElementById('summaryEditor') ||
      document.getElementById('ag-summary') ||
      document.querySelector('[data-editor="summary"]');

    if (!summaryEditor) return '';

    // Priorité 1 : HTML brut stocké dans data-raw-html (recommandé)
    const rawHtml = summaryEditor.getAttribute('data-raw-html');
    if (rawHtml) {
      return rawHtml;
    }

    // Priorité 2 : Essayer d'extraire de l'iframe (fallback)
    const iframe = summaryEditor.querySelector('.ag-summary-iframe');
    if (iframe && iframe.contentDocument) {
      try {
        const doc = iframe.contentDocument;
        return doc.documentElement.outerHTML;
      } catch (e) {
        console.warn('[Editor] Impossible d\'extraire le contenu de l\'iframe:', e);
      }
    }

    // Priorité 3 : innerHTML normal (templates simples sans iframe)
    return summaryEditor.innerHTML;
  };

  function ensureToastStyle() {
    if (document.getElementById('agilo-toast-style')) return;
    const style = document.createElement('style');
    style.id = 'agilo-toast-style';
    style.textContent = '#toaster,#ag-toasts{position:fixed !important;left:auto !important;right:16px !important;bottom:16px !important;top:auto !important;width:max-content !important;max-width:min(18rem,calc(100vw - 32px)) !important;z-index:100002 !important;display:flex !important;flex-direction:column;align-items:flex-end;gap:8px;margin:0 !important;transform:none !important;pointer-events:none}#toaster .toast,#ag-toasts .toast{pointer-events:auto;margin:0;background:#020202;color:#fff;border-radius:8px;padding:10px 14px;font:500 13px/1.35 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;box-shadow:0 8px 24px rgba(2,2,2,.18)}#toaster .agilo-correction-progress,#ag-toasts .agilo-correction-progress{display:block;width:100%;height:4px;margin-top:8px;border-radius:999px;background:rgba(255,255,255,.28);overflow:hidden}#toaster .agilo-correction-progress__bar,#ag-toasts .agilo-correction-progress__bar{display:block;height:100%;width:0;border-radius:999px;background:#fff}';
    document.head.appendChild(style);
  }
  function placeToaster(tRoot) {
    if (!tRoot) return;
    if (tRoot.parentElement !== document.body) document.body.appendChild(tRoot);
    tRoot.classList.add('ag-toasts');
    ['position', 'fixed', 'left', 'auto', 'right', '16px', 'bottom', '16px', 'top', 'auto', 'width', 'max-content', 'max-width', 'min(18rem, calc(100vw - 32px))', 'z-index', '100002', 'display', 'flex', 'margin', '0', 'transform', 'none'].forEach((value, index, list) => {
      if (index % 2 === 0) tRoot.style.setProperty(value, list[index + 1], 'important');
    });
  }
  function toast(msg) {
    ensureToastStyle();
    let tRoot = byId('toaster') || byId('ag-toasts');
    if (!tRoot) { tRoot = document.createElement('div'); tRoot.id = 'toaster'; tRoot.className = 'toaster ag-toasts'; document.body.appendChild(tRoot); }
    placeToaster(tRoot);
    const div = document.createElement('div'); div.className = 'toast'; div.textContent = msg; tRoot.appendChild(div);
    setTimeout(() => { div.style.opacity = 0; setTimeout(() => div.remove(), 220); }, 2200);
    return div;
  }
  window.toast = window.toast || toast;
  ensureToastStyle();


  const fmtHMS = (s) => {
    s = Math.max(0, Math.floor(Number(s) || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const HH = String(h).padStart(2, '0'), MM = String(m).padStart(2, '0'), SS = String(sec).padStart(2, '0');
    return h ? `${HH}:${MM}:${SS}` : `${MM}:${SS}`;
  };




  /* ====================== Errors / Alerts ====================== */
  function parseMaybeJson(raw, contentType = '') {
    const looksJson =
      (contentType || '').includes('application/json') ||
      /^\s*\{/.test(raw || '');
    if (!looksJson) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  function normCode(code = '') {
    const s = String(code || '')
      .replace(/\s+/g, '_')
      .replace(/[^\w\-.]/g, '_')
      .toUpperCase();
    return s || 'UNKNOWN_ERROR';
  }

  /** Détails techniques pour bloc <details> : javaException, stack, complété par raw si nécessaire. */
  function technicalDetailsFromJson(json, rawFallback = '') {
    if (!json || typeof json !== 'object')
      return String(rawFallback || '').trim();
    const chunks = [];
    const ex = String(json.javaException || '').trim();
    const en = String(json.exceptionName || '').trim();
    if (ex) chunks.push(ex);
    else if (en) chunks.push(en);
    const st = String(json.javaStackTrace || json.exceptionStackTrace || '').trim();
    if (st) chunks.push(st);
    let s = chunks.filter(Boolean).join('\n\n').trim();
    const um = String(json.userErrorMessage || '').trim();
    if (um && s.startsWith(um)) s = s.slice(um.length).replace(/^[\s:]+/, '').trim();
    if (!s && rawFallback) s = String(rawFallback).trim();
    return s;
  }

  function humanizeError({ where = 'summary', code = '', json = null, httpStatus = 0 }) {
    const um = String(json?.userErrorMessage || '').trim();
    if (um) return um;

    const C = normCode(code);
    const isSummary = where === 'summary';

    const tech = `${json?.exceptionName || json?.javaException || ''} ${json?.exceptionStackTrace || json?.javaStackTrace || ''}`;

    if (/CLIENTABORTEXCEPTION|BROKEN PIPE/i.test(tech)) {
      return "La connexion a été interrompue pendant le téléchargement. Réessayez.";
    }
    if (/CONNEXION.*RE-?INITIALIS[ÉE]E/i.test(tech)) {
      return "Connexion ré-initialisée par le correspondant. Réessayez.";
    }

    if (C === 'HTTP_ERROR' && isSummary && (httpStatus === 404 || httpStatus === 204)) {
      return "Aucun compte-rendu disponible pour ce transcript (pas encore généré).";
    }

    const M = {
      ERROR_SUMMARY_TRANSCRIPT_FILE_NOT_EXISTS: "Vous n'avez pas demandé de compte-rendu pour cette transcription.",
      READY_SUMMARY_PENDING: "Résumé en préparation…",
      NOT_READY: "Résumé en préparation…",
      READY_SUMMARY_ON_ERROR: "La génération du compte-rendu a échoué.",
      /** receiveSummary KO utilise error_message = error_summary_on_error (distinct du transcript_status READY_SUMMARY_ON_ERROR). */
      ERROR_SUMMARY_ON_ERROR: "La génération du compte-rendu a échoué.",
      ERROR_TRANSCRIPT_NOT_READY: "Le transcript n'est pas encore prêt.",
      ERROR_TRANSCRIPT_FILE_NOT_EXISTS: "Cette transcription n’est plus sur le serveur. Ce n’est pas le comportement prévu de l’offre Business. Contactez le support avec le numéro du job.",
      ON_ERROR: "Le serveur a signalé une erreur.",
      ERROR_INVALID_TOKEN: "Session expirée ou invalide. Veuillez vous reconnecter.",
      NETWORK_ERROR: "Problème réseau lors de la récupération des données. Veuillez réessayer.",
      BODY_READ_ERROR: "Le chargement du document a été interrompu. Nouvelle tentative en cours…",
      HTTP_ERROR: `Réponse serveur inattendue (HTTP ${httpStatus || '???'})`,
      CANCELLED: "Chargement interrompu (changement de transcript).",
      UNKNOWN_ERROR: "Une erreur est survenue."
    };

    return M[C] || M.UNKNOWN_ERROR;
  }

  // Toujours afficher les sauts de ligne dans le contenteditable
  (function ensurePrewrap() {
    if (!document.getElementById('ag-prewrap')) {
      const s = document.createElement('style'); s.id = 'ag-prewrap';
      s.textContent = '.ag-seg__text{white-space:pre-wrap}';
      document.head.appendChild(s);
    }
  })();
  // Canon CE -> texte visible (div/br -> \n), NBSP -> espace
  window.visibleTextFromBox = window.visibleTextFromBox || function (box) {
    if (!box) return '';
    const clone = box.cloneNode(true);
    clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    const BLOCKS = 'div,p,li,blockquote,pre,section,article,header,footer,h1,h2,h3,h4,h5,h6,ul,ol';
    clone.querySelectorAll(BLOCKS).forEach((el, i) => {
      if (i > 0 || el.previousSibling) el.before('\n');
    });
    return (clone.textContent || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\u00A0/g, ' ');
  };


  function renderAlert(htmlMsg, details = '') {
    const safe = document.createElement('div');
    safe.className = 'ag-alert ag-alert--warn';
    const esc = s => String(s).replace(/[<>&]/g, m => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[m]));
    safe.innerHTML = `
    <div class="ag-alert__title">${esc(htmlMsg)}</div>
    ${details ? `<details class="ag-alert__details"><summary>Détails techniques</summary><pre>${esc(details)}</pre></details>` : ''}
  `;
    return safe;
  }


  async function resolveEmail() {
    // 1. Essayer d'abord les sources directes
    const fromAttr = document.querySelector('[name="memberEmail"]')?.getAttribute('value') || '';
    const fromText = document.querySelector('[data-ms-member="email"]')?.textContent || '';
    let now = (byId('memberEmail')?.value || fromAttr || fromText || window.memberEmail || localStorage.getItem('agilo:username') || '').trim();
    if (now) return now;

    // 2. Essayer Memberstack avec timeout et gestion d'erreur améliorée
    if (window.$memberstackDom?.getMember) {
      try {
        // Timeout pour éviter d'attendre trop longtemps en cas de connexion instable
        const memberstackPromise = window.$memberstackDom.getMember();
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Memberstack timeout')), 5000)
        );

        const r = await Promise.race([memberstackPromise, timeoutPromise]);
        now = (r?.data?.email || '').trim();
        if (now) {
          // Sauvegarder dans localStorage pour les prochaines fois
          try {
            localStorage.setItem('agilo:username', now);
          } catch (e) { }
          return now;
        }
      } catch (err) {
        // Détecter les erreurs réseau spécifiques
        const isNetworkError = err?.code === 'ERR_NETWORK'
          || err?.message?.includes('Network Error')
          || err?.message?.includes('ERR_ADDRESS_UNREACHABLE')
          || err?.message?.includes('timeout')
          || err?.name === 'NetworkError';

        if (window.AGILO_DEBUG || isNetworkError) {
          console.warn('[agilo] getMember error (Memberstack non accessible):', err);
        }
        // En cas d'erreur réseau, on continue avec les fallbacks
      }
    }

    // 3. Dernier recours : vérifier localStorage
    const lastChance = localStorage.getItem('agilo:username');
    if (lastChance) return lastChance.trim();

    return '';
  }
  function readAuthSnapshot() {
    const edition = (editorRoot?.dataset.edition || EDITION || 'ent').trim();
    const email = editorRoot?.dataset.username
      || byId('memberEmail')?.value
      || document.querySelector('[name="memberEmail"]')?.value
      || localStorage.getItem('agilo:username')
      || window.memberEmail
      || '';
    const key = tokenKey(email, edition);
    const token = editorRoot?.dataset.token
      || window.globalToken
      || localStorage.getItem(key)
      || localStorage.getItem('agilo:token')
      || '';
    return { username: (email || '').trim(), token: token || '', edition, KEY: key };
  }
  function waitForTokenEvent(ms = 8000, email = '', edition = '') {
    return new Promise(res => {
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; res(null); } }, ms);
      const h = (e) => {
        if (done) return;
        const d = e?.detail || {};
        const okEmail = email ? (String(d.email || '').toLowerCase() === String(email).toLowerCase()) : true;
        const okEd = edition ? (String(d.edition || '').toLowerCase() === String(edition).toLowerCase()) : true;
        if (d.token && okEmail && okEd) {
          done = true; clearTimeout(timer);
          res({ username: d.email, token: d.token, edition: String(d.edition || edition) });
        }
      };
      window.addEventListener('agilo:token', h, { once: true, passive: true });
    });
  }
  async function ensureAuth() {
    let auth = readAuthSnapshot();
    if (!auth.username) auth.username = await resolveEmail();

    if (!auth.token && auth.username) {
      if (typeof window.getToken === 'function') {
        try { window.getToken(auth.username, auth.edition); } catch { }
      }
      const fromEvt = await waitForTokenEvent(8000, auth.username, auth.edition);
      if (fromEvt?.token) {
        auth.token = fromEvt.token;
        try { localStorage.setItem(auth.KEY, auth.token); } catch { }
        window.globalToken = auth.token;
      } else {
        const snap = readAuthSnapshot();
        if (snap.token) auth = snap;
      }
    }

    if (auth.username) { try { localStorage.setItem('agilo:username', auth.username); } catch { } }
    try { localStorage.setItem('agilo:edition', auth.edition); } catch { }
    return auth;
  }
  async function refreshToken(auth) {
    if (!auth?.username) return '';
    try { localStorage.removeItem(auth.KEY); } catch { }
    if (typeof window.getToken === 'function') {
      try { window.getToken(auth.username, auth.edition); } catch { }
    }
    const evt = await waitForTokenEvent(8000, auth.username, auth.edition);
    const tok = evt?.token || window.globalToken || '';
    if (tok) {
      try { localStorage.setItem(auth.KEY, tok); } catch { }
      window.globalToken = tok;
    }
    return tok || '';
  }

  async function fetchWithTimeout(url, opts = {}) {
    const { timeout = 20000, signal } = opts;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    const composite = new AbortController();
    function linkAbort(src) {
      if (!src) return;
      if (src.aborted) composite.abort();
      src.addEventListener('abort', () => composite.abort(), { once: true });
    }
    linkAbort(signal);
    linkAbort(ctrl.signal);
    try {
      return await fetch(url, { ...opts, signal: composite.signal, credentials: 'omit', cache: 'no-store' });
    } finally { clearTimeout(t); }
  }

  let lastNetToast = 0;
  const netToast = msg => { const now = Date.now(); if (now - lastNetToast > 15000) { lastNetToast = now; toast(msg); } };

  async function apiGetWithRetry(kind, jobId, auth, retryCount = 0, signal) {
    const base =
      (kind === 'summary')
        ? `${API_BASE}/receiveSummary?jobId=${encodeURIComponent(jobId)}&username=${encodeURIComponent(auth.username)}&token=${encodeURIComponent(auth.token)}&edition=${encodeURIComponent(auth.edition)}`
        : `${API_BASE}/receiveTextJson?jobId=${encodeURIComponent(jobId)}&username=${encodeURIComponent(auth.username)}&token=${encodeURIComponent(auth.token)}&edition=${encodeURIComponent(auth.edition)}`;

    const url = (kind === 'summary') ? (base + '&format=html') : base;

    let r, raw;
    try {
      const TIMEOUT_MS = (kind === 'transcript') ? 45000 : 20000;
      r = await fetchWithTimeout(url, { signal, timeout: TIMEOUT_MS });
      raw = await r.text();
    } catch (e) {
      const errDetail = `${e?.name}: ${e?.message}`;
      console.error(`[agilo:fetch] ${kind} job=${jobId} retry=${retryCount}: ${errDetail}`);
      if (e?.name === 'AbortError') {
        return { ok: false, code: 'CANCELLED', httpStatus: 0, json: null, raw: '' };
      }
      if (retryCount < 2) {
        netToast('Connexion instable, nouvelle tentative…');
        await wait(2000 * Math.pow(2, retryCount));
        return apiGetWithRetry(kind, jobId, auth, retryCount + 1, signal);
      }
      return { ok: false, code: 'NETWORK_ERROR', httpStatus: 0, json: null, raw: '', _debug: errDetail };
    }

    if (!r.ok) {
      if ((r.status === 401 || r.status === 403) && retryCount < 3) {
        const nt = await refreshToken(auth);
        if (nt) {
          auth.token = nt;
          await wait(400 * Math.pow(1.5, retryCount));
          return apiGetWithRetry(kind, jobId, auth, retryCount + 1, signal);
        }
      }
      return { ok: false, code: 'HTTP_ERROR', httpStatus: r.status, json: parseMaybeJson(raw, r.headers.get('content-type') || ''), raw };
    }

    const ct = r.headers.get('content-type') || '';
    const json = parseMaybeJson(raw, ct);

    // ⚠️ PROTECTION : Si le JSON est mal formé mais contient une erreur explicite, on force le KO
    if (!json && (raw.includes('"status": "KO"') || raw.includes('"status":"KO"') || raw.includes('"errorMessage"'))) {
      const fallbackJson = { status: 'KO', errorMessage: 'INVALID_JSON_RESPONSE', exceptionStackTrace: raw };
      return { ok: false, code: 'API_ERROR_BAD_JSON', httpStatus: r.status, json: fallbackJson, raw };
    }

    if (json && (json.status === 'KO' || json.errorMessage)) {
      const code = String(json.errorMessage || json.status || '').toLowerCase();
      const tech = (json?.exceptionName || json?.javaException || '') + ' ' + (json?.exceptionStackTrace || json?.javaStackTrace || '');
      if (retryCount < 3) {
        if (/invalid[_-]?token/.test(code)) {
          const nt = await refreshToken(auth);
          if (nt) {
            auth.token = nt;
            await wait(500 * Math.pow(1.5, retryCount));
            return apiGetWithRetry(kind, jobId, auth, retryCount + 1, signal);
          }
        } else if (/CLIENTABORTEXCEPTION|BROKEN PIPE/i.test(tech) || /CONNEXION.*RE-?INITIALIS[ÉE]E/i.test(tech)) {
          netToast('Connexion interrompue détectée. Réessai automatique...');
          await wait(1000 * Math.pow(2, retryCount));
          return apiGetWithRetry(kind, jobId, auth, retryCount + 1, signal);
        }
      }
      return { ok: false, code: json.errorMessage || json.status || 'UNKNOWN_ERROR', json, raw };
    }

    return { ok: true, payload: raw, contentType: ct };
  }


  function sanitizeHtml(html) {
    const div = document.createElement('div');
    div.innerHTML = html || '';
    div.querySelectorAll('script, style, link[rel="stylesheet"], iframe, object, embed').forEach(n => n.remove());
    div.querySelectorAll('*').forEach(n => {
      [...n.attributes].forEach(a => {
        const name = a.name.toLowerCase();
        const val = String(a.value || '');
        if (name.startsWith('on') || /^javascript:/i.test(val)) n.removeAttribute(a.name);
      });
    });
    return div.innerHTML;
  }
  function isBlankHtml(html) {
    const s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim();
    return s.length === 0;
  }

  function enableLink(el, href) {
    if (!el) return;
    if (el.__agiloBlocker) { el.removeEventListener('click', el.__agiloBlocker); el.__agiloBlocker = null; }
    el.classList.remove('is-disabled');
    el.removeAttribute('aria-disabled');
    el.removeAttribute('title');
    el.setAttribute('href', href);
    el.setAttribute('target', '_blank');
  }
  function disableLink(el, msg = 'Indisponible') {
    if (!el) return;
    if (el.__agiloBlocker) el.removeEventListener('click', el.__agiloBlocker);
    el.__agiloBlocker = (e) => { e.preventDefault(); toast(msg); };
    el.addEventListener('click', el.__agiloBlocker);
    el.classList.add('is-disabled');
    el.setAttribute('aria-disabled', 'true');
    el.setAttribute('title', msg);
    el.removeAttribute('target');
    el.setAttribute('href', 'javascript:void(0)');
  }
  function updateDownloadLinks(jobId, auth, { summaryEmpty = false } = {}) {
    const dl = {
      t_txt: $('.download_wrapper-link_transcript_txt'),
      t_rtf: $('.download_wrapper-link_transcript_rtf'),
      t_doc: $('.download_wrapper-link_transcript_doc'),
      t_docx: $('.download_wrapper-link_transcript_docx'),
      t_pdf: $('.download_wrapper-link_transcript_pdf'),
      s_txt: $('.download_wrapper-link_summary_txt'),
      s_rtf: $('.download_wrapper-link_summary_rtf'),
      s_doc: $('.download_wrapper-link_summary_doc'),
      s_docx: $('.download_wrapper-link_summary_docx'),
      s_pdf: $('.download_wrapper-link_summary_pdf')
    };
    if (!jobId || !auth?.username || !auth?.token) return;

    const baseQ = `jobId=${encodeURIComponent(jobId)}&username=${encodeURIComponent(auth.username)}&token=${encodeURIComponent(auth.token)}&edition=${encodeURIComponent(auth.edition)}`;

    enableLink(dl.t_txt, `${API_BASE}/receiveText?${baseQ}&format=txt`);
    enableLink(dl.t_rtf, `${API_BASE}/receiveText?${baseQ}&format=rtf`);
    enableLink(dl.t_doc, `${API_BASE}/receiveText?${baseQ}&format=doc`);
    enableLink(dl.t_docx, `${API_BASE}/receiveText?${baseQ}&format=docx`);
    enableLink(dl.t_pdf, `${API_BASE}/receiveText?${baseQ}&format=pdf`);

    if (summaryEmpty) {
      ['s_txt', 's_rtf', 's_doc', 's_docx', 's_pdf'].forEach(k => disableLink(dl[k], 'Résumé non disponible pour le moment'));
    } else {
      enableLink(dl.s_txt, `${API_BASE}/receiveSummary?${baseQ}&format=html`);
      enableLink(dl.s_rtf, `${API_BASE}/receiveSummary?${baseQ}&format=rtf`);
      enableLink(dl.s_doc, `${API_BASE}/receiveSummary?${baseQ}&format=doc`);
      enableLink(dl.s_docx, `${API_BASE}/receiveSummary?${baseQ}&format=docx`);
      enableLink(dl.s_pdf, `${API_BASE}/receiveSummary?${baseQ}&format=pdf`);
    }

    const share = byId('shareLink');
    if (share) {
      const u = new URL(share.href || location.href);
      u.searchParams.set('jobId', jobId);
      u.searchParams.set('edition', auth.edition);
      share.href = u.toString();
    }
  }

  window._segments = Array.isArray(window._segments) ? window._segments : [];
  let _activeSeg = -1;
  let _selectedSegs = new Set();
  let _anchorSeg = -1;
  let _bulkBar = null, _bulkBarCount = null, _bulkDelBtn = null, _bulkRenameBtn = null, _bulkCopyBtn = null, _bulkReason = null;
  let _activeSelectionPickerClose = null;
  let _selectionRevision = 0;
  let __mode = 'plain';

  function scrollToActivePlaybackSegment({ force = false } = {}) {
    const follow = _transcriptFollow;
    if (!follow || !follow.armed) return;
    if (__mode !== 'structured') return;
    const root = editors.transcript;
    const audio = byId('agilo-audio');
    if (!root || !audio || !Array.isArray(window._segments) || !window._segments.length) return;
    const k = resolveActiveSegmentIndex(audio.currentTime || 0, window._segments, _activeSeg);
    if (k < 0) return;
    const el = getSegList(root)[k];
    if (!el) return;
    if (k !== _activeSeg) {
      if (_activeSeg >= 0) getSegList(root)[_activeSeg]?.classList.remove('is-active');
      _activeSeg = k;
    }
    el.classList.add('is-active');
    const pane = el.closest('.edtr-pane, .ag-panel, #pane-transcript, #pane-summary, #pane-chat');
    const container = agiloFindScrollContainer(el) || agiloFindScrollContainer(pane) || pane;
    bindFollowPause(container);
    const outOfView = agiloIsOutOfView(el, container, { top: 100, bottom: 120 });
    if (!force && !follow.shouldScroll(outOfView)) return;
    follow.beginProgrammatic(700);
    agiloScrollIntoView(el, { allowWindow: false });
    if (container && typeof container.addEventListener === 'function') {
      if (container.__agiloFollowProgTimer) clearTimeout(container.__agiloFollowProgTimer);
      const finishProgrammatic = () => {
        if (container.__agiloFollowProgTimer) {
          clearTimeout(container.__agiloFollowProgTimer);
          container.__agiloFollowProgTimer = 0;
        }
        follow.endProgrammatic();
      };
      container.addEventListener('scrollend', finishProgrammatic, { once: true, passive: true });
      container.__agiloFollowProgTimer = setTimeout(finishProgrammatic, 700);
    } else {
      requestAnimationFrame(() => { follow.endProgrammatic(); });
    }
  }

  const _transcriptFollow = createFollowController({
    onChange(armed) {
      dispatchTranscriptFollow(armed);
      if (armed) scrollToActivePlaybackSegment({ force: true });
    }
  });
  window.AgiloTranscriptFollow = _transcriptFollow;
  bindFollowPause(pickTranscriptEl());
  bindFollowPause(byId('pane-transcript'));

  function syncDomToModel() {
    const root = editors.transcript;
    if (!root) return false;
    const rows = Array.from(getSegList(root));
    if (rows.length) {
      const oldById = new Map((Array.isArray(window._segments) ? window._segments : []).map(s => [String(s.id), s]));
      const ids = new Set();
      const next = [];
      for (const segEl of rows) {
        const id = String(segEl.dataset.id || '').trim();
        const box = segEl.querySelector('.ag-seg__text');
        const label = segEl.querySelector('.speaker');
        const speaker = String(segEl.dataset.speaker || '').trim();
        const start = Number(segEl.dataset.start);
        const end = Number(segEl.dataset.end);
        const shown = String(label && label.textContent || '').trim();
        const labelDrift = label && !label.classList.contains('is-placeholder')
          && shown !== speaker
          && shown !== displaySpeakerLabel(speaker);
        if (!id || ids.has(id) || !box || (__mode === 'structured' && !label) || segEl.dataset.start == null || segEl.dataset.end == null ||
            !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start ||
            labelDrift) {
          window.__agiloTranscriptModelSyncError = 'Segment affiché incomplet ou incohérent';
          return false;
        }
        ids.add(id);
        next.push({ ...oldById.get(id), id, start, end, speaker,
          text:window.visibleTextFromBox(box), lang:segEl.getAttribute('lang') || oldById.get(id)?.lang || '' });
      }
      window._segments = next;
    } else {
      const plain = root.querySelector('.ag-plain');
      if (!plain || !Array.isArray(window._segments) || !window._segments[0]) return false;
      window._segments[0].text = window.visibleTextFromBox(plain);
    }
    window.__agiloTranscriptModelSyncError = '';
    return true;
  }
  window.syncDomToModel = syncDomToModel;

  const NUCLEO_PATHS = {
    pencil: '<path d="M13.953 7.57799L15.062 6.46898C15.648 5.88298 15.648 4.93298 15.062 4.34798L13.653 2.93898C13.067 2.35298 12.117 2.35298 11.532 2.93898L10.423 4.04799L13.953 7.57799Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M8.6544 5.81461L4.147 10.322C3.897 10.572 3.718 10.884 3.627 11.226L2.5 15.499L6.773 14.372C7.115 14.282 7.427 14.102 7.677 13.852L12.1844 9.3446" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M10.4044 7.56461L6.26501 11.704" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    search: '<path d="M15.75 15.75L11.6386 11.6386" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M7.75 13.25C10.7875 13.25 13.25 10.7875 13.25 7.75C13.25 4.7125 10.7875 2.25 7.75 2.25C4.7125 2.25 2.25 4.7125 2.25 7.75C2.25 10.7875 4.7125 13.25 7.75 13.25Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    meeting: '<path d="M5.75 8.25049C6.8546 8.25049 7.75 7.35549 7.75 6.25049C7.75 5.14549 6.8546 4.25049 5.75 4.25049C4.6454 4.25049 3.75 5.14549 3.75 6.25049C3.75 7.35549 4.6454 8.25049 5.75 8.25049Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M9.60903 15.1225C10.132 14.9475 10.439 14.3785 10.245 13.8635C9.56003 12.0455 7.80903 10.7515 5.75103 10.7515C3.69303 10.7515 1.94203 12.0455 1.25703 13.8635C1.06303 14.3795 1.37003 14.9485 1.89303 15.1225C2.85503 15.4435 4.17403 15.7505 5.75203 15.7505C7.33003 15.7505 8.64803 15.4435 9.60903 15.1225Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    plus: '<line x1="9" y1="3.25" x2="9" y2="14.75" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/><line x1="3.25" y1="9" x2="14.75" y2="9" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>',
    userPlus: '<path d="M9 7.2505C10.5188 7.2505 11.75 6.0195 11.75 4.5005C11.75 2.9815 10.5188 1.7505 9 1.7505C7.4812 1.7505 6.25 2.9815 6.25 4.5005C6.25 6.0195 7.4812 7.2505 9 7.2505Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M17.25 14.7505H12.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M14.75 12.2505V17.2505" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M12.2164 10.677C11.2752 10.102 10.1839 9.7505 8.99999 9.7505C6.44899 9.7505 4.26099 11.2805 3.29099 13.4705C2.92599 14.2955 3.37799 15.2444 4.23799 15.5154C5.46299 15.9014 7.08389 16.2495 8.99999 16.2495C9.22329 16.2495 9.43029 16.2319 9.64399 16.2214" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
    check: '<polyline points="2.75 9.25 6.75 14.25 15.25 3.75" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>'
  };
  function nucleoIcon(name, className) {
    const paths = NUCLEO_PATHS[name] || '';
    const cls = className ? ` class="${className}"` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" fill="none"${cls} aria-hidden="true">${paths}</svg>`;
  }

  function buildRenameBtn() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Renommer');
    btn.className = 'rename-btn absolute';
    btn.innerHTML = nucleoIcon('pencil', 'icon-1x1-small-5');
    return btn;
  }

  /* --- COULEURS AUTOMATIQUES LOCUTEURS (Palette Agilotext Extended) --- */
  /* Gère une infinité de participants par rotation modulo 20 */
  const SPK_COLORS = [
    // 1. Les Piliers (Marque)
    '#174a96', '#fd7e14', '#1c661a', '#a82633',
    // 2. Les Secondaires "Corporate"
    '#6f42c1', '#0891b2', '#b45309', '#be185d',
    // 3. Les Complémentaires "Soft"
    '#0ea5e9', '#15803d', '#d946ef', '#854d0e',
    '#4b5563', '#4338ca', '#0f766e', '#9f1239',
    '#a16207', '#7c2d12', '#374151', '#1d4ed8'
  ];

  let _speakerColorMap = Object.create(null);

  function syncSpeakerColors(prev, names, paletteSize) {
    const size = Math.max(1, Number(paletteSize) || 1);
    const source = prev && typeof prev === 'object' ? prev : {};
    const incoming = [];
    const seen = Object.create(null);
    (Array.isArray(names) ? names : []).forEach((raw) => {
      const name = String(raw ?? '').trim();
      if (!name || seen[name]) return;
      seen[name] = 1;
      incoming.push(name);
    });
    const next = Object.create(null);
    const used = Object.create(null);
    incoming.forEach((name) => {
      if (!Object.prototype.hasOwnProperty.call(source, name)) return;
      const idx = ((Number(source[name]) % size) + size) % size;
      next[name] = idx;
      used[idx] = 1;
    });
    let overflow = 0;
    incoming.forEach((name) => {
      if (Object.prototype.hasOwnProperty.call(next, name)) return;
      let idx = -1;
      for (let i = 0; i < size; i++) {
        if (!used[i]) { idx = i; break; }
      }
      if (idx < 0) {
        idx = overflow % size;
        overflow += 1;
      }
      next[name] = idx;
      used[idx] = 1;
    });
    return next;
  }

  function speakerColorIndex(map, name, paletteSize) {
    const size = Math.max(1, Number(paletteSize) || 1);
    const t = String(name ?? '').trim();
    if (!t) return -1;
    const table = map && typeof map === 'object' ? map : {};
    if (Object.prototype.hasOwnProperty.call(table, t)) {
      const idx = Number(table[t]);
      if (!Number.isFinite(idx)) return 0;
      return ((idx % size) + size) % size;
    }
    const used = Object.create(null);
    Object.keys(table).forEach((key) => { used[table[key]] = 1; });
    for (let i = 0; i < size; i++) if (!used[i]) return i;
    return 0;
  }

  function refreshSpeakerColors(segments) {
    const names = (Array.isArray(segments) ? segments : []).map((s) => s && s.speaker);
    _speakerColorMap = syncSpeakerColors(_speakerColorMap, names, SPK_COLORS.length);
  }

  function getSpeakerColor(name) {
    const t = String(name ?? '').trim();
    if (!t) return '#666';
    return SPK_COLORS[speakerColorIndex(_speakerColorMap, t, SPK_COLORS.length)];
  }

  const UNDO_MAX = 20;
  const _undoStack = [];
  let _undoSaveTimer = null;

  function getSegList(root) {
    if (!root) return [];
    return root.querySelectorAll(':scope > .ag-seg');
  }
  function getSegIndex(root, segEl) {
    return Array.prototype.indexOf.call(getSegList(root), segEl);
  }

  function hideUndoToasts() {
    const tRoot = byId('toaster') || byId('ag-toasts');
    if (tRoot) tRoot.querySelectorAll('.toast--undo').forEach(n => n.remove());
  }
  function hideUndoBar() { hideUndoToasts(); }

  function scheduleUndoExpiry() {
    clearTimeout(_undoSaveTimer);
    if (_undoStack.length === 0) return;
    _undoSaveTimer = setTimeout(() => {
      const skipSave = _undoStack.some((entry) => entry && entry.skipAutoSave);
      _undoStack.length = 0;
      hideUndoBar();
      if (!skipSave && typeof window.agiloSaveNow === 'function') window.agiloSaveNow();
    }, 4500);
  }

  function showUndoBar() {
    hideUndoToasts();
    const entry = _undoStack[_undoStack.length - 1];
    if (!entry) return;
    const msg = entry.label || 'Action effectuée';
    const t = toast(msg + ' — <button class="ag-undo-link" style="color:#fff;text-decoration:underline;background:none;border:none;padding:0;cursor:pointer;font:inherit;">Annuler</button>', 4000);
    if (t) {
      t.classList.add('toast--undo');
      const btn = t.querySelector('.ag-undo-link');
      if (btn) btn.onclick = (e) => { e.preventDefault(); applyUndo(); };
    }
  }

  function syncSelectedClasses() {
    const root = editors.transcript; if (!root) return;
    const segs = getSegList(root);
    segs.forEach((el) => { el.classList.remove('is-selected'); });
    _selectedSegs.forEach((i) => { if (segs[i]) segs[i].classList.add('is-selected'); });
  }

  // Compare the saved labels as-is. Trimming is used only to reject an empty label.
  function selectionStatusForSegments(indices, segments) {
    const selected = Array.from(indices).sort((a, b) => a - b);
    if (!Array.isArray(segments) || selected.some(i => !Number.isInteger(i) || i < 0 || i >= segments.length)) {
      return { eligible: false, selected, reason: 'La sélection a changé. Recommencez.' };
    }
    const labels = selected.map(i => String(segments[i]?.speaker ?? ''));
    if (labels.some(label => !label.trim())) {
      return { eligible: false, selected, displayLabel: 'locuteur non renseigné', reason: 'Un passage sélectionné est sans locuteur.' };
    }
    if (labels.some(label => label !== labels[0])) {
      return { eligible: false, selected, displayLabel: 'locuteurs différents', reason: 'Locuteurs différents (casse et espaces compris).' };
    }
    const displayLabel = labels.length ? `« ${displaySpeakerLabel(labels[0])} »` : '';
    if (selected.length < 2) return { eligible: false, selected, displayLabel, reason: 'Sélectionnez au moins 2 passages.' };
    return { eligible: true, selected, oldName: labels[0], displayLabel, reason: '' };
  }

  function currentSelectionStatus() {
    const status = selectionStatusForSegments(_selectedSegs, window._segments);
    const root = editors.transcript;
    if (status.eligible && (!root || status.selected.some(i => !getSegList(root)[i] || !getSegList(root)[i].classList.contains('ag-seg')))) {
      return { ...status, eligible: false, reason: 'La sélection a changé. Recommencez.' };
    }
    return status;
  }

  function captureSelectionSnapshot() {
    const status = currentSelectionStatus();
    if (!status.eligible) return null;
    const root = editors.transcript;
    return {
      ...status,
      revision: _selectionRevision,
      refs: status.selected.map(i => window._segments[i]),
      nodes: status.selected.map(i => getSegList(root)[i])
    };
  }

  function isSelectionSnapshotCurrent(snapshot) {
    if (!snapshot || snapshot.revision !== _selectionRevision) return false;
    const current = currentSelectionStatus();
    const root = editors.transcript;
    return current.eligible && current.oldName === snapshot.oldName
      && current.selected.length === snapshot.selected.length
      && current.selected.every((i, pos) => i === snapshot.selected[pos]
        && window._segments[i] === snapshot.refs[pos]
        && getSegList(root)[i] === snapshot.nodes[pos]);
  }

  function clearSegSelection() {
    if (_activeSelectionPickerClose) _activeSelectionPickerClose(false);
    const root = editors.transcript;
    if (root) root.querySelectorAll('.ag-seg.is-selected').forEach((el) => { el.classList.remove('is-selected'); });
    _selectedSegs.clear();
    _anchorSeg = -1;
    _selectionRevision++;
    if (_bulkBar) _bulkBar.setAttribute('hidden', '');
  }

  function updateBulkBar() {
    if (!_bulkBar) ensureBulkBar();
    if (!_bulkBar) return;
    if (_selectedSegs.size === 0) {
      _bulkBar.setAttribute('hidden', '');
      return;
    }
    const status = currentSelectionStatus();
    if (_bulkBarCount) {
      const n = _selectedSegs.size;
      _bulkBarCount.textContent = `${n} passage${n > 1 ? 's' : ''} sélectionné${n > 1 ? 's' : ''}`
        + (status.displayLabel ? ` · ${status.displayLabel}` : '');
    }
    if (_bulkRenameBtn) _bulkRenameBtn.disabled = !status.eligible;
    if (_bulkReason) {
      _bulkReason.textContent = status.reason;
      _bulkReason.hidden = !status.reason;
    }
    _bulkBar.removeAttribute('hidden');
  }

  function ensureBulkBar() {
    if (_bulkBar) return;
    const root = editors.transcript; if (!root) return;
    const host = root.closest('#pane-transcript, .edtr-pane, [id$="transcript"]') || document.body;
    _bulkBar = document.createElement('div');
    _bulkBar.id = 'agilo-bulk-bar';
    _bulkBar.setAttribute('hidden', '');
    _bulkBar.setAttribute('role', 'toolbar');
    _bulkBar.setAttribute('aria-label', 'Actions sur les passages sélectionnés');
    _bulkBarCount = document.createElement('span');
    _bulkBarCount.className = 'agilo-bulk-bar__count';
    _bulkBarCount.setAttribute('aria-live', 'polite');
    _bulkReason = document.createElement('span');
    _bulkReason.id = 'agilo-bulk-reason';
    _bulkReason.className = 'agilo-bulk-bar__reason';
    _bulkReason.hidden = true;
    _bulkRenameBtn = document.createElement('button');
    _bulkRenameBtn.type = 'button';
    _bulkRenameBtn.className = 'agilo-bulk-bar__btn agilo-bulk-bar__btn--rename';
    _bulkRenameBtn.textContent = 'Renommer la sélection';
    _bulkRenameBtn.setAttribute('aria-describedby', 'agilo-bulk-reason');
    _bulkRenameBtn.addEventListener('click', () => { openSelectedRename(); });
    _bulkDelBtn = document.createElement('button');
    _bulkDelBtn.type = 'button';
    _bulkDelBtn.className = 'agilo-bulk-bar__btn';
    _bulkDelBtn.textContent = 'Supprimer la sélection';
    _bulkDelBtn.addEventListener('click', () => { deleteSelectedSegments({ requireConfirm: true }); });
    _bulkCopyBtn = document.createElement('button');
    _bulkCopyBtn.type = 'button';
    _bulkCopyBtn.className = 'agilo-bulk-bar__btn';
    _bulkCopyBtn.textContent = 'Copier le texte';
    _bulkCopyBtn.addEventListener('click', async () => {
      const payload = copySelectedTranscriptText();
      if (!payload) return;
      try {
        if (navigator.clipboard && window.isSecureContext && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(payload);
        } else {
          const ta = document.createElement('textarea');
          ta.value = payload;
          ta.style.cssText = 'position:fixed;left:-9999px;';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        toast('Texte copié');
      } catch {
        toast('Copie impossible');
      }
    });
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'agilo-bulk-bar__btn agilo-bulk-bar__btn--clear';
    clear.textContent = 'Effacer la sélection';
    clear.addEventListener('click', clearSegSelection);
    _bulkBar.appendChild(_bulkBarCount);
    _bulkBar.appendChild(_bulkRenameBtn);
    _bulkBar.appendChild(_bulkCopyBtn);
    _bulkBar.appendChild(_bulkDelBtn);
    _bulkBar.appendChild(clear);
    _bulkBar.appendChild(_bulkReason);
    host.appendChild(_bulkBar);
  }

  function deleteSelectedSegments({ requireConfirm = true } = {}) {
    const root = editors.transcript; if (!root) return false;
    if (_selectedSegs.size === 0) return false;
    const asc = Array.from(_selectedSegs).sort((a, b) => a - b);
    const nSel = asc.length;
    if (!window._segments || window._segments.length - nSel < 1) {
      toast('Impossible : suppression vide le transcript.');
      return false;
    }
    if (requireConfirm && !confirm(`Supprimer ${nSel} segment(s) ?`)) return false;
    const snapshots = asc.map((i) => Object.assign({}, window._segments[i]));
    for (let k = asc.length - 1; k >= 0; k--) {
      window._segments.splice(asc[k], 1);
    }
    clearSegSelection();
    pushUndo({ type: 'bulk', snapshots, indices: asc, label: `${nSel} segment(s) supprimés` });
    _activeSeg = -1;
    renderSegments(window._segments);
    return true;
  }

  function pushUndo(entry) {
    _undoStack.push(entry);
    if (_undoStack.length > UNDO_MAX) _undoStack.shift();
    scheduleUndoExpiry();
    showUndoBar();
  }

  function applyUndo() {
    const entry = _undoStack.pop();
    if (!entry) return;
    if (entry.type === 'one') {
      window._segments.splice(entry.indices[0], 0, entry.snapshots[0]);
    } else if (entry.type === 'bulk') {
      for (let k = entry.indices.length - 1; k >= 0; k--) {
        window._segments.splice(entry.indices[k], 0, entry.snapshots[k]);
      }
    } else if (entry.type === 'replace' && Array.isArray(entry.snapshots)) {
      window._segments = entry.snapshots.map((s) => Object.assign({}, s));
      __mode = (window._segments.length && window._segments.every((s) => Number.isFinite(s.start)))
        ? 'structured'
        : 'plain';
    }
    _activeSeg = -1;
    clearSegSelection();
    renderSegments(window._segments);
    hideUndoToasts();
    toast(entry.label ? `Annulé : ${entry.label}` : 'Action annulée');
    if (_undoStack.length === 0) {
      clearTimeout(_undoSaveTimer);
    }
  }

  function deleteSegEl(segEl) {
    const root = editors.transcript; if (!root) return;
    if (!window._segments || window._segments.length <= 1) {
      toast('Impossible de supprimer le dernier segment.');
      return;
    }
    const idx = getSegIndex(root, segEl);
    if (idx < 0) return;
    const snapshot = Object.assign({}, window._segments[idx]);
    window._segments.splice(idx, 1);
    segEl.remove();
    if (_activeSeg === idx) _activeSeg = -1;
    else if (_activeSeg > idx) _activeSeg--;
    clearSegSelection();
    
    pushUndo({ type: 'one', snapshots: [snapshot], indices: [idx], label: 'Segment supprimé' });
  }

  function buildDeleteBtn() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Supprimer ce segment (annulable 4 s)');
    btn.setAttribute('aria-keyshortcuts', 'Control+Shift+Backspace');
    btn.className = 'delete-seg-btn absolute';
    btn.dataset.action = 'delete-seg';
    btn.title = 'Supprimer ce segment — annulable pendant 4 s\nRaccourci : Ctrl+Maj+Retour Arrière';
    btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="none"/><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" fill="currentColor"/></svg>';
    return btn;
  }

  let _ensureSegButtonsTimer = null;

  function ensureSegButtons() {
    const root = editors.transcript;
    if (!root || __mode !== 'structured') return;
    const segs = getSegList(root);
    segs.forEach((seg, idx) => {
      const head = seg.querySelector('.ag-seg__head');
      if (head && !head.querySelector('.delete-seg-btn')) {
        head.appendChild(buildDeleteBtn());
      }
    });
  }

  function scheduleEnsureSegButtons() {
    clearTimeout(_ensureSegButtonsTimer);
    _ensureSegButtonsTimer = setTimeout(ensureSegButtons, 150);
  }

  function setupSegButtonsObserver(root) {
    if (!root || root.__segButtonsObserver) return;
    const observer = new MutationObserver(scheduleEnsureSegButtons);
    observer.observe(root, { childList: true, subtree: true });
    root.__segButtonsObserver = observer;
    ensureSegButtons();
  }

  function setSpeakerStyle(el, name) {
    if (!el) return;
    el.style.color = getSpeakerColor(name);
    el.style.fontWeight = '600';
  }

  function selectSegmentIndices(count, anchor, index, selected, mode) {
    const next = new Set();
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      return { selected: new Set(selected), anchor };
    }
    if (mode === 'range') {
      const startAt = (Number.isInteger(anchor) && anchor >= 0 && anchor < count) ? anchor : index;
      const a = Math.min(startAt, index);
      const b = Math.max(startAt, index);
      for (let i = a; i <= b; i++) next.add(i);
      return { selected: next, anchor: startAt };
    }
    if (mode === 'toggle') {
      selected.forEach((i) => { if (i >= 0 && i < count) next.add(i); });
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return { selected: next, anchor: index };
    }
    next.add(index);
    return { selected: next, anchor: index };
  }

  function parseClockToSec(raw) {
    const parts = String(raw || '').split(':').map((n) => parseInt(n, 10));
    if (!parts.length || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function parseTimedTranscript(raw) {
    const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
    if (!text) return [];
    const lines = text.split('\n');
    const blocks = [];
    let cur = null;
    const head = /^\s*(?:\[(\d{1,2}:\d{2}(?::\d{2})?)\]|(\d{1,2}:\d{2}(?::\d{2})?))\s*(.*)$/;
    for (const line of lines) {
      const m = line.match(head);
      if (!m) {
        if (cur) cur.lines.push(line);
        continue;
      }
      const start = parseClockToSec(m[1] || m[2]);
      if (start == null) {
        if (cur) cur.lines.push(line);
        continue;
      }
      let rest = String(m[3] || '').trim().replace(/^(?:→|->)\s*/, '');
      let speaker = '';
      let body = rest;
      const colon = rest.match(/^([^:\n]{1,80}?):\s*([\s\S]*)$/);
      if (colon && colon[1].trim()) {
        speaker = colon[1].trim();
        body = colon[2] || '';
      } else if (rest && rest.length <= 80) {
        speaker = rest;
        body = '';
      }
      if (cur) blocks.push(cur);
      cur = { start, speaker, lines: body ? [body] : [] };
    }
    if (cur) blocks.push(cur);
    return blocks.map((b, i, arr) => {
      const next = arr[i + 1];
      const end = next && next.start >= b.start ? next.start : b.start;
      return {
        id: `p${i}`,
        start: b.start,
        end,
        speaker: b.speaker,
        text: b.lines.join('\n').trim(),
        lang: ''
      };
    });
  }

  function copySelectedTranscriptText() {
    const asc = Array.from(_selectedSegs).sort((a, b) => a - b);
    return asc.map((i) => {
      const s = window._segments[i] || {};
      const shown = displaySpeakerLabel(s.speaker);
      const who = shown ? `${shown}: ` : '';
      const clock = Number.isFinite(s.start) ? fmtHMS(s.start) : '00:00';
      return `[${clock}] ${who}${s.text || ''}`.trimEnd();
    }).join('\n');
  }

  function replaceTranscriptSegments(blocks) {
    if (!Array.isArray(blocks) || blocks.length < 1) return false;
    const prev = (Array.isArray(window._segments) ? window._segments : []).map((s) => Object.assign({}, s));
    window._segments = blocks.map((s) => Object.assign({}, s));
    __mode = 'structured';
    pushUndo({
      type: 'replace',
      snapshots: prev,
      label: 'Transcription remplacée',
      skipAutoSave: true
    });
    renderSegments(window._segments);
    if (window.AgiloConfidence && typeof window.AgiloConfidence.markSegmentModified === 'function') {
      window._segments.forEach((_, i) => { window.AgiloConfidence.markSegmentModified(i); });
    }
    return true;
  }

  function renderSegments(segments) {
    const root = editors.transcript; if (!root) return;
    refreshSpeakerColors(segments);
    const prevCount = root.querySelectorAll(':scope > .ag-seg').length;
    const nextCount = Array.isArray(segments) ? segments.length : 0;
    const keep = prevCount > 0 && prevCount === nextCount;
    const keptIdx = keep ? Array.from(_selectedSegs) : [];
    const keptAnchor = keep ? _anchorSeg : -1;

    clearSegSelection();
    root.innerHTML = '';
    root.dataset.mode = __mode;

    if (!segments || !segments.length) {
      const box = document.createElement('div');
      box.className = 'ag-plain';
      box.contentEditable = 'true';
      box.spellcheck = false;
      box.textContent = '';
      root.appendChild(box);
      root.setAttribute('contenteditable', 'false');
      return;
    }

    const frag = document.createDocumentFragment();

    segments.forEach((s, i) => {
      const art = document.createElement('article');
      art.className = 'ag-seg';

      if (s.id != null) art.dataset.id = String(s.id);
      if (Number.isFinite(s.start)) art.dataset.start = String(s.start);
      if (Number.isFinite(s.end)) art.dataset.end = String(s.end);
      if (s.milliStart != null) art.dataset.milliStart = String(s.milliStart);
      if (s.milliEnd != null) art.dataset.milliEnd = String(s.milliEnd);
      art.dataset.speaker = s.speaker || '';

      if (__mode === 'structured') {
        const header = document.createElement('header');
        header.className = 'ag-seg__head';

        const btnTime = document.createElement('button');
        btnTime.className = 'time';
        btnTime.type = 'button';
        const hasStart = Number.isFinite(s.start);
        const tText = hasStart ? fmtHMS(s.start) : '00:00';
        btnTime.textContent = tText;
        btnTime.dataset.action = 'seek';
        btnTime.dataset.t = hasStart ? String(s.start) : '0';
        btnTime.title = hasStart ? `Aller à ${tText}` : 'Aller au début (00:00)';
        header.appendChild(btnTime);

        const spanSpk = document.createElement('span');
        spanSpk.className = 'speaker';
        const spkName = (s.speaker || '').trim();
        spanSpk.textContent = displaySpeakerLabel(spkName);
        setSpeakerStyle(spanSpk, spkName);
        header.appendChild(spanSpk);

        const rename = buildRenameBtn();
        header.appendChild(rename);
        const delBtn = buildDeleteBtn();
        header.appendChild(delBtn);
        art.appendChild(header);
      }

      const body = document.createElement('div');
      body.className = 'ag-seg__text';
      body.contentEditable = 'true';
      body.spellcheck = false;
      body.textContent = s.text || '';
      body.dataset.agiloLoaded = correctionVisibleText(body);
      art.appendChild(body);

      frag.appendChild(art);
    });

    root.appendChild(frag);
    root.setAttribute('contenteditable', 'false');
    if (keep && keptIdx.length) {
      _selectedSegs = new Set(keptIdx.filter((i) => i >= 0 && i < nextCount));
      _anchorSeg = (Number.isInteger(keptAnchor) && keptAnchor >= 0 && keptAnchor < nextCount) ? keptAnchor : -1;
      _selectionRevision++;
      syncSelectedClasses();
      updateBulkBar();
    }
    setupSegButtonsObserver(root);

    if (!root.__bound) {
      root.addEventListener('click', (e) => {
        if (__mode !== 'structured') return;
        if (e.target.closest('button, .speaker, .rename-btn, .delete-seg-btn')) return;
        const additive = !!(e.metaKey || e.ctrlKey);
        const range = !!e.shiftKey && !additive;
        if (!additive && !range) {
          if (_selectedSegs.size) clearSegSelection();
          return;
        }
        const art = e.target.closest('.ag-seg');
        if (!art || !root.contains(art)) return;
        const idx = getSegIndex(root, art);
        if (idx < 0) return;
        e.preventDefault();
        e.stopPropagation();
        const mode = range ? 'range' : 'toggle';
        const picked = selectSegmentIndices(window._segments.length, _anchorSeg, idx, _selectedSegs, mode);
        _selectedSegs = picked.selected;
        _anchorSeg = picked.anchor;
        _selectionRevision++;
        syncSelectedClasses();
        updateBulkBar();
      });

      root.addEventListener('click', (e) => {
        const btn = e.target.closest('button.time[data-action="seek"]');
        if (!btn || __mode !== 'structured') return;
        const t = parseFloat(btn.dataset.t || '0');
        const audio = byId('agilo-audio');
        if (!audio) { toast('Lecteur audio introuvable.'); return; }
        try { audio.currentTime = t; if (audio.paused) audio.play().catch(() => { }); } catch { }
        try { _transcriptFollow.arm(); } catch { }
        try { scrollToActivePlaybackSegment({ force: true }); } catch { }
      });

      root.addEventListener('click', (e) => {
        if (__mode !== 'structured') return;
        const btn = e.target.closest('.rename-btn');
        if (btn) {
          e.preventDefault(); e.stopPropagation();
          try { window.getSelection()?.removeAllRanges(); } catch { }
          try { document.activeElement?.blur?.(); } catch { }
          const segEl = btn.closest('.ag-seg');
          if (!segEl) return;
          clearSegSelection();
          doRenameFor(segEl, {
            triggerEl: btn,
            renameAllEmpty: !!(e.shiftKey || e.altKey),
            keyState: { shift: e.shiftKey, alt: e.altKey }
          });
          return;
        }
        const sp = e.target.closest('.speaker');
        if (!sp || e.target.closest('.rename-btn')) return;
        e.preventDefault(); e.stopPropagation();
        try { window.getSelection()?.removeAllRanges(); } catch { }
        const segEl = sp.closest('.ag-seg');
        if (!segEl) return;
        clearSegSelection();
        doRenameFor(segEl, {
          triggerEl: sp,
          renameAllEmpty: !!(e.shiftKey || e.altKey),
          keyState: { shift: e.shiftKey, alt: e.altKey }
        });
      });

      root.addEventListener('click', (e) => {
        if (__mode !== 'structured') return;
        const btn = e.target.closest('[data-action="delete-seg"]');
        if (!btn) return;
        e.preventDefault(); e.stopPropagation();
        const segEl = btn.closest('.ag-seg');
        if (!segEl) return;
        const idx = getSegIndex(root, segEl);
        if (_selectedSegs.size > 1 && idx >= 0 && _selectedSegs.has(idx)) {
          deleteSelectedSegments({ requireConfirm: true });
          return;
        }
        deleteSegEl(segEl);
      });

      root.addEventListener('input', (e) => {
        const node = e.target.closest('.ag-seg__text'); if (!node) return;
        try { _transcriptFollow.disarm(); } catch { }
        const segEl = node.closest('.ag-seg');
        const idx = Array.prototype.indexOf.call(getSegList(root), segEl);
        if (idx > -1 && window._segments[idx]) {
          window._segments[idx].text = window.visibleTextFromBox(node);
          if (window.AgiloConfidence && typeof window.AgiloConfidence.markSegmentModified === 'function') {
            window.AgiloConfidence.markSegmentModified(idx);
          }
        }
      });
      root.addEventListener('focusin', (e) => {
        if (e.target.closest && e.target.closest('.ag-seg__text')) {
          try { _transcriptFollow.disarm(); } catch { }
        }
      });

      root.addEventListener('paste', (e) => {
        const node = e.target.closest('.ag-seg__text');
        if (!e.clipboardData || e.defaultPrevented) return;
        const text = e.clipboardData.getData('text/plain');
        if (text == null) return;
        if (__mode === 'structured') {
          const blocks = parseTimedTranscript(text);
          const current = node ? String(node.innerText || node.textContent || '').trim() : '';
          const allPicked = _selectedSegs.size > 0 && Array.isArray(window._segments) && _selectedSegs.size === window._segments.length;
          const longer = text.trim().length > current.length + 40;
          if (blocks.length >= 3 && (allPicked || longer)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!confirm(`${blocks.length} répliques reconnues. Remplacer toute la transcription ?`)) {
              toast('Rien n’a été remplacé.');
              return;
            }
            replaceTranscriptSegments(blocks);
            return;
          }
          if (allPicked) {
            e.preventDefault();
            e.stopImmediatePropagation();
            toast('Format non reconnu, rien n’a été remplacé.');
            return;
          }
        }
        if (!node) return;
        e.preventDefault();
        document.execCommand('insertText', false, text);
      }, true);

      root.addEventListener('keydown', (e) => {
        const node = e.target.closest('.ag-seg__text'); if (!node) return;
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const textContent = (node.innerText || node.textContent || '').trim();
          const selection = window.getSelection();
          const range = selection?.rangeCount > 0 ? selection.getRangeAt(0) : null;
          if (textContent.length <= 1) {
            const isAtStart = range && range.startOffset === 0 && range.startContainer === node;
            const isAtEnd = range && range.endOffset === (node.textContent?.length || 0) && range.endContainer === node;
            if ((e.key === 'Backspace' && isAtStart) || (e.key === 'Delete' && isAtEnd)) {
              e.preventDefault();
              e.stopPropagation();
              if (!textContent) {
                node.textContent = ' ';
                const newRange = document.createRange();
                newRange.selectNodeContents(node);
                newRange.collapse(false);
                selection?.removeAllRanges();
                selection?.addRange(newRange);
              }
              return false;
            }
          }
        }
      });

      if (!root.__agiloDocKeys) {
        root.__agiloDocKeys = true;
        document.addEventListener('click', (e) => {
          if (_selectedSegs.size === 0) return;
          if (editors.transcript?.contains(e.target)) return;
          if (_bulkBar?.contains(e.target)) return;
          if (e.target.closest?.('.ag-speaker-picker, .ag-rename-menu')) return;
          clearSegSelection();
        }, true);
        document.addEventListener('keydown', (e) => {
          const tr = editors.transcript;
          if (!tr) return;
          if (__mode !== 'structured') return;
          if (e.key === 'Escape' && _selectedSegs.size > 0) {
            e.preventDefault();
            clearSegSelection();
            return;
          }
          const keyLower = String(e.key || '').toLowerCase();
          if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && keyLower === 'a') {
            const tag = e.target && e.target.tagName;
            const inField = (tag === 'INPUT' || tag === 'TEXTAREA') && !e.target.closest?.('.ag-seg__text');
            const inSummary = !!(editors.summary && editors.summary.contains(e.target));
            const inChat = !!(byId('pane-chat')?.contains(e.target) || byId('chatView')?.contains(e.target));
            const inTr = tr.contains(e.target) || tr.contains(document.activeElement);
            if (!inField && !inSummary && !inChat && inTr && Array.isArray(window._segments) && window._segments.length) {
              e.preventDefault();
              e.stopPropagation();
              const picked = selectSegmentIndices(window._segments.length, 0, window._segments.length - 1, _selectedSegs, 'range');
              _selectedSegs = picked.selected;
              _anchorSeg = 0;
              _selectionRevision++;
              syncSelectedClasses();
              updateBulkBar();
              return;
            }
          }

          const key = String(e.key || '');
          const target = e.target;
          const targetIsEditable = !!(target && (
            target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.contentEditable === 'true' ||
            target.closest?.('.ag-seg__text')
          ));

          if (_selectedSegs.size > 0 && (key === 'Backspace' || key === 'Delete') && !targetIsEditable) {
            e.preventDefault();
            e.stopPropagation();
            deleteSelectedSegments({ requireConfirm: true });
            return;
          }
          
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'Backspace') {
            const segEl = e.target && e.target.closest && e.target.closest('.ag-seg');
            if (!segEl || !tr.contains(segEl)) return;
            e.preventDefault();
            e.stopPropagation();
            deleteSegEl(segEl);
            return;
          }
          if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (key === 'z' || key === 'Z') && _undoStack.length > 0) {
            // Vérifier si le focus est dans un champ texte
            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.contentEditable === 'true')) {
              // On laisse le navigateur gérer l'undo natif SI on est dans le texte du segment
              // sauf si on veut vraiment notre propre undo global.
              // Ici on laisse passer pour le texte.
              return;
            }
            e.preventDefault();
            applyUndo();
          }
        }, true);
      }

      root.__bound = true;
    }
  }
  window.renderSegments = renderSegments;


  function normalizeName(name) {
    let s = String(name || '').trim();
    s = s.replace(/^\d{1,2}:\d{2}(?::\d{2})?\s*/, '').replace(/[,;:—-]+$/, '').replace(/\s+/g, ' ');
    if (s.length % 2 === 0) {
      const a = s.slice(0, s.length / 2), b = s.slice(s.length / 2);
      if (a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0) s = a;
    }
    return s;
  }

  const toolbar = {
    srch: byId('srchQuery') || byId('ag-search'),
    prev: byId('srchPrev') || document.querySelector('[data-action="search-prev"]'),
    next: byId('srchNext') || document.querySelector('[data-action="search-next"]'),
    repl: byId('replText') || byId('ag-replace'),
    btnRepl: byId('btnReplace') || document.querySelector('[data-action="replace-one"]'),
    btnReplAll: byId('btnReplaceAll') || document.querySelector('[data-action="replace-all"]')
  };

  let HITS = [], CUR = -1, chip = null;
  if (toolbar.srch && !byId('srchCountChip')) {
    chip = document.createElement('span'); chip.id = 'srchCountChip'; chip.className = 'srch-count-chip'; chip.textContent = '0';
    toolbar.srch.insertAdjacentElement('afterend', chip);
  } else { chip = byId('srchCountChip'); }
  const updChip = () => { if (chip) chip.textContent = HITS.length ? `${CUR + 1}/${HITS.length}` : '0'; };

  function getActivePaneRoot() {
    const chatPane = byId('pane-chat');
    const chatViewEl = byId('chatView');
    if (isVisible(chatPane) && chatViewEl) return chatViewEl;
    const active = document.querySelector('.edtr-pane.is-active') || document.querySelector('.ag-panel.is-active')
      || document.querySelector('.edtr-pane:not([hidden])') || document.querySelector('.ag-panel:not([hidden])');
    if (!active) return editors.transcript || editors.summary || editors.conversation;
    if (/(^|-)summary$/.test(active.id)) return editors.summary || active;
    if (/(^|-)conversation$/.test(active.id)) return editors.conversation || active;
    return editors.transcript || active;
  }
  function getScopes() {
    const pane = getActivePaneRoot(); if (!pane) return [];
    if (pane.id === 'chatView') {
      const bubbles = Array.from(pane.querySelectorAll('.msg-bubble'));
      return bubbles.length ? bubbles : [pane];
    }
    const inTranscript = $$('.ag-seg__text', pane);
    return inTranscript.length ? inTranscript : [pane];
  }
  function clearScope(scope) {
    scope.querySelectorAll('.search-hit').forEach(span => span.replaceWith(document.createTextNode(span.textContent || '')));
    scope.normalize();
  }
  function clearAll() { getScopes().forEach(clearScope); HITS = []; CUR = -1; updChip(); }

  function buildRx(q) {
    if (!q) return null;
    const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(esc, 'gi');
  }

  function highlight() {
    const q = (toolbar.srch?.value || '').trim();
    const rx = buildRx(q);
    clearAll();
    if (!rx) return;

    const scopes = getScopes(); const collector = [];
    scopes.forEach(scope => {
      scope.normalize();
      const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          if (!n?.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
          if (n.parentNode?.closest('.search-hit,script,style,iframe')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let nodes = [], n; while (n = w.nextNode()) nodes.push(n);
      nodes.forEach(node => {
        const text = node.textContent || ''; if (!text) return;
        rx.lastIndex = 0; let last = 0, m = null; const frag = document.createDocumentFragment();
        while ((m = rx.exec(text)) !== null) {
          const i = m.index, j = i + m[0].length;
          if (i > last) frag.appendChild(document.createTextNode(text.slice(last, i)));
          const span = document.createElement('span'); span.className = 'search-hit'; span.textContent = text.slice(i, j);
          frag.appendChild(span); collector.push(span); last = j; if (!m[0].length) break;
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.replaceWith(frag);
      });
    });
    HITS = collector; CUR = HITS.length ? 0 : -1;
    if (CUR >= 0) {
      HITS[CUR].classList.add('is-current');
      agiloScrollIntoView(HITS[CUR], { allowWindow: false });
    }
    updChip();
  }

  function goto(delta) {
    if (!HITS.length) return;
    HITS.forEach(h => h.classList.remove('is-current'));
    CUR = (CUR + delta + HITS.length) % HITS.length;
    const el = HITS[CUR];
    el.classList.add('is-current');
    agiloScrollIntoView(el, { allowWindow: false });
    updChip();
    const pos = toolbar.srch?.value.length || 0;
    toolbar.srch?.focus({ preventScroll: true });
    try { toolbar.srch?.setSelectionRange(pos, pos); } catch { }
  }

  function markConfidenceModifiedForScope(scope) {
    if (!window.AgiloConfidence || typeof window.AgiloConfidence.markSegmentModified !== 'function') return;
    const root = editors.transcript;
    const segEl = scope?.closest?.('.ag-seg');
    if (!root || !segEl) return;
    const idx = Array.prototype.indexOf.call(getSegList(root), segEl);
    if (idx >= 0) window.AgiloConfidence.markSegmentModified(idx);
  }

  function replaceOne() {
    if (getActivePaneRoot()?.id === 'chatView') { toast('Remplacement désactivé dans Conversation'); return; }
    if (CUR < 0 || !HITS[CUR]) return;
    const repl = toolbar.repl?.value ?? '';
    const el = HITS[CUR];
    const scope = el.closest?.('.ag-seg__text');
    el.textContent = repl;
    el.parentNode?.normalize?.();
    syncDomToModel();
    markConfidenceModifiedForScope(scope);
    const keep = CUR; highlight();
    if (HITS.length) { CUR = Math.min(keep, HITS.length - 1); HITS[CUR]?.classList.add('is-current'); updChip(); }
  }

  function replaceAll() {
    if (getActivePaneRoot()?.id === 'chatView') { toast('Remplacement désactivé dans Conversation'); return; }
    const q = (toolbar.srch?.value || '').trim(); if (!q) return;
    const rx = buildRx(q); if (!rx) return;
    const repl = toolbar.repl?.value ?? '';
    const changedScopes = new Set();
    getScopes().forEach(scope => {
      const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          if (!n?.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
          if (n.parentNode?.closest('script,style,iframe')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let n, nodes = []; while (n = w.nextNode()) nodes.push(n);
      nodes.forEach(node => {
        const before = node.textContent || '';
        const after = before.replace(rx, repl);
        if (after !== before) {
          node.textContent = after;
          changedScopes.add(scope);
        }
      });
      scope.normalize();
    });
    syncDomToModel();
    changedScopes.forEach(markConfidenceModifiedForScope);
    highlight(); toast('Remplacements effectués');
  }

  let tDeb = null; const deb = (fn, d = 110) => { clearTimeout(tDeb); tDeb = setTimeout(fn, d); };
  toolbar.srch?.addEventListener('input', () => deb(highlight));
  toolbar.next?.addEventListener('click', () => goto(+1));
  toolbar.prev?.addEventListener('click', () => goto(-1));
  toolbar.btnRepl?.addEventListener('click', replaceOne);
  toolbar.btnReplAll?.addEventListener('click', replaceAll);
  toolbar.srch?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.shiftKey ? goto(-1) : goto(+1); } });

  function ag_speakerName(seg) {
    return String((seg && seg.speaker) || '').trim();
  }
  function ag_renameTargetIndices(segments, scope, oldName, idx) {
    const list = Array.isArray(segments) ? segments : [];
    const target = String(oldName || '').trim();
    const at = Number(idx);
    const same = (s) => ag_speakerName(s) === target;
    if (scope === 'one') return (at >= 0 && at < list.length) ? [at] : [];
    if (scope === 'contiguous') {
      if (!(at >= 0 && at < list.length)) return [];
      let start = at;
      let end = at;
      while (start - 1 >= 0 && same(list[start - 1])) start--;
      while (end + 1 < list.length && same(list[end + 1])) end++;
      const out = [];
      for (let i = start; i <= end; i++) out.push(i);
      return out;
    }
    if (scope === 'all') {
      const out = [];
      list.forEach((s, i) => { if (same(s)) out.push(i); });
      return out;
    }
    if (scope === 'forward') {
      if (!(at >= 0 && at < list.length)) return [];
      const out = [];
      for (let i = at; i < list.length; i++) if (same(list[i])) out.push(i);
      return out;
    }
    if (scope === 'empty') {
      const out = [];
      list.forEach((s, i) => { if (!ag_speakerName(s)) out.push(i); });
      return out;
    }
    return [];
  }
  function ag_clocksAllZero(segments) {
    const list = Array.isArray(segments) ? segments : [];
    if (list.length <= 1) return false;
    return list.every((s) => {
      const n = Number(s && s.start);
      return !Number.isFinite(n) || n === 0;
    });
  }
  function ag_formatClock(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const HH = String(h).padStart(2, '0');
    const MM = String(m).padStart(2, '0');
    const SS = String(sec).padStart(2, '0');
    return h ? HH + ':' + MM + ':' + SS : MM + ':' + SS;
  }
  function ag_forwardMenuLabel(segments, idx) {
    const base = 'De ce passage jusqu’à la fin';
    if (ag_clocksAllZero(segments)) return base;
    const list = Array.isArray(segments) ? segments : [];
    const start = Number(list[idx] && list[idx].start);
    if (!Number.isFinite(start)) return base;
    return 'De ce passage (' + ag_formatClock(start) + ') jusqu’à la fin';
  }
  function ag_shouldOfferForward(segments, oldName, idx) {
    const forward = ag_renameTargetIndices(segments, 'forward', oldName, idx).length;
    const total = ag_renameTargetIndices(segments, 'all', oldName, idx).length;
    return forward >= 2 && forward < total;
  }
  function ag_countOccurrencesByName(name) {
    const target = String(name || '').trim();
    return window._segments.reduce((n, s) => n + (+((s.speaker || '').trim() === target)), 0);
  }
  function ag_contiguousRangeFrom(idx, name) {
    const range = ag_renameTargetIndices(window._segments, 'contiguous', name, idx);
    if (!range.length) return { start: idx, end: idx, count: 0 };
    return { start: range[0], end: range[range.length - 1], count: range.length };
  }
  function ag_applyRenameScope({ scope, oldName, newName, idx, indices = [] }) {
    const root = editors.transcript; if (!root) return 0;
    const targets = scope === 'selected'
      ? indices.slice()
      : ag_renameTargetIndices(window._segments, scope, oldName, idx);
    const max = getSegList(root).length;
    const unique = Array.from(new Set(targets)).filter(i => i >= 0 && i < max);
    if (scope === 'selected' && unique.length !== indices.length) return 0;
    unique.forEach(i => {
      (window._segments || (window._segments = []))[i] = (window._segments[i] || {});
      window._segments[i].speaker = newName;
      const el = getSegList(root)[i];
      if (!el) return;
      el.dataset.speaker = newName;
    });
    refreshSpeakerColors(window._segments);
    unique.forEach(i => {
      const el = getSegList(root)[i];
      if (!el) return;
      const sp = el.querySelector('.speaker');
      if (sp) { sp.textContent = displaySpeakerLabel(newName); sp.classList.remove('is-placeholder'); setSpeakerStyle(sp, newName); }
    });
    return unique.length;
  }
  function stickyBottomY() {
    const sticky = byId('agilo-audio-sticky');
    const wrap = byId('agilo-audio-wrap');
    const el = sticky || wrap;
    if (!el || !el.getBoundingClientRect) return 0;
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight) return 0;
    return Math.max(0, r.bottom);
  }
  function paneRectForAnchor() {
    const pane = byId('pane-transcript') || editors.transcript;
    if (pane && pane.getBoundingClientRect) return pane.getBoundingClientRect();
    return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  }
  function ag_bindAnchoredPopover(panel, anchor, { onClose, ignoreOutside } = {}) {
    const off = [];
    let raf = 0;
    let unbound = false;
    const on = (t, ev, fn, opt) => {
      if (!t) return;
      t.addEventListener(ev, fn, opt || false);
      off.push(() => t.removeEventListener(ev, fn, opt || false));
    };
    function unbind() {
      if (unbound) return;
      unbound = true;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      off.forEach((fn) => fn());
    }
    function placeNow() {
      if (!panel.isConnected || unbound) return;
      const aEl = (anchor && anchor.isConnected) ? anchor : null;
      const r = aEl
        ? aEl.getBoundingClientRect()
        : { top: innerHeight / 2, left: innerWidth / 2, bottom: innerHeight / 2, right: innerWidth / 2 };
      if (aEl && !anchorVisibleInPane(r, paneRectForAnchor())) {
        unbind();
        if (typeof onClose === 'function') onClose();
        return;
      }
      const pos = computePopoverPlace({
        anchor: r,
        size: { width: panel.offsetWidth, height: panel.offsetHeight },
        viewport: { width: innerWidth, height: innerHeight },
        pad: 8,
        stickyBottom: stickyBottomY()
      });
      panel.style.top = pos.top + 'px';
      panel.style.left = pos.left + 'px';
    }
    function place() {
      if (raf || unbound) return;
      raf = requestAnimationFrame(() => { raf = 0; placeNow(); });
    }
    const scrollOpt = { capture: true, passive: true };
    on(window, 'scroll', place, scrollOpt);
    on(window, 'resize', place);
    const pane = byId('pane-transcript');
    const root = editors.transcript || byId('transcriptEditor');
    if (pane) {
      if (anchor && anchor.getAttribute && anchor.getAttribute('data-agilo-plus-ghost')) {
        on(pane, 'scroll', () => {
          unbind();
          if (typeof onClose === 'function') onClose();
        }, scrollOpt);
      } else {
        on(pane, 'scroll', place, scrollOpt);
      }
    }
    if (root && root !== pane) {
      if (anchor && anchor.getAttribute && anchor.getAttribute('data-agilo-plus-ghost')) {
        on(root, 'scroll', () => {
          unbind();
          if (typeof onClose === 'function') onClose();
        }, scrollOpt);
      } else {
        on(root, 'scroll', place, scrollOpt);
      }
    }
    const stopWheel = (e) => { e.stopPropagation(); };
    on(panel, 'wheel', stopWheel);
    on(panel, 'touchmove', stopWheel, { passive: true });
    on(document, 'click', (e) => {
      if (unbound) return;
      if (panel.contains(e.target)) return;
      if (typeof ignoreOutside === 'function' && ignoreOutside(e.target)) return;
      unbind();
      if (typeof onClose === 'function') onClose();
    }, true);
    on(document, 'keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      unbind();
      if (typeof onClose === 'function') onClose();
    });
    try { _transcriptFollow.disarm(); } catch { }
    panel.style.visibility = 'hidden';
    if (!panel.parentNode) document.body.appendChild(panel);
    placeNow();
    panel.style.visibility = '';
    return { place: placeNow, unbind };
  }
  function ag_showRenameMenu(anchor, { oldName, counts, onSelect, forEmpty = false }) {
    document.querySelectorAll('.ag-rename-menu, .ag-rename-backdrop').forEach(n => n.remove());
    const menu = document.createElement('div');
    menu.className = 'ag-rename-menu';
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'Appliquer le renommage');
    const hd = document.createElement('div'); hd.className = 'ag-rename-menu__hd'; hd.textContent = 'Appliquer le renommage à…';
    let closed = false;
    let bound = null;
    function close() {
      if (closed) return;
      closed = true;
      bound?.unbind();
      menu.remove();
    }
    const mk = (label, scope, suffix = '') => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ag-rename-menu__row';
      b.innerHTML = `${label}${suffix ? ` <span class="ag-rename-menu__muted">${suffix}</span>` : ''}`;
      b.addEventListener('click', () => { onSelect(scope); close(); }); return b;
    };
    const rows = [];
    rows.push(mk('Ce segment uniquement', 'one'));
    if (!forEmpty && counts.contig > 1) rows.push(mk('Ce groupe continu', 'contiguous', `${counts.contig} seg.`));
    if (!forEmpty && counts.offerForward) rows.push(mk(counts.forwardLabel, 'forward', `${counts.forward} seg.`));
    if (!forEmpty && counts.total > 1) rows.push(mk(`Toutes les occurrences de "${oldName}"`, 'all', `${counts.total} seg.`));
    if (forEmpty && counts.empty > 1) rows.push(mk('Tous les segments sans nom', 'empty', `${counts.empty} seg.`));
    if (rows.length === 1) rows.push(mk(forEmpty ? 'Tous les segments sans nom' : 'Toutes les occurrences', forEmpty ? 'empty' : 'all'));
    menu.appendChild(hd); rows.forEach(r => menu.appendChild(r));
    bound = ag_bindAnchoredPopover(menu, anchor, { onClose: close });
    try { menu.querySelector('.ag-rename-menu__row')?.focus({ preventScroll: true }); } catch { }
  }

  let _speakerRosterSession = [];

  function isSpeakerPickerEnabled() {
    try {
      if (window.AGILOTEXT_SPEAKER_PICKER === false) return false;
      const q = new URLSearchParams(location.search).get('agilo_speaker_picker');
      if (q === '0' || q === 'false' || q === 'off') return false;
    } catch { /* ignore */ }
    return true;
  }
  function getJobIdForRoster() {
    try {
      const fromDs = (byId('editorRoot')?.dataset?.jobId
        || document.querySelector('[data-job-id]')?.getAttribute('data-job-id')
        || '').trim();
      const fromQ = (new URLSearchParams(location.search).get('jobId') || '').trim();
      return fromDs || fromQ;
    } catch { return ''; }
  }
  function loadStoredRoster(jobId) {
    const key = speakerRosterStorageKey(jobId);
    if (!key) return _speakerRosterSession.slice();
    try {
      const raw = localStorage.getItem(key);
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.map((s) => String(s || '').trim()).filter(Boolean) : [];
    } catch { return []; }
  }
  function pushStoredRoster(jobId, name) {
    const n = String(name || '').trim();
    if (!n) return;
    const key = speakerRosterStorageKey(jobId);
    if (!key) {
      if (_speakerRosterSession.indexOf(n) < 0) _speakerRosterSession.push(n);
      return;
    }
    const cur = loadStoredRoster(jobId);
    if (cur.indexOf(n) < 0) {
      cur.push(n);
      try { localStorage.setItem(key, JSON.stringify(cur)); } catch { /* ignore */ }
    }
  }
  function dropStoredRoster(jobId, name) {
    const n = String(name || '').trim();
    if (!n) return;
    _speakerRosterSession = _speakerRosterSession.filter((s) => s !== n);
    const key = speakerRosterStorageKey(jobId);
    if (!key) return;
    const cur = loadStoredRoster(jobId).filter((s) => s !== n);
    try { localStorage.setItem(key, JSON.stringify(cur)); } catch { /* ignore */ }
  }
  function forgetRosterNameIfUnused(name) {
    const n = String(name || '').trim();
    if (!n) return;
    if (ag_countOccurrencesByName(n) > 0) return;
    dropStoredRoster(getJobIdForRoster(), n);
  }
  function collectRosterNames() {
    const seen = Object.create(null);
    const out = [];
    function add(n) {
      const t = String(n || '').trim();
      if (!t || seen[t]) return;
      seen[t] = 1;
      out.push(t);
    }
    (window._segments || []).forEach((s) => add(s && s.speaker));
    loadStoredRoster(getJobIdForRoster()).forEach(add);
    return out;
  }
  function ag_closeSpeakerPicker() {
    document.querySelectorAll('.ag-speaker-picker, .ag-speaker-picker-backdrop').forEach((n) => n.remove());
  }
  function isPlusSpeakerShortcut(e) {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return false;
    return e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd';
  }
  function hasSpeakerLabelsLive() {
    if (Array.isArray(window._segments) && window._segments.length > 0) {
      return hasSpeakerLabels(window._segments);
    }
    const root = editors.transcript;
    if (!root) return true;
    const segs = Array.from(root.querySelectorAll(':scope > .ag-seg'));
    if (!segs.length) return true;
    return hasSpeakerLabels(segs.map((seg) => ({
      speaker: seg.dataset.speaker || seg.querySelector('.speaker')?.textContent || ''
    })));
  }
  function parseSegTime(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function offsetInBox(box, node, off) {
    if (!box || !node) return 0;
    try {
      if (!(box === node || box.contains(node))) return 0;
      const r = document.createRange();
      r.setStart(box, 0);
      r.setEnd(node, off);
      return r.toString().length;
    } catch {
      return 0;
    }
  }
  function snapshotPlusCaret() {
    const root = editors.transcript;
    if (!root) return null;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el || !root.contains(el)) return null;
    const seg = el.closest && el.closest('.ag-seg');
    if (!seg || !root.contains(seg)) return null;
    const box = seg.querySelector('.ag-seg__text');
    if (!box) return null;
    const full = (typeof window.visibleTextFromBox === 'function')
      ? window.visibleTextFromBox(box)
      : String(box.textContent || '');
    const off = offsetInBox(box, range.startContainer, range.startOffset);
    const parts = sliceTextAt(full, off);
    return {
      root,
      seg,
      left: parts.left,
      right: parts.right,
      start: parseSegTime(seg.dataset.start),
      end: parseSegTime(seg.dataset.end),
      oldSpeaker: String(seg.dataset.speaker || '').trim()
    };
  }
  function removePlusGhost() {
    document.querySelectorAll('[data-agilo-plus-ghost]').forEach((n) => n.remove());
  }
  function createPlusGhost(e, seg) {
    removePlusGhost();
    let rect = null;
    const plus = (e && e.target && e.target.closest) ? e.target.closest('.ag-ux-plus') : null;
    if (plus && plus.getBoundingClientRect) {
      const r = plus.getBoundingClientRect();
      if (r.width || r.height || r.left || r.top) rect = r;
    }
    if (!rect && seg) {
      const a = seg.querySelector('.rename-btn') || seg.querySelector('.speaker') || seg;
      if (a && a.getBoundingClientRect) rect = a.getBoundingClientRect();
    }
    if (!rect) rect = { left: 24, top: 120 };
    const ghost = document.createElement('div');
    ghost.setAttribute('data-agilo-plus-ghost', '1');
    ghost.style.cssText = 'position:fixed;width:1px;height:1px;pointer-events:none;z-index:0;';
    ghost.style.left = Math.round(rect.left) + 'px';
    ghost.style.top = Math.round(rect.top) + 'px';
    document.body.appendChild(ghost);
    return ghost;
  }
  function setSegTimeButton(segEl, start) {
    const btn = segEl && segEl.querySelector && segEl.querySelector('button.time');
    if (!btn) return;
    const hasStart = Number.isFinite(start);
    const tText = hasStart ? fmtHMS(start) : '00:00';
    btn.textContent = tText;
    btn.dataset.action = 'seek';
    btn.dataset.t = hasStart ? String(start) : '0';
    btn.title = hasStart ? ('Aller à ' + tText) : 'Aller au début (00:00)';
  }
  function placeCaretAtStart(box) {
    if (!box) return;
    try { box.focus({ preventScroll: true }); } catch { }
    try {
      const r = document.createRange();
      r.selectNodeContents(box);
      r.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    } catch { }
  }
  function agiloSplitAtCaretCreateSpeaker(snapshot) {
    if (!snapshot || !snapshot.seg || !snapshot.seg.isConnected) {
      try { toast('Le paragraphe a changé, réessayez.'); } catch { }
      return null;
    }
    const root = snapshot.root || editors.transcript;
    const seg = snapshot.seg;
    if (!root || !root.contains(seg)) {
      try { toast('Le paragraphe a changé, réessayez.'); } catch { }
      return null;
    }
    const box = seg.querySelector('.ag-seg__text');
    if (!box) return null;
    const clone = seg.cloneNode(true);
    clone.classList.remove('is-active', 'is-selected');
    clone.dataset.id = 's' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const mid = computeMidStart(snapshot.start, snapshot.end);
    box.textContent = snapshot.left;
    const nb = clone.querySelector('.ag-seg__text');
    if (nb) nb.textContent = snapshot.right;
    clone.dataset.speaker = '';
    const sp = clone.querySelector('.speaker');
    if (sp) {
      sp.textContent = '';
      sp.classList.remove('is-placeholder');
      setSpeakerStyle(sp, '');
    }
    if (mid != null) {
      seg.dataset.end = String(mid);
      clone.dataset.start = String(mid);
      setSegTimeButton(clone, mid);
    }
    if (snapshot.end != null) clone.dataset.end = String(snapshot.end);
    seg.after(clone);
    try {
      if (Array.isArray(window._segments)) {
        const idx = Array.prototype.indexOf.call(getSegList(root), seg);
        const old = window._segments[idx] || {};
        const leftObj = Object.assign({}, old, {
          end: (mid != null ? mid : old.end),
          text: snapshot.left
        });
        const rightObj = {
          id: clone.dataset.id,
          start: (mid != null ? mid : (old.start != null ? old.start : null)),
          end: old.end != null ? old.end : null,
          speaker: '',
          text: snapshot.right
        };
        window._segments.splice(idx, 1, leftObj, rightObj);
      }
    } catch { }
    try { clearSegSelection(); } catch { }
    placeCaretAtStart(nb);
    try { if (typeof window.syncDomToModel === 'function') window.syncDomToModel(); } catch { }
    applySplitTrimNearCaret();
    try {
      const leftIdx = Array.prototype.indexOf.call(getSegList(root), seg);
      if (window.AgiloConfidence && typeof window.AgiloConfidence.markSegmentModified === 'function') {
        if (leftIdx >= 0) window.AgiloConfidence.markSegmentModified(leftIdx);
        window.AgiloConfidence.markSegmentModified(leftIdx + 1);
      }
    } catch { }
    return clone;
  }
  function agiloApplyPlusSpeakerName(clone, newName) {
    const root = editors.transcript;
    if (!root || !clone) return;
    const idx = Array.prototype.indexOf.call(getSegList(root), clone);
    if (idx < 0) return;
    pushStoredRoster(getJobIdForRoster(), newName);
    ag_applyRenameScope({ scope: 'one', oldName: '', newName, idx });
    toast('Locuteur mis à jour');
  }
  function startPlusSpeakerFlow(e) {
    if (!isSpeakerPickerEnabled() || !hasSpeakerLabelsLive()) return;
    e.preventDefault();
    e.stopPropagation();
    if (__mode !== 'structured') {
      try { toast('Disponible en mode segmenté.'); } catch { }
      return;
    }
    const snapshot = snapshotPlusCaret();
    if (!snapshot) {
      try { toast('Disponible en mode segmenté.'); } catch { }
      return;
    }
    try { window.AgiloTranscriptFollow?.disarm(); } catch { }
    const ghost = createPlusGhost(e, snapshot.seg);
    ag_showSpeakerPicker(ghost, {
      currentName: '',
      names: collectRosterNames(),
      onPick(raw) {
        removePlusGhost();
        const newName = normalizeName(raw);
        if (!newName) return;
        const clone = agiloSplitAtCaretCreateSpeaker(snapshot);
        if (!clone) return;
        agiloApplyPlusSpeakerName(clone, newName);
      },
      onCancel() {
        removePlusGhost();
      }
    });
  }
  function ag_showSpeakerPicker(anchor, { currentName, names, onPick, onCancel, selectionMode = null } = {}) {
    if (_activeSelectionPickerClose) _activeSelectionPickerClose(false);
    ag_closeSpeakerPicker();
    document.querySelectorAll('.ag-rename-menu, .ag-rename-backdrop').forEach((n) => n.remove());
    if (!(anchor && anchor.getAttribute && anchor.getAttribute('data-agilo-plus-ghost'))) {
      removePlusGhost();
    }
    const allNames = Array.isArray(names) ? names.slice() : [];
    let query = '';
    let active = 0;

    const panel = document.createElement('div');
    panel.className = 'ag-speaker-picker';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Choisir un interlocuteur');

    const selectedCount = selectionMode?.count || 0;
    const person = isPersonNameLabel(currentName);
    let nameInput = null;
    const spell = (selectionMode || person) ? document.createElement('div') : null;
    if (spell) {
      spell.className = 'ag-speaker-picker__spell';
      const title = document.createElement('div');
      title.className = 'ag-speaker-picker__spell-title';
      title.textContent = selectionMode
        ? `Renommer ${selectedCount} passages de « ${currentName} »`
        : 'Corriger « ' + currentName + ' »';
      nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'ag-speaker-picker__spell-input';
      nameInput.value = currentName;
      nameInput.setAttribute('aria-label', 'Nom');
      nameInput.placeholder = 'Nom';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'ag-speaker-picker__spell-go';
      go.textContent = selectionMode ? `Renommer ${selectedCount} passages` : 'Valider';
      function validateSpell(ev) {
        if (ev) { ev.preventDefault(); ev.stopPropagation(); }
        const joined = String(nameInput.value || '').trim();
        if (!joined || joined === currentName) { close(true); return; }
        close(false);
        if (typeof onPick === 'function') onPick(joined, selectionMode ? 'selected' : undefined);
      }
      go.addEventListener('click', validateSpell);
      nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') validateSpell(ev); });
      nameInput.addEventListener('focus', () => { try { nameInput.select(); } catch { } });
      spell.appendChild(title);
      spell.appendChild(nameInput);
      spell.appendChild(go);
    }

    const searchWrap = document.createElement('div');
    searchWrap.className = 'ag-speaker-picker__search';
    searchWrap.innerHTML = nucleoIcon('search', 'ag-speaker-picker__ico');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ag-speaker-picker__input';
    input.setAttribute('placeholder', 'Rechercher un nom');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
    searchWrap.appendChild(input);

    const list = document.createElement('div');
    list.className = 'ag-speaker-picker__list';
    list.setAttribute('role', 'listbox');

    let closed = false;
    let bound = null;
    function close(cancel) {
      if (closed) return;
      closed = true;
      if (_activeSelectionPickerClose === close) _activeSelectionPickerClose = null;
      bound?.unbind();
      ag_closeSpeakerPicker();
      if (cancel && typeof onCancel === 'function') onCancel();
    }
    function pick(raw) {
      const value = String(raw || '');
      close(false);
      if (typeof onPick === 'function') onPick(value, selectionMode ? 'selected' : undefined);
    }
    function tryCreateFromQuery() {
      if (!shouldCreateSpeakerFromQuery(query, allNames)) return false;
      const n = normalizeName(query);
      if (!n) return false;
      if (!selectionMode) pushStoredRoster(getJobIdForRoster(), n);
      pick(n);
      return true;
    }

    function correctionLabel() {
      const q = String(query || '').trim();
      if (!q) return '';
      const folded = foldSpeakerSearch(q);
      if (allNames.some((n) => foldSpeakerSearch(n) === folded)) return '';
      if (!filterSpeakerRoster(allNames, q).length) return '';
      return q;
    }
    function applyCorrection(raw) {
      const n = normalizeName(raw);
      if (!n) return;
      close(false);
      if (typeof onPick === 'function') onPick(n, selectionMode ? 'selected' : undefined);
    }

    function visibleRows() {
      const filtered = filterSpeakerRoster(allNames, query);
      const good = filtered.filter((n) => !isJunkSpeakerLabel(n));
      const junk = filtered.filter((n) => isJunkSpeakerLabel(n));
      return good.concat(junk);
    }

    function renderList() {
      const rows = visibleRows();
      const corr = correctionLabel();
      const total = rows.length + (corr ? 1 : 0);
      if (active >= total) active = Math.max(0, total - 1);
      list.textContent = '';
      if (corr) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ag-speaker-picker__row is-correct' + (active === 0 ? ' is-active' : '');
        b.setAttribute('role', 'option');
        const lab = document.createElement('span');
        lab.className = 'ag-speaker-picker__name';
        lab.textContent = 'Corriger en « ' + corr + ' »';
        b.appendChild(lab);
        b.addEventListener('click', () => applyCorrection(corr));
        list.appendChild(b);
      }
      if (!rows.length && !corr) {
        if (shouldCreateSpeakerFromQuery(query, allNames)) {
          const label = String(query || '').trim();
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ag-speaker-picker__row is-active';
          b.setAttribute('role', 'option');
          b.setAttribute('aria-label', 'Ajouter ' + label);
          b.innerHTML = nucleoIcon('userPlus', 'ag-speaker-picker__ico');
          const lab = document.createElement('span');
          lab.className = 'ag-speaker-picker__name';
          lab.textContent = 'Ajouter « ' + label + ' »';
          b.appendChild(lab);
          b.addEventListener('click', () => { tryCreateFromQuery(); });
          list.appendChild(b);
        } else {
          const empty = document.createElement('div');
          empty.className = 'ag-speaker-picker__empty';
          empty.textContent = 'Tapez un nom, Entrée pour l\'ajouter';
          list.appendChild(empty);
        }
        if (bound) bound.place();
        return;
      }
      const good = rows.filter((n) => !isJunkSpeakerLabel(n));
      const junk = rows.filter((n) => isJunkSpeakerLabel(n));
      const off = corr ? 1 : 0;
      function section(title, items, offset) {
        if (!items.length) return;
        const hd = document.createElement('div');
        hd.className = 'ag-speaker-picker__hd';
        hd.textContent = title;
        list.appendChild(hd);
        items.forEach((name, i) => {
          const idx = offset + i;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ag-speaker-picker__row' + (idx === active ? ' is-active' : '');
          b.setAttribute('role', 'option');
          if (name === currentName) b.setAttribute('aria-selected', 'true');
          const color = getSpeakerColor(name);
          const dot = document.createElement('span');
          dot.className = 'ag-speaker-picker__dot';
          dot.style.background = color;
          const lab = document.createElement('span');
          lab.className = 'ag-speaker-picker__name';
          lab.textContent = name;
          const count = document.createElement('span');
          count.className = 'ag-speaker-picker__count';
          count.textContent = String(ag_countOccurrencesByName(name));
          b.appendChild(dot);
          b.appendChild(lab);
          if (name === currentName) {
            const mark = document.createElement('span');
            mark.className = 'ag-speaker-picker__check';
            mark.innerHTML = nucleoIcon('check');
            b.appendChild(mark);
          }
          b.appendChild(count);
          b.addEventListener('click', () => pick(name));
          list.appendChild(b);
        });
      }
      section('Interlocuteurs', good, off);
      section('À corriger', junk, off + good.length);
      if (bound) bound.place();
    }

    input.addEventListener('input', () => {
      query = input.value;
      active = 0;
      renderList();
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return;
      if (e.target && e.target.classList && e.target.classList.contains('ag-speaker-picker__spell-input')) return;
      const rows = visibleRows();
      const corr = correctionLabel();
      const total = rows.length + (corr ? 1 : 0);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!total) return;
        active = Math.min(total - 1, active + 1);
        renderList();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!total) return;
        active = Math.max(0, active - 1);
        renderList();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (corr && active === 0) { applyCorrection(corr); return; }
        const nameIdx = corr ? active - 1 : active;
        if (rows[nameIdx]) pick(rows[nameIdx]);
        else tryCreateFromQuery();
      }
    });

    if (spell) panel.appendChild(spell);
    panel.appendChild(searchWrap);
    panel.appendChild(list);
    renderList();
    if (selectionMode) _activeSelectionPickerClose = close;
    bound = ag_bindAnchoredPopover(panel, anchor, {
      onClose() { close(true); },
      ignoreOutside: selectionMode ? (target) => !!_bulkBar?.contains(target) : null
    });
    try {
      if (nameInput) {
        nameInput.focus({ preventScroll: true });
        nameInput.select();
      } else {
        input.focus({ preventScroll: true });
      }
    } catch { }
  }

  function openSelectedRename() {
    const snapshot = captureSelectionSnapshot();
    if (!snapshot) {
      updateBulkBar();
      toast('Sélection invalide. Sélectionnez au moins 2 passages du même locuteur.');
      return;
    }

    function applySelectedName(rawName) {
      if (!isSelectionSnapshotCurrent(snapshot)) {
        clearSegSelection();
        toast('La sélection a changé. Recommencez.');
        return;
      }
      const newName = normalizeName(rawName);
      if (!newName || newName === snapshot.oldName) {
        clearSegSelection();
        return;
      }
      try { syncDomToModel(); } catch { }
      const count = ag_applyRenameScope({
        scope: 'selected', oldName: snapshot.oldName, newName, indices: snapshot.selected
      });
      if (count !== snapshot.selected.length) {
        toast('Le renommage n’a pas pu être appliqué. Recommencez.');
        clearSegSelection();
        return;
      }
      pushStoredRoster(getJobIdForRoster(), newName);
      forgetRosterNameIfUnused(snapshot.oldName);
      clearSegSelection();
      toast(`${count} passages renommés « ${snapshot.oldName} » → « ${newName} ». Cliquez Sauvegarder.`);
    }

    if (!isSpeakerPickerEnabled()) {
      const rawName = prompt('Renommer les passages sélectionnés :', snapshot.oldName);
      if (rawName == null) { clearSegSelection(); return; }
      applySelectedName(rawName);
      return;
    }
    try {
      ag_showSpeakerPicker(_bulkRenameBtn, {
        currentName: snapshot.oldName,
        names: collectRosterNames(),
        selectionMode: { count: snapshot.selected.length },
        onPick: applySelectedName,
        onCancel: clearSegSelection
      });
    } catch {
      const rawName = prompt('Renommer les passages sélectionnés :', snapshot.oldName);
      if (rawName == null) { clearSegSelection(); return; }
      applySelectedName(rawName);
    }
  }

  function doRenameFor(segEl, { triggerEl = null, renameAllEmpty = false, keyState = {} } = {}) {
    const root = editors.transcript; if (!root) return;
    try { if (typeof window.syncDomToModel === 'function') window.syncDomToModel(); } catch { }
    const idx = Array.prototype.indexOf.call(getSegList(root), segEl); if (idx < 0) return;

    const oldName = String(segEl.dataset.speaker || '').trim();
    const proposed = oldName || 'Intervenant';
    const anchor = triggerEl || segEl;

    function finishRename(scope, newName, opts) {
      const n = ag_applyRenameScope({ scope, oldName, newName, idx });
      forgetRosterNameIfUnused(oldName);
      const scopeOneOrAll = scope === 'all' || scope === 'one';
      if (scopeOneOrAll && oldName) {
        let msg = `« ${oldName} » → « ${newName} » (${n}). Cliquez Sauvegarder.`;
        if (opts && opts.spellCorrection) {
          msg += ' Régénérez le compte rendu pour le mettre à jour ; l’orthographe dite à l’oral peut rester dans le texte.';
        }
        toast(msg);
        return;
      }
      toast(
        scope === 'one' ? 'Locuteur mis à jour. Cliquez Sauvegarder.' :
          scope === 'contiguous' ? `Groupe renommé (${n} seg.). Cliquez Sauvegarder.` :
            scope === 'forward' ? `De ce passage jusqu’à la fin (${n}). Cliquez Sauvegarder.` :
            scope === 'all' ? `Toutes les occurrences → « ${newName} » (${n}). Cliquez Sauvegarder.` :
              `Segments sans nom → « ${newName} » (${n}). Cliquez Sauvegarder.`
      );
    }

    function afterNameChosen(rawName) {
      ag_closeSpeakerPicker();
    const newName = normalizeName(rawName);
    if (!newName || newName === oldName) return;
      pushStoredRoster(getJobIdForRoster(), newName);

    const emptyCount = window._segments.reduce((n, s) => n + (+(!String(s.speaker || '').trim())), 0);
    const forwardTargets = ag_renameTargetIndices(window._segments, 'forward', oldName, idx);
    const counts = {
      total: oldName ? ag_countOccurrencesByName(oldName) : 0,
      contig: oldName ? ag_contiguousRangeFrom(idx, oldName).count : 0,
      empty: emptyCount,
      forward: forwardTargets.length,
      offerForward: !!oldName && ag_shouldOfferForward(window._segments, oldName, idx),
      forwardLabel: ag_forwardMenuLabel(window._segments, idx)
    };

    const forEmpty = !oldName;
    ag_showRenameMenu(anchor, {
      oldName, counts, forEmpty,
        onSelect(scope) { finishRename(scope, newName); }
      });
    }

    if (!isSpeakerPickerEnabled()) {
      const rawName = (prompt('Renommer le locuteur :', proposed) || '');
      afterNameChosen(rawName);
      return;
    }
    try {
      ag_showSpeakerPicker(anchor, {
        currentName: oldName,
        names: collectRosterNames(),
        onPick: afterNameChosen,
        onCancel() { }
      });
    } catch {
      const rawName = (prompt('Renommer le locuteur :', proposed) || '');
      afterNameChosen(rawName);
    }
  }




  function attachAudioSync() {
    const root = editors.transcript; if (!root) return;
    const audio = byId('agilo-audio'); if (!audio) return;
    if (root.__syncBound) return;

    bindSplitTrim();
    bindFollowPause(document.getElementById('pane-transcript'));
    bindFollowPause(root);
    removePaneFollowLeftover();
    dispatchTranscriptFollow(_transcriptFollow.armed);

    audio.addEventListener('timeupdate', () => {
      if (__mode !== 'structured' || !window._segments.length) return;
      const k = resolveActiveSegmentIndex(audio.currentTime || 0, window._segments, _activeSeg);
      if (k !== _activeSeg) {
        if (_activeSeg >= 0) getSegList(root)[_activeSeg]?.classList.remove('is-active');
        _activeSeg = k;
        const el = getSegList(root)[k];
        if (el) {
          el.classList.add('is-active');
          scrollToActivePlaybackSegment({ force: false });
        }
      }
    });

    root.__syncBound = true;
  }
  window.attachAudioSync = attachAudioSync;

  /* ====================== Fonctions Lottie pour le chargement du compte-rendu ====================== */

  /**
   * Cache simple pour getTranscriptStatus (évite les appels multiples)
   */
  const __statusCache = new Map();
  const STATUS_CACHE_TTL = 2000; // 2 secondes

  /**
   * Appeler l'API getTranscriptStatus pour obtenir le statut
   * ⚠️ AMÉLIORATION : Ajout de retry et cache
   */
  async function getTranscriptStatus(jobId, auth, retryCount = 0) {
    // Vérifier le cache
    const cacheKey = `${jobId}:${auth.username}:${auth.edition}`;
    const cached = __statusCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < STATUS_CACHE_TTL) {
      if (window.AGILO_DEBUG) console.log('[Editor] Statut depuis cache:', cached.status);
      return cached.status;
    }

    try {
      const url = `${API_BASE}/getTranscriptStatus?jobId=${encodeURIComponent(jobId)}&username=${encodeURIComponent(auth.username)}&token=${encodeURIComponent(auth.token)}&edition=${encodeURIComponent(auth.edition)}`;

      const response = await fetchWithTimeout(url, { timeout: 10000 });

      if (!response.ok) {
        // Retry pour les erreurs 5xx (erreurs serveur)
        if ((response.status >= 500 || response.status === 0) && retryCount < 2) {
          if (window.AGILO_DEBUG) console.log(`[Editor] Retry getTranscriptStatus (${retryCount + 1}/2) pour erreur ${response.status}`);
          await wait(500 * Math.pow(2, retryCount));
          return getTranscriptStatus(jobId, auth, retryCount + 1);
        }
        if (window.AGILO_DEBUG) console.error('[Editor] Erreur HTTP getTranscriptStatus:', response.status);
        return null;
      }

      const data = await response.json();
      let status = null;

      if (data.status === 'OK' && data.transcriptStatus) {
        status = data.transcriptStatus;
      } else if (data.status === 'KO') {
        if (window.AGILO_DEBUG) console.error('[Editor] Erreur API getTranscriptStatus:', data.errorMessage);
        // Vérifier si c'est l'erreur "fichier manquant"
        if (data.errorMessage && /ERROR_SUMMARY_TRANSCRIPT_FILE_NOT_EXISTS/i.test(data.errorMessage)) {
          status = 'ERROR_SUMMARY_TRANSCRIPT_FILE_NOT_EXISTS';
        }
      }

      // Mettre en cache
      if (status !== null) {
        __statusCache.set(cacheKey, { status, timestamp: Date.now() });
        // Nettoyer le cache après 10 secondes pour éviter la croissance infinie
        setTimeout(() => __statusCache.delete(cacheKey), 10000);
      }

      return status;
    } catch (error) {
      // Retry pour les erreurs réseau
      if (retryCount < 2 && (error?.name === 'AbortError' || error?.message?.includes('timeout') || error?.message?.includes('network'))) {
        if (window.AGILO_DEBUG) console.log(`[Editor] Retry getTranscriptStatus (${retryCount + 1}/2) pour erreur réseau`);
        await wait(500 * Math.pow(2, retryCount));
        return getTranscriptStatus(jobId, auth, retryCount + 1);
      }
      if (window.AGILO_DEBUG) console.error('[Editor] Erreur réseau getTranscriptStatus:', error);
      return null;
    }
  }

  /**
   * Initialiser l'animation Lottie avec Webflow
   */
  function initLottieAnimation(element) {
    // Méthode 1: Utiliser Webflow IX2 si disponible
    if (window.Webflow && window.Webflow.require) {
      try {
        const ix2 = window.Webflow.require('ix2');
        if (ix2 && typeof ix2.init === 'function') {
          setTimeout(() => {
            ix2.init();
          }, 100);
        }
      } catch (e) {
        if (window.AGILO_DEBUG) console.log('[Editor] Webflow IX2 non disponible');
      }
    }

    // Méthode 2: Utiliser directement la bibliothèque Lottie si disponible
    if (window.lottie && typeof window.lottie.loadAnimation === 'function') {
      try {
        const animationData = {
          container: element,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          path: 'https://cdn.prod.website-files.com/6815bee5a9c0b57da18354fb/6815bee5a9c0b57da18355b3_Animation%20-%201705419825493.json'
        };

        if (!element._lottie) {
          element._lottie = window.lottie.loadAnimation(animationData);
        }
      } catch (e) {
        if (window.AGILO_DEBUG) console.log('[Editor] Lottie direct non disponible:', e);
      }
    }

    // Méthode 3: Attendre que Webflow charge l'animation
    setTimeout(() => {
      if (window.Webflow && window.Webflow.require) {
        try {
          window.Webflow.require('ix2').init();
        } catch (e) { }
      }
    }, 200);
  }

  function isSummaryUiContextCurrent(context = {}) {
    if (!editorRoot) return true;
    const currentId = String(editorRoot.dataset.jobId || '').trim();
    const ctxId = String(context.jobId || '').trim();
    if (ctxId && currentId && ctxId !== currentId) return false;
    if (context.seq !== undefined && context.seq !== null && context.seq !== __loadSeq) return false;
    return true;
  }

  /**
   * Afficher un indicateur de chargement dans l'onglet Compte-rendu
   * Utilise l'animation Lottie existante
   */
  function showSummaryLoading(context = {}) {
    const ctxJobId = String(context?.jobId || '').trim();
    const ctxSeq = typeof context?.seq === 'number' ? String(context.seq) : '';
    const force = context?.force === true;

    if (!force) {
      if (ctxJobId && __lastLoadJobId && ctxJobId !== __lastLoadJobId) return;
      if (!isSummaryUiContextCurrent({ jobId: ctxJobId || __lastLoadJobId, seq: context?.seq ?? null })) return;
    }

    const summaryEditor = editors.summary || pickSummaryEl();
    if (!summaryEditor) return;

    // Créer le conteneur de chargement
    let loaderContainer = summaryEditor.querySelector('.summary-loading-indicator');

    if (!loaderContainer) {
      loaderContainer = document.createElement('div');
      loaderContainer.className = 'summary-loading-indicator';

      // Chercher l'élément Lottie existant dans le DOM (peut être ailleurs)
      let lottieElement = document.querySelector('#loading-summary');

      // Si l'élément Lottie n'existe pas, le créer
      if (!lottieElement) {
        lottieElement = document.createElement('div');
        lottieElement.id = 'loading-summary';
        lottieElement.className = 'lottie-check-statut';
        lottieElement.setAttribute('data-w-id', '3f0ed4f9-0ff3-907d-5d6d-28f23fb3783f');
        lottieElement.setAttribute('data-animation-type', 'lottie');
        lottieElement.setAttribute('data-src', 'https://cdn.prod.website-files.com/6815bee5a9c0b57da18354fb/6815bee5a9c0b57da18355b3_Animation%20-%201705419825493.json');
        lottieElement.setAttribute('data-loop', '1');
        lottieElement.setAttribute('data-direction', '1');
        lottieElement.setAttribute('data-autoplay', '1');
        lottieElement.setAttribute('data-is-ix2-target', '0');
        lottieElement.setAttribute('data-renderer', 'svg');
        lottieElement.setAttribute('data-default-duration', '2');
        lottieElement.setAttribute('data-duration', '0');
      } else {
        // Si l'élément existe ailleurs, le cloner
        const clonedLottie = lottieElement.cloneNode(true);
        clonedLottie.id = 'loading-summary-clone';
        lottieElement = clonedLottie;
      }

      // Ajouter les textes
      const loadingText = document.createElement('p');
      loadingText.className = 'loading-text';
      loadingText.textContent = 'Génération du compte-rendu en cours...';

      const loadingSubtitle = document.createElement('p');
      loadingSubtitle.className = 'loading-subtitle';
      loadingSubtitle.textContent = 'Cela peut prendre quelques instants';

      summaryEditor.innerHTML = '';
      // Réinitialiser les attributs de lecture seule pendant le chargement
      summaryEditor.removeAttribute('contenteditable');
      summaryEditor.removeAttribute('readonly');
      summaryEditor.style.userSelect = '';
      summaryEditor.style.cursor = '';
      summaryEditor.classList.remove('ag-summary-readonly');
      summaryEditor.appendChild(loaderContainer);
      loaderContainer.appendChild(lottieElement);
      loaderContainer.appendChild(loadingText);
      loaderContainer.appendChild(loadingSubtitle);

      // Initialiser l'animation Lottie après l'ajout au DOM
      setTimeout(() => {
        initLottieAnimation(lottieElement);

        // Fallback: Si après 1 seconde l'animation ne s'affiche pas, afficher un spinner CSS
        setTimeout(() => {
          const hasLottieContent = lottieElement.querySelector('svg, canvas') || lottieElement._lottie;
          if (!hasLottieContent) {
            if (window.AGILO_DEBUG) console.log('[Editor] Lottie ne s\'est pas chargé, utilisation du fallback');
            const fallback = document.createElement('div');
            fallback.className = 'lottie-fallback';
            lottieElement.style.display = 'none';
            loaderContainer.insertBefore(fallback, lottieElement);
          }
        }, 1000);
      }, 100);

    } else {
      // Si le conteneur existe déjà, juste l'afficher
      loaderContainer.style.display = 'flex';

      // Réinitialiser l'animation Lottie
      const lottieElement = loaderContainer.querySelector('#loading-summary, #loading-summary-clone');
      if (lottieElement) {
        setTimeout(() => {
          initLottieAnimation(lottieElement);
        }, 100);
      }
    }

    // Afficher le conteneur
    loaderContainer.style.display = 'flex';
  }

  /**
   * Masquer l'indicateur de chargement
   * ⚠️ AMÉLIORATION : Cherche uniquement dans editors.summary pour éviter les conflits
   */
  function hideSummaryLoading(context = {}) {
    const ctxJobId = String(context?.jobId || '').trim();
    const ctxSeq = typeof context?.seq === 'number' ? String(context.seq) : '';
    const force = context?.force === true;

    if (!force) {
      if (ctxJobId && __lastLoadJobId && ctxJobId !== __lastLoadJobId) return;
      if (!isSummaryUiContextCurrent({ jobId: ctxJobId || __lastLoadJobId, seq: context?.seq ?? null })) return;
    }

    const summaryEditor = editors.summary || pickSummaryEl();
    if (!summaryEditor) return;

    // Chercher uniquement dans summaryEditor, pas dans tout le document
    const loader = summaryEditor.querySelector('.summary-loading-indicator');
    const lottieElement = summaryEditor.querySelector('#loading-summary, #loading-summary-clone');

    if (loader) {
      loader.style.display = 'none';
    }

    if (lottieElement) {
      lottieElement.style.display = 'none';
    }
  }

  /* ====================== Summary repoll (annulable) ====================== */
  /**
   * ⚠️ AMÉLIORATION : Fonction pure qui ne gère plus l'UI directement
   * La gestion du loader est faite dans loadJob()
   */
  async function pollSummaryUntilReady(jobId, auth, { max = 50, baseDelay = 900, signal, seq } = {}) {
    const ref = seq ?? __loadSeq;
    for (let i = 0; i < max; i++) {
      if (signal?.aborted || isStale(ref)) {
        return { ok: false, code: 'CANCELLED' };
      }
      const r = await apiGetWithRetry('summary', jobId, { ...auth }, 0, signal);
      if (r.ok) {
        const raw = r.payload || '';
        // ✅ CORRECTION : Vérifier si non-vide APRÈS sanitization (pour la logique)
        // mais retourner le HTML BRUT pour permettre la détection des styles globaux
        if (!isBlankHtml(sanitizeHtml(raw))) {
          return { ok: true, html: raw };  // ✅ Retourner le HTML BRUT
        }
      } else if (!/READY_SUMMARY_PENDING|NOT_READY|PENDING/i.test(String(r.code || ''))) {
        return r;
      }
      await wait(baseDelay * Math.pow(1.3, i));
    }
    return { ok: false, code: 'READY_SUMMARY_PENDING' };
  }

  let __lastLoadJobId = null;
  let __loadSeq = 0;
  let __activeFetchCtl = null;
  function computeSeq() { return (++__loadSeq); }
  function isStale(seq) { return (seq !== __loadSeq); }


  let __wdTimer;
  let __wdToken = 0;

  window.addEventListener('agilo:beforeload', (e) => {
    try { correctionReset(); } catch { }
    try { window.AgiloConfidence?.resetSessionState?.(); } catch { }
    // ⚠️ AMÉLIORATION : Nettoyer immédiatement tous les états précédents
    try { __activeFetchCtl?.abort?.(); } catch { }
    clearTimeout(__wdTimer);
    __wdToken++;

    editors.transcript = pickTranscriptEl();
    editors.summary = pickSummaryEl();

    const tr = editors.transcript, sm = editors.summary;

    // ⚠️ AMÉLIORATION : Toujours réinitialiser le contenu pour éviter les messages qui restent
    if (tr) {
      tr.setAttribute('aria-busy', 'true');
      tr.innerHTML = '<div class="ag-loader">Chargement du transcript…</div>';
    }
    if (sm) {
      sm.setAttribute('aria-busy', 'true');
      hideSummaryLoading({ force: true });
      sm.innerHTML = '<div class="ag-loader">Chargement du compte-rendu…</div>';
    }

    const my = __wdToken;
    __wdTimer = setTimeout(() => {
      if (my !== __wdToken) return;
      const trL = tr?.querySelector('.ag-loader');
      if (tr?.getAttribute('aria-busy') === 'true' && trL) trL.textContent = 'Chargement plus long que prévu…';
      const smL = sm?.querySelector('.ag-loader');
      if (sm?.getAttribute('aria-busy') === 'true' && smL) smL.textContent = 'Chargement plus long que prévu…';
    }, 8000);
  });


  async function loadJob(jobId) {
    // ✅ CORRECTION : Déclarer isSummaryPending au début de la fonction pour qu'elle soit accessible dans le finally
    let isSummaryPending = false;
    const id = String(jobId || '').trim();
    if (!id) return;

    // ⚠️ AMÉLIORATION : Nettoyer immédiatement le timer précédent
    clearTimeout(__wdTimer);
    __wdToken++;

    __lastLoadJobId = id;
    if (editorRoot) {
      editorRoot.dataset.jobId = id;
    }

    if (!SOFT_CANCEL) { try { __activeFetchCtl?.abort?.(); } catch { } }
    __activeFetchCtl = new AbortController();

    // ⚠️ AMÉLIORATION : S'assurer que les éditeurs sont à jour
    editors.transcript = pickTranscriptEl();
    editors.summary = pickSummaryEl();

    if (window.__agiloOrchestrator && !window.__agiloOrchestrator.__editorSubscribed) {
      window.__agiloOrchestrator.subscribe('editor', {
        cancel() {
          try { __activeFetchCtl?.abort?.(); } catch { }
          if (window.AGILO_DEBUG) console.log('[Editor] Cancelled by orchestrator (no DOM reset)');
        }
      });
      window.__agiloOrchestrator.__editorSubscribed = true;
    }

    const seq = computeSeq();
    const showSummaryLoadingScoped = () => showSummaryLoading({ jobId: id, seq });
    const hideSummaryLoadingScoped = (opts = {}) => hideSummaryLoading({ jobId: id, seq, ...opts });

    await waitFrames(1);

    editors.transcript = pickTranscriptEl();
    editors.summary = pickSummaryEl();

    try { clearAll(); } catch { }
    try { window.AgiloConfidence?.resetSessionState?.(); } catch { }

    const auth = await ensureAuth();
    if (isStale(seq)) {
      // ⚠️ AMÉLIORATION : Nettoyer aria-busy même si stale
      clearTimeout(__wdTimer);
      __wdToken++;
      editors.transcript?.removeAttribute('aria-busy');
      editors.summary?.removeAttribute('aria-busy');
      hideSummaryLoadingScoped();
      return;
    }

    if (!auth.username || !auth.token) {
      clearTimeout(__wdTimer);
      __wdToken++;
      try { window.__agiloLoadPendingToken = id; } catch { }

      toast('Authentification manquante');
      editors.transcript?.removeAttribute('aria-busy');
      editors.summary?.removeAttribute('aria-busy');
      hideSummaryLoadingScoped({ force: true });
      return;
    }
    try { window.__agiloLoadPendingToken = ''; } catch { }
    try {
      const settle = (promise) => promise.then(
        (value) => ({ status: 'fulfilled', value }),
        (reason) => ({ status: 'rejected', reason })
      );
      const transcriptReq = apiGetWithRetry('transcript', id, { ...auth }, 0, __activeFetchCtl.signal);
      const summaryReq = apiGetWithRetry('summary', id, { ...auth }, 0, __activeFetchCtl.signal);

      const tRes = await settle(transcriptReq);
      if (isStale(seq)) {
        // ⚠️ AMÉLIORATION : Nettoyer aria-busy même si stale
        clearTimeout(__wdTimer);
        __wdToken++;
        editors.transcript?.removeAttribute('aria-busy');
        editors.summary?.removeAttribute('aria-busy');
        hideSummaryLoadingScoped();
        return;
      }

      if (tRes.status === 'fulfilled' && tRes.value.ok) {

        const raw = tRes.value.payload || '';
        const json = parseMaybeJson(raw, tRes.value.contentType || '');

        try {
          if (json && Array.isArray(json.segments)) {
            window._segments = mapNicoJsonToSegments(json);
          } else {
            const plain = String(raw || '').replace(/\r\n?/g, '\n').trim();
            window._segments = plain ? [{ id: 's0', start: 0, end: null, speaker: '', text: plain }] : [];
          }
        } catch (e) {
          if (window.AGILO_DEBUG) console.error('[mapJson] crash', e);
          window._segments = []
        }

        _activeSeg = -1;
        __mode = (window._segments.length && window._segments.every(s => Number.isFinite(s.start)))
          ? 'structured'
          : 'plain';

        if (!window._segments.length && editors.transcript) {
          renderSegments([]);
          const box = editors.transcript.querySelector('.ag-plain');
          if (box) box.textContent = (json ? '' : (raw || ''));
        } else {
          renderSegments(window._segments);
          attachAudioSync();
        }

        {
          const loadedDto = {
            job_meta: {
              jobId: /^\d+$/.test(String(id)) ? parseInt(String(id), 10) : 0,
              milli_duration: (window._segments || []).reduce((max, s) => {
                const end = Number.isFinite(s.end) ? s.end : (Number(s.start) || 0);
                return Math.max(max, Math.round(end * 1000));
              }, 0),
              speakerLabels: (window._segments || []).some((s) => String(s.speaker || '').trim() && s.speaker !== 'Speaker_A')
            },
            segments: (window._segments || []).map((s, i) => ({
              id: String(s.id || `s${i}`),
              milli_start: Math.max(0, Math.round((Number(s.start) || 0) * 1000)),
              milli_end: Math.max(0, Math.round((Number.isFinite(s.end) ? s.end : (Number(s.start) || 0)) * 1000)),
              speaker: String(s.speaker || ''),
              text: String(s.text || '')
            }))
          };
          window.__agiloLastLoadedTranscript = { jobId: String(id), transcript: loadedDto };
          window.dispatchEvent(new CustomEvent('agilo:transcript-loaded', {
            detail: { jobId: String(id), transcript: loadedDto }
          }));
        }

        if (window.AgiloConfidence && __mode === 'structured' && editors.transcript && window._segments?.length) {
          const loadSeq = seq;
          const mainForConf = {
            segments: window._segments.map((s, i) => ({
              id: String(s.id || `s${i}`),
              text: String(s.text || '')
            }))
          };
          Promise.resolve().then(async () => {
            if (isStale(loadSeq)) return;
            await window.AgiloConfidence.applyAfterTranscriptLoad({
              apiBaseUrl: API_BASE,
              credentials: {
                username: auth.username,
                token: auth.token,
                edition: auth.edition
              },
              jobId: id,
              mainJson: mainForConf,
              transcriptRoot: editors.transcript,
              signal: __activeFetchCtl.signal
            });
            if (isStale(loadSeq)) return;
          }).catch((confErr) => {
            if (confErr?.name !== 'AbortError' && window.AGILO_DEBUG) {
              console.warn('[agilo:confidence] apply failed', confErr);
            }
          });
        }

        if (window._segments?.length) {
          const ends = window._segments.filter(s => Number.isFinite(s.end)).map(s => s.end);
          if (ends.length) window.__agiloExpectedDuration = Math.max(...ends);
        }

        if ((toolbar.srch?.value || '').trim()) highlight();
      } else {
        const val = (tRes.status === 'fulfilled' ? tRes.value : null);
        if (val?.code === 'CANCELLED') return;
        const msg = val ? humanizeError({ where: 'transcript', code: val.code, json: val.json, httpStatus: val.httpStatus })
          : "Chargement du transcript annulé (veuillez recharger la page)";
        if (editors.transcript) {
          editors.transcript.innerHTML = '';
          editors.transcript.appendChild(renderAlert(msg, technicalDetailsFromJson(val?.json, val?.raw || '') || ''));
        }
        window._segments = []
      }
      editors.transcript?.removeAttribute('aria-busy');

      const sRes = await settle(summaryReq);
      if (isStale(seq)) {
        // ⚠️ AMÉLIORATION : Nettoyer aria-busy même si stale
        clearTimeout(__wdTimer);
        __wdToken++;
        editors.transcript?.removeAttribute('aria-busy');
        editors.summary?.removeAttribute('aria-busy');
        hideSummaryLoadingScoped();
        return;
      }
      let summaryEmpty = true;

      // ⚠️ NOUVEAU : Vérifier le statut avec getTranscriptStatus pour savoir si le compte-rendu est en cours
      // ⚠️ OPTIMISATION : Ne vérifier que si on n'a pas déjà le compte-rendu
      let transcriptStatus = null;
      // ✅ CORRECTION : isSummaryPending est maintenant déclaré au début de loadJob()

      // Vérifier le statut seulement si nécessaire (pas de compte-rendu reçu ou vide)
      const needsStatusCheck = !(sRes.status === 'fulfilled' && sRes.value.ok && !isBlankHtml(sanitizeHtml(sRes.value.payload || '')));

      if (needsStatusCheck) {
        try {
          transcriptStatus = await getTranscriptStatus(id, auth);
          if (window.AGILO_DEBUG) console.log('[Editor] Statut transcript:', transcriptStatus);
          isSummaryPending = transcriptStatus === 'READY_SUMMARY_PENDING';

          // ⚠️ AMÉLIORATION : Si le statut est READY_SUMMARY_PENDING, afficher le loader Lottie
          // Remplacer le loader simple de beforeload par le loader Lottie
          if (isSummaryPending && editors.summary) {
            // Vérifier si on a encore le loader simple de beforeload
            const simpleLoader = editors.summary.querySelector('.ag-loader');
            if (simpleLoader) {
              // Remplacer par le loader Lottie
              editors.summary.innerHTML = '';
              // Réinitialiser les attributs de lecture seule (pendant le chargement)
              editors.summary.removeAttribute('contenteditable');
              editors.summary.removeAttribute('readonly');
              editors.summary.style.userSelect = '';
              editors.summary.style.cursor = '';
              editors.summary.classList.remove('ag-summary-readonly');
            }
            showSummaryLoadingScoped();
          }
        } catch (e) {
          if (window.AGILO_DEBUG) console.error('[Editor] Erreur getTranscriptStatus:', e);
        }
      }

      if (sRes.status === 'fulfilled' && sRes.value.ok) {
        // ✅ CORRECTION : Garder le HTML brut pour la détection des styles globaux
        let rawHtml = sRes.value.payload || '';
        let cleaned = sanitizeHtml(rawHtml);  // Pour vérifier si vide
        if (isBlankHtml(cleaned)) {
          // Si le statut est PENDING, garder le loader affiché pendant le polling
          if (!isSummaryPending && editors.summary) {
            showSummaryLoadingScoped(); // Afficher le loader si pas déjà affiché
          }

          const polled = await pollSummaryUntilReady(id, { ...auth }, { signal: __activeFetchCtl.signal, seq });
          if (polled.ok) {
            rawHtml = polled.html || '';  // ✅ polled.html est maintenant brut
            cleaned = sanitizeHtml(rawHtml);  // Pour vérifier si vide
            hideSummaryLoadingScoped(); // Cacher le loader une fois le compte-rendu prêt
          } else if (polled.code === 'READY_SUMMARY_PENDING' || isSummaryPending) {
            // Si toujours en cours après polling, garder le loader affiché
            if (editors.summary && !editors.summary.querySelector('.summary-loading-indicator')) {
              showSummaryLoadingScoped();
            }
          } else {
            // ⚠️ AMÉLIORATION : Cacher le loader en cas d'erreur définitive
            hideSummaryLoadingScoped();
          }
        }
        if (!isBlankHtml(cleaned)) {
          if (isStale(seq) || !isSummaryUiContextCurrent({ jobId: id, seq })) return;
          summaryEmpty = false;
          hideSummaryLoadingScoped(); // S'assurer que le loader est caché
          if (editors.summary) {
            // ✅ ISOLATION : Passer le HTML BRUT pour permettre la détection des styles globaux
            injectSummaryContent(rawHtml);

            // ✅ VÉRIFICATION CACHE : Détecter et corriger les problèmes de cache après injection
            if (!checkAndFixCacheIssue(rawHtml)) {
              // Si pas de problème de cache, continuer normalement
            }
          }
        } else if (editors.summary && !isSummaryPending) {
          // Afficher le loader seulement si pas déjà affiché (statut PENDING)
          if (!editors.summary.querySelector('.summary-loading-indicator')) {
            editors.summary.replaceChildren(
              renderAlert("Résumé en préparation…", "Le serveur n'a pas encore publié le HTML du compte-rendu.")
            );
            // Réinitialiser les attributs de lecture seule si pas de contenu
            editors.summary.removeAttribute('contenteditable');
            editors.summary.removeAttribute('readonly');
            editors.summary.style.userSelect = '';
            editors.summary.style.cursor = '';
            editors.summary.classList.remove('ag-summary-readonly');
          }
        }

      } else {
        const val = (sRes.status === 'fulfilled' ? sRes.value : null);
        if (val?.code === 'CANCELLED') return;

        const code = String(val?.code || '');
        const looksPending = /READY_SUMMARY_PENDING|NOT_READY|PENDING|ERROR_SUMMARY_TRANSCRIPT_FILE_NOT_EXISTS/i.test(code);
        const httpLooksPending = (val?.httpStatus === 404 || val?.httpStatus === 204);

        if (looksPending || httpLooksPending) {
          // Si le statut est PENDING, afficher le loader Lottie
          if (!isSummaryPending && editors.summary) {
            // Vérifier à nouveau le statut si on ne l'a pas déjà fait
            if (!transcriptStatus) {
              try {
                transcriptStatus = await getTranscriptStatus(id, auth);
                isSummaryPending = transcriptStatus === 'READY_SUMMARY_PENDING';
              } catch (e) {
                if (window.AGILO_DEBUG) console.error('[Editor] Erreur getTranscriptStatus (retry):', e);
              }
            }
            if (isSummaryPending || looksPending) {
              showSummaryLoadingScoped();
            }
          } else if (isSummaryPending && editors.summary) {
            showSummaryLoadingScoped(); // S'assurer que le loader est affiché
          }

          const polled = await pollSummaryUntilReady(id, { ...auth }, { signal: __activeFetchCtl.signal, seq });
          if (polled.ok && !isBlankHtml(sanitizeHtml(polled.html || ''))) {
            if (isStale(seq) || !isSummaryUiContextCurrent({ jobId: id, seq })) return;
            summaryEmpty = false;
            hideSummaryLoadingScoped(); // Cacher le loader une fois le compte-rendu prêt
            if (editors.summary) {
              // ✅ ISOLATION : polled.html est maintenant brut (non sanitizé)
              injectSummaryContent(polled.html);

              // ✅ VÉRIFICATION CACHE : Détecter et corriger les problèmes de cache après injection
              if (!checkAndFixCacheIssue(polled.html)) {
                // Si pas de problème de cache, continuer normalement
              }
            }
          } else if (editors.summary) {
            // Si toujours en cours, garder le loader, sinon afficher l'erreur
            if (polled.code === 'READY_SUMMARY_PENDING' || isSummaryPending) {
              if (!editors.summary.querySelector('.summary-loading-indicator')) {
                showSummaryLoadingScoped();
              }
            } else {
              // ⚠️ AMÉLIORATION : Toujours cacher le loader en cas d'erreur définitive
              hideSummaryLoadingScoped();
              const msg = humanizeError({ where: 'summary', code: val?.code, json: val?.json, httpStatus: val?.httpStatus });
              editors.summary.innerHTML = '';
              // Réinitialiser les attributs de lecture seule en cas d'erreur
              editors.summary.removeAttribute('contenteditable');
              editors.summary.removeAttribute('readonly');
              editors.summary.style.userSelect = '';
              editors.summary.style.cursor = '';
              editors.summary.classList.remove('ag-summary-readonly');
              editors.summary.appendChild(renderAlert(msg, technicalDetailsFromJson(val?.json, '') || ''));
            }
          }
        } else if (editors.summary) {
          hideSummaryLoadingScoped(); // Cacher le loader en cas d'erreur
          const msg = humanizeError({ where: 'summary', code: val?.code, json: val?.json, httpStatus: val?.httpStatus });
          editors.summary.innerHTML = '';
          editors.summary.appendChild(renderAlert(msg, technicalDetailsFromJson(val?.json, '') || ''));
        }
      }
      updateDownloadLinks(id, auth, { summaryEmpty });
      if (editorRoot) {
        editorRoot.dataset.jobId = id;
        editorRoot.dataset.summaryEmpty = summaryEmpty ? '1' : '0';
      }
    } catch (e) {
      if (e?.name === 'AbortError') return;
      hideSummaryLoadingScoped({ force: true }); // S'assurer que le loader est caché en cas d'erreur
      const errBox = renderAlert("Erreur de chargement.", e?.message || '');
      if (editors.transcript) editors.transcript.replaceChildren(errBox.cloneNode(true));
      if (editors.summary) editors.summary.replaceChildren(errBox.cloneNode(true));
      if (window.AGILO_DEBUG) console.error(e);
    } finally {
      // ⚠️ AMÉLIORATION : Toujours nettoyer le timer et les états, même si stale
      clearTimeout(__wdTimer);
      __wdToken++;

      // ⚠️ AMÉLIORATION : Toujours retirer aria-busy, même si stale (évite les états bloqués)
      // Seule exception : si vraiment en cours de chargement d'un autre job
      const currentJobId = String(id || '').trim();
      const editorJobId = editorRoot?.dataset?.jobId || '';

      // Si le jobId correspond toujours, on peut retirer aria-busy
      // Sinon, c'est qu'un autre job est en cours, on laisse le beforeload gérer
      if (!currentJobId || currentJobId === editorJobId || isStale(seq)) {
        editors.transcript?.removeAttribute('aria-busy');
        editors.summary?.removeAttribute('aria-busy');
      }

      // S'assurer que le loader est toujours caché à la fin (sauf si vraiment en cours)
      if (!isSummaryPending) {
        hideSummaryLoadingScoped();
      }
    }
  }

  (function init() {
    setupInsightShortcuts();

    const urlJob = new URLSearchParams(location.search).get('jobId');
    const dataJob = editorRoot?.dataset.jobId || '';
    const seed = (urlJob || dataJob || '').trim();
    if (seed) loadJob(seed);
  })();

  window.addEventListener('agilo:load', (e) => {
    const raw = e?.detail?.jobId ?? e?.detail ?? '';
    const id = String(raw || '').trim();
    if (!id) return;

    // ⚠️ AMÉLIORATION : Nettoyer le timer précédent au cas où
    clearTimeout(__wdTimer);
    __wdToken++;

    const uiReadySameJob =
      id === __lastLoadJobId &&
      editors.transcript?.getAttribute('aria-busy') !== 'true' &&
      editorRoot?.dataset.jobId === id;

    if (uiReadySameJob) {
      // ⚠️ AMÉLIORATION : S'assurer que aria-busy est bien retiré même si on skip
      editors.transcript?.removeAttribute('aria-busy');
      editors.summary?.removeAttribute('aria-busy');
      return;
    }
    loadJob(id);
  });


  window.addEventListener('agilo:token', () => {
    const jid =
      (editorRoot?.dataset.jobId ||
        new URLSearchParams(location.search).get('jobId') ||
        '').trim();
    const pending = String(window.__agiloLoadPendingToken || '').trim();
    const targetJob = pending || jid;
    if (!targetJob) return;

    const auth = readAuthSnapshot();
    const summaryEmpty = editorRoot?.dataset.summaryEmpty === '1';
    updateDownloadLinks(jid || targetJob, auth, { summaryEmpty });

    if (auth.username && auth.token && pending) {
      try { window.__agiloLoadPendingToken = ''; } catch { }
      try {
        loadJob(pending);
      } catch (e) {
        if (window.AGILO_DEBUG) console.warn('[Editor] reload après agilo:token:', e);
      }
    }
  });

  // Ajouter les styles CSS pour le loader Lottie
  (function injectSummaryLoadingStyles() {
    if (document.querySelector('#agilo-summary-loading-styles')) return;

    const style = document.createElement('style');
    style.id = 'agilo-summary-loading-styles';
    style.textContent = `
      /* Conteneur de chargement - utilise vos variables CSS */
      .summary-loading-indicator {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 60px 20px;
        text-align: center;
        min-height: 300px;
        background: var(--agilo-surface, var(--color--white, #ffffff));
        color: var(--agilo-text, var(--color--gris_foncé, #020202));
      }
      
      /* Animation Lottie centrée */
      .summary-loading-indicator #loading-summary,
      .summary-loading-indicator #loading-summary-clone {
        width: 88px;
        height: 88px;
        margin: 0 auto 24px;
        display: block;
      }
      
      /* Fallback si Lottie ne charge pas - spinner CSS */
      .summary-loading-indicator .lottie-fallback {
        width: 88px;
        height: 88px;
        margin: 0 auto 24px;
        border: 4px solid var(--agilo-border, rgba(0,0,0,0.12));
        border-top: 4px solid var(--agilo-primary, var(--color--blue, #174a96));
        border-radius: 50%;
        animation: spin 1s linear infinite;
      }
      
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      
      /* Texte de chargement */
      .summary-loading-indicator .loading-text {
        font: 500 16px/1.35 system-ui, -apple-system, Segoe UI, Roboto, Arial;
        color: var(--agilo-text, var(--color--gris_foncé, #020202));
        margin-top: 8px;
        margin-bottom: 4px;
      }
      
      .summary-loading-indicator .loading-subtitle {
        font: 400 14px/1.4 system-ui, -apple-system, Segoe UI, Roboto, Arial;
        color: var(--agilo-dim, var(--color--gris, #525252));
        margin-top: 8px;
      }
      
      /* Animation d'apparition douce */
      .summary-loading-indicator {
        animation: fadeIn 0.3s ease-out;
      }
      
      @keyframes fadeIn {
        from {
          opacity: 0;
          transform: translateY(10px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }
      
      /* Respecte "réduire les animations" */
      @media (prefers-reduced-motion: reduce) {
        .summary-loading-indicator {
          animation: none;
        }
        .summary-loading-indicator .lottie-fallback {
          animation: none;
        }
      }
      
      /* Iframe pour isolation des styles du compte-rendu */
      .ag-summary-iframe {
        width: 100%;
        border: none;
        min-height: max(600px, 100svh);
        background: white;
        display: block;
      }
      
      #summaryEditor.ag-summary-readonly {
        overflow: auto;
      }

      /* =====================================================================
         SCROLLPORTS & BARRE CLASSIQUE ATTRAPABLE (Transcription / CR / Assistant)
         ===================================================================== */
      #pane-transcript.is-active,
      #pane-summary.is-active,
      #pane-chat.is-active {
        display: flex;
        flex-direction: column;
        flex: 1 1 0%;
        min-height: 0;
      }
      #pane-transcript.edtr-pane,
      #pane-summary.edtr-pane {
        position: relative;
        overflow: visible;
      }
      #pane-chat.edtr-pane {
        overflow: visible;
      }
      #transcriptEditor,
      #summaryEditor {
        flex: 1 1 auto;
        width: 100%;
        height: auto;
        min-height: clamp(30rem, calc(100dvh - 9rem), 92dvh);
        max-height: none;
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        border-bottom: 1px solid #e2e8f0;
        box-sizing: border-box;
      }
      #summaryEditor,
      #summaryEditor.ag-summary-readonly {
        overflow-x: auto;
        overflow-y: auto;
      }
      #chatView {
        flex: 0 1 auto;
        width: 100%;
        height: auto;
        min-height: 0;
        max-height: clamp(20rem, calc(100dvh - 15rem), 72dvh);
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        box-sizing: border-box;
      }
      .ag-scroll-more-cue {
        position: absolute;
        right: 1.375rem;
        bottom: 0.625rem;
        z-index: 5;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.375rem;
        width: auto;
        max-width: calc(100% - 2.75rem);
        margin: 0;
        padding: 0.375rem 0.75rem;
        border: 1px solid color-mix(in srgb, var(--agilo-primary, var(--color--blue, #174a96)) 28%, #dbe4f0);
        border-radius: 999px;
        background: #fff;
        color: var(--agilo-primary, var(--color--blue, #174a96));
        font: 600 0.75rem/1.25 system-ui, -apple-system, Segoe UI, Roboto, Arial;
        box-shadow: 0 0.25rem 0.875rem rgba(23, 74, 150, 0.12);
        cursor: pointer;
      }
      .ag-scroll-more-cue:hover {
        background: #f4f8fd;
      }
      .ag-scroll-more-cue:focus-visible {
        outline: 2px solid var(--agilo-primary, var(--color--blue, #174a96));
        outline-offset: 0.125rem;
      }
      .ag-scroll-more-cue[hidden] {
        display: none !important;
      }
      .ag-scroll-more-cue__ico {
        width: 0.875rem;
        height: 0.875rem;
        flex: 0 0 0.875rem;
      }
      #transcriptEditor::-webkit-scrollbar,
      #summaryEditor::-webkit-scrollbar,
      #chatView::-webkit-scrollbar {
        width: 12px;
        height: 12px;
      }
      #transcriptEditor::-webkit-scrollbar-track,
      #summaryEditor::-webkit-scrollbar-track,
      #chatView::-webkit-scrollbar-track {
        background: #eef2f7;
        border-radius: 999px;
      }
      #transcriptEditor::-webkit-scrollbar-thumb,
      #summaryEditor::-webkit-scrollbar-thumb,
      #chatView::-webkit-scrollbar-thumb {
        background: color-mix(in srgb, var(--agilo-primary, var(--color--blue, #174a96)) 45%, #8fa3bf);
        border: 2px solid #eef2f7;
        border-radius: 999px;
        min-height: 44px;
      }
      #transcriptEditor::-webkit-scrollbar-thumb:hover,
      #summaryEditor::-webkit-scrollbar-thumb:hover,
      #chatView::-webkit-scrollbar-thumb:hover {
        background: color-mix(in srgb, var(--agilo-primary, var(--color--blue, #174a96)) 72%, #64748b);
      }
      #transcriptEditor::-webkit-scrollbar-thumb:active,
      #summaryEditor::-webkit-scrollbar-thumb:active,
      #chatView::-webkit-scrollbar-thumb:active {
        background: var(--agilo-primary, var(--color--blue, #174a96));
      }
      #transcriptEditor::-webkit-scrollbar-corner,
      #summaryEditor::-webkit-scrollbar-corner,
      #chatView::-webkit-scrollbar-corner {
        background: #eef2f7;
      }
      @supports (-moz-appearance: none) {
        #transcriptEditor,
        #summaryEditor,
        #chatView {
          scrollbar-width: auto;
          scrollbar-color: #6b84aa #eef2f7;
        }
      }
      @media (max-width: 48rem) {
        #pane-transcript.is-active,
        #pane-summary.is-active,
        #pane-chat.is-active {
          flex: 0 0 auto;
        }
        #transcriptEditor,
        #summaryEditor {
          flex: 0 0 auto;
          contain: none;
          height: auto;
          max-height: 75dvh;
          min-height: 13.75rem;
          -webkit-overflow-scrolling: touch;
        }
        #chatView {
          flex: 0 1 auto;
          contain: none;
          height: auto;
          min-height: 0;
          max-height: 60dvh;
          -webkit-overflow-scrolling: touch;
        }
        #transcriptEditor::-webkit-scrollbar,
        #summaryEditor::-webkit-scrollbar,
        #chatView::-webkit-scrollbar {
          width: 8px;
          height: 8px;
        }
        #transcriptEditor::-webkit-scrollbar-thumb,
        #summaryEditor::-webkit-scrollbar-thumb,
        #chatView::-webkit-scrollbar-thumb {
          border-width: 1px;
        }
      }

      /* =====================================================================
         MENU DE PORTÉE — Renommage locuteur (version FIXED + responsive)
         ===================================================================== */
      .ag-rename-menu{
        position:fixed;
        z-index:99999;
        min-width:240px;
        max-width:min(92vw, 420px);
        max-height:min(320px, 50vh);
        overflow:auto;
        overscroll-behavior:contain;
        background:var(--agilo-surface, var(--color--white, #fff));
        color:var(--agilo-text, var(--color--gris_foncé, #020202));
        border:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        border-radius:var(--agilo-radius, var(--0-5_radius, .5rem));
        box-shadow:var(--agilo-shadow, 0 8px 24px rgba(0,0,0,.14));
      }

      .ag-rename-menu__hd{
        padding:10px 12px;
        font-weight:600;
        border-bottom:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        background:var(--agilo-surface-2, var(--color--blanc_gris, #f8f9fa));
      }

      .ag-rename-menu__row{
        display:block;
        width:100%;
        text-align:left;
        padding:10px 12px;
        background:transparent;
        border:0;
        cursor:pointer;
        color:inherit;
        font:500 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto;
      }

      .ag-rename-menu__row:hover,
      .ag-rename-menu__row:focus-visible{
        background:var(--agilo-surface-2, var(--color--blanc_gris, #f8f9fa));
        outline:none;
        box-shadow:none;
      }

      .ag-rename-menu__muted{
        color:var(--agilo-dim, var(--color--gris, #525252));
        font-size:12px;
        margin-left:.4rem;
      }

      #pane-transcript .ag-seg__head .speaker{
        cursor:pointer;
      }
      #pane-transcript .ag-seg__head .rename-btn{
        opacity:.55;
      }
      #pane-transcript .ag-seg__head .rename-btn:hover,
      #pane-transcript .ag-seg__head .rename-btn:focus-visible{
        opacity:1;
        box-shadow:0 0 0 2px color-mix(in srgb, var(--agilo-primary, #174a96) 65%, transparent);
      }
      #pane-transcript .ag-seg__head .rename-btn svg{
        width:1em;
        height:1em;
        display:block;
      }

      .ag-speaker-picker{
        position:fixed;
        z-index:99999;
        min-width:260px;
        max-width:min(92vw, 360px);
        max-height:min(520px, 70vh);
        display:flex;
        flex-direction:column;
        overflow:hidden;
        overscroll-behavior:contain;
        background:var(--agilo-surface, var(--color--white, #fff));
        color:var(--agilo-text, var(--color--gris_foncé, #020202));
        border:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        border-radius:var(--agilo-radius, var(--0-5_radius, .5rem));
        box-shadow:var(--agilo-shadow, 0 8px 24px rgba(0,0,0,.14));
        font:500 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto;
      }
      .ag-speaker-picker__spell{
        display:flex;
        flex-direction:column;
        gap:8px;
        padding:10px 10px 8px;
        border-bottom:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        flex:0 0 auto;
      }
      .ag-speaker-picker__spell-title{
        font-size:13px;
        font-weight:700;
      }
      .ag-speaker-picker__spell-input{
        width:100%;
        min-width:0;
        padding:6px 8px;
        border:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        border-radius:var(--agilo-radius, var(--0-5_radius, .5rem));
        font:inherit;
        color:inherit;
        background:var(--agilo-surface, var(--color--white, #fff));
      }
      .ag-speaker-picker__spell-all{
        display:flex;
        align-items:center;
        gap:6px;
        font-size:12px;
        font-weight:600;
      }
      .ag-speaker-picker__spell-go{
        align-self:flex-start;
        border:0;
        border-radius:var(--agilo-radius, var(--0-5_radius, .5rem));
        background:#174A96;
        color:#fff;
        font:inherit;
        font-weight:700;
        padding:6px 12px;
        cursor:pointer;
      }
      .ag-speaker-picker__row.is-correct .ag-speaker-picker__name{
        font-weight:700;
      }
      .ag-speaker-picker__search{
        display:flex;
        align-items:center;
        gap:8px;
        margin:8px 10px 0;
        padding:6px 8px;
        border:1px solid var(--agilo-border, var(--color--noir_25, #343a4040));
        border-radius:var(--agilo-radius, var(--0-5_radius, .5rem));
        background:var(--agilo-surface, var(--color--white, #fff));
        flex:0 0 auto;
      }
      .ag-speaker-picker__search:focus-within{
        border-color:var(--agilo-border, var(--color--noir_25, #343a4040));
        outline:none;
        box-shadow:none;
      }
      .ag-speaker-picker__ico{
        width:18px;
        height:18px;
        flex:0 0 18px;
        color:var(--agilo-dim, var(--color--gris, #525252));
      }
      .ag-speaker-picker__input{
        flex:1;
        min-width:0;
        border:0;
        border-radius:0;
        background:transparent;
        outline:none;
        box-shadow:none;
        -webkit-appearance:none;
        appearance:none;
        font:inherit;
        color:inherit;
      }
      .ag-speaker-picker__input:focus,
      .ag-speaker-picker__input:focus-visible{
        outline:none;
        box-shadow:none;
        -webkit-appearance:none;
        appearance:none;
      }
      .ag-speaker-picker *:focus,
      .ag-speaker-picker *:focus-visible{
        outline:none;
        box-shadow:none;
      }
      .ag-speaker-picker__list{
        overflow:auto;
        flex:1;
        overscroll-behavior:contain;
      }
      .ag-speaker-picker__hd{
        padding:8px 12px 4px;
        font-size:11px;
        font-weight:600;
        letter-spacing:.04em;
        text-transform:uppercase;
        color:var(--agilo-dim, var(--color--gris, #525252));
      }
      .ag-speaker-picker__row{
        display:flex;
        align-items:center;
        gap:8px;
        width:100%;
        text-align:left;
        padding:8px 12px;
        background:transparent;
        border:0;
        cursor:pointer;
        color:inherit;
        font:inherit;
      }
      .ag-speaker-picker__row:hover,
      .ag-speaker-picker__row.is-active,
      .ag-speaker-picker__row:focus-visible{
        background:var(--agilo-surface-2, var(--color--blanc_gris, #f8f9fa));
        outline:none;
        box-shadow:none;
        border-radius:0;
      }
      .ag-speaker-picker__dot{
        width:8px;
        height:8px;
        border-radius:50%;
        flex:0 0 8px;
      }
      .ag-speaker-picker__name{
        flex:1;
        min-width:0;
        overflow:hidden;
        text-overflow:ellipsis;
        white-space:nowrap;
        font-weight:600;
        color:var(--agilo-text, var(--color--gris_foncé, #020202));
      }
      .ag-speaker-picker__count{
        color:var(--agilo-dim, var(--color--gris, #525252));
        font-size:12px;
      }
      .ag-speaker-picker__check{
        display:inline-flex;
        width:14px;
        height:14px;
        color:var(--agilo-primary, var(--color--blue, #174a96));
      }
      .ag-speaker-picker__check svg{
        width:14px;
        height:14px;
      }
      .ag-speaker-picker__empty{
        padding:16px 12px;
        color:var(--agilo-dim, var(--color--gris, #525252));
        font-size:13px;
      }
    `;
    document.head.appendChild(style);
  })();

  window.addEventListener('online', () => {
    const jid = (editorRoot?.dataset.jobId || new URLSearchParams(location.search).get('jobId') || '').trim();
    if (jid) loadJob(jid);
  });
  function serializeSmart() { return ''; }
  window.AgiloEditors = { ...(window.AgiloEditors || {}), loadJob, serializeSmart, scrollIntoView: agiloScrollIntoView, injectSummaryContent };

  function openChatTab() {
    if (window.AgiloChat?.openConversation) { try { window.AgiloChat.openConversation(); } catch { } }

    const tab = document.querySelector('#tab-chat,[data-tab="chat"][role="tab"],button[aria-controls="pane-chat"]');
    const pane = byId('pane-chat');

    if (tab) {
      tab.removeAttribute('disabled');
      if (tab.getAttribute('aria-selected') !== 'true') {
        tab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    }
    setTimeout(() => {
      if (pane && (pane.hasAttribute('hidden') || !pane.classList.contains('is-active'))) {
        document.querySelectorAll('[role="tab"]').forEach(t => {
          const isChat = t === tab || t.getAttribute('aria-controls') === 'pane-chat' || t.dataset.tab === 'chat';
          t.setAttribute('aria-selected', isChat ? 'true' : 'false');
          t.tabIndex = isChat ? 0 : -1;
        });
        document.querySelectorAll('.edtr-pane, .ag-panel').forEach(p => {
          if (p.id === 'pane-chat') { p.classList.add('is-active'); p.removeAttribute('hidden'); }
          else { p.classList.remove('is-active'); p.setAttribute('hidden', ''); }
        });
      }
      const view = byId('chatView'); if (view) view.scrollTop = view.scrollHeight;
    }, 20);
  }
  function setupInsightShortcuts() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button, a');
      if (!btn) return;
      const label = (btn.innerText || btn.textContent || '').toLowerCase().trim();
      const wantsChat =
        btn.dataset.open === 'conversation'
        || btn.dataset.action === 'open-conversation'
        || btn.dataset.action === 'open-chat'
        || /analyse[\s-]*émotionnelle|analyse[\s-]*emotion|émotion|emotion|question\s*ia/i.test(label)
        || /insight|emotion/i.test(btn.dataset.insight || '');

      if (wantsChat) openChatTab();
    }, { passive: true });
  }

  window.__agiloEditorConfidenceVersion = '1.09.40-assistant-compose';

  const CORRECTION_POLL_MS = 5000;
  const CORRECTION_WAIT_MS = 30 * 60 * 1000;
  const CORRECTION_SPARKLE = '<path d="M6.65802 4.02597L5.39502 3.60495L4.97402 2.34195C4.83702 1.93395 4.16202 1.93395 4.02502 2.34195L3.60402 3.60495L2.34102 4.02597C2.13702 4.09397 1.99902 4.28497 1.99902 4.49997C1.99902 4.71497 2.13702 4.90597 2.34102 4.97397L3.60402 5.39499L4.02502 6.65799C4.09302 6.86199 4.28502 6.99997 4.50002 6.99997C4.71502 6.99997 4.90602 6.86199 4.97502 6.65799L5.39602 5.39499L6.65902 4.97397C6.86302 4.90597 7.00102 4.71497 7.00102 4.49997C7.00102 4.28497 6.86202 4.09397 6.65802 4.02597Z" fill="currentColor"/><path d="M15.658 13.026L14.395 12.605L13.974 11.3419C13.837 10.9339 13.162 10.9339 13.025 11.3419L12.604 12.605L11.341 13.026C11.137 13.094 10.999 13.285 10.999 13.5C10.999 13.715 11.137 13.906 11.341 13.974L12.604 14.395L13.025 15.658C13.093 15.862 13.285 16 13.5 16C13.715 16 13.906 15.862 13.975 15.658L14.396 14.395L15.659 13.974C15.863 13.906 16.001 13.715 16.001 13.5C16.001 13.285 15.862 13.094 15.658 13.026Z" fill="currentColor"/><path d="M6 8.75L6.671 11.329L9.25 12L6.671 12.671L6 15.25L5.329 12.671L2.75 12L5.329 11.329L6 8.75Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 2.75L12.671 5.32898L15.25 6L12.671 6.67102L12 9.25L11.329 6.67102L8.75 6L11.329 5.32898L12 2.75Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>';
  const CORRECTION_REASONS = {
    droit: 'Vous n’avez pas accès à cette correction.',
    introuvable: 'Transcription introuvable.',
    modele: 'La correction n’a pas abouti.',
    requete: 'La demande n’a pas été acceptée.',
    technique: 'La correction a échoué.'
  };
  let correctionEpoch = 0;
  let correctionTimer = 0;
  let correctionStatus = 'idle';
  let correctionStarted = 0;
  let correctionReadyJob = '';
  let correctionErrorJob = '';
  let correctionErrorReason = '';
  let correctionDialogReturn = null;
  let correctionLaunchText = '';
  let correctionBaselineBound = false;
  const CORRECTION_SKIP_KEY = 'agilo-correction-skip-intro';
  const CORRECTION_FORMATS = [
    ['TXT', 'format=txt'],
    ['RTF', 'format=rtf'],
    ['DOC', 'format=doc'],
    ['DOCX', 'format=docx'],
    ['PDF', 'format=pdf']
  ];

  function correctionJobId() {
    return new URLSearchParams(location.search).get('jobId') || '';
  }
  function correctionSameBound(art, key, value) {
    const raw = art.dataset[key];
    if (value == null || value === '') return raw == null || raw === '';
    return Number(raw) === Number(value);
  }
  function correctionVisibleText(box) {
    if (!box) return '';
    if (typeof window.visibleTextFromBox === 'function') return window.visibleTextFromBox(box);
    return box.textContent || '';
  }
  function correctionTextBoxes() {
    const root = editors.transcript || pickTranscriptEl();
    if (!root) return [];
    return Array.from(root.querySelectorAll(':scope > .ag-seg')).map((art) => art.querySelector('.ag-seg__text')).filter(Boolean);
  }
  function correctionDirty() {
    return correctionTextBoxes().some((box) => correctionVisibleText(box) !== (box.dataset.agiloLoaded || ''));
  }
  function correctionScreenStamp() {
    return correctionTextBoxes().map((box) => correctionVisibleText(box)).join('\u0000');
  }
  function correctionBaselinePlan(jobId, source, eventJobId, rows, savedSegments) {
    if (String(eventJobId || '') !== String(jobId || '')) return null;
    if (source === 'history-restore') return null;
    if (source !== 'manual' && source !== 'requested' && source !== 'history-presave') return null;
    const savedById = new Map();
    if (Array.isArray(savedSegments)) {
      for (let i = 0; i < savedSegments.length; i++) {
        const seg = savedSegments[i];
        if (!seg || seg.id == null) continue;
        savedById.set(String(seg.id), String(seg.text == null ? '' : seg.text));
      }
    }
    const next = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const id = String(row.id == null ? '' : row.id);
      if (!savedById.has(id) || String(row.visible == null ? '' : row.visible) !== savedById.get(id)) {
        next.push(row);
        continue;
      }
      const saved = savedById.get(id);
      next.push({ id: id, visible: row.visible, loaded: saved, modelText: saved });
    }
    return next;
  }
  function correctionAdoptSaved(detail) {
    if (!detail) return;
    const root = editors.transcript || pickTranscriptEl();
    if (!root) return;
    const arts = Array.from(root.querySelectorAll(':scope > .ag-seg'));
    const model = Array.isArray(window._segments) ? window._segments : null;
    const rows = arts.map((art, index) => {
      const box = art.querySelector('.ag-seg__text');
      return {
        id: art.dataset.id || '',
        visible: box ? correctionVisibleText(box) : '',
        loaded: box ? (box.dataset.agiloLoaded || '') : '',
        modelText: model && model[index] ? model[index].text : ''
      };
    });
    const segments = detail.transcript && Array.isArray(detail.transcript.segments) ? detail.transcript.segments : [];
    const planned = correctionBaselinePlan(correctionJobId(), detail.source, detail.jobId, rows, segments);
    if (!planned) return;
    planned.forEach((row, index) => {
      const art = arts[index];
      const box = art ? art.querySelector('.ag-seg__text') : null;
      if (!box || row === rows[index]) return;
      box.dataset.agiloLoaded = row.loaded;
      if (model && model[index] && String(model[index].id || '') === String(art.dataset.id || '')) {
        model[index].text = row.modelText;
      }
    });
  }
  function correctionOnTranscriptTab() {
    const tab = byId('tab-transcript');
    if (tab?.getAttribute('aria-selected') === 'true') return true;
    const pane = byId('pane-transcript');
    return !!(pane && !pane.hasAttribute('hidden') && (pane.classList.contains('is-active') || isVisible(pane)));
  }
  function correctionWaitHost() {
    return byId('pane-transcript') || (editors.transcript || pickTranscriptEl())?.parentElement || null;
  }
  function correctionStartLottie(el) {
    const path = 'https://cdn.prod.website-files.com/6815bee5a9c0b57da18354fb/6815bee5a9c0b57da18355b3_Animation%20-%201705419825493.json';
    if (window.lottie && typeof window.lottie.loadAnimation === 'function' && !el._lottie) {
      try {
        el._lottie = window.lottie.loadAnimation({ container: el, renderer: 'svg', loop: true, autoplay: true, path });
      } catch { }
    }
    setTimeout(() => {
      if (!el.isConnected) return;
      if (el.querySelector('svg, canvas') || el._lottie) return;
      const fallback = document.createElement('div');
      fallback.className = 'lottie-fallback';
      el.replaceWith(fallback);
    }, 1000);
  }
  function correctionClearPaneWait() {
    document.querySelectorAll('[data-agilo-correction-wait]').forEach((host) => {
      host.removeAttribute('data-agilo-correction-wait');
    });
    document.querySelectorAll('[data-agilo-correction-transcript-hidden], [data-agilo-correction-transcript-wait]').forEach((node) => {
      node.removeAttribute('data-agilo-correction-transcript-hidden');
      node.removeAttribute('data-agilo-correction-transcript-wait');
      const saved = node.getAttribute('data-agilo-correction-editable-saved');
      if (saved == null) return;
      if (saved === '') node.removeAttribute('contenteditable');
      else node.setAttribute('contenteditable', saved);
      node.removeAttribute('data-agilo-correction-editable-saved');
    });
    document.querySelectorAll('[data-agilo-correction-loader]').forEach((node) => node.remove());
  }
  function correctionMatchButton(btn, save) {
    if (!btn || !save) return;
    let sample = save;
    save.querySelectorAll('span, div, p').forEach((node) => {
      if ((node.textContent || '').trim() === (save.textContent || '').trim()) sample = node;
    });
    const cs = getComputedStyle(sample);
    btn.style.fontFamily = cs.fontFamily;
    btn.style.fontSize = cs.fontSize;
    btn.style.fontWeight = cs.fontWeight;
    btn.style.fontStyle = cs.fontStyle;
    btn.style.lineHeight = cs.lineHeight;
    btn.style.letterSpacing = cs.letterSpacing;
    const box = getComputedStyle(save);
    btn.style.borderRadius = box.borderRadius;
  }
  function correctionAudioMinutes() {
    const root = editors.transcript || pickTranscriptEl();
    if (!root) return 0;
    let max = 0;
    root.querySelectorAll('.ag-seg').forEach((art) => {
      const end = Number(art.dataset.milliEnd);
      if (Number.isFinite(end) && end > max) max = end;
    });
    return max / 60000;
  }
  function correctionEstimateMinutes(audioMinutes) {
    if (!Number.isFinite(audioMinutes) || audioMinutes <= 0) return 0;
    return Math.max(1, Math.round(audioMinutes * 10 / 131));
  }
  function correctionAudioLabel(audioMinutes) {
    const total = Math.round(audioMinutes);
    if (total < 60) return total + ' min';
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    return minutes ? hours + ' h ' + String(minutes).padStart(2, '0') : hours + ' h';
  }
  function correctionIdleHint(audioMinutes) {
    if (!Number.isFinite(audioMinutes) || audioMinutes <= 0) return 'Cela peut prendre quelques minutes.';
    if (audioMinutes < 20) return 'Environ 1 à 2 minutes.';
    const estimate = correctionEstimateMinutes(audioMinutes);
    const unit = estimate <= 1 ? 'minute' : 'minutes';
    return 'Environ ' + estimate + ' ' + unit + ' pour ' + correctionAudioLabel(audioMinutes) + '.';
  }
  function correctionElapsedLabel(started) {
    const elapsed = Date.now() - started;
    if (!started || elapsed < 60000) return 'moins d’une minute';
    const mins = Math.round(elapsed / 60000);
    return mins <= 1 ? '1 min' : mins + ' min';
  }
  function correctionRemoveSideHint() {
    document.querySelectorAll('.agilo-correction-hint, [data-agilo-correction-slot] [data-agilo-correction-progress]').forEach((node) => node.remove());
  }
  function correctionClearWaitCard() {
    document.querySelector('[data-agilo-correction-wait-card]')?.remove();
  }
  function correctionCenterParts() {
    const audioMinutes = correctionAudioMinutes();
    const estimate = correctionEstimateMinutes(audioMinutes);
    const elapsedMs = correctionStarted ? Date.now() - correctionStarted : 0;
    const over = estimate > 0 && elapsedMs > estimate * 60000;
    const sentence = over ? 'Toujours en cours, un peu plus long que prévu.' : correctionIdleHint(audioMinutes);
    const elapsed = correctionStarted ? 'En cours depuis ' + correctionElapsedLabel(correctionStarted) + '.' : '';
    const pct = !estimate || !correctionStarted ? 0 : (over ? 90 : Math.max(4, Math.min(90, Math.round((elapsedMs / (estimate * 60000)) * 100))));
    return { sentence, elapsed, pct };
  }
  function correctionCenterHeight(root) {
    const box = root.getBoundingClientRect();
    const visible = Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));
    const floor = Math.round(window.innerHeight * 0.5);
    const cap = Math.round(window.innerHeight);
    return Math.min(cap, Math.max(floor, Math.round(visible) || floor)) + 'px';
  }
  function correctionLockEditor(root) {
    if (!root || root.hasAttribute('data-agilo-correction-editable-saved')) return;
    const value = root.getAttribute('contenteditable');
    root.setAttribute('data-agilo-correction-editable-saved', value == null ? '' : value);
    if (value === 'true') root.setAttribute('contenteditable', 'false');
  }
  function correctionCreateCenter(root) {
    const loader = document.createElement('div');
    loader.className = 'summary-loading-indicator agilo-correction-center';
    loader.setAttribute('data-agilo-correction-loader', '');
    loader.setAttribute('role', 'status');
    loader.style.minHeight = correctionCenterHeight(root);
    const anim = document.createElement('div');
    anim.id = 'loading-correction';
    anim.className = 'lottie-check-statut';
    const title = document.createElement('p');
    title.className = 'loading-text';
    title.textContent = 'Correction en cours';
    const sentence = document.createElement('p');
    sentence.className = 'loading-subtitle';
    sentence.setAttribute('data-agilo-correction-sentence', '');
    sentence.setAttribute('aria-live', 'polite');
    const elapsed = document.createElement('p');
    elapsed.className = 'loading-subtitle agilo-correction-elapsed';
    elapsed.setAttribute('data-agilo-correction-elapsed', '');
    elapsed.setAttribute('aria-hidden', 'true');
    const progress = document.createElement('span');
    progress.className = 'agilo-correction-progress';
    progress.setAttribute('data-agilo-correction-progress', '');
    progress.setAttribute('aria-hidden', 'true');
    const bar = document.createElement('span');
    bar.className = 'agilo-correction-progress__bar';
    progress.appendChild(bar);
    loader.append(anim, title, sentence, elapsed, progress);
    root.prepend(loader);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      const fallback = document.createElement('div');
      fallback.className = 'lottie-fallback';
      anim.replaceWith(fallback);
      return loader;
    }
    initLottieAnimation(anim);
    setTimeout(() => {
      if (!anim.isConnected) return;
      if (anim.querySelector('svg, canvas') || anim._lottie) return;
      const fallback = document.createElement('div');
      fallback.className = 'lottie-fallback';
      anim.style.display = 'none';
      anim.insertAdjacentElement('beforebegin', fallback);
    }, 1000);
    return loader;
  }
  function correctionShowCenter() {
    correctionClearWaitCard();
    const root = editors.transcript || pickTranscriptEl();
    if (!root || !root.parentElement) return;
    let loader = document.querySelector('[data-agilo-correction-loader]');
    if (!loader || !loader.isConnected) loader = correctionCreateCenter(root);
    else if (loader.parentElement !== root) root.prepend(loader);
    correctionLockEditor(root);
    root.removeAttribute('data-agilo-correction-transcript-hidden');
    root.setAttribute('data-agilo-correction-transcript-wait', '');
    const parts = correctionCenterParts();
    const sentence = loader.querySelector('[data-agilo-correction-sentence]');
    const elapsed = loader.querySelector('[data-agilo-correction-elapsed]');
    if (sentence && sentence.textContent !== parts.sentence) sentence.textContent = parts.sentence;
    if (elapsed && elapsed.textContent !== parts.elapsed) elapsed.textContent = parts.elapsed;
    const progress = loader.querySelector('[data-agilo-correction-progress]');
    const bar = loader.querySelector('.agilo-correction-progress__bar');
    if (!progress || !bar) return;
    if (!parts.pct) {
      progress.hidden = true;
      return;
    }
    progress.hidden = false;
    bar.style.width = parts.pct + '%';
  }
  function correctionBlockReview(event) {
    if (correctionStatus !== 'running') return;
    const nav = event.target?.closest?.('#ag-confidence-prev, #ag-confidence-next');
    const keys = event.type === 'keydown' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft');
    if (!nav && !keys) return;
    event.preventDefault();
    event.stopPropagation();
  }
  function correctionPaintWait(mode) {
    correctionRemoveSideHint();
    const running = mode === 'running' && !!correctionStarted;
    if (!running) {
      correctionClearPaneWait();
      correctionClearWaitCard();
      return;
    }
    correctionShowCenter();
  }
  function correctionSetButton(mode) {
    const btn = document.querySelector('[data-agilo-correction]');
    const label = btn?.querySelector('.agilo-correction-label');
    if (mode !== 'running') {
      correctionPaintWait('idle');
      if (!btn) return;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.classList.remove('is-running');
      if (label) label.textContent = 'Corriger';
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.classList.add('is-running');
      if (label) label.textContent = 'Corriger';
    }
    correctionPaintWait('running');
  }
  let correctionDurationRoot = null;
  let correctionDurationWatch = null;
  function correctionSyncVisibility() {
    const slot = document.querySelector('[data-agilo-correction-slot]');
    if (!slot) return;
    slot.hidden = EDITION !== 'ent' || !correctionOnTranscriptTab();
    if (correctionStatus !== 'running') correctionPaintWait('idle');
    const root = editors.transcript || pickTranscriptEl();
    if (!root || root === correctionDurationRoot) return;
    correctionDurationRoot = root;
    correctionDurationWatch?.disconnect();
    correctionDurationWatch = new MutationObserver(() => {
      if (correctionStatus !== 'running') correctionPaintWait('idle');
    });
    correctionDurationWatch.observe(root, { childList: true });
  }
  function correctionStopPoll() {
    if (correctionTimer) clearTimeout(correctionTimer);
    correctionTimer = 0;
  }
  function correctionReset() {
    correctionEpoch++;
    correctionStopPoll();
    correctionStatus = 'idle';
    correctionStarted = 0;
    correctionReadyJob = '';
    correctionErrorJob = '';
    correctionErrorReason = '';
    correctionLaunchText = '';
    correctionCloseDialog();
    correctionSetButton('idle');
  }
  function correctionSchedule() {
    correctionStopPoll();
    if (correctionStatus !== 'running') return;
    if (correctionStarted && Date.now() - correctionStarted > CORRECTION_WAIT_MS) {
      correctionStatus = 'idle';
      correctionStarted = 0;
      correctionSetButton('idle');
      toast('L’attente à l’écran s’arrête. Le traitement sur le serveur continue.');
      return;
    }
    correctionTimer = setTimeout(() => { correctionAsk(false); }, CORRECTION_POLL_MS);
  }
  function correctionApply(payload, jobId) {
    const root = editors.transcript || pickTranscriptEl();
    const incoming = Array.isArray(payload?.segments) ? payload.segments : null;
    const arts = root ? Array.from(root.querySelectorAll(':scope > .ag-seg')) : [];
    const model = Array.isArray(window._segments) ? window._segments : null;
    if (!root || !incoming || !model || incoming.length !== arts.length || model.length !== arts.length) {
      toast('Les segments ne correspondent pas. La version corrigée n’est pas affichée.');
      return null;
    }
    for (let i = 0; i < arts.length; i++) {
      const seg = incoming[i] || {};
      const art = arts[i];
      const id = seg.id != null ? String(seg.id) : '';
      if (String(art.dataset.id || '') !== id || String(model[i]?.id || '') !== id) {
        toast('Les segments ne correspondent pas. La version corrigée n’est pas affichée.');
        return null;
      }
      if (!correctionSameBound(art, 'milliStart', seg.milli_start) || !correctionSameBound(art, 'milliEnd', seg.milli_end)) {
        toast('Les segments ne correspondent pas. La version corrigée n’est pas affichée.');
        return null;
      }
    }
    if (jobId !== correctionJobId()) return null;
    let changed = 0;
    incoming.forEach((seg, i) => {
      const next = decodeNL(seg.text);
      const box = arts[i].querySelector('.ag-seg__text');
      const prev = box ? correctionVisibleText(box) : (model[i].text || '');
      if (next === prev) return;
      changed++;
      if (box) {
        box.textContent = next;
        const shown = correctionVisibleText(box);
        box.dataset.agiloLoaded = shown;
        model[i].text = shown;
      } else {
        model[i].text = next;
      }
      arts[i].classList.add('is-flash');
      setTimeout(() => arts[i].classList.remove('is-flash'), 2000);
    });
    return { changed };
  }
  function correctionFreezeTexts(root) {
    const saved = [];
    if (!root) return saved;
    const nodes = [root, ...root.querySelectorAll('.ag-seg__text')];
    nodes.forEach((node) => {
      const value = node.getAttribute('contenteditable');
      if (node === root && value !== 'true') return;
      saved.push({ node, value });
      node.setAttribute('contenteditable', 'false');
    });
    return saved;
  }
  function correctionThawTexts(saved) {
    saved.forEach(({ node, value }) => {
      if (!node.isConnected) return;
      if (value == null) node.removeAttribute('contenteditable');
      else node.setAttribute('contenteditable', value);
    });
  }
  function correctionSaveFailedToast() {
    toast('La correction est affichée. Cliquez sur Sauvegarder.');
  }
  async function correctionSaveNow() {
    const save = window.agiloSaveNow;
    if (typeof save !== 'function') return { ok: false, reason: 'missing' };
    let result;
    try { result = await save({ ignoreTab: true }); }
    catch { return { ok: false, reason: 'save_failed' }; }
    if (result && result.reason === 'already_saving') {
      const started = Date.now();
      while (window.__agiloSaveInProgress && Date.now() - started < 20000) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      try { result = await save({ ignoreTab: true }); }
      catch { return { ok: false, reason: 'save_failed' }; }
    }
    return result || { ok: false };
  }
  async function correctionPersistReady(epoch, jobId, changed) {
    if (document.querySelector('.agilo-anon-banner.is-visible')) {
      correctionSaveFailedToast();
      return;
    }
    const root = editors.transcript || pickTranscriptEl();
    const frozen = correctionFreezeTexts(root);
    let result;
    try { result = await correctionSaveNow(); }
    finally { correctionThawTexts(frozen); }
    if (epoch !== correctionEpoch || jobId !== correctionJobId()) return;
    if (result && result.ok && result.verified) {
      correctionReadyJob = jobId;
      correctionErrorJob = '';
      correctionErrorReason = '';
      if (!changed) correctionOpenNotice('done');
      return;
    }
    correctionSaveFailedToast();
  }
  async function correctionAsk(fromClick) {
    if (EDITION !== 'ent') return;
    if (fromClick && correctionStatus === 'running') return;
    if (!fromClick && correctionStatus !== 'running') return;
    const epoch = correctionEpoch;
    const jobId = correctionJobId();
    if (!jobId) return;
    if (fromClick) {
      if (document.querySelector('.agilo-anon-banner.is-visible')) {
        toast('Terminez ou annulez l’anonymisation d’abord.');
        return;
      }
      if (correctionDirty()) {
        const saved = await correctionSaveNow();
        if (epoch !== correctionEpoch || jobId !== correctionJobId()) return;
        if (!(saved && saved.ok && saved.verified)) return;
        if (correctionDirty()) {
          toast('Enregistrez ou abandonnez vos modifications d’abord.');
          return;
        }
      }
      correctionLaunchText = correctionScreenStamp();
      correctionStatus = 'running';
      if (!correctionStarted) correctionStarted = Date.now();
      correctionSetButton('running');
    }
    let auth;
    try { auth = await ensureAuth(); }
    catch { auth = null; }
    if (epoch !== correctionEpoch || jobId !== correctionJobId()) return;
    if (!auth?.username || !auth?.token) {
      correctionStatus = 'idle';
      correctionStarted = 0;
      correctionSetButton('idle');
      toast('La correction ne répond pas.');
      return;
    }
    let payload;
    try {
      const body = new URLSearchParams();
      body.set('username', auth.username);
      body.set('token', auth.token);
      body.set('edition', auth.edition || EDITION);
      body.set('jobId', jobId);
      const res = await fetch(API_BASE + '/correctTranscript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        credentials: 'omit',
        cache: 'no-store'
      });
      if (!res.ok) throw new Error('http');
      payload = await res.json();
    } catch {
      if (epoch !== correctionEpoch || jobId !== correctionJobId()) return;
      correctionStatus = 'idle';
      correctionStarted = 0;
      correctionStopPoll();
      correctionSetButton('idle');
      toast('La correction ne répond pas.');
      return;
    }
    if (epoch !== correctionEpoch || jobId !== correctionJobId()) return;
    const status = String(payload?.status || '');
    if (status === 'running') {
      correctionStatus = 'running';
      if (!correctionStarted) correctionStarted = Date.now();
      correctionSetButton('running');
      correctionSchedule();
      return;
    }
    correctionStopPoll();
    correctionStarted = 0;
    correctionStatus = 'idle';
    correctionSetButton('idle');
    if (status === 'ready') {
      if (correctionDirty() || correctionScreenStamp() !== correctionLaunchText) {
        toast('Enregistrez ou abandonnez vos modifications d’abord.');
        return;
      }
      const applied = correctionApply(payload, jobId);
      if (!applied) return;
      await correctionPersistReady(epoch, jobId, applied.changed);
      return;
    }
    if (status === 'error') {
      const reason = CORRECTION_REASONS[payload.reason] || 'La correction a échoué.';
      correctionErrorJob = jobId;
      correctionErrorReason = reason;
      toast(reason);
      return;
    }
    toast('La correction ne répond pas.');
  }
  function correctionSkipStored() {
    try { return localStorage.getItem(CORRECTION_SKIP_KEY) === '1'; }
    catch { return false; }
  }
  function correctionRememberSkip() {
    try { localStorage.setItem(CORRECTION_SKIP_KEY, '1'); }
    catch { }
  }
  function correctionDialogKey(event) {
    if (event.key !== 'Escape') return;
    if (!document.querySelector('[data-agilo-correction-dialog]')) return;
    event.preventDefault();
    correctionCloseDialog();
  }
  function correctionCloseDialog() {
    const dialog = document.querySelector('[data-agilo-correction-dialog]');
    if (dialog) dialog.remove();
    document.removeEventListener('keydown', correctionDialogKey);
    const back = correctionDialogReturn;
    correctionDialogReturn = null;
    if (back && back.isConnected) {
      try { back.focus(); } catch { }
    }
  }
  function correctionWfButton(kind, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = kind === 'bleu' ? 'button bleu' : 'button cancel';
    const inner = document.createElement('div');
    inner.textContent = label;
    btn.append(inner);
    return btn;
  }
  function correctionFocusClose(panel) {
    const close = panel.querySelector('.aq-modal__close');
    if (close) close.focus();
  }
  function correctionOpenShell(titleId, title, note) {
    correctionCloseDialog();
    correctionDialogReturn = document.querySelector('[data-agilo-correction]');
    const overlay = document.createElement('div');
    overlay.className = 'aq-modal agilo-correction-modal';
    overlay.setAttribute('data-agilo-correction-dialog', '');
    const backdrop = document.createElement('div');
    backdrop.className = 'aq-modal__backdrop';
    backdrop.setAttribute('data-agilo-correction-backdrop', '');
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay || event.target === backdrop) correctionCloseDialog();
    });
    const panel = document.createElement('section');
    panel.className = 'aq-modal__panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', titleId);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'aq-modal__close';
    close.setAttribute('aria-label', 'Fermer');
    close.textContent = '×';
    close.addEventListener('click', () => correctionCloseDialog());
    const header = document.createElement('header');
    header.className = 'aq-modal__header';
    const heading = document.createElement('h3');
    heading.id = titleId;
    heading.textContent = title;
    header.append(heading);
    if (note) {
      const line = document.createElement('p');
      line.textContent = note;
      header.append(line);
    }
    panel.append(close, header);
    overlay.append(backdrop, panel);
    document.body.append(overlay);
    document.addEventListener('keydown', correctionDialogKey);
    return panel;
  }
  function correctionAddLine(panel, text) {
    const p = document.createElement('p');
    p.className = 'aq-modal__line';
    p.textContent = text;
    panel.append(p);
  }
  function correctionAddActions(panel, confirmLabel, onConfirm) {
    const actions = document.createElement('div');
    actions.className = 'wrapper-button';
    const cancel = correctionWfButton('cancel', confirmLabel ? 'Annuler' : 'Fermer');
    cancel.addEventListener('click', () => correctionCloseDialog());
    actions.append(cancel);
    if (confirmLabel) {
      const ok = correctionWfButton('bleu', confirmLabel);
      ok.addEventListener('click', onConfirm);
      actions.append(ok);
    }
    panel.append(actions);
  }
  async function correctionFillDownloads(box) {
    let auth = null;
    try { auth = await ensureAuth(); }
    catch { auth = null; }
    if (!box.isConnected) return;
    const jobId = correctionJobId();
    const ready = !!(auth?.username && auth?.token && jobId);
    box.querySelectorAll('[data-agilo-correction-format]').forEach((link) => {
      const query = link.getAttribute('data-agilo-correction-format') || '';
      if (!ready) {
        link.removeAttribute('href');
        link.setAttribute('aria-disabled', 'true');
        return;
      }
      const baseQ = 'jobId=' + encodeURIComponent(jobId)
        + '&username=' + encodeURIComponent(auth.username)
        + '&token=' + encodeURIComponent(auth.token)
        + '&edition=' + encodeURIComponent(auth.edition || EDITION);
      link.href = API_BASE + '/receiveText?' + baseQ + '&' + query;
      link.target = '_blank';
      link.rel = 'noopener';
      link.removeAttribute('aria-disabled');
    });
  }
  function correctionOpenIntro() {
    const panel = correctionOpenShell(
      'agilo-correction-intro-title',
      'Corriger la transcription',
      'Ce bouton corrige l’orthographe, les accords et la ponctuation. Il retire un mot seulement s’il est écrit deux fois de suite, le même. Un nom dans la phrase ne change pas. Les intervenants à gauche et l’audio non plus.'
    );
    const box = document.createElement('div');
    box.className = 'aq-modal__analogy-box';
    const fact = document.createElement('p');
    fact.className = 'aq-modal__fact-line';
    fact.textContent = '« le le budget » devient « le budget ». « oui oui » reste, c’est une insistance. Un chiffre et une heure aussi. Une virgule entre les deux mots, ou « je pense je pense », reste.';
    box.append(fact);
    panel.append(box);
    correctionAddLine(panel, correctionIdleHint(correctionAudioMinutes()));
    correctionAddLine(panel, 'Confirmer lance la correction. Quand elle est prête, elle est enregistrée automatiquement.');
    const downloadLine = document.createElement('p');
    downloadLine.className = 'aq-modal__line';
    downloadLine.append(document.createTextNode('Télécharger le fichier enregistré, pas les retouches encore à l’écran.'));
    const downloads = document.createElement('span');
    downloads.className = 'aq-modal__downloads';
    CORRECTION_FORMATS.forEach((pair, index) => {
      if (index > 0) {
        const dot = document.createElement('span');
        dot.setAttribute('aria-hidden', 'true');
        dot.textContent = '·';
        downloads.append(dot);
      }
      const link = document.createElement('a');
      link.textContent = pair[0];
      link.setAttribute('data-agilo-correction-format', pair[1]);
      link.setAttribute('aria-disabled', 'true');
      link.addEventListener('click', (event) => {
        if (link.getAttribute('aria-disabled') === 'true' || !link.getAttribute('href')) event.preventDefault();
      });
      downloads.append(link);
    });
    downloadLine.append(downloads);
    panel.append(downloadLine);
    const skipLabel = document.createElement('label');
    skipLabel.className = 'agilo-correction-skip';
    const skip = document.createElement('input');
    skip.type = 'checkbox';
    skip.setAttribute('data-agilo-correction-skip', '');
    const skipText = document.createElement('span');
    skipText.textContent = 'Ne plus afficher ce message';
    skipLabel.append(skip, skipText);
    panel.append(skipLabel);
    correctionAddActions(panel, 'Confirmer', () => {
      const remember = !!skip.checked;
      correctionCloseDialog();
      correctionAsk(true);
      if (remember && correctionStatus === 'running') correctionRememberSkip();
    });
    correctionFocusClose(panel);
    correctionFillDownloads(downloads);
  }
  function correctionOpenNotice(kind) {
    const failed = kind === 'error';
    const panel = correctionOpenShell(
      failed ? 'agilo-correction-error-title' : 'agilo-correction-done-title',
      failed ? 'Correction déjà tentée' : 'Déjà corrigée',
      failed
        ? 'Cette correction a déjà échoué. Un nouveau clic ne la relance pas.'
        : 'Cette transcription a déjà été corrigée. Un nouveau clic ne relance pas la correction.'
    );
    if (failed && correctionErrorReason) correctionAddLine(panel, correctionErrorReason);
    correctionAddActions(panel, '', null);
    correctionFocusClose(panel);
  }
  function correctionOnButtonClick() {
    const open = document.querySelector('[data-agilo-correction-dialog]');
    if (open) {
      const close = open.querySelector('.aq-modal__close');
      if (close) close.focus();
      return;
    }
    if (correctionStatus === 'running') return;
    if (document.querySelector('.agilo-anon-banner.is-visible')) {
      toast('Terminez ou annulez l’anonymisation d’abord.');
      return;
    }
    const jobId = correctionJobId();
    if (jobId && correctionReadyJob === jobId) {
      correctionOpenNotice('done');
      return;
    }
    if (jobId && correctionErrorJob === jobId) {
      correctionOpenNotice('error');
      return;
    }
    if (correctionSkipStored()) {
      correctionAsk(true);
      return;
    }
    correctionOpenIntro();
  }
  function correctionMount() {
    if (EDITION !== 'ent') return false;
    const save = document.querySelector('button[data-action="save-transcript"]') || document.querySelector('button.button.save');
    const anon = document.querySelector('button[data-action="anonymiser"]');
    if (!save || !anon || !save.parentElement || save.parentElement !== anon.parentElement) return false;
    let slot = document.querySelector('[data-agilo-correction-slot]');
    if (!slot) {
      slot = document.createElement('span');
      slot.setAttribute('data-agilo-correction-slot', '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'agilo-correction-btn';
      btn.setAttribute('data-agilo-correction', '');
      btn.setAttribute('aria-label', 'Corriger la transcription');
      btn.innerHTML = '<svg class="agilo-correction-ico" viewBox="0 0 18 18" aria-hidden="true">' + CORRECTION_SPARKLE + '</svg><span class="agilo-correction-spin" aria-hidden="true"></span><span class="agilo-correction-label">Corriger</span><span class="agilo-correction-ia">IA</span>';
      btn.addEventListener('click', () => correctionOnButtonClick());
      slot.append(btn);
    }
    correctionMatchButton(slot.querySelector('[data-agilo-correction]'), save);
    const earlier = (save.compareDocumentPosition(anon) & Node.DOCUMENT_POSITION_FOLLOWING) ? save : anon;
    if (slot.parentElement !== earlier.parentElement || slot.nextElementSibling !== earlier) {
      earlier.parentElement.insertBefore(slot, earlier);
    }
    correctionSyncVisibility();
    return true;
  }
  function correctionBoot() {
    if (EDITION !== 'ent') return;
    if (!correctionBaselineBound) {
      correctionBaselineBound = true;
      window.addEventListener('agilo:transcript-saved', (event) => {
        correctionAdoptSaved(event && event.detail);
      });
    }
    if (!document.getElementById('agilo-correction-style')) {
      const style = document.createElement('style');
      style.id = 'agilo-correction-style';
      style.textContent = [
        '[data-agilo-correction-slot]{display:inline-flex;align-items:center;gap:8px;margin:0;vertical-align:middle;flex:0 0 auto}',
        '.agilo-correction-hint,[data-agilo-correction-slot] [data-agilo-correction-progress]{display:none !important}',
        '[data-agilo-correction-transcript-wait] > :not([data-agilo-correction-loader]){display:none !important}',
        '.agilo-correction-center{width:100%;box-sizing:border-box}',
        '.agilo-correction-center #loading-correction{width:88px;height:88px;margin:0 auto 24px;display:block}',
        '.agilo-correction-center .agilo-correction-progress{display:block;width:min(16rem,80%);height:4px;margin:16px auto 0;border-radius:999px;background:rgba(23,74,150,.16);overflow:hidden}',
        '.agilo-correction-center .agilo-correction-progress[hidden]{display:none !important}',
        '.agilo-correction-center .agilo-correction-progress__bar{display:block;height:100%;width:0;border-radius:999px;background:#174a96}',
        '[data-agilo-correction-slot][hidden]{display:none !important}',
        '.agilo-correction-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:11rem;min-height:2rem;max-width:100%;padding:.5rem 1rem;font-weight:600;background:#174a96;background-image:linear-gradient(180deg,#174a96,#0f3066);color:#fff;border:0;cursor:pointer;box-shadow:0 1px 2px color-mix(in srgb,#174a96 35%,transparent)}',
        '.agilo-correction-btn:disabled{cursor:progress}',
        '.agilo-correction-ico{width:18px;height:18px;display:block;flex:0 0 auto}',
        '.agilo-correction-spin{display:none;width:14px;height:14px;flex:0 0 auto;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;box-sizing:border-box}',
        '.agilo-correction-btn.is-running .agilo-correction-ico{display:none}',
        '.agilo-correction-btn.is-running .agilo-correction-spin{display:block;animation:agilo-correction-spin .8s linear infinite}',
        '.agilo-correction-ia{font-size:10px;font-weight:700;letter-spacing:.04em;border:1px solid rgba(255,255,255,.75);border-radius:4px;padding:0 4px;line-height:1.5;font-family:inherit}',
        '@keyframes agilo-correction-spin{to{transform:rotate(360deg)}}',
        '@media (prefers-reduced-motion: reduce){.agilo-correction-btn.is-running .agilo-correction-spin{animation:none}}',
        '.ag-seg.is-flash{background:color-mix(in srgb,#174a96 14%,transparent)}',
        '.agilo-correction-modal{--aq-radius:var(--0-5_radius, 0.5rem);--aq-fill:var(--color--blue, #174a96);position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:1rem}',
        '.agilo-correction-modal .aq-modal__backdrop{position:absolute;inset:0;z-index:0;background:linear-gradient(145deg, rgba(8, 22, 52, 0.72), rgba(7, 16, 35, 0.62));backdrop-filter:blur(5px)}',
        '.agilo-correction-modal .aq-modal__panel{position:relative;z-index:1;width:min(36rem, 100%);max-height:min(95vh, 62rem);overflow:auto;border-radius:var(--aq-radius);background:linear-gradient(170deg, var(--white, #fff) 0%, var(--blanc_gris, #f8f9fa) 100%);border:1px solid color-mix(in srgb, var(--aq-fill) 20%, var(--blanc_gris, #e4eaf3));box-shadow:0 22px 52px var(--noir_25, rgba(52, 58, 64, 0.25));color:var(--gris_fonce, #020202);padding:0.95rem 1rem 0.9rem}',
        '.agilo-correction-modal .aq-modal__close{position:absolute;top:0.55rem;right:0.7rem;border:0;background:transparent !important;border-radius:0;box-shadow:none;color:color-mix(in srgb, var(--aq-fill) 76%, var(--gris_fonce, #020202));font-size:1.45rem;line-height:1;width:auto;height:auto;padding:0;cursor:pointer}',
        '.agilo-correction-modal .aq-modal__header h3{margin:0;padding-right:2.2rem;font-size:1.02rem;font-weight:780;letter-spacing:-0.01rem;color:var(--gris_fonce, #020202)}',
        '.agilo-correction-modal .aq-modal__header p,.agilo-correction-modal .aq-modal__line{margin:0.28rem 0 0;font-size:0.78rem;color:var(--gris, #525252);line-height:1.35}',
        '.agilo-correction-modal .aq-modal__analogy-box{margin-top:0.75rem;padding:0.75rem 0.9rem;border-radius:var(--aq-radius);background:linear-gradient(145deg, color-mix(in srgb, var(--aq-fill) 8%, var(--white, #fff)), color-mix(in srgb, var(--aq-fill) 3%, var(--blanc_gris, #f8f9fa)));border:1px solid color-mix(in srgb, var(--aq-fill) 28%, var(--blanc_gris, #e4eaf3));text-align:left}',
        '.agilo-correction-modal .aq-modal__fact-line{margin:0;font-size:0.8125rem;line-height:1.5;color:var(--gris_fonce, #1a1a1a);font-weight:500}',
        '.agilo-correction-modal .aq-modal__downloads{display:flex;flex-wrap:wrap;align-items:baseline;gap:0.15rem 0.4rem;margin-top:0.2rem}',
        '.agilo-correction-modal .aq-modal__downloads a{display:inline;width:auto;min-width:0;height:auto;min-height:0;flex:0 0 auto;padding:0;margin:0;border:0;border-radius:0;background:transparent;box-shadow:none;color:var(--aq-fill);font:inherit;font-size:0.78rem;font-weight:500;line-height:1.35;text-decoration:none;cursor:pointer}',
        '.agilo-correction-modal .aq-modal__downloads span{color:var(--gris, #525252)}',
        '.agilo-correction-modal .aq-modal__downloads a:hover{text-decoration:underline;text-underline-offset:0.12em}',
        '.agilo-correction-modal .aq-modal__downloads a:focus-visible{outline:2px solid var(--aq-fill);outline-offset:2px}',
        '.agilo-correction-modal .aq-modal__downloads a[aria-disabled="true"]{opacity:.45;pointer-events:none;cursor:default;text-decoration:none}',
        '.agilo-correction-modal .agilo-correction-skip{display:flex;align-items:center;gap:.5rem;margin:0.85rem 0 0;font-size:0.78rem;color:var(--gris, #525252)}',
        '.agilo-correction-modal .wrapper-button{display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.85rem}',
        '@media (prefers-reduced-motion: reduce){.agilo-correction-modal .aq-modal__panel{animation:none;transition:none}}'
      ].join('');
      document.head.appendChild(style);
    }
    let tries = 0;
    const retry = setInterval(() => {
      tries++;
      if (correctionMount() || tries > 40) clearInterval(retry);
    }, 400);
    document.addEventListener('click', (event) => {
      if (event.target.closest('#tab-transcript, #tab-summary, #tab-chat')) correctionSyncVisibility();
    });
    document.addEventListener('click', correctionBlockReview, true);
    document.addEventListener('keydown', correctionBlockReview, true);
    const watch = new MutationObserver(() => correctionSyncVisibility());
    ['tab-transcript', 'tab-summary', 'tab-chat', 'pane-transcript'].forEach((id) => {
      const node = byId(id);
      if (node) watch.observe(node, { attributes: true, attributeFilter: ['aria-selected', 'hidden', 'class'] });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', correctionBoot);
  else correctionBoot();
});
