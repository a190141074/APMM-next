"""Generate a shareable Python-signed fixture for Rust; never serialize a private key."""
from __future__ import annotations
import argparse
import base64
import json
import os
import shutil
import tempfile
import uuid
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from workshop_service.inspection import digest
from workshop_service.local_review import check_base, prepare, receive
from workshop_service.publisher import encoded
from test_publication import gallery, package, tree


def generate_fixture(output: Path, work_dir: Path) -> dict:
    """Retain only public assets, synthetic source ZIP and a public-key descriptor."""
    output = output.resolve()
    work_dir = work_dir.resolve()
    if output.exists():
        raise FileExistsError(f"Fixture output already exists: {output}")
    if work_dir.is_relative_to(output):
        raise ValueError("Working files must stay outside the shareable fixture directory")
    work_dir.mkdir(parents=True, exist_ok=True)
    work_id, submission_id = str(uuid.uuid4()), str(uuid.uuid4())
    canonicals = [f"UT_HandCard_{10001 + index}" for index in range(3)]

    def synthetic(meta, entries):
        meta.update(workId=work_id, submissionId=submission_id)
        meta["metadata"].update(title="Python 跨语言发布夹具", author="测试作者\n合成数据",
                                artist="画师测试", authorUrls=["https://example.com/author"],
                                artistUrls=["https://example.com/artist"], sourceUrl="https://example.com/source")
        tree(meta, entries)
        gallery(meta, entries)
        entries["image-1.png"] = entries["image-0.png"]
        meta["images"][1]["sha256"] = meta["images"][0]["sha256"]
        meta["images"][1]["bytes"] = meta["images"][0]["bytes"]
        for file, canonical in zip(meta["files"], canonicals):
            file["canonical"] = canonical

    # Fresh test key exists only in memory. No raw private bytes or key files are made.
    key = Ed25519PrivateKey.generate()
    with tempfile.TemporaryDirectory(prefix="cross-language-build-", dir=work_dir) as scratch:
        scratch = Path(scratch)
        source = scratch / "source-submission.zip"
        source.write_bytes(package(names=[f"{name}.png" for name in canonicals], invalid=synthetic))
        review = scratch / "review"
        receive(source, review, set(canonicals))
        proof = json.loads((review / "evidence-template.json").read_bytes())
        proof.update(scanResult="synthetic PNG fixture", gameVersion="fixture; no live game",
                     testEvidence="generated 2x2 RGBA PNGs; no real game or remote publication",
                     reviewNote="cross-language contract fixture only",
                     authorVerification="synthetic fixture generated locally; no real author claim")
        evidence = review / "evidence.json"
        evidence.write_bytes(encoded(proof))
        empty = scratch / "empty"
        empty.mkdir()
        prepared = scratch / "prepared"
        prepare(review, evidence, empty, prepared, key, set(canonicals))
        check_base(prepared, empty)
        public = prepared / "workshop"
        envelope = json.loads((public / "manifest-v2.json").read_bytes())
        payload = base64.b64decode(envelope["payload"], validate=True)
        signature = base64.b64decode(envelope["signature"], validate=True)
        key.public_key().verify(signature, payload)
        work = json.loads(payload)["works"][0]
        output.mkdir(parents=True, exist_ok=False)
        shutil.copytree(public, output / "public")
        shutil.copyfile(source, output / "source-submission.zip")
        # Exact signed v2 bytes, not re-encoded JSON; detached signature is 64 raw bytes.
        (output / "public" / "catalog.json").write_bytes(payload)
        (output / "public" / "catalog.sig").write_bytes(signature)
        descriptor = {
            "schema": 1,
            "publicKey": base64.b64encode(key.public_key().public_bytes_raw()).decode(),
            "workId": work_id,
            "submissionId": submission_id,
            "sourceSubmissionPath": "source-submission.zip",
            "publicPath": "public",
            "catalogPath": "public/catalog.json",
            "signaturePath": "public/catalog.sig",
            "manifestV2Path": "public/manifest-v2.json",
            "canonicals": canonicals,
            "expected": {"readme": work["readme"], "parts": work["parts"],
                         "resourceCount": len(work["files"]), "imageCount": len(work["images"]),
                         "filePartIds": [file["partId"] for file in work["files"]],
                         "imageSourceNames": [image["sourceName"] for image in work["images"]]},
            "files": {path.relative_to(output).as_posix(): digest(path)
                      for path in sorted(output.rglob("*")) if path.is_file()},
        }
        (output / "fixture.json").write_bytes(encoded(descriptor))
    return descriptor


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New shareable directory; existing output is refused")
    parser.add_argument("--work-dir", type=Path, default=os.environ.get("APMM_WORK_DIR"),
                        help="External working directory, defaults to APMM_WORK_DIR")
    args = parser.parse_args()
    if args.work_dir is None:
        parser.error("--work-dir or APMM_WORK_DIR is required")
    descriptor = generate_fixture(args.output, args.work_dir)
    print(json.dumps({"fixture": str(args.output.resolve() / "fixture.json"),
                      "workId": descriptor["workId"], "publicFiles": len(descriptor["files"]) - 1},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
