import { acceptTurn, beginTurn, finishTurn, clearPendingTurns, pendingTurn, restoreTurn } from "./pendingInvestigations.js";
import { completeRoster, withArchive } from "./publicArchive.js";
import { cachedReplay } from "./replayCache.js";

async function sessionFetch(url, options = {}) {
  const authorization = options.headers?.Authorization;
  const ensureSameAccount = () => {
    if (authorization && authorization !== "Bearer " + localStorage.getItem("frontwing_token")) {
      throw new DOMException("Account changed", "AbortError");
    }
  };
  const response = await fetch(url, options);
  ensureSameAccount();
  return {
    ok: response.ok,
    status: response.status,
    async json() {
      const data = await response.json();
      ensureSameAccount();
      return data;
    }
  };
}

export const getBackendUrl = () => (import.meta.env?.VITE_API_URL || "").replace(/\/+$/, "").replace(/\/api$/, "") + "/api";

function clearPrivateInvestigations() {
  clearPendingTurns();
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('frontwing_investigation_') || key.startsWith('frontwing_job_')) localStorage.removeItem(key);
  }
}

for (const name of Object.keys(localStorage)) {
  if (name.startsWith("frontwing_investigation_")) localStorage.removeItem(name);
}

export const handleAuthUnauthorized = () => {
  clearPrivateInvestigations();
  localStorage.removeItem("frontwing_token");
  localStorage.removeItem("frontwing_user");
  window.dispatchEvent(new CustomEvent("frontwing-auth-unauthorized"));
};

const getAuthHeaders = () => {
  const token = localStorage.getItem("frontwing_token");
  const headers = {
    "Content-Type": "application/json"
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
};

export async function fetchCurrentJob(workspace, thread, signal) {
  if (!getCurrentUser()?.id) return null;
  const query = new URLSearchParams();
  if (workspace) query.set("workspace", workspace);
  if (thread) query.set("thread", thread);
  const response = await sessionFetch(getBackendUrl() + "/jobs/current?" + query, { headers: getAuthHeaders(), signal });
  if (response.status === 401) handleAuthUnauthorized();
  if (!response.ok) return null;
  return (await response.json()).job;
}

export async function recoverTurn(workspace, thread, signal) {
  const local = pendingTurn(workspace, thread);
  if (local) return local;
  const job = await fetchCurrentJob(workspace, thread, signal);
  signal?.throwIfAborted();
  return job ? restoreTurn(workspace, thread, job) : null;
}

async function submitTurn(workspace, question, thread, context, signal) {
  const entry = beginTurn(workspace, thread, question, context);
  const base = getBackendUrl();
  const headers = getAuthHeaders();
  const payload = { ...entry.context, question: entry.question, conversation_id: thread,
    context: entry.context, request_id: entry.id };
  const deadline = entry.created + 16 * 60 * 1000;
  const bounded = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
  const requestSignal = signal ? AbortSignal.any([signal, bounded]) : bounded;
  async function read(url, options = {}) {
    const response = await sessionFetch(base + url, { headers, ...options, signal: requestSignal });
    if (response.status === 401) {
      handleAuthUnauthorized();
      throw new Error("Authentication required. Please sign in.");
    }
    if (!response.ok) {
      const rejected = options.method === "POST" && [400, 413, 422, 429].includes(response.status);
      if (rejected || response.status === 404 || response.status === 409) finishTurn(workspace, thread, entry.id);
      throw new Error(response.status === 429 ? "Rate limit exceeded. Please try again later." : "The investigation service is unavailable.");
    }
    const data = await response.json();
    if (headers.Authorization !== getAuthHeaders().Authorization) throw new DOMException("Account changed", "AbortError");
    return { data, status: response.status };
  }
  const accepted = entry.accepted ? { data: { job_id: entry.id }, status: 202 } : await read("/" + workspace + "/query", { method: "POST",
    headers: { ...headers, Prefer: "respond-async" }, body: JSON.stringify(payload) });
  let result = accepted.data;
  if (accepted.status === 202) {
    acceptTurn(workspace, thread, accepted.data.job_id);
    let interval = 1200;
    for (;;) {
      const job = (await read("/jobs/" + encodeURIComponent(accepted.data.job_id))).data;
      if (job.state === "completed" && job.result) { result = job.result; break; }
      if (job.state === "failed" || job.state === "completed") {
        finishTurn(workspace, thread, entry.id);
        throw new Error(job.error || "This investigation is unavailable.");
      }
      await new Promise((resolve, reject) => {
        requestSignal.throwIfAborted();
        const cancel = () => { clearTimeout(timer); reject(requestSignal.reason); };
        const timer = setTimeout(() => { requestSignal.removeEventListener("abort", cancel); resolve(); }, interval);
        requestSignal.addEventListener("abort", cancel, { once: true });
      });
      interval = Math.min(8000, Math.round(interval * 1.5));
    }
  }
  finishTurn(workspace, thread, entry.id);
  return result;
}

export function submitEngineerQuery(question, conversationId, signal, context = {}) {
  return submitTurn("engineer", question, conversationId, context, signal);
}

export async function fetchHistory(params) {
  const backendUrl = getBackendUrl();
  const queryParams = new URLSearchParams();
  if (params?.limit) queryParams.append("limit", params.limit.toString());
  if (params?.offset) queryParams.append("offset", params.offset.toString());
  if (params?.sort) queryParams.set('sort', params.sort);
  if (params?.preview) queryParams.set('preview', 'true');
  if (params?.group_id) queryParams.set('group_id', params.group_id);
  if (params?.session) queryParams.append("session", params.session);
  if (params?.search) queryParams.append("search", params.search);
  const url = `${backendUrl}/history${queryParams.toString() ? `?${queryParams.toString()}` : ""}`;
  const response = await sessionFetch(url, {
    signal: params?.signal,
    method: "GET",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return { investigations: [], total: 0 };
  }
  if (!response.ok) {
    throw new Error("Failed to fetch investigation history");
  }
  return await response.json();
}

export async function fetchInvestigationById(id, signal) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/${id}`, {
    signal,
    method: "GET",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return null;
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error("Failed to fetch investigation");
  }
  return await response.json();
}

export async function deleteHistory(id) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/${id}`, {
    method: "DELETE",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return false;
  }
  return response.ok;
}

export async function updateInvestigation(id, updates) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/${id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders()
    },
    body: JSON.stringify(updates)
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return null;
  }
  if (!response.ok) {
    throw new Error("Failed to update investigation");
  }
  return await response.json();
}

