/** 作者原生协议验收独立于页面，覆盖共享 Vault 引用、草稿修订、快照及删除边界。 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";

export async function verifyNativeAuthor(call, record, sharedRecord, output) {
  const shared = sharedRecord.files[0];
  const same = record.files.find((file) => file.path === shared.path);
  const other = record.files.find((file) => file.path !== shared.path);
  assert.ok(same && other, "共享槽位夹具必须有同路径引用及另一个独立候选");
  assert.equal(shared.hash, same.hash);
  let draft = await call("author_new", { workId: null });
  await assert.rejects(
    call("author_add_library", { id: draft.id, paths: [shared.path] }),
    /多个槽位/,
  );
  const selection = [
    { path: shared.path, canonical: sharedRecord.canonical },
    { path: same.path, canonical: record.canonical },
    { path: other.path, canonical: record.canonical },
  ];
  draft = await call("author_add_library", {
    id: draft.id,
    paths: selection.map((item) => item.path),
    selection,
  });
  assert.deepEqual(
    draft.files.map((file) => file.canonical),
    [sharedRecord.canonical, record.canonical, record.canonical],
  );
  assert.equal(draft.files[0].sha256, draft.files[1].sha256);
  assert.notEqual(draft.files[0].id, draft.files[1].id);
  await assert.rejects(
    call("author_add_library", { id: draft.id, paths: [], selection: [] }),
    /1 至 512/,
  );
  await assert.rejects(
    call("author_add_library", {
      id: draft.id,
      paths: [],
      selection: Array.from({ length: 513 }, () => selection[0]),
    }),
    /1 至 512/,
  );
  await assert.rejects(
    call("author_add_library", {
      id: draft.id,
      paths: [shared.path],
      selection: [{ path: shared.path, canonical: "UT_HandCard_19999" }],
    }),
    /不在资源库/,
  );
  draft.metadata = {
    ...draft.metadata,
    title: "原生作者验证",
    description: "共享路径与双候选快照",
    version: "1",
  };
  const stale = structuredClone(draft);
  draft = await call("author_save", { draft });
  await assert.rejects(call("author_save", { draft: stale }), /已更新/);
  draft = await call("author_set_cover", {
    id: draft.id,
    revision: draft.revision,
    path: same.path,
  });
  assert.match(
    await call("author_image", { sha256: draft.images[0].sha256 }),
    /^data:image\/png;base64,/,
  );
  const preview = await call("author_preflight", { id: draft.id });
  assert.equal(
    (await call("author_preflight", { id: draft.id })).id,
    preview.id,
  );
  const submission = path.join(output, "submission.zip");
  await call("author_export", { id: preview.id, destination: submission });
  assert.ok(existsSync(submission));
  await call("author_delete_draft", { id: draft.id });
  await assert.rejects(
    call("author_save", { draft: preview.draft }),
    /草稿不存在/,
  );
  const author = await call("author_state");
  assert.ok(!author.drafts.some((row) => row.id === draft.id));
  assert.equal(
    author.receipts.find((receipt) => receipt.id === preview.id).status,
    "exported",
  );
  return "真实作者 IPC 保留共享路径跨槽位归属，旧路径歧义拒绝；修订、封面、快照导出及删除边界通过";
}
