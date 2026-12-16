// 修改日期：2026-12-08。验证后台缓存不禁用安装按钮，前台安装仍保持互斥。
// Modified by OpenAI - 2026-12-13。验证导出分流、检查失败与安装和还原的提交边界。
// 修改日期：2026-12-17。验证渠道状态查询与设置保存不会触发多余刷新。
import { Children, isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IPC } from "../../../src-ui/core/ipc/commands";

const fixture = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  platform: "CN_STEAM",
  fetching: false,
  busy: false,
  notice: "",
  state: [] as unknown[],
  cursor: -1,
  command: vi.fn(),
  settings: vi.fn(),
  task: vi.fn(),
  saveFile: vi.fn(),
  refetch: vi.fn(),
  backendQueries: [] as Array<{
    name: string;
    args: Record<string, unknown>;
    options: Record<string, unknown>;
  }>,
  setQueryData: vi.fn(),
  invalidateQueries: vi.fn(),
  workspaceSnapshot: null as Record<string, unknown> | null,
  actionOptions: [] as unknown[],
  tasks: [] as { id?: string; kind: string; status: string }[],
}));
// 只在直接调用页面时保留各次点击的状态，子组件的静态渲染仍使用 React 原有的 Hook。
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState(initial: unknown) {
      if (fixture.cursor < 0) return react.useState(initial);
      const index = fixture.cursor++;
      if (!(index in fixture.state)) fixture.state[index] = initial;
      return [
        fixture.state[index],
        (value: unknown) => {
          fixture.state[index] = value;
        },
      ];
    },
  };
});
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useBackend: (
    name: string,
    args: Record<string, unknown>,
    options: Record<string, unknown>,
  ) => {
    fixture.backendQueries.push({ name, args, options });
    return {
      data: fixture.status,
      isPending: false,
      refetch: fixture.refetch,
      isFetching: fixture.fetching,
    };
  },
  useTasks: () => ({ data: fixture.tasks }),
  useWorkspace: () => ({
    data: { settings: { pluginPlatform: fixture.platform } },
  }),
  useActions: () => ({
    api: {
      command: fixture.command,
      settings: fixture.settings,
      task: fixture.task,
      saveFile: fixture.saveFile,
    },
    busy: fixture.busy,
    notice: fixture.notice,
    setNotice: (notice: string) => {
      fixture.notice = notice;
    },
    act: async (
      action: () => Promise<unknown>,
      message: string,
      options?: { refresh?: boolean | "tasks" },
    ) => {
      fixture.actionOptions.push(options);
      fixture.busy = true;
      try {
        const result = await action();
        fixture.notice = message;
        return result;
      } catch (error) {
        fixture.notice = String(error);
      } finally {
        fixture.busy = false;
      }
    },
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    getQueryData: () => fixture.workspaceSnapshot,
    setQueryData: fixture.setQueryData,
    invalidateQueries: fixture.invalidateQueries,
  }),
}));
import { ApxPage } from "../../../src-ui/modules/ApxPage";

function page() {
  fixture.cursor = 0;
  try {
    return ApxPage();
  } finally {
    fixture.cursor = -1;
  }
}

function button(name: string) {
  type Control = {
    children: ReactNode;
    disabled?: boolean;
    onClick: () => unknown;
  };
  let found: Control | undefined;
  function visit(node: ReactNode) {
    if (!isValidElement<Control>(node)) return;
    const children = Children.toArray(node.props.children);
    if (
      node.type === "button" &&
      children
        .filter((child) => typeof child === "string")
        .join("")
        .trim() === name
    )
      found = node.props;
    else children.forEach(visit);
  }
  visit(page());
  if (!found) throw Error(`未找到按钮 ${name}`);
  return found;
}

function click(name: string) {
  const control = button(name);
  expect(control.disabled).toBeFalsy();
  return control.onClick();
}

function selectPlatform(platform: string) {
  const tabs = Children.toArray(page().props.children).find(
    (node) =>
      isValidElement<{
        label?: string;
        onChange?: (value: string) => void;
      }>(node) && node.props.label === "选择客户端",
  );
  if (!isValidElement<{ onChange?: (value: string) => void }>(tabs))
    throw new Error("未找到客户端选择栏");
  tabs.props.onChange?.(platform);
}

