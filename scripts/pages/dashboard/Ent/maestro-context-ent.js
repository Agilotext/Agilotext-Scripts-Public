/**
 * maestro-context-ent.js — Maestro V1 B+ « Joindre des documents »
 * Découverte v2 : badge Nouveau + copy désir ; Ent ON si pref absente ; Free → upsell Pro
 * Branche Scripts-Public 1.10 — partagé Free / Pro / Ent (ne pas pousser sur @24cac26 / 1.09)
 *
 * Tiers :
 *   free/perso → toggle locked + upsell Pro
 *   pro        → 1 doc max + aperçu bêta
 *   ent        → jusqu’à 5 docs + aperçu bêta ; défaut ON si pref absente
 *
 * API Section 7 : multi contextFile → 1 contextId ; upload audio = contextId seul.
 */
(function (w) {
  'use strict';

  var CFG = w.AGILO_MAESTRO_CONTEXT || {};
  if (CFG.enabled === false) {
    w.AgiloMaestroContext = {
      enrichFormData: function (fd) { return Promise.resolve(fd); },
      hasActiveContext: function () { return false; },
      isAnalysisPending: function () { return false; },
      uploadAttachments: function () { return Promise.resolve({ ok: true, skipped: true }); }
    };
    return;
  }

  var CFG_MAX_BYTES = typeof CFG.maxBytes === 'number' ? CFG.maxBytes : 10 * 1024 * 1024;
  var CFG_MAX_TOTAL = typeof CFG.maxTotalBytes === 'number' ? CFG.maxTotalBytes : 50 * 1024 * 1024;
  var ACCEPT_EXT = /\.(txt|md|doc|docx|rtf|odt|ppt|pptx|pdf|png|jpe?g)$/i;
  var ACCEPT_ATTR = '.txt,.md,.doc,.docx,.rtf,.odt,.ppt,.pptx,.pdf,.png,.jpg,.jpeg,text/plain,text/markdown,text/x-markdown,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/rtf,application/vnd.oasis.opendocument.text,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/pdf,image/png,image/jpeg';
  var FORMATS_LABEL = 'PDF, Word, PowerPoint, texte, OpenDocument, et images PNG ou JPEG';
  var LABEL_EMPTY = 'Glissez un document (PDF, Word, PowerPoint, texte, OpenDocument, PNG ou JPEG) ou&nbsp;<span class="browse">Parcourir</span>';
  var LABEL_COMPACT = '+ Ajouter un document';
  var API_PREANALYZE = 'https://api.agilotext.com/api/v1/preAnalyzeContextDocument';
  var API_GET_CONTEXT = 'https://api.agilotext.com/api/v1/getJobContext';
  var DEBOUNCE_MS = 400;
  var ANALYSIS_WAIT_MSG = 'Le document est encore en cours d’analyse. Patientez avant d’envoyer le fichier.';
  var CONTEXT_USED_KEY = 'agilo.maestro.contextUsed.v1';
  var NEW_BADGE_UNTIL_MS = Date.parse('2026-09-01T00:00:00+02:00');

  var ERROR_MAP = {
    error_maestro_not_enabled: 'Maestro n’est pas activé sur ce serveur.',
    error_maestro_user_not_allowed: 'Ouverture Maestro en cours côté serveur — réessayez dans quelques minutes.',
    error_maestro_context_file_missing: 'Aucun document fourni.',
    error_maestro_context_file_empty: 'Document sans texte extractible.',
    error_maestro_context_file_too_many: 'Maximum de documents atteint pour votre offre.',
    error_maestro_context_file_too_large: 'Un document dépasse 10 Mo.',
    error_maestro_context_total_too_large: 'Total des documents supérieur à 50 Mo.',
    error_maestro_context_pdf_too_many_pages: 'Plus de 50 pages PDF au total.',
    error_maestro_context_file_unsupported: 'Formats acceptés : ' + FORMATS_LABEL + '.',
    error_maestro_context_ocr_failed: 'Échec OCR du PDF scanné.',
    error_maestro_context_segment_limit: 'Documents trop longs pour l’analyse.',
    error_maestro_context_json_invalid: 'Analyse structurée invalide.',
    error_maestro_context_not_found: 'Les documents n’ont pas été retrouvés. Réessayez.',
    error_invalid_token: 'Session expirée. Reconnectez-vous.',
    ERROR_MAESTRO_CONTEXT_AMBIGUOUS: 'Les documents et l’aperçu ont été envoyés ensemble. Réessayez.',
    ERROR_MAESTRO_CONTEXT_NOT_READY: 'L’analyse des documents n’est pas terminée. Réessayez.',
    ERROR_MAESTRO_CONTEXT_NOT_FOUND: 'Les documents n’ont pas été retrouvés. Réessayez.'
  };

  /** @type {{ id: string, file: File, status: string, statusText: string }[]} */
  var docs = [];
  var state = {
    enabled: false,
    contextId: null,
    lastContextError: '',
    preAnalyzePromise: null,
    lastPreview: null,
    debounceTimer: null,
    analyzeGen: 0,
    pendingNames: [],
    edition: 'ent',
    locked: false,
    maxDocs: 5,
    maxBytes: CFG_MAX_BYTES,
    maxTotalBytes: CFG_MAX_TOTAL
  };
  var uidSeq = 0;
  /** Si non null : le prochain change de #maestro-context-file remplace ce doc (pas addFiles). */
  var replaceTargetId = null;
  var replacePrevMultiple = true;

  function resolveEdition() {
    if (w.edition) return String(w.edition).toLowerCase();
    var inp = document.querySelector('input[name="edition"]');
    if (inp && inp.value) return String(inp.value).toLowerCase();
    if (CFG.edition) return String(CFG.edition).toLowerCase();
    return 'ent';
  }

  function tierLimits(edition) {
    var ed = String(edition || 'ent').toLowerCase();
    if (ed === 'free' || ed === 'perso' || ed === 'personal') {
      return { edition: 'free', allowed: false, locked: true, maxDocs: 0, maxBytes: 0, maxTotalBytes: 0 };
    }
    if (ed === 'pro') {
      return {
        edition: 'pro',
        allowed: true,
        locked: false,
        maxDocs: 1,
        maxBytes: CFG_MAX_BYTES,
        maxTotalBytes: CFG_MAX_BYTES
      };
    }
    return {
      edition: 'ent',
      allowed: true,
      locked: false,
      maxDocs: typeof CFG.maxDocs === 'number' ? CFG.maxDocs : 5,
      maxBytes: CFG_MAX_BYTES,
      maxTotalBytes: CFG_MAX_TOTAL
    };
  }

  function applyTier(tier) {
    state.edition = tier.edition;
    state.locked = !!tier.locked;
    state.maxDocs = tier.maxDocs;
    state.maxBytes = tier.maxBytes;
    state.maxTotalBytes = tier.maxTotalBytes;
  }

  function prefKey() {
    return 'agilo.maestro.contextBriefEnabled.' + state.edition;
  }

  function hasUsedContext() {
    try {
      return !!(w.localStorage && w.localStorage.getItem(CONTEXT_USED_KEY));
    } catch (e) { return false; }
  }

  /** Events adoption (GA4 / GTM) — pas de PII. */
  function trackMaestroEvent(name, params) {
    var payload = params || {};
    try {
      payload.edition = state.edition || resolveEdition();
    } catch (e0) { /* ignore */ }
    try {
      if (typeof w.gtag === 'function') {
        w.gtag('event', name, payload);
      }
    } catch (e1) { /* ignore */ }
    try {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push(Object.assign({ event: name }, payload));
    } catch (e2) { /* ignore */ }
    try {
      if (w.console && typeof w.console.debug === 'function') {
        w.console.debug('[MaestroContext]', name, payload);
      }
    } catch (e3) { /* ignore */ }
  }

  function participantCountFromData(data) {
    if (!data) return 0;
    var analysis = data.analysis || data;
    var participants = analysis.participants || data.participants || [];
    return Array.isArray(participants) ? participants.length : 0;
  }

  function contextLoadedLabel(n) {
    if (n > 0) return 'Document chargé (' + n + ' participant' + (n > 1 ? 's' : '') + ')';
    return 'Document chargé';
  }

  function syncContextLoadedBanner(nParticipants) {
    var row = document.querySelector('#maestro-context-option-row') ||
      document.querySelector('.maestro-context-block');
    if (!row) return;
    var el = document.getElementById('maestro-context-loaded-banner');
    if (!state.contextId) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'maestro-context-loaded-banner';
      el.className = 'maestro-context-loaded-banner';
      el.setAttribute('role', 'status');
      el.style.cssText = 'margin-top:8px;padding:8px 10px;border-radius:6px;background:#e8f5e9;color:#1b5e20;font-size:13px;font-weight:600;';
      row.appendChild(el);
    }
    var n = typeof nParticipants === 'number' ? nParticipants : participantCountFromData(state.lastPreview);
    el.textContent = contextLoadedLabel(n);
    el.hidden = false;
  }

  function markContextUsed() {
    try {
      if (w.localStorage) w.localStorage.setItem(CONTEXT_USED_KEY, '1');
    } catch (e) { /* ignore */ }
    var badge = document.querySelector('#maestro-context-option-row .maestro-new-badge');
    if (badge && badge.parentNode) badge.parentNode.removeChild(badge);
  }

  function showNewBadge() {
    return Date.now() < NEW_BADGE_UNTIL_MS && !hasUsedContext();
  }

  function tooltipText() {
    if (state.locked) {
      return 'Disponible dès Pro (1 document). Jusqu’à 5 en Business. L’aperçu est indicatif ; une convocation avec liste de présences garantit les participants.';
    }
    if (state.edition === 'pro') {
      return '1 document (' + FORMATS_LABEL + ', 10 Mo). L’aperçu est indicatif ; seule une convocation avec liste de présences garantit les participants. Jusqu’à 5 documents en Business.';
    }
    return 'Ajoutez jusqu’à 5 documents (' + FORMATS_LABEL + ', 10 Mo chacun). L’aperçu est indicatif ; une convocation avec liste de présences garantit les participants.';
  }

  function helpText() {
    if (state.edition === 'pro') {
      return FORMATS_LABEL + '. 1 document (10 Mo max). Aperçu indicatif.';
    }
    return FORMATS_LABEL + '. Jusqu’à 5 documents (10 Mo chacun). Tous sont analysés ensemble.';
  }

  function toggleLabel() {
    if (state.locked) return 'Joindre des documents';
    if (state.edition === 'pro') return 'Joindre un document';
    return 'Joindre des documents';
  }

  function toggleSubLabel() {
    if (state.locked) return 'Nouveau — dès l’offre Pro';
    if (state.edition === 'pro') return 'ODJ / brief → CR plus fiable · 1 document';
    return 'ODJ / brief → CR plus fiable · jusqu’à 5 docs';
  }

  /** Free → Pro ; Pro (limite 1 doc) → Business */
  function showUpgrade(reason, minPlan) {
    var plan = minPlan === 'ent' ? 'ent' : 'pro';
    var msg = reason || (plan === 'ent'
      ? 'Jusqu’à 5 documents de contexte en Business.'
      : 'Joignez un ODJ ou un brief pour un compte rendu plus fiable — dès Pro.');
    if (w.AgiloFreeUpgrade && typeof w.AgiloFreeUpgrade.show === 'function') {
      w.AgiloFreeUpgrade.show({ minPlan: plan, reason: msg, source: 'maestro_docs' });
      return;
    }
    if (w.AgiloGate && typeof w.AgiloGate.showUpgrade === 'function') {
      w.AgiloGate.showUpgrade(plan, msg);
      return;
    }
    if (typeof document === 'undefined') {
      alert(msg);
      return;
    }
    var prev = document.getElementById('agilo-free-upgrade-modal');
    if (prev) prev.remove();
    var overlay = document.createElement('div');
    overlay.id = 'agilo-free-upgrade-modal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)';
    var panel = document.createElement('div');
    panel.style.cssText = 'background:#fff;border-radius:16px;padding:2rem;width:min(460px,92vw);text-align:center;font-family:inherit';
    var title = plan === 'ent' ? 'Passez en Business…' : 'Passez en Pro…';
    var priceId = plan === 'ent' ? 'prc_business-1-seat-aj1780sye' : 'prc_pro-qn9f07eb';
    var btnLabel = plan === 'ent'
      ? 'Passer en Business (100% français)'
      : 'Passer en Pro — 7 jours gratuits';
    var href = plan === 'ent' ? '/auth/sign-up-ent' : '/auth/sign-up-pro';
    panel.innerHTML = '<h3 style="margin:0 0 .6rem;font-size:1.1rem">' + title + '</h3>'
      + '<p style="margin:0 0 1.2rem;color:#525252;font-size:.88rem">' + String(msg).replace(/</g, '&lt;') + '</p>';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-ms-price:update', priceId);
    btn.style.cssText = 'width:100%;padding:.75rem;background:#174a96;color:#fff;border:none;border-radius:10px;font-weight:600;cursor:pointer';
    btn.textContent = btnLabel;
    btn.onclick = function () {
      overlay.remove();
      var sel = plan === 'ent'
        ? '.ms-upgrade-business, [data-ms-price\\:update^="prc_business-"]'
        : '.ms-upgrade-pro, [data-ms-price\\:update^="prc_pro-"]';
      var existing = document.querySelector(sel);
      if (existing && existing !== btn) { existing.click(); return; }
      w.location.href = href;
    };
    var later = document.createElement('button');
    later.type = 'button';
    later.style.cssText = 'display:block;margin:.8rem auto 0;background:none;border:none;color:#888;text-decoration:underline;cursor:pointer';
    later.textContent = 'Plus tard';
    later.onclick = function () { overlay.remove(); };
    panel.appendChild(btn);
    panel.appendChild(later);
    overlay.appendChild(panel);
    overlay.addEventListener('click', function (e) { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function showUpgradeBusiness(reason) {
    showUpgrade(reason, 'ent');
  }

  function showUpgradePro(reason) {
    showUpgrade(reason, 'pro');
  }

  function readPref() {
    try {
      var v = w.localStorage && w.localStorage.getItem(prefKey());
      if (v === '1' || v === 'true') return true;
      if (v === '0' || v === 'false') return false;
    } catch (e) { /* private mode */ }
    // Business : défaut ON si aucune préférence (ne pas écraser OFF explicite)
    if (state.edition === 'ent' && !state.locked) return true;
    return false;
  }

  function writePref(on) {
    try {
      if (w.localStorage) w.localStorage.setItem(prefKey(), on ? '1' : '0');
    } catch (e) { /* ignore */ }
  }

  function $(id) { return document.getElementById(id); }

  function resolveMemberEmail() {
    var el = document.querySelector('input[name="memberEmail"]') ||
      document.getElementById('memberEmail') ||
      document.querySelector('[data-ms-member="email"]');
    if (el) {
      var v = (el.value || el.getAttribute('src') || el.getAttribute('data-src') ||
        el.textContent || '').trim();
      if (v) return v;
    }
    if (w.memberEmail && String(w.memberEmail).trim()) return String(w.memberEmail).trim();
    try {
      var stored = w.localStorage && w.localStorage.getItem('agilo:username');
      if (stored && String(stored).trim()) return String(stored).trim();
    } catch (e2) { /* ignore */ }
    return '';
  }

  function ensureTokenForEmail(email, forceRefresh) {
    if (typeof w.ensureValidToken === 'function') {
      return Promise.resolve(w.ensureValidToken(email, !!forceRefresh)).then(function (ok) {
        return !!(ok && w.globalToken);
      });
    }
    return Promise.resolve(!!w.globalToken);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function displayFileName(name) {
    var n = String(name || '');
    if (!/Ã.|Â./.test(n)) return n;
    try {
      var bytes = new Uint8Array(n.length);
      for (var i = 0; i < n.length; i++) bytes[i] = n.charCodeAt(i) & 0xff;
      var fixed = new TextDecoder('utf-8').decode(bytes);
      if (fixed && fixed.indexOf('\ufffd') === -1) return fixed;
    } catch (e1) { /* ignore */ }
    try {
      return decodeURIComponent(escape(n));
    } catch (e2) { /* keep */ }
    return n;
  }

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') + ' Mo';
    return Math.round(bytes / 1024) + ' Ko';
  }

  function totalBytes() {
    return docs.reduce(function (s, d) { return s + (d.file.size || 0); }, 0);
  }

  function syncDropMode() {
    var drop = $('maestro-context-drop');
    var label = $('maestro-context-drop-label');
    if (!drop || !label) return;
    if (docs.length) {
      drop.classList.add('has-file', 'is-compact');
      label.innerHTML = LABEL_COMPACT;
    } else {
      drop.classList.remove('has-file', 'is-compact');
      label.innerHTML = LABEL_EMPTY;
    }
  }

  function syncBlockWidth() {
    var block = $('maestro-context-block');
    var slot = $('maestro-context-slot');
    var row = $('maestro-context-option-row');
    if (!block || block.hidden || !slot) return;

    slot.style.width = '0';
    slot.style.maxWidth = '0';
    slot.style.minWidth = '0';
    slot.style.overflow = 'visible';
    slot.style.marginLeft = '0';
    slot.style.marginRight = '0';

    var pond = document.querySelector('.uploader .filepond--root') ||
      document.querySelector('.uploader');
    var wPx = pond ? pond.getBoundingClientRect().width : 0;
    if (wPx < 40) wPx = Math.min(640, (w.innerWidth || 800) - 32);
    wPx = Math.round(wPx);

    block.style.width = wPx + 'px';
    block.style.maxWidth = 'calc(100vw - 2rem)';
    block.style.position = 'relative';
    block.style.left = '0';
    block.style.right = 'auto';
    block.style.transform = 'none';
    block.style.marginRight = '0';

    var anchor = (row && row.parentElement) || slot.parentElement;
    if (!anchor) {
      block.style.marginLeft = '0';
      return;
    }
    var anchorRect = anchor.getBoundingClientRect();
    var slotRect = slot.getBoundingClientRect();
    var centerX = anchorRect.left + anchorRect.width / 2;
    var targetLeft = centerX - wPx / 2;
    block.style.marginLeft = Math.round(targetLeft - slotRect.left) + 'px';
  }

  function forceSummaryOn() {
    var toggle = $('toggle-summary');
    if (toggle && !toggle.checked) {
      toggle.checked = true;
      try { toggle.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) { /* ignore */ }
    }
  }

  function validateFile(file) {
    if (!file) return 'Aucun fichier.';
    if (state.locked || !state.maxDocs) return 'Documents de contexte — offre Business.';
    if (file.size > state.maxBytes) return 'Fichier trop volumineux (max 10 Mo).';
    if (!ACCEPT_EXT.test(file.name || '')) return 'Formats acceptés : ' + FORMATS_LABEL + '.';
    return null;
  }

  function mapMaestroError(data) {
    var code = (data && (data.errorMessage || data.error || data.code)) || '';
    code = String(code);
    if (code.indexOf('ocr') !== -1 && state.edition === 'pro') {
      return 'OCR PDF scanné — disponible avec l’offre Business. Essayez un DOCX/TXT ou un PDF texte.';
    }
    if (ERROR_MAP[code]) return ERROR_MAP[code];
    for (var key in ERROR_MAP) {
      if (code.indexOf(key) !== -1) return ERROR_MAP[key];
    }
    return (data && (data.userErrorMessage || data.message)) ||
      'Analyse impossible — réessayez ou retirez un document.';
  }

  function renderChips(list, label, maxShow, nameKey) {
    if (!list || !list.length) return '';
    var max = typeof maxShow === 'number' ? maxShow : 8;
    var shown = list.slice(0, max);
    var rest = list.length - shown.length;
    var chips = shown.map(function (t) {
      var labelText;
      if (typeof t === 'string') labelText = t;
      else if (t && nameKey && t[nameKey]) labelText = t[nameKey];
      else labelText = (t && (t.canonicalName || t.name || t.nom || t.label)) || String(t);
      var full = String(labelText);
      return '<span class="maestro-chip" title="' + escapeHtml(full) + '">' + escapeHtml(full) + '</span>';
    }).join('');
    if (rest > 0) {
      chips += '<span class="maestro-chip maestro-chip-more">+' + rest + '</span>';
    }
    return '<div><strong>' + escapeHtml(label) + '</strong><div class="maestro-chips">' + chips + '</div></div>';
  }

  var TRASH_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
      '<path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ' +
        'd="M3.5 4.5h9M6.5 4.5V3.25a.75.75 0 0 1 .75-.75h1.5a.75.75 0 0 1 .75.75V4.5m1.5 0v8.25a.75.75 0 0 1-.75.75h-5.5a.75.75 0 0 1-.75-.75V4.5"/>' +
    '</svg>';

  function showPreviewHtml(html) {
    var preview = $('maestro-context-preview');
    if (!preview) return;
    if (!html) {
      preview.hidden = true;
      preview.innerHTML = '';
      return;
    }
    preview.innerHTML = html;
    preview.hidden = false;
  }

  /** Footer RGPD seulement après analyse OK (pas sous une erreur). */
  function syncRgpdVisibility() {
    var rgpd = document.querySelector('.maestro-context-rgpd');
    if (!rgpd) return;
    var show = !!(state.contextId);
    rgpd.hidden = !show;
    rgpd.style.display = show ? '' : 'none';
  }

  function badgeHtml(d) {
    if (d.status === 'loading') {
      return '<div class="maestro-badge is-loading">' +
        '<span class="maestro-spinner" aria-hidden="true"></span>' +
        '<span>' + escapeHtml(d.statusText || 'Analyse…') + '</span></div>';
    }
    var cls = 'maestro-badge';
    if (d.status === 'ok') cls += ' is-ok';
    else if (d.status === 'warn') cls += ' is-warn';
    else if (d.status === 'fail') cls += ' is-fail';
    else cls += ' is-queued';
    return '<div class="' + cls + '">' + escapeHtml(d.statusText || '') + '</div>';
  }

  function renderDocList() {
    var list = $('maestro-doc-list');
    if (!list) return;
    if (!docs.length) {
      list.hidden = true;
      list.innerHTML = '';
      syncDropMode();
      syncBlockWidth();
      return;
    }
    list.hidden = false;
    list.innerHTML = docs.map(function (d) {
      var shown = displayFileName(d.file.name);
      var actions =
        '<button type="button" class="maestro-doc-btn" data-maestro-action="replace" data-id="' + d.id + '">Remplacer</button>' +
        '<button type="button" class="maestro-doc-btn maestro-doc-btn--icon" data-maestro-action="remove" data-id="' + d.id + '" aria-label="Retirer">' +
          TRASH_SVG +
        '</button>';

      return (
        '<li class="maestro-doc-item" data-id="' + d.id + '">' +
          '<span class="maestro-doc-name" title="' + escapeHtml(shown) + '">' + escapeHtml(shown) + '</span>' +
          '<span class="maestro-doc-size">' + escapeHtml(formatSize(d.file.size)) + '</span>' +
          '<div class="maestro-doc-actions">' + actions + '</div>' +
          badgeHtml(d) +
        '</li>'
      );
    }).join('');
    syncDropMode();
    syncBlockWidth();
  }

  function setAllDocsStatus(status, text) {
    docs.forEach(function (d) {
      d.status = status;
      d.statusText = text || '';
    });
    renderDocList();
    syncSubmitGate();
  }

  function clearAllDocs() {
    docs = [];
    state.contextId = null;
    state.lastContextError = '';
    state.preAnalyzePromise = null;
    state.lastPreview = null;
    state.analyzeGen += 1;
    if (state.debounceTimer) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
    }
    var input = $('maestro-context-file');
    if (input) input.value = '';
    renderDocList();
    showPreviewHtml('');
    syncRgpdVisibility();
    syncContextLoadedBanner(0);
    syncSubmitGate();
  }

  function buildPreviewFromAnalysis(data) {
    var analysis = (data && data.analysis) || data || {};
    var parts = [];
    var rosterDetected = analysis.rosterDetected === true || data.rosterDetected === true;
    var participants = analysis.participants || data.participants || [];

    if (rosterDetected && participants.length) {
      parts.push(renderChips(participants, 'Participants', 8, 'canonicalName'));
    } else if (participants.length && state.edition === 'ent') {
      parts.push(renderChips(participants, 'Participants', 8, 'canonicalName'));
    } else {
      parts.push(
        '<div class="maestro-preview-note">' +
          '<strong>Contexte</strong>' +
          '<p class="text-color-grey" style="margin:.25rem 0 0;font-size:.75rem">' +
            'Contexte métier pris en compte (pas de liste de présences).' +
          '</p></div>'
      );
    }

    var agenda = analysis.agendaItems || data.agendaItems || [];
    if (agenda.length) parts.push(renderChips(agenda, 'Ordre du jour', 8));

    var terms = analysis.wordBoostCandidates || data.wordBoostCandidates ||
      data.terms || data.wordBoost || data.keywords || [];
    parts.push(renderChips(terms, 'Termes', 6));

    var hints = analysis.summaryHints || data.summaryHints || [];
    if (hints.length) {
      parts.push('<div><strong>Pistes CR</strong><p class="text-color-grey" style="margin:.25rem 0 0;font-size:.75rem">' +
        escapeHtml(hints.slice(0, 4).join(' · ')) + '</p></div>');
    }

    parts = parts.filter(Boolean);
    if (!parts.length) {
      showPreviewHtml('');
      return;
    }
    showPreviewHtml(
      '<details class="maestro-preview-details">' +
        '<summary>Aperçu. Les documents seront joints à l’envoi. <span class="maestro-beta-badge">bêta</span></summary>' +
        '<div class="maestro-preview-body">' + parts.join('') + '</div>' +
      '</details>'
    );
  }

  function isInvalidTokenError(data, res) {
    if (!data && res && res.status === 401) return true;
    var msg = String(
      (data && (data.errorMessage || data.userErrorMessage || data.message || data.error)) || ''
    ).toLowerCase();
    return msg.indexOf('invalid_token') !== -1 || msg.indexOf('invalid token') !== -1 ||
      msg.indexOf('error_invalid_token') !== -1;
  }

  function postPreAnalyzeAll(email, token) {
    var fd = new FormData();
    fd.append('username', email);
    fd.append('token', token);
    fd.append('edition', state.edition);
    docs.forEach(function (d) {
      fd.append('contextFile', d.file, d.file.name);
    });
    console.log('[MaestroContext] preAnalyze', {
      username: email,
      files: docs.length,
      edition: state.edition
    });
    return fetch(API_PREANALYZE, { method: 'POST', body: fd }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        return { res: res, data: data };
      });
    });
  }

  function runPreAnalyzeAll() {
    if (!docs.length) {
      state.contextId = null;
      state.preAnalyzePromise = null;
      showPreviewHtml('');
      syncSubmitGate();
      return Promise.resolve(null);
    }

    var gen = ++state.analyzeGen;
    var email = resolveMemberEmail();
    if (!email) {
      state.contextId = null;
      state.lastContextError = 'Email introuvable';
      setAllDocsStatus('warn', 'Email introuvable');
      return Promise.resolve(null);
    }

    setAllDocsStatus('loading', 'Analyse…');
    forceSummaryOn();

    var promise = ensureTokenForEmail(email, false).then(function (ok) {
      if (gen !== state.analyzeGen) return null;
      var token = w.globalToken;
      if (!ok || !token) {
        state.contextId = null;
        state.lastContextError = 'Connectez-vous pour analyser';
        setAllDocsStatus('warn', 'Connectez-vous pour analyser');
        return null;
      }

      function handleResult(result, canRetry) {
        if (gen !== state.analyzeGen) return null;
        var res = result.res;
        var data = result.data;

        if (canRetry && isInvalidTokenError(data, res)) {
          return ensureTokenForEmail(email, true).then(function (ok2) {
            var token2 = w.globalToken;
            if (!ok2 || !token2) {
              state.contextId = null;
              state.lastContextError = 'Session expirée';
              setAllDocsStatus('warn', 'Session expirée');
              return null;
            }
            return postPreAnalyzeAll(email, token2).then(function (r2) {
              return handleResult(r2, false);
            });
          });
        }

        if (!res.ok || !data || data.status !== 'OK') {
          var msg = mapMaestroError(data);
          state.contextId = null;
          state.lastContextError = msg;
          // Erreur une seule fois (ligne doc) — pas de doublon dans le preview
          setAllDocsStatus('warn', msg);
          showPreviewHtml('');
          syncRgpdVisibility();
          syncContextLoadedBanner(0);
          trackMaestroEvent('maestro_preanalyze_fail', {
            error_code: (data && (data.error || data.status)) || ('http_' + (res && res.status))
          });
          return null;
        }

        state.contextId = data.contextId || null;
        state.lastContextError = state.contextId ? '' : 'Analyse impossible — réessayez ou retirez un document.';
        state.lastPreview = data;
        var nPart = participantCountFromData(data);
        if (state.contextId) markContextUsed();
        setAllDocsStatus('ok', contextLoadedLabel(nPart));
        buildPreviewFromAnalysis(data);
        syncRgpdVisibility();
        syncContextLoadedBanner(nPart);
        if (state.contextId) {
          trackMaestroEvent('maestro_preanalyze_ok', { participantCount: nPart, docs: docs.length });
        } else {
          trackMaestroEvent('maestro_preanalyze_fail', { error_code: 'missing_contextId' });
        }
        return state.contextId;
      }

      return postPreAnalyzeAll(email, token).then(function (result) {
        return handleResult(result, true);
      }).catch(function () {
        if (gen !== state.analyzeGen) return null;
        setAllDocsStatus('warn', 'Réseau indisponible');
        state.contextId = null;
        state.lastContextError = 'Réseau indisponible';
        showPreviewHtml('');
        syncRgpdVisibility();
        syncContextLoadedBanner(0);
        trackMaestroEvent('maestro_preanalyze_fail', { error_code: 'network' });
        return null;
      });
    });

    state.preAnalyzePromise = promise;
    return promise;
  }

  /* analysisBlocksSubmit:start */
  function analysisBlocksSubmit(docs, debouncePending, contextTabActive) {
    if (!contextTabActive) return false;
    if (!docs || !docs.length) return false;
    if (debouncePending) return true;
    var i;
    for (i = 0; i < docs.length; i++) {
      if (docs[i] && docs[i].status === 'loading') return true;
    }
    return false;
  }
  /* analysisBlocksSubmit:end */

  function isAnalysisPending() {
    return analysisBlocksSubmit(
      docs,
      !!state.debounceTimer,
      !!(state.enabled && !state.locked && isContextTabActive())
    );
  }

  function showAnalysisWait(btn) {
    var el = document.getElementById('maestro-analysis-wait');
    if (!el) {
      el = document.createElement('p');
      el.id = 'maestro-analysis-wait';
      el.setAttribute('role', 'status');
      el.style.cssText = 'margin:8px 0 0;font-size:13px;font-weight:600;color:#9a3412;';
      if (btn && btn.parentNode) btn.parentNode.insertBefore(el, btn.nextSibling);
    }
    el.textContent = ANALYSIS_WAIT_MSG;
    el.hidden = false;
  }

  function syncSubmitGate() {
    var btn = document.getElementById('submit-button');
    var pending = isAnalysisPending();
    var msg = document.getElementById('maestro-analysis-wait');
    if (pending) {
      if (!btn) return;
      btn.disabled = true;
      btn.setAttribute('data-maestro-hold', '1');
      showAnalysisWait(btn);
      return;
    }
    if (msg) msg.hidden = true;
    if (!btn || btn.getAttribute('data-maestro-hold') !== '1') return;
    btn.removeAttribute('data-maestro-hold');
    if (btn.form && btn.form.dataset.sending === '1') {
      btn.disabled = true;
      return;
    }
    btn.disabled = btn.getAttribute('data-pond-ready') === '0';
  }

  function bindSubmitGate() {
    var btn = document.getElementById('submit-button');
    var form = btn && btn.form;
    if (!form || form.getAttribute('data-maestro-gate') === '1') return;
    form.setAttribute('data-maestro-gate', '1');
    form.addEventListener('submit', function (e) {
      if (!isAnalysisPending()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      syncSubmitGate();
    }, true);
  }

  function schedulePreAnalyze() {
    state.contextId = null;
    syncRgpdVisibility();
    syncContextLoadedBanner(0);
    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = null;
    if (!docs.length) {
      showPreviewHtml('');
      syncRgpdVisibility();
      syncSubmitGate();
      return;
    }
    setAllDocsStatus('loading', 'Analyse…');
    state.debounceTimer = setTimeout(function () {
      state.debounceTimer = null;
      runPreAnalyzeAll();
    }, DEBOUNCE_MS);
    syncSubmitGate();
  }

  function addFiles(fileList) {
    var arr = Array.prototype.slice.call(fileList || []);
    if (!arr.length) return;
    if (state.locked) {
      showUpgradePro('Joignez un ODJ ou un brief pour un compte rendu plus fiable — dès Pro.');
      return;
    }

    var errors = [];
    var upgradeHint = '';
    arr.forEach(function (file) {
      var err = validateFile(file);
      if (err) {
        errors.push(displayFileName(file.name) + ' : ' + err);
        return;
      }
      if (docs.length >= state.maxDocs) {
        if (state.edition === 'pro') {
          upgradeHint = '1 document max — offre Pro. <button type="button" class="maestro-upgrade-hint" data-maestro-upgrade="ent">Jusqu’à 5 documents — passez à Business</button>';
        } else {
          errors.push('Maximum ' + state.maxDocs + ' documents.');
        }
        return;
      }
      if (totalBytes() + file.size > state.maxTotalBytes) {
        errors.push('Total supérieur à 50 Mo.');
        return;
      }
      docs.push({
        id: 'd' + (++uidSeq),
        file: file,
        status: 'loading',
        statusText: 'Analyse…'
      });
    });

    renderDocList();
    if (upgradeHint) {
      showPreviewHtml('<p class="maestro-preview-fail">' + upgradeHint + '</p>');
    } else if (errors.length) {
      showPreviewHtml('<p class="maestro-preview-fail">' + escapeHtml(errors.join(' · ')) + '</p>');
    }
    if (docs.length) schedulePreAnalyze();
  }

  function removeDoc(id) {
    docs = docs.filter(function (d) { return d.id !== id; });
    renderDocList();
    if (!docs.length) {
      clearAllDocs();
      return;
    }
    schedulePreAnalyze();
  }

  function clearReplaceMode() {
    replaceTargetId = null;
    var input = $('maestro-context-file');
    if (input) input.multiple = replacePrevMultiple;
  }

  function applyReplaceFile(file) {
    var id = replaceTargetId;
    clearReplaceMode();
    if (!id || !file) return;
    var idx = -1;
    for (var i = 0; i < docs.length; i++) {
      if (docs[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return;
    var err = validateFile(file);
    if (err) {
      showPreviewHtml('<p class="maestro-preview-fail">' + escapeHtml(err) + '</p>');
      return;
    }
    var restSize = 0;
    for (var j = 0; j < docs.length; j++) {
      if (j !== idx) restSize += docs[j].file.size || 0;
    }
    if (restSize + file.size > state.maxTotalBytes) {
      showPreviewHtml('<p class="maestro-preview-fail">Total supérieur à 50 Mo.</p>');
      return;
    }
    docs[idx] = { id: 'd' + (++uidSeq), file: file, status: 'loading', statusText: 'Analyse…' };
    renderDocList();
    schedulePreAnalyze();
  }

  function replaceDoc(id) {
    var input = $('maestro-context-file');
    if (!input || !id) return;
    var idx = -1;
    for (var i = 0; i < docs.length; i++) {
      if (docs[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return;
    input.value = '';
    replacePrevMultiple = !!input.multiple;
    replaceTargetId = id;
    input.multiple = false;
    input.click();
  }

  function waitPreAnalyze() {
    if (state.debounceTimer) {
      clearTimeout(state.debounceTimer);
      state.debounceTimer = null;
      return runPreAnalyzeAll();
    }
    if (!state.preAnalyzePromise) {
      if (docs.length && !state.contextId) return runPreAnalyzeAll();
      return Promise.resolve(state.contextId);
    }
    return state.preAnalyzePromise.then(function (id) { return id; }, function () { return null; });
  }

  function hasActiveContext() {
    return !!(state.enabled && !state.locked && docs.length > 0);
  }

  function decideContextSend(contextId, files) {
    if (contextId) return { mode: 'contextId' };
    var list = [];
    var source = files || [];
    for (var i = 0; i < source.length; i++) {
      if (source[i]) list.push(source[i]);
    }
    if (!list.length) return { mode: 'hold' };
    return { mode: 'files', count: list.length };
  }

  function sameNameSet(expected, stored) {
    function norm(s) { return String(s || '').trim().toLowerCase(); }
    var a = (expected || []).map(norm).filter(Boolean).sort();
    var b = (stored || []).map(norm).filter(Boolean).sort();
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function documentNamesFromContext(data) {
    var analysis = (data && data.analysis) || {};
    var list = analysis.documents || [];
    if (!Array.isArray(list)) return [];
    return list.map(function (d) {
      if (!d) return '';
      if (typeof d === 'string') return d.trim();
      return String(d.filename || d.fileName || d.name || '').trim();
    }).filter(Boolean);
  }

  function chosenFiles() {
    var files = [];
    for (var i = 0; i < docs.length; i++) {
      if (docs[i] && docs[i].file instanceof File) files.push(docs[i].file);
    }
    return files;
  }

  function stampExpected(files) {
    state.pendingNames = (files || []).map(function (file) {
      return file && file.name ? file.name : '';
    }).filter(Boolean);
  }

  function prepareContextFields(fd) {
    forceSummaryOn();
    try { fd.delete('doSummary'); } catch (e) { /* ignore */ }
    fd.append('doSummary', 'true');
    try { fd.delete('contextFile'); } catch (e1) { /* ignore */ }
    try { fd.delete('contextId'); } catch (e2) { /* ignore */ }
  }

  function holdSend(message) {
    trackMaestroEvent('maestro_context_mismatch', {
      reason: 'files_missing',
      expected: docs.length,
      stored: 0
    });
    return { maestroHold: true, message: message };
  }

  function applyContextId(fd) {
    prepareContextFields(fd);
    fd.append('contextId', state.contextId);
    stampExpected(chosenFiles());
    markContextUsed();
    trackMaestroEvent('maestro_upload_with_context', {
      participantCount: participantCountFromData(state.lastPreview),
      docs: state.pendingNames.length
    });
    return fd;
  }

  function applyAllFiles(fd) {
    var files = chosenFiles();
    if (decideContextSend(null, files).mode === 'hold') {
      return holdSend('Les documents ne sont plus disponibles. L’envoi n’a pas démarré. Choisissez-les à nouveau.');
    }
    prepareContextFields(fd);
    files.forEach(function (file) {
      fd.append('contextFile', file, file.name);
    });
    stampExpected(files);
    markContextUsed();
    trackMaestroEvent('maestro_upload_without_context', {
      reason: 'preanalyze_fallback_all',
      docs: files.length
    });
    return fd;
  }

  function attachReadyContext(fd) {
    if (decideContextSend(state.contextId, chosenFiles()).mode === 'contextId') return applyContextId(fd);
    return applyAllFiles(fd);
  }

  /** Fichier : identifiant seul, sinon tous les documents. Jamais les deux. */
  function enrichFormData(fd) {
    if (!hasActiveContext()) {
      state.pendingNames = [];
      return Promise.resolve(fd);
    }
    return waitPreAnalyze().then(function () {
      if (state.contextId) return attachReadyContext(fd);
      return runPreAnalyzeAll().then(function () {
        return attachReadyContext(fd);
      });
    });
  }

  function readyContextResult() {
    stampExpected(chosenFiles());
    markContextUsed();
    trackMaestroEvent('maestro_upload_with_context', {
      participantCount: participantCountFromData(state.lastPreview),
      docs: state.pendingNames.length
    });
    return { ok: true, active: true, contextId: state.contextId, message: '' };
  }

  /** YouTube : identifiant seul. Sans identifiant, l’envoi ne part pas. */
  function prepareUploadContext() {
    if (!hasActiveContext()) {
      state.pendingNames = [];
      return Promise.resolve({ ok: true, active: false, contextId: null, message: '' });
    }
    return waitPreAnalyze().then(function () {
      if (state.contextId) return readyContextResult();
      return runPreAnalyzeAll().then(function () {
        if (state.contextId) return readyContextResult();
        trackMaestroEvent('maestro_upload_without_context', { reason: 'preanalyze_failed' });
        return {
          ok: false,
          active: true,
          contextId: null,
          message: state.lastContextError || 'Analyse impossible. Réessayez ou retirez un document.'
        };
      });
    });
  }

  function mismatchMessage(storedCount, expectedCount) {
    var storedLabel = storedCount + ' document' + (storedCount > 1 ? 's' : '') + ' joint' + (storedCount > 1 ? 's' : '');
    var expectedLabel = expectedCount + ' choisi' + (expectedCount > 1 ? 's' : '');
    return storedLabel + ' sur ' + expectedLabel + '. L’enregistrement est créé, les pièces ne correspondent pas.';
  }

  function frenchError(code) {
    var text = String(code || '');
    if (!text) return '';
    if (ERROR_MAP[text]) return ERROR_MAP[text];
    for (var key in ERROR_MAP) {
      if (Object.prototype.hasOwnProperty.call(ERROR_MAP, key) && text.indexOf(key) !== -1) return ERROR_MAP[key];
    }
    return '';
  }

  function confirmStoredDocuments(jobId) {
    var expected = (state.pendingNames || []).slice();
    if (!expected.length) return Promise.resolve({ ok: true, skipped: true });
    var email = resolveMemberEmail();
    var unchecked = {
      ok: false,
      unchecked: true,
      message: 'Vérification impossible. L’enregistrement est créé, les documents n’ont pas pu être confirmés.'
    };
    return ensureTokenForEmail(email, false).then(function (ok) {
      if (!ok || !w.globalToken || !email || !jobId) return unchecked;
      var body = new URLSearchParams();
      body.set('username', email);
      body.set('token', w.globalToken);
      body.set('jobId', String(jobId));
      body.set('edition', state.edition || 'ent');
      return fetch(API_GET_CONTEXT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      }).then(function (res) {
        return res.json().catch(function () { return null; }).then(function (data) {
          var stored = documentNamesFromContext(data);
          if (!res.ok || !data || data.status !== 'OK' || !sameNameSet(expected, stored)) {
            trackMaestroEvent('maestro_context_mismatch', { expected: expected.length, stored: stored.length });
            return { ok: false, mismatch: true, message: mismatchMessage(stored.length, expected.length) };
          }
          var n = stored.length;
          return { ok: true, joined: true, message: n + ' document' + (n > 1 ? 's' : '') + ' joint' + (n > 1 ? 's' : '') + '.' };
        });
      }).catch(function () { return unchecked; });
    }).catch(function () { return unchecked; });
  }

  function panelIsShown(panel) {
    if (!panel) return false;
    if (panel.hidden) return false;
    if (panel.classList.contains('is-hidden')) return false;
    var style = w.getComputedStyle ? w.getComputedStyle(panel) : null;
    if (style && style.display === 'none') return false;
    return true;
  }

  function isContextTabActive() {
    var active = document.querySelector('.source-tab.active');
    var tab = active ? active.getAttribute('data-tab') : '';
    if (tab === 'file' || tab === 'youtube') return true;
    if (tab === 'dictee' || tab === 'dictation') return false;
    var filePanel = $('panel-file');
    var youtubePanel = $('panel-youtube');
    if (!filePanel && !youtubePanel) return true;
    return panelIsShown(filePanel) || panelIsShown(youtubePanel);
  }

  function setToggleChecked(on, persist) {
    if (state.locked) on = false;
    state.enabled = !!on;
    var input = $('toggle-maestro-context');
    var visual = document.querySelector('[data-visual-for="toggle-maestro-context"] .checkbox_toggle') ||
      document.querySelector('#maestro-context-option-row .checkbox_toggle');
    if (input) input.checked = !!on;
    if (visual) {
      if (on) visual.classList.add('w--redirected-checked');
      else visual.classList.remove('w--redirected-checked');
    }
    var row = $('maestro-context-option-row');
    if (row) {
      row.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (state.locked) row.classList.add('is-disabled');
      else row.classList.remove('is-disabled');
    }

    var block = $('maestro-context-block');
    var slot = $('maestro-context-slot');
    if (block) {
      block.hidden = !(on && isContextTabActive() && !state.locked);
      if (slot) slot.hidden = block.hidden;
      if (on && !state.locked) {
        syncBlockWidth();
        if (w.requestAnimationFrame) {
          w.requestAnimationFrame(function () {
            syncBlockWidth();
            w.requestAnimationFrame(syncBlockWidth);
          });
        }
        setTimeout(syncBlockWidth, 50);
        setTimeout(syncBlockWidth, 250);
      }
    }
    if (!on) clearAllDocs();
    if (persist !== false && !state.locked) writePref(!!on);
  }

  function findOptionsInsertPoint() {
    var select = $('default-template-select');
    if (select) {
      var wrap = select.closest('.wrapper-pro') || select.closest('.options-wrapper') || select.parentElement;
      if (wrap) return wrap;
    }
    return document.querySelector('.options-wrapper .text-align-left._0-25-rem_gap') ||
      document.querySelector('.options-wrapper .text-align-left') ||
      document.querySelector('.options-wrapper');
  }

  function injectToggleRow() {
    if ($('toggle-maestro-context') || $('maestro-context-option-row')) {
      return $('maestro-context-option-row') || $('toggle-maestro-context').closest('.checkbox-component');
    }
    var insertBefore = findOptionsInsertPoint();
    if (!insertBefore) {
      console.warn('[MaestroContext] .options-wrapper introuvable');
      return null;
    }

    var tip = tooltipText();
    var sub = toggleSubLabel();
    var newBadge = showNewBadge()
      ? ' <span class="maestro-new-badge">Nouveau</span>'
      : '';
    var row = document.createElement('div');
    row.className = 'checkbox-component' + (state.locked ? ' is-disabled' : '');
    row.id = 'maestro-context-option-row';
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-pressed', 'false');
    row.setAttribute('aria-label', toggleLabel());
    if (state.locked) row.setAttribute('aria-disabled', 'true');
    row.innerHTML =
      '<label data-visual-for="toggle-maestro-context" class="w-checkbox checkbox-field">' +
        '<div class="w-checkbox-input w-checkbox-input--inputType-custom checkbox_toggle"></div>' +
        '<input type="checkbox" id="toggle-maestro-context" name="toggle-maestro-context" ' +
          'data-option-type="maestroContext" data-name="toggle-maestro-context" ' +
          (state.locked ? 'disabled ' : '') +
          'style="opacity:0;position:absolute;z-index:-1">' +
        '<span class="checkbox-label w-form-label" for="toggle-maestro-context">Off/ On</span>' +
      '</label>' +
      '<div class="text-size-small text-color-grey maestro-toggle-copy">' +
        '<span class="maestro-toggle-label">' + escapeHtml(toggleLabel()) + '</span>' +
        newBadge +
        (sub ? ' <span class="maestro-tier-badge">' + escapeHtml(sub) + '</span>' : '') +
        '<span class="maestro-tip-wrap">' +
          '<button type="button" class="maestro-tip" aria-label="' + escapeHtml(tip) + '" ' +
            'aria-describedby="maestro-tip-bubble">?</button>' +
          '<span id="maestro-tip-bubble" class="maestro-tip-bubble" role="tooltip">' +
            escapeHtml(tip) +
          '</span>' +
        '</span>' +
      '</div>';

    insertBefore.parentNode.insertBefore(row, insertBefore);
    return row;
  }

  function placeBlockInSlot() {
    var block = $('maestro-context-block');
    var insertBefore = findOptionsInsertPoint();
    if (!block) return null;

    var slot = $('maestro-context-slot');
    if (!slot) {
      slot = document.createElement('div');
      slot.id = 'maestro-context-slot';
      if (insertBefore && insertBefore.parentNode) {
        insertBefore.parentNode.insertBefore(slot, insertBefore);
      } else if (block.parentNode) {
        block.parentNode.insertBefore(slot, block);
      }
    } else if (insertBefore && insertBefore.parentNode) {
      insertBefore.parentNode.insertBefore(slot, insertBefore);
    }

    if (block.parentNode !== slot) slot.appendChild(block);
    return slot;
  }

  function bindTip(row) {
    if (!row) return;
    var wrap = row.querySelector('.maestro-tip-wrap');
    var tip = row.querySelector('.maestro-tip');
    if (!wrap || !tip) return;
    tip.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      wrap.classList.toggle('is-open');
    });
    document.addEventListener('click', function (e) {
      if (!wrap.classList.contains('is-open')) return;
      if (wrap.contains(e.target)) return;
      wrap.classList.remove('is-open');
    });
  }

  function bindToggleRow(row) {
    if (!row) return;
    function toggle() {
      if (state.locked) {
        showUpgradePro('Joignez un ODJ ou un brief pour un compte rendu plus fiable — dès Pro.');
        return;
      }
      setToggleChecked(!state.enabled, true);
    }
    row.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.maestro-tip-wrap')) return;
      if (e.target && e.target.closest && e.target.closest('[data-maestro-upgrade]')) return;
      e.preventDefault();
      toggle();
    });
    row.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target && e.target.closest && e.target.closest('.maestro-tip')) return;
        e.preventDefault();
        toggle();
      }
    });
  }

  function syncVisibility() {
    var block = $('maestro-context-block');
    var slot = $('maestro-context-slot');
    var row = $('maestro-context-option-row');
    if (row) row.style.display = isContextTabActive() ? '' : 'none';
    if (!block) return;
    var show = state.enabled && !state.locked && isContextTabActive();
    block.hidden = !show;
    if (slot) slot.hidden = !show;
    if (show) syncBlockWidth();
    syncSubmitGate();
  }

  function bindUi() {
    applyTier(tierLimits(resolveEdition()));

    var block = $('maestro-context-block');
    var input = $('maestro-context-file');
    if (!block || !input) {
      w.AgiloMaestroContext = {
        enrichFormData: function (fd) { return Promise.resolve(fd); },
        hasActiveContext: function () { return false; },
        isAnalysisPending: function () { return false; },
        prepareUploadContext: function () {
          return Promise.resolve({ ok: true, active: false, contextId: null, message: '' });
        },
        uploadAttachments: function () { return Promise.resolve({ ok: true, skipped: true }); },
        confirmStoredDocuments: function () { return Promise.resolve({ ok: true, skipped: true }); },
        frenchError: frenchError
      };
      return;
    }

    if (input.hasAttribute('name')) input.removeAttribute('name');
    input.multiple = state.maxDocs > 1;
    input.setAttribute('accept', ACCEPT_ATTR);

    var help = block.querySelector('.maestro-context-help');
    if (help) help.textContent = helpText();

    var rgpd = block.querySelector('.maestro-context-rgpd');
    if (!rgpd) {
      rgpd = document.createElement('p');
      rgpd.className = 'maestro-context-rgpd text-size-small text-color-grey';
      rgpd.textContent = 'Document traité pour enrichir votre compte rendu ; données nominatives possibles. Usage conforme à votre compte.';
      block.appendChild(rgpd);
    }
    syncRgpdVisibility();

    var row = injectToggleRow();
    placeBlockInSlot();
    if (row) {
      bindToggleRow(row);
      bindTip(row);
    }

    input.addEventListener('change', function () {
      if (replaceTargetId) {
        var file = input.files && input.files[0] ? input.files[0] : null;
        input.value = '';
        if (file) applyReplaceFile(file);
        else clearReplaceMode();
        return;
      }
      if (input.files && input.files.length) {
        addFiles(input.files);
        input.value = '';
      }
    });
    // Annulation du picker (Chrome) ou focus retour sans fichier
    input.addEventListener('cancel', function () {
      if (replaceTargetId) clearReplaceMode();
    });
    w.addEventListener('focus', function onWinFocus() {
      if (!replaceTargetId) return;
      setTimeout(function () {
        if (!replaceTargetId) return;
        var inp = $('maestro-context-file');
        if (inp && inp.files && inp.files.length) return;
        clearReplaceMode();
      }, 300);
    });

    var drop = $('maestro-context-drop');
    if (drop) {
      ['dragenter', 'dragover'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) {
          e.preventDefault();
          e.stopPropagation();
          drop.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        drop.addEventListener(ev, function (e) {
          e.preventDefault();
          e.stopPropagation();
          drop.classList.remove('is-dragover');
        });
      });
      drop.addEventListener('drop', function (e) {
        var files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length) addFiles(files);
      });
    }

    var list = $('maestro-doc-list');
    if (list) {
      list.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('[data-maestro-action]') : null;
        if (!btn) return;
        e.preventDefault();
        var action = btn.getAttribute('data-maestro-action');
        var id = btn.getAttribute('data-id');
        if (action === 'remove' && id) removeDoc(id);
        if (action === 'replace' && id) replaceDoc(id);
      });
    }

    document.addEventListener('click', function (e) {
      var up = e.target && e.target.closest ? e.target.closest('[data-maestro-upgrade]') : null;
      if (!up) return;
      e.preventDefault();
      var plan = up.getAttribute('data-maestro-upgrade') === 'ent' ? 'ent' : 'pro';
      showUpgrade(
        plan === 'ent'
          ? 'Jusqu’à 5 documents de contexte en Business.'
          : 'Joignez un ODJ ou un brief pour un compte rendu plus fiable — dès Pro.',
        plan
      );
    });

    document.querySelectorAll('.source-tab[data-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        setTimeout(syncVisibility, 0);
      });
    });

    w.addEventListener('resize', function () {
      if (state.enabled) syncBlockWidth();
    });

    bindSubmitGate();
    setToggleChecked(state.locked ? false : readPref(), false);
    syncVisibility();

    w.AgiloMaestroContext = {
      enrichFormData: enrichFormData,
      hasActiveContext: hasActiveContext,
      isAnalysisPending: isAnalysisPending,
      prepareUploadContext: prepareUploadContext,
      confirmStoredDocuments: confirmStoredDocuments,
      frenchError: frenchError,
      uploadAttachments: function () { return Promise.resolve({ ok: true, skipped: true }); },
      clear: function () { clearAllDocs(); },
      getState: function () {
        return {
          enabled: state.enabled,
          locked: state.locked,
          edition: state.edition,
          maxDocs: state.maxDocs,
          docsCount: docs.length,
          hasFile: docs.length > 0,
          contextId: state.contextId,
          prefKey: prefKey()
        };
      }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindUi);
  } else {
    bindUi();
  }
})(window);
