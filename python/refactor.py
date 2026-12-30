#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
网易云歌单解析 + 重构工具（仅使用 Python 标准库）。

功能：
  1. 解析网易云歌单（公开歌单链接/ID；带 Cookie 可读私有歌单与「我喜欢的音乐」）。
  2. 逐曲分析：语种（标题文字启发式）、年代（专辑发行时间）、可播放状态、重复项。
  3. 按指定规则重构歌单：去重、按语种/年代拆分、排序，输出报告与可核对的重构方案。

用法示例：
  py -3 netease_playlist_refactor.py "https://music.163.com/playlist?id=3778678"
  py -3 netease_playlist_refactor.py 123456789 --mode lang-era
  py -3 netease_playlist_refactor.py liked --cookie "MUSIC_U=xxxx; __csrf=xxxx"
  py -3 netease_playlist_refactor.py <链接> --mode era --sort year
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

BASE = "https://music.163.com"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)
HEADERS = {
    "User-Agent": UA,
    "Referer": "https://music.163.com/",
    "Accept": "application/json, text/plain, */*",
}
CST = timezone(timedelta(hours=8))

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


# --------------------------------------------------------------------------- #
# HTTP
# --------------------------------------------------------------------------- #
def http_json(url: str, data: dict | None = None, cookie: str | None = None,
              timeout: int = 25, retries: int = 2) -> dict:
    headers = dict(HEADERS)
    if cookie:
        headers["Cookie"] = cookie
    body = None
    if data is not None:
        body = urllib.parse.urlencode(data).encode("utf-8")
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    last_err: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, data=body, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", "replace"))
        except Exception as e:  # noqa: BLE001
            last_err = e
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"请求失败: {url} -> {last_err}")


# --------------------------------------------------------------------------- #
# 歌单解析
# --------------------------------------------------------------------------- #
def parse_playlist_id(raw: str) -> int:
    raw = raw.strip()
    if re.fullmatch(r"\d+", raw):
        return int(raw)
    for pat in (r"[?&#]id=(\d+)", r"/playlist/(\d+)", r"playlist/(\d+)"):
        m = re.search(pat, raw)
        if m:
            return int(m.group(1))
    raise ValueError(f"无法从输入中识别歌单 ID：{raw}")


def get_account(cookie: str) -> dict:
    d = http_json(f"{BASE}/api/nuser/account/get", cookie=cookie)
    account = d.get("account") or {}
    profile = d.get("profile") or {}
    if not account.get("id"):
        raise RuntimeError("Cookie 无效或已过期：账号接口没有返回用户信息。")
    return {"userId": account.get("id"), "nickname": profile.get("nickname", "")}


def get_liked_playlist_id(cookie: str) -> tuple[int, dict]:
    acct = get_account(cookie)
    uid = acct["userId"]
    d = http_json(f"{BASE}/api/user/playlist?uid={uid}&limit=200&offset=0", cookie=cookie)
    playlists = d.get("playlist") or []
    if not playlists:
        raise RuntimeError("没有读取到该账号的歌单列表。")
    liked = next((p for p in playlists if p.get("specialType") == 5), None)
    if liked is None:
        liked = next((p for p in playlists if "喜欢" in (p.get("name") or "")), playlists[0])
    return int(liked["id"]), acct


def get_playlist(pid: int, cookie: str | None = None) -> tuple[dict, list[int]]:
    d = http_json(f"{BASE}/api/v6/playlist/detail?id={pid}&n=0", cookie=cookie)
    if d.get("code") != 200 or not d.get("playlist"):
        raise RuntimeError(f"获取歌单失败（id={pid}）：code={d.get('code')} msg={d.get('msg', '')}")
    pl = d["playlist"]
    track_ids = [int(t["id"]) for t in (pl.get("trackIds") or [])]
    return pl, track_ids


def fetch_song_details(ids: list[int], cookie: str | None = None,
                       batch: int = 200) -> tuple[dict[int, dict], dict[int, dict]]:
    songs: dict[int, dict] = {}
    privileges: dict[int, dict] = {}
    for i in range(0, len(ids), batch):
        chunk = ids[i:i + batch]
        payload = json.dumps([{"id": x} for x in chunk], separators=(",", ":"))
        d = http_json(f"{BASE}/api/v3/song/detail", data={"c": payload}, cookie=cookie)
        for s in d.get("songs") or []:
            songs[int(s["id"])] = s
        for p in d.get("privileges") or []:
            privileges[int(p["id"])] = p
        print(f"  已获取歌曲详情 {min(i + batch, len(ids))}/{len(ids)}")
        time.sleep(0.15)
    return songs, privileges


