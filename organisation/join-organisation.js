(() => {
  "use strict";
  const isStaging = location.origin === "https://agilotext-test.webflow.io";
  const isProd = location.origin === "https://www.agilotext.com";
  if ((!isStaging && !isProd) ||
      location.pathname.replace(/\/$/, "") !== "/auth/join-organisation") return;
  const apiOrigin = isStaging ? "https://apitest.agilotext.com" : "https://api.agilotext.com";

  const key = "agilo-org-join-pending-v1";
  const incoming = new URLSearchParams(location.hash.slice(1)).get("organisation");
  const valid = value => typeof value === "string" && /^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(value);
  const status = document.getElementById("agilo-org-join-status");
  const accept = document.getElementById("agilo-org-join-accept");
  const auth = document.getElementById("agilo-org-join-auth");
  const change = document.getElementById("agilo-org-join-change");
  const dashboard = document.getElementById("agilo-org-join-dashboard");
  if (!status || !accept || !auth || !change || !dashboard) return;
  let token = valid(incoming) ? incoming : null;
  try {
    if (token) {
      sessionStorage.setItem(key, token);
      history.replaceState(history.state, "", location.pathname);
    } else token = sessionStorage.getItem(key);
  } catch { /* The current link remains usable when browser storage is restricted. */ }

  if (!valid(token)) {
    status.textContent = "Ouvrez le lien envoyé par votre administrateur.";
    return;
  }
  const memberstack = window.$memberstackDom;
  if (!memberstack) {
    status.textContent = "La connexion est momentanément indisponible. Rechargez la page.";
    return;
  }
  const bearer = memberstack.getMemberCookie();
  if (!bearer) {
    status.textContent = "Connectez-vous avec l’adresse qui a reçu l’invitation.";
    auth.hidden = false;
    return;
  }
  accept.hidden = false;
  change.hidden = false;
  status.textContent = "Acceptez l’invitation avec le compte auquel elle est destinée.";
  const requestId = crypto.randomUUID();

  change.addEventListener("click", async () => {
    try {
      await memberstack.logout();
      location.reload();
    } catch {
      status.textContent = "Impossible de changer de compte. Réessayez.";
    }
  });

  accept.addEventListener("click", async () => {
    if (accept.disabled) return;
    accept.disabled = true;
    try {
      const response = await fetch(apiOrigin + "/api/v1/organisation/invitations/accept", {
        method: "POST", credentials: "omit", cache: "no-store",
        headers: {Authorization: "Bearer " + bearer, "Content-Type": "application/json"},
        body: JSON.stringify({token, requestId})
      });
      if (response.status === 401 || response.status === 403) {
        status.textContent = "Utilisez le compte dont l’adresse vérifiée a reçu l’invitation.";
        return;
      }
      if (response.status === 409 || response.status === 404) {
        status.textContent = "Cette invitation est indisponible. Demandez un nouveau lien à votre administrateur.";
        accept.hidden = true;
        return;
      }
      if (!response.ok || (await response.json()).state !== "ACTIVE") throw new Error();
      try { sessionStorage.removeItem(key); } catch {}
      status.textContent = "Invitation acceptée. Votre licence est active.";
      accept.hidden = true;
      change.hidden = true;
      dashboard.hidden = false;
    } catch {
      status.textContent = "Impossible de confirmer l’invitation. Vous pouvez réessayer.";
    } finally {
      accept.disabled = false;
    }
  });
})();
