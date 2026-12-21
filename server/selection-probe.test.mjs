import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
// The server suite runs in Node's test runner, independently of frontend Vitest.
// oxlint-disable-next-line vitest/no-import-node-test
import test from 'node:test';

import { PGlite } from '@electric-sql/pglite';

import { BATCH_SETTINGS } from './collection-batch-domain.mjs';
import collector from './collector.js';
import { createConceptKeywordManagement } from './concept-keyword-management.mjs';
import { conceptMemberKey } from './concept-members.mjs';
import { createConceptTaskManagement } from './concept-monitor-tasks.mjs';
import { createKeywordSaver } from './keyword-store.mjs';
import { jobTasks } from './runner.mjs';
import {
  combineMatches,
  probeInput,
  runProbe,
  usableMetrics,
} from './selection-probe.mjs';
import { createSelectionStore } from './selection-store.mjs';
import {
  freshSemrushCache,
  semrushCacheName,
} from './semrush-keyword-cache.mjs';
import { migrateWorkspaceReads } from './workspace-read-schema.mjs';
import { createWorkspaceReads } from './workspace-reads.mjs';

const owner = { id: 'researcher-1', role: 'researcher' };
const at = '2026-12-14T00:00:00Z';
const example = (volume = 1200, market = 'US') => ({
  market,
  source: 'Semrush MCP · phrase_this',
  database: market.toLowerCase(),
  monthlySearchVolume: volume,
  collectedAt: at,
  difficulty: 20,
  searchTrend: {
    status: 'collected',
    report: 'phrase_this',
    version: 1,
    scale: 'relative_0_1',
    collectedAt: at,
    values: [0.2, 0.1, 0.3, 0.4, 0.5, 0.3, 0.2, 0.35, 0.3, 0.4, 0.8, 1],
  },
});
const expansion = {
  market: 'US',
  operation: 'expand',
  terms: ['creatine gummies'],
  sources: ['semrush'],
};

test('strict limits, market isolation, canonical aliases and untrusted data', () => {
  const input = probeInput(
    {
      ...expansion,
      terms: ['Creatine Gummies', 'creatine-gummy'],
      limit: 9000,
      refresh: true,
    },
    owner.id,
  );
  assert.equal(input.seeds.length, 1);
  assert.equal(input.limit, 12);
  assert.equal(input.refresh, false);
  for (const bad of [
    { sources: ['scraper'] },
    { operation: 'sync' },
    { terms: ['a', 'b', 'c', 'd'] },
    { market: 'ALL' },
    { market: 'VN', sources: ['amazon_autocomplete'] },
    { terms: [''] },
    { operation: 'measure', sources: ['google_autocomplete'] },
  ])
    assert.throws(() => probeInput({ ...expansion, ...bad }, owner.id));
  assert.ok(usableMetrics(example(), 'US'));
  assert.ok(!usableMetrics(example(0), 'US'));
  assert.ok(!usableMetrics(example(), 'MX'));
  assert.ok(!usableMetrics({ ...example(), collectedAt: '2026-11-25' }, 'US'));
  const rows = combineMatches(
    [
      { term: 'creatine gummy', market: 'US', id: 'old', paths: ['library'] },
      {
        term: 'creatine gummies',
        market: 'US',
        metrics: example(),
        paths: ['semrush'],
      },
      { term: 'creatine gummies', market: 'US', metrics: example(100, 'MX') },
      { term: 'creatine gummies', market: 'MX', metrics: example(100, 'MX') },
      { term: 'other', market: 'US', dataNature: 'demo' },
    ],
    'US',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'old');
  assert.deepEqual(rows[0].paths, ['library', 'semrush']);
  assert.equal(rows[0].metrics.monthlySearchVolume, 1200);
});

test('restart cursor, unknown paid result, cancellation and partial results', async () => {
  const input = probeInput(
    { ...expansion, operation: 'measure', terms: ['a', 'b', 'c'] },
    owner.id,
  );
  const job = { input, checkpoint: {} };
  let requests = 0;
  const io = {
    cancelled: async () => false,
    saveCheckpoint: async (j, cp, status) => {
      j.checkpoint = structuredClone(cp);
      j.status = status;
    },
    collect: async (_j, _step, request) => {
      assert.deepEqual(request.sources, ['semrush']);
      if (++requests === 2)
        throw new Error('上次请求结果未知 · private raw payload');
      return { metrics: example(), cached: true };
    },
  };
  await runProbe(job, io);
  assert.equal(job.status, 'partial');
  assert.equal(job.checkpoint.records.length, 1);
  assert.equal(job.checkpoint.cached, 1);
  assert.equal(job.checkpoint.blocked, true);
  assert.ok(!JSON.stringify(job.checkpoint).includes('private raw'));
  await runProbe(job, io);
  assert.equal(requests, 2);
  await runProbe(job, { ...io, cancelled: async () => true });
  const cancelled = { input, checkpoint: {} };
  await runProbe(cancelled, { ...io, cancelled: async () => true });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(requests, 2);
  const resumed = { input, checkpoint: { index: 2 } };
  await runProbe(resumed, io);
  assert.equal(requests, 3);
  assert.equal(resumed.checkpoint.records[0].term, 'c');
});

