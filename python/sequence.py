# -*- coding: utf-8 -*-
"""歌单智能衔接排序（只使用 Python 标准库）。

输入 JSON（由 Electron 主进程生成）包含每首歌的 BPM、曲风、推荐标签、语种、年份，
以及由百科标签估算的能量 energy(0~1)、情绪明暗 valence(0~1) 与氛围 mood。

核心思路：把“相邻两首歌的听感距离”定义成 BPM（支持半速/倍速对拍）、曲风、标签、
能量、情绪明暗、语种、年代 7 个维度的加权距离；再针对不同衔接风格求解一条总距离
尽量小的播放顺序，并为每一处衔接打分、给出过渡建议。

子命令入口由 studio_core.py 的 sequence 子命令调用：`sequence --in input.json --out out_dir`。
输出：sequence_plan.json / sequence_report.md / sequence.csv
"""
from __future__ import annotations

import argparse
import csv
import datetime
import json
import math
import os
import re
import sys

MODE_LABELS = {
    "smooth": "平缓衔接（推荐）",
    "build": "渐进升温",
    "wind": "逐步降温",
    "wave": "波浪律动",
    "loop": "循环衔接",
    "bpm-up": "BPM 递增",
    "bpm-down": "BPM 递减",
    "genre": "同曲风串联",
}

# 各维度权重（参与计算的分母只累计“两边都有数据”的维度，缺失时自动归一化）
W_BPM = 0.30
W_GENRE = 0.24
W_TAG = 0.16
W_ENERGY = 0.14
W_VALENCE = 0.08
W_LANG = 0.06
W_YEAR = 0.10

LEVEL_SMOOTH = 78
LEVEL_NATURAL = 58
LEVEL_BRIDGE = 40


def clamp(x, lo=0.0, hi=1.0):
    try:
        v = float(x)
    except (TypeError, ValueError):
        return lo
    if not math.isfinite(v):
        return lo
    return lo if v < lo else hi if v > hi else v


def _tokens(values):
    out = set()
    for raw in values or []:
        s = str(raw or "").strip().lower()
        if not s:
            continue
        for part in re.split(r"[-/·、,，\s]+", s):
            if part:
                out.add(part)
    return out


def _prepare(track):
    t = dict(track)
    t["id"] = t.get("id")
    t["name"] = str(t.get("name") or "")
    t["artists"] = [str(a) for a in (t.get("artists") or []) if a]
    t["energy"] = clamp(t.get("energy", 0.5))
    t["valence"] = clamp(t.get("valence", 0.5))
    t["mood"] = str(t.get("mood") or "治愈")
    t["genres"] = [str(g) for g in (t.get("genres") or []) if str(g).strip()]
    t["tags"] = [str(g) for g in (t.get("tags") or []) if str(g).strip()]
    t["languages"] = [str(g) for g in (t.get("languages") or []) if str(g).strip()]
    bpm = t.get("bpm")
    try:
        bpm = float(bpm) if bpm not in (None, "") else None
    except (TypeError, ValueError):
        bpm = None
    t["bpm"] = bpm if bpm and bpm > 0 and math.isfinite(bpm) else None
    year = t.get("year")
    try:
        year = int(year) if year not in (None, "") else None
    except (TypeError, ValueError):
        year = None
    t["year"] = year if year and 1900 <= year <= 2100 else None
    t["_gtok"] = _tokens(t["genres"])
    t["_ttok"] = _tokens(t["tags"])
    t["_lang"] = {str(x).strip().lower() for x in t["languages"] if str(x).strip()}
    return t


def pair_distance(a, b):
    """相邻两首歌的听感距离，0（几乎无缝）~ 1（反差很大）。"""
    d = 0.0
    wsum = 0.0

    def add(w, val):
        nonlocal d, wsum
        wsum += w
        d += w * clamp(val)

    ba, bb = a.get("bpm"), b.get("bpm")
    if ba and bb:
        direct = abs(ba - bb)
        # 半速 / 倍速对拍：90 与 180、170 与 85 这类组合同样贴合
        alt = min(abs(ba - 2 * bb), abs(2 * ba - bb))
        add(W_BPM, min(direct, alt) / 36.0)
    else:
        add(W_BPM, 0.45)

    ga, gb = a["_gtok"], b["_gtok"]
    if ga and gb:
        add(W_GENRE, 1.0 - len(ga & gb) / len(ga | gb))
    else:
        add(W_GENRE, 0.45)

    ta, tb = a["_ttok"], b["_ttok"]
    if ta and tb:
        add(W_TAG, 1.0 - len(ta & tb) / len(ta | tb))
    else:
        add(W_TAG, 0.5)

    add(W_ENERGY, abs(a["energy"] - b["energy"]))
    add(W_VALENCE, abs(a["valence"] - b["valence"]))

    la, lb = a["_lang"], b["_lang"]
    if la and lb:
        add(W_LANG, 0.0 if (la & lb) else 0.85)
    else:
        add(W_LANG, 0.3)

    ya, yb = a.get("year"), b.get("year")
    if ya and yb:
        add(W_YEAR, abs(ya - yb) / 18.0)
    else:
        add(W_YEAR, 0.5)

    return d / wsum if wsum else 0.5


