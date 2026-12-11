"use strict";

const $ = (id) => document.getElementById(id);
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" });
const actionNames = {
  assign: "Attribution ou invitation", invite: "Invitation créée", reissue: "Invitation réémise",
  "transfer-owner": "Responsabilité transférée", accept: "Invitation acceptée", revoke: "Retrait d’un accès",
  transfer: "Transfert de licence", expire: "Fin de validité", "add-admin": "Administrateur ajouté",
  "remove-admin": "Administrateur retiré"
};
const inviteToken = new URLSearchParams(location.hash.slice(1)).get("invitation");
const apiOrigin = location.hostname === "api.agilotext.com" || location.hostname === "www.agilotext.com"
  ? "https://api.agilotext.com"
  : "https://apitest.agilotext.com";
const dashboardOrigin = apiOrigin === "https://api.agilotext.com"
  ? "https://www.agilotext.com"
  : "https://agilotext-test.webflow.io";
const embedded = window.parent !== window && new URLSearchParams(location.search).get("source") === "dashboard";
const managementOnly = embedded && new URLSearchParams(location.search).get("mode") === "manage";
let dashboardToken;
let recetteEnabled = false;
let memberstack;

function reportDashboard(type, fields = {}) {
  if (embedded) window.parent.postMessage({source: "agilotext-organisation", type, ...fields}, dashboardOrigin);
}

function sessionToken() {
  return embedded ? dashboardToken : memberstack?.getMemberCookie();
}
let currentView = 0;
let overview;
let overviewOrg;
let writing = false;
const pending = new Map();
let businessDeviceId;

function message(text, error = false) {
  $("message").textContent = text;
  $("message").dataset.error = String(error);
  $("message").hidden = !text;
}

function element(tag, label, style) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  if (style) node.className = style;
  return node;
}

function toggle(id, show) { $(id).hidden = !show; }

async function api(path, body) {
  const token = sessionToken();
  const headers = token ? { Authorization: "Bearer " + token } : {};
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(apiOrigin + "/api/v1/organisation/" + path, {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
    headers, credentials: "omit", cache: "no-store"
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || "La console est momentanément indisponible.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function handle(button, action) {
  return async (event) => {
    event?.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try { await action(); }
    catch (error) {
      message(error.message, true);
      if (managementOnly && [401, 403].includes(error.status)) {
        try { await session(); }
        catch (sessionError) { reportDashboard("problem", {status: sessionError.status ?? 0}); }
      }
    }
    finally { button.disabled = false; }
  };
}

function actionButton(label, callback) {
  const node = element("button", label, "agilo-quiet");
  node.type = "button";
  node.addEventListener("click", handle(node, callback));
  return node;
}

function filling(select, options) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
}

async function loadSdk(app) {
  for (let attempt = 0; !window.$memberstackDom && attempt < 20; attempt++) {
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
  if (window.$memberstackDom) return window.$memberstackDom;
  if (!app) throw new Error("Connexion Memberstack indisponible.");
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://static.memberstack.com/scripts/v2/memberstack.js";
    script.dataset.memberstackApp = app;
    script.onload = () => window.$memberstackDom
      ? resolve(window.$memberstackDom) : reject(new Error("Connexion Memberstack indisponible."));
    script.onerror = () => reject(new Error("Impossible de charger la connexion Memberstack."));
    document.head.append(script);
  });
}

async function connect(modal) {
  await memberstack.openModal(modal);
  memberstack.hideModal();
  await session();
}

