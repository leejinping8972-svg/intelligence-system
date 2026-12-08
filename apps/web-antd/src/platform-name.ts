export const platformName = '跨境选品监控平台';

// Historical built-in names. They are not shown; cached and saved configs still map to platformName.
const legacyNames = new Set([
  '知衡情报',
  '情报工作区',
  'Luckdate 情报系统',
  'Luckdate情报系统',
  'Luckdate选品情报系统',
]);
export function currentPlatformName(value: string) {
  const name = value.trim();
  return !name || legacyNames.has(name) ? platformName : name;
}
