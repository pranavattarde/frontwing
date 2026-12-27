const prefix = "frontwing_pending:";
const ttl = 16 * 60 * 1000;

function key(workspace, thread) {
  try {
    const owner = JSON.parse(localStorage.getItem("frontwing_user"))?.id;
    return owner ? prefix + [owner, workspace, thread].join(":") : null;
  } catch { return null; }
}

export function pendingTurn(workspace, thread) {
  const name = key(workspace, thread);
  if (!name) return null;
  try {
    const entry = JSON.parse(sessionStorage.getItem(name));
    if (entry && Date.now() - entry.created < ttl) return entry;
  } catch { /* discard interrupted or older drafts */ }
  sessionStorage.removeItem(name);
  return null;
}

export function beginTurn(workspace, thread, question, context = {}) {
  const name = key(workspace, thread);
  if (!name) throw new Error("Sign in to start an investigation.");
  const existing = pendingTurn(workspace, thread);
  // A retry keeps the original request ID. An edit, including the same
  // question about a different race, must never pick up an older answer.
  if (existing?.question === question &&
      JSON.stringify(existing.context) === JSON.stringify(context)) return existing;
  const entry = { id: crypto.randomUUID(), created: Date.now(), thread, question, context };
  sessionStorage.setItem(name, JSON.stringify(entry));
  return entry;
}

export function acceptTurn(workspace, thread, id) {
  const entry = pendingTurn(workspace, thread);
  if (entry?.id !== id || entry.accepted) return;
  sessionStorage.setItem(key(workspace, thread), JSON.stringify({ ...entry, accepted: true }));
}

export function restoreTurn(workspace, thread, job) {
  const name = key(workspace, thread);
  if (!name) return null;
  const entry = { id: job.job_id, created: Date.parse(job.created_at), thread, question: job.question,
    context: job.context || {}, accepted: true };
  sessionStorage.setItem(name, JSON.stringify(entry));
  return entry;
}

export function finishTurn(workspace, thread, id) {
  const entry = pendingTurn(workspace, thread);
  if (entry && (!id || id === entry.id)) sessionStorage.removeItem(key(workspace, thread));
}

export function clearPendingTurns() {
  for (const name of Object.keys(sessionStorage)) if (name.startsWith(prefix)) sessionStorage.removeItem(name);
}