def fetch_album_publish(album_ids: list[int], cache_path: str | None,
                        cookie: str | None = None, workers: int = 6) -> dict[int, int]:
    cache: dict[str, int] = {}
    if cache_path and os.path.exists(cache_path):
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                cache = json.load(f)
        except Exception:  # noqa: BLE001
            cache = {}
    pending = [a for a in sorted(set(album_ids)) if a and str(a) not in cache]

    def _one(aid: int):
        try:
            d = http_json(f"{BASE}/api/album/{aid}", cookie=cookie, timeout=15, retries=1)
            pt = int((d.get("album") or {}).get("publishTime") or 0)
            return aid, pt
        except Exception:  # noqa: BLE001
            return aid, None

    if pending:
        print(f"  补查 {len(pending)} 张专辑的发行时间…")
        with ThreadPoolExecutor(max_workers=workers) as ex:
            for aid, pt in ex.map(_one, pending):
                if pt is not None:
                    cache[str(aid)] = pt
        if cache_path:
            try:
                with open(cache_path, "w", encoding="utf-8") as f:
                    json.dump(cache, f, ensure_ascii=False)
            except Exception:  # noqa: BLE001
                pass
    return {int(k): int(v) for k, v in cache.items()}


# --------------------------------------------------------------------------- #
# 分析
# --------------------------------------------------------------------------- #
def _as_text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, (list, tuple)):
        return " / ".join(_as_text(x) for x in v if x)
    return str(v)


def has_hangul(s: str) -> bool:
    return any("\uac00" <= ch <= "\ud7a3" or "\u1100" <= ch <= "\u11ff" for ch in s)


def has_kana(s: str) -> bool:
    return any("\u3040" <= ch <= "\u30ff" for ch in s)


def has_cjk(s: str) -> bool:
    return any("\u4e00" <= ch <= "\u9fff" for ch in s)


def detect_language(name: str, alias: str, tns: str, artists: str) -> str:
    for text in (name, alias, tns):
        if has_hangul(text):
            return "韩语"
        if has_kana(text):
            return "日语"
        if has_cjk(text):
            return "华语"
    # 标题没有明显文字特征时，用歌手名再判断一次
    if has_hangul(artists):
        return "韩语"
    if has_kana(artists):
        return "日语"
    if has_cjk(artists):
        return "华语"
    return "欧美/其他"


def era_of(ts_ms: int) -> str:
    if not ts_ms or ts_ms <= 0:
        return "年代未知"
    y = datetime.fromtimestamp(ts_ms / 1000, tz=CST).year
    if y < 2000:
        return "2000年以前"
    if y < 2010:
        return "2000年代"
    if y < 2020:
        return "2010年代"
    if y < 2025:
        return "2020-2024"
    return "2025至今"


def year_of(ts_ms: int) -> int | None:
    if not ts_ms or ts_ms <= 0:
        return None
    return datetime.fromtimestamp(ts_ms / 1000, tz=CST).year


def norm_title(name: str) -> str:
    n = (name or "").lower()
    n = re.sub(r"[\(（\[【].*?[\)）\]】]", "", n)
    n = re.sub(r"\s+", "", n)
    return n


def fmt_duration(ms: int) -> str:
    s = int((ms or 0) / 1000)
    return f"{s // 60}:{s % 60:02d}"


