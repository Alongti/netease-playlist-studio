# -*- coding: utf-8 -*-
"""sequence 子命令与衔接算法单元测试。"""
import csv
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY_DIR = os.path.join(ROOT, "python")
CORE = os.path.join(PY_DIR, "studio_core.py")
if PY_DIR not in sys.path:
    sys.path.insert(0, PY_DIR)

import sequence as S  # noqa: E402


def sample_tracks():
    return [
        {"id": 1, "name": "慢民谣A", "artists": ["甲"], "genres": ["民谣"], "tags": ["安静", "治愈"], "languages": ["国语"], "bpm": 70, "energy": 0.3, "valence": 0.62, "mood": "治愈", "year": 2015},
        {"id": 2, "name": "快电子B", "artists": ["乙"], "genres": ["电子-EDM"], "tags": ["运动", "兴奋"], "languages": ["英语"], "bpm": 128, "energy": 0.85, "valence": 0.7, "mood": "热烈", "year": 2020},
        {"id": 3, "name": "慢民谣C", "artists": ["丙"], "genres": ["民谣"], "tags": ["安静", "治愈"], "languages": ["国语"], "bpm": 72, "energy": 0.3, "valence": 0.6, "mood": "治愈", "year": 2013},
        {"id": 4, "name": "快电子D", "artists": ["丁"], "genres": ["电子-EDM"], "tags": ["运动", "派对"], "languages": ["英语"], "bpm": 125, "energy": 0.82, "valence": 0.75, "mood": "热烈", "year": 2019},
        {"id": 5, "name": "中速流行E", "artists": ["戊"], "genres": ["流行-华语流行"], "tags": ["浪漫"], "languages": ["国语"], "bpm": 100, "energy": 0.58, "valence": 0.66, "mood": "热烈", "year": 2018},
    ]


class PairDistanceTest(unittest.TestCase):
    def test_similar_pair_is_closer_than_cross_pair(self):
        tracks = [S._prepare(t) for t in sample_tracks()]
        a, c, b = tracks[0], tracks[2], tracks[1]
        self.assertLess(S.pair_distance(a, c), S.pair_distance(a, b))
        self.assertLess(S.pair_distance(b, tracks[3]), S.pair_distance(a, b))

    def test_half_tempo_counts_as_match(self):
        slow = S._prepare({"id": 1, "bpm": 90, "energy": 0.5, "valence": 0.5})
        double = S._prepare({"id": 2, "bpm": 180, "energy": 0.5, "valence": 0.5})
        near = S._prepare({"id": 3, "bpm": 95, "energy": 0.5, "valence": 0.5})
        self.assertLess(S.pair_distance(slow, double), S.pair_distance(slow, near))


