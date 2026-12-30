import json, os, sys
from collections import defaultdict

# 用法：python3 generate_report.py [state_dir] [out_dir]
#   state_dir：含 raw.json / grouped.json（默认：脚本同级 state/）
#   out_dir：报告输出目录（默认：当前工作目录）
HERE = os.path.dirname(os.path.abspath(__file__))
STATE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "state")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.getcwd()

raw = json.load(open(os.path.join(STATE, "raw.json"), encoding="utf-8"))
grouped = json.load(open(os.path.join(STATE, "grouped.json"), encoding="utf-8"))

# 来源歌单集合（来自 raw.plMap）
src_names = sorted({p["name"] for p in raw.get("plMap", {}).values()})

STYLE_ORDER = ['流行·抒情', '流行·动感', '流行·独立', '流行·经典', '摇滚', '民谣', 'R&B', '电子',
               '古风·国风', '轻音乐·纯音乐', '说唱', '影视·游戏原声', '日韩', '爵士']
cats = sorted(grouped.keys(), key=lambda k: STYLE_ORDER.index(k) if k in STYLE_ORDER else 99)
total = sum(len(v) for v in grouped.values())

def esc(s):
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

LANG_TAG = {'华语': '华', '欧美': '欧', '日韩': '日韩'}

nav_items = []
for c in cats:
    nav_items.append(f'<div class="ns"><a href="#S_{c}">{esc(c)} <em>{len(grouped[c])}</em></a></div>')
nav = "".join(nav_items)

maxc = max((len(v) for v in grouped.values()), default=1)
summary = []
for c in cats:
    n = len(grouped[c]); w = int(n / maxc * 100)
    summary.append(f'<div class="row"><span class="lab">{esc(c)}</span><span class="bar"><i style="width:{w}%"></i></span><span class="num">{n}</span></div>')
summary_html = "".join(summary)

sections = []
for c in cats:
    songs = grouped[c]
    lis = ""
    for s in songs:
        srcs = s.get("pl") or []
        tag = " ".join(f'<em class="src">{esc(x)}</em>' for x in sorted(srcs))
        lg = LANG_TAG.get(s.get('lang', ''), '')
        ltag = f'<em class="lng">{esc(lg)}</em>' if lg else ''
        art = " / ".join(s["artists"])
        lis += f'<li><span class="nm">{esc(s["name"])}</span> — <span class="ar">{esc(art)}</span> {ltag} {tag}</li>'
    sections.append(f'<section class="style" id="S_{c}"><h2>{esc(c)} <span class="cnt">{len(songs)}</span></h2><ul>{lis}</ul></section>')
sections_html = "".join(sections)

html = f'''<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>网易云歌单 · 风格分组</title>
<style>
*{{box-sizing:border-box}}
body{{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:0;background:#f6f7f9;color:#1f2329}}
header{{background:#c20c0c;color:#fff;padding:22px 28px}}
header h1{{margin:0;font-size:20px}}
header p{{margin:6px 0 0;opacity:.85;font-size:13px}}
.wrap{{display:flex;max-width:1180px;margin:0 auto}}
nav{{position:sticky;top:0;align-self:flex-start;width:210px;height:100vh;overflow:auto;padding:16px 12px;background:#fff;border-right:1px solid #eee}}
nav .ns a{{display:block;padding:6px 10px;border-radius:8px;color:#555;text-decoration:none;font-size:13px}}
nav a:hover{{background:#fdecec}}
nav a em{{color:#999;font-style:normal;font-size:11px;float:right}}
main{{flex:1;padding:18px 26px 80px;min-width:0}}
.summary{{background:#fff;border:1px solid #eee;border-radius:12px;padding:16px 18px;margin-bottom:22px}}
.row{{display:flex;align-items:center;margin:4px 0;font-size:13px}}
.lab{{width:130px;color:#444}}
.bar{{flex:1;background:#f0f1f3;border-radius:6px;height:14px;overflow:hidden;margin:0 10px}}
.bar i{{display:block;height:100%;background:linear-gradient(90deg,#c20c0c,#e85a5a)}}
.num{{width:40px;text-align:right;color:#888}}
section.style{{background:#fff;border:1px solid #eee;border-radius:12px;padding:8px 20px 16px;margin-bottom:18px}}
section.style > h2{{margin:14px 0 6px;font-size:19px;color:#c20c0c;border-bottom:3px solid #c20c0c;padding-bottom:8px;display:flex;align-items:baseline;gap:8px}}
.cnt{{font-size:12px;color:#c20c0c;background:#fdecec;padding:1px 9px;border-radius:10px}}
section.style ul{{list-style:none;margin:0;padding:0;columns:2;column-gap:26px}}
section.style li{{font-size:13px;line-height:1.9;break-inside:avoid;border-bottom:1px dashed #f0f0f0;padding:1px 0}}
.nm{{color:#1f2329;font-weight:500}}
.ar{{color:#888}}
.src{{font-style:normal;font-size:10px;color:#fff;background:#9aa3ad;border-radius:4px;padding:0 5px;margin-left:5px}}
.lng{{font-style:normal;font-size:10px;color:#c20c0c;background:#fdecec;border-radius:4px;padding:0 5px;margin-left:5px}}
footer{{text-align:center;color:#aaa;font-size:12px;padding:20px}}
</style></head>
<body>
<header><h1>网易云音乐 · 歌单风格分组</h1>
<p>共 {total} 首去重歌曲 · 来源：{esc("、".join(src_names)) or "曲库"} · 全部拍平为一级目录（按曲风），待你校核</p></header>
<div class="wrap"><nav>{nav}</nav>
<main>
<div class="summary"><h3 style="margin:0 0 4px;font-size:14px;color:#666">风格分布概览（点击左侧导航跳转）</h3>{summary_html}</div>
{sections_html}
<footer>由 WorkBuddy 生成 · 分类为启发式初稿，可在对话中让我调整</footer>
</main></div></body></html>'''

os.makedirs(OUT, exist_ok=True)
path = os.path.join(OUT, "歌单风格分组.html")
open(path, "w", encoding="utf-8").write(html)
print("HTML ->", path, len(html), "bytes")

md = f"# 网易云音乐 · 歌单风格分组（一级目录）\n\n> 共 {total} 首去重歌曲（来源：{('、'.join(src_names)) or '曲库'}）。全部拍平为一级目录（按曲风），待校核。\n\n"
for c in cats:
    songs = grouped[c]
    md += f"## {c}（{len(songs)}）\n\n"
    for s in songs:
        srcs = sorted(s.get("pl") or [])
        lg = LANG_TAG.get(s.get('lang', ''), '')
        ltag = f"[{lg}] " if lg else ""
        tag = " · 来自：" + "/".join(srcs) if srcs else ""
        md += f"- {ltag}{s['name']} — {' / '.join(s['artists'])}{tag}\n"
    md += "\n"
mpath = os.path.join(OUT, "歌单风格分组.md")
open(mpath, "w", encoding="utf-8").write(md)
print("MD ->", mpath, len(md), "bytes")
