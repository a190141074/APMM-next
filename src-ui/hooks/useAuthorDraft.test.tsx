// 草稿会话验证真实的保存顺序、迟到响应和重新进入时的修订刷新。
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { AuthorDraft } from "../core/ipc/generated/AuthorDraft";

const backend = vi.hoisted(() => ({ save: vi.fn(), deleteDraft: vi.fn() }));
vi.mock("../core/services/author", () => ({
  authorService: { save: backend.save, deleteDraft: backend.deleteDraft },
}));
// 服务端渲染只负责取得会话入口；订阅由浏览器负责，不参与保存状态规则。
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));

import { useAuthorDraft, deleteAuthorDraft } from "./useAuthorDraft";

function draft(id: string, revision = 0, title = "初始名称"): AuthorDraft {
  return {
    id,
    revision,
    updatedAt: revision,
    workId: null,
    files: [],
    images: [],
    metadataOnly: false,
    metadata: {
      title,
      author: "",
      artist: "",
      authorUrls: [],
      artistUrls: [],
      sourceUrl: "",
      description: "",
      version: "1",
      gameVersion: "",
      category: "",
      tags: [],
      changeNote: "",
    },
  };
}

function enter(initial: AuthorDraft) {
  let session: ReturnType<typeof useAuthorDraft> | undefined;
  function Editor() {
    session = useAuthorDraft(initial);
    return null;
  }
  renderToStaticMarkup(<Editor />);
  return session!;
}

describe("作者草稿会话", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    backend.save.mockReset();
    backend.deleteDraft.mockReset();
    backend.save.mockImplementation(async (value: AuthorDraft) => ({
      ...structuredClone(value),
      revision: value.revision + 1,
    }));
  });
  afterEach(() => vi.useRealTimers());

  it("再次进入已保存草稿时读取较新的后端修订", () => {
    enter(draft("reopen-refresh", 1));
    const reopened = enter(draft("reopen-refresh", 3, "恢复后的名称"));
    expect(reopened.current().revision).toBe(3);
    expect(reopened.current().metadata.title).toBe("恢复后的名称");
  });

  it("保存响应迟到时保留新输入并用更新后的修订继续保存", async () => {
    let release: ((saved: AuthorDraft) => void) | undefined;
    const savedInputs: AuthorDraft[] = [];
    backend.save.mockImplementation((value: AuthorDraft) => {
      savedInputs.push(structuredClone(value));
      if (savedInputs.length === 1)
        return new Promise<AuthorDraft>((resolve) => {
          release = resolve;
        });
      return Promise.resolve({
        ...structuredClone(value),
        revision: value.revision + 1,
      });
    });
    const session = enter(draft("late-save"));
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, title: "第一次" },
    }));
    const saving = session.flush();
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, title: "第二次" },
    }));
    release!({ ...savedInputs[0], revision: 1 });
    await saving;
    expect(
      savedInputs.map((value) => [value.metadata.title, value.revision]),
    ).toEqual([
      ["第一次", 0],
      ["第二次", 1],
    ]);
    expect(session.current().metadata.title).toBe("第二次");
    expect(session.current().revision).toBe(2);
  });

  it("重新进入时不会用后端快照覆盖尚未保存的输入", async () => {
    const session = enter(draft("dirty-reopen", 1));
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, title: "本地未保存" },
    }));
    const reopened = enter(draft("dirty-reopen", 3, "后端名称"));
    expect(reopened.current().metadata.title).toBe("本地未保存");
    await session.flush();
  });

  it("删除草稿等待正在写入的保存结束，随后释放会话缓存", async () => {
    const order: string[] = [];
    let release: (() => void) | undefined;
    backend.save.mockImplementation(async (value: AuthorDraft) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      order.push("saved");
      return { ...value, revision: 2 };
    });
    backend.deleteDraft.mockImplementation(async () => {
      order.push("deleted");
    });
    const session = enter(draft("delete-pending", 1));
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, title: "保存中的修改" },
    }));
    const saving = session.flush();
    const deletion = deleteAuthorDraft("delete-pending");
    expect(order).toEqual([]);
    release!();
    await Promise.all([saving, deletion]);
    expect(order).toEqual(["saved", "deleted"]);
    const reloaded = enter(draft("delete-pending", 0, "重新载入"));
    expect(reloaded.current().metadata.title).toBe("重新载入");
    await vi.runAllTimersAsync();
    expect(order).toEqual(["saved", "deleted"]);
  });

  it("保存失败的草稿仍可删除，失败会话不会继续自动保存", async () => {
    backend.save.mockRejectedValue(new Error("草稿修订冲突"));
    backend.deleteDraft.mockResolvedValue(undefined);
    const session = enter(draft("delete-failed-save", 1));
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, title: "冲突修改" },
    }));
    await deleteAuthorDraft("delete-failed-save");
    const reloaded = enter(draft("delete-failed-save", 0, "新草稿"));
    expect(reloaded.current().metadata.title).toBe("新草稿");
    await vi.runAllTimersAsync();
    expect(backend.save).toHaveBeenCalledTimes(1);
  });
});