def build_matrix(tracks):
    n = len(tracks)
    W = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            dist = pair_distance(tracks[i], tracks[j])
            W[i][j] = dist
            W[j][i] = dist
    return W


def _path_cost(path, W, cycle=False):
    if len(path) < 2:
        return 0.0
    c = sum(W[path[k]][path[k + 1]] for k in range(len(path) - 1))
    if cycle:
        c += W[path[-1]][path[0]]
    return c


def _greedy_nn(W, seed):
    remaining = set(range(len(W)))
    remaining.discard(seed)
    path = [seed]
    while remaining:
        last = path[-1]
        nxt = min(remaining, key=lambda j: (W[last][j], j))
        path.append(nxt)
        remaining.discard(nxt)
    return path


def _two_opt(path, W, max_passes=30):
    n = len(path)
    if n < 4:
        return list(path)
    p = list(path)
    improved = True
    passes = 0
    while improved and passes < max_passes:
        improved = False
        passes += 1
        for i in range(n - 2):
            a = p[i]
            b = p[i + 1]
            for j in range(i + 2, n - 1):
                c = p[j]
                dd = p[j + 1]
                if W[a][c] + W[b][dd] + 1e-12 < W[a][b] + W[c][dd]:
                    p[i + 1:j + 1] = reversed(p[i + 1:j + 1])
                    improved = True
                    b = p[i + 1]
    return p


