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
| 风格蒸馏 · 长歌单（主页） | `distill:state` / `distill:config` / `distill:generate` | `recommend.distillState` / `countValidSessions` / `buildDistillPlaylist`（`ipc.js`）+ `netease.recentSongs` / `similarSongs` / `recommendSongs` / `personalFm` / `searchArtists` / `artistHotSongs` / `wikiSummary` / `songYearMap` + `electron/recommend.js`；事件 `distill:progress` / `distill:done` / `distill:error` 推送进度与结果 |
| 每日推荐 · 听歌蒸馏 | `daily:today` / `daily:generate` / `daily:url` / `daily:event` / `daily:summary` / `daily:feedback` | `netease.recentSongs` / `similarSongs` / `recommendSongs` / `personalFm` / `songUrl` + `wikiSummary` + `electron/recommend.js`；播放器与计时在渲染层，事件通过 `daily:progress` 推送进度；`daily:summary` 会把有效会话累计进蒸馏进度并在达标时触发自动长歌单 |
| 解析与重构 | `refactor:run` | `studio-core refactor`（`python/refactor.py`） |
| 曲风标签筛选 | `classify:fetch` | `netease.wikiSummary` + `netease.songYearMap`，由 `electron/sequence.js` 的 `estimateFeatures` 估算能量 / 情绪 / 氛围 |
| 歌单筛选器 | `playlist:get` / `playlist:create` | 渲染层勾选，写入走 weapi |
| 智能衔接 | `sequence:run` | `netease.wikiSummary` + `electron/sequence.js` 特征整理 → `studio-core sequence`（`python/sequence.py`） |
| 风格分组报告 | `style:run` | `studio-core style-report`（`references/classify.py`、`generate_report.py`） |
| 接口工具 | `api:status` / `api:search` / `api:songDetail` / `api:artistTop` / `api:charts` / `api:chartTracks` | 全部经本地 NeteaseCloudMusicApi，渲染层不直连网络 |
| 应用内自动更新 | `update:state` / `update:check` / `update:download` / `update:pause` / `update:redownload` / `update:install` | `electron/updater.js`（electron-updater，更新源为 GitHub Releases 的 `latest.yml`）；事件 `update:status` 推送状态与下载进度 |
| 平台与外观 | `platforms:list` / `platform:setActive` / `theme:get` / `theme:set` / `platform:adapterInfo` / `platform:search` / `platform:songDetail` / `platform:songUrl` / `platform:lyric` / `platform:loginStatus` / `platform:loginQr` / `platform:loginQrCheck` / `platform:loginCookie` / `platform:logout` | `electron/platforms.js`（平台注册表、主题规范化）+ `electron/platform-adapters.js` + `electron/adapters/*`（QQ 音乐 / 酷狗 / 酷我 / 汽水适配器）+ `electron/platform-login.js`（QQ 扫码与 Cookie 导入登录服务）+ `Store.platforms / theme`；`html[data-platform]` 驱动整套 CSS 变量 |
| 音乐库 · 本地与在线 | `local:pickFolders` / `local:addFolder` / `local:removeFolder` / `local:scan` / `local:library` / `local:showFile` / `player:qualities` / `player:url` / `player:lyric` | `electron/local-library.js` + `electron/audio-tags.js` + `electron/decoders.js` + 各平台解码器（`ncm.js` / `qmc.js` / `kgm.js` / `kwm.js` / `xm.js` / `tm.js`）+ `electron/lyrics.js` + `electron/netease.js`（`songUrl(id, cookie, quality)`、`lyric`）；`studio-local://` 协议托管本地音频与封面（加密曲目按 Range 流式解密）；事件 `local:progress` |
| 账号与同步（预留，2.0.1 起界面暂不显示） | `account:status` / `account:register` / `account:login` | `electron/account.js` 返回预留接口描述；注册 / 登录当前返回 501 |

## 关键设计决策

### 1. 渲染进程零网络直连
`index.html` 的 CSP 设置为 `connect-src 'none'`，渲染进程不直接访问任何远程接口，也 `fetch` 不到本地接口；所有网络操作统一由主进程完成，渲染进程只能通过 `preload.js` 暴露的白名单频道调用。这样可以避免页面内 XSS 直接窃取 Cookie 或调用写接口。1.3.0 起 `media-src` 放行 `https: http: blob:`，仅供「每日推荐」与「音乐库」页的 `<audio>` 加载网易云音频流，脚本与数据通道限制不变；2.0.0 起 `media-src` 与 `img-src` 额外放行 `studio-local:`，只用于读取本地曲库索引里的音频与缓存封面。

### 2. Cookie 不出主进程
登录成功后的 Cookie 保存在主进程 `Store`（`%APPDATA%/NeteasePlaylistStudio/studio-config.json`），渲染进程只能拿到 `loggedIn` 与昵称/头像等展示信息，永远看不到 Cookie 原文。第三方平台（`qq / kugou / kuwo / soda`）同理：其 Cookie 由 `Store.platforms.sessions[id]` 保存，`platforms:list` 与 `platform:login*` 只返回脱敏 `profile` 与 `method`；QQ 扫码时二维码的 `qrsig` 只在主进程内存的临时 pending 表中（5 分钟过期，确认或取消即清除）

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