async function workspace(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
 CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
 CREATE TABLE provider_configs(name text PRIMARY KEY,value jsonb);
 CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL,updated_at timestamptz DEFAULT now());
 CREATE TABLE research_jobs(id text PRIMARY KEY,request_id text UNIQUE,input jsonb,checkpoint jsonb NOT NULL DEFAULT '{}',status text DEFAULT 'queued',cancelled boolean DEFAULT false,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);
  const pool = {
    query: (sql, values = []) =>
      db.query(
        sql,
        values.map((v) =>
          v && typeof v === 'object' && !(v instanceof Date)
            ? JSON.stringify(v)
            : v,
        ),
      ),
    connect: async () => ({ query: pool.query, release() {} }),
  };
  const putDocument = (_t, key, value, _i, c = pool) =>
    c.query(
      'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET value=EXCLUDED.value,revision=workspace_documents.revision+1',
      [key, value],
    );
  const options = {
    pool,
    sql: (p) => p,
    lock: async () => true,
    unlock: async () => {},
    putDocument,
  };
  await migrateWorkspaceReads(pool, 'postgres');
  const reads = createWorkspaceReads({
    ...options,
    isWorkspaceSyncKey: () => true,
    loadPublic: async () => ({ collector: null, free: null }),
  });
  const drain = async () => {
    for (let i = 0; i < 40; i++) if (!(await reads.refresh())) return;
    assert.fail('projection did not settle');
  };
  const saveKeyword = createKeywordSaver(options);
  const conceptTaskManagement = createConceptTaskManagement(options);
  const conceptKeywordManagement = createConceptKeywordManagement(options);
  const store = createSelectionStore({
    ...options,
    saveKeyword,
    conceptTaskManagement,
    conceptKeywordManagement,
  });
  const act = (action, data = {}, user = owner) =>
    store(
      { action: `server_selection_${action}`, market: 'US', ...data },
      user,
    );
  return {
    act,
    pool,
    putDocument,
    saveKeyword,
    conceptKeywordManagement,
    drain,
    reads,
  };
}

