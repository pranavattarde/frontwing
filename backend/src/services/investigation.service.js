const { fetchAI } = require('./ai-client');
const { randomUUID } = require('node:crypto');
const { HistoryService } = require('./history.service');
const { CacheService } = require('./cache.service');

async function investigate(workspace, owner, input, requestId) {
  const thread = await HistoryService.resolveThread(input.conversation_id, owner);
  const history = await HistoryService.contextFor(thread, owner);
  const payload = {
    question: input.question || input.prompt, session_id: input.session_id || input.session || null,
    driver_id: input.driver_id, drivers: input.drivers, grand_prix: input.grand_prix,
    season: input.season, context: input.context || {}, history
  };
  const key = await CacheService.key(workspace, owner, payload);
  const cached = await CacheService.get(key);
  let data = cached;
  if (!data) {
    const start = Date.now();
    const base = process.env.AI_SERVICE_URL || 'https://pranav722-frontwing-ai-services.hf.space';
    const response = await fetchAI(`${base}/${workspace}/query`, {
      method: 'POST', signal: AbortSignal.timeout(120000),
      headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId },
      body: JSON.stringify(payload)
    });
    if (!response.ok) throw Object.assign(new Error('Analysis service unavailable'), {status: response.status});
    data = await response.json();
    console.info(JSON.stringify({event:'analysis_completed', workspace, requestId, duration_ms:Date.now()-start}));
    await CacheService.set(key, data);
  }
  if (['backfilling','in_progress','backfill_in_progress'].includes(data.status)) return data;
  const context = { ...payload.context, session_id: data.session_id || payload.session_id,
    driver_id: data.driver_id || payload.driver_id, driver_name: data.driver_name,
    season: data.season || payload.season, grand_prix: data.grand_prix || payload.grand_prix,
    query_type: data.query_type, type:workspace };
  const saved = await HistoryService.saveInvestigation({ user_id: owner, question:payload.question,
    ai_response:data, session:context.session_id || (workspace === 'strategy' ? 'Strategy' : null),
    provider_used:data.provider || (workspace === 'strategy' ? 'strategy-planner' : 'unknown'),
    investigation_metadata:context, conversation_id:thread?.id || input.conversation_id,
    request_id:requestId });
  return {...data, id:saved.id, conversation_id:saved.conversation_id, cached:Boolean(cached), persistence:'saved'};
}

async function handleQuery(workspace, req, res) {
  try {
    return res.json(await investigate(workspace, req.user.id, req.body, req.body.request_id || randomUUID()));
  } catch (error) {
    const status = error.name === 'TimeoutError' ? 504 : error.status || 503;
    console.error('[Investigation]', workspace, status, error.name);
    return res.status(status).json({error: status === 404 ? 'Investigation unavailable' : 'Investigation could not be completed and saved'});
  }
}
module.exports = { investigate, handleQuery };
