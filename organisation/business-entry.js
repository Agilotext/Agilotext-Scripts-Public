(() => {
  "use strict";
  const page = "/business-organisation-recette";
  const isStaging = location.origin === "https://agilotext-test.webflow.io";
  const isProd = location.origin === "https://www.agilotext.com";
  if ((!isStaging && !isProd) || location.pathname.replace(/\/$/, "") !== page) return;

  const apiOrigin = isStaging ? "https://apitest.agilotext.com" : "https://api.agilotext.com";
  const api = apiOrigin + "/api/v1/organisation/business-access";
  const status = document.getElementById("agilo-business-entry-status");
  const dashboard = document.querySelector("[data-agilo-business-dashboard]");
  const login = document.getElementById("agilo-business-entry-login");
  if (!status || !dashboard || !login) return;

  async function enter() {
    for (let attempt = 0; !window.$memberstackDom && attempt < 20; attempt++) {
      await new Promise(resolve => window.setTimeout(resolve, 250));
    }
    if (!window.$memberstackDom) throw new Error("La connexion est momentanément indisponible.");
    const token = window.$memberstackDom.getMemberCookie();
    if (!token) return signIn();
    const result = await fetch(api, {
      headers: {Authorization: "Bearer " + token}, cache: "no-store", credentials: "omit"
    });
    if (result.status === 401) return signIn();
    if (result.status === 403) {
      status.textContent = "Votre compte ne dispose pas actuellement d’un accès Business.";
      return;
    }
    if (!result.ok) throw new Error("Impossible de vérifier votre accès. Rechargez la page pour réessayer.");
    const access = await result.json();
    if (access.allowed !== true || !access.organisation && !access.historical) {
      throw new Error("Impossible de vérifier votre accès.");
    }
    const script = document.createElement("script");
    script.referrerPolicy = "no-referrer";
    script.src = "https://apitest.agilotext.com/org-recette/organisation-business-native.js";
    if (access.historical && !access.organisation) {
      status.textContent = "Accès Business confirmé. Ouverture de votre tableau habituel…";
      document.getElementById("agilo-business-entry-historical").hidden = false;
      location.replace("/app/business/dashboard");
      return;
    }
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error("Impossible de charger le formulaire Business."));
      document.head.append(script);
    });
    dashboard.hidden = false;
    status.hidden = true;
  }

  function signIn() {
    status.textContent = "Connectez-vous pour ouvrir le tableau Business.";
    login.hidden = false;
  }

  enter().catch(error => { status.textContent = error.message; });
})();
