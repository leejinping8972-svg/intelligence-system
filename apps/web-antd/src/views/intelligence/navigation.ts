export interface WorkspaceLink { title: string; path: string; icon?: string; admin?: boolean; }
export const workspaceSections: { title?: string; links: WorkspaceLink[] }[] = [
  { links: [
    { title: '发现机会', path: '/opportunities', icon: 'lucide:compass' },
    { title: '概念库', path: '/concepts', icon: 'lucide:layers' },
    { title: '选品清单', path: '/shortlist', icon: 'lucide:list-checks' },
    { title: '关键词研究', path: '/research', icon: 'lucide:trending-up' },
  ] },
  { title: '情报库', links: [
    { title: '情报总览', path: '/overview', icon: 'lucide:layout-dashboard' },
    { title: '新品雷达', path: '/radar', icon: 'lucide:telescope' },
    { title: '研究档案', path: '/consumer-insights', icon: 'lucide:folder-open' },
    { title: '商品库', path: '/products', icon: 'lucide:package-search' },
    { title: '独立站', path: '/sites', icon: 'lucide:globe' },
    { title: '广告', path: '/ads', icon: 'lucide:megaphone' },
    { title: '内容与公共情报', path: '/signals', icon: 'lucide:book-open' },
  ] },
  { title: '运行中心', links: [
    { title: '监控与任务', path: '/monitor', icon: 'lucide:activity' },
    { title: '资源消耗', path: '/usage', icon: 'lucide:chart-no-axes-combined', admin: true },
    { title: '设置', path: '/settings', icon: 'lucide:settings-2', admin: true },
  ] },
];
export function isSelectionPage(path: string) {
  return ['/concepts', '/opportunities', '/shortlist'].includes(path);
}

export function workspaceActivePath(path: string, _tab?: unknown) {
  if (['/research', '/selected-keywords', '/trends'].includes(path)) return '/research';
  if (['/ingredient-research', '/opportunity-statistics', '/radar'].includes(path)) return '/radar';
  if (path.startsWith('/consumer-insights')) return '/consumer-insights';
  if (path === '/reviews') return '/overview';
  if (path === '/monitor') return '/monitor';
  if (['/ad-reports', '/ads', '/advertisers'].includes(path)) return '/ads';
  if (['/administration', '/ai-config', '/imports', '/releases', '/settings', '/workspace-settings'].includes(path)) return '/settings';
  return path;
}
export function workspaceTabs(path: string, admin: boolean): WorkspaceLink[] {
  const active = workspaceActivePath(path);
  if (active === '/research') return [{ title: '概念关键词', path: '/research' }, { title: '已入选', path: '/selected-keywords' }, { title: '趋势对比', path: '/trends' }];
  if (active === '/radar') return [{ title: '新品雷达', path: '/radar' }, { title: '分类统计', path: '/opportunity-statistics' }, { title: '成分风向', path: '/ingredient-research' }];
  if (active === '/overview') return [{ title: '情报总览', path: '/overview' }];
  if (active === '/consumer-insights') return [{ title: '研究与报告', path: '/consumer-insights' }];
  if (active === '/ads') return [{ title: '广告素材', path: '/ads' }, { title: '广告主', path: '/advertisers' }, { title: '广告分析报告', path: '/ad-reports' }];
  if (active === '/settings') return [
    ...(admin ? [{ title: '数据源连接', path: '/settings' }, { title: 'AI 配置', path: '/ai-config' }] : []),
    { title: '账号与管理', path: '/administration' }, { title: '数据导入', path: '/imports' },
    ...(admin ? [{ title: '代码日志', path: '/releases' }] : []),
    ...(admin ? [{ title: '工作区', path: '/workspace-settings' }] : []),
  ];
  return [];
}