### 4.2 每日推荐与听歌蒸馏

`electron/recommend.js` 是无 Electron 依赖的纯函数模块，流程如下：

1. **种子**：`/record/recent/song` 按播放时间倒序取最近 100 首（代码内截取前 30 首做候选池，前 20 首做相似歌曲种子，权重从 1.0 逐位降到约 0.43）；最近播放不足 5 首时退回「我喜欢的音乐」。
2. **候选**：每首种子请求 `/simi/song`（实测每首最多返回 5 首，按种子权重 × 名次衰减计相似分）；融合 `/recommend/songs`（约 30 首，保留 `recommendReason`）与 `/personal_fm`；排除最近播放过的歌、当前批次（「换一批」）或前一天歌单、时长 < 30 秒的音频，并按来源分取前 80 首进入元数据补全。
3. **画像**：`buildTasteProfile` 把种子与历史 `completed / partial` 反馈按曲风、标签、语种、氛围、歌手加权归一化，并计算平均 BPM / 能量 / 情绪；返回的字典以原始键保存、查找时忽略大小写。
4. **打分**：`tasteScore`（曲风 0.24、标签 0.20、歌手 0.16、氛围 0.10、语种 0.08、BPM 0.10、能量 0.07、情绪 0.05；缺失维度取中性值）+ `sourceScore`（相似歌曲 0~1、每日推荐 0.60、私人 FM 0.55，多路命中加 0.05/路）按 52% / 48% 加权，减去 `feedbackPenalty`（上限 0.85）。
5. **挑选**：`selectDailyTracks` 贪心选择 20 首，默认同歌手 ≤ 2、主曲风 ≤ 4、同氛围 ≤ 7，并对已达上限的歌手 / 曲风 / 氛围轻微降权；同一天用日期 + 批次号做确定性抖动，保证结果可复现；候选不足时逐级放宽约束尽量凑满。
6. **播放计时**：渲染层 `<audio>` 在 `timeupdate` 时按 `currentTime` 实际增量累计 `listenedMs`（暂停、拖动跳转、缓冲都不计入）；切换 / 暂停结算 / 播完 / 结束总结时调用 `daily:event`。分类阈值见 `classifyPlayStatus`：`ended` 或 ≥ 75% → `completed`；< 5 秒 → `skipped`；< min(60 秒, 35%) → `short`；其余 → `partial`。`mergePlayStatus` 保证已听完的歌重播跳过不降级。`unavailable` 只把 `pending` 标记为无法播放，重试成功后可正常播放。
7. **总结与原因**：`daily:summary` 汇总统计并把当日已播放记录写入 `recommend.feedback`（`date:trackId` 去重）；`suggestFactors` 根据曲风 / 歌手 / BPM / 氛围 / 能量给出最多 5 个候选因素，映射到 `REASON_OPTIONS` 的 11 个 key。`daily:feedback` 保存确认结果并更新画像计数。
8. **负反馈降权**：`feedbackPenalty` 对每条 `skipped / short` 记录计算：同歌手原因 +0.40、同曲风 +0.28、节奏太快 / 太慢按被跳过歌曲 BPM 比较 +0.18、太吵 / 太安静按候选能量 +0.18、同氛围 +0.14、听腻 / 唱腔针对同歌手 / 同曲风 +0.10；单条上限 0.45；`mood_now` 不产生惩罚；无明确原因时同歌手 +0.16 / 同曲风 +0.04 作为弱信号。
9. **播放链接**：`netease.songUrl` 先请求 `/song/url`（eapi，`br=128000`），失败或无链接时再降级 `/song/url/v1`；返回空则标记不可播放并自动跳下一首。渲染层经 CSP `media-src` 直接播放 CDN 音频流（不携带 Cookie）。

### 4.3 风格蒸馏与长歌单

「风格蒸馏」是 1.4.0 起的主页：把多天的每日推荐听歌与跳过反馈，累积成一份长期风格长歌单。