def _seed_candidates(tracks, W):
    n = len(tracks)
    cand = set()
    cand.add(min(range(n), key=lambda i: (tracks[i]["energy"], tracks[i]["bpm"] or 0, i)))
    cand.add(max(range(n), key=lambda i: (tracks[i]["energy"], tracks[i]["bpm"] or 0, -i)))
    seen_moods = set()
    for i in range(n):
        m = tracks[i]["mood"]
        if m not in seen_moods:
            seen_moods.add(m)
            cand.add(i)
    step = max(1, n // 8)
    for i in range(0, n, step):
        if len(cand) >= 8:
            break
        cand.add(i)
    return sorted(cand)[:10]


def order_smooth(tracks, W):
    """最近邻构造初始路径 + 2-opt 局部优化，多起点取总距离最小者。"""
    n = len(tracks)
    if n <= 1:
        return list(range(n))
    passes = 30 if n <= 400 else 8
    best = None
    best_cost = float("inf")
    for seed in _seed_candidates(tracks, W):
        p = _two_opt(_greedy_nn(W, seed), W, max_passes=passes)
        cost = _path_cost(p, W)
        if cost < best_cost - 1e-12:
            best_cost = cost
            best = p
    return best or list(range(n))


def _arc_order(tracks, W, targets, pin_first=None, pin_last=None):
    """按目标能量曲线逐位选歌（波浪律动模式使用）：先按与目标能量的接近程度筛出
    候选窗口，再在窗口内挑与上一首听感最顺的歌，兼顾曲线形态与局部平顺；
    pin_first / pin_last 用于锁定首尾的最低 / 最高能量曲目，避免高潮曲被提前消耗。"""
    n = len(tracks)
    window = max(3, min(12, n // 8))
    protected = {x for x in (pin_first, pin_last) if x is not None}
    remaining = set(range(n))
    order = []
    prev = None
    for i in range(n):
        if i == 0 and pin_first is not None:
            best = pin_first
        elif i == n - 1 and pin_last is not None:
            best = pin_last
        else:
            target = targets[i]
            pool = [j for j in remaining if j not in protected] or list(remaining)
            ranked = sorted(pool, key=lambda j: (abs(tracks[j]["energy"] - target), j))
            cand = ranked[:min(window, len(ranked))]
            if prev is None:
                best = cand[0]
            else:
                best = min(cand, key=lambda j: (W[prev][j], abs(tracks[j]["energy"] - target), j))
        order.append(best)
        remaining.discard(best)
        prev = best
    return order


def _sliding_order(tracks, W, ascending=True):
    """渐进升温 / 降温：先按能量从低到高（降温则从高到低）把曲目分成若干小区间，
    每个区间内部再按与上一首的听感距离贪心排序。这样整条曲线严格由低到高
    （或由高到低），同一能量段内又尽量顺滑；最高（升温）或最低（降温）能量
    曲目锁定为最后一首，保证结尾落在高潮而不是回落。"""
    n = len(tracks)
    if n <= 1:
        return list(range(n))
    seq = sorted(range(n), key=lambda i: (tracks[i]["energy"], i), reverse=not ascending)
    last_pinned = seq[-1]
    body = seq[:-1]
    window = max(3, min(10, n // 6))
    order = []
    prev = None
    for start in range(0, len(body), window):
        remaining = list(body[start:start + window])
        while remaining:
            if prev is None:
                pick = remaining[0]
            else:
                pick = min(remaining, key=lambda j: (round(W[prev][j], 6), remaining.index(j)))
            order.append(pick)
            remaining.remove(pick)
            prev = pick
    order.append(last_pinned)
    return order


def order_build(tracks, W, increasing=True):
    return _sliding_order(tracks, W, ascending=increasing)


def order_wave(tracks, W, period=8):
    n = len(tracks)
    if n <= 1:
        return list(range(n))
    es = [t["energy"] for t in tracks]
    emin, emax = min(es), max(es)
    lo_i = min(range(n), key=lambda i: (es[i], i))
    hi_i = max(range(n), key=lambda i: (es[i], -i))
    targets = []
    for i in range(n):
        phase = (i % period) / max(1, period - 1)
        wave = 0.5 - 0.5 * math.cos(2 * math.pi * phase)
        targets.append(emin + wave * (emax - emin))
    return _arc_order(tracks, W, targets, pin_first=lo_i, pin_last=hi_i)


def order_bpm(tracks, W, increasing=True):
    idx = list(range(len(tracks)))
    known = [i for i in idx if tracks[i]["bpm"]]
    unknown = [i for i in idx if not tracks[i]["bpm"]]
    known.sort(key=lambda i: (tracks[i]["bpm"], tracks[i]["energy"]), reverse=not increasing)
    return known + unknown


def order_genre(tracks, W):
    groups = {}
    for i, t in enumerate(tracks):
        genres = t.get("genres") or []
        key = "未知"
        if genres:
            first = str(genres[0])
            key = first.split("-")[0].strip() or first
        groups.setdefault(key, []).append(i)

    def cluster_energy(k):
        sub = groups[k]
        return sum(tracks[i]["energy"] for i in sub) / len(sub)

    keys = sorted(groups.keys(), key=lambda k: (k == "未知", cluster_energy(k), k))
    out = []
    for k in keys:
        sub = groups[k]
        if len(sub) <= 1:
            out.extend(sub)
            continue
        sub_w = [[W[i][j] for j in sub] for i in sub]
        local_tracks = [tracks[i] for i in sub]
        local_order = order_smooth(local_tracks, sub_w)
        out.extend(sub[i] for i in local_order)
    return out


def order_loop(tracks, W):
    """循环衔接：在平缓衔接的基础上，把最贴合的一对相邻歌放到队尾与队首。"""
    p = order_smooth(tracks, W)
    n = len(p)
    if n < 2:
        return p
    best_i = 0
    best_d = float("inf")
    for i in range(n):
        dist = W[p[i]][p[(i + 1) % n]]
        if dist < best_d - 1e-12:
            best_d = dist
            best_i = i
    start = (best_i + 1) % n
    return [p[(start + k) % n] for k in range(n)]


def order_tracks(tracks, mode="smooth"):
    """对已 prepare 的曲目列表按指定模式排序，返回 (order, W)。"""
    if mode not in MODE_LABELS:
        raise ValueError("不支持的衔接风格: " + str(mode))
    n = len(tracks)
    if n == 0:
        return [], []
    W = build_matrix(tracks) if n > 1 else [[0.0]]
    if n == 1:
        return [0], W
    if mode == "smooth":
        order = order_smooth(tracks, W)
    elif mode == "loop":
        order = order_loop(tracks, W)
    elif mode == "build":
        order = order_build(tracks, W, True)
    elif mode == "wind":
        order = order_build(tracks, W, False)
    elif mode == "wave":
        order = order_wave(tracks, W)
    elif mode == "bpm-up":
        order = order_bpm(tracks, W, True)
    elif mode == "bpm-down":
        order = order_bpm(tracks, W, False)
    else:  # genre
        order = order_genre(tracks, W)
    return order, W


def score_from_distance(dist):
    return int(round(100 * clamp(1.0 - dist / 0.8)))


def level_from_score(score):
    if score >= LEVEL_SMOOTH:
        return "丝滑"
    if score >= LEVEL_NATURAL:
        return "自然"
    if score >= LEVEL_BRIDGE:
        return "可过渡"
    return "反差"


def _first_genre(t):
    return (t.get("genres") or ["未知"])[0]


def build_advice(a, b):
    """给出一对相邻歌曲的过渡建议（纯规则生成，便于核对）。"""
    parts = []
    ba, bb = a.get("bpm"), b.get("bpm")
    if ba and bb:
        delta = int(round(bb - ba))
        if abs(delta) <= 4:
            parts.append("BPM %s→%s，节拍贴近，可直接对拍" % (_fmt_num(ba), _fmt_num(bb)))
        elif abs(delta) <= 14:
            parts.append("BPM %s→%s（%+d），建议交叉淡化或 8 拍渐变" % (_fmt_num(ba), _fmt_num(bb), delta))
        elif abs(delta) <= 30:
            parts.append("BPM %s→%s（%+d），留 2–4 秒过渡更自然" % (_fmt_num(ba), _fmt_num(bb), delta))
        else:
            alt = min(abs(ba - 2 * bb), abs(2 * ba - bb))
            if alt <= 8:
                parts.append("BPM %s→%s，可按半速 / 倍速对拍衔接" % (_fmt_num(ba), _fmt_num(bb)))
            else:
                parts.append("BPM %s→%s（%+d），落差较大，建议留白或做段落转场" % (_fmt_num(ba), _fmt_num(bb), delta))
    elif ba or bb:
        parts.append("其中一首缺少 BPM，按曲风与情绪衔接")
    else:
        parts.append("两首均缺少 BPM，按曲风、年代与情绪估算")

    ga, gb = a["_gtok"], b["_gtok"]
    if ga and gb:
        inter = ga & gb
        if inter and len(inter) / len(ga | gb) >= 0.5:
            parts.append("同曲风")
        else:
            parts.append("曲风跨度：%s → %s" % (_first_genre(a), _first_genre(b)))

    de = b["energy"] - a["energy"]
    if de >= 0.22:
        parts.append("能量明显上扬")
    elif de <= -0.22:
        parts.append("能量明显回落")
    elif abs(de) <= 0.08:
        parts.append("能量平稳")

    if a["mood"] == b["mood"]:
        parts.append("情绪延续（%s）" % a["mood"])
    else:
        parts.append("情绪由「%s」转向「%s」" % (a["mood"], b["mood"]))

    la, lb = a["_lang"], b["_lang"]
    if la and lb and not (la & lb):
        parts.append("语种切换，适合做段落转场")
    return "；".join(parts)


def _fmt_num(x):
    try:
        f = float(x)
        return str(int(round(f))) if abs(f - round(f)) < 0.05 else ("%.1f" % f)
    except (TypeError, ValueError):
        return str(x)


def _public_track(t):
    return {k: v for k, v in t.items() if not str(k).startswith("_")}


def build_plan(payload, out_dir=None):
    """计算衔接方案并返回 plan dict；out_dir 非空时同时写出 json/md/csv。"""
    src = payload.get("source") or {}
    cfg = payload.get("config") or {}
    mode = str(cfg.get("mode") or "smooth")
    raw_tracks = payload.get("tracks") or []
    if not raw_tracks:
        raise ValueError("没有可排序的歌曲")
    tracks = []
    for raw in raw_tracks:
        t = _prepare(raw)
        if t.get("id") in (None, ""):
            raise ValueError("曲目缺少歌曲 ID")
        tracks.append(t)

    order, W = order_tracks(tracks, mode)
    n = len(order)
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    out_tracks = []
    transitions = []
    scores = []
    prev_idx = None
    for pos, idx in enumerate(order):
        t = tracks[idx]
        rec = _public_track(t)
        rec["order"] = pos + 1
        if prev_idx is None:
            rec["score_to_prev"] = None
            rec["level"] = ""
            rec["advice"] = "开场"
        else:
            a = tracks[prev_idx]
            b = t
            dist = W[prev_idx][idx]
            score = score_from_distance(dist)
            level = level_from_score(score)
            advice = build_advice(a, b)
            rec["score_to_prev"] = score
            rec["level"] = level
            rec["advice"] = advice
            scores.append(score)
            transitions.append({"from": a["id"], "to": b["id"], "score": score, "level": level, "advice": advice})
        out_tracks.append(rec)
        prev_idx = idx

    closing = None
    if mode == "loop" and n > 1:
        a = tracks[order[-1]]
        b = tracks[order[0]]
        dist = W[order[-1]][order[0]]
        score = score_from_distance(dist)
        closing = {"from": a["id"], "to": b["id"], "score": score, "level": level_from_score(score), "advice": build_advice(a, b)}

    bpms = [t["bpm"] for t in tracks if t.get("bpm")]
    primary = {_first_genre(t).split("-")[0].strip() for t in tracks}
    stats = {
        "total": n,
        "avg_score": int(round(sum(scores) / len(scores))) if scores else None,
        "min_score": min(scores) if scores else None,
        "max_score": max(scores) if scores else None,
        "smooth": sum(1 for s in scores if s >= LEVEL_SMOOTH),
        "natural": sum(1 for s in scores if LEVEL_NATURAL <= s < LEVEL_SMOOTH),
        "bridge": sum(1 for s in scores if LEVEL_BRIDGE <= s < LEVEL_NATURAL),
        "rough": sum(1 for s in scores if s < LEVEL_BRIDGE),
        "bpm_known": len(bpms),
        "bpm_range": [int(round(min(bpms))), int(round(max(bpms)))] if bpms else None,
        "genre_count": len([g for g in primary if g and g != "未知"]),
        "closing_score": closing["score"] if closing else None,
    }
    plan = {
        "source": src,
        "config": {"mode": mode, "mode_label": MODE_LABELS[mode]},
        "generated_at": now,
        "stats": stats,
        "tracks": out_tracks,
        "transitions": transitions,
        "closing": closing,
        "order_ids": [tracks[idx]["id"] for idx in order],
    }
    if out_dir:
        write_outputs(plan, out_dir)
    return plan


CSV_HEAD = ["序号", "歌曲ID", "歌名", "歌手", "专辑", "年份", "BPM", "曲风", "推荐标签", "语种", "能量", "情绪明暗", "氛围", "与上一首衔接度", "衔接等级", "衔接建议"]


def write_outputs(plan, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    plan_path = os.path.join(out_dir, "sequence_plan.json")
    with open(plan_path, "w", encoding="utf-8") as f:
        json.dump(plan, f, ensure_ascii=False, indent=2)

    csv_path = os.path.join(out_dir, "sequence.csv")
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(CSV_HEAD)
        for t in plan["tracks"]:
            w.writerow([
                t["order"], t["id"], t["name"], "/".join(t["artists"]), t.get("album", ""),
                t.get("year") or "", _fmt_num(t["bpm"]) if t.get("bpm") else "",
                " / ".join(t.get("genres") or []), " ".join(t.get("tags") or []), " / ".join(t.get("languages") or []),
                int(round(t["energy"] * 100)), int(round(t["valence"] * 100)), t["mood"],
                "" if t["score_to_prev"] is None else t["score_to_prev"], t.get("level", ""), t.get("advice", ""),
            ])

    src = plan.get("source") or {}
    st = plan["stats"]
    lines = []
    lines.append("# 歌单衔接方案 · %s" % (src.get("name") or "歌单"))
    lines.append("")
    lines.append("> 生成时间：%s · 衔接风格：%s · 曲目数：%s" % (plan["generated_at"], plan["config"]["mode_label"], st["total"]))
    lines.append("")
    lines.append("## 概览")
    lines.append("")
    lines.append("| 指标 | 数值 |")
    lines.append("|---|---|")
    lines.append("| 平均衔接度 | %s |" % ("%s / 100" % st["avg_score"] if st["avg_score"] is not None else "—"))
    lines.append("| 最低 / 最高衔接度 | %s / %s |" % (st["min_score"] if st["min_score"] is not None else "—", st["max_score"] if st["max_score"] is not None else "—"))
    lines.append("| 丝滑（≥%d） / 自然（%d–%d） | %d / %d |" % (LEVEL_SMOOTH, LEVEL_NATURAL, LEVEL_SMOOTH - 1, st["smooth"], st["natural"]))
    lines.append("| 可过渡（%d–%d） / 反差（<%d） | %d / %d |" % (LEVEL_BRIDGE, LEVEL_NATURAL - 1, LEVEL_BRIDGE, st["bridge"], st["rough"]))
    lines.append("| 已知 BPM 的曲目 | %d / %d |" % (st["bpm_known"], st["total"]))
    lines.append("| BPM 范围 | %s |" % ("%d – %d" % tuple(st["bpm_range"]) if st["bpm_range"] else "—"))
    lines.append("| 曲风种类 | %d |" % st["genre_count"])
    if plan.get("closing"):
        c = plan["closing"]
        lines.append("| 首尾循环衔接度 | %s（%s） |" % (c["score"], c["level"]))
    lines.append("")
    lines.append("## 能量曲线（估算值 0–100）")
    lines.append("")
    for t in plan["tracks"]:
        e = int(round(t["energy"] * 100))
        bar = "#" * max(1, int(round(e / 4)))
        lines.append("%3d. %-36s %s %3d  %s" % (t["order"], _clip(t["name"] + " - " + "/".join(t["artists"]), 36), bar.ljust(25), e, t["mood"]))
    lines.append("")
    lines.append("## 衔接顺序")
    lines.append("")
    lines.append("| # | 歌名 | 歌手 | BPM | 曲风 | 年代 | 语种 | 能量 | 氛围 | 衔接度 | 与上一首的衔接建议 |")
    lines.append("|---|---|---|---|---|---|---|---|---|---|---|")
    for t in plan["tracks"]:
        score = "—" if t["score_to_prev"] is None else "%d（%s）" % (t["score_to_prev"], t["level"])
        lines.append("| %d | %s | %s | %s | %s | %s | %s | %d | %s | %s | %s |" % (
            t["order"], _md(t["name"]), _md("/".join(t["artists"])),
            _fmt_num(t["bpm"]) if t.get("bpm") else "—",
            _md(_first_genre(t)) if t.get("genres") else "—",
            t.get("year") or "—",
            _md("/".join(t.get("languages") or [])) if t.get("languages") else "—",
            int(round(t["energy"] * 100)), t["mood"], score, _md(t.get("advice", "")) if t["score_to_prev"] is not None else "开场",
        ))
    lines.append("")
    if plan.get("closing"):
        c = plan["closing"]
        lines.append("**首尾循环衔接**（最后一首 → 第一首）：衔接度 %d（%s）。%s" % (c["score"], c["level"], _md(c["advice"])))
        lines.append("")
    lines.append("## 说明")
    lines.append("")
    lines.append("- 衔接度由相邻两首歌的听感距离换算（BPM、曲风、推荐标签、能量、情绪明暗、语种、年代加权），仅供参考。")
    lines.append("- 能量、情绪明暗与氛围（热烈 / 力量 / 治愈 / 静谧）来自网易云歌曲百科的曲风与推荐标签估算，不代表音频实测结果；缺少百科标签的歌曲按中性值参与排序。")
    lines.append("- BPM 衔接已考虑半速 / 倍速对拍（例如 90 与 180）。")
    lines.append("- 本报告只读，不会修改你的任何歌单；如需写回，请在应用内点击「按此顺序新建歌单」。")
    lines.append("")
    md_path = os.path.join(out_dir, "sequence_report.md")
    with open(md_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


def _clip(s, n):
    s = str(s)
    return s if len(s) <= n else s[: n - 1] + "…"


def _md(s):
    return str(s or "").replace("|", "\\|").replace("\n", " ")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="studio-core sequence", description="歌单智能衔接排序")
    ap.add_argument("--in", dest="inp", required=True, help="输入 JSON（source/config/tracks）")
    ap.add_argument("--out", required=True, help="输出目录")
    args = ap.parse_args(argv)
    in_path = os.path.abspath(args.inp)
    out_dir = os.path.abspath(args.out)
    if not os.path.exists(in_path):
        print("输入文件不存在: " + in_path, file=sys.stderr)
        return 2
    with open(in_path, "r", encoding="utf-8") as f:
        payload = json.load(f)
    try:
        plan = build_plan(payload, out_dir)
    except ValueError as e:
        print("衔接排序失败: " + str(e), file=sys.stderr)
        return 1
    summary = {"total": plan["stats"]["total"], "avg_score": plan["stats"]["avg_score"], "mode": plan["config"]["mode"]}
    print("__STUDIO_SUMMARY__" + json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
