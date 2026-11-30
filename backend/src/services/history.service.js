const { randomUUID } = require('node:crypto');
const { pool } = require('../config/db');

async function transaction(action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

class HistoryService {
  static async resolveThread(id, owner, db = pool) {
    if (!owner) throw Object.assign(new Error('Authentication required'), { status: 401 });
    if (!id) return null;
    const result = await db.query(
      'SELECT id, conversation_id, user_id FROM investigations WHERE id::text = $1 OR conversation_id = $1 ORDER BY (id::text = $1) DESC, (user_id = $2) DESC NULLS LAST LIMIT 1',
      [id, owner]
    );
    const row = result.rows[0];
    if (row && row.user_id !== owner) throw Object.assign(new Error('Investigation unavailable'), { status: 404 });
    return row || null;
  }

  static async contextFor(thread, owner) {
    if (!thread) return [];
    const result = await pool.query(
      'SELECT question, answer, context FROM (SELECT id, question, answer, context FROM conversations WHERE conversation_id = ANY($1) AND user_id = $2 ORDER BY id DESC LIMIT 20) recent ORDER BY id',
      [[thread.id, thread.conversation_id], owner]
    );
    return result.rows;
  }

  static async saveInvestigation(dto) {
    const { user_id: owner, question, ai_response: response, session, conversation_id: suppliedId,
      provider_used: provider = 'unknown', investigation_metadata: context = {}, request_id: requestId = randomUUID() } = dto;
    if (!owner) throw Object.assign(new Error('Authentication required'), { status: 401 });
    const requested = suppliedId || randomUUID();
    return transaction(async db => {
      if (dto.lease) {
        const job = await db.query('SELECT id FROM investigation_jobs WHERE id=$1 AND lease=$2 AND lease_until>now() FOR UPDATE', [requestId,dto.lease]);
        if (!job.rowCount) throw Object.assign(new Error('Job expired'), {status:409});
      }
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [owner + ':' + requestId]);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [requested]);
      let thread = await this.resolveThread(requested, owner, db);
      const cid = thread?.conversation_id || thread?.id || requested;
      const replay = await db.query('SELECT conversation_id FROM conversations WHERE user_id=$1 AND request_id=$2', [owner, requestId]);
      if (replay.rowCount) return this.resolveThread(replay.rows[0].conversation_id, owner, db);
      if (dto.expected_thread && thread?.id !== dto.expected_thread)
        throw Object.assign(new Error('Investigation unavailable'), {status:404});
      if (thread) {
        const locked = await db.query('SELECT id FROM investigations WHERE id=$1 AND user_id=$2 FOR UPDATE', [thread.id,owner]);
        if (!locked.rowCount) throw Object.assign(new Error('Investigation unavailable'), {status:404});
        await db.query('UPDATE investigations SET timestamp=now(), ai_response=$1, session=COALESCE($2,session), investigation_metadata=$3, provider_used=$4 WHERE id=$5 AND user_id=$6',
          [response, session, context, provider, thread.id, owner]);
      } else {
        const inserted = await db.query('INSERT INTO investigations (user_id, question, ai_response, session, investigation_metadata, provider_used, conversation_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, conversation_id',
          [owner, question, response, session, context, provider, cid]);
        thread = inserted.rows[0];
      }
      const answer = response.final_answer || response.executive_summary || response.whatif_simulation?.analysis_summary ||
        response.strategy_report?.what_happened?.narrative || response.investigation_report?.['Executive Summary'] || '';
      await db.query('INSERT INTO conversations (conversation_id, user_id, question, answer, context, response, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [cid, owner, question, answer, context, response, requestId]);
      return { id: thread.id, conversation_id: cid };
    });
  }

  static async getHistory(
    userId,
    params = {}
  ) {
    const limit = params.limit || 50;
    const offset = params.offset || 0;
    const values = [userId];
    let queryWhere = 'WHERE i.user_id = $1';

    if (params.saved) queryWhere += ' AND EXISTS (SELECT 1 FROM saved_investigations b WHERE b.investigation_id=i.id AND b.user_id=i.user_id)';
    if (params.session) {
      values.push(params.session);
      queryWhere += ` AND i.session = $${values.length}`;
    }

    if (params.search) {
      values.push(`%${params.search}%`);
      queryWhere += ` AND (i.question ILIKE $${values.length} OR i.display_title ILIKE $${values.length})`;
    }

    if (params.group_id) {
      if (params.group_id === 'null' || params.group_id === 'ungrouped') {
        queryWhere += ` AND i.group_id IS NULL`;
      } else {
        values.push(params.group_id);
        queryWhere += ` AND i.group_id = $${values.length}`;
      }
    }

    const countResult = params.preview ? null : await pool.query(
      `SELECT COUNT(*) FROM investigations i ${queryWhere}`,
      values
    );
    const total = countResult ? Number(countResult.rows[0].count) : undefined;

    values.push(limit);
    const limitIndex = values.length;
    values.push(offset);
    const offsetIndex = values.length;

    const query = `
      SELECT 
        i.id, i.question, i.session, i.timestamp, i.pinned, i.group_id, i.provider_used, i.conversation_id, i.investigation_metadata,
        COALESCE(i.display_title, i.question) as display_title,
        g.name as group_name,
        CASE WHEN si.id IS NOT NULL THEN true ELSE false END as is_saved
      FROM investigations i
      LEFT JOIN investigation_groups g ON i.group_id = g.id
      LEFT JOIN saved_investigations si 
        ON i.id = si.investigation_id AND si.user_id = $1
      ${queryWhere}
      ORDER BY ${params.recent ? '' : 'i.pinned DESC,'} i.timestamp DESC, i.id DESC
      LIMIT $${limitIndex} OFFSET $${offsetIndex}
    `;

    const result = await pool.query(query, values);
    return {
      investigations: result.rows,
      total,
    };
  }

  static async getInvestigationById(
    id,
    userId
  ) {
    if (!userId) return null;
    const result = await pool.query(
      `SELECT i.*, COALESCE(i.display_title, i.question) as display_title, g.name as group_name,
       EXISTS (SELECT 1 FROM saved_investigations s WHERE s.investigation_id=i.id AND s.user_id=$2) as is_saved
       FROM investigations i LEFT JOIN investigation_groups g ON i.group_id=g.id AND g.user_id=i.user_id
       WHERE (i.id::text=$1 OR i.conversation_id=$1) AND i.user_id=$2 LIMIT 1`, [id, userId]);
    if (result.rows.length === 0) {
      return null;
    }

    const investigation = result.rows[0];
    const canonicalCid = investigation.conversation_id || investigation.id.toString();

    // Query all turns from conversations ordered chronologically
    const turnsRes = await pool.query(
      `SELECT id, conversation_id, question, answer, context, response, timestamp
       FROM conversations
       WHERE (conversation_id = $1 OR conversation_id = $2) AND user_id = $3
       ORDER BY id ASC`,
      [canonicalCid, investigation.id.toString(), userId]
    );

    if (turnsRes.rows.length > 0) {
      investigation.turns = turnsRes.rows.map(r => ({
        id: r.id,
        conversation_id: r.conversation_id,
        question: r.question,
        answer: r.answer,
        context: r.context,
        response: r.response || { final_answer: r.answer },
        timestamp: r.timestamp
      }));
    } else {
      investigation.turns = [
        {
          id: 1,
          conversation_id: canonicalCid,
          question: investigation.question,
          answer: investigation.ai_response?.final_answer || investigation.ai_response?.executive_summary || '',
          context: investigation.investigation_metadata,
          response: investigation.ai_response,
          timestamp: investigation.timestamp
        }
      ];
    }

    return investigation;
  }

  static async updateInvestigation(id, userId, updates = {}) {
    let groupGuard = '';
    const fields = [];
    const values = [id, userId];
    let idx = 3;

    if (typeof updates.pinned === 'boolean') {
      fields.push(`pinned = $${idx++}`);
      values.push(updates.pinned);
    }

    if (updates.display_title !== undefined) {
      const cleanTitle = typeof updates.display_title === 'string' ? updates.display_title.trim() : null;
      fields.push(`display_title = $${idx++}`);
      values.push(cleanTitle || null);
    }

    if (updates.group_id !== undefined) {
      const cleanGroupId = updates.group_id ? updates.group_id : null;
      fields.push(`group_id = $${idx++}`);
      values.push(cleanGroupId);
      if (cleanGroupId) groupGuard = `AND EXISTS (SELECT 1 FROM investigation_groups WHERE id=$${idx-1} AND user_id=$2)`;

    }

    if (fields.length === 0) {
      return this.getInvestigationById(id, userId);
    }

    const query = `
      UPDATE investigations
      SET ${fields.join(', ')}
      WHERE id = $1 AND user_id = $2 ${groupGuard}
      RETURNING *, COALESCE(display_title, question) as display_title
    `;

    const result = await pool.query(query, values);
    if (result.rows.length === 0) {
      return null;
    }

    return this.getInvestigationById(id, userId);
  }

  static async deleteInvestigation(id, userId) {
    return transaction(async db => {
      const deleted = await db.query('DELETE FROM investigations WHERE (id::text=$1 OR conversation_id=$1) AND user_id=$2 RETURNING id, conversation_id', [id, userId]);
      for (const row of deleted.rows) {
        await db.query('DELETE FROM investigation_jobs WHERE user_id=$1 AND thread_key=ANY($2)', [userId,[row.id,row.conversation_id]]);
        await db.query('DELETE FROM conversations WHERE conversation_id=ANY($1) AND user_id=$2', [[row.id, row.conversation_id], userId]);
      }
      return deleted.rowCount > 0;
    });
  }

  static async toggleSaveInvestigation(userId, id, desired) {
    return transaction(async db => {
      const thread = await db.query('SELECT id FROM investigations WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, userId]);
      if (!thread.rowCount) return null;
      if (desired === undefined) {
        const existing = await db.query('SELECT 1 FROM saved_investigations WHERE user_id=$1 AND investigation_id=$2', [userId,id]);
        desired = !existing.rowCount;
      }
      if (desired) {
        await db.query('INSERT INTO saved_investigations (user_id,investigation_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId,id]);
      } else {
        await db.query('DELETE FROM saved_investigations WHERE user_id=$1 AND investigation_id=$2', [userId,id]);
      }
      return { saved: desired };
    });
  }

  // --- Investigation Groups ---

  static async getGroups(userId) {
    const result = await pool.query(
      `SELECT 
         g.id, 
         g.name, 
         g.created_at, 
         COUNT(i.id)::int as count
       FROM investigation_groups g
       LEFT JOIN investigations i ON g.id = i.group_id AND i.user_id = $1
       WHERE g.user_id = $1
       GROUP BY g.id, g.name, g.created_at
       ORDER BY g.name ASC`,
      [userId]
    );
    return result.rows;
  }

  static async createGroup(userId, name) {
    const trimmed = (name || '').trim();
    if (!trimmed) {
      throw new Error('Group name cannot be empty');
    }

    const result = await pool.query(
      `INSERT INTO investigation_groups (user_id, name)
       VALUES ($1, $2)
       ON CONFLICT (user_id, name) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [userId, trimmed]
    );

    return result.rows[0];
  }

  static async deleteGroup(userId, groupId) {
    // Ungroup all investigations currently assigned to this group
    await pool.query(
      `UPDATE investigations SET group_id = NULL WHERE group_id = $1 AND user_id = $2`,
      [groupId, userId]
    );

    const result = await pool.query(
      `DELETE FROM investigation_groups WHERE id = $1 AND user_id = $2 RETURNING id`,
      [groupId, userId]
    );

    return (result.rowCount ?? 0) > 0;
  }

  static async renameGroup(userId, groupId, name) {
    const trimmed = (name || '').trim();
    if (!trimmed) {
      throw new Error('Group name cannot be empty');
    }

    const result = await pool.query(
      `UPDATE investigation_groups 
       SET name = $1, updated_at = CURRENT_TIMESTAMP 
       WHERE id = $2 AND user_id = $3 
       RETURNING *`,
      [trimmed, groupId, userId]
    );

    return result.rows[0] || null;
  }
}

module.exports = {
  HistoryService
};