export async function fetchGroups() {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/groups`, {
    method: "GET",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return [];
  }
  if (!response.ok) {
    throw new Error("Failed to fetch groups");
  }
  const data = await response.json();
  return data.groups || [];
}

export async function createGroup(name) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/groups`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders()
    },
    body: JSON.stringify({ name })
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    throw new Error("Authentication required to create groups");
  }
  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error || "Failed to create group");
  }
  const data = await response.json();
  return data.group;
}

export async function deleteGroup(groupId) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/groups/${groupId}`, {
    method: "DELETE",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    return false;
  }
  return response.ok;
}

export async function renameGroup(groupId, name) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/groups/${groupId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      ...getAuthHeaders()
    },
    body: JSON.stringify({ name })
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    throw new Error("Authentication required to rename groups");
  }
  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.error || "Failed to rename group");
  }
  const data = await response.json();
  return data.group;
}

export async function setInvestigationSaved(id, saved) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/history/save/${id}`, {
    method: saved ? "PUT" : "DELETE",
    headers: getAuthHeaders()
  });
  if (response.status === 401) {
    handleAuthUnauthorized();
    throw new Error("Authentication required to save investigations");
  }
  if (!response.ok) {
    throw new Error("Failed to toggle saved investigation");
  }
  return await response.json();
}

export async function registerUser(email, password, name) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, name })
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Registration failed");
  }
  if (data.token && getCurrentUser()?.id !== data.user?.id) clearPrivateInvestigations();
  if (data.token) {
    localStorage.setItem("frontwing_token", data.token);
  }
  if (data.user) {
    localStorage.setItem("frontwing_user", JSON.stringify(data.user));
  }
  window.dispatchEvent(new CustomEvent("frontwing-auth-changed", { detail: data.user }));
  return data;
}

