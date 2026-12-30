# 架构说明

## 总览

```
┌──────────────────────────── Electron 应用 ────────────────────────────┐
│  renderer (原生 HTML/CSS/JS, CSP: connect-src 'none')                │
│      │  window.studio.invoke(白名单通道)                              │
│      ▼                                                                │
│  preload.js  ──►  electron/ipc.js  ──►  netease.js  ──►  music.163.com │
│                         │                    ▲                        │
│                         │                    └── 本地 NeteaseCloudMusicApi (127.0.0.1:动态端口)
│                         ▼                                             │
│                 python.js → studio-core.exe (PyInstaller onefile)     │
│                                ├─ refactor 子命令（语种×年代、去重、报告）│
│                                ├─ style-report 子命令（曲风分组 HTML/MD）│
│                                └─ sequence 子命令（智能衔接排序、过渡建议）│
└───────────────────────────────────────────────────────────────────────┘
```

## 模块一览

| 页面 | 主进程通道 | 核心逻辑 |
|---|---|---|
| 解析与重构 | `refactor:run` | `studio-core refactor`（`python/refactor.py`） |
| 曲风标签筛选 | `classify:fetch` | `netease.wikiSummary` + `netease.songYearMap`，由 `electron/sequence.js` 的 `estimateFeatures` 估算能量 / 情绪 / 氛围 |
| 歌单筛选器 | `playlist:get` / `playlist:create` | 渲染层勾选，写入走 weapi |
| 智能衔接 | `sequence:run` | `netease.wikiSummary` + `electron/sequence.js` 特征整理 → `studio-core sequence`（`python/sequence.py`） |
| 风格分组报告 | `style:run` | `studio-core style-report`（`references/classify.py`、`generate_report.py`） |
| 接口工具 | `api:status` / `api:search` / `api:songDetail` / `api:artistTop` / `api:charts` / `api:chartTracks` | 全部经本地 NeteaseCloudMusicApi，渲染层不直连网络 |

## 关键设计决策

### 1. 渲染进程零网络直连
`index.html` 的 CSP 设置为 `connect-src 'none'`，渲染进程不直接访问任何远程接口，也 `fetch` 不到本地接口；所有网络操作统一由主进程完成，渲染进程只能通过 `preload.js` 暴露的白名单频道调用。这样可以避免页面内 XSS 直接窃取 Cookie 或调用写接口。

### 2. Cookie 不出主进程
登录成功后的 Cookie 保存在主进程 `Store`（`%APPDATA%/NeteasePlaylistStudio/studio-config.json`），渲染进程只能拿到 `loggedIn` 与昵称/头像等展示信息，永远看不到 Cookie 原文。

### 3. 读取与写入分离
- **读取**（歌单列表、歌单详情、歌曲百科）通过进程内的 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 完成（需要其 eapi 加密与设备指纹逻辑）。
- **写入**（新建歌单、追加歌曲、删除自检歌单）直接走 `music.163.com/weapi/*` 并使用 `Cookie` 请求头，不依赖浏览器页面上下文。

### 4. 本地计算核心
`python/studio_core.py` 打包为单文件 `studio-core.exe`（7 MB 左右，无需用户安装 Python）：

- `refactor --source <liked|id> --mode <...> --sort <...> --out <dir>`：迁移自 `python/refactor.py`，负责 /api/v6/playlist/detail、/api/v3/song/detail、专辑发行时间补查、语种/年代启发式、去重与分组。
- `style-report --raw <raw.json> --out <dir>`：读取主进程提取的 `raw.json`，调用曲风分类词典（`references/classify.py`）与报告生成器（`references/generate_report.py`）。
- `sequence --in <input.json> --out <dir>`：读取带 BPM / 曲风 / 标签 / 语种 / 年份 / 能量 / 情绪 / 氛围的曲目列表，按 7 个维度加权计算相邻听感距离（BPM 0.30、曲风 0.24、标签 0.16、能量 0.14、情绪 0.08、语种 0.06、年代 0.10，缺失维度自动归一化）。平缓 / 循环模式用多起点最近邻 + 2-opt 局部优化求总距离最小的路径；渐进升温 / 逐步降温先按能量分档（档内按衔接距离贪心排序，首尾锁定最低 / 最高能量曲目），保证曲线单调且结尾不回落；波浪模式按目标能量曲线在候选窗口内逐位选歌；同曲风串联先按曲风聚类再在簇内求最优顺序。输出 `sequence_plan.json`、`sequence_report.md`、`sequence.csv`。

### 4.1 能量与情绪估算

`electron/sequence.js` 用两张规则表把百科标签映射为数值特征：`GENRE_PROFILES`（曲风 → 能量 / 情绪明暗）与 `TAG_PROFILES`（推荐标签 → 能量 / 情绪明暗），BPM 也参与能量计算（权重 0.22）。能量 ≥ 0.58 且情绪 ≥ 0.5 记为「热烈」，能量 ≥ 0.58 且情绪 < 0.5 记为「力量」，其余为「治愈」/「静谧」。这些是听感估算，不是音频实测的调性或节拍分析。

### 5. 端口与单实例
- 应用使用 `app.requestSingleInstanceLock()` 保证只运行一个实例。
- 本地 API 在 3000、3011–3016、3018–3020 中挑选第一个可用端口，只在 `127.0.0.1` 监听。

### 6. 写回策略
- 新建歌单：`POST /weapi/playlist/create`，自动读取 Cookie 中的 `__csrf`。
- 追加歌曲：`POST /weapi/playlist/manipulate/tracks`（`op=add`），每批 200 首、批间隔 400ms、失败重试一次。
- 界面不提供修改/删除用户原歌单的能力；`playlist:delete` 只用于开发者自检清理。

## 数据目录

| 路径 | 内容 |
|---|---|
| `%APPDATA%/NeteasePlaylistStudio/studio-config.json` | 登录 Cookie 与昵称/头像（仅本机） |
| `文档/NeteasePlaylistStudio/重构报告/<时间戳>/` | `report.md`、`analysis.csv`、`restructured_plan.json` |
| `文档/NeteasePlaylistStudio/风格分组报告/<时间戳>/` | `歌单风格分组.html`、`歌单风格分组.md`、`_state/` |
| `文档/NeteasePlaylistStudio/衔接排序/<时间戳>/` | `sequence_report.md`、`sequence.csv`、`sequence_plan.json`、`sequence_input.json` |

## 测试

- `tests/util.test.js`：Cookie 规范化、歌单输入解析、歌曲百科解析、weapi 输出格式。
- `tests/sequence.test.js`：能量 / 情绪 / 氛围估算、年份换算、衔接特征记录整理。
- `tests/test_python_core.py`：`studio-core` 的 `version` 与 `style-report` 端到端测试。
- `tests/test_sequence.py`：衔接排序的 8 种模式、距离计算、建议文案与输出文件。
- 冒烟测试：设置 `STUDIO_SMOKE=1` 启动应用（窗口隐藏、不抢占前台焦点），主进程在窗口加载完成后写入 `smoke-result.json` 并退出；可选 `STUDIO_SMOKE_EVAL` 在渲染层执行一段 JS 做端到端验证，`STUDIO_SCREENSHOT` 保存截图。