function confirmation() {
  let modal: ReactNode;
  function visit(node: ReactNode) {
    if (!isValidElement<{ open?: boolean; children?: ReactNode }>(node)) return;
    if (node.props.open) {
      modal = node;
      return;
    }
    Children.toArray(node.props.children).forEach(visit);
  }
  visit(page());
  return isValidElement<{ children: ReactNode }>(modal)
    ? renderToStaticMarkup(<>{modal.props.children}</>)
    : "";
}

describe("APX 渠道页版本与操作", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.state = [];
    fixture.platform = "CN_STEAM";
    fixture.busy = fixture.fetching = false;
    fixture.notice = "";
    fixture.backendQueries = [];
    fixture.workspaceSnapshot = {
      settings: { pluginPlatform: "CN_STEAM" },
    };
    fixture.actionOptions = [];
    fixture.settings.mockResolvedValue({});
    fixture.command.mockImplementation(async () => fixture.status);
    fixture.refetch.mockImplementation(async () => ({ data: fixture.status }));
    fixture.saveFile.mockResolvedValue("preview://exports/APX.zip");
    fixture.task.mockResolvedValue("task-id");
    fixture.tasks = [];
    fixture.status = {
      platform: fixture.platform,
      cacheComplete: false,
      cacheUpToDate: false,
      cacheVersion: null,
      versionMatch: true,
      localGameVersion: "3.3.0",
      localVersionSource: "catalog_3.3.0.hash",
      localPluginVersion: "1.9.0",
      remoteVersion: "2.0.0",
      remoteGameVersion: "3.3.0",
      remoteGeneratedAt: "2026-11-18T16:40:20+08:00",
      installedFiles: 1,
      totalFiles: 3,
      totalBytes: 300,
      files: [],
    };
  });

  it("同时展示远端补丁版本、清单时间和适配游戏版本", () => {
    const html = renderToStaticMarkup(<ApxPage />);
    expect(html).toContain("远端补丁版本");
    expect(html).toContain("v2.0.0");
    expect(html).toContain(
      "适配游戏 3.3.0 · 清单生成 2026-11-18T16:40:20+08:00",
    );
    expect(html).toContain("待更新");
  });

  it("只订阅所选渠道，并短期复用渠道状态", () => {
    fixture.state = ["CN_TAPTAP"];
    page();
    expect(fixture.backendQueries).toEqual([
      {
        name: IPC.plugin_status,
        args: { platform: "CN_TAPTAP" },
        options: { staleTime: 60_000 },
      },
    ]);
  });

  it("切换渠道只保存设置并更新工作区缓存", async () => {
    selectPlatform("CN_TAPTAP");
    await Promise.resolve();

    expect(fixture.actionOptions.at(-1)).toEqual({ refresh: false });
    expect(fixture.invalidateQueries).not.toHaveBeenCalled();
    expect(fixture.setQueryData).toHaveBeenCalledWith(
      ["workspace"],
      expect.objectContaining({
        settings: expect.objectContaining({ pluginPlatform: "CN_TAPTAP" }),
      }),
    );
    page();
    expect(fixture.backendQueries.at(-1)).toMatchObject({
      name: IPC.plugin_status,
      args: { platform: "CN_TAPTAP" },
    });
  });

  it("任一 Steam 渠道检查时刷新两份清单并提示最新渠道，保留当前选择", async () => {
    fixture.command.mockImplementation(async (_command, args) => {
      const platform = String(args.platform);
      return {
        platform,
        platformLabel:
          platform === "CN_STEAM_TEST" ? "Steam 国服测试版" : "Steam 国服",
        remoteVersion: platform === "CN_STEAM_TEST" ? "2.1.0" : "2.0.0",
        updateCheckCompleted: true,
        updateNotPublished: false,
        updateCheckError: null,
        error: null,
      };
    });

    await click("检查更新");

    expect(fixture.command).toHaveBeenCalledWith(IPC.plugin_check_update, {
      platform: "CN_STEAM",
    });
    expect(fixture.command).toHaveBeenCalledWith(IPC.plugin_check_update, {
      platform: "CN_STEAM_TEST",
    });
    expect(fixture.refetch).not.toHaveBeenCalled();
    expect(fixture.setQueryData).toHaveBeenCalledTimes(2);
    expect(fixture.setQueryData).toHaveBeenCalledWith(
      [IPC.plugin_status, { platform: "CN_STEAM" }],
      expect.objectContaining({ platform: "CN_STEAM", remoteVersion: "2.0.0" }),
    );
    expect(fixture.notice).toContain("Steam 国服测试版 v2.1.0");
    expect(fixture.notice).toContain("当前仍选择Steam 国服");
    expect(renderToStaticMarkup(<ApxPage />)).toContain("测试版");
  });

  it("两条 Steam 渠道版本相同时保留当前渠道，不提示无效切换", async () => {
    fixture.command.mockImplementation(async (_command, args) => {
      const platform = String(args.platform);
      return {
        platform,
        platformLabel:
          platform === "CN_STEAM_TEST" ? "Steam 国服测试版" : "Steam 国服",
        remoteVersion: "2.1.0",
        updateCheckCompleted: true,
        updateNotPublished: false,
        updateCheckError: null,
        error: null,
      };
    });

    await click("检查更新");

    expect(fixture.notice).toContain("Steam 国服 v2.1.0 是当前最新已发布版本");
    expect(fixture.notice).not.toContain("切换渠道后安装");
  });

  it("远端没有更高版本时不提示更新", () => {
    fixture.status.localPluginVersion = "2.0.0";
    fixture.status.remoteVersion = "1.9.0";
    fixture.status.installedFiles = 3;
    const html = renderToStaticMarkup(<ApxPage />);
    expect(html).toContain("已安装");
    expect(html).not.toContain("待更新");
  });

  it("后台缓存保留任务中心进度但不阻塞下一次安装入口", () => {
    fixture.tasks = [{ id: "cache", kind: "apx-prefetch", status: "running" }];
    const html = renderToStaticMarkup(<ApxPage />);
    const installButton = (markup: string) =>
      markup
        .match(/<button\b[^>]*>[\s\S]*?<\/button>/g)
        ?.find((button) => button.includes("安装补丁"));
    expect(installButton(html)).toBeDefined();
    expect(installButton(html)).not.toContain("disabled");
    fixture.tasks = [{ id: "install", kind: "apx-install", status: "queued" }];
    const waiting = renderToStaticMarkup(<ApxPage />);
    expect(installButton(waiting)).toContain("disabled");
  });
  it("无完整缓存时直接保存，取消不入队，重试仍走最新清单", async () => {
    fixture.saveFile.mockResolvedValueOnce(null);
    await click("导出补丁");
    expect(fixture.saveFile).toHaveBeenCalledWith("APX-CN_STEAM.zip");
    expect(confirmation()).toBe("");
    expect(fixture.task).not.toHaveBeenCalled();
    await click("导出补丁");
    expect(fixture.task).toHaveBeenCalledExactlyOnceWith(
      "apx-export",
      "导出 APX",
      {
        platform: "CN_STEAM",
        destination: "preview://exports/APX.zip",
        useCached: false,
      },
    );
  });

  it("同版本本地快照仍需选择，成功检查后直达保存且不跳过后端校验", async () => {
    Object.assign(fixture.status, {
      cacheVersion: "2.0.0",
      cacheComplete: true,
      cacheUpToDate: true,
    });
    await click("导出补丁");
    expect(confirmation()).toContain("当前缓存文件存在且大小匹配");
    expect(fixture.saveFile).not.toHaveBeenCalled();
    click("取消");
    await click("检查更新");
    expect(fixture.task).not.toHaveBeenCalled();
    await click("导出补丁");
    expect(fixture.task).toHaveBeenCalledWith(
      "apx-export",
      "导出 APX",
      expect.objectContaining({ useCached: false }),
    );
    fixture.status.cacheVersion = fixture.status.remoteVersion = "2.1.0";
    await click("导出补丁");
    expect(confirmation()).toContain("2.1.0");
  });

  it.each([true, false])(
    "完整旧缓存与最新版本分别由用户选择，useCached=%s",
    async (useCached) => {
      Object.assign(fixture.status, {
        cacheVersion: "1.9.0",
        cacheComplete: true,
      });
      await click("检查更新");
      await click("导出补丁");
      expect(fixture.saveFile).not.toHaveBeenCalled();
      const choice = useCached ? "导出当前缓存 1.9.0" : "下载最新缓存后导出";
      fixture.saveFile.mockResolvedValueOnce(null);
      await click(choice);
      expect(fixture.task).not.toHaveBeenCalled();
      expect(confirmation()).toContain("1.9.0");
      await click(choice);
      expect(fixture.task).toHaveBeenCalledExactlyOnceWith(
        "apx-export",
        "导出 APX",
        expect.objectContaining({ useCached }),
      );
      expect(confirmation()).toBe("");
    },
  );

  it("失败返回旧快照时显示错误并撤销之前的同版判断", async () => {
    Object.assign(fixture.status, {
      cacheVersion: "2.0.0",
      cacheComplete: true,
      cacheUpToDate: true,
    });
    await click("检查更新");
    fixture.command.mockResolvedValueOnce({
      ...fixture.status,
      error: "清单获取失败",
    });
    await click("检查更新");
    expect(fixture.notice).toContain("清单获取失败");
    expect(fixture.refetch).not.toHaveBeenCalled();
    await click("导出补丁");
    expect(fixture.saveFile).not.toHaveBeenCalled();
    expect(button("导出当前缓存 2.0.0").disabled).toBe(false);
  });

  it.each([
    { cacheComplete: undefined },
    { platform: "CN_TAPTAP" },
    { error: "清单无效" },
    { cacheVersion: "1.9.0" },
  ])("状态不确定时不自动选来源 %j", async (patch) => {
    Object.assign(fixture.status, patch);
    await click("导出补丁");
    expect(confirmation()).toContain("下载最新缓存后导出");
    expect(fixture.saveFile).not.toHaveBeenCalled();
  });

  it("完整缓存缺少可展示版本时保留来源确认且不允许选择未知缓存", async () => {
    Object.assign(fixture.status, { cacheComplete: true, cacheVersion: null });
    await click("导出补丁");
    expect(confirmation()).toContain("下载最新缓存后导出");
    expect(button("导出当前缓存").disabled).toBe(true);
  });

  it.each(["安装", "还原"])(
    "检查后%s只确认一次，保留渠道、版本、备份与操作来源",
    async (action) => {
      Object.assign(fixture.status, {
        versionMatch: false,
        localGameVersion: "3.4.0",
        gameRootDir: "B:/example",
      });
      await click("检查更新");
      click(`${action}补丁`);
      const html = confirmation();
      for (const text of [
        "Steam 国服",
        "B:/example",
        "渠道不匹配",
        "版本不匹配",
        "3.4.0",
        "3.3.0",
        "备份现有游戏文件",
        action === "安装" ? "补丁文件" : "清单提供的原件",
      ])
        expect(html).toContain(text);
      expect(fixture.task).not.toHaveBeenCalled();
      click("取消");
      expect(fixture.task).not.toHaveBeenCalled();
      click(`${action}补丁`);
      await click(`确认${action}`);
      expect(fixture.task).toHaveBeenCalledExactlyOnceWith(
        action === "安装" ? "apx-install" : "apx-restore",
        `${action} APX`,
        action === "安装"
          ? { platform: "CN_STEAM", force: true }
          : { platform: "CN_STEAM" },
      );
      expect(confirmation()).toBe("");
      expect(fixture.notice).toContain("任务已提交");
    },
  );

  it("检查、刷新与提交时保持互斥，提交失败保留确认框供重试", async () => {
    const pending = click("检查更新");
    expect(button("正在检查…").disabled).toBe(true);
    expect(button("导出补丁").disabled).toBe(true);
    await pending;
    fixture.fetching = true;
    expect(button("安装补丁").disabled).toBe(true);
    expect(button("还原补丁").disabled).toBe(true);
    fixture.fetching = false;
    click("安装补丁");
    fixture.task.mockRejectedValueOnce(Error("提交失败"));
    const submit = click("确认安装");
    expect(button("正在提交…").disabled).toBe(true);
    await submit;
    expect(confirmation()).toContain("提交失败");
    expect(fixture.task).toHaveBeenCalledWith("apx-install", "安装 APX", {
      platform: "CN_STEAM",
      force: false,
    });
    expect(button("确认安装").disabled).toBe(false);
  });

  it.each(["CN_ANDROID", "INT_STEAM"])("%s 保留渠道操作限制", (platform) => {
    fixture.platform = platform;
    fixture.status.platform = platform;
    expect(button("安装补丁").disabled).toBe(true);
    expect(button("还原补丁").disabled).toBe(true);
    expect(button("导出补丁").disabled).toBe(platform === "INT_STEAM");
  });
});