def analyze(pl: dict, track_ids: list[int], songs: dict[int, dict],
            privileges: dict[int, dict], album_pub: dict[int, int]) -> list[dict]:
    records: list[dict] = []
    for idx, tid in enumerate(track_ids, start=1):
        s = songs.get(tid)
        p = privileges.get(tid, {})
        if not s:
            records.append({
                "index": idx, "id": tid, "name": "【已失效/无法获取】", "artists": "",
                "album": "", "duration_ms": 0, "duration": "", "pop": 0, "year": None,
                "era": "年代未知", "language": "未知", "status": "无版权/已下架",
                "fee": None, "vip": False, "dup_exact": False, "dup_similar": False,
                "bucket": "", "alias": "", "album_id": 0,
            })
            continue
        artists = " / ".join(a.get("name", "") for a in (s.get("ar") or []) if a.get("name"))
        album = (s.get("al") or {}).get("name", "") or ""
        album_id = int((s.get("al") or {}).get("id") or 0)
        ts = int(s.get("publishTime") or 0)
        if ts <= 0 and album_id and album_pub.get(album_id):
            ts = album_pub[album_id]
        alias = " / ".join(x for x in [
            _as_text(s.get("alia")), _as_text(s.get("tns"))
        ] if x)
        st = p.get("st")
        plv = p.get("pl")
        fee = s.get("fee")
        if st is not None and st < 0:
            status = "无版权/已下架"
        elif fee == 1:
            status = "VIP歌曲"
        else:
            status = "可播放"
        records.append({
            "index": idx,
            "id": tid,
            "name": s.get("name") or "",
            "artists": artists,
            "album": album,
            "album_id": album_id,
            "duration_ms": int(s.get("dt") or 0),
            "duration": fmt_duration(s.get("dt") or 0),
            "pop": s.get("pop") or 0,
            "year": year_of(ts),
            "era": era_of(ts),
            "language": detect_language(s.get("name") or "", alias, _as_text(s.get("tns")), artists),
            "status": status,
            "fee": fee,
            "vip": fee == 1,
            "dup_exact": False,
            "dup_similar": False,
            "bucket": "",
            "alias": alias,
        })

    # 重复检测
    seen_exact: set[int] = set()
    seen_keys: dict[str, int] = {}
    seen_titles: dict[str, list[int]] = defaultdict(list)
    for r in records:
        if r["status"] == "无版权/已下架":
            continue
        if r["id"] in seen_exact:
            r["dup_exact"] = True
        else:
            seen_exact.add(r["id"])
        key = norm_title(r["name"]) + "|" + (r["artists"].split(" / ")[0].strip().lower())
        if key in seen_keys:
            r["dup_similar"] = True
        else:
            seen_keys[key] = r["index"]
        seen_titles[norm_title(r["name"])].append(r["index"])
    return records


def build_plan(records: list[dict], mode: str, drop_unavailable: bool,
               sort: str) -> tuple[list[dict], list[dict], list[dict]]:
    kept: list[dict] = []
    dropped_unavailable: list[dict] = []
    dropped_dups: list[dict] = []
    for r in records:
        if r["dup_exact"] or r["dup_similar"]:
            dropped_dups.append(r)
            continue
        if r["status"] == "无版权/已下架":
            dropped_unavailable.append(r)
            if drop_unavailable:
                continue
        kept.append(dict(r))

    def bucket_key(r: dict) -> str:
        if mode == "lang":
            return r["language"]
        if mode == "era":
            return r["era"]
        if mode == "lang-era":
            return f'{r["language"]} · {r["era"]}'
        if mode == "dedupe":
            return "去重后的歌单"
        return "全部歌曲"

    buckets: dict[str, list[dict]] = defaultdict(list)
    for r in kept:
        buckets[bucket_key(r)].append(r)

    def sort_key(r: dict):
        if sort == "pop":
            return (-float(r["pop"] or 0), r["index"])
        if sort == "year":
            return (r["year"] or 9999, r["index"])
        if sort == "duration":
            return (r["duration_ms"] or 0, r["index"])
        return (r["index"],)

    plan = []
    for name, items in buckets.items():
        items.sort(key=sort_key)
        for r in items:
            r["bucket"] = name
        plan.append({
            "name": name,
            "song_count": len(items),
            "song_ids": [r["id"] for r in items],
            "songs": [
                {"id": r["id"], "name": r["name"], "artists": r["artists"],
                 "album": r["album"], "year": r["year"], "duration": r["duration"]}
                for r in items
            ],
        })
    plan.sort(key=lambda b: (-b["song_count"], b["name"]))
    return plan, dropped_unavailable, dropped_dups