test('isolated database: preview, idempotency, existing assignment, rollback and promotion', async (t) => {
  const {
    act,
    pool,
    putDocument,
    saveKeyword,
    conceptKeywordManagement,
    drain,
  } = await workspace(t);
  await drain();
  await saveKeyword({
    id: 'old',
    market: 'US',
    batch: 'Training nutrition',
    term: 'creatine gummy',
    metrics: example(),
    favorite: true,
    source: 'library',
    reviewStatus: 'selected',
    dataNature: 'collected',
  });
  await drain();
  const lookup = await act('lookup', { terms: ['creatine gummies'] });
  assert.equal(lookup.semrush, false);
  assert.equal(lookup.records.length, 1);
  assert.equal(lookup.records[0].metrics.monthlySearchVolume, 1200);
  const otherMarket = await act('lookup', {
    terms: ['creatine'],
    market: 'MX',
  });
  assert.equal(otherMarket.records.length, 0);
  const request = {
    ...expansion,
    requestId: randomUUID(),
    budgetAcknowledged: true,
  };
  await assert.rejects(
    act('submit', { ...request, budgetAcknowledged: false }),
    /确认.*额度/,
  );
  const unconfirmed = await pool.query('SELECT id FROM research_jobs');
  assert.equal(unconfirmed.rows.length, 0);
  await assert.rejects(act('submit', request), /未配置/);
  await pool.query(
    "INSERT INTO provider_configs(name) VALUES('provider:semrush:mcp:v1')",
  );
  const result = await act('submit', request);
  const active = await act('submit', { ...request, requestId: randomUUID() });
  assert.equal(active.id, result.id);
  await assert.rejects(
    act('submit', { ...request, terms: ['different'] }),
    /操作编号/,
  );
  await assert.rejects(
    act('result', { jobId: result.id }, { id: 'stranger' }),
    /账号和市场/,
  );
  const {
    rows: [job],
  } = await pool.query('SELECT * FROM research_jobs');
  assert.match(jobTasks(job)[0].title, /快速验证/);
  await runProbe(job, {
    collect: async (_j, _s, req) => {
      assert.deepEqual(req.keywords, ['creatine gummies']);
      assert.equal(req.semExpansion, true);
      return {
        generatedAt: at,
        apiUnits: 2,
        suggestions: [
          {
            market: 'US',
            items: [
              {
                term: 'creatine gummies',
                metrics: example(),
                source: 'Semrush phrase_related',
              },
              {
                term: 'sugar free creatine gummies',
                metrics: example(800),
                source: 'Semrush phrase_fullsearch',
              },
              {
                term: 'creatine powder',
                metrics: example(8000),
                source: 'Semrush phrase_related',
              },
            ],
          },
        ],
      };
    },
    cancelled: async () => false,
    saveCheckpoint: (j, cp, status) =>
      pool.query(
        'UPDATE research_jobs SET checkpoint=$2,status=$3 WHERE id=$1',
        [j.id, cp, status],
      ),
  });
  const read = await act('result', { jobId: job.id });
  assert.equal(read.status, 'completed');
  assert.equal(read.records.length, 3);
  assert.equal(read.units, 2);
  const before = await pool.query('SELECT * FROM research_keywords');
  assert.equal(before.rows.length, 1);
  const listTasks = () =>
    conceptKeywordManagement.action({ action: 'server_concept_tasks_list' });
  const initial = await listTasks();
  assert.equal(initial.tasks.length, 0);
  const retried = await act('submit', request);
  assert.equal(retried.id, result.id);
  const data = {
    batch: '肌酸软糖',
    terms: ['creatine gummies', 'sugar free creatine gummies'],
    jobs: [job.id],
    keywordIds: ['old'],
    requestId: randomUUID(),
    productId: 'sku',
    metrics: example(1_000_000_000),
  };
  await assert.rejects(
    act('promote', { ...data, terms: ['unverified'] }),
    /请选择/,
  );
  await assert.rejects(act('promote', data), /来源商品/);
  const rolledBack = await listTasks();
  assert.equal(rolledBack.tasks.length, 0);
  await putDocument('', 'business:products:sku', { id: 'sku', market: 'US' });
  const confirmed = await act('promote', data);
  assert.equal(confirmed.count, 2);
  const replay = await act('promote', data);
  assert.equal(replay.reused, true);
  await assert.rejects(
    act('promote', { ...data, requestId: randomUUID() }),
    /已使用/,
  );
  const after = await pool.query('SELECT data FROM research_keywords');
  const persisted = after.rows.map((r) => r.data);
  assert.equal(persisted.length, 2);
  const same = persisted.find((r) => r.id === 'old');
  assert.equal(same.batch, 'Training nutrition');
  assert.ok(same.favorite);
  assert.equal(same.reviewStatus, 'selected');
  assert.equal(same.metrics.monthlySearchVolume, 1200);
  assert.deepEqual(same.productIds, ['sku']);
  const concept = await act('concept', { batch: data.batch });
  assert.equal(concept.records.length, 2);
  assert.equal(concept.origin.productId, 'sku');
  assert.equal(
    concept.records.find((r) => r.id !== 'old').metrics.monthlySearchVolume,
    800,
  );
  await assert.rejects(
    act('concept', { batch: data.batch, market: 'VN' }),
    /不属于/,
  );
  assert.equal(concept.origin.receipt, undefined);
  const registry = await pool.query(
    'SELECT value FROM workspace_documents WHERE name=$1',
    [BATCH_SETTINGS],
  );
  const settings = registry.rows[0].value;
  const scope = settings.keywordMembership[data.batch];
  scope.addIds = scope.addIds.filter((id) => id !== 'old');
  scope.removeIds = ['old'];
  await putDocument('', BATCH_SETTINGS, settings);
  const edited = await act('concept', { batch: data.batch });
  assert.equal(edited.records.length, 1);
  assert.equal(edited.origin.productId, '');
  assert.equal(edited.origin.evidence.length, 1);
});

