/** 固定多图预览夹具，仅在本轮发行副本写 PNG、Vault 和隔离替换目录。 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makePng, sha256 } from "./reference-metrics-helpers.mjs";
import { inside, tree } from "./reference-native-helpers.mjs";

export function createPreviewFixture(run) {
  inside(run.appDir, run.output);
  const count = 24,
    width = 1024,
    height = 1024;
  const canonical = "UT_HandCard_10007";
  const game = inside(path.join(run.output, "fixture-modimg"), run.output);
  mkdirSync(game, { recursive: true });
  const files = Array.from({ length: count }, (_, index) => {
    const bytes = makePng(width, height, index + 1),
      hash = sha256(bytes);
    const relPath = `heroes/10007/hand_card/${canonical}_${hash}.png`;
    const destination = inside(
      path.join(run.data, "vault", relPath),
      run.output,
    );
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: "wx" });
    if (index === 0)
      writeFileSync(path.join(game, canonical + ".png"), bytes, { flag: "wx" });
    return {
      hash,
      relPath,
      bytes: bytes.length,
      ext: ".png",
      sourceName: `生命周期候选${String(index + 1).padStart(2, "0")}.png`,
      addedAt: 1,
    };
  });
  assert.equal(new Set(files.map((row) => row.hash)).size, count);
  const originalBytes = makePng(width, height, count + 1);
  const originalPath = inside(
    path.join(run.data, "assets/outimg", canonical + ".png"),
    run.output,
  );
  mkdirSync(path.dirname(originalPath), { recursive: true });
  writeFileSync(originalPath, originalBytes, { flag: "wx" });
  const original = {
    path: originalPath,
    sha256: sha256(originalBytes),
    bytes: originalBytes.length,
  };
  const mapPath = inside(
    path.join(run.data, "assets/maps/reference-preview.json"),
    run.output,
  );
  mkdirSync(path.dirname(mapPath), { recursive: true });
  writeFileSync(
    mapPath,
    JSON.stringify([{ canonical, sha256: original.sha256 }]),
    { flag: "wx" },
  );
  writeFileSync(
    run.libraryPath,
    JSON.stringify({
      version: 1,
      settings: {
        modimgPath: game,
        updateAutoCheck: false,
        monitorDirectories: false,
        previewDownloadPrompt: false,
      },
      heroes: {
        10007: {
          sections: {
            hand_card: {
              resources: {
                [canonical]: {
                  activeHash: files[0].hash,
                  disabled: false,
                  files,
                },
              },
            },
          },
        },
      },
      monsters: {},
    }),
    { flag: "wx" },
  );
  writeFileSync(path.join(run.data, "migration.json"), "{}", { flag: "wx" });
  const fixture = {
    kind: "deterministic-synthetic-rgba-png",
    count,
    width,
    height,
    canonical,
    files,
    original,
    game,
    totalPngBytes: files.reduce((sum, row) => sum + row.bytes, 0),
    allSourcesDecodedRgbaEstimateBytes: count * width * height * 4,
  };
  run.save("fixture.json", fixture);
  return {
    ...fixture,
    beforeGame: tree(game),
    beforeVault: tree(path.join(run.data, "vault")),
    beforeOriginalAssets: tree(path.join(run.data, "assets/outimg")),
    beforeOriginalMaps: tree(path.join(run.data, "assets/maps")),
  };
}
