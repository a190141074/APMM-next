/** 验收账本必须保留未撤销对象，不能把零尺寸或离页重建图片判为释放成功。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createPreviewFixture } from "../acceptance/reference-preview-lifecycle-fixture.mjs";
import { sha256 } from "../acceptance/reference-metrics-helpers.mjs";
import {
  observeObjectUrls,
  requireDecodedImages,
  requireReleasedPreview,
  parseProcessSamples,
  requireFinalObjectUrlRelease,
} from "../acceptance/reference-preview-lifecycle-helpers.mjs";

test("真实 Blob URL 创建和撤销逐一配对，重复撤销不减为负数", () => {
  const native = {
    createObjectURL: URL.createObjectURL.bind(URL),
    revokeObjectURL: URL.revokeObjectURL.bind(URL),
  };
  const ledger = observeObjectUrls(native, () => 17);
  const first = native.createObjectURL(new Blob(["abc"]));
  const second = native.createObjectURL(new Blob(["12345"]));
  assert.match(first, /^blob:/);
  assert.equal(ledger.snapshot().outstandingBytes, 8);
  native.revokeObjectURL(first);
  native.revokeObjectURL(first);
  assert.deepEqual(
    Object.fromEntries(
      [
        "created",
        "revoked",
        "outstanding",
        "outstandingBytes",
        "unknownRevokes",
      ].map((key) => [key, ledger.snapshot()[key]]),
    ),
    {
      created: 2,
      revoked: 1,
      outstanding: 1,
      outstandingBytes: 5,
      unknownRevokes: 1,
    },
  );
  native.revokeObjectURL(second);
  assert.equal(ledger.snapshot().outstanding, 0);
  assert.equal(ledger.snapshot().records[1].revokedAt, 17);
});

test("进程采样只允许退出时截断的末行，中间坏行必须报告", () => {
  assert.deepEqual(parseProcessSamples('{"epochMs":1}\n{"ep'), {
    samples: [{ epochMs: 1 }],
    truncatedLastLine: true,
  });
  assert.deepEqual(parseProcessSamples('{"epochMs":2}\n'), {
    samples: [{ epochMs: 2 }],
    truncatedLastLine: false,
  });
  assert.throws(() => parseProcessSamples('bad\n{"epochMs":2}\n'), /第1行损坏/);
});

test("零字节Blob仍占一个真实URL，最终不能仅按字节零判为已释放", () => {
  const native = {
    createObjectURL: URL.createObjectURL.bind(URL),
    revokeObjectURL: URL.revokeObjectURL.bind(URL),
  };
  const ledger = observeObjectUrls(native);
  const initial = { objectUrls: ledger.snapshot() };
  const url = native.createObjectURL(new Blob([]));
  try {
    const leaked = { objectUrls: ledger.snapshot() };
    assert.equal(leaked.objectUrls.outstandingBytes, 0);
    assert.equal(leaked.objectUrls.outstanding, 1);
    assert.throws(() => requireFinalObjectUrlRelease(initial, leaked), /URL/);
    native.revokeObjectURL(url);
    assert.doesNotThrow(() =>
      requireFinalObjectUrlRelease(initial, { objectUrls: ledger.snapshot() }),
    );
  } finally {
    native.revokeObjectURL(url);
  }
});

test("只读账本不会代为撤销泄漏，并保留 Blob 字节数而非解码内存推断", () => {
  const native = {
    createObjectURL: URL.createObjectURL.bind(URL),
    revokeObjectURL: URL.revokeObjectURL.bind(URL),
  };
  const ledger = observeObjectUrls(native);
  const url = native.createObjectURL(new Blob([new Uint8Array(9)]));
  assert.equal(ledger.snapshot().outstandingBytes, 9);
  assert.equal(ledger.snapshot().outstandingBytes, 9);
  assert.throws(
    () =>
      requireReleasedPreview(
        { objectUrls: { created: 0, outstanding: 0 }, protocolAssignments: 0 },
        {
          previewImages: [],
          objectUrls: ledger.snapshot(),
          protocolAssignments: 0,
        },
      ),
    /URL/,
  );
  native.revokeObjectURL(url);
});

test("实际图片必须 complete 且自然尺寸有效，声明尺寸不能冒充解码", () => {
  const good = { complete: true, naturalWidth: 384, naturalHeight: 384 };
  assert.doesNotThrow(() =>
    requireDecodedImages({ previewImages: [good, good] }, 2),
  );
  assert.throws(
    () => requireDecodedImages({ previewImages: [good] }, 2),
    /数量/,
  );
  assert.throws(
    () =>
      requireDecodedImages(
        {
          previewImages: [
            { complete: true, naturalWidth: 0, naturalHeight: 0 },
          ],
        },
        1,
      ),
    /解码/,
  );
  assert.throws(
    () =>
      requireDecodedImages(
        {
          previewImages: [
            { complete: false, naturalWidth: 1024, naturalHeight: 1024 },
          ],
        },
        1,
      ),
    /解码/,
  );
});

test("离页后仍保留 DOM、迟到重设协议源或再建 URL 均拒绝通过", () => {
  const baseline = {
    objectUrls: { created: 0, outstanding: 0 },
    protocolAssignments: 7,
  };
  const released = { previewImages: [], ...baseline };
  assert.doesNotThrow(() => requireReleasedPreview(baseline, released));
  assert.throws(
    () =>
      requireReleasedPreview(baseline, { ...released, previewImages: [{}] }),
    /DOM/,
  );
  assert.throws(
    () =>
      requireReleasedPreview(baseline, { ...released, protocolAssignments: 8 }),
    /迟到/,
  );
  assert.throws(
    () =>
      requireReleasedPreview(baseline, {
        ...released,
        objectUrls: { created: 1, outstanding: 0 },
      }),
    /URL/,
  );
});

test("固定24张1024²夹具写入独立B盘，重复创建不得覆盖现有证据", () => {
  assert.ok(process.env.APMM_WORK_DIR, "必须显式设置B盘测试目录");
  const base = path.join(process.env.APMM_WORK_DIR, "preview-helper-tests");
  mkdirSync(base, { recursive: true });
  const output = mkdtempSync(path.join(base, "fixture-"));
  const appDir = path.join(output, "app"),
    data = path.join(appDir, "data");
  const run = {
    output,
    appDir,
    data,
    libraryPath: path.join(data, "library.json"),
    save: (name, value) =>
      writeFileSync(path.join(output, name), JSON.stringify(value)),
  };
  const fixture = createPreviewFixture(run);
  assert.equal(fixture.count, 24);
  assert.equal(fixture.allSourcesDecodedRgbaEstimateBytes, 100663296);
  assert.equal(Object.keys(fixture.beforeVault).length, 24);
  assert.equal(Object.keys(fixture.beforeGame).length, 1);
  const originalBytes = readFileSync(fixture.original.path);
  assert.equal(sha256(originalBytes), fixture.original.sha256);
  assert.deepEqual(
    JSON.parse(
      readFileSync(path.join(data, "assets/maps/reference-preview.json"), "utf8"),
    ),
    [
      {
        canonical: fixture.canonical,
        sha256: fixture.original.sha256,
      },
    ],
  );
  const libraryBytes = readFileSync(run.libraryPath);
  const library = JSON.parse(libraryBytes);
  assert.equal(
    library.heroes[10007].sections.hand_card.resources.UT_HandCard_10007.files
      .length,
    24,
  );
  const source = readFileSync(
    path.join(data, "vault", fixture.files[0].relPath),
  );
  assert.equal(source.readUInt32BE(16), 1024);
  assert.equal(source.readUInt32BE(20), 1024);
  assert.throws(() => createPreviewFixture(run), /EEXIST/);
  assert.deepEqual(readFileSync(run.libraryPath), libraryBytes);
});
