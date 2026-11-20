"""构建时将 PNG 转为更小的无损 WebP，逐张核对完整 RGBA 字节。"""
import concurrent.futures
import hashlib
import io
import json
import pathlib
import sys

from PIL import Image


def convert(row, output):
    """保留原文件身份，只在无损编码更小时生成新的内容寻址对象。"""
    raw = pathlib.Path(row["sourcePath"]).read_bytes()
    if len(raw) != row["bytes"] or hashlib.sha256(raw).hexdigest() != row["sha256"]:
        raise ValueError("输入 PNG 的摘要或字节数不匹配。")
    with Image.open(io.BytesIO(raw)) as source:
        rgba = source.convert("RGBA")
        expected = rgba.tobytes()
        target = io.BytesIO()
        rgba.save(target, format="WEBP", lossless=True, quality=100, method=4, exact=True)
        encoded = target.getvalue()
        with Image.open(io.BytesIO(encoded)) as decoded:
            equal = decoded.convert("RGBA").tobytes() == expected
    if not equal:
        raise ValueError("无损 WebP 解码后的 RGBA 像素不一致。")
    converted = len(encoded) < len(raw)
    payload = encoded if converted else raw
    digest = hashlib.sha256(payload).hexdigest()
    destination = output / digest
    destination.write_bytes(payload)
    return {
        "originalSha256": row["sha256"],
        "originalBytes": len(raw),
        "sha256": digest,
        "bytes": len(payload),
        "mime": "image/webp" if converted else "image/png",
        "converted": converted,
        "pixelEqual": equal,
    }


def main():
    if len(sys.argv) != 4:
        raise SystemExit("用法：convert-lossless.py <jobs.json> <objects-dir> <report.json>")
    jobs_file, output_dir, report_file = map(pathlib.Path, sys.argv[1:])
    jobs = json.loads(jobs_file.read_text(encoding="utf-8"))
    output_dir.mkdir(parents=True, exist_ok=True)
    workers = jobs.get("workers", 4)
    if not isinstance(workers, int) or not 1 <= workers <= 8:
        raise ValueError("并行编码数必须介于 1 与 8。")
    rows = jobs["files"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        results = list(executor.map(lambda row: convert(row, output_dir), rows))
    report_file.write_text(json.dumps({
        "schema": "apmm.ui-preview-lossless-build", "version": 1,
        "settings": {"format": "WEBP", "lossless": True, "quality": 100, "method": 4, "exact": True},
        "conversions": results,
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"checked": len(results), "converted": sum(row["converted"] for row in results)}))


if __name__ == "__main__":
    main()