class OrderTracksTest(unittest.TestCase):
    def test_smooth_puts_similar_songs_together(self):
        tracks = [S._prepare(t) for t in sample_tracks()]
        order, _ = S.order_tracks(tracks, "smooth")
        pos = {tracks[i]["id"]: p for p, i in enumerate(order)}
        self.assertEqual(abs(pos[1] - pos[3]), 1, "两首慢民谣应相邻")
        self.assertEqual(abs(pos[2] - pos[4]), 1, "两首快电子应相邻")

    def test_smooth_beats_original_cost(self):
        tracks = [S._prepare(t) for t in sample_tracks()]
        W = S.build_matrix(tracks)
        order, _ = S.order_tracks(tracks, "smooth")
        self.assertLessEqual(S._path_cost(order, W), S._path_cost([0, 1, 2, 3, 4], W) + 1e-9)

    def test_arc_modes_start_low_end_high(self):
        tracks = [S._prepare(t) for t in sample_tracks()]
        for mode in ("build", "wave", "bpm-up"):
            plan = S.build_plan({"config": {"mode": mode}, "tracks": sample_tracks()})
            self.assertEqual(plan["tracks"][0]["energy"], min(t["energy"] for t in tracks), mode)
            self.assertEqual(plan["tracks"][-1]["energy"], max(t["energy"] for t in tracks), mode)
        wind = S.build_plan({"config": {"mode": "wind"}, "tracks": sample_tracks()})
        self.assertEqual(wind["tracks"][0]["energy"], max(t["energy"] for t in tracks))
        self.assertEqual(wind["tracks"][-1]["energy"], min(t["energy"] for t in tracks))

    def test_build_ends_at_highest_energy_on_large_list(self):
        tracks = []
        moods = ["治愈", "静谧", "热烈", "力量"]
        for i in range(24):
            energy = round(0.2 + 0.7 * ((i * 7) % 24) / 23.0, 2)
            tracks.append({
                "id": i + 1, "name": "歌%d" % (i + 1), "artists": ["歌手"], "genres": ["流行"],
                "tags": ["治愈" if energy < 0.5 else "兴奋"], "languages": ["国语"],
                "bpm": 70 + (i * 13) % 80, "energy": energy, "valence": 0.55,
                "mood": moods[i % 4], "year": 2000 + i,
            })
        es = [t["energy"] for t in tracks]
        build = S.build_plan({"config": {"mode": "build"}, "tracks": tracks})["tracks"]
        self.assertEqual(build[0]["energy"], min(es))
        self.assertEqual(build[-1]["energy"], max(es), "渐进升温应结束在全曲库能量最高的歌")
        half = len(build) // 2
        self.assertLess(sum(t["energy"] for t in build[:half]) / half, sum(t["energy"] for t in build[half:]) / (len(build) - half))
        last4 = sorted(t["energy"] for t in build[-4:])
        self.assertGreaterEqual(last4[0], sorted(es)[-4], "升温结尾应停留在能量最高的一档，不能回落")
        wind = S.build_plan({"config": {"mode": "wind"}, "tracks": tracks})["tracks"]
        self.assertEqual(wind[0]["energy"], max(es))
        self.assertEqual(wind[-1]["energy"], min(es))
        wave = S.build_plan({"config": {"mode": "wave"}, "tracks": tracks})["tracks"]
        self.assertEqual(wave[0]["energy"], min(es))
        self.assertEqual(wave[-1]["energy"], max(es))

    def test_loop_has_closing_high_score(self):
        plan = S.build_plan({"config": {"mode": "loop"}, "tracks": sample_tracks()})
        self.assertIsNotNone(plan["closing"])
        self.assertGreaterEqual(plan["closing"]["score"], 80)
        self.assertEqual(sorted(plan["order_ids"]), [1, 2, 3, 4, 5])

    def test_every_mode_keeps_all_tracks(self):
        for mode in S.MODE_LABELS:
            plan = S.build_plan({"config": {"mode": mode}, "tracks": sample_tracks()})
            self.assertEqual(sorted(plan["order_ids"]), [1, 2, 3, 4, 5], mode)
            for t in plan["tracks"]:
                self.assertIn("score_to_prev", t)
                self.assertIn(t["mood"], ["热烈", "力量", "治愈", "静谧"])
                self.assertFalse(any(k.startswith("_") for k in t))


class BuildPlanOutputTest(unittest.TestCase):
    def test_writes_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            plan = S.build_plan({"source": {"name": "测试歌单", "id": 1}, "config": {"mode": "smooth"}, "tracks": sample_tracks()}, tmp)
            files = sorted(os.listdir(tmp))
            self.assertEqual(files, ["sequence.csv", "sequence_plan.json", "sequence_report.md"])
            with open(os.path.join(tmp, "sequence_plan.json"), encoding="utf-8") as f:
                loaded = json.load(f)
            self.assertEqual(loaded["order_ids"], plan["order_ids"])
            with open(os.path.join(tmp, "sequence.csv"), encoding="utf-8-sig") as f:
                rows = list(csv.reader(f))
            self.assertEqual(rows[0][0], "序号")
            self.assertEqual(len(rows), 6)
            with open(os.path.join(tmp, "sequence_report.md"), encoding="utf-8") as f:
                md = f.read()
            self.assertIn("测试歌单", md)
            self.assertIn("衔接度", md)

    def test_bad_mode_or_empty_raises(self):
        with self.assertRaises(ValueError):
            S.build_plan({"config": {"mode": "nope"}, "tracks": sample_tracks()})
        with self.assertRaises(ValueError):
            S.build_plan({"config": {"mode": "smooth"}, "tracks": []})

    def test_cli_sequence_via_studio_core(self):
        with tempfile.TemporaryDirectory() as tmp:
            inp = os.path.join(tmp, "in.json")
            out = os.path.join(tmp, "out")
            with open(inp, "w", encoding="utf-8") as f:
                json.dump({"source": {"name": "CLI 测试"}, "config": {"mode": "smooth"}, "tracks": sample_tracks()}, f, ensure_ascii=False)
            r = subprocess.run(
                [sys.executable, CORE, "sequence", "--in", inp, "--out", out],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120,
            )
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(os.path.exists(os.path.join(out, "sequence_plan.json")))
            self.assertTrue(any(l.startswith("__STUDIO_SUMMARY__") for l in r.stdout.splitlines()))


if __name__ == "__main__":
    unittest.main()
