// 空库示例必须可解码、明确区分真实库，并与作者、包和工坊共用同一页资源身份。
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  loadPreviewWorkspace,
  seedPreviewSamples,
} from "../../../../src-ui/core/ipc/mockPreviewSamples";
import { mockWorkshop } from "../../../../src-ui/core/ipc/mockWorkshop";
import { mockAuthor } from "../../../../src-ui/core/ipc/mockAuthor";
import { mockPackages } from "../../../../src-ui/core/ipc/mockPackages";
import { mockImportSessions } from "../../../../src-ui/core/ipc/mockImportSessions";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { AuthorDraft } from "../../../../src-ui/core/ipc/generated/AuthorDraft";
import type { ImportSession } from "../../../../src-ui/core/ipc/generated/ImportSession";

function workspace() {
  return {
    resources: [],
    dataDir: "本地预览",
    gameDir: null,
    revision: 0,
  } as unknown as WorkspaceSnapshot;
}
function resource() {
  const row = workspace();
  seedPreviewSamples(row);
  return {
    ...row.resources[0],
    key: "catalog/actual",
    entityId: "catalog-hero",
    canonical: "catalog-slot",
    entityName: "目录角色",
    applicationSlot: "catalog-slot.png",
    files: [],
  } as ResourceRecord;
}
function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++)
      value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}
