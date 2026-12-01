const jobs = require('./investigation-jobs');
const { fetchAI } = require('./ai-client');
const { randomUUID } = require('node:crypto');
const { HistoryService } = require('./history.service');
const { CacheService } = require('./cache.service');

async function investigate(workspace, owner, input, requestId, options = {}) {
  const thread = await HistoryService.resolveThread(input.conversation_id, owner);
  const replay = await jobs.savedTurn(owner, requestId);
  if (replay) return replay;
  const history = await HistoryService.contextFor(thread, owner);
  const payload = {
    question: input.question || input.prompt, session_id: input.session_id || input.session || null,
    driver_id: input.driver_id, drivers: input.drivers, grand_prix: input.grand_prix,
    season: input.season, context: input.context || {}, history
  };
  const key = await CacheService.key(workspace, owner, payload);
  const cached = await CacheService.get(key);
  let data = cached ? { ...cached, provider_usage: { trace_id:requestId, calls:[], model_cache_hits:0, estimated_cost_usd:0 } } : null;
  if (!data) {
    const start = Date.now();
    const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
    const response = await fetchAI(`${base}/${workspace}/query`, {
      method: 'POST', signal: AbortSignal.timeout(options.timeoutMs || 120000),
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId,
        'X-FrontWing-Deadline': String((Date.now() + (options.timeoutMs || 120000)) / 1000) },
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw Object.assign(new Error('Analysis service unavailable'), {status: response.status});
    data = await response.json();
    console.info(JSON.stringify({event:'analysis_completed', workspace, requestId, duration_ms:Date.now()-start}));
    await CacheService.set(key, data);
  }
  if (['backfilling','in_progress','backfill_in_progress'].includes(data.status)) return data;
  const context = { ...payload.context, session_id: data.session_id || payload.session_id,
    driver_id: data.driver_id || data.drivers?.[0] || payload.driver_id,
    drivers: data.drivers, comparative_driver_id: data.drivers?.[1], driver_name: data.driver_name,
    season: data.season || payload.season, grand_prix: data.grand_prix || payload.grand_prix,
    query_type: data.query_type, type:workspace, cached: Boolean(cached) };
  const saved = await HistoryService.saveInvestigation({ user_id: owner, question:payload.question,
    ai_response:data, session:context.session_id || (workspace === 'strategy' ? 'Strategy' : null),
    provider_used:data.provider || (workspace === 'strategy' ? 'strategy-planner' : 'unknown'),
    investigation_metadata:context, conversation_id:thread?.id || input.conversation_id,
    request_id:requestId, lease:options.lease, expected_thread:thread?.id });
  return {...data, id:saved.id, conversation_id:saved.conversation_id, cached:Boolean(cached), persistence:'saved'};
}

async function handleQuery(workspace, req, res) {
  try {
    const id = req.body.request_id || randomUUID();
    if (req.get('Prefer') === 'respond-async') {
      const job = await jobs.enqueue(workspace, req.user.id, req.body, id);
      return res.status(202).location('/api/jobs/' + job.job_id).json(job);
    }
    return res.json(await investigate(workspace, req.user.id, req.body, id));
  } catch (error) {
    const status = error.name === 'TimeoutError' ? 504 : error.status || 503;
    console.error('[Investigation]', workspace, status, error.name);
    return res.status(status).json({error: status === 404 ? 'Investigation unavailable' : 'Investigation could not be completed and saved'});
  }
}
module.exports = { investigate, handleQuery };
