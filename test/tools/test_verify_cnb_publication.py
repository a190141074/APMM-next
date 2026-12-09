"""验证 CNB 公网回读的阶段边界、失败证据和报告隔离；网络全部由内存应答代替。"""
# Modified by OpenAI - 2026-12-09

from contextlib import redirect_stderr, redirect_stdout
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2]
WORK = Path(os.environ.get("APMM_WORK_DIR", "B:/APMM-next-work"))
SPEC = importlib.util.spec_from_file_location(
    "verify_cnb_publication", SOURCE / "test/acceptance/verify-cnb-publication.py"
)
TOOL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TOOL)


class VerifyCnbPublicationTests(unittest.TestCase):
    def setUp(self):
        root = WORK / "publication-verification-tests"
        root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="verify-cnb-", dir=root)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.plan_path = self.root / "publication-plan.json"
        self.report = self.root / "public-readback.json"
        self.payloads = {
            "releases/0.4.25/package.zip": b"reviewed package",
            "preview-manifest.json": b'{"version":"preview-v9"}',
            "update-manifest-v2.json": b'{"version":"0.4.25"}',
        }
        self.plan = {
            "version": "0.4.25", "remoteApplied": False,
            "files": [
                {"channel": "cnb", "path": path, "bytes": len(data),
                 "sha256": hashlib.sha256(data).hexdigest()}
                for path, data in self.payloads.items()
            ],
            "manifestsLast": ["preview-manifest.json", "update-manifest-v2.json"],
            "cnb": {
                "repository": TOOL.CNB["ownerRepo"], "branch": "main",
                "stages": [{"files": [path]} for path in self.payloads],
            },
        }
        self.save_plan()

    def save_plan(self):
        self.plan_path.write_text(json.dumps(self.plan), encoding="utf-8")

    def read_report(self):
        return json.loads(self.report.read_text(encoding="utf-8"))

    def response(self, url, timeout):
        self.assertEqual(timeout, 30)
        path = url.removeprefix(TOOL.CNB["rawPrefix"])
        if path not in self.payloads:
            raise OSError("HTTP 404")
        return io.BytesIO(self.payloads[path])

    def run_tool(self, *args):
        output, errors = io.StringIO(), io.StringIO()
        with patch.object(sys, "argv", [str(SPEC.origin), "--plan", str(self.plan_path), *args]), \
                patch.object(TOOL, "urlopen", side_effect=self.response) as request, \
                redirect_stdout(output), redirect_stderr(errors):
            try:
                status = TOOL.main()
            except SystemExit as error:
                status = error.code
        return status, output.getvalue(), errors.getvalue(), request

    def test_stage_success_is_not_whole_publication_success(self):
        status, output, _, request = self.run_tool("--stage", "1")
        self.assertEqual(status, 0)
        self.assertIn("STAGE_OK", output)
        self.assertNotIn("ALL_OK", output)
        self.assertEqual(request.call_count, 1)

    def test_stage_report_names_actual_plan_version_and_scope(self):
        status, output, _, _ = self.run_tool("--stage", "1", "--report", str(self.report))
        self.assertEqual(status, 0)
        report = self.read_report()
        self.assertEqual(report["version"], "0.4.25")
        self.assertEqual(report["scope"], "stage")
        self.assertEqual(report["status"], "stage_ok")
        self.assertEqual(report["selected"], [next(iter(self.payloads))])
        self.assertEqual(report["completed"], report["selected"])
        self.assertEqual(report["failed"], [])
        self.assertNotIn("ALL_OK", output)

    def test_all_success_requires_final_update_manifest(self):
        status, output, _, _ = self.run_tool("--report", str(self.report))
        self.assertEqual(status, 0)
        self.assertIn("ALL_OK", output)
        report = self.read_report()
        self.assertEqual(report["scope"], "all")
        self.assertEqual(report["status"], "all_ok")
        self.assertEqual(set(report["completed"]), set(self.payloads))

    def test_missing_or_stale_final_manifest_fails_with_resumable_report(self):
        for stale in (None, b'{"version":"0.4.11"}'):
            with self.subTest(stale=stale):
                report_path = self.root / ("missing.json" if stale is None else "stale.json")
                if stale is None:
                    self.payloads.pop("update-manifest-v2.json", None)
                else:
                    self.payloads["update-manifest-v2.json"] = stale
                status, output, _, _ = self.run_tool("--report", str(report_path))
                self.assertEqual(status, 1)
                self.assertNotIn("ALL_OK", output)
                report = json.loads(report_path.read_text(encoding="utf-8"))
                self.assertEqual(report["status"], "failed")
                self.assertEqual(report["failed"][0]["path"], "update-manifest-v2.json")
                self.assertEqual(len(report["completed"]), 2)

    def test_failed_middle_file_keeps_successes_before_and_after_it(self):
        self.payloads["preview-manifest.json"] = b"old preview"
        status, output, _, request = self.run_tool("--report", str(self.report))
        self.assertEqual(status, 1)
        self.assertEqual(request.call_count, 3)
        report = self.read_report()
        self.assertEqual(report["completed"], ["releases/0.4.25/package.zip", "update-manifest-v2.json"])
        self.assertEqual(report["status"], "failed")
        self.assertNotIn("ALL_OK", output)

    def test_invalid_stage_rejects_before_network_and_records_failure(self):
        for stage in ("0", "-1", "4"):
            with self.subTest(stage=stage):
                report_path = self.root / f"invalid-stage-{stage}.json"
                status, output, _, request = self.run_tool("--stage", stage, "--report", str(report_path))
                self.assertEqual(status, 1)
                request.assert_not_called()
                self.assertNotIn("ALL_OK", output)
                self.assertEqual(json.loads(report_path.read_text(encoding="utf-8"))["status"], "failed")

    def test_all_scope_rejects_plan_that_omits_final_manifest_stage(self):
        self.plan["cnb"]["stages"].pop()
        self.save_plan()
        status, output, _, request = self.run_tool("--report", str(self.report))
        self.assertEqual(status, 1)
        request.assert_not_called()
        self.assertNotIn("ALL_OK", output)

    def test_report_never_overwrites_existing_evidence(self):
        original = b"previous immutable evidence"
        self.report.write_bytes(original)
        status, _, _, request = self.run_tool("--report", str(self.report))
        self.assertNotEqual(status, 0)
        request.assert_not_called()
        self.assertEqual(self.report.read_bytes(), original)

    def test_unexpected_exception_propagates_after_recording_successes(self):
        calls = 0
        response = self.response

        def unexpected(url, timeout):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("unexpected readback failure")
            return response(url, timeout)

        self.response = unexpected
        with self.assertRaisesRegex(RuntimeError, "unexpected readback failure"):
            self.run_tool("--report", str(self.report))
        report = self.read_report()
        self.assertEqual(report["status"], "failed")
        self.assertEqual(report["completed"], ["releases/0.4.25/package.zip"])
        self.assertIn("RuntimeError", report["failed"][0]["error"])

    def test_invalid_cli_stage_never_calls_network_or_creates_report(self):
        status, _, _, request = self.run_tool("--stage", "not-a-number", "--report", str(self.report))
        self.assertEqual(status, 2)
        request.assert_not_called()
        self.assertFalse(self.report.exists())


if __name__ == "__main__":
    unittest.main()
