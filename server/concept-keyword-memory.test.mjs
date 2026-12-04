import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { BATCH_SETTINGS } from './collection-batch-domain.mjs';
import { CONCEPT_TASKS } from './concept-monitor-tasks.mjs';
import { createConceptKeywordManagement } from './concept-keyword-management.mjs';

export async function exerciseConceptKeywordMemory({
  onReady = () => {},
} = {}) {
  const db = new PGlite();
  let active = 0,
    peak = 0,
    activeHeavy = 0,
    peakHeavy = 0,
    activeMetadata = 0,
    peakMetadata = 0;
  const pool = {
    async query(statement, values = []) {
      assert.doesNotMatch(
        statement,
        /SELECT\s+(?:r\.)?data(?:\s|,)|SELECT\s+\*/i,
      );
      active++;
      peak = Math.max(peak, active);
      const metadata =
        statement.includes('FROM workspace_read_versions') ||
        statement.includes('revision AS document_revision');
      if (metadata) peakMetadata = Math.max(peakMetadata, ++activeMetadata);
      else peakHeavy = Math.max(peakHeavy, ++activeHeavy);
      try {
        return await db.query(
          statement,
          values.map((value) =>
            value && typeof value === 'object' ? JSON.stringify(value) : value,
          ),
        );
      } finally {
        active--;
        if (metadata) activeMetadata--;
        else activeHeavy--;
      }
    },
  };
  try {
    await db.exec(`CREATE TABLE research_keywords(natural_key text PRIMARY KEY,data jsonb NOT NULL);
      CREATE TABLE workspace_documents(name text PRIMARY KEY,value jsonb NOT NULL,revision integer DEFAULT 1);
      CREATE TABLE workspace_read_versions(collection text PRIMARY KEY,revision bigint DEFAULT 0);
      CREATE TABLE workspace_statistic_rows(kind text,market text,variant text,position integer,payload jsonb);`);
    for (const [name, value] of [
      [BATCH_SETTINGS, { revision: 4 }],
      [
        CONCEPT_TASKS,
        { tasks: [{ batch: 'Large', markets: ['US'], hidden: false }] },
      ],
    ])
      await pool.query(
        'INSERT INTO workspace_documents(name,value) VALUES($1,$2)',
        [name, value],
      );
    // Heavy synthetic JSON is generated inside SQL, so fixture creation does
    // not itself deserialize the complete raw library into the Node heap.
    await db.exec(`INSERT INTO research_keywords SELECT 'key-'||lpad(n::text,4,'0'),jsonb_build_object(
      'id','k-'||n,'term','synthetic keyword '||n,'termZh','合成关键词','market','US','batch','Large','dataNature','collected',
      'trendHistoryPoints',jsonb_build_array(repeat('history',16000)),'sourceEvidence',jsonb_build_array(repeat('evidence',1500)))
      FROM generate_series(1,2500) n;`);
    const rawBytes = Number(
      (
        await db.query(
          'SELECT SUM(octet_length(data::text)) AS bytes FROM research_keywords',
        )
      ).rows[0].bytes,
    );
    assert.ok(rawBytes > 290_000_000);
    const api = createConceptKeywordManagement({ pool, sql: (pg) => pg });
    onReady();
    const requests = Array.from({ length: 24 }, (_, index) =>
      api.action({
        action: 'server_concept_task_keywords',
        batch: 'Large',
        page: (index % 4) + 1,
        pageSize: [20, 50, 100][index % 3],
        includeSelected: index < 4,
      }),
    );
    const results = await Promise.all(requests);
    let maxResponseBytes = 0;
    for (const result of results) {
      assert.equal(result.total, 2500);
      assert.ok(result.rows.length <= result.pageSize);
      if (result.selectedKeywords)
        assert.equal(result.selectedKeywords.length, 2500);
      maxResponseBytes = Math.max(
        maxResponseBytes,
        Buffer.byteLength(JSON.stringify(result)),
      );
    }
    assert.ok(maxResponseBytes < 700_000);
    assert.ok(
      peakHeavy <= 2,
      'heavy result sets stay bounded independently of small metadata reads',
    );
    assert.ok(
      peakMetadata <= 2,
      'scalar revision reads have a separate bounded queue',
    );
    const memory = process.memoryUsage();
    console.log(
      JSON.stringify({
        fixture: 'synthetic PostgreSQL; V8 old-space capped at 512 MB',
        rawBytes,
        requests: 24,
        maxResponseBytes,
        peakQueries: peak,
        peakHeavyQueries: peakHeavy,
        peakMetadataQueries: peakMetadata,
        heapUsed: memory.heapUsed,
        rss: memory.rss,
      }),
    );
  } finally {
    await db.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.CONCEPT_KEYWORD_MEMORY_CHILD === '1')
    await exerciseConceptKeywordMemory();
  else
    test(
      '2500 heavy keywords and 24 simultaneous picker reads fit a 512 MB V8 heap',
      { timeout: 120_000 },
      async () => {
        const result = await promisify(execFile)(
          process.execPath,
          ['--max-old-space-size=512', fileURLToPath(import.meta.url)],
          {
            env: { ...process.env, CONCEPT_KEYWORD_MEMORY_CHILD: '1' },
            timeout: 110_000,
            maxBuffer: 1024 * 1024,
            windowsHide: true,
          },
        );
        assert.match(result.stdout, /"requests":24/);
        console.log(result.stdout.trim());
      },
    );
}
