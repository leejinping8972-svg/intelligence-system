import { keywordIdentitySql } from './keyword-identity.mjs';

// Rank each spelling group once. A correlated anti-join otherwise compares
// JSON identities for every candidate pair on engines without a hash anti-join.
// Keep the historical priorities, including unknown review statuses: equally
// ranked statuses each keep their own winner, just as the old predicate did.
export function keywordListWinners(sql, marketSlot = '') {
  const identity = keywordIdentitySql(sql, 'd');
  const reviewRank = "CASE d.review_status WHEN 'selected' THEN 2 WHEN 'excluded' THEN 0 ELSE 1 END";
  return `r.id IN (SELECT keyword_winners.id FROM (
    SELECT d.id,${reviewRank} AS review_rank,
      MAX(${reviewRank}) OVER (PARTITION BY d.market,${identity}) AS best_review_rank,
      ROW_NUMBER() OVER (PARTITION BY d.market,${identity},d.review_status
        ORDER BY d.favorite DESC,COALESCE(d.score,-1) DESC,d.id ASC) AS status_position
    FROM workspace_read_rows d WHERE d.collection='keywords'${marketSlot ? ` AND d.market=${marketSlot}` : ''}
  ) keyword_winners WHERE keyword_winners.review_rank=keyword_winners.best_review_rank AND keyword_winners.status_position=1)`;
}
