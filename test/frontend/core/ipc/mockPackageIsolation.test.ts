// 模拟包队列必须验证工作区所有权，知道另一个页面的队列 ID 也不能读取或释放载荷。
import { expect, it } from "vitest";
import {
  mockPackages,
  mockPackageCommit,
} from "../../../../src-ui/core/ipc/mockPackages";
import { mockImportSessions } from "../../../../src-ui/core/ipc/mockImportSessions";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";

function workspace() {
  return {
    resources: [
      {
        key: "card/one",
        category: "heroes",
        entityId: "one",
        canonical: "one",
        section: "card",
        entityName: "角色",
        sectionLabel: "卡面",
        files: [{ hash: "hash", path: "/__mod/a.png", sourceName: "a.png" }],
        activeHash: null,
        disabled: false,
      },
    ],
    gameDir: "preview-game",
  } as WorkspaceSnapshot;
}
it("另一个工作区不能预览、增添、定位图片、取消、提交或接管会话来源", () => {
  const owner = workspace();
  const other = workspace();
  const queueId = (
    mockPackages(IPC.package_import_queue_begin, {}, owner).value as {
      queueId: string;
    }
  ).queueId;
  mockPackages(
    IPC.package_import_queue_add,
    { args: { queueId, path: "preview://samples/demo.apmod" } },
    owner,
  );
  const preview = mockPackages(
    IPC.package_import_queue_preview,
    { args: { queueId } },
    owner,
  ).value as { files: Array<{ id: string }> };
  const itemId = preview.files[0].id;
  for (const [command, args] of [
    [
      IPC.package_import_queue_add,
      { queueId, path: "preview://samples/demo.apmod" },
    ],
    [IPC.package_import_queue_preview, { queueId }],
    [IPC.package_import_queue_preview_image, { queueId, itemId }],
    [IPC.package_import_queue_cancel, { queueId }],
  ] as const) {
    expect(() => mockPackages(command, { args }, other)).toThrow("队列不存在");
  }
  expect(() =>
    mockPackageCommit(
      { queueId, items: [{ id: itemId, applyMode: "applyAll" }] },
      other,
    ),
  ).toThrow("队列不存在");
  expect(() =>
    mockImportSessions(
      IPC.import_session_create,
      { args: { queueId, paths: [] } },
      other,
    ),
  ).toThrow("队列不存在");
  expect(
    mockPackages(IPC.package_import_queue_preview, { args: { queueId } }, owner)
      .value,
  ).toEqual(preview);
  expect(
    mockPackages(
      IPC.package_import_queue_preview_image,
      { args: { queueId, itemId } },
      owner,
    ).value,
  ).toBe("/__mod/a.png");
  expect(
    mockPackageCommit(
      { queueId, items: [{ id: itemId, applyMode: "importOnly" }] },
      owner,
    ),
  ).toBe(1);
  expect(() =>
    mockPackages(
      IPC.package_import_queue_preview,
      { args: { queueId } },
      owner,
    ),
  ).toThrow("队列不存在");
});
