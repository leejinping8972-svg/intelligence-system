export const platformName = '跨境选品监控平台';

const legacyNames = new Set([
  '知衡情报',
  '情报工作区',
  'Luckdate 情报系统',
  'Luckdate情报系统',
  'Luckdate选品情报系统',
]);

// Upgrade former built-in names in cached and cloud configuration together.
export function currentPlatformName(value: string) {
  const name = value.trim();
  return !name || legacyNames.has(name) ? platformName : name;
}
