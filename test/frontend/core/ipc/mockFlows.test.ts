import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import type { AuthorDraft } from "../../../../src-ui/core/ipc/generated/AuthorDraft";
import type { TaskSnapshot } from "../../../../src-ui/core/ipc/generated/TaskSnapshot";

let api: typeof import("../../../../src-ui/core/ipc/mock");
beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  api = await import("../../../../src-ui/core/ipc/mock");
  api.demo.resources = [
    {
      key: "card/card-1",
      category: "heroes",
      entityId: "1",
      entityName: "角色",
      section: "card",
      sectionLabel: "卡面",
      canonical: "card-1",
      applicationSlot: "card-1",
      files: [{ hash: "a", sourceName: "卡面.png", path: "/__mod/a.png" }],
      activeHash: "a",
      disabled: false,
    },
  ] as any;
});

describe("浏览器可操作预览", () => {
  it("共享路径跨槽位选择必须使用明确 canonical，旧路径调用拒绝歧义", async () => {
    api.demo.resources.push({
      ...api.demo.resources[0],
      key: "card/card-2",
      canonical: "card-2",
      applicationSlot: "card-2",
      files: [{ hash: "a", sourceName: "第二槽位.png", path: "/__mod/a.png" }],
    });
    const created = await api.mockCall<AuthorDraft>(IPC.author_new);
    const selected = await api.mockCall<AuthorDraft>(IPC.author_add_library, {
      id: created.id,
      paths: ["/__mod/a.png", "/__mod/a.png"],
      selection: [
        { path: "/__mod/a.png", canonical: "card-2" },
        { path: "/__mod/a.png", canonical: "card-1" },
      ],
    });
    expect(
      selected.files.map((file) => [file.canonical, file.sourceName]),
    ).toEqual([
      ["card-2", "第二槽位.png"],
      ["card-1", "卡面.png"],
    ]);
    expect(selected.files[0].id).not.toBe(selected.files[1].id);
    await expect(
      api.mockCall(IPC.author_add_library, {
        id: created.id,
        paths: ["/__mod/a.png"],
      }),
    ).rejects.toThrow("多个槽位");
    await expect(
      api.mockCall(IPC.author_add_library, {
        id: created.id,
        paths: ["/__mod/a.png"],
        selection: [{ path: "/__mod/a.png", canonical: "missing" }],
      }),
    ).rejects.toThrow("不在资源库");
  });
  it("新建、保存、删除草稿后拒绝迟到保存，不重新创建已删除草稿", async () => {
    const draft = await api.mockCall<AuthorDraft>(IPC.author_new);
    draft.metadata.title = "我的作品";
    const saved = await api.mockCall<AuthorDraft>(IPC.author_save, { draft });
    expect(saved.revision).toBeGreaterThan(draft.revision);
    await api.mockCall(IPC.author_delete_draft, { id: draft.id });
    expect(await api.mockCall(IPC.author_state)).toMatchObject({ drafts: [] });
    await expect(
      api.mockCall(IPC.author_save, { draft: saved }),
    ).rejects.toThrow("草稿不存在");
  });

  it("库选择保留图片预览，导出记录不表示作品已发布", async () => {
    const draft = await api.mockCall<AuthorDraft>(IPC.author_new);
    const populated = await api.mockCall<AuthorDraft>(IPC.author_add_library, {
      id: draft.id,
      paths: ["/__mod/a.png"],
    });
    expect(
      await api.mockCall(IPC.author_image, {
        sha256: populated.files[0].sha256,
      }),
    ).toBe("/__mod/a.png");
    populated.metadata.title = "示例";
    populated.metadata.author = "作者";
    populated.metadata.description = "用于预检的完整简介";
    populated.metadata.version = "1";
    await api.mockCall(IPC.author_save, { draft: populated });
    const snapshot = await api.mockCall<{ id: string }>(IPC.author_preflight, {
      id: draft.id,
    });
    await api.mockCall(IPC.author_export, {
      id: snapshot.id,
      destination: "preview://exports/示例.zip",
    });
    expect(await api.mockCall(IPC.author_state)).toMatchObject({
      receipts: [{ status: "exported" }],
      works: [{ published: null }],
    });
  });

  it("作者保存不接受伪造资源摘要、作品身份或新增文件", async () => {
    const created = await api.mockCall<AuthorDraft>(IPC.author_new);
    const populated = await api.mockCall<AuthorDraft>(IPC.author_add_library, {
      id: created.id,
      paths: ["/__mod/a.png"],
    });
    const forged = structuredClone(populated);
    forged.files[0].sha256 = "forged";
    forged.files[0].bytes = 999;
    forged.files[0].sourceName = "伪造.png";
    forged.workId = "forged-work";
    const saved = await api.mockCall<AuthorDraft>(IPC.author_save, {
      draft: forged,
    });
    expect(saved.files[0]).toMatchObject({
      sha256: "a",
      bytes: 0,
      sourceName: "卡面.png",
    });
    expect(saved.workId).toBeNull();
    saved.files.push({ ...saved.files[0], id: "not-owned" });
    await expect(
      api.mockCall(IPC.author_save, { draft: saved }),
    ).rejects.toThrow("草稿文件不存在");
  });

  it("预检要求简介及版本，空署名兼容旧资料，快照与导出回执保持幂等", async () => {
    const created = await api.mockCall<AuthorDraft>(IPC.author_new);
    const populated = await api.mockCall<AuthorDraft>(IPC.author_add_library, {
      id: created.id,
      paths: ["/__mod/a.png"],
    });
    populated.metadata.title = "作品";
    let saved = await api.mockCall<AuthorDraft>(IPC.author_save, {
      draft: populated,
    });
    await expect(
      api.mockCall(IPC.author_preflight, { id: created.id }),
    ).rejects.toThrow("简介");
    saved.metadata.description = "完整简介";
    saved.metadata.version = "1";
    saved = await api.mockCall<AuthorDraft>(IPC.author_save, { draft: saved });
    const first = await api.mockCall<any>(IPC.author_preflight, {
      id: saved.id,
    });
    const second = await api.mockCall<any>(IPC.author_preflight, {
      id: saved.id,
    });
    expect(second.id).toBe(first.id);
    expect(first.added).toEqual(["卡面.png"]);
    await api.mockCall(IPC.author_export, {
      id: first.id,
      destination: "preview://exports/one.zip",
    });
    await api.mockCall(IPC.author_export, {
      id: first.id,
      destination: "preview://exports/two.zip",
    });
    const state = await api.mockCall<any>(IPC.author_state);
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0].id).toBe(first.id);
    await expect(
      api.mockCall(IPC.author_export, {
        id: first.id,
        destination: "preview://exports/one.zip",
      }),
    ).rejects.toThrow("目标已存在");
  });

  it("作者示例包来源可解析，预览图片不占内容槽位且保留重复候选", async () => {
    const created = await api.mockCall<AuthorDraft>(IPC.author_new);
    let row = await api.mockCall<AuthorDraft>(IPC.author_add_source, {
      id: created.id,
      path: "preview://samples/示例.apmod",
      preview: false,
    });
    row = await api.mockCall<AuthorDraft>(IPC.author_add_library, {
      id: row.id,
      paths: ["/__mod/a.png"],
    });
    expect(row.files).toHaveLength(2);
    expect(row.files[0].id).not.toBe(row.files[1].id);
    row = await api.mockCall<AuthorDraft>(IPC.author_add_source, {
      id: row.id,
      path: "/__mod/a.png",
      preview: true,
    });
    expect(row.images[0]).toMatchObject({
      canonical: "",
      sourceName: "preview.png",
    });
    await expect(
      api.mockCall(IPC.author_add_library, { id: row.id, paths: [] }),
    ).rejects.toThrow("1 至 512");
  });

  it("包选择与图片预览使用同一候选，释放队列后不能继续读取", async () => {
    const begin = await api.mockCall<{ queueId: string }>(
      IPC.package_import_queue_begin,
    );
    await api.mockCall(IPC.package_import_queue_add, {
      args: { queueId: begin.queueId, path: "preview://samples/示例.apmod" },
    });
    const preview = await api.mockCall<any>(IPC.package_import_queue_preview, {
      args: { queueId: begin.queueId },
    });
    expect(preview.files[0].meta.canonical).toBe("card-1");
    expect(
      await api.mockCall(IPC.package_import_queue_preview_image, {
        args: { queueId: begin.queueId, itemId: preview.files[0].id },
      }),
    ).toBe("/__mod/a.png");
    await api.mockCall(IPC.package_import_queue_cancel, {
      args: { queueId: begin.queueId },
    });
    await expect(
      api.mockCall(IPC.package_import_queue_preview, {
        args: { queueId: begin.queueId },
      }),
    ).rejects.toThrow("队列不存在");
  });

  it("取消预设任务不会保存预设，导出任务报告模拟结果", async () => {
    vi.useFakeTimers();
    try {
      const id = await api.mockCall<string>(IPC.task_execute, {
        kind: "preset-create",
        title: "创建预设",
        args: { name: "取消", scope: "global" },
      });
      await api.mockCall(IPC.task_cancel, { id });
      await vi.runAllTimersAsync();
      expect(api.demo.settings.presets).toEqual([]);
      const cancelled = await api.mockCall<TaskSnapshot[]>(IPC.tasks_list);
      expect(cancelled[0].status).toBe("cancelled");
      const exportId = await api.mockCall<string>(IPC.task_execute, {
        kind: "package-export",
        title: "导出",
        args: { destination: "preview://exports/demo.apmod", items: [{}] },
      });
      await vi.runAllTimersAsync();
      const tasks = await api.mockCall<TaskSnapshot[]>(IPC.tasks_list);
      expect(tasks.find((task) => task.id === exportId)).toMatchObject({
        status: "completed",
        message: expect.stringContaining("预览"),
      });
      expect(tasks.find((task) => task.id === exportId)?.result).toMatchObject({
        files: 1,
        path: "preview://exports/demo.apmod",
      });
      expect(api.demo.resources[0].activeHash).toBe("a");
    } finally {
      vi.useRealTimers();
    }
  });
});