1. **有效蒸馏次数**：`countValidSessions(sessions)` 只统计 `played > 0` 的每日推荐会话（旧会话没有 `played` 时用 `total - pending - unavailable` 推算），按 `日期#批次` 去重。只有实际播放过至少 1 首并调用过 `daily:summary` 的批次才计数。
2. **里程碑**：`distillState` 负责计算 `completedSessions`、`nextMilestone`、`remaining`、`canGenerate`、`pendingAuto`。每达到 `threshold`（默认 7，可选 3 / 5 / 7 / 10）的整数倍即触发自动生成；生成时把 `distill.lastMilestone` 记为当时的有效次数，因此同一里程碑不会重复触发，改动门槛后按新值重新计算。`distill:config` 保存设置；`distill:generate` 手动重新蒸馏；自动触发在 `daily:summary` 写入会话后检查，调用 `runDistillJob(..., { auto: true })` 在后台执行并立即返回，不阻塞听歌总结。任务开始前先持久化 `lastMilestone`，失败时回滚并发送 `distill:error`。
3. **长期画像**：`buildTasteProfile` 用最近播放前 20 首作种子（权重 1.0 → 约 0.43），并叠加全部历史正向反馈，长歌单模式使用 `completedWeight = 0.7`、`partialWeight = 0.25`，比每日推荐的 0.5 / 0.18 更重视多天沉淀。所有跳过 / 短听记录及其确认原因继续由 `feedbackPenalty` 降权。
4. **长歌单候选**：锚点 = 最近播放前 18 首 + 历史「听完（0.85）/ 听了一段（0.35）」，按权重取前 24 个去重；每个锚点请求 `/simi/song`。再补充 `/recommend/songs`、`/personal_fm` 以及画像前 4 位常听歌手的 `/search?type=100` + `/artists` 热门歌曲（最多 30 首/人）。排除最近播放 100 首、所有历史每日推荐出现过的歌、上一份长歌单曲目与 < 30 秒音频；按来源分预排取前 `min(150, max(110, 目标长度 × 2 + 10))` 首进入元数据补全（百科标签 + 年份）。
5. **打分与挑选**：`scoreCandidate` 使用 `tasteWeight 0.6 / sourceWeight 0.4`（风格契合 60% + 来源相似 40% − 历史负反馈惩罚）。`selectDailyTracks` 目标长度 30 / 50 / 80，同歌手 ≤ 3、主曲风 ≤ `max(8, 20%)`、同氛围 ≤ `max(14, 34%)`，候选不足时逐级放宽（歌手 +1、曲风 ×2、氛围 ×2，最后不限）；抖动种子为 `日期#distill#有效次数#第几份`，保证同一输入可复现。
6. **保存与展示**：长歌单记录（标题由 `buildDistillTitle` 生成，含画像快照、目标长度、实际曲目、推荐理由与匹配度）存到 `distill.playlists`，只保留最近 5 份；渲染层支持历史切换、「重新蒸馏」与「存为网易云歌单」（复用新建歌单流程）。渲染层不加载长歌单音频，仅每日推荐页的 `<audio>` 播放试听。
7. **存储兼容**：`Store` 在旧配置（没有 `distill` 字段）上回退为默认 `{ threshold: 7, length: 50, lastMilestone: 0, playlists: [] }`；`clearSession()` 仍只清除 Cookie / 账号资料，不清除 `daily / recommend / distill`。

### 4.4 应用内自动更新

`electron/updater.js` 的 `createUpdater({ app, send, env, autoUpdater })` 封装 electron-updater，不直接依赖 Electron（测试可注入假的 `autoUpdater` 与 `env`）：

1. **启用条件**：仅 `app.isPackaged` 且非冒烟模式时启用；开发模式 `reason = 'dev'`、冒烟模式 `reason = 'smoke'`、缺少 electron-updater 时 `reason = 'missing'`，此时所有更新接口只返回 `supported: false` 的状态快照。本地测试可用 `STUDIO_UPDATE_URL` 在冒烟模式下临时覆盖更新源，或直接用 `STUDIO_UPDATE_MOCK=available|downloading|downloaded|not-available|error` 模拟状态流（无需真实安装包）。
2. **状态机**：`idle → checking → available → downloading → downloaded → installing`，旁路 `not-available / error`。每次变更通过 `send('update:status', snapshot)` 推送给渲染层；快照附带 `canCheck / canDownload / canInstall`，渲染层据此决定胶囊与弹窗按钮。`check()` 去重并发；`download()` 仅在 `available` 或「下载失败但仍有 `availableVersion`」时可触发，重复调用不会重复下载。
3. **启动自检与周期检查**：主窗口创建后 `updater.start({ delayMs: 4000 })`，4 秒后调用 `check({ manual: false, startup: true })` 做启动自检（状态携带 `startup: true`，之后每 6 小时周期检查 `startup: false`）；渲染层 `handleUpdateTransition` 根据结果提示用户——未发现新版本 toast「已是最新版本 vX」，发现新版本（2.0.3 起）直接弹出「发现新版本」弹窗并展示精简更新内容（最多 5 行 / 每行 64 字 / 共 260 字，`updateNotesHtml` 截断），启动自检失败 toast 中文错误；周期检查发现新版本时保持顶栏胶囊 + toast；手动检查沿用原有提示。
4. **手动流程**：`autoDownload = false`、`autoInstallOnAppQuit = true`、`allowPrerelease = false`；发现新版本只弹出更新说明（`normalizeReleaseNotes` 清洗 HTML、截断到 1200 字），用户点「下载更新」后才调用 `downloadUpdate()`；下载进度经 `sanitizeProgress` 清理后推送；下载完成后由用户点「立即重启并安装」调用 `quitAndInstall(true, true)`，否则下次退出应用时自动安装。底层错误经 `friendlyUpdateError` 转为中文提示（404 未发布 / 网络 / 校验失败等）。
5. **更新源与产物**：`electron-builder.yml` 配置 `publish: { provider: generic, url: https://github.com/Alongti/netease-playlist-studio/releases/latest/download }`，打包时生成 `latest.yml` 与安装包 `.blockmap`，发布工作流把 `dist/latest.yml`、`dist/*.blockmap` 一并上传到 GitHub Release；应用读取 `latest.yml` 校验 sha512 后下载安装包。

