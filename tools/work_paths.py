"""统一本地验收输出目录，避免生成报告进入公开源码。"""
import os
from pathlib import Path


def outside_source(value: str | Path) -> Path:
    """解析源码外的工作路径，防止验收输出覆盖源码。"""
    root = Path(__file__).resolve().parents[1]
    directory = Path(value).resolve()
    if directory == root or root in directory.parents:
        raise ValueError("验收输出必须保存到源码目录之外。")
    return directory


def report_dir() -> Path:
    """返回源码之外的报告目录；调用者可以按本轮任务显式指定。"""
    root = Path(__file__).resolve().parents[1]
    version = (root / "VERSION").read_text(encoding="utf-8").strip()
    work = Path(os.environ.get("APMM_WORK_DIR", "B:/APMM-next-work"))
    directory = outside_source(os.environ.get("APMM_REPORT_DIR", work / "reports" / version))
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def build_report() -> Path:
    return Path(os.environ.get("APMM_BUILD_REPORT", report_dir() / "portable-build.json"))


def distributions_report() -> Path:
    return Path(os.environ.get("APMM_DISTRIBUTIONS_REPORT", report_dir() / "distributions.json"))


def plugin_build_report() -> Path:
    """读取独立资产插件的报告路径，使用插件版本而非桌面版本。"""
    if os.environ.get("APMM_PLUGIN_BUILD_REPORT"):
        return outside_source(os.environ["APMM_PLUGIN_BUILD_REPORT"])
    version_file = Path(__file__).resolve().parents[2] / "APMM-plugin-asset-tool/VERSION"
    version = version_file.read_text(encoding="utf-8").strip() if version_file.is_file() else "0.1.0"
    work = Path(os.environ.get("APMM_WORK_DIR", "B:/APMM-next-work"))
    return outside_source(work / "reports/asset-tool" / version / "plugin-build.json")
