"""说明、子包树与画廊的离线收稿/签名发布契约测试，不访问远端。"""
import base64
import copy
import hashlib
import io
import json
import os
import subprocess
import sys
import unittest
import uuid
import zipfile
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from workshop_service.inspection import digest, inspect
from workshop_service.local_review import prepare, receive
from workshop_service.models import File, Submission, MAX_SUBMISSION_JSON
from workshop_service.publisher import catalog, encoded
from PIL import Image


def png(color="red"):
    output = io.BytesIO()
    Image.new("RGBA", (2, 2), color).save(output, format="PNG")
    return output.getvalue()


def package(*, names=None, metadata_only=False, revision=0, invalid=None):
    entries = {"cover.png": png()}
    files = []
    for index, name in enumerate(names if names is not None else ["UT_HandCard_10001.png"]):
        if metadata_only:
            break
        key = f"file-{index}.png"
        data = png("red" if index == 0 else "blue")
        entries[key] = data
        files.append({"name": key, "sourceName": name, "canonical": "UT_HandCard_10001",
                      "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
    meta = {"schema": 1, "metadata": {"title": "测试", "description": "隔离测试", "version": "1"},
            "metadataOnly": metadata_only, "baseRevision": revision, "files": files,
            "images": [{"name": "cover.png", "sourceName": "cover.png", "canonical": "",
                        "sha256": hashlib.sha256(entries["cover.png"]).hexdigest(), "bytes": len(entries["cover.png"])}]}
    if invalid:
        invalid(meta, entries)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("submission.json", encoded(meta))
        for name, data in entries.items():
            archive.writestr(name, data)
    return output.getvalue()


PARTS = [
    {"id": "child", "title": "卡面", "description": "子包说明\n第二行", "parentId": "root"},
    {"id": "root", "title": "主包", "description": "", "parentId": ""},
    {"id": "leaf", "title": "其他", "description": "", "parentId": "child"},
]
README = "# 作品说明\n\n安装说明与署名：测试作者。\n"


def tree(meta, entries):
    meta["metadata"].update(readme=README, parts=copy.deepcopy(PARTS))
    for index, file in enumerate(meta["files"]):
        file["partId"] = ["child", "leaf", ""][index % 3]


def gallery(meta, entries):
    entries.pop("cover.png")
    meta["images"] = []
    for index, color in enumerate(["red", "green", "blue"]):
        name = f"image-{index}.png"
        data = png(color)
        entries[name] = data
        meta["images"].append({"name": name, "sourceName": f"原始图片{index}.png",
                               "canonical": "", "partId": "", "bytes": len(data),
                               "sha256": hashlib.sha256(data).hexdigest()})


def no_images(meta, entries):
    for image in meta["images"]:
        entries.pop(image["name"])
    meta["images"] = []


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(os.environ["APMM_WORK_DIR"]) / "publication-tests" / str(uuid.uuid4())
        self.root.mkdir(parents=True)
        self.allowed = {"UT_HandCard_10001"}
        self.work_id = str(uuid.uuid4())
        self.key = Ed25519PrivateKey.generate()
        self.empty = self.root / "empty"
        self.empty.mkdir()

    def source(self, change=None, **kwargs):
        def mutate(meta, entries):
            meta.update(workId=self.work_id, submissionId=str(uuid.uuid4()))
            if change:
                change(meta, entries)
        source = self.root / f"{uuid.uuid4()}.zip"
        source.write_bytes(package(invalid=mutate, **kwargs))
        return source

    def review(self, source):
        review = self.root / str(uuid.uuid4())
        report = receive(source, review, self.allowed)
        proof = json.loads((review / "evidence-template.json").read_bytes())
        proof.update(scanResult="synthetic fixture", gameVersion="fixture",
                     testEvidence="synthetic only, no live game", reviewNote="test",
                     authorVerification="fixture controlled by test")
        evidence = review / "evidence.json"
        evidence.write_bytes(encoded(proof))
        return review, evidence, report

    def publish(self, source, current=None):
        review, evidence, report = self.review(source)
        output = self.root / str(uuid.uuid4())
        prepare(review, evidence, current or self.empty, output, self.key, self.allowed)
        return catalog(output / "workshop", self.key)[0], output / "workshop", report

    def test_readme_tree_and_multiple_images_round_trip_to_local_publication(self):
        def change(meta, entries):
            tree(meta, entries)
            gallery(meta, entries)
        source = self.source(change, names=["原图.png"] * 3)
        snapshot = digest(source)
        work, public, report = self.publish(source)
        submission = Submission.model_validate(report["submission"])
        self.assertEqual(submission.model_dump(), json.loads(encoded(submission.model_dump())))
        self.assertEqual(work["readme"], README)
        self.assertEqual(work["parts"], PARTS)
        self.assertEqual([file["partId"] for file in work["files"]], ["child", "leaf", ""])
        self.assertEqual(work["cover"], work["images"][0]["name"])
        self.assertEqual(work["previews"], [image["name"] for image in work["images"][1:]])
        with zipfile.ZipFile(source) as original, zipfile.ZipFile(public / work["archive"]) as content:
            for file in work["files"]:
                self.assertEqual(content.read(file["name"]), original.read(file["name"]))
            for index, image in enumerate(work["images"]):
                self.assertEqual(File.model_validate(image).model_dump(), image)
                data = (public / image["name"]).read_bytes()
                self.assertEqual(data, original.read(f"image-{index}.png"))
                self.assertEqual(image["name"], hashlib.sha256(data).hexdigest() + ".png")
                self.assertEqual(image["sha256"], hashlib.sha256(data).hexdigest())
                self.assertEqual(image["bytes"], len(data))
                self.assertEqual(image["sourceName"], f"原始图片{index}.png")
                self.assertEqual((image["canonical"], image["partId"]), ("", ""))
        self.assertEqual(digest(source), snapshot)

        def update(meta, entries):
            tree(meta, entries)
            meta["metadata"]["readme"] += "更新说明\n"
            no_images(meta, entries)
        next_work, second_public, _ = self.publish(self.source(update, metadata_only=True, revision=1), public)
        self.assertEqual(next_work["readme"], README + "更新说明\n")
        for field in ["files", "archive", "images", "cover", "previews"]:
            self.assertEqual(next_work[field], work[field])

        def replace_gallery(meta, entries):
            tree(meta, entries)
            gallery(meta, entries)
            meta["images"].reverse()
        final, _, _ = self.publish(self.source(replace_gallery, metadata_only=True, revision=2), second_public)
        self.assertEqual(final["images"], list(reversed(work["images"])))
        self.assertEqual(final["cover"], work["images"][-1]["name"])
        self.assertEqual(final["archive"], work["archive"])

    def test_bad_tree_relationships_and_invalid_parts_rejected_at_receive(self):
        bad_parts = [
            [{"id": "x", "title": "a"}, {"id": "x", "title": "b"}],
            [{"id": "x", "title": "a", "parentId": "missing"}],
            [{"id": "x", "title": "a", "parentId": "x"}],
            [{"id": "x", "title": "a", "parentId": "y"}, {"id": "y", "title": "b", "parentId": "x"}],
            [{"id": "x", "title": "a", "parentId": "y"}, {"id": "y", "title": "b", "parentId": "missing"}],
            [{"id": "bad.id", "title": "a"}],
            [{"id": "x" * 65, "title": "a"}],
            [{"id": "x", "title": " \n"}],
            [{"id": "x", "title": "字" * 121}],
            [{"id": str(index), "title": "a"} for index in range(33)],
        ]
        for parts in bad_parts:
            with self.subTest(parts=parts):
                source = self.source(lambda meta, entries: meta["metadata"].update(parts=parts))
                with self.assertRaises(ValueError):
                    self.review(source)

    def test_unknown_resource_part_and_image_assignments_rejected(self):
        cases = [("files", "partId", "missing"), ("files", "partId", "bad.id"),
                 ("images", "partId", "root"), ("images", "canonical", "UT_HandCard_10001")]
        for field, key, value in cases:
            with self.subTest(field=field, key=key, value=value):
                def change(meta, entries):
                    tree(meta, entries)
                    meta[field][0][key] = value
                with self.assertRaises(ValueError):
                    self.review(self.source(change))

    def test_utf8_byte_limits_and_maximum_tree(self):
        readme = "界" * 10922 + "ab"
        description = "界" * 682 + "ab"
        parts = [{"id": "p" * 64, "title": "字" * 120, "description": description}]
        parts.extend({"id": f"p{i}", "title": "子包", "parentId": parts[-1]["id"]} for i in range(31))
        def maximum(meta, entries):
            meta["metadata"].update(readme=readme, parts=parts)
            meta["files"][0]["partId"] = parts[-1]["id"]
        work, _, _ = self.publish(self.source(maximum))
        self.assertEqual(len(work["parts"]), 32)
        self.assertEqual(work["readme"], readme)
        self.assertEqual(work["parts"][0]["description"], description)
        self.assertEqual(work["parts"][0]["parentId"], "")
        for key, value in [("readme", readme + "a"), ("parts", [{"id": "a", "title": "a", "description": description + "a"}])]:
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    self.review(self.source(lambda meta, entries: meta["metadata"].update({key: value})))

    def test_metadata_only_cannot_leave_dangling_resource_parts(self):
        work, public, _ = self.publish(self.source(tree))
        before = {path.name: digest(path) for path in public.iterdir()}
        def remove_part(meta, entries):
            meta["metadata"].update(parts=[{"id": "root", "title": "根节点"}])
            no_images(meta, entries)
        review, evidence, _ = self.review(self.source(remove_part, metadata_only=True, revision=1))
        with self.assertRaisesRegex(ValueError, "不存在的子包"):
            prepare(review, evidence, public, self.root / "rejected", self.key, self.allowed)
        self.assertFalse((self.root / "rejected" / "prepared.json").exists())
        self.assertEqual(before, {path.name: digest(path) for path in public.iterdir()})
        self.assertEqual(catalog(public, self.key)[0], work)

    def test_full_replacement_can_remove_parts_but_rejects_dangling_new_files(self):
        work, public, _ = self.publish(self.source(tree))
        def dangling(meta, entries):
            meta["files"][0]["partId"] = "child"
            no_images(meta, entries)
        with self.assertRaises(ValueError):
            self.publish(self.source(dangling, revision=1), public)
        updated, _, _ = self.publish(self.source(no_images, revision=1), public)
        self.assertEqual(updated["parts"], [])
        self.assertEqual(updated["files"][0]["partId"], "")
        self.assertEqual(updated["images"], work["images"])

    def test_legacy_defaults_review_handoff_and_gallery_preserved(self):
        review, evidence, report = self.review(self.source(gallery))
        old_submission = report["submission"]
        old_submission["metadata"].pop("readme")
        old_submission["metadata"].pop("parts")
        for file in old_submission["files"] + old_submission["images"]:
            file.pop("partId")
        (review / "review.json").write_bytes(encoded(report))
        first = self.root / "legacy-prepared"
        prepare(review, evidence, self.empty, first, self.key, self.allowed)
        current = first / "workshop"
        old = catalog(current, self.key)[0]
        self.assertEqual((old["readme"], old["parts"], old["files"][0]["partId"]), ("", [], ""))
        # 模拟旧签名目录只有 cover/previews，恢复描述时不能遗失附图。
        legacy = copy.deepcopy(old)
        for key in ["images", "readme", "parts"]:
            legacy.pop(key)
        for file in legacy["files"]:
            file.pop("partId")
        data = encoded({"schema": 2, "works": [legacy]})
        (current / "manifest-v2.json").write_bytes(encoded({"payload": base64.b64encode(data).decode(),
                                                           "signature": base64.b64encode(self.key.sign(data)).decode()}))
        updated, public, _ = self.publish(self.source(no_images, metadata_only=True, revision=1), current)
        self.assertEqual(updated["cover"], old["cover"])
        self.assertEqual(updated["previews"], old["previews"])
        self.assertEqual(len(updated["images"]), 3)
        for image in updated["images"]:
            data = (public / image["name"]).read_bytes()
            self.assertEqual(image["sourceName"], image["name"])
            self.assertEqual(image["sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(image["bytes"], len(data))
            self.assertEqual(image["partId"], "")
        self.assertEqual(updated["files"][0]["partId"], "")

    def test_review_handoff_cannot_change_readme_after_inspection(self):
        review, evidence, report = self.review(self.source(tree))
        report["submission"]["metadata"]["readme"] = "未在原始投稿中出现的说明"
        (review / "review.json").write_bytes(encoded(report))
        with self.assertRaisesRegex(ValueError, "发布交接不符"):
            prepare(review, evidence, self.empty, self.root / "tampered", self.key, self.allowed)
        self.assertFalse((self.root / "tampered" / "prepared.json").exists())

    def test_new_work_without_images_keeps_empty_gallery(self):
        work, _, _ = self.publish(self.source(no_images))
        self.assertEqual(work["images"], [])
        self.assertEqual(work["cover"], "")
        self.assertEqual(work["previews"], [])

    def test_schema1_without_stable_ids_remains_inspectable(self):
        def legacy(meta, entries):
            meta.pop("workId")
            meta.pop("submissionId")
        review, evidence, report = self.review(self.source(legacy))
        submission = report["submission"]
        self.assertIsNone(submission["workId"])
        self.assertEqual(submission["schema"], 1)
        self.assertEqual(submission["metadata"]["readme"], "")
        self.assertEqual(submission["metadata"]["parts"], [])
        self.assertTrue(all(file["partId"] == "" for file in submission["files"] + submission["images"]))
        with self.assertRaisesRegex(ValueError, "缺少稳定编号"):
            prepare(review, evidence, self.empty, self.root / "old-rejected", self.key, self.allowed)

    def test_local_cli_inspect_prepare_and_check_base(self):
        def change(meta, entries):
            tree(meta, entries)
            gallery(meta, entries)
        source = self.source(change)
        index = self.root / "index.json"
        index.write_bytes(encoded(sorted(self.allowed)))
        key = self.root / "fixture-key.txt"
        key.write_bytes(base64.b64encode(self.key.private_bytes_raw()))
        tool = Path(__file__).resolve().parents[2] / "workshop-service" / "tools" / "local-review.py"
        review = self.root / "cli-review"
        output = self.root / "cli-prepared"
        def run(*args):
            result = subprocess.run([sys.executable, "-B", str(tool), *map(str, args)],
                                    capture_output=True, text=True, encoding="utf-8", timeout=30,
                                    env={**os.environ, "PYTHONIOENCODING": "utf-8"})
            self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout
        run("inspect", source, "--index", index, "--output", review)
        evidence = review / "evidence-template.json"
        proof = json.loads(evidence.read_bytes())
        proof.update(scanResult="fixture", gameVersion="fixture", testEvidence="synthetic only",
                     reviewNote="test", authorVerification="fixture controlled by test")
        evidence.write_bytes(encoded(proof))
        message = run("prepare", "--review", review, "--evidence", evidence, "--catalog", self.empty,
                      "--output", output, "--key", key, "--index", index)
        self.assertIn("尚未发布", message)
        run("check-base", "--prepared", output, "--catalog", self.empty)
        work = catalog(output / "workshop", self.key)[0]
        self.assertEqual(work["readme"], README)
        self.assertEqual(work["parts"], PARTS)
        self.assertEqual(len(work["images"]), 3)

    def test_shareable_cross_language_fixture_verifies_with_public_key_only(self):
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        from generate_publication_fixture import generate_fixture
        output = self.root / "shareable"
        fixture = generate_fixture(output, Path(os.environ["APMM_WORK_DIR"]))
        self.assertEqual(json.loads((output / "fixture.json").read_bytes()), fixture)
        self.assertEqual({path.name for path in output.iterdir()},
                         {"public", "fixture.json", "source-submission.zip"})
        public_key = Ed25519PublicKey.from_public_bytes(base64.b64decode(fixture["publicKey"], validate=True))
        payload = (output / fixture["catalogPath"]).read_bytes()
        signature = (output / fixture["signaturePath"]).read_bytes()
        self.assertEqual(len(signature), 64)
        public_key.verify(signature, payload)
        envelope = json.loads((output / fixture["manifestV2Path"]).read_bytes())
        self.assertEqual(base64.b64decode(envelope["payload"]), payload)
        self.assertEqual(base64.b64decode(envelope["signature"]), signature)
        public = output / fixture["publicPath"]
        public_key.verify((public / "manifest.sig").read_bytes(), (public / "manifest.json").read_bytes())
        work = json.loads(payload)["works"][0]
        self.assertEqual((work["id"], work["submissionId"]), (fixture["workId"], fixture["submissionId"]))
        self.assertEqual(work["readme"], README)
        self.assertEqual(work["parts"], PARTS)
        self.assertEqual([file["partId"] for file in work["files"]], ["child", "leaf", ""])
        self.assertEqual((len(work["files"]), len(work["images"])), (3, 3))
        self.assertEqual(len(json.loads((public / "manifest.json").read_bytes())["works"]), 1)
        with zipfile.ZipFile(output / fixture["sourceSubmissionPath"]) as source:
            submission = Submission.model_validate_json(source.read("submission.json"))
            self.assertEqual(submission.workId, work["id"])
            self.assertEqual(submission.metadata.readme, work["readme"])
            with zipfile.ZipFile(public / work["archive"]) as content:
                for file in work["files"]:
                    data = content.read(file["name"])
                    self.assertEqual(hashlib.sha256(data).hexdigest(), file["sha256"])
                    self.assertEqual(len(data), file["bytes"])
                    self.assertEqual(data, source.read(file["name"]))
            for original, image in zip(submission.images, work["images"]):
                data = (public / image["name"]).read_bytes()
                self.assertEqual(data, source.read(original.name))
                self.assertEqual(image["sha256"], hashlib.sha256(data).hexdigest())
                self.assertEqual(image["bytes"], len(data))
                self.assertEqual((image["canonical"], image["partId"]), ("", ""))
        paths = {path.relative_to(output).as_posix() for path in output.rglob("*") if path.is_file()}
        self.assertEqual(paths, set(fixture["files"]) | {"fixture.json"})
        expected_public = {"manifest-v2.json", "manifest.json", "manifest.sig", "catalog.json", "catalog.sig",
                           work["archive"], *(image["name"] for image in work["images"])}
        expected_public.update(entry["archive"] for entry in json.loads((public / "manifest.json").read_bytes())["works"])
        self.assertEqual({path.name for path in public.iterdir()}, expected_public)
        self.assertNotIn("private", json.dumps(fixture).lower())
        for relative, sha in fixture["files"].items():
            self.assertEqual(digest(output / relative), sha)
        with self.assertRaises(FileExistsError):
            generate_fixture(output, Path(os.environ["APMM_WORK_DIR"]))
        self.assertEqual(json.loads((output / "fixture.json").read_bytes()), fixture)
        for relative, sha in fixture["files"].items():
            self.assertEqual(digest(output / relative), sha)

    def padded(self, source, size):
        result = self.root / f"{uuid.uuid4()}.zip"
        with zipfile.ZipFile(source) as src, zipfile.ZipFile(result, "w", compression=zipfile.ZIP_DEFLATED) as dst:
            for name in src.namelist():
                data = src.read(name)
                if name == "submission.json":
                    data += b" " * (size - len(data))
                dst.writestr(name, data)
        return result

    def test_one_mib_submission_json_limit_applies_to_inspection_and_publication(self):
        source = self.source(tree)
        bounded = self.padded(source, MAX_SUBMISSION_JSON)
        work, _, _ = self.publish(bounded)
        self.assertEqual(work["readme"], README)
        oversized = self.padded(source, MAX_SUBMISSION_JSON + 1)
        with self.assertRaisesRegex(ValueError, "投稿资料超限"):
            inspect(oversized, self.root / "oversized", self.allowed)
        with self.assertRaisesRegex(ValueError, "投稿资料超限"):
            self.review(oversized)

    def test_inconsistent_retained_gallery_is_rejected_without_losing_images(self):
        _, public, _ = self.publish(self.source(gallery))
        work = catalog(public, self.key)[0]
        work["previews"] = work["previews"][:1]
        data = encoded({"schema": 2, "works": [work]})
        (public / "manifest-v2.json").write_bytes(encoded({"payload": base64.b64encode(data).decode(),
                                                          "signature": base64.b64encode(self.key.sign(data)).decode()}))
        with self.assertRaisesRegex(ValueError, "图片清单与画廊不一致"):
            self.publish(self.source(no_images, metadata_only=True, revision=1), public)


if __name__ == "__main__":
    unittest.main()