### 4.5 多平台架构 · 主题 · 音乐库 · 统一播放器（2.0.0）

1. **平台注册表**（`electron/platforms.js`）：内置 6 个平台，字段包括 `id / name / letter / status / loginMode / loginLabel / loginMethods / adapter / capabilities / capabilitiesLoggedIn / 品牌色（color / colorDark / colorSoft / accent / gradient / hero / glow）/ features / note / notice?`。`status: 'ready'` 的平台均已接入适配器（`adapter: true`）：`netease` 扫码登录（`loginMode: 'qr'`）、`local` 免登录（`loginMode: 'none'`）；QQ 音乐 `loginMode: 'qr'`（`loginMethods: ['qr','cookie']`，QQ 扫码为主、Cookie 导入兜底），酷狗 / 酷我 / 汽水音乐 `loginMode: 'cookie'`（`loginMethods: ['cookie']`，导入官方网页 Cookie）；四平台 `capabilities.login = true`，`capabilities` 为未登录能力矩阵、`capabilitiesLoggedIn` 标注登录后额外能力（QQ / 酷狗 `{ songUrl: true }`，酷我 / 汽水 `{}`）；汽水另带 `notice` 告知需登录官方账号及匿名 / 登录后能力边界。能力矩阵以 `capabilities` 为准，实测记录见 `docs/NETWORK_PROBE.md`。
2. **会话隔离**（`electron/store.js`）：`platforms: { active, sessions: { [platformId]: { cookie, profile, updatedAt, method } } }`，`method` 为 `'qr' | 'cookie'`（旧配置缺省为空）。网易云仍通过顶层 `store.cookie / profile / setSession / clearSession` 读写（自动同步到 `sessions.netease`），旧配置（无 `platforms` 字段）加载时自动迁移；`setPlatformSession(id, { cookie, profile, method })` / `setPlatformSession(id, null)` 供第三方平台登录与退出写入，`clearSession` 只清除网易云，不影响其它平台；`getPlatformSession` 返回的 Cookie 只在主进程内供适配器请求使用，**不会下发给渲染层**。第三方平台的登录 IPC 在 `electron/platform-login.js`：`platform:loginStatus` / `platform:loginQr` / `platform:loginQrCheck` / `platform:loginCookie` / `platform:logout`（仅接受 `qq / kugou / kuwo / soda`，成功只返回脱敏 `profile` 与 `method`）。
3. **主题系统**：`theme = { mode: 'platform' | 'unified' | 'custom', unified: '<platformId>', custom: { brand, accent } }`（`normalizeTheme` 校验模式、平台 id 与 `#rrggbb` 颜色）。渲染层 `applyTheme()` 把最终生效的平台写到 `html[data-platform]`，CSS 中以 `html[data-platform="qq"] { --brand: ... }` 等变量覆盖侧栏背景、导航高亮、主按钮、Hero 渐变与光晕；`custom` 模式由 `mixHex / rgbTuple` 在本地推导深色、柔和底色、渐变与 `--brand-rgb` 内联变量。主题保存在 `studio-config.json` 的 `theme` 字段。
4. **本地曲库**（`electron/local-library.js`）：`scanFolders(folders, { coverDir, onProgress })` 递归列出音频文件（按扩展名过滤，2.1.0 起包含 `.ncm`），`extractTags` 读取文件头并解析 ID3v2.2 / v2.3 / v2.4 文本帧（TIT2 / TPE1 / TALB / TYER / TDRC）、APIC 封面与 ID3v1 尾部（GBK 解码）；FLAC 解析 `fLaC` 元数据块中的 VORBIS_COMMENT（TITLE / ARTIST / ALBUM / DATE）与 PICTURE；无标签时用 `parseFileName` 退回「歌手 - 歌名」。`.ncm` 文件改由 `ncm.readNcmHeader` 只读文件头，从 NCM 内嵌元数据取标题 / 歌手 / 专辑 / 时长 / 码率 / 真实格式，内嵌封面按图片魔数识别 MIME 后写入 `covers/`。封面写入 `userData/local-covers/<trackId>.<ext>`，歌词识别同目录同名 `.lrc`（大小写不敏感）。曲目索引 `{ id, path, title, artist, album, year, ext, format, encrypted, size, durationMs, coverExt, hasLyrics }` 保存在 `studio-config.json` 的 `local` 字段（最多 8000 首，只保存路径与标签，不复制音频文件）。
4.1 **NCM 解码**（`electron/ncm.js`，2.1.0）：

   - 文件结构：魔数 `CTENFDAM` + 2 字节 → 4 字节 LE 主密钥长度 + 密钥块（逐字节异或 `0x64` → AES-128-ECB / `hzHRAmso5kInbaxW` 解密、去 PKCS7 填充 → 去掉 `neteasecloudmusic` 17 字节前缀）→ 4 字节 LE 元数据长度 + 元数据块（异或 `0x63` → 去掉 `163 key(Don't modify):` 22 字节 → Base64 → AES-128-ECB / `#14ljk_!\]&0U<'(` 解密 → 去掉 `music:` 6 字节 → JSON）→ CRC32(4) + 保留(5) → 4 字节 LE 封面长度 + 封面 → 音频数据。
   - 音频解密：用主密钥走 RC4 变体 KSA 生成 256 字节 `keyBox`；第 i 个音频字节异或 `keyBox[(keyBox[j] + keyBox[(keyBox[j] + j) & 0xff]) & 0xff]`（`j = (i + 1) & 0xff`，加解密同一运算，密钥流只依赖位置，所以可从任意偏移开始解密）。
   - 扫描只调用 `readNcmHeader(filePath)`（按需读取密钥 / 元数据 / 封面，不读音频），把 `encrypted: 'ncm'`、`format`、`durationMs` 等写进曲库索引；播放由 `studio-local://track/<id>` 在 `main.js` 的协议处理器里走 `serveEncryptedTrack`：解析 `Range`（支持 `bytes=a-b` 与后缀范围，返回 206 + `Content-Range`，越界返回 416），用 `fs.createReadStream(path, { start: audioOffset + start, end })` 经 `createNcmAudioStream` 的 `Transform` 逐块异或解密后转成 Web Stream 返回，`Content-Type` 按 `header.format` 映射（audio/flac、audio/mpeg 等）。解密结果不落盘；NCM 文件头信息按 `path + mtime + size` 缓存在主进程内存（最多 24 条）。`.ncm` 读取失败时扫描退回文件名（`format: ''`），播放时 `player:url` 会先校验文件头并提示「NCM 文件已损坏或不是有效的网易云加密文件，无法解码」（2.0.1 起统一走 `decoders.js` 的通用校验与「NCM 解码 · FLAC」文案）。

