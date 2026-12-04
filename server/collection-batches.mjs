import { randomUUID } from 'node:crypto';

import {
  BATCH_SETTINGS,
  batchName,
  batchRecord,
  canonicalBatch,
  mergeBatchAliases,
} from './collection-batch-domain.mjs';
import { CONCEPT_TASKS, conceptTaskRows } from './concept-monitor-tasks.mjs';
import { mergeConceptKeywordSettings } from './concept-keyword-management.mjs';

export function validateBatchMerge(input) {
  if (!Array.isArray(input.batches) || input.batches.length < 2 || input.batches.length > 50 ||
    input.batches.some(name => typeof name !== 'string' || !batchName(name) || batchName(name).length > 100) ||
    typeof input.target !== 'string' || !batchName(input.target) || batchName(input.target).length > 100 ||
    !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
    throw new Error('请选择2～50个批次，并填写不超过100字的目标批次名称');
}

export function createCollectionBatchAction({
  pool,
  sql,
  putDocument,
  lock,
  unlock,
  requireAdmin,
}) {
  return async function merge(input, user, { jobId } = {}) {
    requireAdmin(user);
    validateBatchMerge(input);
    const c = await pool.connect();
    let held = false;
    let transactionStarted = false;
    try {
      held = await lock(c, 'workspace-reads', { waitMs: 90_000 });
      if (!held) {
        const error = new Error('等待后台索引完成后继续合并');
        error.retryable = true;
        throw error;
      }
      await c.query('BEGIN');
      transactionStarted = true;
      let job;
      if (jobId) {
        job = (await c.query('SELECT * FROM research_jobs WHERE id=$1 FOR UPDATE', [jobId])).rows[0];
        if (!job || job.cancelled) {
          await c.query('COMMIT');
          return { cancelled: true };
        }
        if (job.checkpoint?.mergeResult) {
          await c.query('COMMIT');
          return job.checkpoint.mergeResult;
        }
      }
      const previous = (
        await c.query(
          'SELECT value FROM workspace_documents WHERE name=$1 FOR UPDATE',
          [BATCH_SETTINGS],
        )
      ).rows[0]?.value || { revision: 0, aliases: {}, history: [] };
      if (input.expectedRevision !== previous.revision)
        throw new Error('批次已发生变化，请刷新看板后重新选择');
      const sources = [
        ...new Set(
          input.batches.map((name) => canonicalBatch(name, previous.aliases)),
        ),
      ];
      if (sources.length < 2) throw new Error('所选批次已经合并，请刷新看板');
      const saved = (
        await c.query(
          "SELECT payload FROM workspace_statistic_rows WHERE kind='concept-monitor' AND market='ALL' AND variant='all'",
        )
      ).rows;
      const registry = (await c.query('SELECT value FROM workspace_documents WHERE name=$1', [CONCEPT_TASKS])).rows[0]?.value;
      const available = new Set(conceptTaskRows(saved.map(row => row.payload), registry, previous, 'ALL')
        .map(row => canonicalBatch(row.batch, previous.aliases)));
      if (sources.some((name) => !available.has(name)))
        throw new Error('所选批次已不存在，请刷新看板');
      const { aliases, target } = mergeBatchAliases(
        previous.aliases,
        sources,
        input.target,
      );
      const keywordMembership = await mergeConceptKeywordSettings(c, previous, sources, target, aliases, sql);
      const changed = { keywords: 0, ads: 0 };
      // Rewrite only current affiliations. Related records are retained, never moved by proximity.
      // The identity map also covers not-yet-indexed data and late writes from old jobs.
      for (const kind of ['keywords', 'ads']) {
        let cursor = '';
        for (;;) {
          const rows = (
            await c.query(
              'SELECT id,source_key,payload FROM workspace_read_rows WHERE collection=$1 AND id>$2 ORDER BY id LIMIT 200',
              [kind, cursor],
            )
          ).rows;
          const keys = rows
            .filter((row) => {
              const old = batchRecord(kind, row.payload, previous.aliases);
              const names =
                kind === 'keywords' ? [old.batch] : old.collectionBatches;
              return names.some((name) => sources.includes(name));
            })
            .map((row) => row.source_key);
          const key = kind === 'keywords' ? 'natural_key' : 'name';
          const table =
            kind === 'keywords' ? 'research_keywords' : 'workspace_documents';
          const value = kind === 'keywords' ? 'data' : 'value';
          const currentRows = keys.length
            ? (
                await c.query(
                  `SELECT ${key} AS source_key,${value} AS value FROM ${table} WHERE ${key} IN (${keys.map((_, i) => '$' + (i + 1)).join(',')}) ORDER BY ${key} FOR UPDATE`,
                  keys,
                )
              ).rows
            : [];
          const pending = [];
          for (const row of currentRows) {
            const current = row.value;
            const updated = batchRecord(kind, current, aliases);
            if (
              JSON.stringify(
                kind === 'keywords' ? current.batch : current.collectionBatches,
              ) ===
              JSON.stringify(
                kind === 'keywords' ? updated.batch : updated.collectionBatches,
              )
            )
              continue;
            pending.push([row.source_key, updated]);
            changed[kind]++;
          }
          if (pending.length)
            await c.query(
              sql(
                `INSERT INTO ${table}(${key},${value}) VALUES ${pending.map((_, i) => `($${i * 2 + 1},$${i * 2 + 2})`).join(',')} ON CONFLICT(${key}) DO UPDATE SET ${value}=EXCLUDED.${value}${kind === 'ads' ? ',revision=workspace_documents.revision+1' : ''}`,
                `INSERT INTO ${table}(${key},${value}) VALUES ${pending.map((_, i) => `($${i * 2 + 1},$${i * 2 + 2})`).join(',')} ON DUPLICATE KEY UPDATE ${value}=VALUES(${value})${kind === 'ads' ? ',revision=revision+1' : ''}`,
              ),
              pending.flat(),
            );
          if (rows.length < 200) break;
          cursor = rows.at(-1).id;
        }
      }
      const revision = previous.revision + 1;
      const event = {
        id: randomUUID(),
        ...(jobId ? { jobId } : {}),
        at: new Date().toISOString(),
        actor: user.id,
        batches: sources,
        target,
        changed,
      };
      await putDocument(
        'workspace_documents',
        BATCH_SETTINGS,
        { ...previous, revision, aliases, ...(keywordMembership ? { keywordMembership } : {}), history: [...(previous.history || []), event] },
        false,
        c,
      );
      await putDocument(
        'workspace_documents',
        'read:concept-monitor-version',
        { version: 0 },
        false,
        c,
      );
      const result = {
        target,
        revision,
        changed,
        batches: sources,
        refreshPending: true,
      };
      if (job) {
        const finishedAt = new Date().toISOString();
        await c.query("UPDATE research_jobs SET status='completed',checkpoint=$2,updated_at=now() WHERE id=$1", [jobId, {
          ...job.checkpoint, phase: 'completed', mergeResult: result, finishedAt, nextRunAt: 0,
          logs: [...(job.checkpoint.logs || []), `已合并到“${target}”；汇总将在后台更新`],
        }]);
      }
      await c.query('COMMIT');
      return result;
    } catch (error) {
      if (transactionStarted) await c.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      if (held) await unlock(c, 'workspace-reads');
      c.release();
    }
  };
}
