// APX 的文件状态使用后端校验结果，更新提示仅在远端数字版本更高时显示。
// Modified by OpenAI - 2026-12-13。区分完整缓存、已检查的版本和仅来自本地的清单快照。
type ApxExportStatus = {
  platform: string;
  error?: string | null;
  cacheComplete: boolean;
  cacheUpToDate: boolean;
  cacheVersion: string | null;
  remoteVersion: string | null;
};

/** 直达保存框仍须走后端的最新清单校验。只有用户明确选用缓存时才允许离线导出。 */
export function canExportLatestDirectly(
  status: ApxExportStatus | undefined,
  platform: string,
  checkedVersion?: string,
) {
  if (!status || status.platform !== platform || status.error) return false;
  if (status.cacheComplete === false)
    return status.cacheVersion === null && status.cacheUpToDate === false;
  // plugin_status 的 cacheUpToDate 只比较两份本地记录，不能单独证明远端版本。
  return (
    status.cacheComplete === true &&
    status.cacheUpToDate === true &&
    !!checkedVersion?.trim() &&
    status.remoteVersion === checkedVersion &&
    status.cacheVersion === checkedVersion
  );
}

function remoteVersionIsNewer(local: string, remote: string) {
  const parse = (value: string) => {
    const normalized = value.trim().replace(/^v/i, "");
    return /^\d+(\.\d+)*$/.test(normalized)
      ? normalized.split(".").map(Number)
      : null;
  };
  const localParts = parse(local);
  const remoteParts = parse(remote);
  if (!localParts || !remoteParts) return false;
  for (
    let index = 0;
    index < Math.max(localParts.length, remoteParts.length);
    index++
  ) {
    const difference = (remoteParts[index] || 0) - (localParts[index] || 0);
    if (difference) return difference > 0;
  }
  return false;
}

export function apxFileState(file: {
  present: boolean;
  installed: boolean;
  validationError?: string | null;
}) {
  if (file.installed) return "已安装";
  if (!file.present) return "缺失";
  if (file.validationError) return "校验失败";
  return "待更新";
}
export function apxInstallState(data: {
  totalFiles?: number;
  installedFiles?: number;
  localPluginVersion?: string;
  remoteVersion?: string;
  files?: {
    present: boolean;
    installed: boolean;
    validationError?: string | null;
  }[];
}) {
  if (
    data.localPluginVersion &&
    data.remoteVersion &&
    remoteVersionIsNewer(data.localPluginVersion, data.remoteVersion)
  )
    return "待更新";
  if (data.totalFiles && data.installedFiles === data.totalFiles)
    return "已安装";
  if (data.files?.some((f) => f.validationError)) return "校验失败";
  if (data.installedFiles) return "部分安装";
  return data.totalFiles ? "未安装" : "待检查";
}