4.2 **多平台加密格式解码（2.0.1）**：`electron/decoders.js` 把 NCM / QMC / KGM / KWM / XM / TM 统一为 `readDecryptHeader(filePath[, kind]) → header { kind, format, audioOffset, audioSize, ... }`、`decryptChunk(header, chunk, offset)`、`createDecryptStream(filePath, header, start, end)`（Node Transform，任意 Range 起点）、`readDecryptedRange(filePath, header, start, length)` 与 `decoderKindForPath / isEncryptedPath / kindLabel / mimeForFormat`。

   - `qmc.js`：读取文件尾 key / footer 为静态、Map v2 或 RC4 密码提供逐块解密（仅单层 V1 TEA EKey；`QQMusic EncV2,Key:` 双层与需联网取密钥的 STag 尾部直接抛中文错误）。
   - `kgm.js`：解析 KGM/VPR 头（`headerLen=u32LE@0x10`、`key1=oriData[0x1c..0x2c]`），用 `vendor/kgm-mask.bin`（4 MiB）与预定义表生成掩码流，按 VPR 额外差分与 nibble swap 解密（掩码覆盖约 67.1 MiB，超出按 0）。
   - `kwm.js`：`yeelion-kuwo-tme` 头、u64LE 密钥转 32 字节 mask，音频偏移 `0x400` 逐字节异或。
   - `xm.js`：`ifmt` 头、`FileTypeMap`、`dataOffset`，从 `0x10 + dataOffset` 起逐字节 `(b - key) ^ 0xff`。
   - `tm.js`：`.tm0/.tm2/.tm3/.tm6` 校验长度并将前 8 字节替换为 `ftyp` 头得到 m4a。
   - **元数据与封面**：`audio-tags.js` 对解密后字节嗅探真实容器并解析 —— MP3（ID3v2 / ID3v1 / APIC）、FLAC（VORBIS_COMMENT / PICTURE / STREAMINFO 时长）、OGG（Vorbis / Opus 注释与 `METADATA_BLOCK_PICTURE`）、M4A（`moov/udta/meta/ilst` + `covr`，头部未找到 moov 时扫尾部片段）、WAV（`LIST INFO` 与 fmt/data 时长）。`local-library.extractDecryptedTags` 在 `scanFolders` 中对加密文件调用，标题 / 歌手 / 专辑 / 年份 / 封面 / 时长写入曲库索引（`encrypted` 字段为 `ncm|qmc|kgm|kwm|xm|tm`，`format` 为真实编码）。
   - **流式播放**：`main.js` 的 `serveEncryptedTrack` 对任意 `track.encrypted` 或加密后缀生效：解析 `Range`（200 / 206 / 416），`decoders.createDecryptStream` 边读边解密，`Content-Type` 由 `mimeForFormat(header.format)` 给出；header 按 `path + mtime + size + kind` 缓存最多 24 条。`ipc.js` 的 `player:url` 先用 `readDecryptHeader` 校验并返回 `{ qualityLabel: '<KIND> 解码 · <FORMAT>', decoded: true }`。渲染层本地列表格式标签对加密曲目显示 `MFLAC→FLAC` 等（悬停提示由内置解码器实时解密）。
