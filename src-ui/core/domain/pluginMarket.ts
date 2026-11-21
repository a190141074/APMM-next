// 插件卡片只有在已知远端数字版本更高时显示更新状态。
export function pluginHasUpdate(local?: string | null, remote?: string | null) {
  const parse = (value?: string | null) => {
    const version = value?.trim().replace(/^v/i, "") || "";
    return /^\d+(\.\d+)*$/.test(version)
      ? version.split(".").map(Number)
      : null;
  };
  const current = parse(local),
    available = parse(remote);
  if (!current || !available) return false;
  for (
    let index = 0;
    index < Math.max(current.length, available.length);
    index++
  ) {
    const delta = (available[index] || 0) - (current[index] || 0);
    if (delta) return delta > 0;
  }
  return false;
}
