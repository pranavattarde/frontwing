const { randomUUID } = require('node:crypto');
const { pool } = require('../config/db');
const { redisClient } = require('../config/redis');
const { HistoryService } = require('./history.service');
const { startWorker: startQueue } = require('./investigation-worker');

let worker;

async function enqueue(workspace, owner, input, id) {
  const existing = await HistoryService.resolveThread(input.conversation_id, owner);
  const threadKey = existing?.conversation_id || existing?.id || input.conversation_id || id;
  const { rows } = await pool.query(`
    INSERT INTO investigation_jobs(id,user_id,workspace,request,thread_key,trace_id)
    VALUES ($1,$2,$3,$4,$5,$1) ON CONFLICT(id) DO UPDATE SET id=excluded.id
    WHERE investigation_jobs.user_id=excluded.user_id AND investigation_jobs.workspace=excluded.workspace
      AND investigation_jobs.request=excluded.request
    RETURNING id AS job_id,state`, [id, owner, workspace, input, threadKey]);
  if (!rows.length) throw Object.assign(new Error('Request identifier is already in use'), { status: 409 });
  if (rows[0].state === 'queued') worker?.notify();
  return rows[0];
}

async function savedTurn(owner, id) {
  const { rows } = await pool.query(`SELECT i.id,c.conversation_id,c.response,c.context->>'cached' AS cached FROM conversations c
    JOIN investigations i ON i.user_id=c.user_id AND (i.conversation_id=c.conversation_id OR i.id::text=c.conversation_id)
    WHERE c.user_id=$1 AND c.request_id=$2 LIMIT 1`, [owner, id]);
  const turn = rows[0];
  return turn ? { ...turn.response, cached: turn.cached === 'true', id: turn.id, conversation_id: turn.conversation_id, persistence: 'saved' } : null;
}

async function currentJob(req, res, next) {
  try {
    const thread = req.query.thread;
    const workspace = req.query.workspace;
    if ((thread && (typeof thread !== 'string' || thread.length > 100)) ||
        (workspace && !['engineer','strategy'].includes(workspace))) {
      return res.status(400).json({ error: 'Invalid investigation filter' });
    }
    const { rows } = await pool.query(`SELECT id AS job_id, workspace, thread_key, created_at,
        request->>'question' AS question, request->'context' AS context, request->>'conversation_id' AS conversation_id
      FROM investigation_jobs WHERE user_id=$1 AND state IN ('queued','running')
        AND ($2::text IS NULL OR workspace=$2) AND ($3::text IS NULL OR thread_key=$3 OR request->>'conversation_id'=$3)
      ORDER BY created_at DESC,id DESC LIMIT 1`, [req.user.id, workspace || null, thread || null]);
    res.set('Cache-Control','no-store').json({ job: rows[0] || null });
  } catch (error) { next(error); }
}

