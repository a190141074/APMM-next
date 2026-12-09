"""按发布计划回读 CNB 资产仓的公开文件，以流式方式核对大小和 SHA-256。"""
# Modified by OpenAI - 2026-12-09

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

CNB = json.loads((Path(__file__).resolve().parents[2] / "config/cnb.json").read_text("utf-8"))["update"]
PATH = re.compile(r"[a-zA-Z0-9_+][a-zA-Z0-9._+-]*(?:/[a-zA-Z0-9_+][a-zA-Z0-9._+-]*)*")
CHUNK = 1024 * 1024


def planned_files(plan, stage_number):
    """在联网前核对计划渠道、阶段及所有选中文件的元数据。"""
    cnb = plan["cnb"]
    if cnb["repository"] != CNB["ownerRepo"] or cnb["branch"] != "main":
        raise ValueError("发布计划不属于指定 CNB 资产仓的 main。")
    stages = cnb["stages"]
    if not isinstance(stages, list) or not stages or stage_number is not None and not 1 <= stage_number <= len(stages):
        raise ValueError("阶段编号超出发布计划范围。")
    files = {}
    for record in plan["files"]:
        if record["channel"] != "cnb":
            continue
        path = record["path"]
        if (not PATH.fullmatch(path) or path in files or type(record["bytes"]) is not int
                or record["bytes"] <= 0 or not re.fullmatch(r"[a-f0-9]{64}", record["sha256"])):
            raise ValueError("CNB 文件清单存在无效路径、大小或摘要，或有重复文件。")
        files[path] = record
    all_paths = set()
    for stage in stages:
        paths = stage["files"]
        if not isinstance(paths, list) or not paths or not all(isinstance(path, str) for path in paths):
            raise ValueError("CNB 阶段文件清单无效。")
        all_paths.update(paths)
    if all_paths != files.keys():
        raise ValueError("CNB 阶段未完整覆盖发布文件，不能遗漏最终更新清单。")
    manifests = plan.get("manifestsLast", [])
    if not isinstance(manifests, list) or not all(isinstance(path, str) and path in files for path in manifests):
        raise ValueError("最终清单缺少对应的 CNB 发布文件记录。")
    selected = stages if stage_number is None else [stages[stage_number - 1]]
    paths = dict.fromkeys(path for stage in selected for path in stage["files"])
    if not paths or not paths.keys() <= files.keys():
        raise ValueError("CNB 阶段缺少对应的文件记录。")
    return (files[path] for path in paths)


def verify(record):
    """只访问配置中的公开入口；按实际回读的字节核对长度和摘要。"""
    url = CNB["rawPrefix"] + quote(record["path"], safe="/")
    digest = hashlib.sha256()
    size = 0
    with urlopen(url, timeout=30) as response:
        while block := response.read(CHUNK):
            size += len(block)
            if size > record["bytes"]:
                raise ValueError("回读大小超过发布计划。")
            digest.update(block)
    if size != record["bytes"] or digest.hexdigest() != record["sha256"]:
        raise ValueError("回读大小或 SHA-256 与发布计划不符。")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--plan", required=True, type=Path, help="本轮审查过的 publication-plan.json")
    cli.add_argument("--stage", type=int, help="从 1 开始的阶段编号，省略时验证全部阶段")
    cli.add_argument("--report", type=Path, help="显式指定新的 JSON 证据路径；不覆盖已有文件，无默认输出目录")
    args = cli.parse_args()
    report = {
        "schemaVersion": 1, "channel": "cnb", "version": None,
        "scope": "all" if args.stage is None else "stage", "stage": args.stage,
        "plan": str(args.plan.resolve()), "planSha256": None,
        "selected": [], "completed": [], "failed": [], "status": "running",
    }
    stream = None
    try:
        # 独占创建先于联网，旧证据或同名符号链接不能被后续回读覆盖。
        if args.report is not None:
            stream = args.report.open("x", encoding="utf-8", newline="\n")
    except OSError as error:
        print(f"无法创建新的核验报告：{error}", file=sys.stderr)
        return 1

    def save_report():
        """只更新本次独占创建的证据，逐项保留已核验事实以便续接。"""
        if stream is not None:
            stream.seek(0)
            json.dump(report, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.truncate()
            stream.flush()

    current_path = None
    try:
        try:
            payload = args.plan.read_bytes()
            report["planSha256"] = hashlib.sha256(payload).hexdigest()
            plan = json.loads(payload.decode("utf-8-sig"))
            report["version"] = plan["version"]
            if not isinstance(report["version"], str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", report["version"]):
                raise ValueError("发布计划版本号无效。")
            records = list(planned_files(plan, args.stage))
            report["selected"] = [record["path"] for record in records]
        except (OSError, KeyError, TypeError, ValueError) as error:
            report["status"] = "failed"
            report["failed"].append({"path": None, "error": str(error)})
            save_report()
            print(f"无法核对发布计划：{error}", file=sys.stderr)
            return 1
        save_report()
        for record in records:
            current_path = record["path"]
            try:
                verify(record)
            except (OSError, ValueError) as error:
                report["failed"].append({"path": current_path, "error": str(error)})
                report["status"] = "failed"
                print(f"FAILED {current_path}: {error}", file=sys.stderr)
            else:
                report["completed"].append(current_path)
                print(f"OK {current_path} ({record['bytes']} bytes; SHA-256)", flush=True)
            save_report()
        if report["failed"]:
            return 1
        report["status"] = "all_ok" if args.stage is None else "stage_ok"
        save_report()
        if args.stage is None:
            print(f"ALL_OK CNB public files={len(records)} version={report['version']}")
        else:
            print(f"STAGE_OK CNB stage={args.stage} public files={len(records)} version={report['version']}")
        return 0
    except BaseException as error:
        # 未预期异常仍传播给调用方；报告先保存失败与已有成功项，绝不伪造完成。
        report["status"] = "failed"
        report["failed"].append({"path": current_path, "error": f"{type(error).__name__}: {error}"})
        try:
            save_report()
        except OSError as report_error:
            print(f"失败证据无法完整写入：{report_error}", file=sys.stderr)
        raise
    finally:
        if stream is not None:
            stream.close()


if __name__ == "__main__":
    sys.exit(main())
