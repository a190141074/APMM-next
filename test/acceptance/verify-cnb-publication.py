"""按发布计划回读 CNB 资产仓的公开文件，以流式方式核对大小和 SHA-256。"""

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
    if not stages or stage_number is not None and not 1 <= stage_number <= len(stages):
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
    args = cli.parse_args()
    try:
        records = list(planned_files(json.loads(args.plan.read_text("utf-8")), args.stage))
    except (OSError, KeyError, TypeError, ValueError) as error:
        print(f"无法核对发布计划：{error}", file=sys.stderr)
        return 1
    for record in records:
        try:
            verify(record)
        except (OSError, ValueError) as error:
            print(f"FAILED {record['path']}: {error}", file=sys.stderr)
            return 1
        print(f"OK {record['path']} ({record['bytes']} bytes; SHA-256)", flush=True)
    print(f"ALL_OK CNB public files={len(records)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
