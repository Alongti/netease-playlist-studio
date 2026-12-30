# -*- coding: utf-8 -*-
"""studio-core CLI 的端到端测试（使用本机 Python 直接运行源码）。"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CORE = os.path.join(ROOT, "python", "studio_core.py")


def run_core(*args):
    return subprocess.run(
        [sys.executable, CORE, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )


class StudioCoreTest(unittest.TestCase):
    def test_version(self):
        r = run_core("version")
        self.assertEqual(r.returncode, 0, r.stderr)
        data = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertEqual(data["name"], "studio-core")
        self.assertTrue(data["version"])

    def test_style_report_generates_html_md(self):
        raw = {
            "uid": 1,
            "plMap": {"100": {"name": "测试歌单", "ids": [1, 2], "trackCount": 2}},
            "songs": {
                "1": {"id": 1, "name": "晴天", "artists": ["周杰伦"], "album": "叶惠美", "pl": ["测试歌单"]},
                "2": {"id": 2, "name": "普通朋友", "artists": ["陶喆"], "album": "I'm OK", "pl": ["测试歌单"]},
            },
        }
        with tempfile.TemporaryDirectory() as tmp:
            raw_path = os.path.join(tmp, "raw.json")
            out_dir = os.path.join(tmp, "out")
            with open(raw_path, "w", encoding="utf-8") as f:
                json.dump(raw, f, ensure_ascii=False)
            r = run_core("style-report", "--raw", raw_path, "--out", out_dir)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(os.path.exists(os.path.join(out_dir, "歌单风格分组.html")))
            md_path = os.path.join(out_dir, "歌单风格分组.md")
            self.assertTrue(os.path.exists(md_path))
            with open(md_path, encoding="utf-8") as f:
                md = f.read()
            self.assertIn("共 2 首", md)
            self.assertIn("晴天", md)
            summary_line = [l for l in r.stdout.splitlines() if l.startswith("__STUDIO_SUMMARY__")]
            self.assertEqual(len(summary_line), 1)
            summary = json.loads(summary_line[0][len("__STUDIO_SUMMARY__"):])
            self.assertEqual(summary["total"], 2)
            self.assertEqual(sum(g["count"] for g in summary["groups"]), 2)
            self.assertTrue(os.path.exists(os.path.join(out_dir, "_state", "grouped.json")))

    def test_unknown_command_fails(self):
        r = run_core("nope")
        self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()