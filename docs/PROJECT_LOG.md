# 项目日志与交接总结（PROJECT_LOG）

> 本文件是可持久复用的项目「事实底稿 + 交接文档」，用于避免聊天记录被误删或会话丢失后项目上下文断档。
> 所有内容均整理自仓库现存事实（源码、git 历史、CHANGELOG、README、docs、工作流与本地测试实测）；**不包含任何 GitHub PAT、Cookie、密钥或凭据原文**。
>
> - 仓库路径：`D:\DSH-DB\netease-playlist-studio`
> - 远端：`origin https://github.com/Alongti/netease-playlist-studio.git`
> - 当前分支 / HEAD：`main` @ `bbd694b`（v2.0.5 已发布）+ 本地增量 `5052552` feat(platform) 第三方平台登录服务 → `83c1155` feat(renderer) 平台登录 UI → `2c27244` test(platform) 登录测试 → `c83526a` docs 登录说明 + 本次 PROJECT_LOG 文档提交，**未 push、未打 tag、未发布**，见 §11。此前：`bbd694b` = v2.0.5（含汽水匿名适配器与告知）；`7b27199` = v2.0.4；`ec7f28f` docs（R-026/R-027/R-028/R-008）；`3af2dc0` R-027 → `82e8a3a` R-026 → `9269755` R-028；`d0420f0` = v2.0.3；tag `v2.0.1` = `1ddc7b9`；UI 增量 `e3b04fa`
> - 当前版本：`package.json` = `2.0.5`（未升版本），`python/studio_core.py` `VERSION = "2.0.5"`，`renderer/index.html` 页脚 v2.0.5，README 徽章 / 下载名 2.0.5
> - 最后核对：2027-01-02（UTC+8），Node 测试 **128/128** 通过（13 文件），Python 测试 14/14 通过
> - 上次更新：2027-01-02（全部第三方平台接入登录功能：QQ 扫码 + 四平台官方 Cookie 导入 + 适配器 Cookie 白名单 + UI 登录/退出弹窗 + 测试 128 项 + 隐藏冒烟 `smoke-270`，见 §11）

---

## 目录

