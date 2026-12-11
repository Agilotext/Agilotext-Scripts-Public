(function (root) {
  "use strict";

  const api = {
    sendMultipleAudio: "POST",
    getTranscriptStatus: "GET",
    receiveText: "GET",
    receiveSummary: "GET"
  };

  function error(type, status) {
    return Object.assign(new Error(type), {type, status});
  }

  function classify(status, data) {
    const code = data?.error || data?.errorMessage;
    if (code === "organisation_access_revoked" || code === "origin_not_allowed") return error("accessRevoked", status);
    if (status === 401 || status === 403 || typeof code === "string" && code.startsWith("error_invalid_token")) {
      return error("invalidToken", status);
    }
    if (status >= 500) return error("serverError", status);
    if (status >= 400) return error("httpError", status);
    if (code) return error("apiError", status);
    return null;
  }

  function parse(text) {
    if (!text.trimStart().startsWith("{")) return null;
    try { return JSON.parse(text); }
    catch { return null; }
  }

  function defaultApiOrigin() {
    if (typeof location !== "undefined" && location?.origin === "https://www.agilotext.com") {
      return "https://api.agilotext.com";
    }
    return "https://apitest.agilotext.com";
  }

  function create({fetch, bearer, now = Date.now, apiOrigin = defaultApiOrigin()}) {
    let session;
    let refreshing;

    async function exchange(username) {
      const memberstack = bearer();
      if (!memberstack) throw error("invalidToken", 401);
      const response = await fetch(apiOrigin + "/api/v1/organisation/business-token", {
        method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(10000),
        headers: {Authorization: "Bearer " + memberstack}
      });
      const data = parse(await response.text());
      if (response.status === 403) throw error("accessRevoked", 403);
      const failure = classify(response.status, data);
      if (failure) throw failure;
      const expiresAt = Date.parse(data?.expiresAt);
      if (data?.username !== username || data.edition !== "ent" ||
          typeof data.token !== "string" || expiresAt <= now() + 30000 || !Number.isFinite(expiresAt)) {
        throw error("serverError", response.status);
      }
      return {username, token: data.token, expiresAt};
    }

    async function tokenFor(username, rejectedToken) {
      if (session?.username === username && session.token !== rejectedToken &&
          session.expiresAt > now() + 30000) return session.token;
      if (refreshing?.username === username) return (await refreshing.promise).token;
      const update = {username, promise: exchange(username)};
      refreshing = update;
      try {
        const next = await update.promise;
        if (refreshing === update) session = next;
        return next.token;
      } finally {
        if (refreshing === update) refreshing = undefined;
      }
    }

    async function request(route, email, options = {}) {
      const method = Object.hasOwn(api, route) ? api[route] : undefined;
      const username = String(email || "").trim().toLowerCase();
      if (!method || !username) throw error("invalidToken", 401);
      async function send(token) {
        const url = new URL("/api/v1/" + route, apiOrigin);
        if (method === "GET") {
          url.searchParams.set("username", username);
          url.searchParams.set("edition", "ent");
          url.searchParams.set("token", token);
          url.searchParams.set("jobId", options.jobId);
          if (route === "receiveText") url.searchParams.set("format", "txt");
          if (route === "receiveSummary") url.searchParams.set("format", "html");
        } else {
          options.body.set("username", username);
          options.body.set("edition", "ent");
          options.body.set("token", token);
        }
        const response = await fetch(url, {
          method, body: options.body, signal: AbortSignal.timeout(options.timeout || 30000),
          credentials: "omit", cache: "no-store",
          redirect: "error", referrerPolicy: "no-referrer"
        });
        const body = await response.text();
        return {body, data: parse(body), status: response.status};
      }
      const firstToken = await tokenFor(username);
      let result = await send(firstToken);
      if (classify(result.status, result.data)?.type === "invalidToken") {
        result = await send(await tokenFor(username, firstToken));
      }
      const failure = classify(result.status, result.data);
      // Preserve the existing upload error mapper for explicit business-rule failures.
      if (failure && !(method === "POST" && failure.type === "apiError")) throw failure;
      if (route === "getTranscriptStatus" && typeof result.data?.transcriptStatus !== "string") {
        throw error("serverError", result.status);
      }
      return method === "POST" || route === "getTranscriptStatus" ? result.data : result.body;
    }

    return {request};
  }

  function poll({run, onValue, onError, delay = 5000, schedule = setTimeout, cancel = clearTimeout}) {
    let stopped = false;
    let timer;
    async function tick() {
      if (stopped) return;
      try {
        const result = await run();
        if (!stopped && await onValue(result)) stopped = true;
      } catch (err) {
        if (!stopped && await onError(err)) stopped = true;
      }
      if (!stopped) timer = schedule(tick, delay);
    }
    timer = schedule(tick, delay);
    return () => { stopped = true; cancel(timer); };
  }

  const transport = {create, poll};
  if (typeof module === "object" && module.exports) module.exports = transport;
  else root.AgiloOrganisationTransport = transport;
}(globalThis));
