import { ref } from 'vue';

import { keywordIdentity } from './keyword-identity';

interface MatchResult {
  keywords: string[];
  existingKeywords: string[];
}

export function parseConceptSeeds(text: string) {
  const seen = new Set<string>();
  return text.split(/[\n,，]/).map((value) => value.normalize('NFKC').replaceAll(/\s+/g, ' ').trim()).filter((value) => {
    const key = keywordIdentity(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function useConceptSeedMatching(match: (keywords: string[]) => Promise<MatchResult>) {
  const busy = ref(false);
  const error = ref('');
  const existingKeywords = ref<string[]>([]);
  let revision = 0;

  function invalidate() {
    revision += 1;
    busy.value = false;
    error.value = '';
  }

  function reset() {
    invalidate();
    existingKeywords.value = [];
  }

  function recordExisting(keywords: string[]) {
    existingKeywords.value = parseConceptSeeds([...existingKeywords.value, ...keywords].join('\n'));
  }

  async function filter(text: string) {
    const current = ++revision;
    const keywords = parseConceptSeeds(text);
    busy.value = true;
    error.value = '';
    try {
      const result = keywords.length ? await match(keywords) : { keywords: [], existingKeywords: [] };
      if (current !== revision) return null;
      recordExisting(result.existingKeywords);
      return parseConceptSeeds(result.keywords.join('\n'));
    } catch (cause) {
      if (current !== revision) return null;
      error.value = cause instanceof Error ? cause.message : '关键词库匹配失败，请重试。';
      return null;
    } finally {
      if (current === revision) busy.value = false;
    }
  }

  return { busy, error, existingKeywords, filter, invalidate, recordExisting, reset };
}
