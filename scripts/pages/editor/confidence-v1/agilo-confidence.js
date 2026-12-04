// Agilotext — Confidence transcript V2.4/V3 (guided review + optional word issues)
(function () {
  'use strict';

  if (window.__agiloConfidence) return;
  window.__agiloConfidence = true;

  const DEFAULT_API_BASE = 'https://api.agilotext.com/api/v1';
  const STORAGE_HELPER_SEEN = 'agilo:confidence-helper-seen:v1';
  const COOKIE_HELPER_SEEN = 'agilo_confidence_helper_seen';
  const COOKIE_HELPER_MAX_AGE = 31536000;
  const STORAGE_VISIBLE = 'agilo:confidence-visible:v2';
  const LEVELS = new Set(['normal', 'verify', 'low']);
  const REVIEW_STATES = new Set(['pending', 'verified', 'ignored']);

  let __fetchController = null;
  let __currentJobId = '';
  let __confidenceVisible = readConfidenceVisiblePreference();
  let __confidenceJson = null;
  let __reconciledMap = new Map();
  let __localModified = new Set();
  let __reviewStates = new Map();
  let __navIndex = -1;
  let __navKeys = [];
  let __transcriptRoot = null;
  let __panelFloatCleanup = null;
  let __panelFloatRefresh = null;
  let __keyboardBound = false;
  let __shellScrollGuardBound = false;
  let __shellScrollGuardHandler = null;
  let __shellScrollGuardDoc = null;
  let __lastApply = {
    jobId: '',
    available: false,
    reason: '',
    segments: 0,
    matched: 0
  };
  let __warnedApplyKey = '';
  let __helperOpen = null;
  let __helperDismissedInSession = false;

  function debugLog(reason, details) {
    if (window.AGILO_DEBUG) {
      console.warn('[agilo:confidence]', reason, details);
    }
  }

  function isConfidenceEnabled() {
    return window.AGILOTEXT_ENABLE_CONFIDENCE !== false;
  }

  function storageGet(key) {
    try {
      return window.localStorage?.getItem?.(key) ?? null;
    } catch {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage?.setItem?.(key, String(value));
    } catch {
      /* ignore private mode / blocked storage */
    }
  }

  function cookieGet(name) {
    try {
      const raw = typeof document !== 'undefined' ? String(document.cookie || '') : '';
      if (!raw) return null;
      const prefix = encodeURIComponent(name) + '=';
      const parts = raw.split(';');
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i].trim();
        if (part.startsWith(prefix)) {
          return decodeURIComponent(part.slice(prefix.length));
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  function cookieSet(name, value, maxAgeSeconds = COOKIE_HELPER_MAX_AGE) {
    try {
      if (typeof document === 'undefined') return;
      const parts = [
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`,
        'path=/',
        `max-age=${Math.max(0, Number(maxAgeSeconds) || COOKIE_HELPER_MAX_AGE)}`,
        'SameSite=Lax'
      ];
      const loc = window.location || null;
      const host = String(loc?.hostname || '').toLowerCase();
      if (host === 'agilotext.com' || host.endsWith('.agilotext.com')) {
        parts.push('domain=.agilotext.com');
      }
      if (loc?.protocol === 'https:') {
        parts.push('Secure');
      }
      document.cookie = parts.join('; ');
    } catch {
      /* ignore blocked cookies */
    }
  }

  function readConfidenceVisiblePreference() {
    return storageGet(STORAGE_VISIBLE) === 'true';
  }

  function writeConfidenceVisiblePreference(visible) {
    storageSet(STORAGE_VISIBLE, visible ? 'true' : 'false');
  }

  function isHelperSeen() {
    if (__helperDismissedInSession) return true;
    const fromStorage = storageGet(STORAGE_HELPER_SEEN) === 'true';
    const fromCookie = cookieGet(COOKIE_HELPER_SEEN) === '1';
    if (fromStorage || fromCookie) {
      __helperDismissedInSession = true;
      if (!fromStorage) storageSet(STORAGE_HELPER_SEEN, 'true');
      if (!fromCookie) cookieSet(COOKIE_HELPER_SEEN, '1', COOKIE_HELPER_MAX_AGE);
      return true;
    }
    return false;
  }

  function dismissHelper() {
    __helperDismissedInSession = true;
    storageSet(STORAGE_HELPER_SEEN, 'true');
    cookieSet(COOKIE_HELPER_SEEN, '1', COOKIE_HELPER_MAX_AGE);
    __helperOpen = false;
    const helper = document.getElementById('ag-confidence-helper');
    if (helper) helper.remove();
    const helpBtn = document.getElementById('ag-confidence-help');
    if (helpBtn) helpBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleHelperBanner() {
    __helperOpen = !document.getElementById('ag-confidence-helper');
    const root = getTranscriptRoot();
    const summary = getSummaryDisplay(__confidenceJson, __localModified.size);
    if (summary && root) renderConfidencePanel(root, summary);
  }

  const HELPER_TITLE = 'Passages à relire. Agilotext signale les passages où l’audio semble moins sûr.';

  function buildToggleHtml(visible) {
    const on = visible !== false;
    return (
      `<button type="button" class="ag-confidence-toggle${on ? ' is-on' : ''}" id="ag-confidence-toggle" role="switch"` +
        ` aria-checked="${on ? 'true' : 'false'}"` +
        ` aria-label="${on ? 'Masquer les passages à relire' : 'Afficher les passages à relire'}">` +
        '<span class="ag-confidence-toggle__label">Surligner</span>' +
        '<span class="ag-confidence-toggle__track" aria-hidden="true"><span class="ag-confidence-toggle__thumb"></span></span>' +
      '</button>'
    );
  }

  function buildHelpButtonHtml(expanded) {
    const open = expanded === true;
    return (
      `<button type="button" class="ag-confidence-help" id="ag-confidence-help"` +
        ` aria-label="Pourquoi ces passages ?" title="${escapeAttr(HELPER_TITLE)}"` +
        ` aria-expanded="${open ? 'true' : 'false'}" aria-controls="ag-confidence-helper">?</button>`
    );
  }

  function buildHelperHtml() {
    return (
      '<div class="ag-confidence-helper" id="ag-confidence-helper">' +
        `<div class="ag-confidence-helper__copy">${escapeAttr(HELPER_TITLE)}</div>` +
        '<span class="ag-confidence-helper__details" hidden>Cela peut venir d’un mot rare, d’un bruit, d’une voix qui se chevauche ou d’un passage peu audible. Ce n’est pas forcément une erreur.</span>' +
        '<button type="button" class="ag-confidence-helper__link" id="ag-confidence-helper-more">Pourquoi ?</button>' +
        '<button type="button" class="ag-confidence-panel__btn" id="ag-confidence-helper-dismiss">Compris</button>' +
      '</div>'
    );
  }

  function pct(score) {
    const n = Number(score);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, Math.round(n * 100)));
  }

  function badgeLabel(level, modified, reviewState) {
    if (reviewState === 'verified') return 'Relu';
    if (reviewState === 'ignored') return 'Ignoré';
    if (level === 'low') return 'Prioritaire';
    if (level === 'verify') return 'À relire';
    if (modified) return 'Modifié depuis transcription';
    return 'À relire';
  }

  function reviewStateFor(segId) {
    return __reviewStates.get(String(segId || '')) || 'pending';
  }

  function reviewLabel(state) {
    if (state === 'verified') return 'Relu';
    if (state === 'ignored') return 'Ignoré';
    return 'À relire';
  }

  function isReviewed(segId) {
    const state = reviewStateFor(segId);
    return state === 'verified' || state === 'ignored';
  }

  function textHash(text) {
    const s = String(text || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function normText(s) {
    return String(s || '').normalize('NFC').trim().toLowerCase();
  }

  function getSegmentTextBox(art) {
    return art?.querySelector?.('.ag-seg__text') || null;
  }

  function getSegmentText(art) {
    return getSegmentTextBox(art)?.textContent || '';
  }

  function unwrapWordIssueDecorations(scope) {
    if (!scope?.querySelectorAll) return;
    scope.querySelectorAll('mark.ag-confidence-word').forEach((mark) => {
      mark.replaceWith(document.createTextNode(mark.textContent || ''));
    });
    try { scope.normalize?.(); } catch { /* ignore */ }
  }

  function isIssueShapeValid(issue, text) {
    if (!issue || !LEVELS.has(issue.level)) return false;
    if (issue.level === 'normal') return false;
    if (typeof issue.score !== 'number' || issue.score < 0 || issue.score > 1) return false;
    if (!Number.isInteger(issue.startChar) || !Number.isInteger(issue.endChar)) return false;
    if (issue.startChar < 0 || issue.endChar <= issue.startChar || issue.endChar > text.length) return false;

    const expected = String(issue.text || '');
    if (!expected) return true;
    const slice = text.slice(issue.startChar, issue.endChar);
    return normText(slice) === normText(expected);
  }

  function areIssuesCompatible(item, text) {
    const issues = Array.isArray(item?.issues) ? item.issues : [];
    if (!issues.length) return false;

    const everyIssueMatchesText = issues.every(issue => isIssueShapeValid(issue, text));
    if (!everyIssueMatchesText) return false;

    const backendHash = String(item.originalTextHash || '').trim();
    if (!backendHash) return true;

    const localHash = textHash(text);
    return backendHash === localHash || backendHash === `fnv1a:${localHash}`;
  }

  function normalizeWordIssues(item, text, modified) {
    if (modified || !areIssuesCompatible(item, text)) return [];

    const sorted = item.issues
      .filter(issue => isIssueShapeValid(issue, text))
      .sort((a, b) => a.startChar - b.startChar || b.endChar - a.endChar);

    const out = [];
    let lastEnd = -1;
    sorted.forEach((issue) => {
      if (issue.startChar < lastEnd) return;
      out.push({
        ...issue,
        text: text.slice(issue.startChar, issue.endChar)
      });
      lastEnd = issue.endChar;
    });
    return out;
  }

  function applyWordIssueHighlights(body, issues) {
    if (!body) return 0;
    unwrapWordIssueDecorations(body);
    if (!Array.isArray(issues) || !issues.length) return 0;

    const text = body.textContent || '';
    const frag = document.createDocumentFragment();
    let cursor = 0;

    issues.forEach((issue) => {
      if (issue.startChar > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, issue.startChar)));
      }

      const mark = document.createElement('mark');
      mark.className = `ag-confidence-word ag-confidence-word--${issue.level}`;
      mark.dataset.confidenceLevel = issue.level;
      mark.dataset.confidenceScore = String(issue.score);
      if (Number.isFinite(issue.startTime)) mark.dataset.startTime = String(issue.startTime);
      if (Number.isFinite(issue.endTime)) mark.dataset.endTime = String(issue.endTime);
      mark.title = `À relire dans ce mot · confiance audio ${pct(issue.score)}%`;
      mark.textContent = text.slice(issue.startChar, issue.endChar);
      frag.appendChild(mark);
      cursor = issue.endChar;
    });

    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)));
    }

    body.replaceChildren(frag);
    return issues.length;
  }

  function tooltipFor(item, modified, reviewState) {
    const p = pct(item.score);
    if (modified) {
      return `Confiance audio : ${p}% · segment modifié depuis la transcription originale · statut : ${reviewLabel(reviewState)}`;
    }
    return `Confiance audio : ${p}% · calculée sur la transcription originale · statut : ${reviewLabel(reviewState)}`;
  }

  function riskCount(summary) {
    const verify = Number(summary?.verifySegments) || 0;
    const low = Number(summary?.lowSegments) || 0;
    return verify + low;
  }

  function plural(n, singular, pluralLabel) {
    return `${n} ${n === 1 ? singular : pluralLabel}`;
  }

  function panelMainLabel(summary, originalSummary) {
    const pendingRisk = riskCount(summary);
    const originalRisk = riskCount(originalSummary);
    const priority = Number(summary?.lowSegments) || 0;
    if (pendingRisk <= 0 && originalRisk > 0) return 'Tous les passages signalés sont traités';
    if (pendingRisk <= 0) return 'Aucun passage signalé à relire';
    const main = plural(pendingRisk, 'passage à relire', 'passages à relire');
    const prioWord = priority <= 1 ? 'prioritaire' : 'prioritaires';
    return `${main} · ${priority} ${prioWord}`;
  }

  function chipMainLabel(pendingRisk) {
    const n = Number(pendingRisk) || 0;
    if (n <= 0) return 'Aucun passage à relire';
    return n === 1 ? '1 passage à relire' : `${n} passages à relire`;
  }

  function qualityLabel(summary) {
    return `Qualité estimée : ${pct(summary?.globalScore)}%`;
  }

  function shouldShowHelper(summary) {
    if (!isConfidenceEnabled() || isHelperSeen()) return false;
    return riskCount(summary) > 0;
  }

  function effectivePanelSummary(summary) {
    const base = {
      globalScore: summary?.globalScore ?? 0,
      totalSegments: summary?.totalSegments ?? 0,
      verifySegments: summary?.verifySegments ?? 0,
      lowSegments: summary?.lowSegments ?? 0,
      modifiedSegments: summary?.modifiedSegments ?? 0
    };

    if (!__reconciledMap?.size) return base;

    let pendingVerifySegments = 0;
    let pendingPrioritySegments = 0;
    __reconciledMap.forEach((item, segId) => {
      if (isReviewed(segId)) return;
      if (item.level === 'verify') pendingVerifySegments++;
      if (item.level === 'low') pendingPrioritySegments++;
    });

    return {
      ...base,
      verifySegments: pendingVerifySegments,
      lowSegments: pendingPrioritySegments
    };
  }

  function escapeAttr(s) {
    return String(s || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function abortCurrentConfidenceFetch() {
    try { __fetchController?.abort?.(); } catch { /* ignore */ }
    __fetchController = null;
  }

  function getTranscriptRoot() {
    return __transcriptRoot ||
      document.getElementById('transcriptEditor') ||
      document.getElementById('ag-transcript') ||
      document.querySelector('[data-editor="transcript"]') ||
      null;
  }

  function formatNavCount(keys, index, reconciledMap) {
    if (!keys?.length) return '';
    const map = reconciledMap || __reconciledMap;
    const safeIndex = index < 0 ? 0 : Math.min(index, keys.length - 1);
    const id = keys[safeIndex];
    const isLow = map?.get?.(id)?.level === 'low';
    const group = keys.filter((key) => (map?.get?.(key)?.level === 'low') === isLow);
    const pos = group.indexOf(id);
    const n = (pos < 0 ? 0 : pos) + 1;
    if (isLow) {
      return group.length <= 1 ? `${n}/${group.length} prioritaire` : `${n}/${group.length} prioritaires`;
    }
    return `${n}/${group.length} à relire`;
  }

  function updateNavCount() {
    const countEl = document.getElementById('ag-confidence-nav-count');
    if (!countEl) return;
    countEl.textContent = formatNavCount(__navKeys, __navIndex, __reconciledMap);
  }

  function isEditableShortcutTarget(target) {
    if (!target) return false;
    const el = target.nodeType === 1 ? target : target.parentElement;
    if (!el) return false;
    if (el.closest?.('[contenteditable="true"], input, textarea, select, button, a[href], [role="button"]')) return true;
    return false;
  }

  function isConfidenceShortcutEvent(e) {
    if (!e || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    return e.key === 'ArrowRight' || e.key === 'ArrowLeft';
  }

  function bindKeyboardShortcuts() {
    if (__keyboardBound || !document?.addEventListener) return;
    __keyboardBound = true;
    document.addEventListener('keydown', (e) => {
      if (!isConfidenceShortcutEvent(e)) return;
      if (isEditableShortcutTarget(e.target)) return;
      if (!__confidenceVisible || !__reconciledMap.size) return;
      e.preventDefault();
      if (e.key === 'ArrowRight') goToNextConfidenceZone();
      else goToPreviousConfidenceZone();
    });
  }

  function isScrollableOverflow(value) {
    return value === 'auto' || value === 'scroll' || value === 'overlay';
  }

  /** Conteneur réellement scrollable le plus proche (jamais overflow:hidden). */
  function findConfidenceScrollContainer(el) {
    for (let p = el?.parentElement; p; p = p.parentElement) {
      if (p === document.body || p === document.documentElement) break;
      const cs = getComputedStyle(p);
      const oy = cs.overflowY || cs.overflow;
      const ox = cs.overflowX || cs.overflow;
      const scrollableY = isScrollableOverflow(oy) && p.scrollHeight > p.clientHeight + 2;
      const scrollableX = isScrollableOverflow(ox) && p.scrollWidth > p.clientWidth + 2;
      if (scrollableY || scrollableX) return p;
    }
    return null;
  }

  function captureAncestorScroll(el) {
    const captured = [];
    for (let p = el?.parentElement; p; p = p.parentElement) {
      captured.push({ node: p, top: p.scrollTop, left: p.scrollLeft });
    }
    const se = document.scrollingElement;
    if (se) captured.push({ node: se, top: se.scrollTop, left: se.scrollLeft });
    return captured;
  }

  function restoreNonTargetScroll(captured, targetContainer) {
    if (!captured?.length) return;
    captured.forEach(({ node, top, left }) => {
      if (!node || node === targetContainer) return;
      if (node.scrollTop !== top) node.scrollTop = top;
      if (node.scrollLeft !== left) node.scrollLeft = left;
    });
  }

  function scrollConfidenceBehavior() {
    try {
      return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth';
    } catch {
      return 'smooth';
    }
  }

  /** Scroll borné au seul conteneur scrollable (jamais scrollIntoView natif). */
  function scrollSegmentIntoView(el) {
    if (!el) return null;
    const pane = el.closest?.('.edtr-pane, .ag-panel, #pane-transcript, #pane-summary, #pane-chat');
    let container = findConfidenceScrollContainer(el);
    if (!container && pane) container = findConfidenceScrollContainer(pane);
    if (!container && pane) {
      const cs = getComputedStyle(pane);
      const oy = cs.overflowY || cs.overflow;
      if (isScrollableOverflow(oy) && pane.scrollHeight > pane.clientHeight + 2) {
        container = pane;
      }
    }
    if (!container) return null;

    const behavior = scrollConfidenceBehavior();
    const r = el.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    const currentScroll = container.scrollTop;
    const relTop = r.top - c.top;
    const desiredRelTop = (container.clientHeight / 2) - (el.offsetHeight / 2);
    container.scrollTo({ top: currentScroll + relTop - desiredRelTop, behavior });
    return container;
  }

  /** Dépanne un shell éditeur déjà bloqué (.ed-body / .ed-main scrollTop > 0). */
  function repairEditorShellScroll(doc = document) {
    ['.ed-body', '.ed-main'].forEach((sel) => {
      const el = doc.querySelector?.(sel);
      if (!el) return;
      if (el.scrollTop) el.scrollTop = 0;
      if (el.scrollLeft) el.scrollLeft = 0;
    });
  }

  function isEditorShellScrollTarget(el) {
    if (!el?.classList) return false;
    return el.classList.contains('ed-body') || el.classList.contains('ed-main');
  }

  function isHiddenOverflowShell(el) {
    if (!el || typeof getComputedStyle !== 'function') return false;
    const cs = getComputedStyle(el);
    const oy = cs.overflowY || cs.overflow;
    const ox = cs.overflowX || cs.overflow;
    return oy === 'hidden' || ox === 'hidden';
  }

  function resetHiddenShellScroll(el) {
    if (!el || !isEditorShellScrollTarget(el) || !isHiddenOverflowShell(el)) return false;
    let changed = false;
    if (el.scrollTop) {
      el.scrollTop = 0;
      changed = true;
    }
    if (el.scrollLeft) {
      el.scrollLeft = 0;
      changed = true;
    }
    return changed;
  }

  /** Filet : empêche .ed-body / .ed-main (overflow:hidden) de scroller et masquer les onglets. */
  function startEditorShellScrollGuard(doc = document) {
    if (__shellScrollGuardBound) return false;
    if (!doc?.addEventListener) return false;

    __shellScrollGuardHandler = (e) => {
      resetHiddenShellScroll(e?.target);
    };

    doc.addEventListener('scroll', __shellScrollGuardHandler, { capture: true, passive: true });
    __shellScrollGuardBound = true;
    __shellScrollGuardDoc = doc;
    return true;
  }

  function stopEditorShellScrollGuard(doc = document) {
    const targetDoc = doc || __shellScrollGuardDoc;
    if (!__shellScrollGuardBound || !__shellScrollGuardHandler || !targetDoc?.removeEventListener) {
      return false;
    }
    targetDoc.removeEventListener('scroll', __shellScrollGuardHandler, true);
    __shellScrollGuardBound = false;
    __shellScrollGuardHandler = null;
    __shellScrollGuardDoc = null;
    return true;
  }

  function ensureTranscriptPaneActive(doc = document) {
    try {
      const root = doc.querySelector?.('main.ed-main[data-ed-tabs], main.ed-main, [data-ed-tabs]');
      const transcript = doc.getElementById?.('pane-transcript')
        || root?.querySelector?.('#pane-transcript')
        || doc.querySelector?.('#pane-transcript');
      if (!transcript) return false;
      if (transcript.classList?.contains?.('is-active') && !transcript.hasAttribute?.('hidden')) {
        return false;
      }

      const id = String(transcript.id || 'pane-transcript').replace(/^pane-/, '') || 'transcript';
      const tab = root?.querySelector?.(`#tab-${id}`)
        || root?.querySelector?.(`.ed-tab[data-tab="${id}"]`)
        || doc.querySelector?.(`#tab-${id}`)
        || null;

      const panes = root
        ? Array.from(root.querySelectorAll?.('.edtr-pane') || [])
        : [transcript];

      panes.forEach((p) => {
        const on = p === transcript;
        p.classList?.toggle?.('is-active', on);
        if (on) p.removeAttribute?.('hidden');
        else p.setAttribute?.('hidden', '');
      });

      const tabs = root
        ? Array.from(root.querySelectorAll?.('.ed-tab') || [])
        : (tab ? [tab] : []);

      tabs.forEach((b) => {
        const on = b === tab
          || b.dataset?.tab === id
          || b.id === `tab-${id}`
          || b.getAttribute?.('aria-controls') === `pane-${id}`;
        b.classList?.toggle?.('is-active', on);
        b.setAttribute?.('aria-selected', String(on));
        b.setAttribute?.('tabindex', on ? '0' : '-1');
      });

      return true;
    } catch {
      return false;
    }
  }

  /** Restaure un volet actif si le filet CSS a tout masqué (aucun `.is-active`). */
  function ensureActiveEditorPane(doc = document) {
    try {
      const root = doc.querySelector?.('main.ed-main[data-ed-tabs], main.ed-main, [data-ed-tabs]');
      if (!root) return false;
      const panes = Array.from(root.querySelectorAll?.('.edtr-pane') || []);
      if (!panes.length) return false;
      const active = panes.filter((p) => p.classList?.contains?.('is-active') && !p.hasAttribute?.('hidden'));
      if (active.length === 1) return false;

      const transcript = root.querySelector?.('#pane-transcript') || panes[0];
      const id = String(transcript?.id || 'pane-transcript').replace(/^pane-/, '') || 'transcript';
      const tab = root.querySelector?.(`#tab-${id}`)
        || root.querySelector?.(`.ed-tab[data-tab="${id}"]`)
        || null;

      panes.forEach((p) => {
        const on = p === transcript;
        p.classList?.toggle?.('is-active', on);
        if (on) p.removeAttribute?.('hidden');
        else p.setAttribute?.('hidden', '');
      });

      Array.from(root.querySelectorAll?.('.ed-tab') || []).forEach((b) => {
        const on = b === tab
          || b.dataset?.tab === id
          || b.id === `tab-${id}`
          || b.getAttribute?.('aria-controls') === `pane-${id}`;
        b.classList?.toggle?.('is-active', on);
        b.setAttribute?.('aria-selected', String(on));
        b.setAttribute?.('tabindex', on ? '0' : '-1');
      });
      return true;
    } catch {
      return false;
    }
  }

  function getEditorChromeBottom(doc = document) {
    if (window.AgiloAudioSticky?.getEditorChromeBottom) {
      return window.AgiloAudioSticky.getEditorChromeBottom(doc);
    }
    if (!doc?.querySelector) return 0;
    const selectors = [
      'main.ed-main nav.ed-tabs',
      'main.ed-main [data-tour="ed-tabs"]',
      'nav.ed-tabs',
      '[role="tablist"]',
      'main.ed-main .ed-toolbar',
      '.ed-toolbar',
      'header.ed-header',
      '.ed-header'
    ];
    let bottom = 0;
    selectors.forEach((sel) => {
      const el = doc.querySelector(sel);
      if (!el || typeof el.getBoundingClientRect !== 'function') return;
      const rect = el.getBoundingClientRect();
      if (rect && Number.isFinite(rect.bottom) && rect.height > 0) {
        bottom = Math.max(bottom, rect.bottom);
      }
    });
    return bottom;
  }

  function resolveConfidenceChromeBottom(chromeBottom, fallbacks = {}) {
    if (window.AgiloAudioSticky?.resolveConfidenceChromeBottom) {
      return window.AgiloAudioSticky.resolveConfidenceChromeBottom(chromeBottom, fallbacks);
    }
    const measured = Number(chromeBottom);
    if (Number.isFinite(measured) && measured > 0) return measured;
    const tabsBottom = Number(fallbacks.tabsBottom);
    if (Number.isFinite(tabsBottom) && tabsBottom > 0) return tabsBottom;
    const paneTop = Number(fallbacks.paneTop);
    if (Number.isFinite(paneTop) && paneTop > 0) return Math.max(8, paneTop);
    return 8;
  }

  function getConfidencePaneTop(el) {
    const pane = el?.closest?.('#pane-transcript, .edtr-pane, .ag-panel') || el;
    const top = pane?.getBoundingClientRect?.()?.top;
    return Number.isFinite(top) ? top : 0;
  }

  function computeConfidenceFloatingBox(sentinelRect, containerRect, chromeBottom, innerWidth, fallbacks) {
    if (window.AgiloAudioSticky?.computeChromeDockFloatingBox) {
      return window.AgiloAudioSticky.computeChromeDockFloatingBox(
        sentinelRect, containerRect, chromeBottom, innerWidth, fallbacks
      );
    }
    const measuredChrome = Math.max(0, Number(chromeBottom) || 0);
    const safeChrome = resolveConfidenceChromeBottom(chromeBottom, fallbacks);
    const floatThreshold = measuredChrome > 0 ? Math.max(8, measuredChrome + 4) : 8;
    const viewportW = Number.isFinite(innerWidth) ? innerWidth : 1024;
    const cLeft = Number(containerRect?.left) || 0;
    const cWidth = Number(containerRect?.width) || 0;
    const cBottom = Number(containerRect?.bottom) || 0;
    const sTop = Number(sentinelRect?.top) || 0;
    const shouldFloat = sTop < floatThreshold && cBottom > safeChrome + 72;
    if (!shouldFloat) {
      return { shouldFloat: false, left: 0, width: 0, top: 0, chromeBottom: safeChrome };
    }
    return {
      shouldFloat: true,
      left: Math.max(12, cLeft),
      width: Math.max(260, Math.min(cWidth || 260, viewportW - 24)),
      top: safeChrome + 8,
      chromeBottom: safeChrome
    };
  }

  function ensureChromeDock() {
    let dock = document.getElementById('ag-editor-chrome-dock');
    if (!dock) {
      dock = document.createElement('div');
      dock.id = 'ag-editor-chrome-dock';
      dock.className = 'ag-editor-chrome-dock';
    }
    if (window.AgiloAudioSticky?.placeChromeDock) {
      window.AgiloAudioSticky.placeChromeDock(dock, document);
      return document.getElementById('ag-editor-chrome-dock') || dock;
    }
    if (dock.isConnected) return dock;
    const pane = document.getElementById('pane-transcript');
    const editor = document.getElementById('transcriptEditor');
    if (pane && editor && editor.parentNode === pane) pane.insertBefore(dock, editor);
    else if (pane) pane.insertBefore(dock, pane.firstChild || null);
    else {
      const root = getTranscriptRoot();
      if (root?.parentElement) root.parentElement.insertBefore(dock, root);
    }
    return dock;
  }

  function placeConfidencePanel(panel) {
    if (!panel) return false;
    const dock = ensureChromeDock();
    if (!dock) return false;
    const audioRow = dock.querySelector?.('#ag-editor-audio-row');
    if (audioRow) {
      if (panel.parentNode !== dock || panel.nextElementSibling !== audioRow) {
        dock.insertBefore(panel, audioRow);
      }
    } else if (panel.parentNode !== dock) {
      dock.insertBefore(panel, dock.firstChild || null);
    }
    return true;
  }

  function teardownChromeDockFloating() {
    try { __panelFloatCleanup?.(); } catch { /* ignore */ }
    __panelFloatCleanup = null;
    __panelFloatRefresh = null;
  }

  function setupChromeDockFloating(target, transcriptRoot) {
    if (!target || !window?.addEventListener) return;
    if (window.AgiloAudioSticky && !window.AGILO_AUDIO_STICKY_SKIP_BOOT) {
      return;
    }
    if (__panelFloatCleanup && target.classList?.contains?.('ag-editor-chrome-dock')) {
      try { __panelFloatRefresh?.(); } catch { /* ignore */ }
      return;
    }
    teardownChromeDockFloating();

    let mark = target.previousElementSibling;
    if (!mark || !String(mark.className || '').includes('sentinel')) {
      mark = document.createElement('span');
      mark.className = 'ag-editor-chrome-dock-sentinel';
      target.parentElement?.insertBefore(mark, target);
    }

    const clearFloatingVars = () => {
      target.style.removeProperty('--ag-confidence-floating-left');
      target.style.removeProperty('--ag-confidence-floating-width');
      target.style.removeProperty('--ag-confidence-floating-top');
    };

    const update = () => {
      if (!target.isConnected || !mark.isConnected) {
        target.classList.remove('is-floating');
        clearFloatingVars();
        return;
      }
      const sRect = mark.getBoundingClientRect();
      const container = transcriptRoot?.parentElement || transcriptRoot || target.parentElement;
      const cRect = container?.getBoundingClientRect?.() || { left: 16, width: 760, bottom: 800 };
      const measuredChrome = getEditorChromeBottom(document);
      const box = computeConfidenceFloatingBox(
        sRect,
        cRect,
        measuredChrome,
        window.innerWidth,
        {
          tabsBottom: measuredChrome,
          paneTop: getConfidencePaneTop(transcriptRoot || target)
        }
      );
      if (box.shouldFloat) {
        target.style.setProperty('--ag-confidence-floating-left', `${box.left}px`);
        target.style.setProperty('--ag-confidence-floating-width', `${box.width}px`);
        target.style.setProperty('--ag-confidence-floating-top', `${box.top}px`);
      } else {
        clearFloatingVars();
      }
      target.classList.toggle('is-floating', box.shouldFloat);
    };

    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = window.requestAnimationFrame?.(() => {
        raf = 0;
        update();
      }) || setTimeout(() => {
        raf = 0;
        update();
      }, 16);
    };

    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
    __panelFloatRefresh = schedule;
    __panelFloatCleanup = () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      if (raf && window.cancelAnimationFrame) window.cancelAnimationFrame(raf);
      target.classList.remove('is-floating');
      clearFloatingVars();
      __panelFloatRefresh = null;
    };
  }

  function removeConfidencePanel() {
    const panel = document.getElementById('ag-confidence-panel');
    if (panel) panel.remove();
    document.getElementById('ag-confidence-chip-host')?.remove();
  }

  function setReviewState(segId, state) {
    const key = String(segId || '');
    if (!key || !REVIEW_STATES.has(state)) return;
    if (state === 'pending') __reviewStates.delete(key);
    else __reviewStates.set(key, state);

    const root = getTranscriptRoot();
    const item = __reconciledMap.get(key);
    const art = root?.querySelector?.(`.ag-seg[data-id="${CSS.escape(key)}"]`);
    if (art && item) decorateSegmentWithConfidence(art, item, item.segmentIndex);

    const activeId = __navIndex >= 0 ? __navKeys[__navIndex] : '';
    const oldPos = __navKeys.indexOf(key);
    __navKeys = buildNavigationOrder(__reconciledMap);
    if (!__navKeys.length) {
      __navIndex = -1;
    } else if (activeId && activeId !== key && __navKeys.includes(activeId)) {
      __navIndex = __navKeys.indexOf(activeId);
    } else if (activeId === key) {
      __navIndex = Math.min(Math.max(oldPos, 0), __navKeys.length - 1);
      activateNavTarget(__navKeys[__navIndex]);
    } else {
      __navIndex = -1;
    }
    updateNavCount();
    const summary = getSummaryDisplay(__confidenceJson, __localModified.size);
    if (summary && root) renderConfidencePanel(root, summary);
  }

  function removeSegmentConfidenceDecorations(art) {
    if (!art) return;
    unwrapWordIssueDecorations(art);
    art.classList.remove(
      'ag-confidence-normal',
      'ag-confidence-verify',
      'ag-confidence-low',
      'ag-confidence-reviewed',
      'ag-confidence-ignored',
      'is-confidence-nav-active'
    );
    art.removeAttribute('data-confidence-level');
    art.removeAttribute('data-confidence-local-modified');
    art.removeAttribute('data-confidence-review-state');
    art.removeAttribute('data-confidence-word-issues');
    art.querySelectorAll('.ag-confidence-controls, .ag-confidence-badge, .ag-confidence-modified, .ag-confidence-review').forEach(el => el.remove());
  }

  function clearConfidenceUi() {
    const root = getTranscriptRoot();
    if (root) {
      root.querySelectorAll('.ag-seg').forEach(removeSegmentConfidenceDecorations);
    }
    removeConfidencePanel();
    __helperOpen = null;
    __confidenceJson = null;
    __reconciledMap = new Map();
    __localModified = new Set();
    __reviewStates = new Map();
    __navIndex = -1;
    __navKeys = [];
  }

  function resetSessionState() {
    abortCurrentConfidenceFetch();
    clearConfidenceUi();
    __currentJobId = '';
    __transcriptRoot = null;
    __confidenceVisible = readConfidenceVisiblePreference();
  }

  /**
   * Réconciliation segment-level stricte (V2).
   * segmentId présent mais introuvable → ignoré (pas de fallback index).
   */
  function reconcileConfidenceSegments(mainSegments, confidenceJson) {
    const result = new Map();
    if (!confidenceJson || confidenceJson.available !== true) return result;
    if (!Array.isArray(mainSegments)) return result;
    if (!Array.isArray(confidenceJson.segmentsConfidence)) return result;

    const byId = new Map();
    mainSegments.forEach((segment, index) => {
      if (segment && segment.id != null) {
        byId.set(String(segment.id), { segment, index });
      }
    });

    confidenceJson.segmentsConfidence.forEach((item) => {
      if (!item || typeof item.score !== 'number') return;
      if (item.score < 0 || item.score > 1) return;
      if (!LEVELS.has(item.level)) return;

      let match = null;

      if (item.segmentId != null && String(item.segmentId) !== '') {
        match = byId.get(String(item.segmentId)) || null;
        if (!match) return;
      } else if (Number.isInteger(item.segmentIndex)) {
        const segment = mainSegments[item.segmentIndex];
        if (!segment) return;
        match = { segment, index: item.segmentIndex };
      }

      if (!match) return;

      const key = match.segment.id != null ? String(match.segment.id) : String(match.index);
      result.set(key, {
        ...item,
        segmentId: key,
        segmentIndex: match.index,
        text: String(match.segment.text || '')
      });
    });

    return result;
  }

  function computeSummaryFallback(segmentsConfidence, localModifiedCount) {
    if (!Array.isArray(segmentsConfidence) || !segmentsConfidence.length) return null;

    let weightedSum = 0;
    let totalWords = 0;
    let verifySegments = 0;
    let lowSegments = 0;
    let modifiedSegments = 0;

    segmentsConfidence.forEach((item) => {
      if (!item || typeof item.score !== 'number') return;
      const wc = Number.isFinite(item.wordCount) && item.wordCount > 0 ? item.wordCount : 1;
      weightedSum += item.score * wc;
      totalWords += wc;
      if (item.level === 'verify') verifySegments++;
      if (item.level === 'low') lowSegments++;
      if (item.textModified === true) modifiedSegments++;
    });

    if (localModifiedCount > 0) {
      modifiedSegments = Math.max(modifiedSegments, localModifiedCount);
    }

    return {
      globalScore: totalWords > 0 ? weightedSum / totalWords : 0,
      totalSegments: segmentsConfidence.length,
      verifySegments,
      lowSegments,
      modifiedSegments
    };
  }

  function getSummaryDisplay(confidenceJson, localModifiedCount) {
    if (confidenceJson?.summary && typeof confidenceJson.summary.globalScore === 'number') {
      const s = confidenceJson.summary;
      return {
        globalScore: s.globalScore,
        totalSegments: s.totalSegments ?? 0,
        verifySegments: s.verifySegments ?? 0,
        lowSegments: s.lowSegments ?? 0,
        modifiedSegments: Math.max(s.modifiedSegments ?? 0, localModifiedCount)
      };
    }
    return computeSummaryFallback(confidenceJson?.segmentsConfidence, localModifiedCount);
  }

  function isSegmentModified(item, segmentIndex) {
    return item.textModified === true || __localModified.has(segmentIndex);
  }

  function decorateSegmentWithConfidence(art, item, segmentIndex) {
    if (!art || !item) return;

    removeSegmentConfidenceDecorations(art);

    const level = item.level;
    const modified = isSegmentModified(item, segmentIndex);
    const segId = item.segmentId || art.dataset.id || '';
    const reviewState = reviewStateFor(segId);
    const reviewed = reviewState === 'verified';
    const ignored = reviewState === 'ignored';

    if (level === 'normal' && !modified && reviewState === 'pending') return;

    art.classList.add(`ag-confidence-${level}`);
    art.dataset.confidenceLevel = level;
    art.dataset.confidenceReviewState = reviewState;
    if (modified) {
      art.dataset.confidenceLocalModified = 'true';
    }
    if (reviewed) art.classList.add('ag-confidence-reviewed');
    if (ignored) art.classList.add('ag-confidence-ignored');

    const body = getSegmentTextBox(art);
    const issues = normalizeWordIssues(item, getSegmentText(art), modified || reviewed || ignored);
    const issueCount = applyWordIssueHighlights(body, issues);
    if (issueCount > 0) art.dataset.confidenceWordIssues = String(issueCount);

    const head = art.querySelector('.ag-seg__head');
    if (!head) return;

    const controls = document.createElement('span');
    controls.className = 'ag-confidence-controls';

    const badge = document.createElement('span');
    badge.className = 'ag-confidence-badge';
    badge.title = tooltipFor(item, modified, reviewState);
    badge.textContent = badgeLabel(level, modified, reviewState);
    controls.appendChild(badge);

    if (modified) {
      const mod = document.createElement('span');
      mod.className = 'ag-confidence-modified';
      mod.textContent = 'Modifié depuis transcription';
      controls.appendChild(mod);
    }

    if (level === 'low' || level === 'verify') {
      const review = document.createElement('span');
      review.className = 'ag-confidence-review';
      if (reviewState === 'pending') {
        review.innerHTML =
          `<button type="button" class="ag-confidence-review__btn" data-confidence-review="verified" data-confidence-seg-id="${escapeAttr(segId)}">Relu</button>` +
          `<button type="button" class="ag-confidence-review__btn ag-confidence-review__btn--ghost" data-confidence-review="ignored" data-confidence-seg-id="${escapeAttr(segId)}">Ignorer</button>`;
      } else {
        review.innerHTML =
          `<button type="button" class="ag-confidence-review__btn ag-confidence-review__btn--ghost" data-confidence-review="pending" data-confidence-seg-id="${escapeAttr(segId)}">Réouvrir</button>`;
      }
      review.querySelectorAll('[data-confidence-review]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          setReviewState(btn.dataset.confidenceSegId, btn.dataset.confidenceReview);
        });
      });
      controls.appendChild(review);
    }

    head.appendChild(controls);
  }

  function applyConfidenceToDom(transcriptRoot, reconciledMap) {
    if (!transcriptRoot || !reconciledMap?.size) return;

    transcriptRoot.querySelectorAll('.ag-seg').forEach((art) => {
      const segId = art.dataset.id || '';
      const item = reconciledMap.get(segId);
      if (!item) return;
      decorateSegmentWithConfidence(art, item, item.segmentIndex);
    });
  }

  /**
   * Navigation « Passage suivant » : priorité UI low → verify → textModified,
   * puis ordre segmentIndex (aligné avec arbitrage plan client V2).
   */
  function buildNavigationOrder(reconciledMap) {
    const entries = Array.from(reconciledMap.entries());

    entries.sort((a, b) => {
      const itemA = a[1];
      const itemB = b[1];
      const modA = isSegmentModified(itemA, itemA.segmentIndex);
      const modB = isSegmentModified(itemB, itemB.segmentIndex);

      const priA = itemA.level === 'low' ? 0 : itemA.level === 'verify' ? 1 : modA ? 2 : 3;
      const priB = itemB.level === 'low' ? 0 : itemB.level === 'verify' ? 1 : modB ? 2 : 3;
      if (priA !== priB) return priA - priB;

      const idxA = Number.isInteger(itemA.segmentIndex) ? itemA.segmentIndex : 999999;
      const idxB = Number.isInteger(itemB.segmentIndex) ? itemB.segmentIndex : 999999;
      return idxA - idxB;
    });

    return entries
      .filter(([_, item]) => {
        if (isReviewed(item.segmentId)) return false;
        return item.level === 'low' || item.level === 'verify';
      })
      .map(([key]) => key);
  }

  function activateNavTarget(segId) {
    const root = getTranscriptRoot();
    if (!root) return;
    root.querySelectorAll('.ag-seg.is-confidence-nav-active').forEach(el => {
      el.classList.remove('is-confidence-nav-active');
    });
    const art = root.querySelector(`.ag-seg[data-id="${CSS.escape(segId)}"]`);
    if (!art) return;
    art.classList.add('is-confidence-nav-active');

    const paneActivated = ensureTranscriptPaneActive(document);
    const performScroll = () => {
      const captured = captureAncestorScroll(art);
      const targetContainer = scrollSegmentIntoView(art);
      restoreNonTargetScroll(captured, targetContainer);
      const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
      raf(() => restoreNonTargetScroll(captured, targetContainer));
    };

    if (paneActivated) {
      const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
      raf(performScroll);
    } else {
      performScroll();
    }
  }

  function goToNextConfidenceZone() {
    if (!__confidenceVisible) return;
    if (!__navKeys.length) {
      __navKeys = buildNavigationOrder(__reconciledMap);
    }
    if (!__navKeys.length) return;

    __navIndex = (__navIndex + 1) % __navKeys.length;
    activateNavTarget(__navKeys[__navIndex]);
    updateNavCount();
  }

  function goToPreviousConfidenceZone() {
    if (!__confidenceVisible) return;
    if (!__navKeys.length) {
      __navKeys = buildNavigationOrder(__reconciledMap);
    }
    if (!__navKeys.length) return;

    __navIndex = (__navIndex - 1 + __navKeys.length) % __navKeys.length;
    activateNavTarget(__navKeys[__navIndex]);
    updateNavCount();
  }

  /**
   * Groupe nav panneau : Passage précédent · compteur · Passage suivant.
   */
  const CHEVRON_LEFT_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';
  const CHEVRON_RIGHT_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

  function buildNavControlsHtml(hasPendingRisk, navEnabled) {
    if (!hasPendingRisk) return '';
    const on = navEnabled !== false;
    const disabledAttrs = on ? '' : ' disabled aria-disabled="true"';
    const nextClass = on
      ? 'ag-confidence-panel__btn ag-confidence-panel__btn--primary ag-confidence-panel__btn--icon'
      : 'ag-confidence-panel__btn ag-confidence-panel__btn--icon';
    return (
      '<span class="ag-confidence-panel__nav" role="group" aria-label="Navigation passages à relire">' +
        '<button type="button" class="ag-confidence-panel__btn ag-confidence-panel__btn--icon" id="ag-confidence-prev"' +
          ' aria-label="Passage précédent" aria-keyshortcuts="Alt+ArrowLeft"' +
          ` title="${on ? 'Passage précédent (Alt+←)' : 'Activez Surligner pour naviguer'}"${disabledAttrs}>` +
          `<span class="ag-confidence-panel__btn-icon">${CHEVRON_LEFT_SVG}</span>` +
        '</button>' +
        '<span id="ag-confidence-nav-count" class="ag-confidence-panel__nav-count" aria-live="polite"></span>' +
        `<button type="button" class="${nextClass}" id="ag-confidence-next"` +
          ' aria-label="Passage suivant" aria-keyshortcuts="Alt+ArrowRight"' +
          ` title="${on ? 'Passage suivant (Alt+→)' : 'Activez Surligner pour naviguer'}"${disabledAttrs}>` +
          `<span class="ag-confidence-panel__btn-icon">${CHEVRON_RIGHT_SVG}</span>` +
        '</button>' +
      '</span>'
    );
  }

  function renderConfidencePanel(transcriptRoot, summary) {
    if (!summary) {
      removeConfidencePanel();
      bindKeyboardShortcuts();
      return null;
    }
    document.getElementById('ag-confidence-chip-host')?.remove();

    let panel = document.getElementById('ag-confidence-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'ag-confidence-panel';
      panel.className = 'ag-confidence-panel';
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-label', 'Passages à relire');
    }
    if (!placeConfidencePanel(panel) && transcriptRoot?.parentElement) {
      transcriptRoot.parentElement.insertBefore(panel, transcriptRoot);
    }

    const display = effectivePanelSummary(summary);
    const pendingRisk = riskCount(display);
    const hasPendingRisk = pendingRisk > 0;
    const modifiedCount = Number(display.modifiedSegments) || 0;
    const modifiedStat = modifiedCount > 0
      ? `<span class="ag-confidence-panel__stat">${plural(modifiedCount, 'modifié', 'modifiés')}</span>`
      : '';
    if (__helperOpen == null) __helperOpen = shouldShowHelper(display);
    const showHelper = hasPendingRisk && __helperOpen === true;
    const actionsHtml = hasPendingRisk
      ? `<span class="ag-confidence-panel__actions">${buildHelpButtonHtml(showHelper)}${buildToggleHtml(__confidenceVisible)}</span>`
      : `<span class="ag-confidence-panel__actions">${buildToggleHtml(__confidenceVisible)}</span>`;

    panel.innerHTML =
      `<span class="ag-confidence-panel__main">${panelMainLabel(display, summary)}</span>` +
      `<span class="ag-confidence-panel__score" title="Le score global peut rester élevé même si certains passages méritent une relecture.">${qualityLabel(display)}</span>` +
      modifiedStat +
      buildNavControlsHtml(hasPendingRisk, __confidenceVisible) +
      actionsHtml +
      (showHelper ? buildHelperHtml() : '');

    panel.querySelector('#ag-confidence-prev')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      goToPreviousConfidenceZone();
    });
    panel.querySelector('#ag-confidence-next')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      goToNextConfidenceZone();
    });
    panel.querySelector('#ag-confidence-toggle')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      toggleUserConfidenceVisible();
    });
    panel.querySelector('#ag-confidence-help')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      toggleHelperBanner();
    });
    panel.querySelector('#ag-confidence-helper-dismiss')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      dismissHelper();
    });
    panel.querySelector('#ag-confidence-helper-more')?.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const details = panel.querySelector('.ag-confidence-helper__details');
      const more = panel.querySelector('#ag-confidence-helper-more');
      if (details) details.hidden = false;
      if (more) more.remove();
    });

    panel.classList.toggle('is-disabled', !__confidenceVisible);
    const dock = document.getElementById('ag-editor-chrome-dock') || panel;
    setupChromeDockFloating(dock, transcriptRoot);
    bindKeyboardShortcuts();
    updateNavCount();
    return panel;
  }

  function setConfidenceVisible(visible, persist = false) {
    __confidenceVisible = visible !== false;
    if (persist) writeConfidenceVisiblePreference(__confidenceVisible);

    const root = getTranscriptRoot();
    if (root) {
      root.querySelectorAll('.ag-seg').forEach((art) => {
        const segId = art.dataset.id || '';
        const item = __reconciledMap.get(segId);
        if (!item) return;

        if (__confidenceVisible) {
          decorateSegmentWithConfidence(art, item, item.segmentIndex);
        } else {
          removeSegmentConfidenceDecorations(art);
        }
      });
    }

    const summary = getSummaryDisplay(__confidenceJson, __localModified.size);
    if (summary) renderConfidencePanel(root, summary);
    ensureActiveEditorPane(document);
  }

  function toggleUserConfidenceVisible() {
    setConfidenceVisible(!__confidenceVisible, true);
  }

  async function fetchConfidenceJson(apiBaseUrl, credentials, jobId, signal) {
    if (!isConfidenceEnabled()) return null;

    const base = String(apiBaseUrl || DEFAULT_API_BASE).replace(/\/$/, '');
    const body = new URLSearchParams({
      username: String(credentials?.username || credentials?.email || ''),
      token: String(credentials?.token || ''),
      edition: String(credentials?.edition || 'ent'),
      jobId: String(jobId || '')
    });

    try {
      const response = await fetch(`${base}/receiveConfidenceTextJson`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body.toString(),
        credentials: 'omit',
        cache: 'no-store',
        signal
      });

      if (!response.ok) return null;

      try {
        return await response.json();
      } catch {
        return null;
      }
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      debugLog('fetch failed', e);
      return null;
    }
  }

  function markSegmentModified(idx) {
    if (!Number.isInteger(idx) || idx < 0) return;
    __localModified.add(idx);

    const root = getTranscriptRoot();
    if (!root || !__confidenceVisible) return;

    const art = root.children[idx];
    if (!art || !art.classList.contains('ag-seg')) return;

    const segId = art.dataset.id || '';
    const item = __reconciledMap.get(segId);
    if (!item) return;

    __reviewStates.delete(segId);
    unwrapWordIssueDecorations(art);
    decorateSegmentWithConfidence(art, item, idx);
    __navIndex = -1;
    __navKeys = buildNavigationOrder(__reconciledMap);
    updateNavCount();

    const summary = getSummaryDisplay(__confidenceJson, __localModified.size);
    if (summary) renderConfidencePanel(root, summary);
  }

  async function applyConfidenceData({
    jobId,
    confidenceJson,
    mainSegments,
    transcriptRoot
  }) {
    const id = String(jobId || '');
    const segmentsCount = Array.isArray(confidenceJson?.segmentsConfidence)
      ? confidenceJson.segmentsConfidence.length
      : 0;

    const fail = (reason) => {
      __lastApply = {
        jobId: id,
        available: confidenceJson?.available === true,
        reason,
        segments: segmentsCount,
        matched: 0
      };
      warnNotApplied(id, reason);
      removeConfidencePanel();
      return { applied: false, reason };
    };

    if (String(confidenceJson?.jobId) !== String(jobId) && confidenceJson?.jobId != null) {
      debugLog('jobId mismatch', { expected: jobId, got: confidenceJson.jobId });
      return fail('jobId_mismatch');
    }

    if (!confidenceJson || confidenceJson.available !== true) {
      return fail('unavailable');
    }

    if (!Array.isArray(confidenceJson.segmentsConfidence)) {
      return fail('no_segments');
    }

    const reconciled = reconcileConfidenceSegments(mainSegments, confidenceJson);
    if (!reconciled.size) {
      return fail('no_matches');
    }

    __confidenceJson = confidenceJson;
    __reconciledMap = reconciled;
    __localModified = new Set();
    __reviewStates = new Map();
    __navIndex = -1;
    __navKeys = buildNavigationOrder(reconciled);
    __transcriptRoot = transcriptRoot;
    __currentJobId = String(jobId);
    __confidenceVisible = readConfidenceVisiblePreference();

    const summary = getSummaryDisplay(confidenceJson, 0);
    renderConfidencePanel(transcriptRoot, summary);
    if (__confidenceVisible) applyConfidenceToDom(transcriptRoot, reconciled);

    __lastApply = {
      jobId: String(jobId),
      available: true,
      reason: 'applied',
      segments: segmentsCount,
      matched: reconciled.size
    };

    return { applied: true, count: reconciled.size };
  }

  function warnNotApplied(jobId, reason) {
    const key = `${String(jobId || '')}:${String(reason || '')}`;
    if (__warnedApplyKey === key) return;
    __warnedApplyKey = key;
    try {
      console.warn('[agilo:confidence] non applique', { jobId: String(jobId || ''), reason });
    } catch {
      /* ignore sandbox without console */
    }
  }

  function getDebugState() {
    const panel = document.getElementById('ag-confidence-panel');
    const summary = getSummaryDisplay(__confidenceJson, __localModified.size);
    const pending = summary ? riskCount(effectivePanelSummary(summary)) : 0;
    return {
      jobId: __currentJobId || __lastApply.jobId || '',
      available: __lastApply.available === true,
      reason: __lastApply.reason || '',
      segments: __lastApply.segments || 0,
      matched: __lastApply.matched || 0,
      pending,
      panel: !!(panel && panel.isConnected)
    };
  }

  async function reloadConfidenceForCurrentJob(opts = {}) {
    if (!isConfidenceEnabled()) {
      clearConfidenceUi();
      return { applied: false };
    }

    const jobId = String(opts.jobId || __currentJobId || document.getElementById('editorRoot')?.dataset?.jobId || '').trim();
    if (!jobId) return { applied: false };

    const transcriptRoot = opts.transcriptRoot || getTranscriptRoot();
    if (!transcriptRoot) return { applied: false };

    const mainSegments = Array.isArray(opts.mainSegments)
      ? opts.mainSegments
      : (window._segments || []).map((s, i) => ({
        id: String(s.id || `s${i}`),
        text: String(s.text || '')
      }));

    if (!mainSegments.length) return { applied: false };

    abortCurrentConfidenceFetch();
    __fetchController = new AbortController();
    const signal = opts.signal || __fetchController.signal;
    const requestJobId = String(jobId);
    __currentJobId = requestJobId;

    try {
      const confidenceJson = await fetchConfidenceJson(
        opts.apiBaseUrl,
        opts.credentials,
        requestJobId,
        signal
      );

      if (__currentJobId !== requestJobId) {
        return { applied: false, reason: 'stale_job' };
      }

      return await applyConfidenceData({
        jobId: requestJobId,
        confidenceJson,
        mainSegments,
        transcriptRoot
      });
    } catch (e) {
      if (e?.name === 'AbortError') return { applied: false, reason: 'aborted' };
      debugLog('reload failed', e);
      return { applied: false };
    }
  }

  async function applyAfterTranscriptLoad({
    apiBaseUrl,
    credentials,
    jobId,
    mainJson,
    transcriptRoot,
    signal
  }) {
    __currentJobId = String(jobId || '');
    __transcriptRoot = transcriptRoot || getTranscriptRoot();

    const mainSegments = Array.isArray(mainJson?.segments)
      ? mainJson.segments
      : (window._segments || []).map((s, i) => ({
        id: String(s.id || `s${i}`),
        text: String(s.text || '')
      }));

    return reloadConfidenceForCurrentJob({
      jobId,
      apiBaseUrl,
      credentials,
      mainSegments,
      transcriptRoot: __transcriptRoot,
      signal
    });
  }

  function initOrchestrator() {
    if (!window.__agiloOrchestrator || window.__agiloConfidenceOrchestratorBound) return;
    window.__agiloConfidenceOrchestratorBound = true;

    window.__agiloOrchestrator.subscribe('confidence', {
      cancel() {
        abortCurrentConfidenceFetch();
        clearConfidenceUi();
        if (window.AGILO_DEBUG) console.log('[agilo:confidence] Cancelled by orchestrator');
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initOrchestrator);
  } else {
    initOrchestrator();
  }

  window.addEventListener('agilo:beforeload', () => {
    abortCurrentConfidenceFetch();
    clearConfidenceUi();
    __currentJobId = '';
  });

  repairEditorShellScroll(document);
  startEditorShellScrollGuard(document);

  window.AgiloConfidence = {
    reload: reloadConfidenceForCurrentJob,
    clear: clearConfidenceUi,
    markSegmentModified,
    setReviewState,
    toggle: setConfidenceVisible,
    toggleUserConfidenceVisible,
    dismissHelper,
    toggleHelperBanner,
    // API interne / tests
    isConfidenceEnabled,
    fetchConfidenceJson,
    reconcileConfidenceSegments,
    computeSummaryFallback,
    buildNavigationOrder,
    formatNavCount,
    buildNavControlsHtml,
    buildToggleHtml,
    buildHelpButtonHtml,
    buildHelperHtml,
    badgeLabel,
    panelMainLabel,
    chipMainLabel,
    qualityLabel,
    textHash,
    normalizeWordIssues,
    areIssuesCompatible,
    isConfidenceShortcutEvent,
    isEditableShortcutTarget,
    shouldShowHelper,
    isHelperSeen,
    readConfidenceVisiblePreference,
    applyConfidenceData,
    applyAfterTranscriptLoad,
    resetSessionState,
    abortCurrentConfidenceFetch,
    goToNextConfidenceZone,
    goToPreviousConfidenceZone,
    getCurrentNavIndex: () => __navIndex,
    getEditorChromeBottom,
    resolveConfidenceChromeBottom,
    computeConfidenceFloatingBox,
    setupChromeDockFloating,
    ensureChromeDock,
    getDebugState,
    ensureActiveEditorPane,
    findConfidenceScrollContainer,
    scrollSegmentIntoView,
    captureAncestorScroll,
    restoreNonTargetScroll,
    repairEditorShellScroll,
    startEditorShellScrollGuard,
    stopEditorShellScrollGuard,
    isEditorShellScrollTarget,
    isHiddenOverflowShell,
    resetHiddenShellScroll,
    ensureTranscriptPaneActive,
    scrollConfidenceBehavior
  };
})();
