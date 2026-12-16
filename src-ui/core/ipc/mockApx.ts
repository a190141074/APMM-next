// APX 浏览器流程使用内存文件状态和版本收据，不请求远端、不操作游戏和下载缓存。
// Modified by OpenAI - 2026-12-10。缓存任务仅返回缓存回执。
// 修改日期：2026-12-08。模拟后台缓存，并区分安装完成与完整缓存就绪。
// Modified by OpenAI - 2026-12-15。Steam 两条模拟渠道共用安装目录与补丁文件状态。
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
  CN_STEAM_TEST: "Steam 国服测试版",
  CN_TAPTAP: "TapTap",
  CN_BILIBILI: "哔哩哔哩",
  CN_WEGAME: "WeGame",
  INT_STEAM: "Steam 国际服",
  CN_ANDROID: "Android",
};
type PlatformState = {
  remote: string;
  cache: string | null;
  updateCheckCompleted: boolean;
  updateNotPublished: boolean;
  game: GameState;
};
type GameState = {
  localPluginVersion: string | null;
  localPluginPlatform: string | null;
  directories: Record<string, string>;
};
type WorkspaceApxState = {
  channels: Map<string, PlatformState>;
  steamGame: GameState;
};
const states = new WeakMap<WorkspaceSnapshot, WorkspaceApxState>();
function platformState(workspace: WorkspaceSnapshot, requested: unknown) {
  const platform = String(
    requested || workspace.settings.pluginPlatform || "CN_STEAM",
  );
  if (!labels[platform]) throw Error("未知 APX 渠道");
  let state = states.get(workspace);
  if (!state) {
    state = {
      channels: new Map(),
      steamGame: {
        localPluginVersion: null,
        localPluginPlatform: null,
        directories: {
          root: "preview://apx/CN_STEAM/game",
          data: "preview://apx/CN_STEAM/game/Data",
          locallow: "preview://apx/CN_STEAM/LocalLow",
        },
      },
    };
    states.set(workspace, state);
  }
  let current = state.channels.get(platform);
  if (!current) {
    const game =
      platform === "CN_STEAM" || platform === "CN_STEAM_TEST"
        ? state.steamGame
        : {
            localPluginVersion: null,
            localPluginPlatform: null,
            directories: {
              root: `preview://apx/${platform}/game`,
              data: `preview://apx/${platform}/game/Data`,
              locallow: `preview://apx/${platform}/LocalLow`,
            },
          };
    current = {
      remote: "1.0.0",
      cache: null,
      updateCheckCompleted: false,
      updateNotPublished: false,
      game,
    };
    state.channels.set(platform, current);
  }
  return { platform, current };
}
function snapshot(platform: string, current: PlatformState) {
  const installed = current.game.localPluginVersion === current.remote;
  const files = [
    ["APXBridge.dll", "APX 桥接组件"],
    ["Addressables/__info", "Addressables 缓存时间戳与元数据信息"],
    ["Addressables/__data", "Addressables 补丁有效载荷"],
  ].map(([relativePath, description]) => ({
    relativePath,
    description,
    target: `${current.game.directories.data}/${relativePath}`,
    targetType: "data",
    size: 1024,
    expectedSize: 1024,
    actualSize: current.game.localPluginVersion ? 1024 : null,
    sha256: "预览模拟摘要",
    present: !!current.game.localPluginVersion,
    installed,
    validationError: null,
  }));
  return {
    platform,
    platformLabel: labels[platform],
    platforms: Object.entries(labels).map(([key, label]) => ({ key, label })),
    localGameVersion: "3.3.0",
    localVersionSource: "浏览器模拟游戏版本",
    localPluginVersion: current.game.localPluginVersion,
    localPluginPlatform: current.game.localPluginPlatform,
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
    updateCheckCompleted: current.updateCheckCompleted,
    updateNotPublished: current.updateNotPublished,
    updateCheckError: null,
    installedFiles: installed ? files.length : 0,
    totalFiles: files.length,
    totalBytes: 3072,
    files,
    locallowDir: current.game.directories.locallow,
    gameDataDir: current.game.directories.data,
    gameRootDir: current.game.directories.root,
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
    current.updateCheckCompleted = true;
    current.updateNotPublished = false;
    value = snapshot(platform, current);
  } else if (command === IPC.plugin_match_directory) {
    if (!Object.hasOwn(current.game.directories, args.which))
      throw Error("未知 APX 目录类型");
    value = [current.game.directories[args.which]];
  } else if (command === IPC.plugin_set_directory) {
    if (
      !Object.hasOwn(current.game.directories, args.which) ||
      !String(args.path).startsWith("preview://")
    )
      throw Error("请选择预览示例目录");
    current.game.directories[args.which] = args.path;
    value = current.game.directories;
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
    current.game.localPluginVersion = current.remote;
    current.game.localPluginPlatform = platform;
    current.updateCheckCompleted = true;
    current.updateNotPublished = false;
  } else if (kind === "apx-restore") {
    current.game.localPluginVersion = null;
    current.game.localPluginPlatform = null;
  } else {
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