describe("浏览器空库示例", () => {
  it("已有真实候选时保留原对象、数据目录和完整内容", () => {
    const row = workspace();
    const actual = resource();
    actual.files = [
      { path: "/__mod/actual.png", hash: "real", sourceName: "用户.png" },
    ];
    row.resources = [actual];
    const before = structuredClone(row);
    const resources = row.resources;
    expect(seedPreviewSamples(row)).toBe(false);
    expect(row).toEqual(before);
    expect(row.resources).toBe(resources);
  });
  it("目录没有可读候选时复用可应用槽位，不改变输入目录对象", () => {
    const row = workspace();
    const catalog = resource();
    catalog.files = [
      { path: null, hash: "missing", sourceName: "已丢失.png" },
    ] as any;
    row.resources = [catalog];
    expect(seedPreviewSamples(row)).toBe(true);
    expect(row.resources).toHaveLength(1);
    expect(row.resources[0]).toMatchObject({
      key: "catalog/actual",
      entityId: "catalog-hero",
      canonical: "catalog-slot",
    });
    expect(row.resources[0].files).toHaveLength(2);
    expect(catalog.files[0].path).toBeNull();
    expect(row.dataDir).toContain("浏览器模拟");
    expect(seedPreviewSamples(row)).toBe(false);
  });
  it("完整fallback的两张PNG可通过fetch解码，CRC、尺寸、摘要和像素均有效", async () => {
    const row = workspace();
    seedPreviewSamples(row, false);
    const pixels: Buffer[] = [];
    for (const file of row.resources[0].files) {
      expect(file.path.endsWith(".png")).toBe(true);
      const response = await fetch(file.path);
      expect(response.headers.get("content-type")).toBe("image/png");
      const bytes = Buffer.from(await response.arrayBuffer());
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.hash);
      expect([...bytes.subarray(0, 8)]).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ]);
      const chunks: Buffer[] = [];
      for (let offset = 8; offset < bytes.length; ) {
        const size = bytes.readUInt32BE(offset);
        const kind = bytes.toString("ascii", offset + 4, offset + 8);
        expect(crc32(bytes.subarray(offset + 4, offset + 8 + size))).toBe(
          bytes.readUInt32BE(offset + 8 + size),
        );
        if (kind === "IHDR") {
          expect(bytes.readUInt32BE(offset + 8)).toBe(2);
          expect(bytes.readUInt32BE(offset + 12)).toBe(2);
        }
        if (kind === "IDAT")
          chunks.push(bytes.subarray(offset + 8, offset + 8 + size));
        offset += 12 + size;
      }
      pixels.push(inflateSync(Buffer.concat(chunks)));
    }
    expect(pixels[0]).not.toEqual(pixels[1]);
    expect(pixels[0]).toHaveLength(18);
    expect(row.resources[0].entityName).toContain("浏览器示例");
    expect(row.dataDir).toContain("未读取本地库");
  });
  it("404或明确缺少本地library/vault时才允许纯示例", async () => {
    for (const response of [
      new Response("missing", { status: 404 }),
      new Response("ENOENT: no such file, open library.json", { status: 500 }),
      new Response("ENOTDIR: missing vault", { status: 500 }),
    ]) {
      const row = workspace();
      await loadPreviewWorkspace(response, row);
      expect(row.resources[0].files).toHaveLength(2);
      expect(row.dataDir).toContain("未读取本地库");
      expect(row.gameDir).toContain("仅本页内存");
    }
  });
  it("服务错误、JSON损坏与异常schema继续报错，不假装读取成功", async () => {
    for (const response of [
      new Response("unavailable", { status: 503 }),
      new Response("SyntaxError parsing library.json", { status: 500 }),
      new Response("ENOENT in unrelated-file.json", { status: 500 }),
      new Response("broken-json"),
      Response.json({ resources: [], gameDir: 123 }),
    ]) {
      const row = workspace();
      const before = structuredClone(row);
      await expect(loadPreviewWorkspace(response, row)).rejects.toThrow();
      expect(row).toEqual(before);
    }
  });
  it("已读取的真实库候选不被样例替换，空目录响应可使用目录身份", async () => {
    const actual = resource();
    actual.files = [
      { path: "/__mod/user.png", hash: "user", sourceName: "用户.png" },
    ];
    const row = workspace();
    await loadPreviewWorkspace(
      Response.json({ resources: [actual], gameDir: "actual-game" }),
      row,
    );
    expect(row.resources).toEqual([actual]);
    expect(row.gameDir).toBe("actual-game");
    expect(row.dataDir).toBe("本地预览");
    const empty = workspace();
    await loadPreviewWorkspace(
      Response.json({ resources: [resource()], gameDir: null }),
      empty,
    );
    expect(empty.resources[0].key).toBe("catalog/actual");
    expect(empty.dataDir).toContain("无可读 Mod");
  });
  it("示例同时供工坊、作者和新导入会话使用，跨workspace无共享可变候选", () => {
    const row = workspace();
    seedPreviewSamples(row);
    const files = row.resources[0].files;
    const draft = mockAuthor(IPC.author_new, {}, row).value as AuthorDraft;
    const populated = mockAuthor(
      IPC.author_add_library,
      { id: draft.id, paths: files.map((file) => file.path) },
      row,
    ).value as AuthorDraft;
    expect(populated.files.map((file) => file.sha256)).toEqual(
      files.map((file) => file.hash),
    );
    const plan = mockWorkshop(
      IPC.workshop_preflight,
      { id: "preview-work-1" },
      row,
    ).value as any;
    expect(plan.canApply).toBe(true);
    expect(plan.entries).toHaveLength(2);
    const queueId = (
      mockPackages(IPC.package_import_queue_begin, {}, row).value as any
    ).queueId;
    mockPackages(
      IPC.package_import_queue_add,
      { args: { queueId, path: "preview://samples/demo.apmod" } },
      row,
    );
    const session = mockImportSessions(
      IPC.import_session_create,
      { args: { queueId, paths: [] } },
      row,
    ).value as ImportSession;
    expect(session.items).toHaveLength(2);
    const imageSession = mockImportSessions(
      IPC.import_session_create,
      { args: { paths: files.map((file) => file.path) } },
      row,
    ).value as ImportSession;
    expect(imageSession.items).toHaveLength(2);
    const second = workspace();
    seedPreviewSamples(second);
    second.resources[0].files[0].sourceName = "另一个页面";
    expect(row.resources[0].files[0].sourceName).toContain("浏览器示例");
  });
});
