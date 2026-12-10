// Modified by OpenAI - 2026-12-10
// 资料生成必须保留旧身份、重新核对输入，并对未知素材保持来源记录。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { buildCatalog } from "../../../tools/resource-index/catalog.mjs";

const work = process.env.APMM_WORK_DIR;
if (!work) throw new Error("工具测试需要源码外 APMM_WORK_DIR");
const hash = (raw) => createHash("sha256").update(raw).digest("hex");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=",
  "base64",
);
export function fixture() {
  fs.mkdirSync(path.join(work, "generator", "tests"), { recursive: true });
  const root = fs.mkdtempSync(
    path.join(work, "generator", "tests", "catalog-"),
  );
  const configDir = path.join(root, "config"),
    cacheDir = path.join(root, "cache");
  fs.mkdirSync(configDir);
  fs.mkdirSync(path.join(cacheDir, "Texture2D"), { recursive: true });
  const section = {
    key: "card",
    label: "大立绘",
    group: "cards",
    category: "heroes",
    assetDir: "cards/card",
    regex: "^UT_Hero_Card_(\\d+)",
  };
  const old = {
    key: "card/UT_Hero_Card_101",
    category: "heroes",
    entityId: "101",
    entityName: "旧角色",
    nameKnown: true,
    aliases: [],
    section: "card",
    sectionLabel: "大立绘",
    resourceLabel: "大立绘",
    canonical: "UT_Hero_Card_101",
    fullName: "UT_Hero_Card_101",
    applicationSlot: "UT_Hero_Card_101",
    groupKey: "card/UT_Hero_Card_101",
    variantKey: "base",
    variantLabel: "原皮",
    variantOrder: 0,
    originalUrl: null,
    originalStatus: "not-extracted",
    files: [],
    activeHash: null,
    disabled: false,
    sha256: "1".repeat(64),
  };
  const writeJson = (file, value) =>
    fs.writeFileSync(file, JSON.stringify(value));
  for (const [name, value] of Object.entries({
    sections: [section],
    resources: [old],
    manifest: [
      {
        heroId: "101",
        section: "card",
        canonical: old.canonical,
        previewFile: "old.webp",
      },
    ],
    heroes: {
      101: { cn: "旧角色", en: "Old", titleCn: "旧角色" },
      307: { cn: "", en: "", titleCn: "" },
      308: { cn: "", en: "", titleCn: "" },
    },
    monsters: {},
    card_names: {},
    "matching-rules": { aliases: {}, overrides: {}, rejected: [] },
  }))
    writeJson(path.join(configDir, name + ".json"), value);
  const entries = [
    "UT_Hero_Card_307",
    "UT_Hero_Card_308",
    "UnknownUI_atlas0",
  ].map((key) => {
    fs.writeFileSync(path.join(cacheDir, "Texture2D", key + ".png"), png);
    return {
      key,
      path: "Texture2D/" + key + ".png",
      sha256: hash(png),
      bytes: png.length,
      width: 1,
      height: 1,
    };
  });
  writeJson(path.join(cacheDir, "manifest.json"), {
    status: "passed",
    scope: "partial source",
    entries,
  });
  const verificationPath = path.join(root, "verification.json");
  writeJson(verificationPath, {
    manifestSha256: hash(fs.readFileSync(path.join(cacheDir, "manifest.json"))),
    verifiedEntries: entries.length,
    failedEntries: 0,
    entries: entries.map((row) => ({ ...row, status: "verified" })),
    catalogSourceStatus: "recorded-not-rehashed",
  });
  return {
    root,
    configDir,
    cacheDir,
    verificationPath,
    old,
    entries,
    writeJson,
  };
}