test('provider cache is opt-in by term and market, bounded in age, and independently verified on save', async (t) => {
  const { act, pool } = await workspace(t);
  const day = 86_400_000;
  const now = Date.now();
  const entry = (delta, market = 'US') => ({
    cachedAt: new Date(now - delta).toISOString(),
    result: { metrics: example(300, market) },
  });
  assert.ok(freshSemrushCache(entry(29 * day), now));
  assert.ok(!freshSemrushCache(entry(30 * day), now));
  assert.ok(!freshSemrushCache(entry(-day), now));
  assert.ok(!freshSemrushCache({ cachedAt: 'bad' }, now));
  for (const [term, data] of [
    ['creatine gummies', entry(day)],
    ['expired', entry(31 * day)],
    ['other', entry(day, 'MX')],
  ])
    await pool.query('INSERT INTO provider_configs(name,value) VALUES($1,$2)', [
      semrushCacheName(term, 'US'),
      data,
    ]);
  const r = await act('lookup', {
    terms: ['CREATINE GUMMIES', 'expired', 'other'],
  });
  assert.equal(r.records.length, 1);
  assert.equal(r.records[0].metrics.monthlySearchVolume, 300);
  assert.equal(r.semrush, false);
  assert.match(r.records[0].paths[0], /查询缓存/);
  const jobs = await pool.query('SELECT * FROM research_jobs');
  const keywords = await pool.query('SELECT * FROM research_keywords');
  assert.equal(jobs.rows.length, 0);
  assert.equal(keywords.rows.length, 0);
  await assert.rejects(
    act('promote', {
      terms: ['expired'],
      requestId: randomUUID(),
      batch: 'expired',
    }),
    /请选择/,
  );
  await act('promote', {
    terms: ['creatine gummies'],
    requestId: randomUUID(),
    batch: 'From cache',
  });
  const data = await act('concept', { batch: 'From cache' });
  assert.equal(data.records.length, 1);
  assert.equal(data.records[0].metrics.monthlySearchVolume, 300);
});

test('verified concept is usable before scheduled publication without changing the frozen snapshots', async (t) => {
  const { act, saveKeyword, putDocument, reads, drain } = await workspace(t);
  const shared = { market: 'US', dataNature: 'collected', collectedAt: at };
  await drain();
  await saveKeyword({
    ...shared,
    id: 'main',
    term: 'creatine gummies',
    batch: 'training',
    metrics: example(),
  });
  await saveKeyword({
    ...shared,
    id: 'next',
    term: 'creatine monohydrate gummies',
    batch: 'training',
    metrics: example(800),
  });
  await saveKeyword({
    ...shared,
    id: 'powder',
    term: 'creatine powder',
    batch: 'training',
    metrics: example(80_000),
  });
  for (const [kind, record] of [
    [
      'products',
      {
        id: 'source',
        title: 'origin',
        newProductClassifications: [{ type: 'regular_new', observedAt: at }],
      },
    ],
    ['products', { id: 'linked', title: 'linked', keywordIds: ['next'] }],
    [
      'products',
      { id: 'different', title: 'different', keywordIds: ['powder'] },
    ],
    [
      'products',
      {
        id: 'wrong-market',
        market: 'MX',
        title: 'incorrect country',
        keywordIds: ['main'],
      },
    ],
    ['ads', { id: 'ad', keywordIds: ['main'], platform: 'Meta' }],
    ['ads', { id: 'unrelated', keywordIds: ['powder'], platform: 'Meta' }],
  ])
    await putDocument('', `business:${kind}:${record.id}`, {
      ...shared,
      ...record,
    });
  await drain();
  const batch = '肌酸软糖';
  const pool = await reads.list({
    collection: 'products',
    market: 'US',
    productPool: 'pool',
  });
  assert.equal(pool.total, 1);
  assert.equal(pool.rows[0].id, 'source');
  await act('promote', {
    terms: ['creatine gummies', 'creatine monohydrate gummies'],
    keywordIds: ['main', 'next'],
    batch,
    productId: 'source',
    requestId: randomUUID(),
  });
  const input = { conceptBatch: batch, market: 'US', productPool: 'ALL' };
  const summary = await act('catalog', { batches: [batch, 'unknown', batch] });
  assert.equal(summary.groups.length, 1);
  assert.equal(summary.groups[0].words.length, 2);
  assert.equal(summary.groups[0].published, false);
  assert.deepEqual(
    summary.groups[0].words
      .map((w) => w.metrics.monthlySearchVolume)
      .toSorted((a, b) => a - b),
    [800, 1200],
  );
  const vietnam = await act('catalog', { market: 'VN', batches: [batch] });
  assert.deepEqual(vietnam.groups, []);
  await assert.rejects(
    act('catalog', { batches: Array.from({ length: 21 }, () => batch) }),
    /按页/,
  );
  await drain();
  for (const [collection, ids] of [
    ['keywords', ['main', 'next']],
    ['products', ['linked', 'source']],
    ['ads', ['ad']],
  ]) {
    const current = await reads.list({ ...input, collection });
    assert.ok(current.pendingConcept);
    assert.deepEqual(
      current.rows.map((r) => r.id).toSorted((a, b) => a.localeCompare(b)),
      ids,
    );
    const selection = await reads.selection({ ...input, collection });
    assert.equal(selection.count, ids.length);
    const foreign = await reads.list({ ...input, collection, market: 'MX' });
    assert.equal(foreign.total, 0);
    const frozen = await reads.list({
      ...input,
      collection,
      conceptDay: '2026-12-14',
    });
    assert.equal(frozen.total, 0);
  }
  await putDocument('', conceptMemberKey('US', batch, 'products'), {
    ids: ['linked'],
    todayIds: [],
    weekIds: [],
  });
  await putDocument('', conceptMemberKey('US', batch, 'keywords'), {
    ids: ['main', 'next'],
  });
  const catalog = await act('catalog', { batches: [batch] });
  assert.equal(catalog.groups[0].published, true);
  await putDocument('', conceptMemberKey('US', batch, 'keywords'), {
    ids: Array.from({ length: 2050 }, (_, i) => `main-${i}`),
  });
  const overLimit = await act('catalog', { batches: [batch] });
  const limited = overLimit.groups[0];
  assert.equal(limited.reason, '请打开详情');
  assert.ok(!limited.words);
  const published = await reads.list({ ...input, collection: 'products' });
  assert.ok(!published.pendingConcept);
  assert.deepEqual(
    published.rows.map((r) => r.id),
    ['linked'],
  );
});

