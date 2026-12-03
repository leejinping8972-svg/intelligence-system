import { trendDay, validateTrendPlan } from './keyword-trends-domain.mjs';

export const DAILY_DISCOVERY_PLAN = 'discovery:daily:plan';
export const DAILY_CONSOLIDATION = 'keyword-trends:daily-consolidation';

// Called under both scheduler guards and the configuration lock. Persisting the
// target and retiring the old schedule must succeed or roll back together.
export async function consolidateDailyDiscovery(input, io) {
  const { db, now = Date.now() } = io;
  const prior = await db.read(DAILY_DISCOVERY_PLAN);
  const existing = await db.read(DAILY_CONSOLIDATION);
  if (prior?.consolidatedTo) {
    if (!existing) throw new Error('合并记录缺失，请刷新后核对计划');
    return { plan: await db.read('keyword-trends:plan'), consolidation: existing, reused: true };
  }
  if (!prior || (prior.updatedAt || '') !== input.dailyDiscoveryVersion)
    throw new Error('原每日发现计划已变化，请刷新并重新载入设置');
  const plan = validateTrendPlan(input.plan || {});
  if (!['ads', 'products'].every((kind) => plan.relatedSources.includes(kind)))
    throw new Error('合并时请保留每日关联商品和广告，可在合并后另行调整');
  const consolidation = {
    day: trendDay(now),
    effectiveDay: trendDay(now + 86_400_000),
    at: new Date(now).toISOString(),
    previousPlan: prior,
  };
  await db.commitResult(async () => {
    await db.write('keyword-trends:plan', plan);
    await db.write(DAILY_DISCOVERY_PLAN, {
      ...prior,
      enabled: false,
      consolidatedTo: 'keyword-trends:plan',
      consolidatedAt: consolidation.at,
      updatedAt: consolidation.at,
    });
    await db.write(DAILY_CONSOLIDATION, consolidation);
  });
  return { plan, consolidation };
}

export async function dailyConsolidationPending(db, now) {
  const value = await db.read(DAILY_CONSOLIDATION);
  return Boolean(value && trendDay(now) < value.effectiveDay);
}
