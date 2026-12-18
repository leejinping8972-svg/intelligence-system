import { createHash } from 'node:crypto';

import { marketOf } from './selection-probe.mjs';

const fields = [
  'price',
  'landed',
  'shipping',
  'rate',
  'ads',
  'returns',
  'target',
];
const isId = (id) =>
  typeof id === 'string' &&
  !!id.trim() &&
  id.length <= 160 &&
  !/[\p{Cc}]/u.test(id);
const text = (value, n) =>
  typeof value === 'string' ? value.trim().slice(0, n) : '';

export function validateCosts(input) {
  if (!input || typeof input !== 'object') return null;
  return Object.fromEntries(
    fields.map((key) => {
      const value = input[key] ?? null;
      if (
        value !== null &&
        (!Number.isFinite(value) ||
          value < 0 ||
          value > (['rate', 'target'].includes(key) ? 100 : 1e12))
      )
        throw new Error('费用需要填写非负数，费率和目标不能超过 100%');
      return [key, value];
    }),
  );
}

// Personal choices are stored separately from the published product documents.
// Never turn a selection decision or a cost assumption into a market fact.
export function createBoard({ pool, sql, putDocument }) {
  return async function board(input, user) {
    const market = marketOf(input.market);
    if (!user?.id) throw new Error('请先登录');
    const key = `selection:board:${market}:${createHash('sha256')
      .update(String(user.id))
      .digest('hex')}`;
    async function fetchBoard(c, locking = false) {
      const { rows } = await c.query(
        `SELECT value FROM workspace_documents WHERE name=$1${locking ? ' FOR UPDATE' : ''}`,
        [key],
      );
      return rows[0]?.value || { pins: [], decisions: [], revision: 0 };
    }
    if (input.action === 'server_selection_board') return fetchBoard(pool);
    if (input.action !== 'server_selection_choice' || !isId(input.id))
      throw new Error('操作对象无效');
    const { id, kind } = input;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        sql(
          'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',
          'INSERT INTO workspace_documents(name,value) VALUES($1,$2) ON DUPLICATE KEY UPDATE name=VALUES(name)',
        ),
        [key, { pins: [], decisions: [], revision: 0 }],
      );
      const saved = await fetchBoard(c, true);
      const at = new Date().toISOString();
      if (kind === 'pin') {
        if (
          !['ingredient', 'product'].includes(input.type) ||
          typeof input.on !== 'boolean'
        )
          throw new Error('请选择有效线索');
        saved.pins = saved.pins.filter(
          (row) => row.id !== id || row.type !== input.type,
        );
        if (input.on) {
          if (saved.pins.length >= 500)
            throw new Error('已收藏 500 条线索，请先整理收藏');
          saved.pins.unshift({
            id,
            type: input.type,
            title: text(input.title, 160),
            seed: text(input.seed, 120),
            at,
          });
        }
      } else if (kind === 'decision') {
        const old = saved.decisions.find((item) => item.id === id);
        if ((old?.at || '') !== (input.previousAt || ''))
          throw new Error('这条判断已有更新，请刷新后再试');
        saved.decisions = saved.decisions.filter((row) => row.id !== id);
        if (input.stage !== 'clear') {
          if (!['out', 'pick', 'watch'].includes(input.stage))
            throw new Error('选品状态无效');
          const product = await c.query(
            'SELECT value FROM workspace_documents WHERE name=$1',
            [`business:products:${id}`],
          );
          const p = product.rows[0]?.value;
          if (
            !p ||
            p.id !== id ||
            p.market !== market ||
            p.dataNature === 'demo'
          )
            throw new Error('来源商品已变更，请重新选择');
          if (saved.decisions.length >= 1000)
            throw new Error('清单已记录 1000 款商品，请先整理历史判断');
          if (input.currency !== p.currency)
            throw new Error('商品币种已更新，请刷新后核实再保存');
          const details = {
            stage: input.stage,
            note: text(input.note, 500),
            currency: p.currency,
            at,
            costs: validateCosts(input.costs),
          };
          const history = old
            ? [
                { stage: old.stage, note: old.note, at: old.at },
                ...(old.history || []),
              ].slice(0, 10)
            : [];
          saved.decisions.unshift({
            id,
            title: text(p.titleZh || p.title, 160),
            ...details,
            history,
          });
        }
      } else throw new Error('未知的清单操作');
      saved.revision++;
      await putDocument('workspace_documents', key, saved, false, c);
      await c.query('COMMIT');
      return saved;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      c.release();
    }
  };
}
