/** 为批注原生验收生成独立的 PNG、Vault 和游戏目录夹具，不读取用户资源。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

/** 每个像素值产生独立内容哈希，PNG 的尺寸、压缩数据和 CRC 均完整有效。 */
export function fixturePng(value) {
  function chunk(name, bytes) {
    const body = Buffer.concat([Buffer.from(name), bytes]);
    let crc = 0xffffffff;
    for (const byte of body) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const length = Buffer.alloc(4),
      checksum = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, body, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, value, 80, 160, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 建立 128 个同槽位候选和唯一实际应用，所有路径限定为本轮 B 盘隔离目录。 */
export function createFixture(appDir, output) {
  assert.ok(
    path.resolve(output).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  );
  assert.ok(path.resolve(appDir).startsWith(path.resolve(output) + path.sep));
  const data = path.join(appDir, "data"),
    vault = path.join(data, "vault");
  const game = path.join(output, "fixture-modimg"),
    canonical = "UT_HandCard_10007";
  mkdirSync(game, { recursive: true });
  mkdirSync(vault, { recursive: true });
  const files = [];
  for (let index = 0; index < 128; index++) {
    const bytes = fixturePng(index),
      hash = createHash("sha256").update(bytes).digest("hex");
    const relPath = `heroes/10007/hand_card/${canonical}_${hash.slice(0, 12)}.png`;
    const target = path.join(vault, relPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    files.push({
      hash,
      ext: ".png",
      sourceName: `${canonical}.png`,
      relPath,
      addedAt: 1,
    });
  }
  writeFileSync(path.join(game, `${canonical}.png`), fixturePng(0));
  const gameState = () =>
    Object.fromEntries(
      readdirSync(game)
        .sort()
        .map((name) => [
          name,
          createHash("sha256")
            .update(readFileSync(path.join(game, name)))
            .digest("hex"),
        ]),
    );
  const beforeGame = gameState();
  writeFileSync(
    path.join(data, "library.json"),
    JSON.stringify({
      version: 1,
      settings: {
        modimgPath: game,
        updateAutoCheck: false,
        monitorDirectories: false,
        previewDownloadPrompt: false,
        authorMode: true,
      },
      heroes: {
        10008: {
          sections: {
            hand_card: {
              resources: {
                UT_HandCard_10008: {
                  activeHash: null,
                  disabled: false,
                  files: [{ ...files[0], sourceName: "UT_HandCard_10008.png" }],
                },
              },
            },
          },
        },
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
  );
  writeFileSync(path.join(data, "migration.json"), "{}");
  return { game, files, canonical, gameState, beforeGame };
}