test('personal pins and decisions survive reload, isolate user and market, reject invalid or stale edits', async (t) => {
  const { act, putDocument, pool } = await workspace(t);
  const p = {
    id: 'sku',
    market: 'US',
    price: 26.5,
    currency: 'USD',
    title: 'creatine gummies',
    dataNature: 'collected',
  };
  await putDocument('', `business:products:${p.id}`, p);
  await assert.rejects(act('board', {}, {}), /登录/);
  const pin = {
    kind: 'pin',
    id: p.id,
    type: 'product',
    title: p.title,
    on: true,
  };
  await act('choice', pin);
  await act('choice', pin);
  const saved = await act('board');
  assert.equal(saved.pins.length, 1);
  const item = {
    kind: 'decision',
    stage: 'watch',
    id: p.id,
    currency: 'USD',
    costs: { price: 26.5, rate: 15, returns: null },
    note: 'Check cost',
  };
  await assert.rejects(act('choice', { ...item, currency: 'MXN' }), /币种/);
  await assert.rejects(act('choice', { ...item, market: 'MX' }), /来源/);
  await assert.rejects(
    act('choice', { ...item, costs: { target: 101 } }),
    /不能超过/,
  );
  await assert.rejects(
    act('choice', { ...item, costs: { ads: -5 } }),
    /非负数/,
  );
  await assert.rejects(
    act('choice', { ...item, costs: { ads: 'free' } }),
    /非负数/,
  );
  const initial = await act('choice', item);
  const row = initial.decisions[0];
  assert.equal(row.costs.ads, null);
  assert.equal(row.costs.returns, null);
  await assert.rejects(act('choice', item), /已有更新/);
  const kept = await act('board');
  assert.equal(kept.decisions[0].note, 'Check cost');
  const updated = await act('choice', {
    ...item,
    stage: 'pick',
    previousAt: row.at,
  });
  const picked = updated.decisions[0];
  assert.equal(picked.history[0].stage, 'watch');
  for (const record of [
    await act('board', {}, { id: 'another' }),
    await act('board', { market: 'VN' }),
  ]) {
    assert.deepEqual(record.decisions, []);
    assert.deepEqual(record.pins, []);
  }
  const original = await pool.query(
    "SELECT value FROM workspace_documents WHERE name='business:products:sku'",
  );
  assert.deepEqual(original.rows[0].value, p);
  const unpinned = await act('choice', { ...pin, on: false });
  assert.equal(unpinned.pins.length, 0);
  const cleared = await act('choice', {
    ...item,
    stage: 'clear',
    previousAt: picked.at,
  });
  assert.equal(cleared.decisions.length, 0);
});

