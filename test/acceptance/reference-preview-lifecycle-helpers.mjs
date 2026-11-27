/** 预览验收的只读对象 URL 账本与行为断言，不持有 Blob、DOM 或代为清理。 */
import assert from "node:assert/strict";

/** 包装真实 API，只保存 URL 和字节元数据；采样、退出均不代为 revoke。 */
export function observeObjectUrls(target = URL, now = Date.now) {
  const create = target.createObjectURL,
    revoke = target.revokeObjectURL;
  const records = new Map();
  let unknownRevokes = 0;
  target.createObjectURL = function (blob) {
    const url = Reflect.apply(create, this, [blob]);
    records.set(url, {
      url,
      bytes: blob.size,
      type: blob.type,
      createdAt: now(),
      revokedAt: null,
    });
    return url;
  };
  target.revokeObjectURL = function (url) {
    const result = Reflect.apply(revoke, this, [url]);
    const record = records.get(String(url));
    if (record && record.revokedAt === null) record.revokedAt = now();
    else unknownRevokes++;
    return result;
  };
  return {
    snapshot() {
      const rows = [...records.values()].map((row) => ({ ...row }));
      const live = rows.filter((row) => row.revokedAt === null);
      return {
        created: rows.length,
        revoked: rows.length - live.length,
        outstanding: live.length,
        outstandingBytes: live.reduce((sum, row) => sum + row.bytes, 0),
        createdBytes: rows.reduce((sum, row) => sum + row.bytes, 0),
        unknownRevokes,
        records: rows,
      };
    },
  };
}

/** 本函数整体送入 WebView 执行，只观察真实图片事件，不保存图片或 Blob 引用。 */
export function installPreviewProbe(observe) {
  const ledger = observe();
  const events = [];
  let protocolAssignments = 0;
  const owned = (source) =>
    /^(?:https?:\/\/(?:vault|thumb|apmm-preview)\.localhost|(?:vault|thumb|apmm-preview):)/.test(
      source || "",
    );
  const record = (image, kind) => {
    const source = image.getAttribute("src") || "";
    if (!owned(source)) return;
    if (kind === "source") protocolAssignments++;
    if (events.length < 10000)
      events.push({
        at: Date.now(),
        kind,
        source,
        complete: image.complete,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
        connected: image.isConnected,
      });
  };
  document.addEventListener(
    "load",
    (event) => {
      if (event.target instanceof HTMLImageElement)
        record(event.target, "load");
    },
    true,
  );
  document.addEventListener(
    "error",
    (event) => {
      if (event.target instanceof HTMLImageElement)
        record(event.target, "error");
    },
    true,
  );
  new MutationObserver((mutations) => {
    for (const change of mutations) {
      if (
        change.type === "attributes" &&
        change.target instanceof HTMLImageElement
      )
        record(change.target, "source");
      for (const node of change.addedNodes)
        if (node instanceof Element) {
          if (node instanceof HTMLImageElement) record(node, "source");
          for (const image of node.querySelectorAll("img[src]"))
            record(image, "source");
        }
    }
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src"],
  });
  globalThis.__previewLifecycle = {
    snapshot(
      selector = ".resource-page img, .detail-page img, .comparison img, .mod-info-previews img",
    ) {
      const previewImages = [...document.querySelectorAll(selector)].map(
        (image) => ({
          source: image.currentSrc || image.getAttribute("src"),
          complete: image.complete,
          naturalWidth: image.naturalWidth,
          naturalHeight: image.naturalHeight,
        }),
      );
      const allPreviewImages = [
        ...document.querySelectorAll(
          ".resource-page img, .detail-page img, .comparison img, .mod-info-previews img",
        ),
      ].map((image) => ({
        source: image.currentSrc || image.getAttribute("src"),
        complete: image.complete,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      }));
      return {
        at: Date.now(),
        selector,
        previewImages,
        allPreviewImages,
        objectUrls: ledger.snapshot(),
        protocolAssignments,
        events: [...events],
        documentImages: document.images.length,
        decodedRgbaEstimateBytes: allPreviewImages.reduce(
          (sum, image) => sum + image.naturalWidth * image.naturalHeight * 4,
          0,
        ),
      };
    },
  };
}

export function requireDecodedImages(snapshot, minimum) {
  assert.ok(snapshot.previewImages.length >= minimum, "实际预览图片数量不足");
  assert.ok(
    snapshot.previewImages.every(
      (image) =>
        image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
    ),
    "PNG 必须实际解码成功",
  );
}

export function requireReleasedPreview(baseline, settled) {
  assert.equal(settled.previewImages.length, 0, "离页后仍有预览 DOM 引用");
  assert.equal(
    settled.objectUrls.outstanding,
    baseline.objectUrls.outstanding,
    "未释放对象 URL 数量改变",
  );
  assert.equal(
    settled.objectUrls.created,
    baseline.objectUrls.created,
    "离页迟到结果重新创建 URL",
  );
  assert.equal(
    settled.protocolAssignments,
    baseline.protocolAssignments,
    "离页迟到结果重设协议图片源",
  );
}

/** 最终回到初始空账本，零字节URL也必须计入未释放数量。 */
export function requireFinalObjectUrlRelease(initial, final) {
  assert.equal(initial.objectUrls.outstanding, 0, "初始对象 URL 数量必须为零");
  assert.equal(
    final.objectUrls.outstanding,
    initial.objectUrls.outstanding,
    "最终未释放对象 URL 数量必须回到初始零基线",
  );
  assert.equal(
    final.objectUrls.outstandingBytes,
    0,
    "最终对象 URL 字节必须归零",
  );
}

/** 采样器退出可能截断最后一行；保留该事实，不能吞掉中间坏行或跳过收尾。 */
export function parseProcessSamples(raw) {
  const lines = raw.split(/\r?\n/),
    samples = [];
  let truncatedLastLine = false;
  for (let index = 0; index < lines.length; index++) {
    if (!lines[index].trim()) continue;
    try {
      samples.push(JSON.parse(lines[index]));
    } catch (error) {
      if (index === lines.length - 1 && !raw.endsWith("\n"))
        truncatedLastLine = true;
      else throw Error(`进程采样第${index + 1}行损坏：${error}`);
    }
  }
  return { samples, truncatedLastLine };
}
