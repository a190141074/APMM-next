// 模拟导入直接调用真实会话边界，检查审查恢复、迟到版本和图片快照，不访问磁盘。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import {
  executeMockImportSessionTask,
  mockImportSessions,
} from "../../../../src-ui/core/ipc/mockImportSessions";
import { mockPackages } from "../../../../src-ui/core/ipc/mockPackages";
import { mockTasks } from "../../../../src-ui/core/ipc/mockTasks";
import type { ImportSession } from "../../../../src-ui/core/ipc/generated/ImportSession";
import type { ImportSessionListing } from "../../../../src-ui/core/ipc/generated/ImportSessionListing";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";

let workspace: WorkspaceSnapshot;
const source = "/__mod/source.png";
function call<T = unknown>(command: string, args: Record<string, any> = {}) {
  const result = mockImportSessions(command, args, workspace);
  expect(result.handled).toBe(true);
  return result.value as T;
}
function packageSession() {
  const queueId = (
    mockPackages(IPC.package_import_queue_begin, {}, workspace).value as {
      queueId: string;
    }
  ).queueId;
  mockPackages(
    IPC.package_import_queue_add,
    {
      args: { queueId, path: "preview://samples/demo.apmod" },
    },
    workspace,
  );
  return call<ImportSession>(IPC.import_session_create, {
    args: { queueId, paths: [] },
  });
}
function save(session: ImportSession, accept = false, selected = true) {
  return call<ImportSession>(IPC.import_session_review, {
    args: {
      id: session.id,
      revision: session.revision,
      apply: false,
      accept,
      decisions: session.items.map((item) => ({
        id: item.id,
        selected,
        target: item.row.target || null,
      })),
    },
  });
}
beforeEach(() => {
  const base = {
    key: "card/one",
    category: "cards",
    entityId: "one",
    entityName: "角色甲",
    section: "card",
    sectionLabel: "卡面",
    canonical: "one",
    resourceLabel: "卡面",
    files: [{ hash: "hash-one", path: source, sourceName: "source.png" }],
    activeHash: "hash-one",
    disabled: false,
  } as ResourceRecord;
  workspace = {
    gameDir: "preview-game",
    resources: [
      base,
      {
        ...base,
        key: "card/two",
        entityId: "two",
        entityName: "角色乙",
        canonical: "two",
        files: [],
        activeHash: null,
      },
    ],
    revision: 1,
  } as WorkspaceSnapshot;
});

