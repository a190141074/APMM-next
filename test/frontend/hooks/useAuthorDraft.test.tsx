// 草稿会话验证真实的保存顺序、迟到响应和重新进入时的修订刷新。
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { rememberPreviewPublicationImage } from "../../../src-ui/core/ipc/mockPublication";
import { mockAuthor } from "../../../src-ui/core/ipc/mockAuthor";
import { IPC } from "../../../src-ui/core/ipc/commands";
import type { WorkspaceSnapshot } from "../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { AuthorPreview } from "../../../src-ui/core/ipc/generated/AuthorPreview";
import { renderToStaticMarkup } from "react-dom/server";
import type { AuthorDraft } from "../../../src-ui/core/ipc/generated/AuthorDraft";

const backend = vi.hoisted(() => ({ save: vi.fn(), deleteDraft: vi.fn() }));
vi.mock("../../../src-ui/core/services/author", () => ({
  authorService: { save: backend.save, deleteDraft: backend.deleteDraft },
}));
// 服务端渲染只负责取得会话入口；订阅由浏览器负责，不参与保存状态规则。
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));

import {
  useAuthorDraft,
  deleteAuthorDraft,
} from "../../../src-ui/hooks/useAuthorDraft";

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
      readme: "",
      parts: [],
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
  it("复用来源作品资料与共享图片缓存，保留资源子包归属", () => {
    const imageHash = "b".repeat(64);
    rememberPreviewPublicationImage(imageHash, "preview://publication-cover");
    const workspace = {
      resources: [
        {
          canonical: "card",
          applicationSlot: "card",
          files: [
            {
              path: "/reused.png",
              hash: "c".repeat(64),
              sourceName: "复用卡面.png",
              info: {
                provenance: {
                  author: "作者",
                  artist: "",
                  authorUrls: [],
                  artistUrls: [],
                  sourceUrl: "",
                  version: "2",
                  partId: "cards",
                  publication: {
                    title: "来源作品",
                    description: "简介",
                    readme: "来源使用说明",
                    parts: [
                      {
                        id: "cards",
                        title: "卡面",
                        description: "子包说明",
                        parentId: "",
                      },
                    ],
                    images: [
                      { name: "封面.png", sha256: imageHash, bytes: 12 },
                    ],
                  },
                },
              },
            },
          ],
        },
      ],
    } as unknown as WorkspaceSnapshot;
    const call = <T,>(command: string, args: Record<string, unknown> = {}) =>
      mockAuthor(command, args, workspace).value as T;
    const created = call<AuthorDraft>(IPC.author_new);
    const reused = call<AuthorDraft>(IPC.author_add_library, {
      id: created.id,
      paths: ["/reused.png"],
    });
    expect(reused.metadata).toMatchObject({
      title: "来源作品",
      readme: "来源使用说明",
      author: "作者",
      version: "2",
    });
    expect(reused.files[0].partId).toBe("cards");
    expect(reused.metadata.parts[0].id).toBe("cards");
    expect(
      call<string>(IPC.author_image, { sha256: reused.images[0].sha256 }),
    ).toBe("preview://publication-cover");
    const removedPart = structuredClone(reused);
    removedPart.metadata.parts = [];
    expect(() => call(IPC.author_save, { draft: removedPart })).toThrow(
      "资源所归属的子包不存在",
    );
    expect(call<{ drafts: AuthorDraft[] }>(IPC.author_state).drafts[0]).toEqual(
      reused,
    );
  });

  it("缺失来源附图时拒绝整体复用，不留下部分资料或文件", () => {
    const workspace = {
      resources: [
        {
          canonical: "card",
          applicationSlot: "card",
          files: [
            {
              path: "/unavailable.png",
              hash: "d".repeat(64),
              sourceName: "卡面.png",
              info: {
                provenance: {
                  author: "作者",
                  artist: "",
                  authorUrls: [],
                  artistUrls: [],
                  sourceUrl: "",
                  version: "1",
                  partId: "",
                  publication: {
                    title: "不可用来源",
                    description: "简介",
                    readme: "说明",
                    parts: [],
                    images: [
                      {
                        name: "缺失附图.png",
                        sha256: "e".repeat(64),
                        bytes: 1,
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      ],
    } as unknown as WorkspaceSnapshot;
    const call = <T,>(command: string, args: Record<string, unknown> = {}) =>
      mockAuthor(command, args, workspace).value as T;
    const created = call<AuthorDraft>(IPC.author_new);
    expect(() =>
      call(IPC.author_add_library, {
        id: created.id,
        paths: ["/unavailable.png"],
      }),
    ).toThrow("来源作品图片暂不可用");
    expect(call<{ drafts: AuthorDraft[] }>(IPC.author_state).drafts[0]).toEqual(
      created,
    );
  });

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

  it("编辑说明和归属后立即预检，等待保存并冻结真实已保存版本供导出", async () => {
    const workspace = {
      resources: [
        {
          canonical: "card",
          applicationSlot: "card",
          files: [
            { path: "/card.png", hash: "a".repeat(64), sourceName: "卡面.png" },
          ],
        },
      ],
    } as WorkspaceSnapshot;
    const call = <T,>(command: string, args: Record<string, unknown> = {}) =>
      mockAuthor(command, args, workspace).value as T;
    const created = call<AuthorDraft>(IPC.author_new);
    const withFile = call<AuthorDraft>(IPC.author_add_library, {
      id: created.id,
      paths: ["/card.png"],
    });
    expect(created.metadata).toMatchObject({ readme: "", parts: [] });
    expect(withFile.files[0].partId).toBe("");
    let release: (() => void) | undefined;
    let firstSave = true;
    backend.save.mockImplementation(async (value: AuthorDraft) => {
      if (firstSave) {
        firstSave = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return call<AuthorDraft>(IPC.author_save, { draft: value });
    });
    const session = enter(withFile);
    session.edit((value) => ({
      ...value,
      metadata: {
        ...value.metadata,
        title: "新作品",
        description: "简介",
        version: "1",
        readme: "第一版说明",
        parts: [{ id: "stable", title: "贴图", description: "", parentId: "" }],
      },
      files: value.files.map((file) => ({ ...file, partId: "stable" })),
    }));
    const waiting = session.flush();
    session.edit((value) => ({
      ...value,
      metadata: {
        ...value.metadata,
        readme: "已保存说明 <b>纯文本</b>",
        parts: value.metadata.parts.map((part) => ({
          ...part,
          title: "改名后的贴图",
        })),
      },
    }));
    release!();
    // flush 继续保存新输入，预检不能读取第一次提交或尚未落盘的表单。
    await waiting;
    const snapshot = call<AuthorPreview>(IPC.author_preflight, {
      id: session.current().id,
    });
    expect(snapshot.draft.metadata.readme).toBe("已保存说明 <b>纯文本</b>");
    expect(snapshot.draft.metadata.parts[0]).toMatchObject({
      id: "stable",
      title: "改名后的贴图",
    });
    expect(snapshot.draft.files[0].partId).toBe("stable");
    session.edit((value) => ({
      ...value,
      metadata: { ...value.metadata, readme: "预检后继续编辑" },
    }));
    call(IPC.author_export, { id: snapshot.id, destination: "/export.zip" });
    expect(snapshot.draft.metadata.readme).toBe("已保存说明 <b>纯文本</b>");
    expect(
      call<{ receipts: unknown[] }>(IPC.author_state).receipts,
    ).toHaveLength(1);
    await deleteAuthorDraft(session.current().id);
  });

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
