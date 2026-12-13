// APX 页面展示渠道、独立目录和文件校验，安装与导出仍走原有事务。
// 修改日期：2026-12-08。自动后台缓存保留任务进度，但不锁住后续安装入口。
// Modified by OpenAI - 2026-12-13。精简导出选择，并在提交前核对渠道与版本风险。
import { useState } from "react";
import {
  Archive,
  Download,
  Gamepad2,
  RefreshCw,
  ShieldCheck,
  Tags,
} from "lucide-react";
import {
  useActions,
  useBackend,
  useTasks,
  useWorkspace,
} from "../hooks/useApp";
import { IPC } from "../core/ipc/commands";
import { bytes } from "../core/domain/resources";
import {
  apxFileState,
  apxInstallState,
  canExportLatestDirectly,
} from "../core/domain/apx";
import { activeTask } from "../core/domain/tasks";
import { Badge, Modal } from "../shared/Ui";
import { ApxDirectories } from "./ApxDirectories";
import { SegmentedTabs } from "../shared/SegmentedTabs";
const channels = [
  ["CN_STEAM", "Steam 国服"],
  ["CN_TAPTAP", "TapTap"],
  ["CN_BILIBILI", "哔哩哔哩"],
  ["CN_WEGAME", "WeGame"],
  ["INT_STEAM", "Steam 国际服"],
  ["CN_ANDROID", "Android"],
];
export function ApxPage() {
  const workspace = useWorkspace();
  const { api, act, busy, notice, setNotice } = useActions();
  const [platform, setPlatform] = useState(
    workspace.data?.settings.pluginPlatform || "CN_STEAM",
  );
  const q = useBackend(IPC.plugin_status, { platform });
  const tasks = useTasks();
  const data = q.data;
  const [confirm, setConfirm] = useState<
    "install" | "restore" | "export" | null
  >(null);
  const [checkedVersion, setCheckedVersion] = useState<string>();
  const [checking, setChecking] = useState(false);
  const platformLabel =
    channels.find(([key]) => key === platform)?.[1] || platform;
  const restricted = platform === "INT_STEAM" || platform === "CN_ANDROID";
  const running = (tasks.data || []).filter(
    (t) =>
      t.kind.startsWith("apx-") && t.kind !== "apx-prefetch" && activeTask(t),
  );
  const waiting = busy || running.length > 0;
  const statusReady =
    !q.isPending &&
    !q.isFetching &&
    !q.error &&
    data?.platform === platform &&
    !data.error;
  const canModify =
    !restricted && !waiting && statusReady && !data.directoryError;
  const canInstall = canModify && !!data.remoteVersion?.trim();
  const hasCache =
    statusReady && data.cacheComplete === true && !!data.cacheVersion?.trim();
  const actionName = confirm === "install" ? "安装" : "还原";

  const checkUpdate = async () => {
    setNotice("");
    setChecking(true);
    setCheckedVersion(undefined);
    const version = await act(
      async () => {
        const result = await api.command<{
          platform: string;
          remoteVersion: string | null;
          error: string | null;
        }>(IPC.plugin_check_update, { platform });
        // 检查失败也可能返回带 error 的旧状态，不能用随后读取的本地清单掩盖错误。
        if (result.error) throw new Error(result.error);
        if (result.platform !== platform || !result.remoteVersion?.trim())
          throw new Error("未取得当前渠道的补丁版本，请重新检查更新。");
        const refreshed = await q.refetch({ throwOnError: true });
        if (
          refreshed.data?.platform !== platform ||
          refreshed.data.remoteVersion !== result.remoteVersion ||
          refreshed.data.error
        )
          throw new Error("检查结果与本地清单不一致，请重新检查更新。");
        return result.remoteVersion;
      },
      "已检查当前渠道的补丁版本",
      { refresh: false },
    );
    setCheckedVersion(version);
    setChecking(false);
  };
  const openConfirmation = (action: NonNullable<typeof confirm>) => {
    setNotice("");
    setConfirm(action);
  };
  const exportCache = async (useCached: boolean) => {
    setNotice("");
    const destination = await act(
      () => api.saveFile(`APX-${platform}.zip`),
      "",
      { refresh: false },
    );
    if (destination) {
      await act(
        async () => {
          await api.task("apx-export", "导出 APX", {
            platform,
            destination,
            useCached,
          });
          setConfirm(null);
        },
        "导出任务已提交，可在任务中心查看进度",
        { refresh: "tasks" },
      );
    }
  };
  const startExport = () => {
    if (statusReady && canExportLatestDirectly(data, platform, checkedVersion))
      return exportCache(false);
    openConfirmation("export");
  };
  return (
    <div className="apx-page">
      {!api.native && (
        <p className="inline-notice" role="status">
          浏览器模拟：渠道、目录、安装与缓存状态仅在当前页生效，刷新后清空；不会下载补丁或写入游戏。
        </p>
      )}
      <div className="page-heading">
        <div>
          <div className="eyebrow">APX PLUGIN</div>
          <h1>APX 客户端补丁</h1>
          <p>核对渠道和适配版本。安装或还原前会备份将被覆盖的已有游戏文件。</p>
        </div>
        <div className="action-row">
          <button
            className="button"
            disabled={waiting || platform === "INT_STEAM"}
            onClick={checkUpdate}
          >
            <RefreshCw size={16} />
            {checking ? "正在检查…" : "检查更新"}
          </button>
          <button
            className="button primary"
            disabled={!canInstall}
            onClick={() => openConfirmation("install")}
          >
            <Download size={16} />
            安装补丁
          </button>
          <button
            className="button"
            disabled={!canModify}
            onClick={() => openConfirmation("restore")}
          >
            还原补丁
          </button>
          <button
            className="button"
            disabled={waiting || q.isPending || platform === "INT_STEAM"}
            onClick={startExport}
          >
            导出补丁
          </button>
        </div>
      </div>
      <SegmentedTabs
        label="选择客户端"
        value={platform}
        disabled={waiting}
        options={channels.map(([value, label]) => ({
          value,
          label,
        }))}
        onChange={(key) => {
          setCheckedVersion(undefined);
          setPlatform(key);
          void act(() => api.settings({ pluginPlatform: key }), "渠道已切换");
        }}
      />
      <div className="apx-status" role="status">
        {checking
          ? `正在检查${platformLabel} 的补丁版本…`
          : q.error
            ? String(q.error)
            : data && data.platform !== platform
              ? "补丁状态与所选渠道不匹配，请重新检查更新。"
              : data?.error ||
                data?.directoryError ||
                data?.warning ||
                (platform === "CN_ANDROID"
                  ? "Android 仅支持导出补丁，请在设备上安装。"
                  : platform === "INT_STEAM"
                    ? "国际服不支持 APX 补丁。"
                    : data?.versionMatch === false
                      ? "本地游戏版本与补丁适配版本不一致，请核对后安装。"
                      : q.isPending
                        ? "正在检查本地文件…"
                        : !data?.remoteVersion
                          ? "请先检查更新，获取当前渠道的补丁版本。"
                          : "补丁安装状态已按本地文件核对。")}
      </div>
      <div className="stats-grid apx-stats">
        {(
          [
            [
              Gamepad2,
              "本地游戏版本",
              data?.localGameVersion || "未检测",
              data?.localVersionSource || "选择下方游戏目录",
            ],
            [
              Tags,
              "远端补丁版本",
              data?.remoteVersion ? `v${data.remoteVersion}` : "待检查",
              `适配游戏 ${data?.remoteGameVersion || "未知"} · 清单生成 ${data?.remoteGeneratedAt || "未知"}`,
            ],
            [
              ShieldCheck,
              "本地补丁状态",
              data ? apxInstallState(data) : "待检查",
              `本地版本 ${data?.localPluginVersion || "未安装"}`,
            ],
            [
              Archive,
              "已安装 / 总文件数",
              `${data?.installedFiles || 0} / ${data?.totalFiles || 0}`,
              bytes(data?.totalBytes || 0),
            ],
          ] as const
        ).map(([Icon, title, value, detail]) => (
          <article className="stat" key={title}>
            <div className="apx-stat-body">
              <span className="apx-stat-icon" aria-hidden="true">
                <Icon size={16} />
              </span>
              <div>
                <h2>{title}</h2>
                <strong title={value}>{value}</strong>
              </div>
            </div>
            <small
              className={
                title === "远端补丁版本" ? "apx-remote-detail" : undefined
              }
              title={detail}
            >
              {detail}
            </small>
          </article>
        ))}
      </div>
      {running.map((t) => (
        <div className="settings-card" key={t.id}>
          <div className="section-heading">
            <strong>{t.title}</strong>
            <button
              className="button"
              disabled={busy || !t.canCancel}
              onClick={() => void act(() => api.cancel(t.id), "正在取消任务")}
            >
              取消
            </button>
          </div>
          <p>{t.message}</p>
          <progress
            max={t.total || undefined}
            value={t.total ? t.done : undefined}
          />
          <small>
            {t.total ? `${bytes(t.done)} / ${bytes(t.total)}` : "准备中"}
            {t.speed ? ` · ${bytes(t.speed)}/s` : ""}
          </small>
        </div>
      ))}
      <ApxDirectories
        key={platform}
        platform={platform}
        platformLabel={platformLabel}
        data={data}
        defaultPolicy={workspace.data?.settings.pluginDirectoryDefaultPolicy}
        waiting={waiting}
        onRefresh={() => q.refetch()}
      />
      <details className="settings-card">
        <summary>文件清单与校验 · {data?.files?.length || 0} 项</summary>
        {(data?.files || []).map((f: any) => (
          <div className="apx-file" key={f.relativePath}>
            <div>
              <strong>{f.description || f.relativePath}</strong>
              <code>{f.target || f.relativePath}</code>
              <small>
                {bytes(f.actualSize || 0)} / {bytes(f.expectedSize)}
                {f.validationError && ` · ${f.validationError}`}
              </small>
            </div>
            <Badge tone={f.installed ? "success" : ""}>{apxFileState(f)}</Badge>
            <button
              className="button"
              disabled={!f.present}
              onClick={() =>
                void act(() =>
                  api.command(IPC.plugin_reveal, { path: f.target }),
                )
              }
            >
              定位
            </button>
          </div>
        ))}
      </details>
      {confirm && (
        <Modal
          open
          title={
            confirm === "export"
              ? "导出 APX 补丁"
              : `确认${actionName} APX 补丁`
          }
          closeDisabled={busy}
          onClose={() => setConfirm(null)}
        >
          <div className="wizard-body">
            {notice && (
              <p className="danger" role="alert">
                {notice}
              </p>
            )}
            {confirm === "export" ? (
              <>
                <p>
                  {platformLabel} · 仅生成补丁包，不修改游戏文件。
                  {hasCache
                    ? "当前缓存可能不是最新版。"
                    : "未确认有完整缓存，可联网检查最新版本后导出。"}
                </p>
                <button
                  className="button"
                  disabled={!hasCache || waiting}
                  onClick={() => exportCache(true)}
                >
                  导出当前缓存 {hasCache && data.cacheVersion}
                </button>
                <button
                  className="button primary"
                  disabled={waiting}
                  onClick={() => exportCache(false)}
                >
                  下载最新缓存后导出
                </button>
              </>
            ) : (
              <>
                <p>
                  请确认游戏目录属于 {platformLabel}
                  ，渠道不匹配可能导致游戏异常。
                </p>
                {data?.gameRootDir && <code>{data.gameRootDir}</code>}
                <p>
                  本地游戏：{data?.localGameVersion || "未知"}；适配版本：
                  {data?.remoteGameVersion || "未知"}；补丁版本：
                  {data?.remoteVersion || "未知"}。
                </p>
                {data?.versionMatch === false ? (
                  <p className="danger" role="alert">
                    版本不匹配，继续{actionName}可能导致游戏异常。
                  </p>
                ) : data?.versionMatch !== true ? (
                  <p className="danger">
                    无法确认游戏版本是否适配，请先核对版本。
                  </p>
                ) : null}
                {(!checkedVersion ||
                  checkedVersion !== data?.remoteVersion) && (
                  <p>
                    尚未核实最新清单，建议先检查更新。执行时将重新获取清单。
                  </p>
                )}
                <p>
                  {confirm === "install"
                    ? "将安装该渠道的补丁文件。"
                    : "将使用该渠道清单提供的原件还原，不读取历史备份。"}
                  覆盖前会备份现有游戏文件，写入失败时尝试回滚。
                </p>
                <button
                  className="button primary"
                  disabled={confirm === "install" ? !canInstall : !canModify}
                  onClick={() =>
                    act(
                      async () => {
                        setNotice("");
                        await api.task(
                          `apx-${confirm}`,
                          `${actionName} APX`,
                          confirm === "install"
                            ? { platform, force: data?.versionMatch === false }
                            : { platform },
                        );
                        setConfirm(null);
                      },
                      `${actionName}任务已提交，可在任务中心查看进度`,
                      { refresh: "tasks" },
                    )
                  }
                >
                  {busy ? "正在提交…" : `确认${actionName}`}
                </button>
              </>
            )}
            <button
              className="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
            >
              取消
            </button>
          </div>
        </Modal>
      )}
      {!confirm && notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