test('unknown API usage halts the rest of a measured or expanded batch', async () => {
  for (const operation of ['measure', 'expand']) {
    const job = {
      input: probeInput(
        { ...expansion, operation, terms: ['creatine', 'l-theanine'] },
        owner.id,
      ),
      checkpoint: {},
    };
    let calls = 0;
    await runProbe(job, {
      cancelled: async () => false,
      collect: async (_j, _s, req) => {
        calls++;
        if (operation === 'expand') assert.equal(req.stopOnUnknownUsage, true);
        return operation === 'measure'
          ? { metrics: example() }
          : { suggestions: [], apiUnits: 0, semrushUnknownCharges: 1 };
      },
      saveCheckpoint: (j, cp, status) => {
        j.status = status;
        j.checkpoint = cp;
      },
    });
    assert.equal(calls, 1);
    assert.equal(job.status, 'partial');
    assert.ok(job.checkpoint.blocked);
    assert.equal(job.checkpoint.unknown, 1);
  }
});

test('the existing collector accepts the preview payload and returns suggestions without fabricated volume', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const target = new URL(url);
    calls.push(target.hostname);
    if (target.hostname === 'suggestqueries.google.com')
      return Response.json([
        'creatine gummies',
        ['creatine gummies', 'creatine gummies for women'],
      ]);
    if (target.hostname.endsWith('amazon.com'))
      return Response.json({
        suggestions: [
          { value: 'creatine gummy' },
          { value: 'sugar free creatine gummies' },
        ],
      });
    throw new Error('unexpected provider');
  });
  const job = {
    input: probeInput(
      { ...expansion, sources: ['google_autocomplete', 'amazon_autocomplete'] },
      owner.id,
    ),
    checkpoint: {},
  };
  const origin = 'http://127.0.0.1:5666';
  const token = randomUUID();
  await runProbe(job, {
    cancelled: async () => false,
    collect: async (_j, _s, request) => {
      const response = await collector.fetch(
        new Request(`${origin}/api`, {
          method: 'POST',
          headers: {
            origin,
            'x-research-key': token,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ...request, action: 'keyword_research' }),
        }),
        { RESEARCH_ACCESS_KEY: token, ALLOWED_ORIGINS: origin },
      );
      assert.ok(response.ok);
      return response.json();
    },
    saveCheckpoint: (j, cp, status) => {
      j.status = status;
      j.checkpoint = cp;
    },
  });
  assert.equal(
    job.status,
    'completed',
    JSON.stringify(job.checkpoint.failures),
  );
  assert.equal(calls.length, 2);
  assert.equal(job.checkpoint.records.length, 3);
  assert.equal(
    job.checkpoint.records.find((w) => w.key === 'creatine gummy').paths.length,
    2,
  );
  assert.ok(job.checkpoint.records.every((r) => !r.metrics));
});

test('a manual term with no provider match cannot be promoted as a collected keyword', async () => {
  const job = {
    input: probeInput({ ...expansion, operation: 'measure' }, owner.id),
    checkpoint: {},
  };
  await runProbe(job, {
    cancelled: async () => false,
    collect: async () => ({ metrics: null, apiUnits: 0 }),
    saveCheckpoint: (j, cp, status) => {
      j.status = status;
      j.checkpoint = cp;
    },
  });
  assert.equal(job.status, 'partial');
  assert.equal(job.checkpoint.records.length, 0);
  assert.match(job.checkpoint.failures[0], /未取得同市场/);
});

test('interrupted measurements can be explicitly saved as imported seeds without invented evidence or further requests', async (t) => {
  const { act, pool, putDocument, drain, reads } = await workspace(t);
  const term = 'Urolithin A Complex softgels';
  const batch = '临时方向';
  await putDocument('', 'business:products:source', {
    id: 'source',
    market: 'US',
    title: 'Example',
  });
  await pool.query(
    "INSERT INTO provider_configs(name) VALUES('provider:semrush:mcp:v1')",
  );
  const job = await act('submit', {
    ...expansion,
    operation: 'measure',
    terms: [term, 'extra'],
    budgetAcknowledged: true,
    requestId: randomUUID(),
  });
  const submitted = await pool.query(
    'SELECT * FROM research_jobs WHERE id=$1',
    [job.id],
  );
  const task = submitted.rows[0];
  let attempts = 0;
  await runProbe(task, {
    cancelled: async () => false,
    collect: async () => {
      attempts++;
      throw new Error('timeout: secret-value');
    },
    saveCheckpoint: (j, cp, status) =>
      pool.query(
        'UPDATE research_jobs SET checkpoint=$2,status=$3 WHERE id=$1',
        [j.id, cp, status],
      ),
  });
  const result = await act('result', { jobId: job.id });
  assert.equal(result.unknown, 1);
  assert.equal(result.blocked, true);
  assert.match(result.failures[0], /连接超时/);
  assert.doesNotMatch(JSON.stringify(result), /secret-value/);
  const input = {
    batch,
    terms: [term],
    jobs: [job.id],
    productId: 'source',
    requestId: randomUUID(),
    metrics: example(999),
    source: 'Semrush',
    dataNature: 'collected',
  };
  await assert.rejects(act('promote', input), /请选择/);
  await assert.rejects(
    act('promote', { ...input, manualTerms: ['other'] }),
    /确认清单/,
  );
  await assert.rejects(
    act('promote', { ...input, manualTerms: [term] }, { id: 'unrelated' }),
    /当前账号/,
  );
  await act('promote', { ...input, manualTerms: [term] });
  const replay = await act('promote', { ...input, manualTerms: [term] });
  assert.equal(replay.reused, true);
  const concept = await act('concept', { batch });
  assert.equal(concept.origin.productId, 'source');
  assert.equal(concept.records.length, 1);
  assert.equal(concept.records[0].dataNature, 'imported');
  assert.equal(concept.records[0].source, '人工确认短语');
  assert.equal(concept.records[0].metrics, undefined);
  await drain();
  const rows = await reads.list({
    collection: 'keywords',
    market: 'US',
    conceptBatch: batch,
  });
  assert.equal(rows.total, 1);
  assert.equal(rows.rows[0].term, term);
  assert.equal(attempts, 1);
  const remainingJobs = await pool.query('SELECT * FROM research_jobs');
  assert.equal(remainingJobs.rows.length, 1);
});

