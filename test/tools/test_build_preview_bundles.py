"""验证下载预览的三代固定集合、来源校验与共享编码结果。"""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

from PIL import Image

SOURCE = Path(__file__).resolve().parents[2]
WORK = Path(os.environ.get("APMM_WORK_DIR", "B:/APMM-next-work"))
PREFIX = "https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets/-/git/raw/main/"


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


class BuildPreviewBundlesTests(unittest.TestCase):
    def setUp(self):
        WORK.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="preview-builder-", dir=WORK)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.project = self.root / "project"
        (self.project / "tools").mkdir(parents=True)
        self.tool = self.project / "tools/build-preview-bundles.py"
        shutil.copy2(SOURCE / "tools/build-preview-bundles.py", self.tool)
        write_json(self.project / "config/manifest.json", [
            {"heroId": "101", "section": "card", "canonical": "old", "previewFile": "old.webp"},
            {"heroId": "102", "section": "card", "canonical": "removed", "previewFile": "removed.webp"},
            {"heroId": "1", "section": "dice", "canonical": "new", "previewFile": "new.webp"},
        ])
        write_json(self.project / "config/preview-groups.json", [
            {"key": "heroes-cards", "sections": ["card"]},
            {"key": "dice", "sections": ["dice"]},
        ])
        self.assets = self.root / "primary"
        self.extra = self.root / "secondary"
        self.png(self.assets, "old", "card", (50, 100, 200, 255))
        self.png(self.extra, "new", "dice", (240, 60, 30, 37))
        self.legacy, self.legacy_bundles = self.historical("legacy", {"heroes": ["old"]})
        self.v4, self.v4_bundles = self.historical("v4", {"heroes-cards": ["old", "removed"]})
        self.output = self.root / "output"

    def png(self, root, name, section, color):
        (root / "outimg").mkdir(parents=True, exist_ok=True)
        target = root / "outimg" / (name + ".png")
        image = Image.new("RGBA", (7, 5), color)
        image.putpixel((0, 0), (0, 255, 0, 0))
        image.save(target)
        write_json(root / "maps" / (section + ".json"), [{"canonical": name,
                   "sha256": hashlib.sha256(target.read_bytes()).hexdigest(), "width": 7, "height": 5}])
        write_json(root / "state.json", {"accepted_version": "fixture", "accepted_catalog_fingerprint": "fingerprint"})

    def historical(self, role, groups):
        root = self.root / role
        root.mkdir()
        bundles = []
        for key, names in groups.items():
            target = root / (key + ".zip")
            with zipfile.ZipFile(target, "w") as archive:
                for name in names:
                    output = io.BytesIO()
                    Image.new("RGBA", (7, 5), (0, 0, 240, 111)).save(output, "WEBP", lossless=True)
                    archive.writestr("previews/" + name + ".webp", output.getvalue())
            raw = target.read_bytes()
            bundles.append({"key": key, "version": "4", "bundleUrl": PREFIX + target.name,
                            "files": len(names), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()})
        manifest = root / "manifest.json"
        write_json(manifest, {"schema": 2, "bundles": bundles})
        return manifest, root

    def run_tool(self, extra_args=()):
        return subprocess.run([sys.executable, "-X", "utf8", "-B", str(self.tool),
            "--assets", str(self.assets), "--assets", str(self.extra),
            "--legacy-manifest", str(self.legacy), "--legacy-bundles", str(self.legacy_bundles),
            "--v4-manifest", str(self.v4), "--v4-bundles", str(self.v4_bundles),
            "--output", str(self.output), "--version", "5", "--raw-prefix", PREFIX, "--workers", "1", *extra_args],
            capture_output=True, text=True, encoding="utf-8")

    def test_generations_keep_fixed_membership_and_reuse_one_encoded_payload(self):
        result = self.run_tool()
        self.assertEqual(result.returncode, 0, result.stderr)
        files_by_role, archive_names, contents = {}, [], {}
        for role, name in (("modern", "preview-manifest-v5.json"),
                           ("v4", "preview-manifest-v4.json"), ("legacy", "preview-manifest.json")):
            manifest = read_json(self.output / "public" / name)
            self.assertEqual(manifest["version"], "5")
            names = set()
            for bundle in manifest["bundles"]:
                filename = bundle["bundleUrl"].rsplit("/", 1)[-1]
                archive_names.append(filename)
                relative = ("bundles/preview-v5/" if role != "legacy" else "bundles/") + filename
                with zipfile.ZipFile(self.output / "public" / relative) as archive:
                    self.assertEqual(len(archive.namelist()), bundle["files"])
                    for member in archive.namelist():
                        names.add(member)
                        data = archive.read(member)
                        if member in contents:
                            self.assertEqual(data, contents[member])
                        contents[member] = data
            files_by_role[role] = names
        self.assertEqual(files_by_role, {"modern": {"previews/old.webp", "previews/removed.webp", "previews/new.webp"},
                                        "v4": {"previews/old.webp", "previews/removed.webp"},
                                        "legacy": {"previews/old.webp"}})
        self.assertEqual(len(set(archive_names)), len(archive_names))
        with Image.open(io.BytesIO(contents["previews/new.webp"])) as preview, Image.open(self.extra / "outimg/new.png") as original:
            self.assertEqual(preview.size, (7, 5))
            self.assertEqual(preview.convert("RGBA").getchannel("A").tobytes(), original.getchannel("A").tobytes())
        report = read_json(self.output / "preview-build.json")
        self.assertEqual(report["total"], 3)
        self.assertEqual(report["official"], 2)
        self.assertEqual(report["retainedLegacy"], ["removed.webp"])
        sources = {row["name"]: row for row in report["records"]}
        self.assertEqual(sources["new.webp"]["sourcePath"], str((self.extra / "outimg/new.png").resolve()))
        self.assertNotIn(str(self.root), (self.output / "public/preview-manifest-v5.json").read_text())
        with zipfile.ZipFile(self.v4_bundles / "heroes-cards.zip") as archive:
            self.assertEqual(contents["previews/removed.webp"], archive.read("previews/removed.webp"))

    def test_corrupt_additional_png_is_rejected_instead_of_becoming_a_published_preview(self):
        (self.extra / "outimg/new.png").write_bytes(b"corrupt")
        result = self.run_tool()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("原图摘要不符", result.stderr)
        self.assertFalse((self.output / "public/preview-manifest-v5.json").exists())

    def test_published_baseline_adds_missing_previews_without_changing_fixed_legacy_groups(self):
        baseline, bundles = self.historical("current", {"heroes-cards": ["old", "removed"], "dice": ["new"]})
        (self.extra / "maps/dice.json").unlink()
        result = self.run_tool(["--baseline-manifest", str(baseline), "--baseline-bundles", str(bundles)])
        self.assertEqual(result.returncode, 0, result.stderr)
        report = read_json(self.output / "preview-build.json")
        self.assertEqual(report["official"], 1)
        self.assertEqual(set(report["retainedPublished"]), {"new.webp", "removed.webp"})
        self.assertEqual(sum(row["files"] for row in read_json(self.output / "public/preview-manifest.json")["bundles"]), 1)
        with zipfile.ZipFile(bundles / "dice.zip") as archive:
            self.assertEqual((self.output / "encoded/new.webp").read_bytes(), archive.read("previews/new.webp"))

    def test_historical_bundle_sha_mismatch_is_rejected_before_output_creation(self):
        (self.v4_bundles / "heroes-cards.zip").write_bytes(b"changed historical bundle")
        result = self.run_tool()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("旧包摘要不符", result.stderr)
        self.assertFalse(self.output.exists())

    def test_conflicting_original_sources_are_rejected_instead_of_picking_one_silently(self):
        self.png(self.extra, "old", "card", (200, 0, 0, 255))
        result = self.run_tool()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("多份原图来源存在冲突", result.stderr)
        self.assertFalse(self.output.exists())

    def test_real_build_output_can_be_prepared_as_three_generation_release(self):
        result = self.run_tool()
        self.assertEqual(result.returncode, 0, result.stderr)
        repo = self.root / "cnb"
        repo.mkdir()
        subprocess.run(["git", "init", "-q", "--", str(repo)], check=True)
        reports = self.root / "reports"
        result = subprocess.run([sys.executable, "-X", "utf8", "-B",
            str(SOURCE / "tools/prepare-release-assets.py"), "--assets-repo", str(repo),
            "--previews-only", "--previews", str(self.output / "public"),
            "--github-dir", str(self.root / "github")], cwd=SOURCE,
            env={**os.environ, "APMM_REPORT_DIR": str(reports)},
            capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        plan = read_json(reports / "publication-plan.json")
        self.assertEqual(plan["manifestsLast"], ["preview-manifest-v5.json",
                                                   "preview-manifest-v4.json", "preview-manifest.json"])
        self.assertEqual(len(plan["github"]["previews"]["attachments"]), 8)


if __name__ == "__main__":
    unittest.main(verbosity=2)
