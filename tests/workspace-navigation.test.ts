import { describe, expect, it } from 'vitest';

import { marketQuery } from '../apps/web-antd/src/views/intelligence/market-navigation';
import { isSelectionPage, workspaceActivePath, workspaceSections, workspaceTabs } from '../apps/web-antd/src/views/intelligence/navigation';
import { productPlatform, productProvider } from '../apps/web-antd/src/views/intelligence/product-source';
describe('consolidated workspace navigation', () => {
  it('keeps old routes within the correct group and uses one monitor entry', () => {
    expect(workspaceActivePath('/selected-keywords')).toBe('/research');
    expect(workspaceActivePath('/consumer-insights/reports/123')).toBe('/consumer-insights');
    expect(workspaceActivePath('/monitor', 'monitors')).toBe('/monitor');
    expect(workspaceActivePath('/monitor', 'tasks')).toBe('/monitor');
    expect(workspaceTabs('/trends', false).map(t => t.path)).toContain('/selected-keywords');
    expect(workspaceSections.flatMap(s => s.links).filter(l => l.path.startsWith('/monitor'))).toHaveLength(1);
    expect(workspaceTabs('/ads', true).map(t => t.title)).toEqual(['广告素材', '广告主', '广告分析报告']);
    expect(workspaceActivePath('/ad-reports')).toBe('/ads');
    expect(workspaceTabs('/settings', true).at(-1)?.path).toBe('/workspace-settings');
  });
  it('keeps keyword tools in the library and clears only stale market context', () => {
    expect(['/opportunities', '/concepts', '/shortlist'].every((path) => isSelectionPage(path))).toBe(true);
    expect(['/research', '/selected-keywords', '/trends', '/overview'].some((path) => isSelectionPage(path))).toBe(false);
    expect(marketQuery('/research', {
      conceptBatch: 'A & B', conceptWeek: '2026-12-14', market: 'US',
      keywordId: 'a', extend: 'A & B', new: '1', tab: 'list',
    })).toEqual({ tab: 'list' });
    expect(marketQuery('/monitor', { job: 'old', tab: 'tasks' })).toEqual({ tab: 'tasks' });
  });
  it('does not advertise restricted source or model settings to researchers', () => {
    expect(workspaceTabs('/administration', false).map(t => t.path)).not.toContain('/settings');
    expect(workspaceSections.flatMap(s => s.links).find(l => l.path === '/usage')?.admin).toBe(true);
  });
  it('does not infer a platform from the provider name', () => {
    expect(productPlatform({ sourcePlatform: 'Amazon', siteId: '' })).toBe('Amazon');
    expect(productProvider({ sourceProvider: 'Sorftime', siteId: '' })).toBe('Sorftime');
    expect(productPlatform({ siteId: '' })).toBe('未记录');
    expect(productPlatform({ siteId: 's1' })).toBe('未记录');
  });
});