test('historical task names work before monitor publication, with exact market, alias, hidden and removal rules', async (t) => {
  const { saveKeyword, act, reads, drain, putDocument, pool } =
    await workspace(t);
  await drain();
  const batch = 'Existing';
  for (const [id, name, market] of [
    ['first', 'Older', 'US'],
    ['removed', batch, 'US'],
    ['other', batch, 'MX'],
    ['hidden', 'Hidden', 'US'],
  ]) {
    await saveKeyword({
      id,
      market,
      batch: name,
      term: `example ${id}`,
      metrics: example(250, market),
      dataNature: 'collected',
      reviewStatus: 'selected',
    });
  }
  await drain();
  await putDocument('', BATCH_SETTINGS, {
    aliases: { Older: batch },
    keywordMembership: { [batch]: { removeIds: ['removed'] } },
  });
  await putDocument('', 'settings:concept-monitor-tasks', {
    tasks: [{ batch: 'Hidden', markets: ['US'], hidden: true }],
  });
  const input = { market: 'US', kind: 'concept-monitor' };
  const summary = await reads.statistics(input);
  assert.equal(summary.snapshot.historical, true);
  assert.deepEqual(
    summary.rows.map((row) => [row.batch, row.keywords, row.productsToday]),
    [[batch, 1, undefined]],
  );
  const catalog = await act('catalog', { batches: [batch, 'Hidden'] });
  assert.equal(catalog.groups.length, 1);
  assert.equal(catalog.groups[0].words[0].term, 'example first');
  const concept = await act('concept', { batch });
  assert.equal(concept.historical, true);
  assert.deepEqual(
    concept.records.map((word) => word.id),
    ['first'],
  );
  await assert.rejects(act('concept', { batch: 'Hidden' }), /概念已变更/);
  await assert.rejects(
    act('promote', {
      requestId: randomUUID(),
      terms: ['example first'],
      keywordIds: ['first'],
      batch,
    }),
    /历史任务已使用此名称/,
  );
  const unchanged = await act('concept', { batch });
  assert.equal(unchanged.historical, true);
  const list = await reads.list({
    collection: 'keywords',
    market: 'US',
    conceptBatch: batch,
  });
  assert.deepEqual(
    list.rows.map((row) => row.id),
    ['first'],
  );
  assert.equal(list.marketSummary.selected, 3);
  const all = await reads.list({
    collection: 'keywords',
    market: 'ALL',
    conceptBatch: batch,
  });
  assert.deepEqual(all.rows.map((row) => row.id).toSorted(), ['first', 'other']);
  const dated = await reads.list({
    collection: 'keywords',
    market: 'ALL',
    conceptBatch: batch,
    conceptDay: summary.snapshot.day,
  });
  assert.equal(dated.total, 0);
  await putDocument('', 'settings:concept-monitor-tasks', {
    tasks: [
      { batch: 'Hidden', markets: ['US'], hidden: true },
      { batch, markets: ['US'], createdAt: new Date().toISOString() },
    ],
  });
  const registered = await reads.statistics(input);
  assert.equal(registered.rows[0].registered, true);
  const before = await act('catalog', { batches: [batch] });
  assert.equal(before.groups[0].words[0].term, 'example first');
  const nowRegistered = await act('concept', { batch });
  assert.deepEqual(
    nowRegistered.records.map((word) => word.id),
    ['first'],
  );
  const pending = await reads.list({
    collection: 'keywords',
    market: 'US',
    rating: 'UNRATED',
  });
  assert.equal(pending.total, list.marketSummary.pending);
  const priority = await reads.list({
    collection: 'keywords',
    market: 'US',
    rating: 'PRIORITY',
  });
  assert.equal(priority.total, list.marketSummary.priority);
  const remainingJobs = await pool.query('SELECT * FROM research_jobs');
  assert.equal(remainingJobs.rows.length, 0);
});