async function session() {
  const token = sessionToken();
  ++currentView;
  overview = undefined;
  for (const id of ["console", "personal", "invitation", "logout", "business-recette"]) toggle(id, false);
  toggle("sign-in", !embedded && !token);
  if (!token) return;
  toggle("logout", !embedded);
  if (managementOnly) {
    const orgs = await api("organisations");
    if (orgs.length) await showOrganisations(orgs);
    reportDashboard("access", {admin: orgs.length > 0, invitation: false});
    return;
  }
  const [orgs, access] = await Promise.all([api("organisations"), api("access")]);
  reportDashboard("access", {admin: orgs.length > 0, licensed: access.organisationLicence,
    invitation: Boolean(inviteToken && location.hash)});
  toggle("invitation", Boolean(inviteToken && location.hash));
  toggle("business-recette", access.businessRecette);
  renderBusiness(access);
  if (!orgs.length) {
    $("personal-status").textContent = access.organisationLicence
      ? "Votre licence d’organisation est active." : "Vous n’avez pas de licence d’organisation active.";
    toggle("personal", true);
    return;
  }
  await showOrganisations(orgs);
}

async function showOrganisations(orgs) {
  filling($("organisations"), orgs.map((item) => [item.id, item.name]));
  const picker = $("organisation-picker");
  if (picker) picker.hidden = orgs.length < 2;
  await refresh();
}

function renderBusiness(access) {
  $("business-access").textContent = access.organisationLicence
    ? "Licence Business active." : "Aucune licence Business active.";
  $("business-upload").querySelector("button").disabled = !access.organisationLicence;
}

async function sendBusiness() {
  const file = $("business-upload").elements.audio.files[0];
  if (!file) return;
  const authorization = await api("business-token", {});
  const body = new FormData();
  body.append("username", authorization.username);
  body.append("edition", authorization.edition);
  body.append("token", authorization.token);
  businessDeviceId ??= crypto.randomUUID();
  body.append("deviceId", businessDeviceId);
  body.append("doSummary", "false");
  body.append("file", file);
  const response = await fetch(apiOrigin + "/api/v1/sendMultipleAudio", {
    method: "POST", body, credentials: "omit", cache: "no-store"
  });
  const result = await response.json();
  const jobIds = result.jobIdList;
  if (!response.ok || !Array.isArray(jobIds) || !jobIds.length) {
    throw new Error("L’API Business a refusé le fichier ou n’a pas créé de tâche.");
  }
  $("business-upload").reset();
  message("Fichier accepté. Tâche " + jobIds.join(", ") + ".");
}

function orgPath(id) { return "organisations/" + encodeURIComponent(id); }

async function submit(path, fields) {
  const key = path + ":" + JSON.stringify(fields);
  const requestId = pending.get(key) || crypto.randomUUID();
  pending.set(key, requestId);
  try {
    const result = await api(path, { requestId, ...fields });
    pending.delete(key);
    return result;
  } catch (error) {
    if (error.status >= 400 && error.status < 500) pending.delete(key);
    throw error;
  }
}

async function mutate(org, action, fields) {
  const path = orgPath(org) + "/" + action;
  if (writing) return;
  writing = true;
  let result;
  try {
    result = await submit(path, fields);
    if ($("organisations").value !== org) return;
    try { await refresh(); }
    catch (error) {
      if ([401, 403].includes(error.status)) throw error;
      overview = undefined;
      toggle("console", false);
      message("Action enregistrée. Rechargez la console pour actualiser les données.");
      return;
    }
  } finally {
    writing = false;
  }
  const invitedMessages = {
    sent: "Invitation réservée et envoyée par e-mail.",
    failed: "Siège réservé, mais l’envoi de l’e-mail a échoué. Cliquez sur « Afficher le lien » pour le transmettre manuellement.",
    unknown: "Siège réservé (confirmation d’envoi e-mail en attente). Vous pouvez afficher le lien pour le transmettre."
  };
  const confirmed = {
    INVITED: invitedMessages[result.mailStatus] || "Invitation réservée. Affichez le lien pour le transmettre.",
    ACTIVE: "Licence active.",
    REVOKED: "Accès retiré.", ADMIN: "Administrateur enregistré.", REMOVED: "Rôle retiré."
  };
  message(confirmed[result.state] || "Action enregistrée.");
}