test("A到B只新增选择的角色，旧完整身份和原图摘要保持", () => {
  const f = fixture();
  const a = buildCatalog({ ...f, heroes: ["307"] });
  const b = buildCatalog({ ...f, heroes: ["307", "308"] });
  assert.deepEqual(
    a.catalog.resources.map((row) => row.canonical),
    ["UT_Hero_Card_101", "UT_Hero_Card_307"],
  );
  assert.deepEqual(b.catalog.resources.slice(0, 2), a.catalog.resources);
  assert.equal(
    b.catalog.manifest.find((row) => row.canonical === f.old.canonical).sha256,
    "1".repeat(64),
  );
  const added = a.catalog.manifest.find(
    (row) => row.canonical === "UT_Hero_Card_307",
  );
  assert.equal(added.sha256, hash(png));
  assert.equal(added.preview, false);
  assert.equal(a.catalog.resources[1].nameKnown, false);
});
test("默认构建覆盖角色皮肤、卡面与明确怪物身份，不依赖角色筛选", () => {
  const f = fixture();
  const sections = JSON.parse(fs.readFileSync(path.join(f.configDir, "sections.json")));
  sections.push({ key: "relic", label: "筹码", group: "relic", category: "chips", assetDir: "chips", regex: "^UT_Relic_(\\d+)$" });
  sections.push({ key: "monster_card", label: "怪物", group: "monster_card", category: "monsters", assetDir: "monsters", regex: "^UT_Monster_Card_(\\d+)$" });
  f.writeJson(path.join(f.configDir, "sections.json"), sections);
  const entries = ["UT_Hero_Card_307", "UT_Hero_Card_101_02_sfw", "UT_Relic_50103", "UT_Monster_Card_1078", "UT_Hero_Card_1078", "UT_Hero_Card_9999", "UnknownUI_atlas0"].map((key) => {
    fs.writeFileSync(path.join(f.cacheDir, "Texture2D", key + ".png"), png);
    return { key, path: "Texture2D/" + key + ".png", sha256: hash(png), bytes: png.length, width: 1, height: 1 };
  });
  f.writeJson(path.join(f.cacheDir, "manifest.json"), { entries });
  f.writeJson(f.verificationPath, { manifestSha256: hash(fs.readFileSync(path.join(f.cacheDir, "manifest.json"))), failedEntries: 0, verifiedEntries: entries.length, entries: entries.map((row) => ({ ...row, status: "verified" })) });
  const result = buildCatalog(f);
  assert.equal(result.catalog.resources.length, 6);
  assert.equal(result.catalog.resources.find((row) => row.canonical === "UT_Hero_Card_1078").category, "monsters");
  assert.equal(result.catalog.resources.find((row) => row.canonical === "UT_Hero_Card_101_02_sfw").variantKey, "02");
  assert.equal(result.catalog.resources.find((row) => row.canonical === "UT_Relic_50103").category, "chips");
  assert.equal(result.evidence.sourceOnlyCount, 2);
});
test("未知界面只有来源，当前证据不提升为实机通过，也不携带机器路径", () => {
  const f = fixture(),
    result = buildCatalog({ ...f, heroes: ["307"] });
  assert.equal(result.catalog.sources.length, 3);
  const unknown = result.catalog.sources.find(
    (row) => row.addressKey === "UnknownUI_atlas0",
  );
  assert.equal(unknown.resourceKey, undefined);
  assert.equal(unknown.sha256, hash(png));
  assert.equal(result.evidence.coverage, "partial");
  assert.equal(result.evidence.currentGameEvidence, "unverified");
  assert.equal(JSON.stringify(result).includes(f.root), false);
  assert.equal(JSON.stringify(result).includes('"path"'), false);
});
test("核验回执不能替代本轮PNG摘要核验", () => {
  const f = fixture();
  fs.appendFileSync(path.join(f.cacheDir, f.entries[0].path), "changed");
  assert.throws(() => buildCatalog({ ...f, heroes: ["307"] }), /大小|摘要/);
});
test("越界路径和重复完整名字在生成前拒绝", () => {
  const f = fixture(),
    manifest = JSON.parse(
      fs.readFileSync(path.join(f.cacheDir, "manifest.json")),
    );
  manifest.entries[0].path = "../outside.png";
  f.writeJson(path.join(f.cacheDir, "manifest.json"), manifest);
  assert.throws(() => buildCatalog(f), /核验|路径/);
  const other = fixture(),
    rows = JSON.parse(
      fs.readFileSync(path.join(other.configDir, "resources.json")),
    );
  other.writeJson(path.join(other.configDir, "resources.json"), [
    ...rows,
    rows[0],
  ]);
  assert.throws(() => buildCatalog(other), /重复/);
});
test("源种子中的用户状态不被静默洗掉", () => {
  const f = fixture(),
    rows = JSON.parse(
      fs.readFileSync(path.join(f.configDir, "resources.json")),
    );
  rows[0].files = [{ path: "private.png" }];
  f.writeJson(path.join(f.configDir, "resources.json"), rows);
  assert.throws(() => buildCatalog(f), /用户状态|本地路径/);
});
test("重复生成资料字节稳定，且不修改输入来源", () => {
  const f = fixture(),
    before = fs.readFileSync(path.join(f.cacheDir, "manifest.json"));
  assert.deepEqual(
    buildCatalog({ ...f, heroes: ["307"] }),
    buildCatalog({ ...f, heroes: ["307"] }),
  );
  assert.deepEqual(
    fs.readFileSync(path.join(f.cacheDir, "manifest.json")),
    before,
  );
});
test("明确专业资料追加关系与布局，保留待复核状态", () => {
  const f = fixture(),
    professionalPath = path.join(f.root, "professional.json");
  f.writeJson(professionalPath, {
    sources: [
      {
        id: "scene-source",
        snapshot: "scene-a",
        kind: "scene",
        status: "needs-review",
      },
    ],
    relations: [
      {
        from: "scene-source",
        to: "card/UT_Hero_Card_307",
        kind: "layout-resource",
      },
    ],
    layouts: [
      {
        id: "layout-a",
        revision: "scene-a",
        status: "needs-review",
        nodes: [{ id: "node-a", resourceKey: "card/UT_Hero_Card_307" }],
      },
    ],
  });
  const result = buildCatalog({ ...f, heroes: ["307"], professionalPath });
  assert.equal(
    result.catalog.sources.find((row) => row.id === "scene-source").status,
    "needs-review",
  );
  assert.equal(
    result.catalog.layouts[0].nodes[0].resourceKey,
    "card/UT_Hero_Card_307",
  );
  assert.equal(
    result.evidence.professionalSha256,
    hash(fs.readFileSync(professionalPath)),
  );
  assert.equal(result.evidence.currentGameEvidence, "unverified");
});
test("专业资料拒绝身份冲突、机器路径和未知资源引用", () => {
  const f = fixture(),
    professionalPath = path.join(f.root, "professional.json");
  f.writeJson(professionalPath, {
    sources: [
      { id: "texture:UT_Hero_Card_307", snapshot: "other", kind: "atlas" },
    ],
  });
  assert.throws(() => buildCatalog({ ...f, professionalPath }), /冲突|重复/);
  f.writeJson(professionalPath, {
    sources: [
      { id: "scene", snapshot: "scene-a", kind: "scene", path: "private" },
    ],
  });
  assert.throws(() => buildCatalog({ ...f, professionalPath }), /路径/);
  f.writeJson(professionalPath, {
    layouts: [
      {
        id: "layout",
        revision: "a",
        nodes: [{ id: "node", resourceKey: "card/unknown" }],
      },
    ],
  });
  assert.throws(() => buildCatalog({ ...f, professionalPath }), /引用/);
});
test("种子空摘要不复制进 manifest", () => {
  const f = fixture(),
    rows = JSON.parse(
      fs.readFileSync(path.join(f.configDir, "resources.json")),
    );
  rows[0].sha256 = null;
  f.writeJson(path.join(f.configDir, "resources.json"), rows);
  const result = buildCatalog({ ...f, heroes: ["307"] });
  assert.equal(
    Object.hasOwn(
      result.catalog.manifest.find((row) => row.canonical === f.old.canonical),
      "sha256",
    ),
    false,
  );
});
test("专业区域不接受跨来源修订、错误摘要或越出图集的尺寸", () => {
  const f = fixture(),
    professionalPath = path.join(f.root, "professional.json");
  const region = {
    id: "region-a",
    atlasKey: "texture:UT_Hero_Card_307",
    sourceRevision:
      "cache-" + hash(fs.readFileSync(path.join(f.cacheDir, "manifest.json"))),
    rect: [0, 0, 1, 1],
    originalSize: [1, 1],
    offset: [0, 0],
    rotated: false,
    sourceSha256: hash(png),
  };
  for (const mismatch of [
    { sourceRevision: "other" },
    { sourceSha256: "2".repeat(64) },
    { rect: [0, 0, 2, 1] },
  ]) {
    f.writeJson(professionalPath, {
      spriteRegions: [{ ...region, ...mismatch }],
    });
    assert.throws(
      () => buildCatalog({ ...f, heroes: ["307"], professionalPath }),
      /来源|边界/,
    );
  }
});