5. **本地媒体协议**（`electron/main.js`）：`protocol.registerSchemesAsPrivileged([{ scheme: 'studio-local', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])`，在 `app.whenReady` 后 `protocol.handle('studio-local')`：`track/<id>` 与 `cover/<id>` 仅从 `store.local.tracks` 里按 id 查表得到文件路径，再用 `net.fetch(pathToFileURL(file))` 返回，不接受的 id 或不存在的文件返回 404，无法用来读取任意本地路径。
6. **统一播放与音质**：`player:qualities` 返回网易云四档音质（`standard 128k / higher 192k / exhigh 320k / lossless 999k`）与本地「源文件」；`player:url` 对 `netease` 调用 `netease.songUrl(id, cookie, quality)`（`/song/url` 按档位 `br`，降级 `/song/url/v1` 按 `level`，返回 `quality / levelLabel / br / trial`），对 `local` 返回 `studio-local://track/<id>`，对适配器平台（`qq / kugou / kuwo / soda`）转发 `adapter.songUrl`（请求时从本机 store 读取该平台 Cookie，已登录时仅随官方域名白名单发送；返回 `qualityLabel` 时优先采用；QQ 音乐未登录 401、登录后调用 `music.vkey.GetVkey/UrlGetVkey` 获取 `purl` 并拼接 `sip`；酷狗匿名 403、登录后 `play/getdata` 返回 `play_url` 即放行；酷我标准码流匿名可用；汽水可拿到明文 m4a——免费曲目整曲、会员曲目为官方 30 / 60 秒试听片段并标记 `trial`）。渲染层切换音质时重新取链接并保留当前播放进度与状态。`player:lyric` 对 `local` 读取同名 `.lrc`，对 `netease` 调用 `/lyric`（原文 + 翻译），对适配器平台转发 `adapter.lyric`（QQ 音乐与汽水音乐匿名可用；汽水的逐字 KRC 在适配器内转换为标准 LRC），统一经 `electron/lyrics.js` 的 `parseLrc` / `buildLyricBundle` 解析为 `{ time, text }` 升序数组；渲染层按 `timeupdate` 高亮当前行、自动滚动并支持点击跳转与翻译对照。
7. **预留账号体系**（`electron/account.js`）：`accountState()` 返回 `supported: false, reason: 'reserved'`，声明预留通道（`account:status / register / login / logout / sync`）与计划同步字段（`platforms.sessions / theme / daily / recommend / distill / local.folders`）；`account:register / account:login` 当前抛出 501。开放注册时只需在 `ipc.js` 实现这些通道并替换 `account.js` 的实现。为避免过早暴露尚未开放的功能，2.0.1 起「平台与外观」页不再渲染「账号与同步（接口预留）」卡片（`renderer/index.html` 已移除该卡片，`renderer/app.js` 不再调用 `initAccountReserved()`）；后续规划为租用云服务器提供账号体系，用户可选登录并将数据存储到云端，不强制所有用户注册登录，功能上线时再恢复入口。
8. **歌曲详情 / 完整播放器覆盖层**（R-026）：点击每日推荐卡片或全局迷你播放器主体打开覆盖层（排除控件），同时服务曲库试听引擎（`#lib-audio` / `state.player`）与每日推荐引擎（`#daily-audio` / `state.daily`），并记录最近播放引擎。新增 IPC：`player:detail`（网易云聚合 `/song/detail` 元数据 + `/song/red/count` 红心数 + `/comment/music` 评论总数；已登录才调 `/song/like/check` 得 `liked`；本地曲目走本地索引；其余预留平台返回 `unsupported` 降级结构）、`player:similar`（`/simi/song`）、`player:wiki`（复用 `classify:fetch` 的 `wikiCache` 百科摘要与标签）、`player:like`（`/radio/like` weapi 红心写操作；未登录 / 预留平台由纯函数 `likePermission` 判定为只读降级，失败回滚状态）、`player:comments`（`/comment/music` 热门 + 最新评论）。所有计数缺失返回 `null`（界面显示「—」），不填假数字；Cookie 不进入返回值与日志。渲染层覆盖层含黑胶唱片（播放旋转、暂停停转、`prefers-reduced-motion` 关闭动画）、歌词 / 百科 / 相似推荐三标签页与底部播控栏（红心、评论、上一首、播放暂停、下一首、队列、音质、加入歌单、歌词、音量、更多菜单）。
9. **第三方平台适配器与登录**（R-028 起，`electron/adapters/*` + `electron/platform-adapters.js` + `electron/platform-login.js`）：每个适配器导出 `{ id, name, capabilities, search, songDetail, songUrl, lyric, playlist }`，共享 `adapters/http.js`（可注入 fetch、超时、固定 UA / Referer、可合并自定义协议头；`opts.headers` 中的 `Cookie / Set-Cookie` 一律丢弃；登录 Cookie 只能通过显式 `opts.cookie` + `opts.cookieHosts` 官方域名后缀白名单发送，未登录不发 Cookie；纯 Node 无 Electron 依赖）；不可用能力抛 `AdapterError` 带中文说明与 HTTP 语义码（401 需登录或登录失效 / 403 付费、无版权或受加密保护 / 501 未接入 / 502 上游受限）。`createPlatformAdapters({ getCookie })` 为每个适配器注入读取本机会话的函数；`registerPlatformAdapterIpc(handle, deps)` 注册 `platform:adapterInfo / search / songDetail / songUrl / lyric`，`ipc.js` 传入 `getCookie: (id) => store.getPlatformSession(id)?.cookie || ''`。登录服务 `platform-login.js` 提供 QQ 扫码（`createQqQrLogin`：`xui.ptlogin2.qq.com/ssl/ptqrshow` → `ptqrlogin` → `ssl.ptlogin2.graph.qq.com/check_sig` → `graph.qq.com/oauth2.0/login_jump` → `authorize` → `u.y.qq.com` `QQConnectLogin.LoginServer/QQLogin`，严格校验官方域名与 state）与各平台 Cookie 导入（`sanitizeCookie` / `importCookie`，凭据校验 + 脱敏 `profile`），`registerPlatformLoginIpc` 注册 `platform:loginStatus / loginQr / loginQrCheck / loginCookie / logout`。渲染层：平台卡片对 `adapter && status==='ready'` 的第三方平台显示「已接入 · 匿名能力」（已登录显示「已接入 · 已登录」+ 脱敏账号）徽章、登录 / 退出登录与「查看已接入能力」按钮；QQ 扫码弹窗展示二维码并轮询状态，Cookie 弹窗提供输入框与弹窗内错误提示；当前平台为 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐 时，音乐库在线搜索改用 `platform:search`，搜索结果行带来源标签，`trackToQueueItem` 保留各自 `platform`，音质下拉显示对应平台标准音质（禁用切换）。
   - **汽水音乐适配器**（`adapters/soda.js`，2027-01-02）：搜索走车机 LunaOpenSDK 公开协议（`open.qishui.com` 领取匿名 `client_token` → `open.douyin.com/api/luna/v1/platform/search/`，`client_token` 只在内存缓存，失效错误码 `28001003 / 28001007 / 28001008 / 10007` 时刷新并最多重试一次；本地随机 19 位 `device_id` 每次进程启动重新生成）；歌曲详情 / 歌词 / 播放链接走 Web 分享页 `beta-luna.douyin.com/luna/h5/seo_track`（无需签名）。歌词把逐字 KRC `[行起始ms,行时长ms]<字偏移,字时长,?>字…` 转为标准 LRC 行时间轴。播放只接受 `https` 且域名为字节 CDN（`douyinvod.com / douyinpic.com / 365yg.com / douyincdn.com / qishui.com`）的 `main_url`，**任何带 `encrypt_info`（CENC-AES-CTR）的档位一律跳过**，无明文档位时返回 403 中文降级；按 `video_meta.bitrate / size` 推算时长，短于曲目时长 85% 时判为官方试听片段并返回 `trial: true` + `trialMessage`（渲染层 toast 说明）。登录仅支持导入官方网页 Cookie（`sessionid / sessionid_ss / sid_tt / sid_guard / uid_tt`），保存在本机 store，搜索 / 详情 / 歌词 / 播放请求可附带该 Cookie（仅 `qishui.com / douyin.com` 官方域名）；不接抖音 OAuth 扫码（需要 ticket-guard P-256 签名与额外凭据存储），PC / App 整曲端点仍需原生签名（`x-helios` / `x-medusa`），会员曲目仍只播放官方试听片段，不解密 DRM、不绕过付费限制。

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
| `%APPDATA%/NeteasePlaylistStudio/studio-config.json` | 多平台会话（`platforms.sessions`：网易云 Cookie / 昵称头像，以及第三方平台 Cookie、脱敏资料与登录方式 `method: 'qr' | 'cookie'`，每平台独立）、配色方案（`theme`）、本地曲库索引（`local`：文件夹 + 曲目标签）、每日推荐歌单与听歌 / 跳过反馈、风格蒸馏设置与历史长歌单（`daily`、`recommend`、`distill` 字段，仅本机） |
| `%APPDATA%/NeteasePlaylistStudio/local-covers/` | 本地音频内嵌封面的缓存图片（`<trackId>.<ext>`），删除曲库后不会自动清理但可手动删除 |
| `文档/NeteasePlaylistStudio/重构报告/<时间戳>/` | `report.md`、`analysis.csv`、`restructured_plan.json` |
| `文档/NeteasePlaylistStudio/风格分组报告/<时间戳>/` | `歌单风格分组.html`、`歌单风格分组.md`、`_state/` |
| `文档/NeteasePlaylistStudio/衔接排序/<时间戳>/` | `sequence_report.md`、`sequence.csv`、`sequence_plan.json`、`sequence_input.json` |