function showTab(name) {
  for (const tab of document.querySelectorAll(".agilo-tabs [role=tab]")) {
    const selected = tab.id === "tab-" + name;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    toggle(tab.getAttribute("aria-controls"), selected);
  }
}

function seatCounts(lot) {
  return [
    ["active", lot.active, "active"],
    ["réservée", lot.reserved, "reserved"],
    ["disponible", lot.available, "available"]
  ];
}

function renderChart(lots) {
  toggle("occupancy", lots.length > 0);
  $("chart").replaceChildren(...lots.map((lot) => {
    const row = element("div", undefined, "agilo-chart-row");
    const label = element("strong", lot.reference, "agilo-order");
    const track = element("div", undefined, "agilo-track");
    track.setAttribute("aria-hidden", "true");
    const legend = element("div", undefined, "agilo-legend");
    if (lot.open) {
      for (const [caption, count, kind] of seatCounts(lot)) {
        const dot = element("span", undefined, "agilo-dot agilo-" + kind);
        const key = element("span");
        key.append(dot, document.createTextNode(count + " " + caption + (count === 1 ? "" : "s")));
        legend.append(key);
        if (!count) continue;
        const part = element("span", undefined, "agilo-" + kind);
        part.style.flexGrow = count;
        track.append(part);
      }
    } else {
      legend.append(element("span", "Lot inactif · " + lot.capacity + " licences commandées"));
    }
    row.append(label, track, legend);
    return row;
  }));
}

