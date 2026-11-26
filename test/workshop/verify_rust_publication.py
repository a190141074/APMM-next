"""独立验证 Rust 导出的 submission.zip 是否经过本机 Python 发布链路并保留新字段。

所有审核、签名、私钥和发布输出都写入调用方指定的隔离 work-dir；不连接远端。
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from workshop_service.inspection import digest
from workshop_service.local_review import check_base, prepare, read_key, receive
from workshop_service.models import Submission
from workshop_service.publisher import catalog, encoded


def _write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encoded(value) + b"\n")


def _load_allowed(root: Path, supplied: Path | None) -> tuple[set[str], Path]:
    if supplied is not None:
        index = supplied.resolve()
        if not index.is_file():
            raise ValueError(f"canonical index 不存在：{index}")
    else:
        index = root / "canonical-index.json"
        repo_root = Path(__file__).resolve().parents[2]
        tool = repo_root / "workshop-service" / "tools" / "canonical-index.py"
        result = subprocess.run(
            [sys.executable, "-B", str(tool), "--output", str(index)],
            cwd=str(repo_root), capture_output=True, text=True,
            encoding="utf-8", check=False, env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        if result.returncode:
            raise ValueError("无法从仓库配置生成 canonical index：" + (result.stderr or result.stdout).strip())
    try:
        values = json.loads(index.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"canonical index 无效：{index}") from error
    if not isinstance(values, list) or any(not isinstance(value, str) for value in values):
        raise ValueError(f"canonical index 必须是字符串数组：{index}")
    return set(values), index


def _make_key(path: Path) -> Ed25519PrivateKey:
    key = Ed25519PrivateKey.generate()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(base64.b64encode(key.private_bytes_raw()) + b"\n")
    return read_key(path)


def _publish(source: Path, root: Path, allowed: set[str], key_path: Path):
    input_dir = root / "input"
    input_dir.mkdir()
    copied = input_dir / "submission.zip"
    shutil.copyfile(source, copied)

    review = root / "review"
    report = receive(copied, review, allowed)
    evidence_data = json.loads((review / "evidence-template.json").read_bytes())
    evidence_data.update(
        scanResult="Rust offline export passed Python structural ingest",
        gameVersion="Rust export fixture; live game not exercised",
        testEvidence="offline publisher interoperability check",
        reviewNote="automated local verification only",
        authorVerification="verification is based on the supplied local Rust export; no author claim",
    )
    evidence = review / "evidence.json"
    _write_json(evidence, evidence_data)

    current = root / "empty-catalog"
    current.mkdir()
    prepared = root / "prepared"
    key = read_key(key_path)
    prepare(review, evidence, current, prepared, key, allowed)
    check_base(prepared, current)
    public = prepared / "workshop"
    works = catalog(public, key)
    submission = Submission.model_validate(report["submission"])
    work = next((candidate for candidate in works if candidate["id"] == submission.workId), None)
    if work is None:
        raise ValueError("签名目录中找不到 Rust 投稿的 workId")
    return copied, review, evidence, prepared, public, submission, work


def _check_round_trip(copied: Path, public: Path, submission: Submission, work: dict) -> dict:
    if work["readme"] != submission.metadata.readme:
        raise ValueError("readme 发布后不一致")
    expected_parts = [part.model_dump() for part in submission.metadata.parts]
    if work["parts"] != expected_parts:
        raise ValueError("parts 发布后不一致")

    published_files = work.get("files", [])
    with zipfile.ZipFile(public / work["archive"]) as published_archive:
        if len(published_files) != len(submission.files):
            raise ValueError("资源文件数量发布后不一致")
        for source_file, published_file in zip(submission.files, published_files):
            if published_file.get("partId", "") != source_file.partId:
                raise ValueError(f"资源 {source_file.name} 的 partId 发布后不一致")
            data = published_archive.read(published_file["name"])
            if data != _zip_read(copied, source_file.name):
                raise ValueError(f"资源 {source_file.name} 发布字节不一致")
            if published_file["sha256"] != hashlib.sha256(data).hexdigest() or published_file["bytes"] != len(data):
                raise ValueError(f"资源 {source_file.name} 发布摘要不一致")

    published_images = work.get("images", [])
    if len(published_images) != len(submission.images):
        raise ValueError("images 数量发布后不一致")
    for source_image, published_image in zip(submission.images, published_images):
        if published_image.get("sourceName") != source_image.sourceName:
            raise ValueError(f"图片 {source_image.name} 的 sourceName 发布后不一致")
        if published_image.get("canonical", "") or published_image.get("partId", ""):
            raise ValueError("发布图片不应带 canonical 或 partId")
        data = (public / published_image["name"]).read_bytes()
        if data != _zip_read(copied, source_image.name):
            raise ValueError(f"图片 {source_image.name} 发布字节不一致")
        if published_image["sha256"] != hashlib.sha256(data).hexdigest() or published_image["bytes"] != len(data):
            raise ValueError(f"图片 {source_image.name} 发布摘要不一致")

    expected_cover = published_images[0]["name"] if published_images else ""
    expected_previews = [image["name"] for image in published_images[1:]]
    if work.get("cover", "") != expected_cover or work.get("previews", []) != expected_previews:
        raise ValueError("cover/previews 未按 images 派生")

    return {
        "readme": True,
        "parts": True,
        "resourcePartIds": True,
        "resourceBytesAndHashes": True,
        "images": True,
        "coverAndPreviews": True,
        "resourceCount": len(published_files),
        "imageCount": len(published_images),
        "filePartIds": [file.get("partId", "") for file in published_files],
    }


def _zip_read(path: Path, name: str) -> bytes:
    with zipfile.ZipFile(path) as archive:
        return archive.read(name)


def verify(source: Path, work_dir: Path, canonical_index: Path | None = None) -> dict:
    source = source.resolve()
    if not source.is_file():
        raise ValueError(f"submission.zip 不存在：{source}")
    root = work_dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if source == root or source.is_relative_to(root):
        raise ValueError("submission.zip 不能位于本次隔离 work-dir 内")
    if any(root.iterdir()):
        raise ValueError(f"隔离 work-dir 必须为空：{root}")
    allowed, index = _load_allowed(root, canonical_index)
    key_path = root / "private" / "rust-publication-verifier.key"
    key = _make_key(key_path)
    copied, review, evidence, prepared, public, submission, work = _publish(source, root, allowed, key_path)
    checks = _check_round_trip(copied, public, submission, work)
    public_key = base64.b64encode(key.public_key().public_bytes_raw()).decode()
    result = {
        "state": "verified",
        "input": {"path": "input/submission.zip", "sha256": digest(copied), "bytes": copied.stat().st_size},
        "workId": submission.workId,
        "submissionId": submission.submissionId,
        "publicKey": public_key,
        "canonicalIndex": str(index),
        "published": {"path": "prepared/workshop", "catalogSchema": 2, "archive": work.get("archive", "")},
        "checks": checks,
        "privateKey": {"relativePath": "private/rust-publication-verifier.key", "serializedInReport": False},
        "artifacts": {"review": "review", "evidence": "review/evidence.json", "prepared": "prepared", "report": "reports/rust-publication-verification.json"},
        "note": "仅离线验证；未执行真实游戏、远端发布或 Rust 端反向读取。",
    }
    _write_json(root / "reports" / "rust-publication-verification.json", result)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("submission", type=Path, help="Rust 作者导出的 submission.zip")
    parser.add_argument("--work-dir", type=Path, required=True, help="必须为空的隔离工作目录")
    parser.add_argument("--canonical-index", type=Path, help="可选；默认从仓库 config 生成到 work-dir")
    args = parser.parse_args()
    result = verify(args.submission, args.work_dir, args.canonical_index)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, OSError, KeyError, zipfile.BadZipFile) as error:
        print("Rust 投稿跨语言验证失败：" + str(error), file=sys.stderr)
        raise SystemExit(1)