- [0. 快速事实卡](#0-快速事实卡)
- [1. 项目定位与品牌](#1-项目定位与品牌)
- [2. 版本演进](#2-版本演进)
- [3. v2.0.1 新增内容（完整清单，历史版本）](#3-v201-新增内容完整清单历史版本)
- [4. 目录结构、关键模块职责与导出 API](#4-目录结构关键模块职责与导出-api)
- [5. 测试与隐藏窗口冒烟方法](#5-测试与隐藏窗口冒烟方法)
- [6. 构建 / 打包流程与注意事项](#6-构建--打包流程与注意事项)
- [7. 发布流程与自动更新机制](#7-发布流程与自动更新机制)
- [8. 用户明确偏好与约束](#8-用户明确偏好与约束)
- [9. 已知限制与待办](#9-已知限制与待办)
- [10. 每次重要变更后的日志更新规约](#10-每次重要变更后的日志更新规约)
- [11. 增量变更记录（滚动追加）](#11-增量变更记录滚动追加)
- [12. 工具环境补充 · fastsh](#12-工具环境补充--fastsh)
- [附录 A：关键事实证据索引](#附录-a关键事实证据索引)

---

## 0. 快速事实卡

| 项 | 值 |
|---|---|
| 产品名 / 英文名 | 多平台音乐工作台 · **NeteasePlaylistStudio**（早期名「网易云歌单工作台」） |
| 形态 | Windows 10/11 x64 桌面应用（NSIS 安装包 + 免安装 zip），无移动端 |
| 技术栈 | Electron `45.8.3`（主进程 CommonJS）+ 原生 HTML/CSS/JS 渲染层（CSP `connect-src 'none'`）+ Python 本地核心 `studio-core.exe`（PyInstaller onefile）+ 内嵌 `NeteaseCloudMusicApi@4.34.1`（仅 `127.0.0.1` 动态端口） |
| 运行时依赖 | `electron-updater ^6.8.11`、`NeteaseCloudMusicApi 4.34.1` |
| 开发依赖 | `electron 45.8.3`、`electron-builder 26.18.0` |
| 打包配置 | `electron-builder.yml`：appId `com.github.neteaseplayliststudio`，asar，publish `generic` → GitHub Releases `releases/latest/download` |
| 许可证 | MIT（`LICENSE` © 2026 NeteasePlaylistStudio contributors） |
| 当前版本 | **2.0.3**（`d0420f0` 已发布 v2.0.3；其后的本地增量提交 `3af2dc0` / `82e8a3a` / `9269755` 未 push、未发版、未升版本号） |
| 测试基线 | Node `npm test` = **113 项**（12 文件）；Python `unittest` = **14 项** |
| 数据存放 | `%APPDATA%/NeteasePlaylistStudio/studio-config.json`、`…/local-covers/`；导出文件在 `文档/NeteasePlaylistStudio/` |
| 本地 dist 状态 | 仅到 `1.5.0` 的安装包 / zip / `latest.yml`（v2.0.x 尚未在本地重新打包） |
| 发布方式 | push tag `v*` 触发 `.github/workflows/release.yml`（**必须经用户明确同意**） |

---

## 1. 项目定位与品牌

### 1.1 定位

- **本地优先**的 Windows 音乐工作台：不设服务器、不收集遥测、无需注册任何账号（`docs/PRIVACY.md`）。
- 从 v1「网易云歌单工作台」演化为 v2「**多平台音乐工作台**」：平台独立账号 / 内容 / 配色，内置本地 + 在线统一播放器（音质切换、同步歌词、加密下载文件实时解密播放），并保留风格蒸馏、每日推荐、歌单解析重构、曲风筛选、智能衔接、接口工具等全部能力。
- 品牌文案（v2.0.0 起）：**「音乐工作台 · 多平台 · 听歌蒸馏 · 歌单」**；窗口标题 `音乐工作台 · NeteasePlaylistStudio`（`electron/main.js`）；NSIS 快捷方式与卸载显示名仍为 `网易云歌单工作台`（`electron-builder.yml`，历史兼容命名，非 bug）。
- 应用图标：`build/icon.ico`（由 `scripts/make-icon.py` 用 Pillow 从 `build/icon.png` / `build/icon-src.png` 生成；`icon*.png/ico` 被 `.gitignore` 忽略，CI 打包前现生成）。

### 1.2 平台矩阵（`electron/platforms.js`）

| 平台 id | 名称 | 状态 | 登录方式 | 品牌色倾向 |
|---|---|---|---|---|
| `netease` | 网易云音乐 | `ready`（已接入） | 扫码登录 | 网易云红 |
| `local` | 本地音乐 | `ready`（已接入） | 免登录 | 青绿 |
| `qq` | QQ 音乐 | `ready` + `adapter: true`（匿名 搜索/详情/歌词；登录后可请求播放链接 `UrlGetVkey`） | QQ 扫码登录（`qr`，Cookie 导入兜底） | QQ 绿 |
| `kugou` | 酷狗音乐 | `ready` + `adapter: true`（匿名 搜索；登录后尝试播放链接） | 导入官方网页 Cookie（`cookie`，需 `token + userid`） | 酷狗蓝 |
| `kuwo` | 酷我音乐 | `ready` + `adapter: true`（匿名 搜索/标准码流试听；登录后尝试歌词 `getLrc`） | 导入官方网页 Cookie（`cookie`，需 `kw_token`） | 酷我橙 |
| `soda` | 汽水音乐 | `ready` + `adapter: true`（搜索/详情/歌词/明文播放；会员曲目仅官方 30/60 秒试听片段，CENC 加密流不解密；登录仅保存账号态，不新增播放能力） | 导入官方网页 Cookie（`cookie`，仅账号态；不支持扫码登录） | 汽水紫 |

- 主题：`跟随平台 / 统一配色 / 自定义主色与强调色`，持久化到 `studio-config.json` 的 `theme` 字段，渲染层用 `html[data-platform]` + CSS 变量驱动。
- 第三方平台（R-028 起）：`electron/adapters/*` + `electron/platform-adapters.js` + `electron/platform-login.js`；未登录只发匿名请求，登录后 Cookie 仅保存在本机 store 且只经 `opts.cookie + opts.cookieHosts` 发往对应官方域名（QQ `y.qq.com`、酷狗 `kugou.com`、酷我 `kuwo.cn`、汽水 `qishui.com / douyin.com`），`opts.headers` 中 Cookie 一律丢弃，不绕过付费 / 签名 / DRM；实际可用能力看 `platforms.js` 的 `capabilities` / `capabilitiesLoggedIn`，探测与登录实测记录见 `docs/NETWORK_PROBE.md`。汽水音乐自 2027-01-02 起 `ready` / `adapter: true`（车机公开协议匿名搜索 + Web `seo_track` 详情 / 歌词 / 明文 m4a），完整使用仍需官方客户端 / 登录官方账号。
- 自有账号体系（`electron/account.js`、`account:*` 通道）为预留接口，`register/login` 返回 501，当前不联网。

### 1.3 功能页面（共 10 个标签页，`renderer/index.html` 的 `[data-tab]`）

| `data-tab` | 页面 | 说明 |
|---|---|---|
| `distill` | 风格蒸馏（默认落地页） | 长期风格长歌单：蒸馏进度 / 里程碑 / 历史 5 份 / 存为网易云歌单 |
| `daily` | 每日推荐 · 听歌蒸馏 | 每天 20 首、内置 `<audio>` 计时、总结与跳过原因反馈 |
| `library` | 音乐库 | 本地曲库（含全部加密格式）+ 在线搜索试听（当前平台为 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐 时走对应平台接口，已登录随官方域名携带登录 Cookie）+ 同步歌词 |
| `platforms` | 平台与外观 | 6 平台切换 / 登录与退出登录（QQ 扫码、酷狗/酷我/汽水导入 Cookie）/ 配色方案 / 能力说明（`查看已接入能力`，登录后能力标 `登录✓`） |
| `refactor` | 解析与重构 | 歌单解析、语种×年代等 5 种分组、Markdown/CSV/JSON 报告、一键新建歌单 |
| `classify` | 曲风标签筛选 | 歌曲百科曲风/标签/语种/BPM/年份/能量/氛围筛选与导出 |
| `picker` | 歌单筛选器 | 手动勾选、按歌手屏蔽、一键新建歌单 |
| `sequence` | 智能衔接 | 7 维度听感距离、8 种衔接模式、报告导出、按序新建歌单 |
| `style` | 风格分组报告 | 全库合并去重按曲风生成 HTML/MD 核对报告（只读） |
| `api` | 接口工具 | 本地接口服务状态、搜索、详情+百科+歌词、歌手热门、排行榜、候选篮 |

> 底部全局迷你播放器（播放/暂停/上下首/进度/音量/音质/歌词）不属于标签页，跨页持续播放；R-026 起点击每日推荐卡片或迷你播放器主体会打开全屏「歌曲详情」覆盖层（`#detail-overlay`，黑胶封面 + 歌词/百科/相似推荐 + 底部完整播控栏）。

---

## 2. 版本演进

> 时间均为 `CHANGELOG.md` / git 记录（UTC+8）。标注的测试数为该版本 CHANGELOG 记载的 Node 测试数（v2.0.3 发布后本地增量为实测 **113**）。

| 版本 | 日期 | 主题（一句话） | Node 测试 | 关键内容 |
|---|---|---|---|---|
| **v1.0.0** | 2026-12-30 | 首个公开版本：网易云歌单工作台 | — | 扫码登录；解析与重构（语种×年代 / 语种 / 年代 / 去重 / 不分组，Markdown+CSV+JSON）；曲风标签筛选（歌曲百科）；歌单筛选器；风格分组报告（HTML/MD，只读）；NSIS 安装包 + 免安装 zip；内嵌本地接口服务（127.0.0.1）；本地核心 `studio-core.exe`（PyInstaller） |
| **v1.1.0** | 2026-12-30 | 智能衔接 + 接口工具 | — | 新增独立「智能衔接」页与 `studio-core sequence`（7 维度听感距离、8 种衔接风格、衔接度/等级/过渡建议、导出报告/新建歌单）；能量/情绪/氛围估算（`electron/sequence.js`）；图形化接口工具 + 候选篮；筛选增强（年份、氛围、排序）；`STUDIO_SMOKE=1` 改为隐藏窗口运行，不抢焦点 |
| **v1.2.0** | 2026-12-31 | 圆角柔和视觉改版 | — | 四级圆角令牌 + 悬浮侧栏 / 胶囊顶栏 / 径向渐变背景，纯 CSS、零新依赖；修复隐藏窗口截图（`STUDIO_SMOKE`+`STUDIO_SCREENSHOT` 改离屏渲染 + 超时保护） |
| **v1.3.0** | 2026-12-31 | 每日推荐 · 听歌蒸馏 | 25 | `electron/recommend.js` 纯函数；每天 20 首（最近播放种子 + 相似歌曲 + 每日推荐 + 私人 FM，52/48 打分 + 多样性约束）；内置 `<audio>` 真实计时分类（听完/听了一段/短听/跳过/无法播放）；总结与 11 类跳过原因追问、负反馈降权；`daily:*` 通道与 `daily:progress`；`STUDIO_USER_DATA` 隔离 userData |
| **v1.4.0** | 2026-12-31 | 风格蒸馏主页 + 长期风格长歌单 | 31 | 有效蒸馏次数与里程碑（3/5/7/10 次，默认 7）；达标自动后台蒸馏长歌单（30/50/80 首，默认 50，保留最近 5 份）；`distill:*` 通道与 `distill:progress/done/error` 事件；`studio-config.json` 新增 `distill` 字段；默认落地页改为风格蒸馏 |
| **v1.5.0** | 2026-12-31 | 应用内自动更新 | 40 | `electron/updater.js` 封装 `electron-updater`（generic 源 → GitHub Releases `latest.yml`）；启动 4s 后静默检查、每 6h 一次；顶栏更新胶囊 + 更新说明/进度/重试；`update:*` 通道与 `update:status`；`STUDIO_UPDATE_MOCK` / `STUDIO_UPDATE_URL` 冒烟支持；修复 `make-icon.py` 在 Windows runner cp1252 下中文输出 `UnicodeEncodeError`；CI 去掉 npm cache（`package-lock.json` 被忽略） |
| **v2.0.0** | 2027-01-01 | 多平台音乐工作台（平台切换 / 主题 / 音乐库 / 统一播放器） | 55 | `platforms.js`、`store.js` 多平台会话 `platforms:{active,sessions}` + 旧配置自动迁移、`theme` 字段；`local-library.js`（ID3v2/v1、FLAC、同名 `.lrc`、封面缓存）、`lyrics.js`（LRC 时间轴 + 翻译）、`account.js`；`studio-local://` 特权协议；统一播放器：`player:qualities / player:url / player:lyric`（网易云四档音质 + 本地源文件）；`tests/platforms.test.js`（15 项） |
| **v2.1.0** | 2027-01-01 | 网易云 `.ncm` 内置解码 | 61 | 新增 `electron/ncm.js`（主密钥/元数据/封面/RC4 变体密钥流）；`local-library` 扫描 `.ncm` 只读文件头写入 `encrypted:'ncm'`、`format`、`durationMs`；`main.js` `serveNcmTrack` 按 Range 边读边解密；`tests/ncm.test.js`（6 项） |
| **v2.0.1** | 2027-01-01 | 多平台加密下载格式内置解码 + 内嵌元数据与封面解析（tag `v2.0.1` = `1ddc7b9`，已发布） | **83** | QMC / KGM / KWM / XM / TM 解码器、`decoders.js` 统一注册表、`audio-tags.js`、`local-library` 全加密后缀扫描、`main.js` 通用 `serveEncryptedTrack`、`ipc.js`/`store.js`/`renderer` 通用化；`vendor/kgm-mask.bin`；新增 3 个测试文件（8+6+8 项）；详见第 3 节 |
| **v2.0.2** | 2027-01-01 | 启动自检版本并提醒用户 + README 文案改精简图示化清单（**当前 HEAD `24c3a31`**，仅本地提交并 push main，未打 tag、未打包发布） | **85** | R-023：`electron/updater.js` 状态新增 `startup` 标记，`start()` 首次自动检查 `check({ manual:false, startup:true })`（周期 / 手动保持 `startup:false`，冒烟 mock `not-available` 同样走启动自检流）；`renderer/app.js` `handleUpdateTransition` 启动自检完成时 toast「已是最新版本 vX.Y.Z」/ 发现新版本沿用顶栏胶囊并 toast「发现新版本 vX，点击右上角即可更新」/ 失败 toast 中文错误；`tests/updater.test.js` +2（9→11，Node 共 85）；R-022：README 文案改版（`✨ 特性` + emoji 短句清单，保留全部关键事实与结构）；版本号新规 2.0.2（package.json / studio_core.py / index.html / README 徽章与下载名）；同步 CHANGELOG [2.0.2] / README / docs/ARCHITECTURE.md §4.4 第 3 点；详见 §11 |

### 2.1 版本命名缘由（重要，勿踩坑）

- 实际提交顺序：`v2.0.0`（`f196d5e`）→ NCM 解码提交 `ad8fd6c`（**打的是 tag `v2.1.0`**）→ 多平台解码提交 `1ddc7b9`（**打的是 tag `v2.0.1`**）→ 隐藏账号卡片 `e3b04fa` → 启动自检 + README 文案改版 `24c3a31`（**v2.0.2，当前 HEAD，无 tag**）。
- 即：先按 2.1.0 准备了 NCM 解码，随后**按用户要求以 2.0.1 版本号发布**（`CHANGELOG.md` [2.0.1]「变更」原文：「版本号升级到 2.0.1（按用户要求以此版本号发布）」）。所以 2.0.1 在语义化版本号上小于 2.1.0，但内容上**包含** 2.1.0 的 NCM 解码并新增 5 个解码器。
- **版本号新规（用户约定，v2.0.2 起生效）**：从 v2.0.1 起始，后续新版本按 **v2.0.2、v2.0.3…** 顺序递增，不再跳到 v2.1.x / v2.2.x。
- **风险提示**：仓库仍保留历史上更早的 tag `v2.1.0`（指向 `ad8fd6c`，落后于 main）。不要从 `v2.1.0` 标签构建/发布，否则产物会缺失 v2.0.1 之后的全部内容；按新规 v2.0.2 之后应为 v2.0.3。
- 当前状态：`HEAD` / `origin/main` = `24c3a31`（v2.0.2，**无 tag**）；最近 tag 仍为 `v2.0.1`（`1ddc7b9`）；工作区仅 `docs/PROJECT_LOG.md` 有未提交修改（见 §12.6）；未跟踪 `build/`、`NeteasePlaylistStudio/`、`docs/REQUIREMENTS_BACKLOG.md`。

---

## 3. v2.0.1 新增内容（完整清单，历史版本）

提交 `1ddc7b9`（tag 对象 `8cbe749`）：「v2.0.1: 多平台加密下载格式内置解码 + 内嵌元数据与封面解析」，相对 `v2.0.0`（`f196d5e`）共 **25 个文件变更、+3450 / −51 行**。

### 3.1 新增解码器（纯 Node，无原生依赖，不联网，不落盘解密副本）

| 文件（行数） | 格式 | 结构 / 算法要点 | 限制 |
|---|---|---|---|
| `electron/qmc.js`（706） | QQ 音乐 QMC：`.qmc0 .qmc2 .qmc3 .qmcflac .qmcogg .qmcra .qmca .bkcmp3 .bkcflac .tkm .mflac .mflac0 .mflac1 .mgg .mgg0 .mgg1 .mggl` | 按 unlock-music JS 算法移植：静态密钥（v1 位置相关异或）、Map v2 短密钥（≤300 字节）、RC4 v2 长密钥（>300 字节，首段 0x80、分段 5120）；EKey 派生 = Base64 → 8 字节头 + Tencent TEA-CBC（`simpleMakeKey(106,8)` 生成 16 字节密钥交错）；尾部封装判定 QTag（大端 keySize，含 EKey + songId）/ 传统 LE keySize / STag；`readQmcHeader` 只读文件尾与密钥片段，`createQmcStream` 按 Range 流式解密 | **仅单层 V1 TEA EKey**；`QQMusic EncV2,Key:` 双层加密 EKey 与需联网取密钥的 STag 尾部不支持，遇到直接抛明确中文错误；`qmcra` 无可靠格式依据 → 格式返回空串由嗅探兜底；`qmca` 推断为 `m4a` |
| `electron/kgm.js`（348） | 酷狗 `.kgm .kgma .vpr` | 16 字节魔数（`KgmHeader` / `VprHeader`）；`0x10` 起 u32LE = `headerLen`（音频起始偏移）；`0x1c..0x2c` 16 字节构造 17 字节 `key1`（末字节 0）；`med8 = key1[pos%17] ^ c; med8 ^= (med8&0xf)<<4; msk8 = MASK_PRE_DEF[pos%272] ^ MaskV2[pos>>4]; msk8 ^= (msk8&0xf)<<4; plain = med8 ^ msk8`；VPR 额外 `^ VPR_MASK_DIFF[pos%17]` 与 nibble swap；掩码 `electron/vendor/kgm-mask.bin` 惰性读取 | 4 MiB 掩码覆盖约 **67.1 MiB** 音频，超出沿用上游「越界取 0」语义；必须随包分发 `vendor/kgm-mask.bin`（`files: electron/**` 已包含） |
| `electron/kwm.js`（203） | 酷我 `.kwm` | 头部魔数 `yeelion-kuwo-tme`（16B）→ 保留区 `0x10..0x18` → 8 字节文件密钥（u64LE，`0x18..0x20`）→ 保留区至 `0x400` → 音频从 `0x400` 起；密钥转十进制字符串 → `trimKey`（>32 取前 32、<32 用自身补齐、=32 不变）→ 与预置 `PRE_DEFINED_KEY = "MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk"` 逐字符 XOR 得 32 字节掩码 → 音频逐字节 `^ mask[rel % 32]` | **不含 raw AAC 兼容分支**；仅识别 `yeelion-kuwo-tme` 头 |
| `electron/xm.js`（171） | 虾米 `.xm` | 头 0x10 字节：`0x00..0x03` 魔数 `ifmt`；`0x04..0x07` 类型 ASCII（`' WAV' / 'FLAC' / ' MP3' / ' A4M'`）；`0x08..0x0B` 固定 0xFE×4；`0x0C..0x0E` 小端 24bit `dataOffset`；`0x0F` 密钥；音频自 `0x10` 起，相对偏移 `< dataOffset` 原样、`>= dataOffset` 按 `(b - key) ^ 0xff` 解密 | `FILE_TYPE_MAP` 仅 WAV / FLAC / MP3 / A4M（m4a） |
| `electron/tm.js`（135） | QQ TM：`.tm0 .tm2 .tm3 .tm6` | 本质是缺 `ftyp` 头的 M4A：校验长度，将前 8 字节替换为 `TM_HEADER = 00 00 00 20 66 74 79 70`（大端 ftyp box 长度 0x20），相对偏移 ≥ 8 保持原样，得到标准 m4a | 仅 `.tm0/.tm2/.tm3/.tm6` |
| `electron/ncm.js`（282，v2.1.0 引入，v2.0.1 纳入统一注册表；283 行左右） | 网易云 `.ncm` | 魔数 `CTENFDAM` → 主密钥（异或 0x64 → AES-128-ECB `hzHRAmso5kInbaxW` → 去 17 字节前缀 `neteasecloudmusic`）→ 元数据（异或 0x63 → 去 `163 key(Don't modify):` → Base64 → AES-128-ECB `#14ljk_!\]&0U<'( ` → 去 `music:` → JSON）→ CRC(4)+保留(5) → 4 字节封面长度 + 封面 → 音频；RC4 变体 KSA 生成 256 字节 keyBox，位置相关密钥流异或 | 见 v2.1.0 条目；无已知未支持项（损坏文件退回文件名） |

### 3.2 统一注册表 `electron/decoders.js`（159 行）

- 常量：`KINDS = ['ncm','qmc','kgm','kwm','xm','tm']`、`KIND_LABELS`、`MIME_BY_FORMAT`（mp3/flac/ogg/opus/wav/m4a/aac/wma/aiff）。
- 统一 header：`{ kind, filePath, format, audioOffset, audioSize, ...解码器内部状态 }`；`format` 缺失时用 `audioTags.sniffFormat(readDecryptedRange(…,0,64))` 嗅探补全，最终兜底 `mp3`。
- 导出：
  - `isEncryptedKind(kind)` / `decoderKindForPath(filePath)` / `isEncryptedPath(filePath)` / `kindLabel(kind)` / `mimeForFormat(format)`
  - `readDecryptHeader(filePath[, kindHint])` → header（校验 `audioSize > 0`，否则抛「加密文件没有可播放的音频数据」）
  - `decryptChunk(header, chunk, audioRelativeOffset=0)` → Buffer（不修改入参）
  - `readDecryptedRange(filePath, header, start, length)` → Buffer（同步随机读取并解密）
  - `createDecryptStream(filePath, header, start=0, end=null)` → Node `Transform`（`end` 含端点）

### 3.3 内嵌元数据与封面解析 `electron/audio-tags.js`（328 行）

- 纯函数补充模块：MP3（ID3v2 / ID3v1 / APIC）与 FLAC（VORBIS_COMMENT / PICTURE）复用 `local-library.js` 解析器；本文件新增 OGG（Vorbis Comment / OpusTags + `METADATA_BLOCK_PICTURE` / `COVERART` 封面）、M4A/MP4（`moov → udta → meta → ilst`：`©nam/©ART/©alb/©day/covr`）、WAV（RIFF `LIST INFO`：INAM/IART/IPRD/ICRD 与时长）、格式嗅探（mp3/flac/ogg/m4a/wav/wma/aac）与 FLAC 时长（STREAMINFO）。
- 导出：`sniffFormat, sniffImageMime, parseFlacPicture, parseVorbisCommentBlock, parseOggTags, parseMp4Tags, parseWavInfo, flacDurationMs, wavDurationMs`。

### 3.4 `electron/local-library.js` 改动（+117 行）

- `AUDIO_EXTS` 纳入全部加密后缀：通用 `.mp3 .flac .wav .m4a .aac .ogg .opus .wma .ape .aiff .aif` + `.ncm` + QMC 系 + `.kgm .kgma .vpr .kwm .xm .tm0 .tm2 .tm3 .tm6`。
- `scanFolders` 分支：
  - `encKind === 'ncm'`：`ncm.readNcmHeader` + `metaToTrackMeta` 取标题/歌手/专辑/时长/码率/格式/封面（沿用 v2.1.0 逻辑）。
  - 其它 `encKind`（qmc/kgm/kwm/xm/tm）：`decoders.readDecryptHeader` → 新增 `extractDecryptedTags(filePath, header)`。
  - 失败（损坏或缺少内嵌密钥如 STag）静默回退文件名，**不阻塞扫描**，播放时再报明确错误。
- `extractDecryptedTags` 读取上限：解密头部最多 512 KiB；MP3 含 ID3v2 时按标签长度最多扩到 12 MiB，并读末尾 128 字节 ID3v1 兜底；FLAC 最多 4 MiB（VORBIS_COMMENT/PICTURE/STREAMINFO）；OGG 最多 1 MiB；M4A 最多 4 MiB，头部找不到 `moov` 时再读尾部 4 MiB；WAV 读 LIST INFO 与时长；`ncm` 直接返回空（由 NCM 元数据路径负责）。
- 曲目索引字段：`{ id, platform:'local', path, title, artist, album, year, ext, format, encrypted, size, durationMs, coverExt, hasLyrics, addedAt }`；封面缓存至 `userData/local-covers/<trackId><ext>`。
- 新增导出：`extractDecryptedTags`（其余导出不变，见 §4.2）。

### 3.5 `electron/main.js` 改动（+33 行）

- 引入 `decoders`；新增 `encryptedHeaderCache`（Map，最多 24 条，键按 `path + mtimeMs + size + kind` 校验失效）与 `getEncryptedHeader(track)`。
- **NCM 专用 `serveNcmTrack` 升级为通用 `serveEncryptedTrack(track, request)`**：
  - 解析 `Range: bytes=a-b` 与后缀范围，返回 `200` / `206`（含 `Content-Range: bytes s-e/total`）/ 越界或 `audioSize<=0` 返回 `416`；
  - `Content-Type` 由 `decoders.mimeForFormat(header.format)` 给出；`Content-Length`、`Accept-Ranges: bytes`、`Cache-Control: no-store`；
  - 流由 `decoders.createDecryptStream(track.path, header, start, end)` 生成并 `Readable.toWeb` 返回。
- `studio-local://` 协议：`track/<id>` 时若 `track.encrypted || decoders.isEncryptedPath(track.path)` 走 `serveEncryptedTrack`；否则 `net.fetch(pathToFileURL(file))`；`cover/<id>` 读 `userData/local-covers/<id><coverExt>`；不在曲库索引的 id 返回 404（不暴露任意路径）。
- `STUDIO_SMOKE` 隐藏窗口与 `STUDIO_SCREENSHOT` 离屏截图逻辑不变（见 §5）。

### 3.6 `electron/ipc.js` 改动（+15 行）

- `player:url`（`platform === 'local'`）：若 `t.encrypted`，先 `decoders.kindLabel` + `decoders.readDecryptHeader(t.path, t.encrypted)` 校验；失败抛出 `「<KIND> 文件已损坏或无法解码：<原因>（<标题/路径>）」`；成功返回 `{ url:'studio-local://track/<id>', platform:'local', quality:'source', qualityLabel:'<KIND> 解码 · <FORMAT>', br:0, decoded:true }`（非加密为 `本地源文件`）。
- `local:scan` 仍调用 `localLibrary.scanFolders(list, { coverDir: coverDir(), onProgress })`，通过 `local:progress` 推送进度。

### 3.7 `electron/store.js` 改动（+2 行）

- `normalizeLocal` 白名单：`encrypted` 仅保留 `ncm | qmc | kgm | kwm | xm | tm`，其余置空；`format`、`durationMs`、`coverExt`、`hasLyrics` 等字段保留。

### 3.8 渲染层改动（`renderer/app.js` +4、`renderer/index.html` +2）

- 本地曲库列表格式标签：加密曲目显示 `${ext.toUpperCase()}→${format.toUpperCase()}`（如 `MFLAC→FLAC`、`KWM→FLAC`、`TM2→M4A`、`NCM→FLAC`），`title` 悬停提示「平台加密文件，播放时由内置解码器实时解密」。
- 播放器音质栏：`${KIND} 解码 · ${FORMAT}`（如「QMC 解码 · MP3」「NCM 解码 · FLAC」）。
- `index.html` 仅版本号/文案更新（CSP 未放宽）。

### 3.9 版本、文档与第三方声明

- `package.json` 版本 → `2.0.1`（description 扩展为列出全部解码格式）；`python/studio_core.py` `VERSION = "2.0.1"`。
- 同步更新：`CHANGELOG.md`（[2.0.1] 条目）、`README.md`（徽章、功能表、使用说明、项目结构）、`docs/ARCHITECTURE.md`（§4.2 多平台解码）、`docs/PRIVACY.md`（本机解密不落盘）、`SECURITY.md`（解码器纯 Node 不联网、掩码静态随包、QMC 双层/STag 不支持说明）、`THIRD_PARTY_NOTICES.md`（unlock-music MIT：算法改写 + `kgm-mask.bin` 原样取自 `public/static/kgm.mask`）。

### 3.10 `electron/vendor/kgm-mask.bin`

- 大小：**4,194,304 字节（4 MiB）**，静态二进制数据，随应用分发、启动时不下载。
- SHA256（本次实测 `Get-FileHash`）：`BAB00C803A80E1C48BF9B64AB40D12FCB37544E4E3E02FAADAEA73F76F498FC1`（CHANGELOG 中简写为 `BAB00C80…8FC1`）。
- 来源：unlock-music 仓库 `public/static/kgm.mask`（MIT，见 `THIRD_PARTY_NOTICES.md` 第 3 条）。

### 3.11 v2.0.1 新增测试与验证记录

- 新增：`tests/qmc.test.js`（8 项：静态/Map v2/RC4 整段往返、任意偏移分块、流式 Range 一致、入参不被修改、QTag/songId、非法文件中文报错）、`tests/other-decoders.test.js`（6 项：KGM/KGMA/VPR、KWM、XM、TM 往返、分块与 Range 一致、格式嗅探、非法文件报错）、`tests/decoders.test.js`（8 项：扩展名注册表、OGG/M4A/WAV/FLAC 标签解析、QMC MP3 / KWM FLAC / TM M4A 经 `scanFolders` 解密提取标题/歌手/专辑/封面/时长并缓存封面、损坏加密文件退回文件名）。
- `npm test` 总计 **83 项**（本次实测 83 pass / 0 fail）。
- CHANGELOG 记录的隐藏窗口冒烟（2027-01-01）：`build/smoke-220-eval.js` 在隔离 userData 下调用 `local:scan` 扫描 `build/smoke-220-music` 夹具（含真实音频结构的 KWM、QMC、TM 自造夹具），经 `player:url` 校验文案并用 `<audio>` 探测；结果：KWM 加密的真实 WAV 经 `studio-local://` 流式播放时长 0.6s 正确，曲库标签（`KWM→WAV` 等）与「QMC 解码 · MP3」等文案正确，渲染层 0 报错，产物 `build/smoke-220.json`。
- 测试与冒烟夹具均为**自造加密样本**，仓库不含真实版权音乐；真实版权样本**未做端到端验证**（CHANGELOG 已注明）。

---

## 4. 目录结构、关键模块职责与导出 API

### 4.1 顶层结构

```
netease-playlist-studio/
├─ electron/                  Electron 主进程（CommonJS）
│  ├─ main.js                 入口：单实例、窗口、CSP/权限、studio-local:// 协议、加密曲目流式解密、冒烟钩子
│  ├─ preload.js              contextBridge 白名单（INVOKE_CHANNELS / EVENT_CHANNELS）
│  ├─ ipc.js                  全部 IPC 处理器（登录、歌单、筛选、衔接、每日推荐、蒸馏、更新、平台、本地曲库、播放器、导出）
│  ├─ api-server.js           进程内启动 NeteaseCloudMusicApi（127.0.0.1，端口 3000/3011-3016/3018-3020 自动挑选）
│  ├─ netease.js              网易云业务封装（读取经本地 API，写入走 weapi；搜索/详情/歌词/歌手/榜单/最近播放/相似/每日推荐/FM/播放链接）
│  ├─ weapi.js                weapi 签名（AES/RSA）
│  ├─ store.js                本地配置读写与规范化（cookie、platforms、theme、local、daily、recommend、distill）
│  ├─ platforms.js            6 平台注册表（含 adapter / capabilities）+ 主题规范化
│  ├─ platform-adapters.js    第三方平台适配器注册、能力矩阵与 IPC（platform:adapterInfo / search / songDetail / songUrl / lyric）
│  ├─ adapters/               http.js + qq.js / kugou.js / kuwo.js / soda.js（匿名公开接口，无 Cookie）
│  ├─ lyrics.js               LRC 解析与翻译合并
│  ├─ local-library.js        本地曲库扫描、ID3v2/v1/FLAC 解析、同名 .lrc、加密文件元数据提取
│  ├─ audio-tags.js           解密后容器嗅探 + OGG/M4A/WAV/FLAC 标签/封面/时长
│  ├─ decoders.js             加密解码器统一注册表
│  ├─ ncm.js / qmc.js / kgm.js / kwm.js / xm.js / tm.js   各平台解码器
│  ├─ vendor/kgm-mask.bin     酷狗 KGM 掩码（4 MiB 静态数据）
│  ├─ recommend.js            每日推荐 + 风格蒸馏纯函数（画像/打分/挑选/反馈/里程碑）
│  ├─ sequence.js             能量/情绪/氛围估算纯函数
│  ├─ updater.js              应用内自动更新控制器（状态机含 paused / 下载暂停与重下 / IPC / 模拟模式）
│  ├─ account.js              自有账号体系预留描述
│  ├─ python.js               解析并调用 studio-core（packaged → resources/core/studio-core.exe；dev → python/dist/studio-core.exe → STUDIO_PYTHON/python 源码）
│  └─ util.js                 通用工具（Cookie 规范化、歌单来源解析、百科摘要解析等）
├─ renderer/                  原生 HTML/CSS/JS（app.js ≈155KB、index.html ≈47KB 含 CSP、styles.css ≈54KB）
├─ python/                    本地计算核心（studio_core.py / refactor.py / sequence.py / references/）
├─ scripts/                   build-core.mjs（PyInstaller 打包）、make-icon.py（Pillow 生成图标）、find-encrypted-samples.js（只读扫描真实加密样本，R-008）
├─ tests/                     Node 12 个测试文件（119 项）+ Python 2 个测试文件（14 项）
├─ docs/                      ARCHITECTURE.md、PRIVACY.md、NETWORK_PROBE.md（R-028 平台接口匿名探测记录）、screenshot-*.png、PROJECT_LOG.md（本文件）
├─ .github/workflows/         ci.yml（测试 + 语法检查）、release.yml（tag v* 发布）
├─ build/                     （未跟踪）图标源图、历史打包日志、冒烟夹具/结果/截图
├─ dist/                      （被忽略）electron-builder 产物；当前仅到 1.5.0
├─ NeteasePlaylistStudio/     （未跟踪）本机安装目录（NSIS 安装结果）
├─ electron-builder.yml / package.json / package-lock.json（被忽略）
├─ CHANGELOG.md / README.md / SECURITY.md / THIRD_PARTY_NOTICES.md / LICENSE / CONTRIBUTING.md / CODE_OF_CONDUCT.md
└─ smoke-dev.json / smoke-packaged.json（历史冒烟配置样本）
```

### 4.2 Electron 模块导出 API 摘要

| 模块 | 导出 |
|---|---|
| `main.js` | 无（入口；内部函数 `serveEncryptedTrack`、`getEncryptedHeader`、`registerLocalMediaProtocol`、`createWindow`） |
| `preload.js` | `window.studio.invoke(channel, payload)` / `window.studio.on(channel, cb)`（白名单见源文件 65 个 invoke 通道 + 10 个事件通道：`classify:progress, playlist:progress, sequence:progress, daily:progress, distill:progress, distill:done, distill:error, update:status, local:progress, task:log`） |
| `ipc.js` | `registerIpc, runPool, chunk`（注册的通道：`app:info`、`update:*`（含 `update:pause / update:redownload`）、`platforms:list/platform:setActive/theme:get/theme:set` + 适配器 `platform:adapterInfo/search/songDetail/songUrl/lyric`、`local:*`、`player:*`（含 `player:detail/similar/wiki/like/comments`）、`account:*`、`auth:*`、`playlists:list/playlist:get/create/delete`、`classify:fetch`、`daily:*`、`distill:*`、`refactor:run`、`style:run`、`sequence:run`、`api:*`、`export:text`、`shell:*`） |
| `store.js` | `Store` 类 + `normalizeRecommend, normalizeDistill, normalizePlatforms, normalizeLocal`；属性 `cookie/profile/platforms/theme/local/daily/recommend/distill`，方法 `setSession/clearSession/setPlatform/setPlatformSession/getPlatformSession/setTheme/setLocal/setDaily/setRecommend/setDistill/save` 等 |
| `platforms.js` | `PLATFORMS, THEME_MODES, isPlatformId, normalizePlatformId, getPlatform, listPlatforms, normalizeCustomColors, normalizeTheme, resolveThemePlatform, isHexColor`（每平台含 `adapter / capabilities`） |
| `platform-adapters.js` | `AdapterError, ADAPTER_DEFS, CAPABILITY_KEYS, createPlatformAdapters, platformCapabilities, registerPlatformAdapterIpc` |
| `adapters/*.js` | `http.js`（可注入 fetch、超时、UA/Referer、可合并自定义匿名协议头且丢弃 Cookie / Set-Cookie、JSON/JSONP 解析、错误归一化）；`qq.js / kugou.js / kuwo.js`（搜索 / 详情 / 歌词 / 播放链接匿名适配）；`soda.js`（匿名车机 LunaOpenSDK 搜索 + Web `seo_track` 详情 / 歌词 / 明文 m4a；导出 `createSodaAdapter, CAPABILITIES, coverUrlFrom, parseSodaLyric, estimateDurationMs, isEncryptedEntry, isAllowedMediaUrl`；`{ id, name, capabilities, search, songDetail, songUrl, lyric, playlist }`） |
| `lyrics.js` | `parseLrc, buildLyricBundle` |
| `local-library.js` | `AUDIO_EXTS, fileId, parseFileName, parseId3v2, parseId3v1, parseFlac, extractTags, extractDecryptedTags, listAudioFiles, lyricsPathFor, readLyrics, coverExtFor, scanFolders` |
| `audio-tags.js` | `sniffFormat, sniffImageMime, parseFlacPicture, parseVorbisCommentBlock, parseOggTags, parseMp4Tags, parseWavInfo, flacDurationMs, wavDurationMs` |
| `decoders.js` | `KINDS, KIND_LABELS, isEncryptedKind, decoderKindForPath, isEncryptedPath, kindLabel, mimeForFormat, decryptChunk, readDecryptedRange, readDecryptHeader, createDecryptStream` |
| `ncm.js` | `NCM_MAGIC, isNcmBuffer, isNcmPath, decryptKey, decryptMeta, buildKeyBox, xorKeystream, sniffImageMime, mimeForFormat, normalizeFormat, metaToTrackMeta, parseNcmBuffer, readNcmHeader, createNcmAudioStream` |
| `qmc.js` | `EXT_FORMAT_MAP, isQmcPath, qmcFormatForPath, sniffAudioExt, TeaCipher, QmcStaticCipher, QmcMapCipher, QmcRC4Cipher, simpleMakeKey, decryptTencentTea, deriveQmcKey, parseQmcFooter, readQmcHeader, decryptQmcChunk, createQmcStream, decodeQmcBuffer` |
| `kgm.js` | `KGM_HEADER, VPR_HEADER, VPR_MASK_DIFF, MASK_PRE_DEF, MASK_FILE, isKgmPath, sniffAudioFormat, audioMimeType, loadMask, getMaskByte, decryptKgmChunk, readKgmHeader, createKgmStream, decodeKgmBuffer` |
| `kwm.js` | `MAGIC_HEADER, PRE_DEFINED_KEY, AUDIO_OFFSET, isKwmPath, trimKey, createMaskFromKey, sniffKwmFormat, decryptKwmChunk, readKwmHeader, createKwmStream, decodeKwmBuffer` |
| `xm.js` | `MAGIC_HEADER, FILE_TYPE_MAP, AUDIO_OFFSET, isXmPath, parseXmHeader, decryptXmChunk, readXmHeader, createXmStream, decodeXmBuffer` |
| `tm.js` | `TM_HEADER, HEADER_LENGTH, isTmPath, decryptTmChunk, readTmHeader, createTmStream, decodeTmBuffer` |
| `netease.js` | `API_BASE(get)/setApiBase, NeteaseError, apiGet, weapiPost, account, userPlaylists, playlistDetail, wikiSummary, createPlaylist, addTracks, deletePlaylist, getCsrf, sleep, normalizeSong, searchSongs, songDetailSongs, songYearMap, lyric, searchArtists, artistHotSongs, toplist, recentSongs, similarSongs, recommendSongs, personalFm, songUrl, QUALITY_LEVELS, normalizeQuality`（R-026 新增：`normalizeDetailSong, likePermission, songRedCount, songLikeCheck, songLike, songComments`） |
| `recommend.js` | `DAY_MS, REASON_OPTIONS, REASON_KEYS, REASON_LABELS, PLAY_STATUSES, DISTILL_DEFAULTS, DISTILL_THRESHOLD_OPTIONS, DISTILL_LENGTH_OPTIONS, localDateStr, classifyPlayStatus, mergePlayStatus, toFeatureTrack, buildTasteProfile, sourceScore, tasteScore, feedbackPenalty, scoreCandidate, selectDailyTracks, suggestFactors, summarizeSession, summarizeProfile, describeReasons, sanitizeReasons, mapLookup, hash01, normalizeDistillConfig, sessionPlayedCount, countValidSessions, distillState, buildDistillTitle` |
| `sequence.js` | `GENRE_PROFILES, TAG_PROFILES, MOOD_LABELS, estimateFeatures, moodOf, yearFromPublishTime, buildSequenceTrack, clamp01, round2, uniqStrings` |
| `updater.js` | `createUpdater, registerUpdaterIpc, createBaseState, normalizeReleaseNotes, friendlyUpdateError, sanitizeProgress`（R-027：updater 实例新增 `pause()` / `redownload()`，快照新增 `canPause / canRedownload / canResume`，IPC 新增 `update:pause` / `update:redownload`） |
| `account.js` | `RESERVED_ENDPOINTS, RESERVED_SYNC_FIELDS, accountState, accountUnsupported` |
| `api-server.js` | `startApiServer, DEFAULT_PORTS` |
| `python.js` | `resolveCore, runCore` |
| `util.js` | `normalizeCookieString, parsePlaylistSource, parseWikiSummary, chunk, splitSongTag` |
| `weapi.js` | `weapi, aesEncrypt, rsaEncrypt, randomKey, MODULUS, PUBKEY, PRESET, IV` |

### 4.3 Python 本地核心（`python/`）

- `studio_core.py`：CLI 入口，子命令 `refactor` / `style-report` / `sequence` / `version`（`VERSION = "2.0.1"`，`version` 输出 `{"name":"studio-core","version":"2.0.1"}`）。
- `refactor.py`：歌单解析与重构（语种×年代分组、去重、`report.md` / `analysis.csv` / `restructured_plan.json`）。
- `sequence.py`：智能衔接排序（7 维度距离、8 种模式、多起点最近邻 + 2-opt、过渡建议、输出 `sequence_plan.json` / `sequence_report.md` / `sequence.csv`）。
- `references/classify.py`、`references/generate_report.py`：曲风分类词典与 HTML/Markdown 风格分组报告（改编自 netease-playlist-organizer，MIT，见 `THIRD_PARTY_NOTICES.md`）。
- `studio-core.spec`、`build/`、`dist/studio-core.exe` 为 PyInstaller 产物（被 `.gitignore` 忽略，需构建生成；本地当前存在 `python/dist/studio-core.exe` 约 7.6 MB）。
- 运行入口解析（`electron/python.js`）：打包版 → `resources/core/studio-core.exe`；开发版 → `python/dist/studio-core.exe` 优先，缺失时回退 `STUDIO_PYTHON || 'python'` 运行 `python/studio_core.py`。

### 4.4 测试文件清单

| 文件 | 项数 | 覆盖 |
|---|---|---|
| `tests/util.test.js` | 6 | Cookie 规范化、歌单来源解析、百科解析、weapi 输出 |
| `tests/sequence.test.js` | 5 | 能量/情绪/氛围估算、年份换算、衔接特征 |
| `tests/recommend.test.js` | 20 | 播放分类、画像、正负反馈、打分、多样性、跳过原因、总结、有效会话、里程碑、配置校验、Store 持久化 |
| `tests/updater.test.js` | 16 | 更新说明清洗、中文错误映射、进度清理、支持判定、状态流、并发去重、失败重试、模拟模式；v2.0.2 新增 2 项 `startup` 标记；R-027 新增 5 项：下载中暂停（令牌取消 → `paused` 保留进度、取消错误不降级为 `error`）、`redownload()` 新令牌 / 进度归 0 / `downloaded` 拒绝、error + availableVersion 重下、mock `paused` 全流程 |
| `tests/platforms.test.js` | 15 | 平台元数据与 `adapter / capabilities` 能力矩阵、主题规范化、LRC、ID3v2/v1/FLAC、本地扫描、Store 迁移/隔离/持久化、音质、账号预留 |
| `tests/platform-adapters.test.js` | 19 | R-028：QQ / 酷狗 / 酷我 / 汽水适配器（假 fetch 夹具）搜索 / 详情 / 歌词 / 播放链接解析与中文降级、超时与网络错误归一化、请求头不含 Cookie、能力矩阵与 `platforms.js` 一致、IPC 转发与未知平台拒绝、preload 白名单与 `ipc.js` 接线断言；2027-01-02 汽水新增 7 项：匿名令牌 + 车机搜索归一化与请求头、`seo_track` 详情与逐字 KRC 转标准 LRC、`songUrl` 明文优选 / 会员试听片段标记 / CENC 加密档位跳过与降级 / 非法域名过滤、`client_token` 失效码刷新并只重试一次、参数校验与歌单 501、`http.js` 自定义头合并但丢弃 Cookie、渲染层汽水接线文本断言 |
| `tests/player-detail.test.js` | 7 | R-026：`normalizeDetailSong` 详情归一化（计数缺失 `null`、`liked` 三态、不带出 Cookie）、`likePermission` 只读降级、5 个 `player:*` 通道的 preload 白名单与主进程注册 |
| `tests/find-samples.test.js` | 3 | R-008 配套：`scripts/find-encrypted-samples.js` 的扩展名 → 解码器族映射、只读扫描与统计（不复制 / 不改动样本）、参数解析 |
| `tests/ncm.test.js` | 6 | NCM 夹具解密、流式/分段一致、扫描入库、Store 字段、损坏兜底 |
| `tests/qmc.test.js` | 8 | QMC 静态/Map v2/RC4、分块/流式 Range、QTag/songId、非法文件 |
| `tests/other-decoders.test.js` | 6 | KGM/KGMA/VPR、KWM、XM、TM 往返与分块一致、嗅探、错误 |
| `tests/decoders.test.js` | 8 | 扩展名注册表、OGG/M4A/WAV/FLAC 标签、加密文件扫描提取、损坏兜底 |
| `tests/test_python_core.py` | 3 | `version`、`style-report` 端到端 |
| `tests/test_sequence.py` | 11 | 8 种衔接模式、距离、建议、输出文件 |

---

## 5. 测试与隐藏窗口冒烟方法

### 5.1 单元测试

```powershell
cd D:\DSH-DB\netease-playlist-studio

# Node：12 个文件，共 119 项（package.json 的 npm test 即此命令）
npm test

# Python：14 项（test_python_core.py 3 + test_sequence.py 11）
& 'E:\py\python.exe' -m unittest discover -s tests -p "test_*.py"
# 若 PATH 中 python 即 3.9+ 也可直接：python -m unittest discover -s tests -p "test_*.py"
```

- 2027-01-02 实测：Node v22.23.2 → `# tests 119 / # pass 119 / # fail 0`（2027-01-01 为 113，本次汽水净增 6 项：platform-adapters 13 → 19）；`E:\py\python.exe`（Python 3.13.16）→ `Ran 14 tests … OK`。
- CI（`.github/workflows/ci.yml`）在 `push main` / PR 时于 `windows-latest` 跑同样两组测试，并 `node --check` 检查 `electron/main.js`、`ipc.js`、`netease.js`、`sequence.js`、`preload.js`、`renderer/app.js`。

### 5.2 环境变量（冒烟与测试专用）

| 变量 | 作用 | 出处 |
|---|---|---|
| `STUDIO_SMOKE` | `=1` 时窗口 `show:false` 隐藏运行（不抢焦点），加载完成后执行探针、写报告并 `app.exit(0/1)`；同时禁用 `uncaughtException` 错误弹窗 | `electron/main.js` |
| `STUDIO_USER_DATA` | 指定隔离 userData 目录（`app.setPath('userData', …)`），避免触碰真实 `%APPDATA%` 登录与曲库配置 | `electron/main.js` |
| `STUDIO_SMOKE_TAB` | 加载后点击 `[data-tab="<值>"]`（仅保留 `a-z` 字母）并等待 600ms | `electron/main.js` |
| `STUDIO_SMOKE_EVAL` | 在渲染层 `executeJavaScript` 执行一段 JS 并将返回值写入报告 `evalResult`（如 `build/smoke-220-eval.js`） | `electron/main.js` |
| `STUDIO_SCREENSHOT` | 保存 PNG 截图路径；隐藏窗口时启用 `offscreen: true` 离屏渲染 + 8s 超时兜底 | `electron/main.js` |
| `STUDIO_SMOKE_LOG` | 冒烟报告输出路径；默认 `<userData>/smoke-result.json` | `electron/main.js` |
| `STUDIO_UPDATE_MOCK` | 仅当 `STUDIO_SMOKE` 同时存在时生效；`available / downloading / paused / downloaded / not-available / error` 模拟更新状态流；`not-available` 也支持 v2.0.2 启动自检流（用于验证「已是最新版本」toast）；`paused`（R-027）初始即 paused 42%，mock 下载支持 pause / redownload | `electron/updater.js` |
| `STUDIO_UPDATE_URL` | 冒烟模式下临时覆盖更新源（仅本地测试） | `electron/updater.js` |
| `STUDIO_PYTHON` | 开发模式回退用 Python 可执行文件（未打包且无 `python/dist/studio-core.exe` 时） | `electron/python.js` |
| `PYTHON` | `scripts/build-core.mjs` 打包本地核心时使用的 Python 可执行文件 | `scripts/build-core.mjs` |

> 说明：`STUDIO_SUMMARY__` 仅出现在测试夹具/代码字符串中，不是运行时开关；`.env` / `.env.local` 在 `.gitignore` 中，仓库不含任何环境凭据。

### 5.3 冒烟执行机制（`electron/main.js`）

1. `did-finish-load` 后等待 2500ms → 探针 `JSON.stringify({ title, tabs: document.querySelectorAll('[data-tab]').length, hasBridge: typeof window.studio === 'object' })`。
2. 可选点击 `STUDIO_SMOKE_TAB` 指定标签页（等待 600ms）。
3. 可选执行 `STUDIO_SMOKE_EVAL`（字符串返回值直接记录，否则 `JSON.stringify`）。
4. 可选截图（隐藏窗口走离屏 `capturePage`，失败/超时记入 `errors`）。
5. 写报告：`{ at, version, isPackaged, apiPort, probe, evalResult?, errors[] }` 到 `STUDIO_SMOKE_LOG || <userData>/smoke-result.json`；`errors` 非空则退出码 1。
6. 监听 `console-message`（Electron 45+ 事件对象 `level === 'error'`）与 `did-fail-load` 收集渲染层错误。

### 5.4 隐藏窗口冒烟示例（PowerShell，不弹窗、不抢焦点）

```powershell
cd D:\DSH-DB\netease-playlist-studio
$env:STUDIO_SMOKE = '1'
$env:STUDIO_USER_DATA = 'D:\DSH-DB\netease-playlist-studio\build\smoke-220-userdata'
$env:STUDIO_SMOKE_EVAL = Get-Content -LiteralPath 'build\smoke-220-eval.js' -Raw
$env:STUDIO_SMOKE_LOG = 'D:\DSH-DB\netease-playlist-studio\build\smoke-220.json'
# 开发版（使用 node_modules 内 Electron；窗口保持隐藏）
& .\node_modules\electron\dist\electron.exe .
# 或打包版：& .\dist\win-unpacked\NeteasePlaylistStudio.exe
# 结束后清理变量，避免影响后续进程
Remove-Item Env:STUDIO_SMOKE, Env:STUDIO_USER_DATA, Env:STUDIO_SMOKE_EVAL, Env:STUDIO_SMOKE_LOG
```

- 冒烟夹具生成脚本：`build/make-smoke-220-fixtures.js`（自造 QMC/KWM/TM 加密样本，落盘在 `build/smoke-220-music/`，含真实 WAV 结构的 KWM 夹具）。
- 历史冒烟辅助文件（`build/` 未跟踪，仅本机留存）：`smoke-220-eval.js`、`smoke-220.json`、`smoke-150-mock.json`、`smoke-200-*.json`、`smoke-210-*.json`、`smoke-220-music/`、`smoke-220-userdata/`。
- **硬性要求**：任何本地测试 / 验收都不得弹出抢占焦点的窗口（Electron 窗口、DevTools、授权/确认卡片）；需要界面验证时一律用 `STUDIO_SMOKE=1` 隐藏窗口或离屏截图，或先询问用户是否方便弹窗。
- `STUDIO_UPDATE_MOCK` 示例（验证更新 UI，不联网）：
  - 验证启动自检「已是最新版本」：额外设置 `$env:STUDIO_UPDATE_MOCK='not-available'` 一起跑隐藏冒烟（v2.0.2 实测：`STUDIO_SMOKE=1` + `STUDIO_UPDATE_MOCK=not-available` + 隔离 `STUDIO_USER_DATA`，`errors=0`、版本 2.0.2、检出「已是最新版本 v2.0.2」）；
  - 验证发现新版本 / 下载流：`$env:STUDIO_UPDATE_MOCK='available'`（或 `downloading` 等）。

---

## 6. 构建 / 打包流程与注意事项

### 6.1 环境要求

- Windows 10/11，Node.js ≥ 22（本机 v22.23.2），Python ≥ 3.9（本机 `E:\py\python.exe`，Python 3.13.16），`pyinstaller` 与 `pillow`（`& 'E:\py\python.exe' -m pip install pyinstaller pillow`）。
- `npm install` 后本地已有 `node_modules/electron/dist`（Electron 45.8.3 运行时）与 `node_modules/.bin/electron-builder`。

### 6.2 npm 脚本（`package.json`）

| 脚本 | 命令 | 说明 |
|---|---|---|
| `start` | `electron .` | 启动应用（会显示窗口；**未经用户同意不要用来做验收**） |
| `dev` | `electron . --dev` | 开发模式（显示窗口 + 分离 DevTools） |
| `test` | `node --test tests/util.test.js … tests/decoders.test.js` | 85 项 Node 测试 |
| `test:python` | `python -m unittest discover -s tests -p "test_*.py"` | 14 项（需 PATH 中 python 正确，或手动指定解释器） |
| `icon` | `python scripts/make-icon.py` | 生成 `build/icon.png`、`build/icon.ico`（Pillow） |
| `build:core` | `node scripts/build-core.mjs` | PyInstaller onefile → `python/dist/studio-core.exe`（读 `process.env.PYTHON || 'python'`，cwd=`python/`，`--hidden-import refactor/sequence`，`--add-data references/classify.py;references` 等） |
| `pack` | `electron-builder --dir` | 仅解包到 `dist/win-unpacked`（不生成安装包） |
| `dist` | `python scripts/make-icon.py && node scripts/build-core.mjs && electron-builder --win nsis zip` | 完整本地打包 |

### 6.3 本地打包步骤（PowerShell）

```powershell
cd D:\DSH-DB\netease-playlist-studio
$env:PYTHON = 'E:\py\python.exe'          # 关键：build-core.mjs 与 make-icon 用该解释器
& $env:PYTHON -m pip install pyinstaller pillow
npm run dist
# 或者分步：
& $env:PYTHON scripts\make-icon.py
node scripts\build-core.mjs
npx electron-builder --win nsis zip
```

- **`$env:PYTHON = 'E:\py\python.exe'`**：本机系统 PATH 的 `python` 不一定是带 PyInstaller/Pillow 的解释器；`scripts/build-core.mjs` 只认 `process.env.PYTHON`（默认 `python`），所以本地构建本地核心前务必显式设置（本机该路径已确认存在）。`npm run dist` 中的 `python scripts/make-icon.py` 也走 PATH 的 `python`，如未配置 PATH 请直接用 `& 'E:\py\python.exe' scripts\make-icon.py` 代替第一步。
- **规避 Electron 下载（electronDist）**：`electron-builder` 默认会下载 Electron 压缩包（国内网络慢/易失败）。本机 `node_modules\electron\dist` 已存在完整 Electron 运行时，历史本地打包做法是通过 electron-builder 的 `electronDist` 配置复用它（例如 `npx electron-builder --win nsis zip -c.electronDist=node_modules/electron/dist`；该做法未写入仓库配置，属于本地经验，使用前先确认本机 electron 版本与 `package.json` 的 `45.8.3` 一致）。首次 `npm install` 若 Electron 下载慢，可设 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 后 `node node_modules/electron/install.js`（README 记载）。
- 打包前会校验 `build/icon.ico` 与 `python/dist/studio-core.exe` 是否存在（`icon.ico` 本机已存在）。

### 6.4 产物与打包配置（`electron-builder.yml`）

- `appId: com.github.neteaseplayliststudio`，`productName: NeteasePlaylistStudio`，`directories.output: dist`，`directories.buildResources: build`。
- `files`：`electron/**`、`renderer/**`、`package.json`，排除 `**/*.map`、`**/node_modules/**/*.d.ts`；`asar: true`。
- `extraResources`：`python/dist/studio-core.exe` → 应用 `resources/core/studio-core.exe`。
- `win`：icon `build/icon.ico`，`executableName: NeteasePlaylistStudio`，目标 `nsis`（x64）+ `zip`（x64）。
  - 安装包名：`NeteasePlaylistStudio-Setup-<version>.exe`（另有 `*.exe.blockmap`、`latest.yml`）。
  - 便携包名：`NeteasePlaylistStudio-<version>-win-x64.zip`。
- `nsis`：`oneClick: false`、`perMachine: false`、`allowToChangeInstallationDirectory: true`、创建桌面/开始菜单快捷方式、`shortcutName` / `uninstallDisplayName` = `网易云歌单工作台`、`deleteAppDataOnUninstall: false`（卸载不删 `%APPDATA%` 数据）。
- `publish`：`provider: generic`，`url: https://github.com/Alongti/netease-playlist-studio/releases/latest/download`（electron-builder 据此生成 `latest.yml` 与 blockmap）。
- 其他产物：`dist/builder-debug.yml`、`dist/win-unpacked/`。

### 6.5 已知注意事项

- `package-lock.json` 在 `.gitignore` 中，CI 用 `npm install --no-fund --no-audit` 且不缓存 npm；可复现性依赖 `package.json` 精确版本（electron/electron-builder/NeteaseCloudMusicApi 已锁精确版本，`electron-updater ^6.8.11` 为范围）。
- `python/build/`、`python/dist/`、`python/*.spec`、`build/icon*.png|ico`、`dist/`、`smoke-*.json`、`*.log` 均被忽略，不会进仓库。
- **本地 `dist/` 现状**：最新产物为 `1.5.0`（`NeteasePlaylistStudio-Setup-1.5.0.exe`、`NeteasePlaylistStudio-1.5.0-win-x64.zip`，`dist/latest.yml` 仍写 `version: 1.5.0`），**2.0.0 / 2.1.0 / 2.0.1 未在本地重新打包**；`dist/win-unpacked/resources/core/studio-core.exe` 为 7.6 MB（旧构建），`python/dist/studio-core.exe` 也为 7.6 MB（v2.1.0 时期大小），而 `NeteasePlaylistStudio/` 安装目录里的是 9.27 MB（较新）。打包前建议重新执行 `make-icon.py` + `build-core.mjs`，不要混用旧 `studio-core.exe`。
- 工作区未跟踪项：`build/`（图标源图、历史日志、冒烟夹具、截图）与 `NeteasePlaylistStudio/`（本机安装目录）。提交前不要把这两者加进 git。
- 隐藏窗口离屏截图（`STUDIO_SCREENSHOT`）在 Windows 上需要 `offscreen: true` + 超时保护（v1.2.0 修复），否则 `capturePage` 可能挂起。
- `scripts/make-icon.py` 已在启动时切 UTF-8 输出（v1.5.0 修复 Windows runner cp1252 报错），修改该脚本时保留此逻辑。

---

## 7. 发布流程与自动更新机制

### 7.1 CI（`.github/workflows/ci.yml`）

- 触发：`push main`、`pull_request`；`permissions: contents: read`。
- 步骤：`windows-latest` → checkout → Node 22 → `npm install --no-fund --no-audit` → `npm test` → Python 3.11 → `python -m unittest discover -s tests -p "test_*.py"` → `node --check` 语法检查（main.js / ipc.js / netease.js / sequence.js / preload.js / renderer/app.js）。

### 7.2 发布工作流（`.github/workflows/release.yml`）

- 触发：`push` tag 匹配 `v*`，或 `workflow_dispatch`；`permissions: contents: write`。
- 单 job `build-windows`（`windows-latest`）：
  1. checkout → 从 `package.json` 读 `version` 写入 `steps.ver.outputs.version`；
  2. Node 22 → `npm install --no-fund --no-audit`；Python 3.11 → `pip install --upgrade pyinstaller pillow`；
  3. `npm test` + Python unittest 全部通过才继续；
  4. `python scripts/make-icon.py`；
  5. `PYTHON=python node scripts/build-core.mjs`（生成 `python/dist/studio-core.exe`）；
  6. `npx electron-builder --win nsis zip --publish never`（带 `GH_TOKEN: seeds.GITHUB_TOKEN`，但不走 electron-builder 自带 publish）；
  7. `actions/upload-artifact@v4` 上传 `dist/*.exe`、`dist/*.zip`、`dist/latest.yml`、`dist/*.blockmap`；
  8. `softprops/action-gh-release@v2` 创建 GitHub Release：`tag_name: v<package.json version>`、`name: NeteasePlaylistStudio v<version>`、`generate_release_notes: true`，附件同上。
- **关键约束**：
  - Release 的 `tag_name` 取自 `package.json` 的 `version`，**不是**推送的 tag 名。发布前必须保证 `package.json` 版本与要推送的 tag 完全一致（如版本 `2.0.1` ↔ tag `v2.0.1`），否则会在错误 tag 上创建/覆盖 Release。
  - 仓库存在历史遗留 tag `v2.1.0`（指向旧提交 `ad8fd6c`），**不要推送/重跑它**；也不要在 tag 与 package.json 版本不一致时打 tag。
  - `latest.yml` 与 `*.exe.blockmap` 必须一并上传到 Release（工作流已包含），否则应用内自动更新不可用。
  - `releases/latest/download/latest.yml` 指向「最新正式 Release」，不要将发布标为 draft / prerelease，否则自动更新读不到清单。
  - 工作流里的 GitHub 认证由 CI 自身 `GITHUB_TOKEN` 提供；本地推送 / 发布所需的 GitHub PAT 等凭据**由用户在本机运行时提供，不写入仓库、不写入本日志、不落盘**。

### 7.3 应用内自动更新机制（`electron/updater.js` + `electron/main.js`）

- 更新源：`electron-builder.yml` 的 generic 地址 `https://github.com/Alongti/netease-playlist-studio/releases/latest/download`（读取 `latest.yml` → 按 `sha512` 校验安装包；仅 HTTPS，`STUDIO_UPDATE_URL` 仅测试覆盖）。
- 启用条件：仅 `app.isPackaged` 且非冒烟模式；开发模式 `reason='dev'`、冒烟无覆盖源 `reason='smoke'`、缺 `electron-updater` `reason='missing'`；免安装 zip 版与开发模式不启用自动更新。
- 状态机：`idle → checking → available → downloading → downloaded → installing`，旁路 `not-available / error / paused`（R-027 新增：下载被用户暂停，保留 `progress`）；每次通过 `send('update:status', snapshot)` 推送，快照含 `canCheck / canDownload / canInstall`，R-027 新增 `canPause / canRedownload / canResume`；v2.0.2 起快照新增 **`startup` 标记**（默认 `false`，仅启动自检触发的检查为 `true`）。
- 暂停 / 重新下载（R-027）：`downloadUpdate(token)` 传入 `electron-updater` 的 `CancellationToken`；`pause()` 仅 `downloading` 可触发，`token.cancel()` 后进入 `paused`（取消可能让 Promise reject 或补发 `error` 事件，两种形态都识别为用户取消 → 不进 `error`、不弹错误提示、进度保留）；`redownload()` 在 `downloading / paused / error(有 availableVersion)` 可触发（`downloaded / installing` 拒绝）：先取消旧令牌、丢弃旧 Promise，新令牌重开连接、进度归 0（**不可断点续传**，「继续下载」等同重新下载）；旧下载 `finally` 仅清理自己的 Promise，不会清掉新下载状态。
- 参数：`autoDownload = false`（用户点「下载更新」才下载）、`autoInstallOnAppQuit = true`（不立即重启则退出时安装）、`allowPrerelease = false`。
- 检查节奏：主窗口创建后 `updater.start({ delayMs: 4000 })` →
  - 启动自检（v2.0.2）：4 秒后首次自动检查调用 `check({ manual: false, startup: true })`，状态携带 `startup: true`；若启动时状态为 `idle` 或 `not-available` 且已到周期则触发；
  - 周期检查：之后每 6 小时一次，保持 `startup: false`；
  - 手动检查：侧栏底部版本号（v2.0.2）触发，`manual: true`、`startup: false`，提示行为不变。
- 启动自检提示（v2.0.2，`renderer/app.js` `handleUpdateTransition`）：启动自检完成（`st.startup` 且 `checking → not-available`）时 toast「已是最新版本 vX.Y.Z」；发现新版本沿用顶栏更新胶囊并 toast「发现新版本 vX，点击右上角即可更新」；启动自检失败 toast 中文错误。
- 进度与安装：`sanitizeProgress` 清理进度并推送百分比 / 已下载 / 总大小 / 速度；完成后用户点「立即重启并安装」→ `quitAndInstall(true, true)`；错误经 `friendlyUpdateError` 转中文提示（404 未发布 / 网络 / 校验失败等），下载失败可重试且不会重复下载。下载弹窗在 downloading 时显示「暂停下载」+「重新下载」，paused 时显示「已暂停 42%」+「重新下载」+ 提示「已暂停 · 重新下载将从头开始（网络较慢时可先开启代理再重试）」；顶栏胶囊显示「正在下载更新 42%」/「已暂停 42%」。
- 更新说明：`normalizeReleaseNotes` 清洗 HTML 并截断到 1200 字。
- 冒烟模拟：`STUDIO_SMOKE=1` + `STUDIO_UPDATE_MOCK=available|downloading|paused|downloaded|not-available|error`（无需真实安装包；`not-available` 同样走启动自检状态流，可验证「已是最新版本 vX.Y.Z」toast；`paused` 为 R-027 新增，初始即 paused、进度 42%；mock 下载也支持 pause / redownload）；`STUDIO_UPDATE_URL=<本地地址>` 在冒烟模式下真实验证检查/下载流程。
- IPC：`update:state / update:check / update:download / update:install` + R-027 新增 `update:pause / update:redownload`，事件 `update:status`。
- Windows 侧：`dist/latest.yml` 由 electron-builder 在打包时生成（结构：`version / files[].url, sha512, size / path / sha512 / releaseDate`，见现有 1.5.0 样本）。

### 7.4 发布操作清单（须先获得用户明确同意）

1. 确认在 `main` 且工作区改动已按需提交（`git status` 检查未跟踪的 `build/`、`NeteasePlaylistStudio/` 未被误加）。
2. 更新 `package.json` 版本与 `python/studio_core.py` `VERSION`、`CHANGELOG.md`、`README.md` 徽章与版本号、`docs/ARCHITECTURE.md`、`docs/PROJECT_LOG.md`。
3. 本地跑 `npm test`、Python 测试、隐藏窗口冒烟全部通过。
4. 向用户汇报并**等待用户明确说「可以 / 发布」**后，才 `git push` 并推送 tag `v<version>` 触发 `release.yml`（或 `workflow_dispatch`）；不自动触发 Release。
5. 发布后核对 GitHub Release 附件（`Setup-*.exe`、`*.zip`、`latest.yml`、`*.blockmap`）与 `releases/latest/download/latest.yml` 可访问。

---

## 8. 用户明确偏好与约束

| 偏好 / 约束 | 具体要求 | 落地方式 |
|---|---|---|
| **不弹窗抢焦点** | 本地测试或验收桌面应用时，不要弹出 Electron 窗口、开发者工具、授权/确认卡片等抢占焦点的窗口（用户可能正在游戏）；须用隐藏窗口 / 后台方式验证，或先询问是否方便弹出 | 用 `STUDIO_SMOKE=1` 隐藏窗口 + `STUDIO_SCREENSHOT` 离屏截图；避免 `npm start` / `npm run dev` / `--dev` 直接起可见窗口；不调用会弹系统对话框的 IPC（如 `local:pickFolders`、`dialog.showErrorBox`，冒烟模式已抑制异常弹窗） |
| **允许并行子代理** | 执行方案 / 项目任务时，可按需拆分多个子代理并行推进以加速；但测试与验收仍必须遵守不弹窗 | OrganizerAgent 可对独立分区派发 Subagent，reduce 自行完成 |
| **版本发布必须经用户明确同意** | 开发 / 测试 / 本地提交后，不要自动 `git push` tag、触发 Release 工作流或发布新版本；先汇报并等用户说「可以 / 发布」再发布。测试、构建、本地 commit 不受此限，但全程不弹窗 | 见 §7.4；本日志建立过程本身也遵守：只新建本文件，不 commit/push/tag、不发布 |
| **范围克制** | 严格围绕用户原始提问与明确指令执行，不主动扩展任务；本任务只新增 `docs/PROJECT_LOG.md`，不改其它文件 | 已遵守 |
| **凭据脱敏** | 严禁把 GitHub PAT、Cookie、密钥或凭据原文写入仓库 / 日志 / 报告；需要时说明「由用户提供，不落盘」 | 本文件不含任何凭据；`SECURITY.md` 也要求勿提交真实 `studio-config.json` / Cookie |
| **数据只在本机** | 不收集遥测、不上传；不修改/删除用户原网易云歌单（写回只新建歌单 / 追加歌曲）；不复制本地音频、不落盘解密副本 | 写回仅 `playlist/create` + `playlist/manipulate/tracks(op=add)`；解密全程内存流 |
| **真实版权素材不入库** | 测试与冒烟使用自造加密夹具；不在仓库放入真实版权音乐 | `tests/*.test.js` 构造夹具；`build/smoke-220-music/` 为自造样本且 `build/` 未跟踪 |
| **本机命令执行偏好（fastsh）** | cmd / PowerShell 类任务优先用 `fastsh batch`（多条独立命令一次并行）或 `fastsh run`（内置命令零子进程）加速；复杂 PowerShell cmdlet、JSON 结构操作、长任务回退 PowerShell 工具；fastsh 仅为本机加速工具，**不是项目依赖**，不写入 `package.json` / 仓库脚本 / README | 见 §12「工具环境补充 · fastsh」 |
| **版本号递增新规（v2.0.2 起）** | 从 v2.0.1 起始，后续新版本按 **v2.0.2、v2.0.3…** 顺序递增（不再跳到 v2.1.x）；发布前核对 `package.json`、`python/studio_core.py`、`renderer/index.html`、README 徽章与下载名一致 | 见 §2.1、§11 v2.0.2 条目；旧 tag `v2.1.0` 仅作历史保留，勿用于发布 |
| **README / 文案风格（R-022）** | 文案 / UI 更精简、图示化、美观：如 `✨ 特性` + emoji 短句清单；可用自绘或公开开源 UI 图标/图标库，不强制 emoji；改动前先记录台账，等用户明确指示再改 README 等文案 | v2.0.2 已按用户指示完成 README 改版（见 §11） |
| **中文交付** | 所有汇报、文档、提交说明使用中文；发布工作流生成的 Release 名称为 `NeteasePlaylistStudio v<version>` | 对应本文件与 CHANGELOG 风格 |

> 以上偏好来自用户长期设定（不弹窗、允许并行子代理、发布须经同意）及本次任务明确约束；若用户后续有变更，以最新对话为准并同步更新本节。

---

## 9. 已知限制与待办

### 9.1 已知功能限制（代码 / 文档明确声明的）

1. **QMC**：仅实现单层 V1 TEA EKey；`QQMusic EncV2,Key:` 双层加密 EKey 与需要联网取密钥的 `STag` 尾部**不支持**（遇到抛出明确中文错误）；`qmcra` 无可靠格式依据，由嗅探兜底；`qmca` 按 AAC/MP4 推断为 `m4a`。
2. **KGM**：掩码 `electron/vendor/kgm-mask.bin`（4 MiB）覆盖约 **67.1 MiB** 音频，超出部分沿用上游 unlock-music「越界取 0」语义；掩码必须随包分发，缺失会导致 KGM 解码失败。
3. **KWM**：不含 raw AAC 兼容分支；仅识别 `yeelion-kuwo-tme` 头。
4. **XM**：`FileTypeMap` 仅 WAV / FLAC / MP3 / A4M。
5. **TM**：仅 `.tm0/.tm2/.tm3/.tm6`，按固定 8 字节 `ftyp` 头替换得到 M4A。
6. **真实版权样本未端到端验证**（R-008，2027-01-01 复核仍缺样本）：全部解码器正确性由自造加密夹具 + 单元测试 + 隐藏窗口冒烟（KWM 真实 WAV 流播）覆盖；2027-01-01 用只读扫描（`scripts/find-encrypted-samples.js` + PowerShell 全盘定向扫描）确认本机 `build/`、用户 Music / Downloads / Desktop / Documents、`D:\QQMusic`、`D:\Netease`、`D:\迅雷下载`、`D:\BaiduNetdiskDownload` 等目录只有自造夹具（`build/smoke-210-music`、`build/smoke-220-music`），**没有任何真实付费下载文件**，因此 R-008 仍保持待办。
7. **第三方平台（R-028 起已接入 + 2027-01-02 登录功能）**：QQ 音乐 = 匿名搜索 / 歌曲详情 / 歌词可用，播放链接匿名 401，登录后走 `music.vkey.GetVkey/UrlGetVkey`（`webGtk(musickey)`，无 `purl` 403 中文降级）；支持 QQ 扫码登录（Cookie 导入兜底）；酷狗 = 匿名搜索可用（`play/getdata` 匿名无 `play_url` → 403；歌词下载端点需签名 → 502），登录后携 Cookie 请求 `play/getdata`，`play_url` 存在即播放，否则 403 中文降级；支持导入官方网页 Cookie（需 `token + userid`）；酷我 = 匿名搜索 + 标准码流试听可用（`antiserver.kuwo.cn/anti.s`），匿名歌词 502，登录后尝试 `www.kuwo.cn/api/www/lyric/getLrc`（Cookie + `csrf` 头），失败 502 中文降级；支持导入官方网页 Cookie（需 `kw_token`）；汽水音乐（2027-01-02 起）= 匿名搜索（车机 LunaOpenSDK 公开协议匿名 `client_token` → `open.douyin.com/api/luna/v1/platform/search/`）、歌曲详情 / 歌词（逐字 KRC 转标准 LRC）/ 播放链接（Web `beta-luna.douyin.com/luna/h5/seo_track` 下发的明文 m4a）可用；免费曲目整曲可播，会员曲目仅官方 30 / 60 秒试听片段（适配器按 `video_meta` 推算时长自动标 `trial`），车机协议里的 CENC-AES-CTR 加密档位一律跳过不解密；Web PC `/luna/pc/search/track` 等端点需 App 级签名（`x-helios` / `x-medusa`），匿名与登录均不可用，会员整曲不接入；歌单浏览暂未接入（`playlist: false`）；支持导入官方网页 Cookie 保存账号态（`login: true`，`loginMode: 'cookie'`，不支持扫码登录；`capabilitiesLoggedIn: {}` 不新增播放能力）。第三方平台 Cookie 只存本机 `store.platforms.sessions[id]`（`method: 'qr' | 'cookie'`）、只随对应官方域名请求携带（`hostAllowedForCookie` 白名单），未登录不带 Cookie，不绕过付费 / 签名 / DRM；详情页对适配器平台只给降级占位，红心 / 评论等仅网易云可用。详见 `docs/NETWORK_PROBE.md`。
8. **歌曲详情页（R-026）限制**：红心写操作（weapi `/radio/like`）只实现了链路、**未在真实登录态实测**（当前环境匿名无 Cookie），失败会 toast 并回滚；`/simi/song` 匿名返回空（需登录），界面显示「暂无相似推荐」；`shareCount` 无可用接口固定为 `null` 显示「—」；`/song/detail` 本身不含红心 / 评论数，分别取自 `/song/red/count` 与 `/comment/music` 的 `total`；本地曲目无红心 / 评论数据（不伪造）。
9. **自有账号体系**：`account:status/register/login/logout/sync` 仅预留描述，`register/login` 返回 501，当前不联网。
10. **自动更新**：仅安装版（`isPackaged`）启用；开发模式、打包冒烟模式、免安装 zip 不启用；依赖 Release 中的 `latest.yml` 与 `blockmap`；取消下载后**不能断点续传**（重新下载 = 新连接从头下载）。
11. **平台**：仅 Windows x64；无移动端。
12. **逆向接口依赖**：网易云读取走 `NeteaseCloudMusicApi@4.34.1`，写入走 weapi；`/song/url/v1` 在部分网络环境会返回 `-460` 风控，已降级到 `/song/url` 优先（可用性随官方调整可能失效）；第三方平台匿名接口随时可能被官方风控 / 改签名，届时适配器会返回中文降级错误。

### 9.2 待办 / 可改进项

- [ ] **（发布前必做）** 为 v2.0.x 重新执行本地或 CI 打包，替换 `dist/` 中仍为 1.5.0 的旧产物与 `latest.yml`；不要直接复用旧 `studio-core.exe`（`python/dist` 7.6 MB 与安装目录 9.27 MB 版本不一致，重新 `build:core`）。
- [x] **文档同步**（R-011，2027-01-01 已由主代理修正）：`docs/ARCHITECTURE.md` §4.1 的旧称 `serveNcmTrack` 已更正为 `serveEncryptedTrack`（实际 v2.0.1 起即为通用解密协议处理器）。
- [ ] **版本号遗留**：仓库保留旧 tag `v2.1.0`（指向 `ad8fd6c`，内容落后于 `v2.0.1`）；已按用户新规从 **v2.0.2** 起顺序递增（v2.0.2 → v2.0.3…），发布前核对 `git describe` 与 `package.json`，避免误用旧 tag。
- [ ] **v2.0.5 之后增量未发版（须经用户明确同意）**：`bbd694b` 为已发布的 v2.0.5（含 `c8bc10e` 汽水匿名适配器、`b0f66a3` / `729b14b` 汽水告知与文档）；其后本轮登录功能本地提交 `5052552` → `83c1155` → `2c27244` → `c83526a` + 本次 PROJECT_LOG 文档提交**未 push、未升版本号（仍 2.0.5）、未打 tag、未发布**。要上线须经用户明确同意后按发布流程（升版本号 → 打包 → 发布）进行。
- [ ] **真实样本端到端验证**（R-008，仍待真实样本）：2027-01-01 核查结果 —— 本机无任何真实付费下载的加密音频样本（详见 §9.1 第 6 条），因此保持待办。**复测步骤**（仅本机、样本不入库）：
  1. 把少量真实样本放到任意目录（如 `D:\samples`），先只读确认：`node scripts/find-encrypted-samples.js D:\samples`（只列文件名 / 扩展名 / 大小，不复制不上传）；
  2. 隐藏窗口冒烟：`STUDIO_SMOKE=1`、`STUDIO_USER_DATA=build\smoke-xxx-userdata`（隔离）、`STUDIO_UPDATE_MOCK=not-available`，用 `STUDIO_SMOKE_EVAL` 依次调用 `local:scan`（传样本目录，断言返回的 `encrypted / format / title / durationMs`）、`player:url`（断言 `qualityLabel` 形如 `KWM 解码 · FLAC`、`decoded: true`）、加载 `<audio>` 并设置 `currentTime` 验证 `loadedmetadata` / `seeked` 事件（可用 `build/smoke-220-eval.js` 的写法参考）；`errors` 必须为 0；
  3. 每族（ncm / qmc / kgm / kwm / xm / tm）各 1–2 个文件即可，结果记回本文件 §11，不提交样本文件。
- [ ] **红心写操作登录态回归（R-026）**：weapi `/radio/like` 链路已实现并带失败回滚，但当前环境匿名无 Cookie 未实测；用户扫码登录后请在详情页点一次红心确认状态与数量刷新（如接口已变需按新版 NeteaseCloudMusicApi 调整）。
- [ ] **第三方平台能力增强 / 登录态回归（R-028 后续）**：2027-01-02 已为四平台接入登录（QQ 扫码 + Cookie 兜底；酷狗 / 酷我 / 汽水 Cookie 导入）并接入适配器。仍受限：QQ 扫码只实测到起始二维码与 66 等待、真实扫码到 confirmed 及登录后 `UrlGetVkey` 需用户实际扫码回归；酷狗 `play/getdata`、酷我 `getLrc` 带真实 Cookie 的可用性需真实账号验证；酷狗歌词下载签名、酷我匿名歌词、汽水 PC/App 整曲（`x-helios` / `x-medusa` 原生签名）、歌单浏览均不绕过；汽水登录仅保存账号态（`capabilitiesLoggedIn: {}`），完整使用仍需官方客户端 / 登录官方账号，界面已明确告知。若官方开放公开接口或用户提供合规方案再评估。
- [ ] **QMC 增强（可选，视需求）**：双层 `EncV2` EKey 与 `STag` 尾部支持（STag 需联网取密钥，与当前「解码器不联网」安全承诺冲突，若要实现须先与用户确认并更新 `SECURITY.md` / `PRIVACY.md`）。
- [ ] **依赖可复现性**：`package-lock.json` 被忽略、`electron-updater` 为 `^` 范围；如出现构建漂移可考虑锁定或重新纳入 lock 文件（需用户同意）。
- [ ] **冒烟夹具与脚本收编**：`build/` 中 `make-smoke-220-fixtures.js`、`smoke-220-eval.js` 等目前未跟踪；若希望长期复用可移入 `scripts/` 或 `tests/` 并纳入版本管理（需用户同意）。
- [ ] **工作区清理**：确认 `NeteasePlaylistStudio/`（本机安装目录）不属于仓库；发布前避免误提交。
- [ ] 其余未发现阻塞问题；当前 Node **119** + Python **14** 项测试全部通过（2027-01-02 实测）。

---

## 10. 每次重要变更后的日志更新规约

### 10.1 何时必须更新本文件

满足任一条件即视为「重要变更」，**必须在本次任务收尾前更新 `docs/PROJECT_LOG.md`**（与代码改动一起提交，但不自动 push / 发布）：

1. 新增功能、修复缺陷、重构模块、调整解码器 / 播放 / 更新 / 平台 / 主题等行为；
2. 版本号变更、打 tag、发版、打包流程 / `electron-builder.yml` / 工作流 / 依赖版本变化；
3. 新增或删除源码 / 测试 / 脚本 / 文档文件，或测试数量变化；
4. 发现新的已知限制、待办、踩坑（尤其是构建、环境变量、Windows 行为）；
5. 用户新增或变更偏好、约束、发布节奏；
6. 出现误删聊天 / 会话丢失风险事件后的恢复记录（写明恢复来源 commit / 文件）。

### 10.2 更新步骤（固定动作）

1. **核对事实**：`git log -1 --stat` / `git status` / `package.json` 版本 / `python/studio_core.py` `VERSION`；不要凭记忆写未验证内容。
2. **跑测试**：`npm test`（记录 `# tests / # pass / # fail`）与 Python 测试（`Ran N tests … OK`）；数量变化时同步 §0 快速事实卡、§2 版本表、§4.4 测试清单。
3. **改对应章节**：
   - 新版本 → 在 §2 表格追加一行（版本 / 日期 / 主题 / 测试数 / 关键内容），并在 §3 标题与内容滚动为「当前版本新增内容」；**不要删除历史章节信息**，必要时把旧版本详情压缩保留在 §2 表格与 `CHANGELOG.md` 链接中；
   - 模块增删 → 更新 §4.1 树、§4.2 导出表、§4.3 / §4.4；
   - 环境变量 / 冒烟 / 构建 / 发布变化 → 更新 §5、§6、§7；
   - 新限制 / 新待办 → 更新 §9（完成的待办改为 `[x]` 并注明日期与 commit，不要直接抹掉历史）；
   - 偏好变更 → 更新 §8。
4. **同步文档**：`CHANGELOG.md`（必更）、`README.md`（版本徽章 / 功能 / 结构）、`docs/ARCHITECTURE.md`、`docs/PRIVACY.md`、`SECURITY.md`、`THIRD_PARTY_NOTICES.md`（涉及新第三方代码或数据时）。
5. **更新文档头**：修改顶部「最后核对 / 上次更新」日期与版本、HEAD。
6. **脱敏检查**：全文搜索确认没有 GitHub PAT（个人访问令牌）原文、Cookie 原文（如 `MUSIC_U` 的值）、密钥、token、真实用户歌单链接或其他隐私信息；凭据一律写「由用户提供，不落盘」。
7. **提交**：本地 `git add docs/PROJECT_LOG.md` 并按需 commit（中文提交说明，如 `docs: update PROJECT_LOG for vX.Y.Z`）；**不自动 push / tag / 发布**，等用户明确同意。

### 10.3 版本记录模板（追加到 §2 / §3 时使用）

```markdown
### vX.Y.Z（YYYY-MM-DD，commit <短哈希>）

- 主题：<一句话>
- 测试：Node N 项 / Python N 项（全过）
- 新增：<文件 / 功能 / 导出 API>
- 变更：<行为变化 / 版本号 / 依赖 / 打包>
- 修复：<问题与根因>
- 已知限制 / 待办：<新增或关闭的条目>
- 验证方式：<npm test / 隐藏窗口冒烟（STUDIO_SMOKE + STUDIO_USER_DATA + STUDIO_SMOKE_EVAL）/ 仅单测>
- 文档同步：<CHANGELOG / README / ARCHITECTURE / PRIVACY / SECURITY / THIRD_PARTY_NOTICES>
```

### 10.4 交接检查清单（新会话 5 分钟上手）

1. 读 `docs/PROJECT_LOG.md`（本文件）→ `git log --oneline -15` → `git status`。
2. 核对 `package.json` 版本与 `git tag --points-at HEAD` 是否一致；注意历史 tag `v2.1.0` 早于 `v2.0.1`（§2.1）。
3. 跑 `npm test` 与 Python 测试确认基线（**85** / 14）。
4. MEMORY/偏好：不弹窗、允许子代理并行、发布须经用户同意（§8）。
5. 任何改动完成后回到 §10.1 判断是否需更新本文件。
6. 本机工具环境：优先 `fastsh batch` / `fastsh run`（§12）；若当前会话工具列表未加载 fastsh MCP 工具，直接在 PowerShell 工具里调用 `fastsh` CLI（路径 `C:\Users\26566\AppData\Local\fastsh\fastsh.exe`）即可。

---

## 11. 增量变更记录（滚动追加）

### 2027-01-01 · 隐藏「账号与同步（接口预留）」卡片（commit `e3b04fa`，v2.0.1 发布后 UI 调整；原误写 `ef0a2d5`，已按 R-017 更正）

- **背景 / 用户规划**：后续将租用云服务器提供账号体系，用户可选择登录并把数据存储到云端，但**不强制所有用户注册登录**；该账号入口在功能正式开放前不显示在 APP 中。
- **改动**：
  - `renderer/index.html`：删除「平台与外观」页的 `.account-card` 区块（标题「账号与同步 · 接口预留」、说明文案、禁用的「登录（即将开放）」「注册（即将开放）」按钮）。
  - `renderer/app.js`：删除 `initAccountReserved()` 函数及其在 `init()` 中的调用（不再请求 `account:status` 填充卡片文案）。
  - `renderer/styles.css`：删除 `.account-card p` 规则。
  - 后端 `electron/account.js` 与 `account:status / register / login` 预留通道**保持不变**，供未来云服务器账号体系接入。
- **验证**：`npm test` 83/83 通过；隐藏窗口冒烟（`STUDIO_SMOKE=1` + 隔离 `STUDIO_USER_DATA` + `STUDIO_SMOKE_EVAL` 切到「平台与外观」）`errors=0`、`.account-card` 数量 0、页面不含「账号与同步」「即将开放」文案、10 个导航标签正常。
- **文档同步**：`CHANGELOG.md`（[2.0.1] 变更）、`README.md`（功能表「账号与云同步（后续规划）」）、`docs/ARCHITECTURE.md`（§模块表与 §4.5 第 7 点）。
- **发布状态提醒**：GitHub Release `v2.0.1` 已由 tag `v2.0.1`（commit `1ddc7b9`，隐藏卡片之前）的 Release 工作流成功发布，因此**已发布的 v2.0.1 安装包仍显示该卡片**；此 UI 调整在 tag 之后提交，如需进入安装包须经用户同意后发布新版本（如 `v2.0.2`）或重新打包。
- **本地打包子代理**：`o_000H9FyfzPN` 仍在本地用 electron-builder 生成 2.0.1 安装包 / zip（如产物晚于本改动生成，可能已包含隐藏卡片后的 `renderer/`，与已发布 Release 资产以 CI 构建为准）。

### 2027-01-01 · v2.0.2：启动自检版本并提醒 + README 文案改版（commit `24c3a31`，已本地提交并 push `main`，**未打 tag、未打包发布**）

- **版本号（用户新规）**：按「从 v2.0.1 起始，新版本按 v2.0.2、v2.0.3… 顺序递增」升到 **2.0.2**——`package.json`、`python/studio_core.py`（`VERSION = "2.0.2"`）、`renderer/index.html`（页脚 `v2.0.2`）、`README.md` 徽章（`version-2.0.2`）与下载名（`NeteasePlaylistStudio-Setup-2.0.2.exe`、`NeteasePlaylistStudio-2.0.2-win-x64.zip`）全部同步；`CHANGELOG.md` [2.0.2] 注明打包产物名。
- **R-023 启动自检版本并提醒**：
  - `electron/updater.js`：状态新增 `startup` 标记（默认 `false`）；`start()` 首次自动检查调用 `check({ manual: false, startup: true })`；周期检查与手动检查保持 `startup: false`；冒烟 mock `not-available` 也支持启动自检状态流。
  - `renderer/app.js`：`handleUpdateTransition` 在启动自检完成时——未发现新版本 toast「已是最新版本 vX.Y.Z」；发现新版本沿用顶栏更新胶囊并 toast「发现新版本 vX，点击右上角即可更新」；启动自检失败 toast 中文错误；手动检查行为不变。
  - `tests/updater.test.js` 新增 2 项（该文件 9 → 11 项，Node 测试基线 **83 → 85 项**）：`start()` 自动检查的 `startup` 标记与状态推送；周期 / 手动检查不标记 `startup`、冒烟 mock `not-available` 的启动自检流。
- **R-022 README 文案改版**：`README.md` 改为更精简的图示化清单风格（`✨ 特性` 小标题 + emoji 开头短句列表等），保留全部关键事实与项目结构，并同步 2.0.2 版本徽章与下载名。此前 §12.6 记录的「工作区 README.md 有未提交修改」即此改版，现已随本提交入库，工作区 README 变干净。
- **文档同步**：`CHANGELOG.md`（新增 [2.0.2]）、`README.md`、`docs/ARCHITECTURE.md`（§4.4 第 3 点「启动自检与周期检查」）；`docs/PROJECT_LOG.md`（本文件：文档头、§0、§2、§2.1、§4、§5、§6、§7.3、§8、§9.2、§10.4、附录同步）。
- **验证**：`npm test` **85/85** 通过（2027-01-01 实测，`# tests 85 / # pass 85 / # fail 0`）；Python 测试 14/14 通过；隐藏窗口冒烟（`STUDIO_SMOKE=1` + `STUDIO_UPDATE_MOCK=not-available` + 隔离 `STUDIO_USER_DATA`）`errors=0`、版本 2.0.2、检出「已是最新版本 v2.0.2」。
- **提交与发布状态**：`24c3a31` 仅本地提交并 push `main`（`origin/main` 已同步）；**无 tag、未打包、未发布**。`NeteasePlaylistStudio-Setup-2.0.2.exe` / `NeteasePlaylistStudio-2.0.2-win-x64.zip` 尚未生成；如需发布须经用户明确同意后按 §7.4 打 tag `v2.0.2` 触发 `release.yml`（先重新 `build:core`）。
- **记录更正（R-017）**：上一节「隐藏账号卡片」条目的 commit 原误写为 `ef0a2d5`，实际为 **`e3b04fa`**（`ui: 暂时隐藏账号与同步预留卡片；docs: 新增持久化项目日志 PROJECT_LOG`），已更正标题与文首 HEAD 说明。R-017 涉及的内容已在本条与上一节更正完毕，无其他遗留。

### 2027-01-01 · v2.0.3 发布后本地增量：R-027 更新暂停/重下 + R-026 歌曲详情播放器 + R-028 平台匿名适配器 + R-008 样本核查（**未 push、未升版本号、未发版**）

- **提交**：`3af2dc0` update: 下载新版本支持暂停与重新下载（R-027） → `82e8a3a` player: 点击当前播放条进入歌曲详情 / 完整播放器页面（R-026） → `9269755` platform: 接入 QQ 音乐 / 酷狗 / 酷我 匿名适配器与可选平台搜索试听（R-028） → 本次 docs 提交（CHANGELOG / README / ARCHITECTURE / PRIVACY / SECURITY / PROJECT_LOG / package.json 测试清单 / scripts/find-encrypted-samples.js + tests/find-samples.test.js）。版本号保持 **2.0.3**。
- **R-027 更新暂停与重新下载**：`electron/updater.js` 新增 `paused` 状态、`CancellationToken` 取消、`pause()` / `redownload()`、并发保护、快照 `canPause / canRedownload / canResume`，IPC `update:pause` / `update:redownload`（`preload.js` 白名单已加），冒烟 mock `STUDIO_UPDATE_MOCK=paused`；`renderer/app.js` 下载弹窗与顶栏胶囊新增「暂停下载」「重新下载」按钮与「已暂停 42%」文案，`styles.css` 增 `.update-actions` / `.update-pill.paused`。`tests/updater.test.js` 11 → 16 项。限制：不可断点续传，「继续下载」等同重新下载。
- **R-026 歌曲详情 / 完整播放器页面**：`renderer/index.html` 新增 `#detail-overlay`，`styles.css` 全套深色详情样式（黑胶旋转 + `prefers-reduced-motion` 关闭，配色走主题变量），`app.js` 双引擎（`#lib-audio` 曲库试听 / `#daily-audio` 每日推荐）适配、点击卡片或迷你播放器主体打开（排除控件）、ESC / ✕ 关闭、歌词 / 百科 / 相似推荐三标签页、底部红心 / 评论数 / 上一首 / 播放暂停 / 下一首 / 队列 / 音质 / 加入歌单 / 歌词 / 音量 / 更多菜单。主进程：`electron/netease.js` 新增 `normalizeDetailSong / likePermission / songRedCount / songLikeCheck / songLike / songComments`；`ipc.js` 新增 `player:detail`（`/song/detail` + `/song/red/count` + `/comment/music`，已登录才 `/song/like/check`）、`player:similar`、`player:wiki`（复用 `wikiCache`）、`player:like`（weapi `/radio/like`，未登录 / 非网易云只读降级）、`player:comments`；`preload.js` 白名单同步；`tests/player-detail.test.js` 7 项。限制：红心写未在登录态实测、`/simi/song` 匿名返回空、`shareCount` 无接口为 `null`。
- **R-028 平台适配器**：新增 `electron/adapters/{http,qq,kugou,kuwo,soda}.js`、`electron/platform-adapters.js`、`tests/platform-adapters.test.js`（13 项）、`docs/NETWORK_PROBE.md`（2027-01-01 匿名探测记录，无凭据）；`platforms.js` 六平台补 `adapter / capabilities`（qq/kugou/kuwo 为 `ready + adapter:true`，soda 保持 `reserved`）；`ipc.js` 注册 `platform:adapterInfo / search / songDetail / songUrl / lyric` 并让 `player:url` / `player:lyric` 对适配器平台转发；`preload.js` 白名单同步；`renderer`：平台卡片「已接入 · 匿名能力」徽章 + 「查看已接入能力」弹窗（`showAdapterPlatformModal`），当前平台为 qq/kugou/kuwo 时音乐库在线搜索改走 `platform:search`（结果行带来源标签、`trackToQueueItem` 保留平台、音质下拉显示对应平台标准音质并禁用）。能力：QQ 搜索 / 详情 / 歌词；酷狗 搜索；酷我 搜索 / 标准码流试听；汽水无可用匿名接口（保留预留）。不携带 Cookie、不登录、不绕过付费 / DRM。
- **R-008 真实样本核查（保持待办）**：只读扫描 `build/`、用户 Music / Downloads / Desktop / Documents、`D:\QQMusic`、`D:\Netease`、`D:\迅雷下载`、`D:\BaiduNetdiskDownload` 等目录，仅发现自造夹具（`build/smoke-210-music`、`build/smoke-220-music`），无真实付费下载文件 → R-008 保持待办；新增 `scripts/find-encrypted-samples.js` 只读扫描工具（+ `tests/find-samples.test.js` 3 项）与 §9.2 复测步骤。
- **R-011 / R-017**：`docs/ARCHITECTURE.md` 的 `serveNcmTrack` 已改为 `serveEncryptedTrack`（R-011，主代理修正）；`docs/PROJECT_LOG.md` 隐藏卡片条目 commit 已更正为 `e3b04fa`（R-017，主代理修正）。
- **验证**：`npm test` **113/113** 通过（12 文件：util 6 / sequence 5 / recommend 20 / updater 16 / platforms 15 / platform-adapters 13 / ncm 6 / qmc 8 / other-decoders 6 / decoders 8 / player-detail 7 / find-samples 3）；Python `unittest` 14/14 通过；隐藏窗口冒烟 `STUDIO_SMOKE=1` + `STUDIO_USER_DATA=build\smoke-240-userdata` + `STUDIO_UPDATE_MOCK=paused` + `STUDIO_SMOKE_TAB=platforms`：exit 0、`errors=[]`、顶栏胶囊「已暂停 42%」（class `update-pill paused`）、6 张平台卡片正确（QQ / 酷狗 / 酷我 显示「已接入 · 匿名能力」，汽水「接口预留」）、`platform:adapterInfo` 返回 4 个适配器、实时匿名 `platform:search` 酷我返回结果、QQ 返回 600 条结果、`#detail-overlay` 存在且默认隐藏；截图 `build/smoke-240.png`、报告 `build/smoke-240.json`（均未跟踪、不提交）。R-026 另有隐藏窗口冒烟截图 `build/smoke-230-detail.png`、`errors=[]`。
- **已知限制 / 后续**：见 §9.1 第 6–12 条与 §9.2 新增待办。
- **发布状态**：**未 push、未打 tag、未触发 Release、未升版本号**；`docs/REQUIREMENTS_BACKLOG.md` 由零碎需求记录员维护（R-008 / R-011 / R-017 / R-026 / R-027 / R-028 的状态更新由记录员完成，本次未改台账）。

### 2027-01-02 · 汽水音乐（soda）推进为匿名可用：搜索 / 详情 / 歌词 / 明文播放（**未 push、未升版本号、未发版**）

- **提交**：`c8bc10e` platform: 汽水音乐接入匿名适配器（搜索/详情/歌词/明文播放，会员曲目仅官方试听片段） → 本次 docs 提交（`docs/NETWORK_PROBE.md` / `CHANGELOG.md` [未发布] / `README.md` / `docs/ARCHITECTURE.md` / `docs/PRIVACY.md` / `SECURITY.md` / `THIRD_PARTY_NOTICES.md` / `docs/PROJECT_LOG.md`）。版本号保持 **2.0.4**；`docs/REQUIREMENTS_BACKLOG.md` 仍由零碎需求记录员维护，本次未改台账。
- **调研（2027-01-02，全程匿名实测；脚本在 `build/qishui-research/` 未跟踪、不提交）**：参考 npm `qishui-music-api@0.2.1`（MIT，车机 LunaOpenSDK 协议）与 `guohuiyuan/music-lib`（Go，PC/Web 端点）记录的公开端点后实测：
  - `GET https://open.qishui.com/api/luna/v1/platform/client/token/get/` → 200 `err_no:0`、匿名 `client_token`（22 字符）；
  - `POST https://open.douyin.com/api/luna/v1/platform/search/`（头 `access-token`）→ 200 `err_no:0`、`result_groups[id=tracks]` 20 条 / `has_more:true`；
  - `GET https://beta-luna.douyin.com/luna/h5/seo_track?track_id=<id>&device_platform=web` → 200：曲目详情 + 逐字 KRC 歌词（3508 / 6357 字符等）+ `track_player.video_model`（明文 m4a，无 `encrypt_info`、无 CENC 盒子）；
  - 免费曲目（`limited_free_info: null`）`video_list` 3 档明文（medium 68k / higher 132k / highest 257k），`mvhd` 时长 = 曲目时长（实测 172.9s / 185.4s）；会员曲目（`payType 3` / `limited_free_info` 非空）仅下发 60s / 30s 试听片段（`mvhd` 60.0s / 30.0s）；
  - 车机协议搜索歌曲的 `player_info.full.video_model_info.video_model.video_list` 四档全部 `encrypt_info{encrypt:true, encryption_method:'cenc-aes-ctr', kid, spade_a}` + `gear_des_key` → **CENC 加密，不做解密**，适配器播放只走 `seo_track` 的明文流；
  - `api.qishui.com/luna/pc/search/track`、`/luna/pc/track_v2`（`device_platform=web`）返回 200 空 body（需 `x-helios` / `x-medusa` 签名）；`/luna/pc/search/playlist`、`/luna/pc/playlist/detail` 匿名可读歌单但曲目无播放信息、未接界面；`/luna/pc/charts` 404；未知车机路径 200 空响应。
- **实现**：`electron/adapters/soda.js` 重写为可用匿名适配器（`CAPABILITIES = { search: true, songDetail: true, songUrl: true, lyric: true, playlist: false, login: false }`）：内存缓存匿名 `client_token`（失效错误码 `28001003 / 28001007 / 28001008 / 10007` 自动刷新并最多重试一次）；`carCall` 车机搜索；`fetchSeoTrack`（无签名）；逐字 KRC → 标准 LRC（`parseSodaLyric`）；封面 `coverUrlFrom` 拼 `https://p3-luna.douyinpic.com/img/<uri>~<template_prefix>-resize:960:960.png`；`songUrl` 仅接受 https + 字节 CDN 域名白名单的明文档位（跳过任何带 `encrypt_info` 的档位，无明文则 403 中文降级），按码率从高到低选档，按 `video_meta.size / bitrate` 推算时长、短于曲目 85% 判为 `trial` 并附 `trialMessage`（会员曲目官方试听片段）；`playlist()` 501 降级。`electron/adapters/http.js` 支持 `opts.headers` 合并（可覆盖 UA / 附带匿名协议头），但 `Cookie / Set-Cookie` 头一律丢弃。
- **接线**：`electron/platforms.js` 汽水 → `status: 'ready'`、`loginMode: 'none'`、`adapter: true`、能力矩阵更新、新 `features / note`；`electron/ipc.js` `player:url` 优先采用适配器返回的 `qualityLabel`；`renderer/app.js` `ADAPTER_PLATFORM_IDS` 加入 `'soda'`（设为当前平台后音乐库在线搜索走 `platform:search`）、歌词来源名「汽水音乐歌词」、`r.trialMessage` toast 文案；`renderer/index.html` 平台页 hero 文案同步「汽水音乐已接入匿名搜索 / 歌曲详情 / 歌词 / 播放（免费曲目整曲，会员曲目仅官方试听片段）」。
- **登录态评估（③）**：没有落地「导入汽水 Cookie」或扫码登录。原因：① 会员整曲 / 需登录端点依赖 App 原生安全组件逐请求生成的 `x-helios` / `x-medusa` 签名，即使有 Cookie 也无法在没有官方客户端的环境复现（`guohuiyuan/music-lib` 亦要求外部签名器）；② 车机协议账号态需 ticket-guard P-256 签名与抖音 OAuth 二维码多步流程，复杂且要保存用户凭据。当前方案不保存任何凭据、不引入新风险面；若后续用户明确要求登录态，建议单独评估（至少需用户知情同意、凭据仅本机 store 保存并脱敏展示、不进日志）。
- **验证**：`npm test` **119/119** 通过（12 文件：util 6 / sequence 5 / recommend 20 / updater 16 / platforms 15 / platform-adapters 19 / ncm 6 / qmc 8 / other-decoders 6 / decoders 8 / player-detail 7 / find-samples 3）；Python `unittest` 14/14 通过；`node --check` 检查修改的 `renderer/app.js`、`electron/adapters/soda.js`、`http.js`、`ipc.js`、`platforms.js` 通过；适配器实网自测（`build/qishui-research/live-adapter.cjs`，只打印摘要与主机名）：搜索「晴天 周杰伦」返回 5 条、详情 / 封面 HEAD 200 `image/png`、歌词 16 行（`[00:16.98]雨下了一整夜`）、免费曲 `songUrl` 206 `audio/mp4` `ftypM4A` 非试听、会员曲 `trial: true`、非法 ID 400 / 不存在 404 / 歌单 501。隐藏窗口冒烟（`STUDIO_SMOKE=1` + `STUDIO_USER_DATA=build\smoke-250-userdata` + `STUDIO_UPDATE_MOCK=not-available`，`build/smoke-250-eval.js`）：exit 0、`errors=[]`、6 张平台卡片、汽水卡片「已接入 · 匿名能力」、`platform:adapterInfo` 汽水 4 项 true / 2 项 false、实时 `platform:search` 汽水返回 5 条、`platform:songDetail` / `player:url`（`qualityLabel: '汽水 · 匿名可播 (AAC)'`）/ `player:lyric`（`source: 'soda'`、16 行、首行 `time: 16980`）/ 会员曲 `trial: true` + `trialMessage`、`platform:setActive soda` 成功；报告 `build/smoke-250.json`、截图 `build/smoke-250.png`（均未跟踪、不提交）。
- **告知策略（用户 2027-01-02 指示）**：因汽水音乐平台特殊性，**完整使用需登录官方账号**，用户明确指示「直接告知」即可——不继续实现 Cookie 导入 / 扫码登录 / 绕过签名解锁会员整曲，保留已完成的匿名能力（搜索 / 详情 / 歌词 / 免费曲目播放与会员试听片段），在界面明确告知限制。提交 `729b14b` platform: 汽水音乐在界面明确告知需登录官方账号及匿名能力范围（用户指示）：`electron/platforms.js` soda 新增 `notice` 字段并更新 `note / features`（`status: 'ready'`、`adapter: true`、能力矩阵不变：`search/songDetail/songUrl/lyric = true`，`playlist/login = false`）；`renderer/app.js` 新增 `SODA_NOTICE_FALLBACK` / `sodaNoticeText()` / `updateLibSearchNotice()`，`activatePlatform` 切换时 toast `p.notice`，`showAdapterPlatformModal` 展示 `p.notice`，「音乐库」在线搜索卡片 `#lib-search-notice` 在在线搜索平台为汽水时显示告知，`searchOnlineSongs` 汽水搜索成功后 toast 告知，`loadPlayerSource` 试听片段 toast 回退到 `sodaNoticeText()`；`renderer/index.html` hero 文案加入「因汽水音乐平台特殊性，完整使用需登录官方账号（当前应用暂不提供汽水登录）…」并新增 `#lib-search-notice` 提示位；`tests/platforms.test.js` 断言 soda `note / notice / features` 告知文案，`tests/platform-adapters.test.js` 接线用例补充告知相关文本断言。文档：`CHANGELOG.md` [未发布]、`README.md`、`docs/NETWORK_PROBE.md` 补充告知策略。
- **告知策略验证**：`node --check renderer/app.js`、`electron/platforms.js` 通过；`npm test` **119/119** 通过（用例数不变）；隐藏窗口冒烟（`STUDIO_SMOKE=1` + `STUDIO_USER_DATA=build\smoke-260-userdata` + `STUDIO_UPDATE_MOCK=not-available`，`build/smoke-260-eval.js`）：exit 0、`errors=0`、版本 2.0.4；汽水卡片含「已接入 · 匿名能力」与完整告知文案（`note` / `features` / `notice`）；点击「设为当前」后 `active=soda`、toast 依次为「已切换到「汽水音乐」」+ 告知全文；`#lib-search-notice` 取消隐藏并显示「汽水音乐：因汽水音乐平台特殊性…」；界面点击搜索返回 20 行结果（首行「晴天（杰伦） 汽水音乐 霖」）；报告 `build/smoke-260.json`、截图 `build/smoke-260.png`（均未跟踪、不提交）。
- **发布状态**：**未 push、未打 tag、未触发 Release、未升版本号（仍 2.0.4）**。

### 2027-01-02 · 全部第三方平台接入登录功能（QQ 扫码 / 酷狗·酷我·汽水 Cookie 导入；**未 push、未打 tag、未发布**）

- **基线**：本地 HEAD `bbd694b`（v2.0.5 已发布；远端 main `0df1051` 同树），本轮不升版本号（仍 2.0.5）。
- **提交**（均本地提交）：`5052552` feat(platform): 第三方平台接入登录服务（QQ 扫码 / Cookie 导入 / 官方域名 Cookie 白名单） → `83c1155` feat(renderer): 平台卡片登录/退出入口、扫码与 Cookie 导入弹窗及汽水告知文案 → `2c27244` test(platform): 新增第三方平台登录测试并同步能力矩阵/文案断言 → `c83526a` docs: 补充全部第三方平台登录功能说明与登录方式实测记录 → 本次 PROJECT_LOG 文档提交。**未 push、未打 tag、未触发 Release、版本号保持 2.0.5**；`docs/REQUIREMENTS_BACKLOG.md` 仍由零碎需求记录员维护，本次未改台账。
- **用户指令**：「全部；接入登录的功能」——为全部可登录平台接入登录（本地音乐免登录、网易云扫码保持；QQ 音乐 / 酷狗 / 酷我 / 汽水音乐均要有可用登录入口与状态管理），凭据只存本机 store、脱敏、不进日志/文档/回复，Cookie 只发对应官方域名，不绕过付费 DRM。
- **登录方式调研与实测**（2027-01-02，本机 Node 临时脚本，未记录任何 Cookie / Token / 账号数据；详见 `docs/NETWORK_PROBE.md`「2027-01-02 登录方式调研与实测」）：
  - **QQ 音乐扫码（可用，采用）**：参考 `@yakult-green-tea/qq-music-api@3.4.0` 公开端点和参数，`xui.ptlogin2.qq.com/ssl/ptqrshow` 实测 200 PNG + `Set-Cookie: qrsig`；`ptqrlogin` 仅需 `u1/from_ui/aid/daid/pt_3rd_aid/ptqrtoken`（旧式多余参数报 `ptuiCB('7')`）；本机实测 `build/live-qq-qr.cjs` 调 `createPlatformLogin` 起始成功（`state:'waiting'`，`code:66`，中文「请使用手机 QQ 扫码登录」，二维码 data URL），随后 `check_sig → graph.qq.com/oauth2.0/login_jump → authorize → u.y.qq.com QQConnectLogin.LoginServer/QQLogin` 换 `musicid/musickey` 并转 Cookie `uin/qqmusic_uin/qm_keyst/qqmusic_key` 为协议实现 + mock 覆盖（无真实扫码确认到 confirmed）。
  - **酷狗（扫码不可用 → Cookie 导入）**：`login-user.kugou.com/v2/qrcode`、`/v2/get_userinfo_qrcode`（含参考 `MakcRe/KuGouMusicApi` 的 Web MD5 signature）均返回 `error_code: 20010`，判定匿名扫码不开放，采用导入官方网页 Cookie（需 `token + userid`）。
  - **酷我（扫码不可用 → Cookie 导入）**：`www.kuwo.cn/api/www/login/getQRCode` / `login/qrcode` / `login/getLoginQrCode` / `user/getUserInfo` 均 `{"success":false,"message":"The request is illegal!"}`，`passport.kuwo.cn/login/qrcode` 502，采用导入官方网页 Cookie（需 `kw_token`）。
  - **汽水（抖音 OAuth 不落地 → Cookie 导入，仅账号态）**：`open.douyin.com/oauth/get_qrcode` 返回「缺少参数」；参考 `qishui-music-api@0.2.1` 的抖音车机 OAuth 需 `bd-ticket-guard` P-256 签名与额外凭据存储，桌面端不落地；采用导入官方网页 Cookie（`sessionid / sessionid_ss / sid_tt / sid_guard / uid_tt` 之一），仅保存账号态；PC/App 整曲仍需 `x-helios / x-medusa` 原生签名、会员曲目仅官方试听片段，不绕过。
- **后端实现**：
  - 新增 `electron/platform-login.js`（纯 Node）：`ADAPTER_LOGIN_IDS`、`LOGIN_METHODS`、`QQ_QR`、`sanitizeCookie`（去 `Cookie:` 前缀、拒绝换行/控制字符、≤8192 字符、字段名 `[A-Za-z0-9_.-]+`、值可打印 ASCII 不含 `;`、≤80 项）、`normalizeCookie`、`parseCookieMap`、`maskId`（首 2 + `***` + 末 2；≤4 位为 `***`）、`importCookie`（四平台凭据校验与脱敏 `profile`）、`hash33`、`parsePtuiCb`、`createQqQrLogin`（pending map 仅主进程内存、5 分钟 TTL、状态 66/67/65/0、每一步校验官方域名/协议/路径）、`createPlatformLogin`、`registerPlatformLoginIpc`。
  - IPC（`electron/preload.js` 白名单同步）：`platform:loginStatus` 返回 `{platform, loggedIn, method, profile}`（不含 Cookie）；`platform:loginQr` 仅 QQ；`platform:loginQrCheck` 异常统一转 `{state:'error',code:-1,message}`，confirmed 写 store `method:'qr'` 只返回 profile；`platform:loginCookie` 写 store `method:'cookie'`；`platform:logout` 清该平台会话。
  - `electron/store.js`：`normalizePlatforms` 保留 `method`（`'qr'|'cookie'`）；`setPlatformSession` 支持 `method` 与 `null` 清除；各平台会话独立，不影响网易云。
  - `electron/adapters/http.js`：新增 `hostAllowedForCookie(url, cookieHosts)`（后缀匹配，`evil-y.qq.com` 不放行）；仅 `opts.cookie + opts.cookieHosts` 命中官方域名且为单行可打印 ASCII 时设置 `Cookie` 头；`opts.headers` 中 Cookie/Set-Cookie 一律丢弃；导出 `hostAllowedForCookie`。
  - `electron/adapters/qq.js`：`CAPABILITIES.login = true`、`COOKIE_HOSTS = ['y.qq.com']`；登录时 search/songDetail/lyric 附 Cookie；`songUrl` 匿名 401 中文提示，登录后 `music.vkey.GetVkey/UrlGetVkey`（`webGtk(musickey)`，standard→M500 mp3 / exhigh·higher·320·hq·high→M800 mp3 / lossless·flac·sq→F000 flac，`purl + sip` 拼接），登录失效 401、无 `purl` 403 中文降级。
  - `electron/adapters/kugou.js`：`login=true`、`COOKIE_HOSTS=['kugou.com']`；search/songUrl 登录附 Cookie；`play_url` 存在即放行，无则匿名 403 / 登录后 403 中文降级；歌词保持 502 并提示需额外签名。
  - `electron/adapters/kuwo.js`：`login=true`、`COOKIE_HOSTS=['kuwo.cn']`；search 用 `http://search.kuwo.cn/r.s`、songUrl 用 `http://antiserver.kuwo.cn`（登录 Cookie 只发 `antiserver.kuwo.cn`）；`lyric` 匿名 502 提示，登录后尝试 `https://www.kuwo.cn/api/www/lyric/getLrc?musicId=<rid>&httpsStatus=1`（Cookie + `csrf` 头，取 `kw_token`），失败统一 502 中文降级。
  - `electron/adapters/soda.js`：`login=true`、`COOKIE_HOSTS=['qishui.com','douyin.com']`；登录时 token/get、车机搜索、`seo_track` 附 Cookie；`qualityLabel` 试听为「汽水 · 官方试听片段」、非试听按登录状态「已登录可播 / 匿名可播 (AAC)」；`trialMessage` 说明会员曲目仅官方试听片段、完整播放需官方客户端、不绕过签名与付费限制。
  - `electron/platform-adapters.js`：新增 `LOGIN_CAPABILITIES = { qq:{songUrl:true}, kugou:{songUrl:true}, kuwo:{}, soda:{} }`；`platformCapabilities(id, {loggedIn})` 合并；`createPlatformAdapters(deps)` 支持 `getCookie` / `cookies` / `cookie` 注入；`platform:adapterInfo` 返回 `capabilitiesLoggedIn`。
  - `electron/platforms.js`：QQ `loginMode:'qr'`、`loginLabel:'QQ 扫码登录'`、`loginMethods:['qr','cookie']`；酷狗 / 酷我 / 汽水 `loginMode:'cookie'`、`loginLabel:'导入 Cookie'`、`loginMethods:['cookie']`；四平台 `capabilities.login = true`、`capabilitiesLoggedIn` 与 `LOGIN_CAPABILITIES` 一致；汽水 `notice / note / features` 更新为「因汽水音乐平台特殊性，完整使用需登录汽水官方账号；当前不支持汽水扫码登录，可导入官方 Cookie 保存账号态（仅本机）；匿名与登录后均仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段」；`listPlatforms()` 深拷贝包含 `capabilitiesLoggedIn / loginMethods`。
  - `electron/ipc.js`：`buildPlatformPayload` 返回脱敏 `profile`、`loginMethod`、`capabilitiesLoggedIn`、`loginMethods`（不下发 Cookie）；`registerPlatformAdapterIpc` 注入 `getCookie`；`registerPlatformLoginIpc(handle, { store })` 注册登录 IPC。
- **渲染层（`renderer/app.js` / `renderer/index.html`）**：平台卡片未登录显示「已接入 · 匿名能力」「匿名可用 · 未登录」，已登录显示「已接入 · 已登录」+ 脱敏账号 + 「退出登录」；QQ 卡片「扫码登录」（弹窗显示二维码 data URL、1.5~2s 轮询 waiting/scanned/expired/confirmed/error，过期可刷新，并附 Cookie 导入兜底），酷狗 / 酷我 / 汽水「导入 Cookie 登录」（弹窗输入框 + 弹窗内中文错误提示，如「Cookie 格式不正确：每一项应为 name=value」）；能力弹窗标题标注登录/匿名状态、登录扩展能力标 `登录✓`；平台页 hero 文案更新（本地免登录、网易云扫码、QQ 扫码或 Cookie、酷狗/酷我/汽水 Cookie 导入及汽水特别说明）；汽水提示位与搜索/试听 toast 更新为登录与限制说明。
- **测试**：新 `tests/platform-login.test.js` 9 项；`tests/platforms.test.js`、`tests/platform-adapters.test.js` 同步登录模式、能力矩阵、UI 接线与文案断言；`npm test` **128/128** 通过（13 文件：util 6 / sequence 5 / recommend 20 / updater 16 / platforms / platform-adapters / platform-login 9 / ncm 6 / qmc 8 / other-decoders 6 / decoders 8 / player-detail 7 / find-samples 3）；Python `unittest` **14/14** 通过；修改文件 `node --check` 全部通过。
- **隐藏窗口冒烟**（`STUDIO_SMOKE=1` + `STUDIO_USER_DATA=build\smoke-270-userdata` + `STUDIO_UPDATE_MOCK=not-available` + `STUDIO_SMOKE_EVAL` 读 `build/smoke-270-eval.js`，`Start-Process .\node_modules\electron\dist\electron.exe -ArgumentList '.' -NoNewWindow` + `WaitForExit`，未弹窗）：退出码 0、`errors=0`、版本 2.0.5；卡片按钮：网易云「扫码登录」，本地音乐无登录/退出按钮，QQ 有「扫码登录」，酷狗/酷我/汽水有「导入 Cookie 登录」，四张第三方卡片均显示「已接入 · 匿名能力」「匿名可用 · 未登录」，汽水卡片含需登录官方账号与限制告知；点击 QQ 登录后弹窗标题「QQ 音乐 · QQ 扫码登录」，展示真实接口返回的二维码（`data:image/png;base64,…`）、状态「请使用手机 QQ 扫码登录」、含 Cookie 兜底表单；酷狗弹窗输入无效 Cookie 显示中文错误；输入模拟 Cookie（测试假数据，不写入真实配置）保存后卡片显示「已接入 · 已登录 酷狗用户 87***21」+「退出登录」，`platforms:list` / `platform:loginStatus` 返回 `loggedIn:true, method:'cookie', profile` 且界面与返回值不泄露原始 Cookie；点击「退出登录」后恢复匿名状态并 toast「已退出「酷狗音乐」登录」，其它平台登录状态不受影响。报告 `build/smoke-270.json`、截图 `build/smoke-270.png` 等均为未跟踪临时产物，不提交。
- **仍受限 / 未做真实账号回归**：QQ 扫码仅实测到起始二维码与 `66` 等待（无真实扫码到 confirmed）；QQ 登录后 `UrlGetVkey`、酷狗带 Cookie `play/getdata`、酷我带 Cookie `getLrc` 仅按公开协议实现 + mock 单测，真实账号下的可用性取决于各平台账号权限与接口变化；酷狗歌词下载签名、酷我匿名歌词、汽水 PC/App 整曲签名（`x-helios` / `x-medusa`）与会员整曲 / CENC 均不绕过，返回中文降级或仅官方试听片段。用户需自行遵守各平台用户协议，Cookie 仅本机保存、可随时退出。
- **发布状态**：**未 push、未打 tag、未触发 Release、未升版本号（仍 2.0.5）**。

---

## 12. 工具环境补充 · fastsh

> 记录时间：2027-01-01（UTC+8）。性质：**本机 / 用户级命令执行加速工具接入记录，不属于项目源码或依赖**；不改变 `D:\DSH-DB\netease-playlist-studio` 的技术栈、构建与发布流程。

### 12.1 接入缘由

- 2027-01-01 用户要求：将 GitHub 上找到的 **fastsh** 接入当前环境，用于加速 cmd / PowerShell 调用（减少每次 shell 启动与子进程开销，支持内置命令与并行批处理）。

### 12.2 版本、下载与校验

| 项 | 值 |
|---|---|
| 项目 / 版本 | `QwinkleTee/fastsh` **v2.0.3**，Windows x86_64 单文件版 |
| 下载物 | `fastsh-windows-x86_64.exe` |
| 校验 | 核对官方 `SHA256SUMS.txt` 通过：`fastsh-windows-x86_64.exe` SHA256 = `3623fb92307a8c8a8ccd74666a30551531201717bc58008f7e88824d9c90a809` |
| 安装路径 | `C:\Users\26566\AppData\Local\fastsh\fastsh.exe` |

### 12.3 安装动作与改动范围（`fastsh install --with-rules`）

- 自动检测并配置了以下客户端 / 环境（均保留 `.fastsh.bak` 备份，可回滚）：
  - **DSH Desktop**：`~/.dsh/profiles/desktop`
  - **DSH web**：`~/.dsh/profiles/web`
  - **Claude Code**：`~/.claude.json`、`~/.claude/rules/fastsh.md`、`~/.claude/settings.json`（hooks）
  - **Claude Desktop**
  - **Copilot CLI**：`~/.copilot`
- 创建开始菜单快捷方式 `fastsh.lnk`。
- 以上均为用户目录配置，**未改动项目仓库任何文件**。
- 卸载方式：`fastsh uninstall`，随后删除 `%LOCALAPPDATA%\fastsh` 目录。

### 12.4 实测性能（fastsh doctor + 主代理 batch 实测）

`fastsh doctor`（本机）：

| 测试项 | 耗时 / 结果 |
|---|---|
| built-in `echo` | 0.31 ms |
| 12x 并行 | 23 ms |
| 6x 并行 `rg` | 40 ms → 20 ms |
| external `cmd` | 94 ms |
| PowerShell 5.1 | 593.7 ms（相对 built-in 慢 **1941x**） |

主代理 batch 实测（`--cwd` 指向项目目录，6 条命令：`git status` / `git log` / `rg --counts` / `fd` / `node --version` / `echo`）：

- 总耗时 **407 ms**，exit 0；其中 `rg`（built-in）56 ms、`fd` 25 ms。
- 20 次独立 `fastsh run -q "echo ok"` 累计 **1634 ms**（每次仍有一次 PowerShell 启动外部 exe 的开销）→ **多个独立命令优先合并成一次 `fastsh batch`，不要循环多次 `fastsh run`**。

### 12.5 使用约定

1. **优先 fastsh**：主代理后续 cmd / PowerShell 类任务优先使用：
   - `fastsh batch`：多条独立命令一次并行执行（首选，避免重复起进程）；
   - `fastsh run`：单条内置命令（`rg` / `fd` / `awk` / `jq` / `sed` / `diff` / `outline` / `slice` 等，零子进程，最快）。
2. **回退 PowerShell 工具**：复杂 PowerShell cmdlet、JSON 结构操作、需要交互/状态保持/长时运行的任务，仍使用 PowerShell 工具。
3. **MCP 工具加载**：fastsh 的 MCP 工具需在支持 MCP 的客户端**重启 / 重载后**才会出现在工具列表；本会话 harness 工具列表未动态加载，因此先在 PowerShell 工具内直接调用 `fastsh` CLI（`C:\Users\26566\AppData\Local\fastsh\fastsh.exe`），效果相同，不要因 MCP 工具未出现而误判 fastsh 不可用。
4. **项目边界**：fastsh 是用户级工具，不写入 `package.json` 脚本、不提交到仓库、不写进 README 的「从源码开发」步骤；仅在本文件记录。
5. **安全**：fastsh 为第三方工具，仅通过官方发布校验安装；后续升级需重新核对 `SHA256SUMS.txt`。不涉及任何 PAT / Cookie / 密钥记录。

### 12.6 协作提醒

- 截至本记录时，工作区 `README.md` 存在**非本工具接入产生**的未提交修改（`git status` 显示 `M README.md`）；fastsh 接入过程未改动 `README.md`，后续提交 / 整理时请勿误将其当作 fastsh 变更改动或回退。
  - **后续更新（2027-01-01，v2.0.2）**：该 README 修改即 R-022 文案改版（精简 + emoji 图示化清单），已随 commit `24c3a31` 提交并 push `main`，工作区 `README.md` 现已无未提交改动（见 §11）。
- 同批未跟踪项：`docs/REQUIREMENTS_BACKLOG.md`（零碎需求台账，另有子代理维护）、`build/`、`NeteasePlaylistStudio/`（见 §6.5、§11）。

---

## 附录 A：关键事实证据索引

| 事实 | 来源文件 / 命令 |
|---|---|
| 当前版本 2.0.2、HEAD `24c3a31`（无 tag；最近 tag `v2.0.1` = `1ddc7b9`）、tag 列表与日期 | `git log --oneline --decorate -n 40`、`git for-each-ref refs/tags`、`package.json` |
| v2.0.1 改动范围（25 文件 +3450/−51） | `git show --stat 1ddc7b9` |
| v2.0.2 改动范围（9 文件 +131/−66）与提交说明 | `git show --stat 24c3a31`（`CHANGELOG.md`、`README.md`、`docs/ARCHITECTURE.md`、`electron/updater.js`、`package.json`、`python/studio_core.py`、`renderer/app.js`、`renderer/index.html`、`tests/updater.test.js`） |
| 版本演进与各版本测试数 | `CHANGELOG.md`（[1.0.0]–[2.0.2]） |
| 品牌、功能、使用说明、构建命令、项目结构 | `README.md` |
| 模块设计、数据目录、测试说明 | `docs/ARCHITECTURE.md`（§4.1–§4.5、§5、§6、数据目录、测试） |
| 隐私与数据流 | `docs/PRIVACY.md` |
| 安全策略与 CSP / 解码器安全声明 | `SECURITY.md` |
| 第三方许可（含 unlock-music、kgm.mask） | `THIRD_PARTY_NOTICES.md` |
| 解码器实现细节 | `electron/qmc.js`、`kgm.js`、`kwm.js`、`xm.js`、`tm.js`、`ncm.js`、`decoders.js`、`audio-tags.js` 头部注释与导出 |
| 本地曲库扫描与加密字段 | `electron/local-library.js`（`AUDIO_EXTS` 16–22 行、`extractDecryptedTags` 287–、`scanFolders` 462–520 行） |
| 流式解密与冒烟钩子 | `electron/main.js`（`serveEncryptedTrack` 45–78、协议 80–101、冒烟 155–221） |
| `player:url` 本地分支 | `electron/ipc.js` 178–208 |
| Store 白名单 | `electron/store.js` 88 行 `encrypted: ['ncm','qmc','kgm','kwm','xm','tm'].includes(...)` |
| 渲染层标签 | `renderer/app.js` 2816、2938 行 |
| 结构改造 / 更新 / 平台 | `electron/updater.js`、`electron/platforms.js`、`electron/python.js` |
| 构建与打包配置 | `package.json` scripts、`electron-builder.yml`、`scripts/build-core.mjs`、`.github/workflows/release.yml`、`ci.yml` |
| kgm-mask 大小与哈希 | `Get-FileHash -Algorithm SHA256 electron/vendor/kgm-mask.bin` → `BAB00C80…FC1`，4,194,304 字节 |
| 测试实测 | 2027-01-01（v2.0.2）：`node --test` 9 文件 → 85 pass / 0 fail（`tests/updater.test.js` 11 项）；`E:\py\python.exe -m unittest discover` → Ran 14 tests OK |
| 本地构建环境 | `E:\py\python.exe` 存在（Python 3.13.16）、`node --version` = v22.23.2、`node_modules\electron\dist` 存在、`python\dist\studio-core.exe` 存在、`dist\latest.yml` = 1.5.0 |
