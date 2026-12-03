import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

test('unified plan API requires admin, retires the old schedule atomically, refuses double scheduling and preserves retry safety in isolated SQL',
  { skip: !process.env.HCI_TEST_PGLITE_MODULE }, async () => {
    const { PGlite } = await import(pathToFileURL(process.env.HCI_TEST_PGLITE_MODULE).href);
    const db = new PGlite();
    await db.exec(`CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer NOT NULL DEFAULT 1);
      CREATE TABLE provider_configs(name text PRIMARY KEY,value jsonb NOT NULL);
      CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE research_jobs(id uuid PRIMARY KEY,request_id uuid UNIQUE,status text,cancelled boolean,checkpoint jsonb);`);
    globalThis.__dailyMergeQa = { db, held: new Set(), failWrite: undefined };
    const fake = `data:text/javascript,${encodeURIComponent(`
      const state=globalThis.__dailyMergeQa;
      export const engine='postgres';export const sql=p=>p;
      export const configPath='synthetic-disabled';export const mysqlPool=()=>{throw new Error('External DB forbidden')};
      export const pool={query:(q,p=[])=>state.db.query(q,p),connect:async()=>({query:(q,p=[])=>state.db.query(q,p),release(){}})};
      export const lock=async(_c,n)=>{if(state.held.has(n))return false;state.held.add(n);return true};
      export const unlock=async(_c,n)=>state.held.delete(n);
      export const putDocument=async(t,n,v,only=false,c=pool)=>{
        if(state.failWrite===n)throw new Error('simulated write failure');
        return c.query('INSERT INTO '+t+'(name,value) VALUES($1,$2) ON CONFLICT(name) '+(only?'DO NOTHING':'DO UPDATE SET value=EXCLUDED.value'+(t==='workspace_documents'?',revision='+t+'.revision+1':'')),[n,v]);
      };
      export const currentDatabase=()=>({engine:'postgres'});
    `)}`;
    const hook = registerHooks({ resolve(s, c, next) {
      if (s === './database.mjs' && c.parentURL?.includes('/server/')) return { url: fake, shortCircuit: true };
      return next(s, c);
    } });
    const fetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('External network forbidden'); };
    try {
      const { keywordTrendsAction: trends } = await import('./keyword-trends-store.mjs');
      const { dailyDiscoveryAction: daily, tickDailyDiscovery } = await import('./daily-discovery.mjs');
      const { defaultDailyPlan } = await import('./daily-discovery-domain.mjs');
      const { defaultTrendPlan } = await import('./keyword-trends-domain.mjs');
      const admin = { role: 'admin' }, reader = { role: 'researcher' };
      const old = { ...defaultDailyPlan, enabled: true, updatedAt: 'old-version' };
      const plan = { ...defaultTrendPlan, enabled: true, sources: ['google'], relatedSources: ['ads', 'products'], relatedAdStatus: 'ALL', budgetAcknowledged: true };
      const migration = { action: 'server_keyword_trends_save', plan, consolidateDailyDiscovery: true, dailyDiscoveryVersion: old.updatedAt };
      const read = async (name) => (await db.query('SELECT value FROM workspace_documents WHERE name=$1', [name])).rows[0]?.value;
      await db.query('INSERT INTO workspace_documents(name,value) VALUES($1,$2)', ['discovery:daily:plan', old]);
      await db.query('INSERT INTO workspace_documents(name,value) VALUES($1,$2)', ['discovery:daily:run:2026-12-02', { day: '2026-12-02', work: [{ status: 'pending', requestId: '00000000-0000-4000-8000-000000000001' }] }]);
      await assert.rejects(trends(migration, reader), /管理员/);
      await assert.rejects(trends({ action: migration.action, plan }, admin), /避免重复/);
      await assert.rejects(trends({ ...migration, dailyDiscoveryVersion: 'stale' }, admin), /已变化/);
      globalThis.__dailyMergeQa.failWrite = 'discovery:daily:plan';
      await assert.rejects(trends(migration, admin), /write failure/);
      assert.equal(await read('keyword-trends:plan'), undefined);
      assert.deepEqual(await read('discovery:daily:plan'), old);
      globalThis.__dailyMergeQa.failWrite = undefined;
      globalThis.__dailyMergeQa.held.add('keyword-trends-runner');
      await assert.rejects(trends(migration, admin), /正在处理/);
      assert.deepEqual([...globalThis.__dailyMergeQa.held], ['keyword-trends-runner']);
      globalThis.__dailyMergeQa.held.clear();
      const result = await trends(migration, admin);
      assert.equal((await read('discovery:daily:plan')).enabled, false);
      assert.equal((await read('keyword-trends:plan')).relatedAdStatus, 'ALL');
      assert.deepEqual((await read('keyword-trends:daily-consolidation')).previousPlan, old);
      const retry = await trends({ ...migration, plan: { enabled: false } }, admin);
      assert.equal(retry.reused, true);
      assert.deepEqual(retry.consolidation, result.consolidation);
      await trends({ action: migration.action, plan: { ...plan, enabled: false } }, admin);
      assert.equal((await read('keyword-trends:daily-consolidation')).effectiveDay, result.consolidation.effectiveDay);
      await assert.rejects(daily({ action: 'server_daily_discovery_save', plan: { ...old, budgetAcknowledged: true } }, admin), /已并入/);
      await tickDailyDiscovery(Date.parse('2026-12-03T04:00:00Z'));
      assert.equal((await read('discovery:daily:run:2026-12-02')).work[0].status, 'skipped');
      const snapshot = await trends({ action: 'server_keyword_trends_snapshot' }, reader);
      assert.equal(snapshot.dailyConsolidation.effectiveDay, result.consolidation.effectiveDay);
      assert.equal((await daily({ action: 'server_daily_discovery_status' }, reader)).runs.length, 1);
      assert.equal((await db.query('SELECT * FROM research_jobs')).rows.length, 0);
      assert.equal(globalThis.__dailyMergeQa.held.size, 0);
    } finally {
      globalThis.fetch = fetch;
      hook.deregister();
      delete globalThis.__dailyMergeQa;
      await db.close();
    }
  });
