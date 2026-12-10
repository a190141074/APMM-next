"""从官方提取对应表生成有损 WebP，分别保留三代客户端的资源集合。"""
# 修改于 2026-12-03：新增完整目录、v4 固定集合和多来源原图校验。
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import zipfile
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ENCODING = {"format": "WEBP", "lossless": False, "quality": 50, "method": 4,
            "resized": False, "alpha": "lossless"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def historical(manifest_path, bundle_root):
    """核验历史 ZIP 后读取固定文件集合，保留原始包路径作为本地来源证据。"""
    images, groups = {}, {}
    manifest = read(manifest_path)
    for bundle in manifest["bundles"]:
        key = bundle["key"]
        if key in groups:
            raise ValueError("旧清单存在重复分组。")
        file = bundle_root / bundle["bundleUrl"].rsplit("/", 1)[-1]
        raw = file.read_bytes()
        if len(raw) != bundle["bytes"] or digest(raw) != bundle["sha256"]:
            raise ValueError(f"旧包摘要不符：{file.name}")
        names = []
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            for name in archive.namelist():
                if name.endswith("/"):
                    continue
                path = Path(name)
                if len(path.parts) != 2 or path.parts[0] != "previews" or path.suffix != ".webp":
                    raise ValueError(f"旧包路径无效：{name}")
                names.append(path.name)
                data = archive.read(name)
                if path.name in images and images[path.name][0] != data:
                    raise ValueError(f"旧分类包存在同名不同内容：{path.name}")
                images[path.name] = (data, f"{file.resolve()}#previews/{path.name}")
        if len(names) != bundle["files"] or len(set(names)) != len(names):
            raise ValueError("旧包数量不符。")
        groups[key] = names
    return images, groups


def build(args):
    """只接受摘要、尺寸均与 map 一致的原图；旧目录已移除的资源保留旧预览。"""
    output = args.output.resolve()
    if output == ROOT or ROOT in output.parents or output.exists():
        raise ValueError("输出必须是源码以外的新目录。")
    definitions = {}
    for row in read(ROOT / "config/preview-groups.json"):
        for section in row["sections"]:
            if section in definitions:
                raise ValueError(f"预览分组重复覆盖部位：{section}")
            definitions[section] = row["key"]
    catalog = read(ROOT / "config/manifest.json")
    old, old_groups = historical(args.legacy_manifest, args.legacy_bundles)
    v4_images, v4_groups = historical(args.v4_manifest, args.v4_bundles)
    for name, source in v4_images.items():
        if name in old and old[name][0] != source[0]:
            raise ValueError(f"两代历史包存在同名不同内容：{name}")
        old.setdefault(name, source)
    baseline = {}
    if bool(args.baseline_manifest) != bool(args.baseline_bundles):
        raise ValueError("当前预览基线清单与目录必须同时提供。")
    if args.baseline_manifest:
        # 已发布的当前集合只提供未变化的 WebP 字节，旧客户端分组仍由各自固定清单决定。
        baseline, _ = historical(args.baseline_manifest, args.baseline_bundles)
        old.update(baseline)
    maps = {}
    sources = args.assets if isinstance(args.assets, list) else [args.assets]
    for source in sources:
        seen = set()
        for file in sorted((source / "maps").glob("*.json")):
            for row in read(file):
                name = row["canonical"]
                if name in seen:
                    raise ValueError("官方对应表存在重复完整名称。")
                seen.add(name)
                path = source / "outimg" / (name + ".png")
                if name in maps and any(row[key] != maps[name][0][key] for key in ("sha256", "width", "height")):
                    raise ValueError(f"多份原图来源存在冲突：{name}")
                maps.setdefault(name, (row, path.resolve(), file.resolve()))
    state = read(sources[0] / "state.json")
    names = [item["previewFile"] for item in catalog]
    if len(set(names)) != len(names):
        raise ValueError("完整目录存在重复预览名称。")
    if set(old) - set(names):
        raise ValueError("完整目录不能丢失历史客户端仍需要的资源。")
    output.mkdir(parents=True)
    public = output / "public"
    payload = output / "encoded"
    payload.mkdir()
    groups = {}
    def encode(item):
        """每张官方 PNG 只编码一次，兼容包和完整包复用输出，避免二次有损压缩。"""
        canonical = item["canonical"]
        name = item["previewFile"]
        if name != canonical + ".webp" or Path(name).name != name:
            raise ValueError("预览名必须保留完整资源名称。")
        group = definitions[item["section"]]
        if canonical in maps:
            meta, source_path, source_map = maps[canonical]
            raw = source_path.read_bytes()
            if digest(raw) != meta["sha256"]:
                raise ValueError(f"原图摘要不符：{canonical}")
            with Image.open(io.BytesIO(raw)) as source:
                rgba = source.convert("RGBA")
                if rgba.size != (meta["width"], meta["height"]):
                    raise ValueError(f"原图尺寸不符：{canonical}")
                buffer = io.BytesIO()
                # 沿用旧预览质量 50；搜索参数 4 减少编码耗时，不能用全尺寸无损图替代预览。
                rgba.save(buffer, "WEBP", lossless=False, quality=ENCODING["quality"], method=ENCODING["method"])
                encoded = buffer.getvalue()
                with Image.open(io.BytesIO(encoded)) as result:
                    result.load()
                    if result.format != "WEBP" or result.size != rgba.size:
                        raise ValueError(f"预览格式或尺寸不符：{canonical}")
                    if result.convert("RGBA").getchannel("A").tobytes() != rgba.getchannel("A").tobytes():
                        raise ValueError(f"预览透明度不符：{canonical}")
                size = list(rgba.size)
            source_kind = "official-extraction"
            source_hash = meta["sha256"]
        elif name in old:
            encoded, source_path = old[name]
            source_map = None
            with Image.open(io.BytesIO(encoded)) as image:
                image.load()
                size = list(image.size)
            source_kind = "retained-published-preview" if name in baseline else "retained-legacy-preview"
            source_hash = digest(encoded)
        else:
            raise ValueError(f"资源没有已核验的图片来源：{canonical}")
        (payload / name).write_bytes(encoded)
        return {"name": name, "group": group, "source": source_kind,
                "sourcePath": str(source_path), "sourceMap": str(source_map) if source_map else None,
                "sourceSha256": source_hash, "sha256": digest(encoded), "size": size, "bytes": len(encoded),
                "change": "added" if name not in old else "unchanged" if old[name][0] == encoded else "updated"}

    records = []
    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        for record in executor.map(encode, catalog):
            records.append(record)
            groups.setdefault(record["group"], []).append(record["name"])
            if len(records) % 100 == 0:
                print(f"已核验并编码 {len(records)}/{len(catalog)}", flush=True)

    def pack(key, names, relative):
        destination = public / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        expanded = 0
        with zipfile.ZipFile(destination, "x", compression=zipfile.ZIP_STORED) as archive:
            for name in sorted(names):
                data = (payload / name).read_bytes()
                if len(data) > 16 * 1024 * 1024:
                    raise ValueError("单张预览超过客户端限制。")
                expanded += len(data)
                entry = zipfile.ZipInfo("previews/" + name, (2026, 11, 15, 0, 0, 0))
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, data)
        raw = destination.read_bytes()
        if len(raw) > 256 * 1024 * 1024 or expanded > 512 * 1024 * 1024:
            raise ValueError("预览包超过客户端限制。")
        return {"key": key, "version": args.version, "bundleUrl": args.raw_prefix + relative,
                "sha256": digest(raw), "bytes": len(raw), "files": len(names)}

    modern = {"schema": 2, "version": args.version, "bundles": [pack(key, names, f"bundles/preview-v{args.version}/APMM-previews-{key}-{args.version}.zip")
                                         for key, names in sorted(groups.items())]}
    v4 = {"schema": 2, "version": args.version, "bundles": [pack(key, names, f"bundles/preview-v{args.version}/APMM-previews-{key}-{args.version}-v4-compat.zip")
                                         for key, names in sorted(v4_groups.items())]}
    legacy = {"schema": 2, "version": args.version, "bundles": [pack(key, names, f"bundles/astral-party-previews-{key}-preview-v{args.version}-compat.zip")
                                         for key, names in sorted(old_groups.items())]}
    # 旧客户端按 GitHub 资产名构造 CNB 链接，兼容包必须保留平铺文件名。
    for bundle in legacy["bundles"]:
        filename = bundle["bundleUrl"].rsplit("/", 1)[-1]
        bundle["bundleUrl"] = f"https://github.com/a190141074/AstralPartyModManager-Previews/releases/download/preview-v{args.version}/{filename}"
    for name, value in [("preview-manifest-v5.json", modern), ("preview-manifest-v4.json", v4), ("preview-manifest.json", legacy)]:
        (public / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    report = {"previewVersion": args.version, "gameVersion": state.get("accepted_version"), "encoding": ENCODING,
              "catalogFingerprint": state.get("accepted_catalog_fingerprint"),
              "total": len(records), "official": sum(r["source"] == "official-extraction" for r in records),
              "retainedLegacy": [r["name"] for r in records if r["source"] == "retained-legacy-preview"],
              "retainedPublished": [r["name"] for r in records if r["source"] == "retained-published-preview"],
              "added": sum(r["change"] == "added" for r in records),
              "updated": sum(r["change"] == "updated" for r in records),
              "records": records, "manifests": {"modern": modern, "v4": v4, "legacy": legacy}}
    (output / "preview-build.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({key: value for key, value in report.items() if key not in {"records", "manifests", "retainedLegacy", "retainedPublished"}}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets", type=Path, action="append", required=True, help="可重复指定已核验的 maps/outimg/state 来源。")
    parser.add_argument("--legacy-manifest", type=Path, required=True)
    parser.add_argument("--legacy-bundles", type=Path, required=True)
    parser.add_argument("--v4-manifest", type=Path, required=True)
    parser.add_argument("--v4-bundles", type=Path, required=True)
    parser.add_argument("--baseline-manifest", type=Path, help="可复用已核验且使用相同编码参数的当前完整清单。")
    parser.add_argument("--baseline-bundles", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--version", required=True)
    parser.add_argument("--raw-prefix", required=True)
    options = parser.parse_args()
    if not options.version.isdigit() or not options.raw_prefix.endswith("/"):
        parser.error("版本必须是整数，raw-prefix 必须以 / 结尾。")
    if not 1 <= options.workers <= 8:
        parser.error("workers 必须在 1 到 8 之间。")
    build(options)
