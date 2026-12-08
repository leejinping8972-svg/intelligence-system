export function publicBranding(value = {}) {
  const configuredName =
    typeof value?.appName === 'string' && value.appName.trim()
      ? value.appName.trim().slice(0, 80)
      : '';
  // Historical built-in names. They are not shown; saved configs still resolve to the current name.
  const appName = [
    '',
    '知衡情报',
    '情报工作区',
    'Luckdate 情报系统',
    'Luckdate情报系统',
    'Luckdate选品情报系统',
  ].includes(configuredName)
    ? '跨境选品监控平台'
    : configuredName;
  let logo = '/admin/hci-logo.svg';
  const candidate = typeof value?.logo === 'string' ? value.logo : '';
  if (candidate.length <= 750_000) {
    if (/^data:image\/(png|jpeg|webp);base64,[a-z\d+/=]+$/i.test(candidate)) logo = candidate;
    else {
      try {
        const url = new URL(candidate, 'https://is.luckdate.com');
        if (candidate && url.protocol === 'https:' && !url.username && !url.password)
          logo = candidate === '/hci-logo.svg' ? '/admin/hci-logo.svg' : url.href;
      } catch {
        /* Use the default image for invalid URLs. */
      }
    }
  }
  return { appName, logo };
}