function downloadCsv() {
  if (!overview || overviewOrg !== $("organisations").value) return;
  const lots = new Map(overview.lots.map(lot => [lot.id, lot]));
  const rows = [["Adresse e-mail", "Commande", "Statut", "Expiration de l’invitation"]];
  for (const seat of overview.seats) {
    rows.push([seat.email, lots.get(seat.batchId)?.reference ?? "",
      seat.state === "ACTIVE" ? "Active" : "Invitée", seat.expiresAt ?? ""]);
  }
  const cell = (value) => {
    const raw = String(value);
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(raw) ? "'" + raw : raw;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const blob = new Blob(["\uFEFF", rows.map(row => row.map(cell).join(";")).join("\r\n")],
    {type: "text/csv;charset=utf-8"});
  const link = element("a");
  link.href = URL.createObjectURL(blob);
  link.download = "beneficiaires-agilotext.csv";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function render(data, org) {
  const changed = overviewOrg !== org;
  overview = data;
  overviewOrg = org;
  if (changed) {
    $("search-seat").value = "";
    $("filter-state").value = "";
    $("filter-lot").value = "";
    toggle("assign", false);
    toggle("add-admin", false);
  }
  $("organisation-name").textContent = data.organisation.name;
  const managedLots = data.lots.filter(lot => lot.manageable);
  const total = (key) => managedLots.reduce((sum, lot) => sum + lot[key], 0);
  const assigned = new Set(data.seats.filter(seat => seat.state === "ACTIVE" &&
    managedLots.some(lot => lot.id === seat.batchId)).map(seat => seat.email.toLowerCase()));
  const reserved = total("reserved");
  const stats = [
    ["Licences commandées", total("capacity"), "Lots gérés ici"],
    ["Licences actives", total("active"), reserved + (reserved === 1 ? " invitation en attente" : " invitations en attente")],
    ["Licences disponibles", total("available"), "Lots actuellement ouverts"],
    ["Administrateurs sans siège attribué ici", data.admins.filter(admin => !assigned.has(admin.email.toLowerCase())).length, ""]
  ];
  $("counts").replaceChildren(...stats.map(([label, value, detail]) => {
    const card = element("div", undefined, "agilo-metric");
    card.append(element("span", label), element("strong", value));
    if (detail) card.append(element("small", detail));
    return card;
  }));
  renderChart(managedLots);
  $("lots").replaceChildren(...data.lots.map((lot) => {
    const card = element("article", undefined, "agilo-lot");
    card.append(element("h3", lot.reference),
      element("p", lot.capacity + (lot.capacity === 1 ? " siège commandé" : " sièges commandés")),
      element("p", "Du " + date.format(new Date(lot.start)) + " au " + date.format(new Date(lot.end))));
    card.append(element("p", !lot.manageable ? "Memberstack · Consultation uniquement"
      : lot.open ? seatCounts(lot).map(([label, count]) => count + " " + label + (count === 1 ? "" : "s")).join(" · ") : "Lot inactif"));
    if (!lot.manageable && embedded) {
      const native = element("a", "Gérer l’équipe historique", "agilo-quiet");
      native.href = dashboardOrigin + "/app/business/profile?tab=billing&equipe=historique";
      native.target = "_blank";
      native.rel = "noopener noreferrer";
      card.append(native);
    }
    return card;
  }));
  if (!data.lots.length) $("lots").append(element("p", "Aucune commande disponible."));
  const available = managedLots.filter(lot => lot.open && lot.available > 0);
  toggle("show-assign", available.length > 0);
  if (!available.length) toggle("assign", false);
  $("assign-unavailable").textContent = managedLots.length
    ? "Aucun siège ne peut être attribué pour le moment."
    : "Les attributions de cette organisation se font dans Memberstack.";
  toggle("assign-unavailable", available.length === 0);
  const assignLot = $("assign").elements.batchId;
  const prior = assignLot.value;
  filling(assignLot, available.map(lot => [lot.id, lot.reference]));
  if (available.some(lot => lot.id === prior)) assignLot.value = prior;
  const filter = $("filter-lot");
  const lotFilter = filter.value;
  filling(filter, [["", "Toutes les commandes"], ...data.lots.map(lot => [lot.id, lot.reference])]);
  if (data.lots.some(lot => lot.id === lotFilter)) filter.value = lotFilter;
  renderSeats();
  const owner = data.organisation.role === "OWNER";
  toggle("show-admin", owner);
  if (!owner) toggle("add-admin", false);
  $("admins").replaceChildren(...data.admins.map((admin) => {
    const row = element("li");
    const identity = element("div", undefined, "agilo-seat-identity");
    identity.append(element("strong", admin.email), element("span",
      admin.role === "OWNER" ? "Titulaire" : "Co-administrateur", "agilo-chip"));
    row.append(identity);
    if (owner && admin.role === "ADMIN") {
      row.append(actionButton("Transférer la responsabilité", () => {
        if (window.confirm("Transférer la responsabilité à " + admin.email + " ?")) {
          return mutate(org, "transfer-owner", { memberId: admin.id });
        }
      }));
      row.append(actionButton("Retirer le rôle", () => {
        if (window.confirm("Retirer le rôle de " + admin.email + " ?")) {
          return mutate(org, "remove-admin", { memberId: admin.id });
        }
      }));
    }
    return row;
  }));
  $("history").replaceChildren(...data.history.map((entry) => {
    const row = element("li");
    const time = element("time", new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris"
    }).format(new Date(entry.at)));
    time.dateTime = entry.at;
    row.append(element("strong", actionNames[entry.action] || "Action enregistrée"), time);
    if (entry.actor) row.append(element("span", entry.actor === "system" ? "Système" : entry.actor));
    if (entry.lotReference) row.append(element("span", entry.lotReference));
    return row;
  }));
  if (!data.history.length) $("history").append(element("li", "Aucune action enregistrée."));
}

async function showInvitationLink(org, seatId) {
  const invitation = await api(orgPath(org) + "/invitation-link", {seatId});
  const link = $("invitation-link");
  link.value = invitation.url || (dashboardOrigin + "/auth/join-organisation#organisation=" + encodeURIComponent(invitation.token));
  $("invitation-link-panel").hidden = false;
  link.focus();
  link.select();
}