async function getJob(req, res, next) {
  try {
    // Keep the UUID primary key index usable on every poll. An invalid URL
    // should be indistinguishable from a missing job without a database trip.
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(req.params.id))
      return res.status(404).json({ error: 'Job unavailable' });
    const { rows } = await pool.query(`SELECT id AS job_id,state,error,created_at,updated_at
      FROM investigation_jobs WHERE id=$1 AND user_id=$2`, [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Job unavailable' });
    const job = rows[0];
    if (job.state === 'completed') job.result = await savedTurn(req.user.id, job.job_id);
    res.set('Cache-Control', 'no-store').json(job);
  } catch (error) { next(error); }
}

async function runOne(investigate) {
  const lease = randomUUID();
  const { rows } = await pool.query(`
    WITH candidate AS (
      SELECT j.id FROM investigation_jobs j
      WHERE (j.state='queued' AND j.next_run<=now() OR j.state='running' AND j.lease_until<now())
        AND NOT EXISTS (SELECT 1 FROM investigation_jobs older WHERE older.user_id=j.user_id
          AND older.thread_key=j.thread_key AND older.state IN ('running','queued')
          AND (older.created_at,older.id)<(j.created_at,j.id))
      ORDER BY j.next_run,j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1
    ) UPDATE investigation_jobs j SET state='running', attempts=attempts+1,lease=$1,
      lease_until=now()+interval '135 seconds',updated_at=now() FROM candidate WHERE j.id=candidate.id RETURNING j.*`, [lease]);
  if (!rows.length) return false;
  const job = rows[0];
  let state = 'completed';
  let message = null;
  let prerequisite = null;
  let delay = 5;
  let report = null;
  try {
    // A worker can disappear between committing the turn and acknowledging
    // the job. The deadline limits new analysis, not recovery of a saved turn.
    report = await savedTurn(job.user_id, job.id);
    const deadline = job.created_at.getTime() + 15 * 60 * 1000;
    if (!report && job.prerequisite && Date.now() < deadline) {
      const backfill = await pool.query('SELECT state FROM telemetry_jobs WHERE session_id=$1', [job.prerequisite]);
      const status = backfill.rows[0]?.state;
      // A terminal telemetry job can still yield recorded lap times and classification.
      if (['running', 'queued'].includes(status)) prerequisite = job.prerequisite;
    }
    if (!prerequisite && !report) {
      const timeLeft = deadline - Date.now();
      if (timeLeft <= 0) throw Object.assign(new Error(), { status: 408 });
      const result = await investigate(job.workspace, job.user_id, job.request, job.id, {
        timeoutMs: Math.min(120000, timeLeft), lease
      });
      report = result;
      if (['backfilling','in_progress','backfill_in_progress'].includes(result.status)) {
        prerequisite = result.session_id || result.job?.session_id;
        if (!prerequisite) throw Object.assign(new Error(), { status: 422 });
      }
    }
    if (prerequisite) { state = 'queued'; delay = 10; }
  } catch (error) {
    const retry = job.attempts < 3 && (!error.status || error.status >= 500);
    state = retry ? 'queued' : 'failed';
    message = retry ? null : (error.status === 408 ? 'Investigation deadline reached' : 'Investigation could not be completed');
  }
  await pool.query(`UPDATE investigation_jobs SET state=$3,error=$4,prerequisite=$5,
    answer_cached=$7,provider_cost_usd=$8,next_run=now()+make_interval(secs=>$6),lease=NULL,lease_until=NULL,updated_at=now()
    WHERE id=$1 AND lease=$2`, [job.id, lease, state, message, prerequisite, delay,
    report?.cached ?? null, report?.provider_usage?.estimated_cost_usd ?? null]);
  console.info(JSON.stringify({ event: 'investigation_job', trace_id: job.trace_id, state, attempts: job.attempts,
    elapsed_ms: Date.now()-job.created_at.getTime() }));
  return true;
}

async function nextDelay() {
  // Only the oldest pending job per conversation can progress. A follow-up
  // waiting behind a delayed retry must not trigger a tight claim loop.
  const { rows: [row] } = await pool.query(`
    WITH heads AS (
      SELECT DISTINCT ON (user_id,thread_key)
        CASE WHEN state='running' THEN lease_until ELSE next_run END AS due
      FROM investigation_jobs WHERE state IN ('running','queued')
      ORDER BY user_id,thread_key,created_at,id
    )
    SELECT ceil(extract(epoch FROM min(due)-now())*1000) AS delay FROM heads`);
  return row.delay == null ? null : Math.max(100, Number(row.delay));
}

function startWorker(investigate) {
  worker?.stop();
  let cleanupAt = 0;
  const current = startQueue({
    redis: redisClient,
    nextDelay,
    async run() {
      if (Date.now() >= cleanupAt) {
        await pool.query("DELETE FROM investigation_jobs WHERE state IN ('completed','failed') AND updated_at < now()-interval '24 hours'");
        await pool.query("DELETE FROM request_budgets WHERE expires_at <= now()");
        cleanupAt = Date.now() + 3600000;
      }
      return runOne(investigate);
    }
  });
  worker = current;
  return () => {
    if (worker === current) worker = undefined;
    current.stop();
  };
}
module.exports = { enqueue, savedTurn, currentJob, getJob, runOne, startWorker };
