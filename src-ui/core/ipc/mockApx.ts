// APX 浏览器流程使用内存文件状态和版本收据，不请求远端、不操作游戏和下载缓存。
// Modified by OpenAI - 2026-12-10。缓存任务仅返回缓存回执。
// 修改日期：2026-12-08。模拟后台缓存，并区分安装完成与完整缓存就绪。
import { IPC } from "./commands";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

export const MOCK_APX_TASK_KINDS = [
  "apx-cache",
  "apx-prefetch",
  "apx-install",
  "apx-restore",
  "apx-export",
] as const;
const labels: Record<string, string> = {
  CN_STEAM: "Steam 国服",
  CN_TAPTAP: "TapTap",
  CN_BILIBILI: "哔哩哔哩",
  CN_WEGAME: "WeGame",
  INT_STEAM: "Steam 国际服",
  CN_ANDROID: "Android",
};
type PlatformState = {
  remote: string;
  local: string | null;
  cache: string | null;
  directories: Record<string, string>;
};
const states = new WeakMap<WorkspaceSnapshot, Map<string, PlatformState>>();
function platformState(workspace: WorkspaceSnapshot, requested: unknown) {
  const platform = String(
    requested || workspace.settings.pluginPlatform || "CN_STEAM",
  );
  if (!labels[platform]) throw Error("未知 APX 渠道");
  let platforms = states.get(workspace);
  if (!platforms) states.set(workspace, (platforms = new Map()));
  let current = platforms.get(platform);
  if (!current) {
    current = {
      remote: "1.0.0",
      local: null,
      cache: null,
      directories: {
        root: `preview://apx/${platform}/game`,
        data: `preview://apx/${platform}/game/Data`,
        locallow: `preview://apx/${platform}/LocalLow`,
      },
    };
    platforms.set(platform, current);
  }
  return { platform, current };
}
function snapshot(platform: string, current: PlatformState) {
  const installed = current.local === current.remote;
  const files = [
    ["APXBridge.dll", "APX 桥接组件"],
    ["Addressables/__info", "Addressables 缓存时间戳与元数据信息"],
    ["Addressables/__data", "Addressables 补丁有效载荷"],
  ].map(([relativePath, description]) => ({
    relativePath,
    description,
    target: `${current.directories.data}/${relativePath}`,
    targetType: "data",
    size: 1024,
    expectedSize: 1024,
    actualSize: current.local ? 1024 : null,
    sha256: "预览模拟摘要",
    present: !!current.local,
    installed,
    validationError: null,
  }));
  return {
    platform,
    platformLabel: labels[platform],
    platforms: Object.entries(labels).map(([key, label]) => ({ key, label })),
    localGameVersion: "3.3.0",
    localVersionSource: "浏览器模拟游戏版本",
    localPluginVersion: current.local,
    remoteVersion: current.remote,
    remoteGameVersion: "3.3.0",
    remoteGeneratedAt:
      current.remote === "1.0.0"
        ? "2026-11-26 20:00:00 +08:00"
        : "2026-11-26 21:00:00 +08:00",
    versionMatch: true,
    warning:
      "浏览器模拟：补丁检查、安装、还原和导出仅影响当前页面，刷新后重置。",
    directoryError: null,
    error: null,
    installedFiles: installed ? files.length : 0,
    totalFiles: files.length,
    totalBytes: 3072,
    files,
    locallowDir: current.directories.locallow,
    gameDataDir: current.directories.data,
    gameRootDir: current.directories.root,
    cacheVersion: current.cache,
    cacheComplete: !!current.cache,
    cacheUpToDate: current.cache === current.remote,
    cacheFiles: current.cache ? 3 : 0,
    cacheBytes: current.cache ? 3072 : 0,
  };
}
/** 检查更新明确推进示例版本一次，让已安装到发现新版的状态可批注。 */
export function mockApx(
  command: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const supported = [
    IPC.plugin_status,
    IPC.plugin_check_update,
    IPC.plugin_match_directory,
    IPC.plugin_set_directory,
    IPC.plugin_open_dir,
    IPC.plugin_reveal,
    IPC.plugin_cancel,
  ];
  if (!(supported as string[]).includes(command)) return { handled: false };
  const { platform, current } = platformState(workspace, args.platform);
  let value: unknown;
  if (command === IPC.plugin_status) value = snapshot(platform, current);
  else if (command === IPC.plugin_check_update) {
    if (platform === "INT_STEAM") throw Error("国际服不支持 APX 补丁");
    current.remote = "1.1.0";
    value = snapshot(platform, current);
  } else if (command === IPC.plugin_match_directory) {
    if (!Object.hasOwn(current.directories, args.which))
      throw Error("未知 APX 目录类型");
    value = [current.directories[args.which]];
  } else if (command === IPC.plugin_set_directory) {
    if (
      !Object.hasOwn(current.directories, args.which) ||
      !String(args.path).startsWith("preview://")
    )
      throw Error("请选择预览示例目录");
    current.directories[args.which] = args.path;
    value = current.directories;
  } else if (command === IPC.plugin_open_dir || command === IPC.plugin_reveal)
    value = "浏览器模拟定位，不打开本地目录";
  return { handled: true, value: structuredClone(value) };
}
/** 任务中心完成取消裁决后一次性提交；导出返回模拟路径，不产生 ZIP。 */
export function commitMockApxTask(
  kind: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  if (!(MOCK_APX_TASK_KINDS as readonly string[]).includes(kind))
    throw Error("未知 APX 预览任务");
  const { platform, current } = platformState(workspace, args.platform);
  if (platform === "INT_STEAM") throw Error("国际服不支持 APX 补丁");
  if (
    (kind === "apx-install" || kind === "apx-restore") &&
    platform === "CN_ANDROID"
  )
    throw Error("Android 仅支持导出补丁");
  if (kind === "apx-cache" || kind === "apx-prefetch") {
    current.cache = current.remote;
    return {
      platform,
      platformLabel: labels[platform],
      cacheVersion: current.cache,
      cacheComplete: true,
      cacheFiles: 3,
      cacheBytes: 3072,
      simulated: true,
    };
  } else if (kind === "apx-install") {
    current.local = current.remote;
  } else if (kind === "apx-restore") current.local = null;
  else {
    if (!String(args.destination || "").startsWith("preview://exports/"))
      throw Error("请选择预览导出位置");
    if (args.useCached && !current.cache) throw Error("没有完整缓存可供导出");
    if (!args.useCached) current.cache = current.remote;
    return {
      simulated: true,
      path: args.destination,
      version: current.cache,
      files: 3,
      message: "模拟导出完成，未生成实际 ZIP 文件",
    };
  }
  return { ...snapshot(platform, current), simulated: true };
}