function renderSeats() {
  if (!overview) return;
  const data = overview;
  const org = overviewOrg;
  const available = data.lots.filter(lot => lot.manageable && lot.open && lot.available > 0);
  const lots = new Map(data.lots.map((lot) => [lot.id, lot]));
  const query = $("search-seat").value.trim().toLowerCase();
  const lotFilter = $("filter-lot").value;
  const status = $("filter-state").value;
  const filtered = data.seats.filter(seat => (!query || seat.email.toLowerCase().includes(query)) &&
    (!lotFilter || seat.batchId === lotFilter) && (!status || seat.state === status));
  $("seats").replaceChildren(...filtered.map((seat) => {
    const row = element("li");
    const lot = lots.get(seat.batchId);
    const identity = element("div", undefined, "agilo-seat-identity");
    identity.append(element("strong", seat.email), element("span", lot?.reference || "Lot"),
      element("span", seat.state === "ACTIVE" ? "Active" : "Invitation", "agilo-chip"));
    row.append(identity);
    if (!lot?.manageable) return row;
    const transfer = available.filter((lot) => lot.id !== seat.batchId);
    if (seat.state === "ACTIVE" && transfer.length) {
      const select = element("select");
      select.setAttribute("aria-label", "Lot de destination pour " + seat.email);
      filling(select, transfer.map((lot) => [lot.id, lot.reference]));
      row.append(select, actionButton("Transférer", () =>
        mutate(org, "transfer", { seatId: seat.id, batchId: select.value })));
    }
    if (seat.state === "INVITED") {
      row.append(actionButton("Afficher le lien", () => showInvitationLink(org, seat.id)));
      row.append(actionButton("Réémettre", async () => {
        if (!window.confirm("Réémettre l’invitation ? Le lien précédent expirera immédiatement.")) return;
        await mutate(org, "reissue", {seatId: seat.id});
        await showInvitationLink(org, seat.id);
      }));
    }
    row.append(actionButton(seat.state === "ACTIVE" ? "Révoquer" : "Annuler l’invitation", async () => {
      if (window.confirm("Retirer l’accès de " + seat.email + " ?")) await mutate(org, "revoke", { seatId: seat.id });
    }));
    return row;
  }));
  if (!filtered.length) $("seats").append(element("li", data.seats.length
    ? "Aucun bénéficiaire ne correspond aux filtres." : "Aucune attribution en cours."));
}

async function refresh() {
  const org = $("organisations").value;
  const generation = ++currentView;
  if (!org) return;
  const data = await api(orgPath(org));
  if (currentView !== generation) return;
  render(data, org);
  $("inbox").replaceChildren();
  toggle("console", true);
  if (!recetteEnabled) return;
  let invitations;
  try { invitations = await api(orgPath(org) + "/test-inbox"); }
  catch (error) {
    if (currentView !== generation) return;
    if ([401, 403].includes(error.status)) throw error;
    $("inbox").append(element("li", "Boîte de test momentanément indisponible."));
    return;
  }
  if (currentView !== generation) return;
  $("inbox").replaceChildren(...invitations.map((invitation) => {
    const row = element("li");
    const link = element("a", "Ouvrir l’invitation");
    link.href = embedded ? dashboardOrigin + "/auth/join-organisation#organisation=" + encodeURIComponent(invitation.token)
      : "./#invitation=" + encodeURIComponent(invitation.token);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    row.append(element("span", invitation.email), link);
    return row;
  }));
  if (!invitations.length) $("inbox").append(element("li", "Aucune invitation en attente."));
}

