(() => {
  const isStaging = location.origin === "https://agilotext-test.webflow.io";
  const isProd = location.origin === "https://www.agilotext.com";
  if (!isStaging && !isProd) return;
  const apiOrigin = isStaging ? "https://apitest.agilotext.com" : "https://api.agilotext.com";
  const orgApiBase = apiOrigin + "/api/v1/organisation";
  const currentScript = document.currentScript;
  const assetsBase = (currentScript?.dataset?.orgAssetsBase || window.AGILO_ORG_ASSETS_BASE
    || (isStaging ? apiOrigin + "/org-recette" : location.origin + "/app/organisation")).replace(/\/$/, "");
  const consolePageUrl = currentScript?.dataset?.orgConsoleUrl || window.AGILO_ORG_CONSOLE_URL
    || (isStaging ? assetsBase + "/" : location.origin + "/app/organisation");
  const consoleOrigin = (consolePageUrl.match(/^https:\/\/[^/]+/) || [location.origin])[0];
  const businessDashboardPath = isStaging ? "/business-organisation-recette" : "/app/business/dashboard";
  const inviteKey = "agilo-organisation-invitation";
  const profile = /^\/app\/(free|premium|business)\/profile\/?$/.test(location.pathname);
  const dashboard = /^\/app\/(free|premium|business)\/dashboard\/?$/.test(location.pathname);
  const validInvitation = (value) => typeof value === "string" && /^[a-zA-Z0-9._-]{24,230}$/.test(value);
  let modal;

  function readInvitation() {
    const incoming = new URLSearchParams(location.hash.slice(1)).get("organisation");
    try {
      if (validInvitation(incoming)) {
        sessionStorage.setItem(inviteKey, JSON.stringify({value: incoming, until: Date.now() + 30 * 60000}));
        history.replaceState(history.state, "", location.pathname + location.search);
      }
      const pending = JSON.parse(sessionStorage.getItem(inviteKey));
      if (pending?.until > Date.now() && validInvitation(pending.value)) return pending.value;
      sessionStorage.removeItem(inviteKey);
    } catch {
      if (validInvitation(incoming)) return incoming;
    }
    return "";
  }

  async function memberstackSession() {
    // The existing Webflow SDK loads asynchronously on the account pages.
    for (let attempt = 0; attempt < 20; attempt++) {
      const bearer = window.$memberstackDom?.getMemberCookie?.();
      if (typeof bearer === "string" && bearer) return bearer;
      await new Promise(resolve => window.setTimeout(resolve, 250));
    }
  }

  function openOrganisation({invite = "", trigger, legacyTeam}) {
    if (modal?.open) return;
    let accepted = false;
    const dialog = document.createElement("dialog");
    dialog.className = "agilo-org-modal";
    dialog.setAttribute("aria-labelledby", "agilo-org-modal-title");
    const title = document.createElement("h2");
    title.className = "h1-small";
    title.id = "agilo-org-modal-title";
    title.textContent = invite ? "Votre invitation" : "Gestion de l’organisation";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "agilo-org-close";
    close.textContent = "Fermer";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 18 18");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    for (const [x1, x2] of [[14, 4], [4, 14]]) {
      const line = document.createElementNS(svg.namespaceURI, "line");
      line.setAttribute("x1", String(x1));
      line.setAttribute("x2", String(x2));
      line.setAttribute("y1", "4");
      line.setAttribute("y2", "14");
      svg.append(line);
    }
    close.append(svg);
    close.addEventListener("click", () => dialog.close());
    const header = document.createElement("header");
    header.className = "agilo-org-modal-header";
    const heading = document.createElement("div");
    heading.className = "agilo-org-modal-heading";
    const logoSrc = document.querySelector?.("img.nav_logo")?.getAttribute("src");
    if (logoSrc?.startsWith("https://cdn.prod.website-files.com/")) {
      const logo = document.createElement("img");
      logo.className = "agilo-org-modal-logo";
      logo.src = logoSrc;
      logo.alt = "Agilotext";
      heading.append(logo);
    }
    heading.append(title);
    header.append(heading, close);

    const status = document.createElement("p");
    status.className = "agilo-org-modal-status";
    status.setAttribute("role", "status");
    status.textContent = "Chargement…";
    const frame = document.createElement("iframe");
    frame.title = invite ? "Invitation Agilotext" : "Console de gestion de l’organisation";
    frame.className = "agilo-org-modal-frame";
    frame.referrerPolicy = "no-referrer";
    frame.hidden = true;

    function unavailable(message) {
      frame.hidden = true;
      status.hidden = false;
      status.textContent = message;
    }

    function restoreLegacyEntry() {
      if (trigger) trigger.closest(".agilo-org-entry").hidden = true;
      if (legacyTeam) legacyTeam.hidden = false;
    }

    async function onMessage(event) {
      if (event.origin !== consoleOrigin || event.source !== frame.contentWindow ||
          event.data?.source !== "agilotext-organisation") return;
      if (!dialog.open) return;
      if (event.data.type === "ready") {
        const bearer = await memberstackSession();
        if (!dialog.open) return;
        if (!bearer) {
          unavailable("Votre session a expiré. Connectez-vous à nouveau.");
          return;
        }
        frame.contentWindow.postMessage({source: "agilotext-dashboard", type: "session", bearer}, consoleOrigin);
      } else if (event.data.type === "access") {
        if (accepted || (invite ? event.data.invitation : event.data.admin)) {
          window.clearTimeout(loadTimeout);
          status.hidden = true;
          frame.hidden = false;
        } else {
          window.clearTimeout(loadTimeout);
          if (event.data.admin === false) restoreLegacyEntry();
          unavailable(invite ? "Invitation indisponible. Rouvrez le lien reçu pour réessayer."
            : "Accès à l’organisation indisponible. Vérifiez votre session et vos droits.");
        }
      } else if (event.data.type === "problem") {
        window.clearTimeout(loadTimeout);
        if ([401, 403].includes(event.data.status)) restoreLegacyEntry();
        if (!accepted) {
          unavailable(event.data.status === 401 ? "Votre session a expiré. Connectez-vous à nouveau."
            : "La console est momentanément indisponible. Fermez et réessayez.");
        }
      } else if (event.data.type === "accepted" && invite) {
        accepted = true;
        window.clearTimeout(loadTimeout);
        status.hidden = true;
        frame.hidden = false;
        try { sessionStorage.removeItem(inviteKey); } catch {}
        title.textContent = "Votre accès Agilotext";
      } else if (event.data.type === "close") {
        dialog.close();
      }
    }

    window.addEventListener("message", onMessage);
    const loadTimeout = window.setTimeout(() => unavailable("Chargement indisponible. Fermez et réessayez."), 22000);
    dialog.addEventListener("close", () => {
      window.clearTimeout(loadTimeout);
      window.removeEventListener("message", onMessage);
      dialog.remove();
      modal = undefined;
      if (trigger?.isConnected && !trigger.closest(".agilo-org-entry").hidden) trigger.focus();
    }, {once: true});
    dialog.append(header, status, frame);
    document.body.append(dialog);
    modal = dialog;
    dialog.showModal();
    close.focus();
    const sep = consolePageUrl.includes("?") ? "&" : "?";
    frame.src = consolePageUrl + sep + "source=dashboard&mode=" + (invite ? "invite#invitation=" + encodeURIComponent(invite) : "manage");
  }

  async function mountProfile() {
    if (new URLSearchParams(location.search).get("equipe") === "historique") return;
    const billing = document.querySelector("#billing");
    const plan = billing?.querySelector('form[id="wf-form-plan"]')?.closest(".dashboard-content");
    if (!plan || document.querySelector(".agilo-org-entry")) return;
    const bearer = await memberstackSession();
    if (!bearer) return;
    const response = await fetch(orgApiBase + "/profile-eligibility", {
      headers: {Authorization: "Bearer " + bearer},
      credentials: "omit", cache: "no-store"
    }).catch(() => null);
    if (!response?.ok || (await response.json().catch(() => null))?.canManage !== true) return;

    const section = document.createElement("section");
    section.className = "agilo-org-entry dashboard-content";
    const container = document.createElement("div");
    container.className = "container no-mw";
    const block = document.createElement("div");
    block.className = "profile-container";
    const title = document.createElement("h2");
    title.className = "h1-small";
    title.textContent = "Gérer votre équipe";
    const copy = document.createElement("p");
    copy.textContent = "Suivez vos commandes et attribuez les sièges disponibles.";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button w-button";
    button.textContent = "Gérer mon équipe";
    button.setAttribute("aria-haspopup", "dialog");
    const legacyTeam = billing.querySelector('#equipe button[data-ms-modal="profile"][data-ms-modal-tab="team"]')
      ?.closest("#equipe");
    button.addEventListener("click", () => openOrganisation({trigger: button, legacyTeam}));
    block.append(title, copy, button);
    container.append(block);
    section.append(container);
    billing.append(section);
    if (legacyTeam) legacyTeam.hidden = true;
  }

  function openPendingInvitation() {
    const invite = readInvitation();
    if (!invite) return;
    let attempted = false;
    const openAfterConsent = () => {
      if (attempted || window.checkCGVAccepted?.() !== true) return;
      attempted = true;
      openOrganisation({invite});
    };
    window.addEventListener("agilo:cgv-ready", openAfterConsent);
    window.addEventListener("agilo:cgv-dismissed", openAfterConsent);
    openAfterConsent();
  }

  async function openLicensedDashboard() {
    const bearer = await memberstackSession();
    if (!bearer || readInvitation()) return;
    const response = await fetch(orgApiBase + "/business-access", {
      headers: {Authorization: "Bearer " + bearer},
      credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000)
    }).catch(() => null);
    const access = response?.ok ? await response.json().catch(() => null) : null;
    if (access?.allowed === true && access.organisation === true && !readInvitation()) {
      location.replace(businessDashboardPath);
    }
  }

  readInvitation();
  if (!profile && !dashboard) return;
  const styles = document.createElement("link");
  styles.rel = "stylesheet";
  styles.href = currentScript?.dataset?.orgCssUrl || (assetsBase + "/organisation-dashboard.css");
  document.head.append(styles);
  function mount() {
    if (profile) void mountProfile();
    if (!dashboard) return;
    if (readInvitation()) openPendingInvitation();
    else if (/^\/app\/(free|premium)\/dashboard\/?$/.test(location.pathname)) void openLicensedDashboard();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, {once: true});
  else mount();
})();