## 测试

- `tests/util.test.js`：Cookie 规范化、歌单输入解析、歌曲百科解析、weapi 输出格式。
- `tests/sequence.test.js`：能量 / 情绪 / 氛围估算、年份换算、衔接特征记录整理。
- `tests/recommend.test.js`：播放行为分类、画像蒸馏、正负反馈降权、候选打分、多样性挑选、跳过原因归纳、听歌总结、有效会话统计、蒸馏里程碑与自动触发状态、配置校验、Store 持久化（`daily / recommend / distill`）与旧配置兼容。
- `tests/updater.test.js`：更新说明清洗与长度限制、中文错误映射、进度数值清理、开发 / 冒烟 / 自定义更新源的支持判定、检查 → 下载 → 安装完整状态流、并发检查去重、失败重试与模拟更新模式、下载中暂停（`CancellationToken` 取消 → `paused` 保留进度、取消错误不降级为 `error`）、`redownload()` 重建连接（新令牌、进度归 0、`downloaded` 拒绝重下）与 `STUDIO_UPDATE_MOCK=paused`。
- `tests/platforms.test.js`：平台元数据与 `adapter / capabilities` 能力矩阵、主题规范化 / 解析、LRC 时间轴与翻译合并、ID3v2 / ID3v1 / FLAC 标签与封面解析、本地扫描与同名 `.lrc` 识别、Store 旧配置迁移 / 多平台会话隔离 / 主题与本地曲库持久化、音质档位、预留账号接口描述。
- `tests/platform-adapters.test.js`：QQ 音乐 / 酷狗 / 酷我 / 汽水适配器（假 fetch 夹具）搜索 / 详情 / 歌词 / 播放链接解析与中文降级（汽水含令牌刷新重试、试听片段标记、CENC 加密档位跳过、http 头合并但丢弃 Cookie）、超时与网络错误归一化、匿名请求不含 Cookie、能力矩阵与 `platforms.js` 一致性、`registerPlatformAdapterIpc` 转发与未知平台拒绝、preload 白名单与 `ipc.js` 接线、渲染层汽水告知 / 平台登录接线断言。
- `tests/platform-login.test.js`：第三方平台登录（Cookie 格式校验与四平台脱敏导入、QQ 扫码 `ptqrshow → ptqrlogin → check_sig → authorize → QQLogin` 全链路 mock 与异常 / 越权跳转拒绝、`platform:login*` IPC 写本机 store 且返回值不含 Cookie、`http.js` 官方域名白名单携带 Cookie、QQ / 酷狗 / 酷我 / 汽水适配器登录态请求与中文降级）。
- `tests/player-detail.test.js`：`normalizeDetailSong` 详情归一化（计数缺失返回 `null`、`liked` 三态、不带出 Cookie）、`likePermission` 只读降级、`player:detail / similar / wiki / like / comments` 的 preload 白名单与主进程注册。
- `tests/ncm.test.js`：构造加密 NCM 夹具验证主密钥 / 元数据 / 封面 / 音频解密、`readNcmHeader` 与 `createNcmAudioStream` 整段 / 分段 Range 解密一致、`scanFolders` 对 `.ncm` 的元数据与封面入库及 Store 字段保留、损坏 `.ncm` 兜底。
- `tests/qmc.test.js`：QMC 静态 / Map v2 / RC4 三种密码的整段往返、任意偏移分块与流式 Range 解密一致、入参不被修改、非法文件中文报错、QTag/songId。
- `tests/other-decoders.test.js`：KGM / KGMA / VPR、KWM、XM、TM 的整段往返、任意偏移分块与流式 Range 一致、格式嗅探、非法文件报错。
- `tests/decoders.test.js`：扩展名注册表、`audio-tags` 的 OGG / M4A / WAV / FLAC 标签与封面解析、QMC MP3 / KWM FLAC / TM M4A 加密文件经 `scanFolders` 解密提取标题 / 歌手 / 专辑 / 封面 / 时长并缓存封面、损坏加密文件退回文件名。
- `tests/find-samples.test.js`：`scripts/find-encrypted-samples.js` 的扩展名 → 解码器族映射、只读扫描与统计（不复制 / 不改动样本）、参数解析。
- `tests/test_python_core.py`：`studio-core` 的 `version` 与 `style-report` 端到端测试。
- `tests/test_sequence.py`：衔接排序的 8 种模式、距离计算、建议文案与输出文件。
- 冒烟测试：设置 `STUDIO_SMOKE=1` 启动应用（窗口隐藏、不抢占前台焦点），主进程在窗口加载完成后写入 `smoke-result.json` 并退出；可选 `STUDIO_SMOKE_EVAL` 在渲染层执行一段 JS 做端到端验证，`STUDIO_SCREENSHOT` 保存截图，`STUDIO_USER_DATA` 可指定隔离的用户数据目录（避免触碰真实登录配置），`STUDIO_UPDATE_MOCK` / `STUDIO_UPDATE_URL` 用于验证应用内自动更新界面与流程。