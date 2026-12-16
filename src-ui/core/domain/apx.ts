// APX 的文件状态使用后端校验结果，Steam 双渠道提醒只在两条清单检查结果明确时显示。
// Modified by OpenAI - 2026-12-13。区分完整缓存、已检查的版本和仅来自本地的清单快照。
// Modified by OpenAI - 2026-12-15。增加双 Steam 清单版本比较规则。
// Modified by OpenAI - 2026-12-16。修正未安装、并列版本与未检查状态的比较结果。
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

/** 比较 APX 使用的纯数字点分版本；无法识别的版本返回 null。 */
export function compareApxVersions(
  left: string,
  right: string,
): -1 | 0 | 1 | null {
  const parse = (value: string) => {
    const normalized = value.trim().replace(/^v/i, "");
    return /^\d+(\.\d+)*$/.test(normalized)
      ? normalized.split(".").map((part) => BigInt(part))
      : null;
  };
  const leftParts = parse(left);
  const rightParts = parse(right);
  if (!leftParts || !rightParts) return null;
  for (
    let index = 0;
    index < Math.max(leftParts.length, rightParts.length);
    index++
  ) {
    const leftPart = leftParts[index] ?? 0n;
    const rightPart = rightParts[index] ?? 0n;
    if (leftPart !== rightPart) return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export type SteamApxChannelStatus = {
  platform: string;
  platformLabel?: string;
  localPluginVersion?: string | null;
  localPluginPlatform?: string | null;
  remoteVersion?: string | null;
  updateCheckCompleted?: boolean;
  updateNotPublished?: boolean;
  updateCheckError?: string | null;
};

export type SteamApxUpdateComparison = {
  installed: boolean;
  installedVersion: string | null;
  installedPlatform: string | null;
  latestVersion: string | null;
  latestPlatform: string | null;
  needsUpdate: boolean;
  unresolved: boolean;
  error: string | null;
};

/** 只比较两条 Steam 清单都已检查或明确未发布时的版本，并沿用共享安装收据。 */
export function compareSteamApxChannels(
  channels: { status?: SteamApxChannelStatus; failed?: boolean }[],
  preferredPlatform?: string,
): SteamApxUpdateComparison {
  const installed = channels
    .map(({ status }) => status)
    .find((status) => status?.localPluginVersion?.trim());
  const installedVersion = installed?.localPluginVersion?.trim() || null;
  const installedPlatform = installed
    ? installed.localPluginPlatform || installed.platform
    : null;
  const base = {
    installed: !!installedVersion,
    installedVersion,
    installedPlatform,
    latestVersion: null,
    latestPlatform: null,
    needsUpdate: false,
    unresolved: false,
    error: null,
  } satisfies SteamApxUpdateComparison;
  const candidates: { version: string; platform: string }[] = [];
  for (const channel of channels) {
    const status = channel.status;
    if (channel.failed || !status)
      return installedVersion
        ? { ...base, unresolved: true, error: "无法读取 Steam 渠道状态" }
        : base;
    if (status.updateCheckError)
      return installedVersion
        ? {
            ...base,
            unresolved: true,
            error: `${status.platformLabel || status.platform}：${status.updateCheckError}`,
          }
        : base;
    if (!status.updateCheckCompleted)
      return installedVersion
        ? { ...base, unresolved: true, error: null }
        : base;
    if (status.updateNotPublished) continue;
    const version = status.remoteVersion?.trim();
    if (!version || compareApxVersions(version, version) === null)
      return installedVersion
        ? { ...base, unresolved: true, error: null }
        : base;
    candidates.push({ version, platform: status.platform });
  }
  if (!candidates.length) return base;
  const highest = candidates.reduce((current, candidate) =>
    compareApxVersions(candidate.version, current.version) === 1
      ? candidate
      : current,
  );
  const tied = candidates.filter(
    (candidate) => compareApxVersions(candidate.version, highest.version) === 0,
  );
  const latest =
    tied.find((candidate) => candidate.platform === preferredPlatform) ||
    tied.find((candidate) => candidate.platform === installedPlatform) ||
    tied.find((candidate) => candidate.platform === "CN_STEAM") ||
    tied[0];
  const localComparison = installedVersion
    ? compareApxVersions(installedVersion, latest.version)
    : null;
  if (installedVersion && localComparison === null)
    return { ...base, unresolved: true };
  return {
    ...base,
    latestVersion: latest.version,
    latestPlatform: latest.platform,
    needsUpdate: localComparison === -1,
  };
}

function remoteVersionIsNewer(local: string, remote: string) {
  return compareApxVersions(local, remote) === -1;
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
