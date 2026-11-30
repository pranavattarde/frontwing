const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { pool } = require('../src/config/db');
const { enqueue, runOne, savedTurn } = require('../src/services/investigation-jobs');
const { HistoryService } = require('../src/services/history.service');

async function run() {
  const id = randomUUID();
  const { rows: [user] } = await pool.query("INSERT INTO users (email,password_hash) VALUES ($1,'fixture') RETURNING id", [id + '@example.invalid']);
  try {
    const input = { question: 'Compare the classified finishers', conversation_id: randomUUID(), request_id: id };
    await Promise.all([enqueue('engineer', user.id, input, id), enqueue('engineer', user.id, input, id)]);
    await pool.query("UPDATE investigation_jobs SET state='running', lease=$2, lease_until=now()-interval '1 second' WHERE id=$1", [id,randomUUID()]);
    let calls = 0;
    const execute = async (workspace, owner, request, requestId, { lease }) => {
      assert.equal(owner, user.id);
      assert.equal(workspace, 'engineer');
      calls++;
      return HistoryService.saveInvestigation({ user_id:owner, conversation_id:request.conversation_id,
        question:request.question, ai_response:{ final_answer:'Fixture classification' }, request_id:requestId, lease });
    };
    assert.equal(await runOne(execute), true);
    const answer = await savedTurn(user.id,id);
    assert.equal(answer.final_answer, 'Fixture classification');
    // Reclaim after the turn committed but before the worker acknowledged completion.
    await pool.query("UPDATE investigation_jobs SET state='running', lease_until=now()-interval '1 second' WHERE id=$1", [id]);
    await runOne(execute);
    assert.equal(calls,1);
    const { rows: [job] } = await pool.query('SELECT state,attempts FROM investigation_jobs WHERE id=$1',[id]);
    assert.equal(job.state,'completed');
    assert.equal(job.attempts,2);
    assert.equal((await pool.query('SELECT id FROM conversations WHERE user_id=$1 AND request_id=$2',[user.id,id])).rowCount,1);
    console.log('Expired lease and post-commit retry restored one saved turn');
  } finally {
    await pool.query('DELETE FROM users WHERE id=$1', [user.id]);
  }
}
run().catch(error => { console.error(error); process.exitCode=1; }).finally(() => pool.end());
