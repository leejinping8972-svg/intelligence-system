import { createHash } from 'node:crypto';

import { keywordIdentity } from './keyword-identity.mjs';

// A source result may have been saved before its task checkpoint. Its identity
// must remain the same when that saved response is processed after a restart.
export function expansionKeywordId(jobId, market, term) {
  const bytes = createHash('sha256').update(JSON.stringify([String(jobId), market, keywordIdentity(term)])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function keywordIdentityLock(term) {
  return `write:keyword-identity:${createHash('sha256').update(keywordIdentity(term)).digest('hex')}`;
}
