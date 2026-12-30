#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""NeteasePlaylistStudio 的本地计算核心（只用 Python 标准库）。

子命令：
  refactor     解析歌单并按规则重构（语种/年代/去重），产出 report.md / analysis.csv / restructured_plan.json
  style-report 读取 raw.json，按曲风分组并产出 歌单风格分组.html / .md
  sequence     按 BPM / 曲风 / 情绪能量 / 语种 / 年代为歌单求解自然衔接顺序，产出衔接报告与方案
  version      打印版本号

Electron 主进程通过子进程调用本程序（打包后为 studio-core.exe）。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys

VERSION = "1.2.0"

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def res_dir() -> str:
    """PyInstaller onefile 解包目录，或源码目录。"""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return sys._MEIPASS  # type: ignore[attr-defined]
    return os.path.dirname(os.path.abspath(__file__))


def cmd_version(_argv: list[str]) -> int:
    print(json.dumps({"name": "studio-core", "version": VERSION}))
    return 0


def cmd_refactor(argv: list[str]) -> int:
    import refactor  # noqa: WPS433 (同目录模块)

    old_argv = sys.argv
    try:
        sys.argv = ["studio-core refactor", *argv]
        return int(refactor.main() or 0)
    finally:
        sys.argv = old_argv


def cmd_style_report(argv: list[str]) -> int:
    import runpy

    ap = argparse.ArgumentParser(prog="studio-core style-report")
    ap.add_argument("--raw", required=True, help="extract 生成的 raw.json 路径")
    ap.add_argument("--out", required=True, help="输出目录")
    args = ap.parse_args(argv)

    raw_path = os.path.abspath(args.raw)
    out_dir = os.path.abspath(args.out)
    if not os.path.exists(raw_path):
        print(f"raw.json 不存在: {raw_path}", file=sys.stderr)
        return 2
    state_dir = os.path.join(out_dir, "_state")
    os.makedirs(state_dir, exist_ok=True)
    shutil.copyfile(raw_path, os.path.join(state_dir, "raw.json"))
    grouped_path = os.path.join(state_dir, "grouped.json")

    ref_dir = os.path.join(res_dir(), "references")
    classify_py = os.path.join(ref_dir, "classify.py")
    report_py = os.path.join(ref_dir, "generate_report.py")

    old_argv = sys.argv
    try:
        sys.argv = ["classify.py", os.path.join(state_dir, "raw.json"), grouped_path]
        runpy.run_path(classify_py, run_name="__main__")
        sys.argv = ["generate_report.py", state_dir, out_dir]
        runpy.run_path(report_py, run_name="__main__")
    finally:
        sys.argv = old_argv

    with open(os.path.join(state_dir, "raw.json"), "r", encoding="utf-8") as f:
        raw = json.load(f)
    with open(grouped_path, "r", encoding="utf-8") as f:
        grouped = json.load(f)
    summary = {
        "uid": raw.get("uid"),
        "total": len(raw.get("songs") or {}),
        "playlists": len(raw.get("plMap") or {}),
        "groups": [{"category": k, "count": len(v)} for k, v in grouped.items()],
    }
    print("__STUDIO_SUMMARY__" + json.dumps(summary, ensure_ascii=False))
    return 0


def cmd_sequence(argv: list[str]) -> int:
    import sequence  # noqa: WPS433 (同目录模块)

    return int(sequence.main(argv) or 0)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    cmd, rest = args[0], args[1:]
    if cmd == "version":
        return cmd_version(rest)
    if cmd == "refactor":
        return cmd_refactor(rest)
    if cmd == "style-report":
        return cmd_style_report(rest)
    if cmd == "sequence":
        return cmd_sequence(rest)
    print(f"未知子命令: {cmd}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
