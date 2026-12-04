// Synthetic driver projection and relation-aggregation pressure; no real DB or providers.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { createConceptMonitor } from './concept-monitor.mjs';
import { conceptMemberKey } from './concept-members.mjs';
export async function runConceptMonitorPressure({
  onSample = () => {},
  yieldQueries = false,
} = {}) {
  const counts = { keywords: 40_000, products: 30_000, sites: 5000, ads: 5000 };
  const at = '2026-12-04T00:00:00.000Z';
  let peakHeapMiB = 0,
    marketsPublished = 0;
  const memberCounts = new Map(),
    summaryCounts = new Map();
  let summariesChecked = 0;
  const observe = () => {
    peakHeapMiB = Math.max(
      peakHeapMiB,
      process.memoryUsage().heapUsed / 1024 ** 2,
    );
    onSample();
  };
  const pool = {
    async query(statement, params = []) {
      if (yieldQueries) await setImmediate();
      observe();
      if (statement.includes('FROM workspace_read_rows')) {
        assert.ok(
          statement.includes('jsonb_build_object'),
          'Full source JSON must never reach the driver',
        );
        const [kind, after] = params;
        const start = after ? Number(after.slice(1)) + 1 : 0;
        const rows = [];
        for (
          let index = start;
          index < Math.min(start + 200, counts[kind]);
          index++
        ) {
          const id = `r${String(index).padStart(7, '0')}`;
          const payload = {
            id,
            market: ['US', 'MX', 'VN'][index % 3],
            dataNature: 'collected',
            firstSeenAt: at,
          };
          if (kind === 'keywords')
            Object.assign(payload, {
              batch: `Batch ${index % 120}`,
              collectedAt: at,
              productIds: [`r${String(index % 30_000).padStart(7, '0')}`],
              siteIds: [`r${String(index % 5000).padStart(7, '0')}`],
            });
          else
            Object.assign(payload, {
              lastCollectedAt: at,
              keywordIds: [`r${String(index % 40_000).padStart(7, '0')}`],
            });
          if (kind === 'products')
            payload.siteId = `r${String(index % 5000).padStart(7, '0')}`;
          if (kind === 'ads')
            Object.assign(payload, {
              siteIds: [`r${String(index % 5000).padStart(7, '0')}`],
              collectionBatches: [`Batch ${index % 120}`],
            });
          rows.push({ id, payload });
        }
        return { rows };
      }
      if (statement.startsWith('INSERT INTO workspace_statistic_rows')) {
        for (let start = 0; start < params.length; start += 6) {
          const market = params[start + 1],
            row = params[start + 5];
          for (const kind of Object.keys(counts)) {
            const key = conceptMemberKey(market, row.batch, kind);
            assert.deepEqual(
              memberCounts.get(key),
              [row[kind], row[`${kind}Today`], row[`${kind}Week`]],
              `member/summary mismatch: ${market}/${row.batch}/${kind}`,
            );
            memberCounts.delete(key);
          }
          summariesChecked++;
          summaryCounts.set(market, (summaryCounts.get(market) || 0) + 1);
        }
      }
      return { rows: [] };
    },
  };
  const putDocument = async (_table, name, value) => {
    observe();
    if (name.startsWith('read:statistics:concept-monitor:')) {
      marketsPublished++;
      const market = name.split(':')[3];
      assert.equal(value.total, summaryCounts.get(market));
    }
    if (name.startsWith('read:concept-members:')) {
      assert.ok(value.ids.length <= 80_000);
      const market = name.split(':')[2],
        kind = name.split(':').at(-1);
      const saved = new Set(value.ids);
      assert.equal(saved.size, value.ids.length);
      for (const id of value.ids) {
        const index = Number(id.slice(1));
        assert.ok(index < counts[kind]);
        assert.ok(market === 'ALL' || ['US', 'MX', 'VN'][index % 3] === market);
      }
      assert.ok(
        value.todayIds.every((id) => saved.has(id)) &&
          value.weekIds.every((id) => saved.has(id)),
      );
      memberCounts.set(name, [
        value.ids.length,
        value.todayIds.length,
        value.weekIds.length,
      ]);
    }
  };
  await createConceptMonitor({ pool, sql: (pg) => pg, putDocument }).rebuild(
    pool,
    'synthetic-pressure',
  );
  observe();
  assert.equal(memberCounts.size, 0);
  return {
    records: Object.values(counts).reduce((a, b) => a + b),
    logicalFullPayloadMiB: (80_000 * 65_536) / 1024 ** 2,
    peakHeapMiB,
    marketsPublished,
    summariesChecked,
    memberCountsMatch: true,
    externalCalls: 0,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  console.log(JSON.stringify(await runConceptMonitorPressure()));