async function start() {
  const config = await api("config");
  document.documentElement.dataset.revision = config.revision;
  recetteEnabled = config.recetteEnabled === true;
  $("inbox").closest("details").hidden = !recetteEnabled;
  if (embedded) {
    document.documentElement.dataset.dashboard = "true";
  } else {
    memberstack = await loadSdk(config.app);
  }
  for (const [id, modal] of [["login", "LOGIN"], ["signup", "SIGNUP"]]) {
    $(id).addEventListener("click", handle($(id), () => connect(modal)));
  }
  const businessForm = $("business-upload");
  businessForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = businessForm.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await sendBusiness();
      button.disabled = false;
    } catch (error) {
      message(error.message, true);
      try {
        if (error.status === 401) await session();
        else renderBusiness(await api("access"));
      } catch { button.disabled = false; }
    }
  });
  $("logout").addEventListener("click", handle($("logout"), async () => {
    ++currentView;
    await memberstack.logout();
    message("");
    await session();
  }));
  $("accept").addEventListener("click", handle($("accept"), async () => {
    await submit("invitations/accept", { token: inviteToken });
    history.replaceState(null, "", location.pathname + location.search);
    toggle("invitation", false);
    reportDashboard("accepted");
    message("Invitation acceptée. Votre licence est active.");
    try { await session(); }
    catch { message("Invitation acceptée. Rechargez cette page si vous ne voyez pas encore votre licence."); }
  }));
  for (const [formId, action] of [["assign", "invite"], ["add-admin", "add-admin"]]) {
    const form = $(formId);
    form.addEventListener("submit", handle(form.querySelector("button"), async () => {
      await mutate($("organisations").value, action, Object.fromEntries(new FormData(form)));
      form.elements.email.value = "";
      toggle(formId, false);
      const trigger = $(formId === "assign" ? "show-assign" : "show-admin");
      if (!trigger.hidden) trigger.focus();
    }));
  }
  const tabs = [...document.querySelectorAll(".agilo-tabs [role=tab]")];
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener("click", () => showTab(tab.id.slice(4)));
    tab.addEventListener("keydown", (event) => {
      const target = {ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1}[event.key];
      if (target === undefined) return;
      event.preventDefault();
      tabs[target].click();
      tabs[target].focus();
    });
  }
  $("show-assign").addEventListener("click", () => {
    showTab("members");
    toggle("assign", true);
    $("assign").elements.email.focus();
  });
  $("show-admin").addEventListener("click", () => {
    showTab("admins");
    toggle("add-admin", true);
    $("add-admin").elements.email.focus();
  });
  $("copy-invitation-link").addEventListener("click", handle($("copy-invitation-link"), async () => {
    const field = $("invitation-link");
    if (!navigator.clipboard?.writeText) {
      field.focus();
      field.select();
      message("Sélectionnez Copier dans votre navigateur.");
      return;
    }
    await navigator.clipboard.writeText(field.value);
    message("Lien d’invitation copié.");
  }));
  $("close-invitation-link").addEventListener("click", () => {
    $("invitation-link").value = "";
    $("invitation-link-panel").hidden = true;
  });
  $("export").addEventListener("click", downloadCsv);
  $("search-seat").addEventListener("input", renderSeats);
  for (const id of ["filter-lot", "filter-state"]) $(id).addEventListener("change", renderSeats);
  $("organisations").addEventListener("change", () => {
    $("close-invitation-link").click();
    toggle("console", false);
    refresh().catch((error) => message(error.message, true));
  });
  if (embedded) {
    window.addEventListener("message", async (event) => {
      if (event.origin !== dashboardOrigin || event.source !== window.parent ||
          event.data?.source !== "agilotext-dashboard" || event.data.type !== "session") return;
      dashboardToken = typeof event.data.bearer === "string" && event.data.bearer.length <= 16384
        ? event.data.bearer : undefined;
      try { await session(); }
      catch (error) {
        reportDashboard("problem", {status: error.status ?? 0});
        console.error("Organisation : chargement impossible", error.name, error.message);
        message(error.message, true);
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        reportDashboard("close");
      }
    });
    reportDashboard("ready");
  } else {
    await session();
  }
}

start().catch((error) => message(error.message, true));