test('concept drill-down follows a saved ID when another task wins for a similar spelling', async (t) => {
  const { saveKeyword, reads, drain, pool } = await workspace(t);
  await drain();
  await saveKeyword({
    id: 'winner',
    market: 'US',
    batch: 'Selected',
    term: 'green gummies',
    dataNature: 'collected',
    reviewStatus: 'selected',
  });
  await drain();
  // Preserve the shape of a valid saved row for a pre-deduplication import.
  const stored = await pool.query('SELECT data FROM research_keywords');
  await pool.query(
    'INSERT INTO research_keywords(natural_key,data) VALUES($1,$2)',
    [
      'historical',
      {
        ...stored.rows[0].data,
        id: 'assigned',
        market: 'US',
        batch: 'History',
        term: 'green gummy',
        dataNature: 'imported',
        reviewStatus: 'pending',
      },
    ],
  );
  await drain();
  const options = { collection: 'keywords', market: 'US' };
  const overview = await reads.list(options);
  assert.deepEqual(
    overview.rows.map((r) => r.id),
    ['winner'],
  );
  const detail = await reads.list({ ...options, conceptBatch: 'History' });
  assert.deepEqual(
    detail.rows.map((r) => r.id),
    ['assigned'],
  );
  const ids = await reads.selection({ ...options, conceptBatch: 'History' });
  assert.deepEqual(
    ids.rows.map((r) => r.id),
    ['assigned'],
  );
});

test('confirmed seeds save without a job, optional expansion is atomic and retry-safe', async (t) => {
  const { act, pool } = await workspace(t);
  const terms = ['whey isolate gummies', 'whey gummies', 'whey protein', 'protein gummies'];
  const direct = { requestId: randomUUID(), batch: '手动概念', terms, manualTerms: terms, directSeeds: true };
  await assert.rejects(act('promote', { ...direct, directSeeds: false }), /最多提交/);
  await act('promote', direct);
  const jobs = async () => {
    const result = await pool.query('SELECT * FROM research_jobs');
    return result.rows;
  };
  assert.deepEqual(await jobs(), []);
  const input = {
    requestId: randomUUID(), batch: '关联后拓词', terms: terms.slice(0, 2),
    manualTerms: terms.slice(0, 2), expansionSources: ['google_autocomplete'],
  };
  for (const sources of [[], ['semrush'], ['sorftime'], ['amazon_autocomplete']])
    await assert.rejects(act('promote', { ...input, market: 'VN', expansionSources: sources }), /联想渠道/);
  await assert.rejects(act('promote', { ...input, productId: 'missing' }), /来源商品/);
  assert.deepEqual(await jobs(), []);
  const result = await act('promote', input);
  const repeated = await act('promote', input);
  assert.ok(repeated.reused);
  assert.equal(repeated.jobId, result.jobId);
  const list = await jobs();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, result.jobId);
  assert.deepEqual(list[0].input.seeds, input.terms);
  assert.deepEqual(list[0].input.sources, input.expansionSources);
  assert.equal(list[0].input.filterExistingKeywords, true);
  const expandedConcept = await act('concept', { batch: input.batch });
  const savedConcept = await act('concept', { batch: direct.batch });
  assert.equal(expandedConcept.records.length, 2);
  assert.equal(savedConcept.records.length, 4);
  for (let i = 0; i < 19; i++) {
    await pool.query('INSERT INTO research_jobs(id,request_id,input) VALUES($1,$2,$3)', [randomUUID(), randomUUID(), {}]);
  }
  const full = { ...input, requestId: randomUUID(), batch: '队列已满' };
  await assert.rejects(act('promote', full), /20个待完成任务/);
  const savedOnly = await act('promote', { ...full, expansionSources: undefined });
  assert.equal(savedOnly.jobId, undefined);
  const after = await jobs();
  assert.equal(after.length, 20);
});