describe("浏览器导入审查会话", () => {
  it("同槽多个新包候选全部入库，应用首个候选与原生顺序一致", () => {
    workspace.resources[0].files.push({
      hash: "hash-two",
      sourceName: "second.png",
      path: "/__mod/second.png",
    });
    const session = packageSession();
    workspace.resources[0].files = [];
    workspace.resources[0].activeHash = null;
    const resumed = call<ImportSession>(IPC.import_session_resume, {
      id: session.id,
    });
    const accepted = save(resumed, true);
    const applied = call<ImportSession>(IPC.import_session_review, {
      args: {
        id: accepted.id,
        revision: accepted.revision,
        apply: true,
        accept: true,
        decisions: accepted.items.map((item) => ({
          id: item.id,
          selected: true,
          target: null,
        })),
      },
    });
    const result = executeMockImportSessionTask(
      "import-session",
      {
        id: applied.id,
        revision: applied.revision,
      },
      workspace,
    );
    expect(workspace.resources[0].files.map((file) => file.hash)).toEqual([
      "hash-one",
      "hash-two",
    ]);
    expect(workspace.resources[0].activeHash).toBe("hash-one");
    expect(
      result.items.every(
        (item) =>
          item.phase === "completed" && item.result?.duplicate === false,
      ),
    ).toBe(true);
  });
  it("取消排队或处理中任务保留会话，继续确认后返回同一逐项结果", async () => {
    vi.useFakeTimers();
    try {
      const session = save(packageSession(), true);
      const before = structuredClone(workspace);
      const taskId = mockTasks(
        IPC.task_execute,
        {
          kind: "import-session",
          title: "模拟导入",
          args: { id: session.id, revision: session.revision },
        },
        workspace,
      ).value;
      await vi.advanceTimersByTimeAsync(300);
      mockTasks(IPC.task_cancel, { id: taskId }, workspace);
      await vi.advanceTimersByTimeAsync(2000);
      expect(workspace).toEqual(before);
      const resumed = call<ImportSession>(IPC.import_session_resume, {
        id: session.id,
      });
      expect(resumed.state).toBe("review");
      const accepted = save(resumed, true);
      const retry = mockTasks(
        IPC.task_execute,
        {
          kind: "import-session",
          title: "继续模拟导入",
          args: { id: accepted.id, revision: accepted.revision },
        },
        workspace,
      ).value;
      await vi.advanceTimersByTimeAsync(2000);
      const tasks = mockTasks(IPC.tasks_list, {}, workspace).value as Array<{
        id: string;
        status: string;
        result: ImportSession;
      }>;
      expect(tasks.find((task) => task.id === taskId)?.status).toBe(
        "cancelled",
      );
      expect(tasks.find((task) => task.id === retry)).toMatchObject({
        status: "completed",
        result: { id: session.id, state: "completed" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("后续条目校验失败不会发布前面条目的模拟资源或完成状态", () => {
    workspace.resources[1].files = [
      { hash: "bad", sourceName: "", path: "/__mod/bad.png" },
    ];
    const session = call<ImportSession>(IPC.import_session_create, {
      args: {
        paths: [source, "/__mod/bad.png"],
        target: { temporary: true },
      },
    });
    const accepted = save(session, true);
    const before = structuredClone(workspace);
    expect(() =>
      executeMockImportSessionTask(
        "import-session",
        {
          id: accepted.id,
          revision: accepted.revision,
        },
        workspace,
      ),
    ).toThrow("图片来源无效");
    expect(workspace).toEqual(before);
    const resumed = call<ImportSession>(IPC.import_session_resume, {
      id: session.id,
    });
    expect(resumed.items.every((item) => item.phase === "review")).toBe(true);
  });

  it("分析包后保留逐项身份及图片，临时队列关闭后仍可恢复", () => {
    const session = packageSession();
    expect(session.items).toHaveLength(1);
    expect(session.items[0]).toMatchObject({
      selected: false,
      phase: "review",
    });
    mockPackages(
      IPC.package_import_queue_cancel,
      { args: { queueId: session.queueId } },
      workspace,
    );
    const saved = save(session);
    expect(
      call(IPC.package_import_queue_preview_image, {
        args: { queueId: session.queueId, itemId: session.items[0].id },
      }),
    ).toBe(source);
    const resumed = call<ImportSession>(IPC.import_session_resume, {
      id: session.id,
    });
    expect(resumed.items[0].id).toBe(session.items[0].id);
    expect(resumed.items[0].selected).toBe(true);
    expect(resumed.revision).toBe(saved.revision + 1);
    expect(resumed.acceptedRevision).toBeNull();
  });

  it("旧窗口审查、缺项和伪造身份均不覆盖已保存的选择", () => {
    const session = packageSession();
    const saved = save(session, false, false);
    expect(() => save(session)).toThrow("审查已过期");
    for (const decisions of [
      [],
      [{ id: "forged", selected: true, target: null }],
    ]) {
      expect(() =>
        call(IPC.import_session_review, {
          args: {
            id: session.id,
            revision: saved.revision,
            decisions,
            apply: true,
            accept: true,
          },
        }),
      ).toThrow(/审查项/);
    }
    const resumed = call<ImportSession>(IPC.import_session_resume, {
      id: session.id,
    });
    expect(resumed.items[0].selected).toBe(false);
    expect(resumed.apply).toBe(false);
  });

  it("PNG归属选择存入同页会话，再经人工确认任务提交到模拟目标", () => {
    const session = call<ImportSession>(IPC.import_session_create, {
      args: { paths: [source] },
    });
    const target = { heroId: "two", sectionKey: "card", canonical: "two" };
    const reviewed = call<ImportSession>(IPC.import_session_review, {
      args: {
        id: session.id,
        revision: session.revision,
        apply: true,
        accept: true,
        decisions: [{ id: session.items[0].id, selected: true, target }],
      },
    });
    expect(reviewed.items[0].row.meta.canonical).toBe("two");
    // 人工归属与重新分析一致时，接受精确绑定本次分析版本。
    expect(reviewed.acceptedRevision).toBe(reviewed.revision);
    const accepted = save(reviewed, true);
    const result = executeMockImportSessionTask(
      "import-session",
      {
        id: accepted.id,
        revision: accepted.revision,
      },
      workspace,
    );
    expect(result.state).toBe("completed");
    expect(result.items[0].result).toMatchObject({
      ok: true,
      duplicate: false,
    });
    expect(workspace.resources[1].files[0].hash).toBe("hash-one");
    expect(workspace.resources[1].activeHash).toBeNull();
    expect(
      call<ImportSessionListing>(IPC.import_sessions_list).sessions,
    ).toEqual([]);
  });

  it("未确认、重复提交与结束会话均不可进入提交", () => {
    const session = packageSession();
    expect(() =>
      executeMockImportSessionTask(
        "import-session",
        {
          id: session.id,
          revision: session.revision,
        },
        workspace,
      ),
    ).toThrow("尚未确认");
    const accepted = save(session, true);
    const result = executeMockImportSessionTask(
      "import-session",
      {
        id: accepted.id,
        revision: accepted.revision,
      },
      workspace,
    );
    expect(result.items[0].result?.duplicate).toBe(true);
    expect(() =>
      executeMockImportSessionTask(
        "import-session",
        {
          id: accepted.id,
          revision: accepted.revision,
        },
        workspace,
      ),
    ).toThrow("尚未确认");
    expect(() => call(IPC.import_session_resume, { id: accepted.id })).toThrow(
      "会话已经结束",
    );
    const second = packageSession();
    call(IPC.import_session_discard, { id: second.id });
    expect(
      call<ImportSessionListing>(IPC.import_sessions_list).sessions,
    ).toEqual([]);
    expect(() => call(IPC.import_session_resume, { id: second.id })).toThrow(
      "会话已经结束",
    );
  });

  it("来源内容或游戏绑定改变后不能沿用旧接受状态", () => {
    const imageSession = call<ImportSession>(IPC.import_session_create, {
      args: { paths: [source] },
    });
    const accepted = save(imageSession, true);
    workspace.resources[0].files[0].hash = "changed";
    expect(() =>
      executeMockImportSessionTask(
        "import-session",
        {
          id: accepted.id,
          revision: accepted.revision,
        },
        workspace,
      ),
    ).toThrow("来源文件已变化");
    workspace.gameDir = "different-game";
    expect(() => call(IPC.import_session_resume, { id: accepted.id })).toThrow(
      "游戏目录",
    );
  });

  it("包归属不能伪造成PNG重分类，独立工作区不能读取他人会话", () => {
    const session = packageSession();
    expect(() =>
      call(IPC.import_session_review, {
        args: {
          id: session.id,
          revision: session.revision,
          apply: false,
          accept: false,
          decisions: [
            {
              id: session.items[0].id,
              selected: true,
              target: { heroId: "two", sectionKey: "card", canonical: "two" },
            },
          ],
        },
      }),
    ).toThrow("加密包槽位");
    expect(() =>
      mockImportSessions(
        IPC.import_session_resume,
        { id: session.id },
        structuredClone(workspace),
      ),
    ).toThrow("会话不存在");
  });
});
