import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export function researchSignature(input) {
  const sorted = (values) =>
    [...new Set(values || [])].toSorted((a, b) => a.localeCompare(b));
  return JSON.stringify({
    batch: String(input.batch || '')
      .normalize('NFKC')
      .replaceAll(/\s+/g, ' ')
      .trim(),
    directionDescription: String(input.directionDescription || '')
      .normalize('NFKC')
      .replaceAll(/\s+/g, ' ')
      .trim(),
    seeds: sorted(
      (input.seeds || []).map((s) =>
        s.normalize('NFKC').replaceAll(/\s+/g, ' ').trim().toLowerCase(),
      ),
    ),
    markets: sorted(input.markets),
    sources: sorted(input.sources),
    depth: input.depth,
    limit: input.limit,
    sorftimeRequestLimit: input.sorftimeRequestLimit,
    semrushRefreshMetrics: input.semrushRefreshMetrics === true,
    socialTrends: input.socialTrends
      ? {
          sources: sorted(input.socialTrends.sources),
          maxPages: input.socialTrends.maxPages,
        }
      : null,
    existingRecords: input.existingRecords
      ? sorted(input.existingRecords.map((r) => `${r.market}|${r.id}`))
      : null,
  });
}

// Request IDs make transport retries idempotent; deliberate submissions queue independently.
// Existing completed runs remain history; they are never deleted or cancelled here.
export async function submitKeywordJob(
  value,
  requestId,
  { pool, lock, unlock, registerConceptTask, prepareConceptInput, reuseActive },
) {
  const connection = await pool.connect();
  let held = false;
  let transaction = false;
  try {
    for (let attempt = 0; attempt < 25 && !held; attempt++) {
      held = await lock(connection, 'keyword-submit');
      if (!held) await sleep(100);
    }
    if (!held) throw new Error('另一个关键词任务正在提交，请稍后重试');
    const previousResult = await connection.query(
      'SELECT * FROM research_jobs WHERE request_id=$1',
      [requestId],
    );
    const previous = previousResult.rows[0];
    if (previous) return { job: previous, reused: true, filteredKeywords: previous.input.filteredKeywords || [] };
    const active = await connection.query(
      "SELECT id,input FROM research_jobs WHERE status IN ('queued','running') AND cancelled=false",
    );
    const matching = reuseActive && active.rows.find(reuseActive);
    if (matching) {
      const result = await connection.query(
        'SELECT * FROM research_jobs WHERE id=$1',
        [matching.id],
      );
      const same = result.rows[0];
      if (same) return { job: same, reused: true, filteredKeywords: [] };
    }
    if (active.rows.length >= 20)
      throw new Error('后台已有20个待完成任务，请稍后提交');
    const id = randomUUID();
    if (registerConceptTask && (value.batch || value.conceptTask) && !value.existingRecords) {
      await connection.query('BEGIN');
      transaction = true;
    }
    if (prepareConceptInput && !value.existingRecords) value = await prepareConceptInput(value, connection);
    await connection.query(
      'INSERT INTO research_jobs(id,request_id,input,checkpoint) VALUES($1,$2,$3,$4)',
      [id, requestId, value, { submittedAt: new Date().toISOString() }],
    );
    const inserted = await connection.query(
      'SELECT * FROM research_jobs WHERE id=$1',
      [id],
    );
    if (transaction) {
      await registerConceptTask(value, inserted.rows[0], connection);
      await connection.query('COMMIT');
      transaction = false;
    }
    return {
      job: inserted.rows[0],
      reused: false,
      filteredKeywords: value.filteredKeywords || [],
    };
  } catch (error) {
    if (transaction) await connection.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    try {
      if (held) await unlock(connection, 'keyword-submit');
    } finally {
      connection.release();
    }
  }
}