# --------------------------------------------------------------------------- #
# 输出
# --------------------------------------------------------------------------- #
def safe_name(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", name).strip(" .")
    return name[:60] or "playlist"


def write_report(path: str, pl: dict, records: list[dict], plan: list[dict],
                 dropped_unavailable: list[dict], dropped_dups: list[dict],
                 mode: str, sort: str, extra: dict):
    lines: list[str] = []
    a = lines.append
    a(f'# 歌单分析报告：{pl.get("name", "")}')
    a("")
    a(f'- 歌单 ID：{pl.get("id")}')
    a(f'- 创建者：{(pl.get("creator") or {}).get("nickname", "")}（ID {(pl.get("creator") or {}).get("userId", "")}）')
    a(f'- 平台显示歌曲数：{pl.get("trackCount")}，实际解析：{len(records)} 首')
    a(f'- 歌单标签：{_as_text(pl.get("tags")) or "无"}')
    a(f'- 重构模式：{mode}；排序：{sort}')
    a(f'- 可播放：{sum(1 for r in records if r["status"] == "可播放")} 首；'
      f'VIP歌曲：{sum(1 for r in records if r["status"] == "VIP歌曲")} 首；'
      f'无版权/已下架：{sum(1 for r in records if r["status"] == "无版权/已下架")} 首')
    a(f'- 重复项（已剔除）：{len(dropped_dups)} 首；重构后共 {sum(b["song_count"] for b in plan)} 首、{len(plan)} 个分组')
    if extra.get("account"):
        a(f'- 登录账号：{extra["account"].get("nickname", "")}（ID {extra["account"].get("userId")}）')
    a("")

    lang_cnt = Counter(r["language"] for r in records)
    era_cnt = Counter(r["era"] for r in records)
    a("## 语种分布")
    a("")
    a("| 语种 | 数量 |")
    a("|---|---|")
    for k, v in lang_cnt.most_common():
        a(f"| {k} | {v} |")
    a("")
    a("## 年代分布")
    a("")
    a("| 年代 | 数量 |")
    a("|---|---|")
    for k in ["2000年以前", "2000年代", "2010年代", "2020-2024", "2025至今", "年代未知"]:
        if era_cnt.get(k):
            a(f"| {k} | {era_cnt[k]} |")
    a("")
    artist_cnt = Counter(r["artists"] for r in records if r["artists"])
    a("## 出现最多的歌手（Top 10）")
    a("")
    for i, (k, v) in enumerate(artist_cnt.most_common(10), 1):
        a(f"{i}. {k} — {v} 首")
    a("")

    if dropped_unavailable:
        a(f"## 不可播放/已下架歌曲（{len(dropped_unavailable)} 首）")
        a("")
        for r in dropped_unavailable:
            a(f'- [{r["index"]}] {r["name"]} — {r["artists"]}（{r["status"]}）')
        a("")

    if dropped_dups:
        a(f"## 重复歌曲（剔除 {len(dropped_dups)} 首）")
        a("")
        for r in dropped_dups:
            kind = "完全相同" if r["dup_exact"] else "同名同歌手"
            a(f'- [{r["index"]}] {r["name"]} — {r["artists"]}（{kind}，保留的是首次出现）')
        a("")

    a("## 重构方案（分组结果）")
    a("")
    for b in plan:
        a(f'### {b["name"]}（{b["song_count"]} 首）')
        a("")
        for i, s in enumerate(b["songs"], 1):
            yr = f' · {s["year"]}' if s.get("year") else ""
            a(f'{i}. {s["name"]} — {s["artists"]}（{s["album"]}{yr}）')
        a("")

    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


def write_csv(path: str, records: list[dict]):
    fields = ["index", "id", "name", "artists", "album", "year", "era", "language",
              "duration", "pop", "status", "vip", "dup_exact", "dup_similar", "bucket"]
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in records:
            w.writerow(r)


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def main() -> int:
    ap = argparse.ArgumentParser(description="网易云歌单解析与重构工具")
    ap.add_argument("source", help="歌单链接 / 歌单 ID，或 liked 表示「我喜欢的音乐」")
    ap.add_argument("--cookie", help="网易云 Cookie（也可用环境变量 NETEASE_COOKIE 或 --cookie-file）")
    ap.add_argument("--cookie-file", help="存放 Cookie 的文本文件路径")
    ap.add_argument("--mode", choices=["lang-era", "lang", "era", "dedupe", "none"],
                    default="lang-era", help="重构分组模式，默认 lang-era（语种×年代）")
    ap.add_argument("--sort", choices=["original", "pop", "year", "duration"],
                    default="original", help="组内排序，默认保持原顺序")
    ap.add_argument("--keep-unavailable", action="store_true",
                    help="把不可播放歌曲也保留进重构方案（默认剔除）")
    ap.add_argument("--no-album-fetch", action="store_true", help="不补查专辑发行时间")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "output"))
    args = ap.parse_args()

    cookie = args.cookie or os.environ.get("NETEASE_COOKIE")
    if not cookie and args.cookie_file:
        with open(args.cookie_file, "r", encoding="utf-8") as f:
            cookie = f.read().strip()
    if cookie:
        cookie = cookie.replace("\r", "").replace("\n", "").strip()

    extra: dict = {}
    if args.source.strip().lower() == "liked":
        if not cookie:
            print("读取「我喜欢的音乐」需要登录 Cookie：请用 --cookie / --cookie-file 或设置 NETEASE_COOKIE。", file=sys.stderr)
            return 2
        pid, acct = get_liked_playlist_id(cookie)
        extra["account"] = acct
    else:
        pid = parse_playlist_id(args.source)

    print(f"解析歌单 id={pid} …")
    pl, track_ids = get_playlist(pid, cookie)
    print(f'歌单：{pl.get("name")}（{len(track_ids)} 首）')
    if not track_ids:
        print("歌单为空或读取不到曲目（私有歌单需要 Cookie，或歌单已被删除）。", file=sys.stderr)
        return 3

    songs, privileges = fetch_song_details(track_ids, cookie)

    album_pub: dict[int, int] = {}
    if not args.no_album_fetch:
        missing_albums = []
        for tid in track_ids:
            s = songs.get(tid)
            if not s:
                continue
            ts = int(s.get("publishTime") or 0)
            aid = int((s.get("al") or {}).get("id") or 0)
            if ts <= 0 and aid:
                missing_albums.append(aid)
        out_root = os.path.abspath(args.out)
        os.makedirs(out_root, exist_ok=True)
        album_pub = fetch_album_publish(missing_albums, os.path.join(out_root, "album_cache.json"), cookie)

    records = analyze(pl, track_ids, songs, privileges, album_pub)
    plan, dropped_unavail, dropped_dups = build_plan(
        records, args.mode, drop_unavailable=not args.keep_unavailable, sort=args.sort)

    out_dir = os.path.join(os.path.abspath(args.out), safe_name(pl.get("name") or f"playlist_{pid}"))
    os.makedirs(out_dir, exist_ok=True)
    write_report(os.path.join(out_dir, "report.md"), pl, records, plan,
                 dropped_unavail, dropped_dups, args.mode, args.sort, extra)
    write_csv(os.path.join(out_dir, "analysis.csv"), records)
    with open(os.path.join(out_dir, "restructured_plan.json"), "w", encoding="utf-8") as f:
        json.dump({
            "source": {
                "playlist_id": pl.get("id"), "name": pl.get("name"),
                "creator": (pl.get("creator") or {}).get("nickname", ""),
                "track_count": pl.get("trackCount"), "parsed": len(records),
            },
            "config": {"mode": args.mode, "sort": args.sort,
                       "keep_unavailable": args.keep_unavailable},
            "stats": {
                "playable": sum(1 for r in records if r["status"] == "可播放"),
                "vip_songs": sum(1 for r in records if r["status"] == "VIP歌曲"),
                "unavailable": sum(1 for r in records if r["status"] == "无版权/已下架"),
                "duplicates_dropped": len(dropped_dups),
                "bucket_count": len(plan),
                "songs_after": sum(b["song_count"] for b in plan),
            },
            "buckets": plan,
        }, f, ensure_ascii=False, indent=2)

    print()
    print(f'解析完成：{len(records)} 首；可播放 {sum(1 for r in records if r["status"]=="可播放")} 首；'
          f'VIP {sum(1 for r in records if r["status"]=="VIP歌曲")} 首；'
          f'重复剔除 {len(dropped_dups)} 首；分组 {len(plan)} 个，共 {sum(b["song_count"] for b in plan)} 首')
    print("分组概览：")
    for b in plan:
        print(f'  - {b["name"]}: {b["song_count"]} 首')
    print(f"输出目录：{out_dir}")
    print("  - report.md（分析报告 + 分组曲目清单）")
    print("  - analysis.csv（全部曲目明细，可直接用 Excel 打开）")
    print("  - restructured_plan.json（重构方案：分组名称 + 歌曲 ID 列表）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())