export async function loginUser(email, password) {
  const backendUrl = getBackendUrl();
  const response = await sessionFetch(`${backendUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Login failed");
  }
  if (data.token && getCurrentUser()?.id !== data.user?.id) clearPrivateInvestigations();
  if (data.token) {
    localStorage.setItem("frontwing_token", data.token);
  }
  if (data.user) {
    localStorage.setItem("frontwing_user", JSON.stringify(data.user));
  }
  window.dispatchEvent(new CustomEvent("frontwing-auth-changed", { detail: data.user }));
  return data;
}

export function logoutUser() {
  clearPrivateInvestigations();
  localStorage.removeItem("frontwing_token");
  localStorage.removeItem("frontwing_user");
  window.dispatchEvent(new CustomEvent("frontwing-auth-changed", { detail: null }));
}

export function getCurrentUser() {
  try {
    const raw = localStorage.getItem("frontwing_user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function getMe() {
  const backendUrl = getBackendUrl();
  const token = localStorage.getItem("frontwing_token");
  if (!token) return null;
  try {
    const response = await sessionFetch(`${backendUrl}/auth/me`, {
      method: "GET",
      headers: getAuthHeaders()
    });
    if (response.status === 401) {
      handleAuthUnauthorized();
      return null;
    }
    if (!response.ok) return null;
    const data = await response.json();
    if (data.user) {
      localStorage.setItem("frontwing_user", JSON.stringify(data.user));
    }
    return data.user || null;
  } catch {
    return null;
  }
}

export async function fetchBackfillStatus(sessionId) {
  const backendUrl = getBackendUrl();
  try {
    const response = await sessionFetch(`${backendUrl}/sessions/backfill-status/${encodeURIComponent(sessionId)}`, {
      method: "GET",
      headers: getAuthHeaders()
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    console.warn(`[API Client] Failed to fetch backfill status for ${sessionId}:`, err);
    return null;
  }
}

export function submitStrategyQuery(question, conversationId, context = {}, signal) {
  return submitTurn("strategy", question, conversationId, context, signal);
}

export async function fetchHeroCurrent(signal) {
  const backendUrl = getBackendUrl();
  try {
    const response = await sessionFetch(`${backendUrl}/hero/current`, {
      cache: "no-cache",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    if (!signal?.aborted) console.warn("[API Client] Failed to fetch current hero content:", err);
    return null;
  }
}

export async function fetchEditorialCurrent(signal) {
  const backendUrl = getBackendUrl();
  try {
    const response = await sessionFetch(`${backendUrl}/editorial/current`, {
      cache: "no-cache",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (err) {
    if (!signal?.aborted) console.warn("[API Client] Failed to fetch current editorial content:", err);
    return null;
  }
}

// The timing worker may still be warming up when the first calendar read arrives.
// Retry only public, idempotent catalogue reads and honour cancellation on navigation.
async function readBattleCatalogue(path, signal) {
  return withArchive("ghost-battle/" + path, () => loadBattleCatalogue(path, signal), signal);
}

async function loadBattleCatalogue(path, signal) {
  const url = getBackendUrl() + "/ghost-battle/" + path;
  const options = {
    headers: getAuthHeaders(),
    cache: "no-cache",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(65000)]) : AbortSignal.timeout(65000),
  };
  const read = () => sessionFetch(url, options);
  let response;
  try {
    response = await read();
  } catch (error) {
    if (signal?.aborted || !(error instanceof TypeError)) throw error;
  }
  if (!response || [500, 502, 503, 504].includes(response.status)) {
    await new Promise(resolve => setTimeout(resolve, 900));
    signal?.throwIfAborted();
    response = await read();
  }
  if (response.status === 401) {
    handleAuthUnauthorized();
    throw new Error("Authentication required to access Ghost Battle.");
  }
  if (!response.ok) throw Object.assign(new Error("The timing catalogue is temporarily unavailable."), { status: response.status });
  return response.json();
}

export function fetchGhostBattleYears(signal) {
  return readBattleCatalogue("available-years", signal);
}

export function fetchGhostBattleGPs(year, signal) {
  return readBattleCatalogue("available-gps?year=" + encodeURIComponent(year), signal);
}

export async function fetchGhostBattleRoster(sessionId, signal) {
  const roster = await readBattleCatalogue("drivers-teams?session_id=" + encodeURIComponent(sessionId), signal);
  return completeRoster(roster, signal);
}

export async function fetchGhostBattleData(sessionId, driverIds, options = {}) {
  const backendUrl = getBackendUrl();
  return cachedReplay(sessionId, driverIds, async () => {
    // The gateway permits 150 s for a cold telemetry load. Do not spawn
    // duplicate, rate-limited POSTs while a previous one is warming up.
    const deadline = AbortSignal.timeout(155_000);
    const response = await sessionFetch(`${backendUrl}/ghost-battle/data`, {
      method: "POST",
      headers: getAuthHeaders(),
      signal: options.signal ? AbortSignal.any([deadline, options.signal]) : deadline,
      body: JSON.stringify({ session_id: sessionId, driver_ids: driverIds })
    });
    if (response.status === 401) {
      handleAuthUnauthorized();
      throw new Error("Authentication required to access Ghost Battle.");
    }
    if (!response.ok) {
      const errJson = await response.json().catch(() => ({}));
      throw Object.assign(new Error(errJson.message || "Failed to load Ghost Battle telemetry simulation."), {status: response.status});
    }
    return await response.json();
  }, options);
}




