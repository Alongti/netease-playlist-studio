# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [2.0.6] - 2027-01-02

### 新增

- **全部第三方平台接入登录功能**（本地音乐免登录、网易云音乐既有扫码登录保持不变；QQ 音乐 / 酷狗 / 酷我 / 汽水音乐均可登录、查看登录状态、退出登录）：
  - 新增 `electron/platform-login.js`（纯 Node，无 Electron 依赖）：QQ 扫码登录完整链路（`xui.ptlogin2.qq.com/ssl/ptqrshow` → `ptqrlogin` 轮询 66 / 67 / 65 / 0 → `ssl.ptlogin2.graph.qq.com/check_sig` → `graph.qq.com/oauth2.0/login_jump` → `authorize` → `u.y.qq.com/cgi-bin/musicu.fcg` `QQConnectLogin.LoginServer/QQLogin` 换取 `musicid / musickey`，再转为 `uin / qqmusic_uin / qm_keyst / qqmusic_key` Cookie）；严格校验每一步跳转域名（只允许 `xui.ptlogin2.qq.com` / `ssl.ptlogin2.graph.qq.com` / `graph.qq.com` / `y.qq.com` / `u.y.qq.com`），二维码临时 `qrsig` 只存在主进程内存，不落盘、不下发渲染层。
  - 通用「导入官方网页 Cookie」登录（QQ 音乐作为扫码兜底，酷狗 / 酷我 / 汽水音乐主方式）：`sanitizeCookie` 校验格式与长度（8192 字符、最多 80 项、拒绝控制字符），按平台校验关键凭据（QQ `qm_keyst / qqmusic_key`、酷狗 `token + userid`、酷我 `kw_token`、汽水 `sessionid / sessionid_ss / sid_tt / sid_guard / uid_tt`），仅提取**脱敏**昵称 / UID（如 `QQ 用户 12***89`、`酷狗用户 87***21`、`酷我用户`、`汽水用户 ab***56`），失败返回中文错误。
  - 新增 IPC：`platform:loginStatus` / `platform:loginQr` / `platform:loginQrCheck` / `platform:loginCookie` / `platform:logout`（已加入 `electron/preload.js` 白名单），只操作 `store.platforms.sessions[platformId]`；返回值与界面不包含原始 Cookie，各平台会话相互独立；`store.js` 会话结构新增 `method: 'qr' | 'cookie'`，兼容旧配置。
  - 适配器登录态联动：`electron/adapters/http.js` 新增显式 `opts.cookie + opts.cookieHosts` 白名单机制，登录 Cookie **只发往对应平台官方域名**（QQ `y.qq.com`、酷狗 `kugou.com`、酷我 `kuwo.cn`、汽水 `qishui.com / douyin.com`）；`opts.headers` 中的 `Cookie / Set-Cookie` 仍一律丢弃，未登录不发 Cookie。
  - 已登录能力（按实测 / 协议实现如实标注）：QQ 音乐登录后调用 `music.vkey.GetVkey/UrlGetVkey`（网页播放器身份 + Cookie + `g_tk`）获取播放链接，登录失效返回 401 中文提示、无 `purl`（VIP / 版权受限）返回 403 中文提示；酷狗登录后 `play/getdata` 携带 Cookie，`play_url` 存在即放行，否则按 VIP / 版权 / Cookie 过期降级；酷我登录后尝试 `www.kuwo.cn/api/www/lyric/getLrc`（携带 Cookie + `csrf`）并在失败时中文降级；汽水登录后搜索 / 详情 / 歌词 / 播放请求附带官方 Cookie，但 PC / App 整曲端点仍需原生签名（`x-helios` / `x-medusa`），会员曲目仍只播放官方试听片段，不绕过签名 / 付费 DRM / CENC。
  - 平台元数据（`electron/platforms.js`）：QQ 音乐 `loginMode: 'qr'`、`loginLabel: 'QQ 扫码登录'`、`loginMethods: ['qr','cookie']`；酷狗 / 酷我 / 汽水 `loginMode: 'cookie'`、`loginLabel: '导入 Cookie'`、`loginMethods: ['cookie']`；四平台 `capabilities.login = true`，新增 `capabilitiesLoggedIn`（QQ / 酷狗为 `{ songUrl: true }`，酷我 / 汽水为 `{}`）；汽水 `notice / note / features` 更新为「完整使用需登录汽水官方账号；当前不支持汽水扫码登录，可导入官方 Cookie 保存账号态（仅本机）；匿名与登录后均仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段」。
  - 界面（`renderer/app.js` / `renderer/index.html`）：「平台与外观」平台卡片新增登录 / 退出登录按钮（QQ 显示「扫码登录」并附 Cookie 导入入口，酷狗 / 酷我 / 汽水显示「导入 Cookie 登录」），登录后显示「已接入 · 已登录」徽章与脱敏账号名、按钮切换为「退出登录」；扫码弹窗展示二维码、轮询状态并自动刷新过期二维码；Cookie 弹窗提供输入框、说明与非模态化错误提示（错误显示在弹窗内）；能力弹窗显示「登录✓」能力差异；平台页 hero 文案同步；汽水音乐搜索 / 试听提示与音乐库在线搜索提示位更新为新的登录与限制说明。
  - 实测（2027-01-02，`docs/NETWORK_PROBE.md` 已记录）：QQ `ptqrshow` 实测返回 200 + PNG + `qrsig`，使用本模块对官方端点实测 `start()` 成功返回二维码 data URL、`check()` 轮询返回 `66`（等待扫码，中文提示「请使用手机 QQ 扫码登录」）；酷狗 `login-user.kugou.com/v2/qrcode`、`/v2/get_userinfo_qrcode`（含 Web 签名）返回 `error_code: 20010` 不可用，酷我 `www.kuwo.cn/api/www/*` 匿名返回 `The request is illegal!`、`passport.kuwo.cn/login/qrcode` 502，汽水 `open.douyin.com/oauth/get_qrcode` 返回「缺少参数」且抖音 OAuth 需 ticket-guard P-256 签名与额外凭据存储，故酷狗 / 酷我 / 汽水最终采用官方网页 Cookie 导入方案。受限于无真实账号凭据，已登录后的 QQ `UrlGetVkey` / 酷狗 `play/getdata` / 酷我 `getLrc` 使用 mock 单测覆盖，未做真实账号回归；真实账号可用性以实际请求返回为准。

### 变更

- 新增 `tests/platform-login.test.js`（9 项：Cookie 校验与脱敏导入、QQ 扫码全链路 mock、QQ 扫码异常 / 越权跳转拒绝、登录 IPC 与 store 会话隔离及不泄露 Cookie、QQ 扫码确认写会话、http Cookie 白名单、QQ 登录后 `UrlGetVkey`、酷狗 / 酷我 / 汽水登录态请求与降级）；`tests/platforms.test.js`、`tests/platform-adapters.test.js` 同步登录模式、能力矩阵、文案与新接线断言；`package.json` 的 `test` 脚本加入新测试文件，Node 测试 119 → **128 项**，Python 测试保持 **14 项**。
- `docs/NETWORK_PROBE.md`、`README.md`、`docs/ARCHITECTURE.md`、`docs/PRIVACY.md`、`SECURITY.md`、`docs/PROJECT_LOG.md` 同步登录能力、Cookie 数据边界（仅本机、仅发往官方域名、脱敏显示、不进日志）与合规提示；`package.json` 描述更新。
- 版本号升至 **2.0.6**（按 v2.0.1 → v2.0.2 → v2.0.3 → v2.0.4 → v2.0.5 → v2.0.6 顺序迭代），打包产物为 `NeteasePlaylistStudio-Setup-2.0.6.exe` 与 `NeteasePlaylistStudio-2.0.6-win-x64.zip`；仍受限项（QQ / 酷狗会员与无版权曲目、酷我 / 酷狗歌词签名接口、汽水会员整曲与 CENC）不绕过付费 DRM。

## [2.0.5] - 2027-01-02

### 新增

- **汽水音乐（soda）从「接口预留」推进为匿名可用**：新增 `electron/adapters/soda.js` 实现（复用 `electron/adapters/http.js`，不引入新依赖，不登录、不带 Cookie、不做业务请求签名）：
  - 匿名搜索：车机 LunaOpenSDK 公开协议（`open.qishui.com` 领取匿名 `client_token` → `open.douyin.com/api/luna/v1/platform/search/`），归一化歌名 / 歌手 / 专辑 / 封面 / 时长；
  - 歌曲详情 + 歌词 + 播放链接：Web 分享页 `seo_track` 接口（`beta-luna.douyin.com/luna/h5/seo_track`，无需签名）；逐字 KRC 歌词转换为标准 LRC；
  - 播放：只使用 `track_player.video_model` 中的**明文 m4a**；免费曲目整曲匿名可播，会员曲目仅使用官方下发的 30 / 60 秒试听片段（适配器按 `video_meta` 推算音频时长，短于曲目时长 85% 时标记 `trial` 并在界面 toast 说明）；带 `encrypt_info` 的 CENC-AES-CTR 档位一律跳过，绝不解密、不绕过付费限制；无明文档位时返回 403 中文降级。
  - `client_token` 只在内存缓存，遇到失效错误码（`28001003 / 28001007 / 28001008 / 10007`）自动刷新并最多重试一次；`electron/adapters/http.js` 支持合并自定义匿名协议头，但 `Cookie / Set-Cookie` 一律丢弃。
- 平台元数据 `electron/platforms.js`：汽水音乐 `status: reserved → ready`、`loginMode: none`、`adapter: true`，能力矩阵 `search / songDetail / songUrl / lyric = true`，`playlist / login = false`，更新 `features / note`；渲染层 `ADAPTER_PLATFORM_IDS` 加入 `soda`（设为当前平台后音乐库在线搜索走汽水匿名接口），歌词来源显示「汽水音乐歌词」，试听片段 toast 支持适配器自定义文案；「平台与外观」页 hero 文案与能力弹窗同步更新；`player:url` 优先采用适配器返回的 `qualityLabel`。
- **汽水音乐特殊性告知（用户指示）**：因汽水音乐平台特殊性，完整使用需登录官方账号；当前版本不提供汽水登录（不接入 Cookie 导入 / 扫码登录，也不通过签名解锁会员整曲）。`electron/platforms.js` 的 soda 元数据新增 `notice` 字段并更新 `note / features`（保留 `status: 'ready'`、`adapter: true` 与能力矩阵不变）；界面在平台卡片说明、能力弹窗、切换到汽水时的 toast、「平台与外观」页 hero 文案、音乐库在线搜索卡片提示位 `#lib-search-notice`（当前在线搜索平台为汽水时显示）、汽水搜索结果 toast 与试听片段 toast 中明确告知：匿名仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段。
- `docs/NETWORK_PROBE.md` 补充 2027-01-02 汽水实测（可用端点、CENC 加密流、需签名端点、试听片段规则与合规边界）；`docs/PRIVACY.md`、`SECURITY.md`、`docs/ARCHITECTURE.md`、`README.md`、`docs/PROJECT_LOG.md` 同步汽水适配器域名与数据边界。

### 变更

- `tests/platform-adapters.test.js` 替换原汽水占位用例并新增 7 项（搜索归一化与请求头、详情与逐字歌词转 LRC、明文优选 / 试听标记 / CENC 降级、令牌刷新重试、参数校验与歌单降级、http 头合并与 Cookie 丢弃、渲染层接线），`tests/platforms.test.js` 更新汽水为已接入匿名适配器平台并断言 `note / notice / features` 告知文案：Node 测试 113 → 119 项，Python 测试保持 14 项。
- 版本号升至 **2.0.5**（按 v2.0.1 → v2.0.2 → v2.0.3 → v2.0.4 → v2.0.5 顺序迭代），打包产物为 `NeteasePlaylistStudio-Setup-2.0.5.exe` 与 `NeteasePlaylistStudio-2.0.5-win-x64.zip`。

## [2.0.4] - 2027-01-02

### 新增

- **歌曲详情 / 完整播放器页面**（R-026）：点击每日推荐卡片或底部迷你播放器主体打开深色覆盖层——左侧黑胶旋转封面，右侧歌名 / 专辑 / 歌手 / 来源 / 年份与「歌词 / 百科 / 相似推荐」三标签页，底部红心（喜欢状态 + 数量）、评论数、上一首 / 播放暂停 / 下一首、播放队列、音质、加入歌单、歌词、音量与更多菜单；同时服务每日推荐与曲库试听两个播放引擎。
  - 新增 IPC：`player:detail`（歌曲详情 + 红心数 `/song/red/count` + 评论数 `/comment/music`，已登录才查 `/song/like/check`）、`player:similar`、`player:wiki`（复用百科缓存）、`player:like`（已登录走 weapi 红心，未登录 / 本地 / 未接入平台只读降级）、`player:comments`；计数缺失返回 `null` 显示「—」，不伪造数据。
  - 平台适配：本地音乐走本地信息与 `.lrc`，QQ / 酷狗 / 酷我 / 汽水给出中文降级占位。
- **更新包下载支持「暂停下载」与「重新下载」**（R-027）：`electron/updater.js` 新增 `paused` 状态、`CancellationToken` 取消与 `pause()` / `redownload()` 方法，新增 IPC `update:pause` / `update:redownload`；重新下载会丢弃旧连接、进度从 0 重新建立连接（适合中途开 VPN 后提速）；下载弹窗与顶栏胶囊新增「暂停下载」「重新下载」按钮与「已暂停 42%」显示；冒烟模拟新增 `STUDIO_UPDATE_MOCK=paused`。限制：取消后不可断点续传，「继续下载」等同重新下载。
- **QQ 音乐 / 酷狗 / 酷我接入匿名公开接口适配器**（R-028，汽水音乐暂保留预留）：新增 `electron/adapters/*`、`electron/platform-adapters.js` 与 IPC `platform:adapterInfo` / `platform:search` / `platform:songDetail` / `platform:songUrl` / `platform:lyric`；`player:url` / `player:lyric` 对适配器平台转发。
  - 能力（2027-01-01 实测，详见 `docs/NETWORK_PROBE.md`）：QQ 音乐 = 搜索 / 歌曲详情 / 歌词（播放链接需登录，降级提示）；酷狗 = 搜索（播放与歌词下载需登录 / 签名，降级提示）；酷我 = 搜索 / 标准码流试听（歌词接口受限，降级提示）；汽水音乐 = 无可用匿名接口（需签名与登录，保留 `reserved`）。
  - 「平台与外观」页显示各平台「已接入 · 匿名能力」徽章与能力说明；把 QQ 音乐 / 酷狗 / 酷我设为当前平台后，音乐库在线搜索改用该平台匿名接口。
- **真实样本只读扫描工具**（R-008 配套）：`scripts/find-encrypted-samples.js` 只读列出本机 `.ncm / .qmc* / .mflac* / .mgg* / .kgm* / .kwm / .xm / .tm*` 文件（不复制、不上传）。

### 变更

- `tests/` 新增 `player-detail.test.js`、`platform-adapters.test.js`、`find-samples.test.js`，Node 测试 85 → 113 项；Python 测试保持 14 项。
- `docs/PRIVACY.md`、`SECURITY.md` 补充第三方平台匿名适配器的请求域名与数据边界说明。
- `docs/ARCHITECTURE.md` 更正旧称 `serveNcmTrack` → `serveEncryptedTrack`，补充 R-026 / R-027 / R-028 通道与设计说明。
- 版本号升至 **2.0.4**（按 v2.0.1 → v2.0.2 → v2.0.3 → v2.0.4 顺序迭代），打包产物为 `NeteasePlaylistStudio-Setup-2.0.4.exe` 与 `NeteasePlaylistStudio-2.0.4-win-x64.zip`。

## [2.0.3] - 2027-01-01

### 新增

- **启动自检发现新版本时自动弹窗提示**：每次启动自检若发现新版本，直接弹窗「发现新版本 vX」并展示本次更新内容，可点击「下载更新」或关闭稍后处理；周期检查仍以顶栏胶囊 + toast 提醒，手动检查行为不变。
- **更新内容精简展示**：`renderer/app.js` 的 `updateNotesHtml` 对更新说明做精简（最多 5 行、每行最多 64 字、总计最多 260 字，超出以省略号结尾；空内容回退为通用提示），避免弹窗内容过长。
- `electron/updater.js`：冒烟模拟新增 `STUDIO_UPDATE_MOCK=startup-available`（初始保持 idle，由 `start()` 启动自检转为 available，用于验证启动弹窗）；`tests/updater.test.js` 补充对应断言（Node 测试仍 85 项，全部通过）。

### 变更

- 版本号升至 **2.0.3**（按 v2.0.1 → v2.0.2 → v2.0.3 顺序迭代），打包产物为 `NeteasePlaylistStudio-Setup-2.0.3.exe` 与 `NeteasePlaylistStudio-2.0.3-win-x64.zip`。

## [2.0.2] - 2027-01-01

### 新增

- **每次启动自动检查版本并明确提醒**：安装版每次启动后都会在后台自检是否有新版本，并把结果明确提示给用户。
  - `electron/updater.js`：状态新增 `startup` 标记；`start()` 首次自动检查调用 `check({ manual: false, startup: true })`，周期检查与手动检查保持 `startup: false`；冒烟模拟模式（`STUDIO_UPDATE_MOCK=not-available`）也支持启动自检状态流。
  - `renderer/app.js`：启动自检未发现新版本时 toast 提示「已是最新版本 vX.Y.Z」；发现新版本沿用顶栏更新胶囊并 toast「发现新版本 vX，点击右上角即可更新」；启动自检失败时以中文提示检查失败；手动检查行为不变。
  - `tests/updater.test.js` 新增 2 项（共 85 项）：`start()` 自动检查的 `startup` 标记与状态推送、周期/手动检查不标记 `startup`、冒烟模拟 `not-available` 的启动自检流。
- **项目文案改版**：`README.md` 改为更精简的图示化清单风格（`✨ 特性` 等小标题 + emoji 开头短句），同步更新版本徽章与 2.0.2 下载名。

### 变更

- 版本号升级到 **2.0.2**（按约定从 v2.0.1 起新版本按 v2.0.2、v2.0.3… 顺序递增），打包产物为 `NeteasePlaylistStudio-Setup-2.0.2.exe` 与 `NeteasePlaylistStudio-2.0.2-win-x64.zip`。

## [2.0.1] - 2027-01-01

### 新增

- **更多平台加密下载格式内置解码**：除已有的网易云 `.ncm` 外，本地曲库现在可直接扫描、读标签并边读边解密播放 QQ 音乐 / 酷狗 / 酷我 / 虾米 / QQ TM 的加密下载文件，全程纯 Node 实现（无原生依赖、不联网、不生成解密副本）。
  - `electron/qmc.js` —— **QQ 音乐 QMC**（`.qmc0/.qmc2/.qmc3/.qmcflac/.qmcogg/.qmcra/.qmca/.bkcmp3/.bkcflac/.tkm` 与 `.mflac/.mflac0/.mflac1/.mgg/.mgg0/.mgg1/.mggl`）：解析文件尾 QTag / key 信息，支持静态密码、Map v2 与 RC4 三种密码，支持任意偏移流式解密。限制：仅实现单层 V1 TEA EKey，不含 `QQMusic EncV2,Key:` 双层加密 EKey 与需要联网取密钥的 STag 尾部（遇到会抛出明确中文错误）；`qmcra` 无可靠格式依据由嗅探兜底。
  - `electron/kgm.js` —— **酷狗 KGM / KGMA / VPR**：解析 KGM/VPR 文件头与 key1，按 4 MiB 真实掩码（`electron/vendor/kgm-mask.bin`，SHA256 `BAB00C80…8FC1`）与预定义表生成掩码流解密；掩码覆盖约 67.1 MiB 音频，超出部分沿用上游越界取 0 语义。
  - `electron/kwm.js` —— **酷我 KWM**：`yeelion-kuwo-tme` 头、u64LE 密钥转 32 字节 mask、音频偏移 `0x400` 逐字节异或解密（不含 raw AAC 兼容分支）。
  - `electron/xm.js` —— **虾米 XM**：`ifmt` 头、`FileTypeMap`（WAV/FLAC/MP3/A4M）、`dataOffset` 与逐字节 `(b - key) ^ 0xff` 解密。
  - `electron/tm.js` —— **QQ TM**（`.tm0/.tm2/.tm3/.tm6`）：校验长度并替换前 8 字节为 `ftyp` 头得到 M4A。
  - `electron/decoders.js` —— 统一解码器注册表：`decoderKindForPath / isEncryptedPath / readDecryptHeader / decryptChunk / createDecryptStream / readDecryptedRange / kindLabel / mimeForFormat`，把 NCM / QMC / KGM / KWM / XM / TM 收敛为同一套接口（统一 header `{ kind, format, audioOffset, audioSize }`，流式 `Transform` 支持任意 Range 起点）。
  - **内嵌元数据与封面解析**：新增 `electron/audio-tags.js`，对解密后的真实容器嗅探格式并解析 —— MP3（ID3v2 标题/歌手/专辑/年份/APIC 封面 + ID3v1 兜底）、FLAC（VORBIS_COMMENT / PICTURE / STREAMINFO 时长）、OGG Vorbis/Opus（注释头与 `METADATA_BLOCK_PICTURE` 封面）、M4A/MP4（`moov/udta/meta/ilst`，含 `covr` 封面）、WAV（`LIST INFO` 与时长）；`local-library.extractDecryptedTags` 在扫描时解密文件头区间读取这些信息并缓存封面到 `local-covers/`，损坏或缺少内嵌密钥的文件退回文件名、不阻塞扫描。
  - **扫描 · 播放 · 界面**：`local-library` 音频扩展名纳入全部加密后缀；`main.js` 把 NCM 专用播放路径升级为通用 `serveEncryptedTrack`（按 Range 200 / 206 / 416 流式返回，`Content-Type` 按真实格式，`Content-Length` / `Content-Range` 正确，header 按 `path + mtime + size + kind` 缓存最多 24 条）；`ipc.js` 的 `player:url` 对任意加密曲目先校验文件头并输出「QMC 解码 · FLAC」等音质文案，失败时给出具体原因；`store.js` 白名单保留 `encrypted: ncm/qmc/kgm/kwm/xm/tm`；本地曲库列表标签显示 `MFLAC→FLAC`、`KWM→FLAC`、`TM2→M4A` 等，悬停说明「平台加密文件，播放时由内置解码器实时解密」。
  - **测试**：新增 `tests/qmc.test.js`（8 项：整段往返、任意偏移分块、流式 Range、RC4 跨段、QTag/songId、非法文件报错等）、`tests/other-decoders.test.js`（6 项：KGM/KGMA/VPR、KWM、XM、TM 往返与分块一致、格式嗅探）、`tests/decoders.test.js`（8 项：扩展名注册表、OGG/M4A/WAV/FLAC 标签解析、QMC MP3 / KWM FLAC / TM M4A 扫描解密提取标题/歌手/专辑/封面/时长入库、损坏文件兜底）；`npm test` 现共 83 项全部通过。隐藏窗口冒烟验证：KWM 加密的真实 WAV 经 `studio-local://` `<audio>` 流式播放时长 0.6s 正确，曲库标签与「QMC 解码 · MP3」等文案正确，渲染层 0 报错。

### 变更

- 「平台与外观」页暂时隐藏「账号与同步（接口预留）」卡片：后续计划采用自有云服务器账号体系（用户可选登录并将数据同步到云端，不强制所有用户注册登录），功能正式开放前界面不再展示该入口；`electron/account.js` 与 `account:*` 预留通道保持不变。
- 应用与本地核心版本号升级到 2.0.1（按用户要求以此版本号发布），打包产物为 `NeteasePlaylistStudio-Setup-2.0.1.exe` 与 `NeteasePlaylistStudio-2.0.1-win-x64.zip`。
- 说明：各解码器的算法与酷狗掩码参考开源项目 unlock-music（MIT），真实版权音乐样本未做端到端验证，功能由自造加密夹具测试覆盖。

## [2.1.0] - 2027-01-01

### 新增

- **网易云加密下载文件（`.ncm`）内置解码**：直接扫描并播放网易云音乐下载的独家 `.ncm` 文件，无需手动转换。
  - 新增 `electron/ncm.js`：纯 Node 实现（无原生依赖）—— 按 NCM 结构解析主密钥（异或 0x64 + AES-128-ECB）、元数据（异或 0x63 → Base64 → AES-128-ECB → JSON）、CRC / 保留位、内嵌封面与音频起始偏移；用 RC4 变体 KSA 生成 256 字节密钥盒，按位置相关的密钥流逐字节异或解密，因此支持从任意音频偏移随机访问（Range 拖动即点即播）。
  - **扫描**：`local-library` 将 `.ncm` 纳入音频扩展名，扫描时只读文件头，用 NCM 元数据填充标题 / 歌手（多位歌手用 `/` 连接）/ 专辑 / 时长 / 码率，并按真实编码格式（如 `flac`、`mp3`）写入曲库索引的新字段 `format`、`encrypted: 'ncm'`；内嵌封面缓存到 `local-covers/`，同名 `.lrc` 歌词照常识别。损坏的 `.ncm` 退回文件名显示，不阻塞曲库扫描。
  - **播放**：`studio-local://track/<id>` 对 `.ncm` 边读边解密（支持 `Range`：200 / 206 / 416，`Content-Range` 与 `Content-Length` 正确，`Content-Type` 按真实格式返回 audio/flac、audio/mpeg 等），解密只在内存流中进行、不把解密结果落盘；切歌 / 拖动进度条 / 上下首与普通本地歌曲体验一致。
  - **界面**：本地曲库列表的格式标签显示 `NCM·FLAC` 等（悬停说明「网易云加密文件，播放时由内置解码器实时解密」），播放器音质栏显示「NCM 解码 · FLAC」；文件损坏或不是有效 NCM 时提示「NCM 文件已损坏或不是有效的网易云加密文件，无法解码」。
  - 新增 `tests/ncm.test.js`（6 项）：构造加密 NCM 夹具验证元数据 / 封面 / 音频解密、流式与分段 Range 解密一致、扫描入库（标题 / 歌手 / 格式 / 时长 / 封面 / 歌词）与 Store 字段保留、损坏文件兜底。`npm test` 现共 61 项 Node 测试。

### 变更

- 应用与本地核心版本号升级到 2.1.0，打包产物更名为 `NeteasePlaylistStudio-Setup-2.1.0.exe` 与 `NeteasePlaylistStudio-2.1.0-win-x64.zip`。

## [2.0.0] - 2027-01-01

### 新增

- **多平台架构（平台切换 · 独立空间 · 预留登录接口）**：新增 `electron/platforms.js` 平台注册表与 `platforms:list` / `platform:setActive` 通道，内置 6 个平台：
  - **网易云音乐**（已接入）：扫码登录，原有每日推荐、风格蒸馏、歌单解析 / 筛选 / 衔接等全部功能保持独立。
  - **本地音乐**（已接入，免登录）：独立本地曲库，与网易云账号、数据互不影响。
  - **QQ 音乐 / 酷狗音乐 / 酷我音乐 / 汽水音乐**：登录与内容接口已预留（`status: reserved`、`loginMode: reserved`），已具备独立账号会话位、内容空间与品牌配色，可直接切换体验；这些平台未提供面向个人开发者的公开登录 API，后续接入适配器（登录 / 歌单搜索 / 播放链接与音质 / 歌词四组接口）即可启用，当前点击「查看预留接口」会说明已预留的接口范围。
  - 顶栏新增当前平台徽标（显示平台名与品牌色圆点），点击直达「平台与外观」页；「平台与外观」页提供平台卡片（设为当前 / 扫码登录 / 退出登录 / 管理本地曲库 / 查看预留接口）。
  - `Store` 升级为多平台会话结构 `platforms: { active, sessions }`：每个平台独立保存 `{ cookie, profile, updatedAt }`，`setPlatformSession` 为后续平台适配器预留；旧版顶层 `cookie / profile` 自动迁移为 `platforms.sessions.netease`，退出网易云不影响其它平台会话。
- **平台配色与主题系统**：
  - 每个平台自带品牌配色（网易云红 / 本地青绿 / QQ 绿 / 酷狗蓝 / 酷我橙 / 汽水紫），渲染层通过 `html[data-platform]` CSS 变量统一切换侧栏、主按钮、导航高亮、Hero、播放器渐变与背景光晕。
  - 「平台与外观」页提供三种配色方案：**跟随平台** / **统一配色**（所有平台统一使用某一平台配色）/ **自定义**（自选主色与强调色，自动推导深浅色、柔和底色、渐变与 RGB 阴影变量）；通过 `theme:get` / `theme:set` 持久化到本机配置，重启后保留。
- **音乐库（本地曲库 + 在线试听 + 同步歌词）**：
  - **本地音乐**：`local:pickFolders` / `local:addFolder` / `local:removeFolder` / `local:scan` / `local:library` / `local:showFile`，扫描多个文件夹（MP3 / FLAC / WAV / M4A / AAC / OGG / OPUS / WMA / APE / AIFF）；`electron/local-library.js` 解析 ID3v2.2–2.4（标题 / 歌手 / 专辑 / 年份 / APIC 内嵌封面）、ID3v1（GBK 兼容）与 FLAC VORBIS_COMMENT / PICTURE，无标签时退回「歌手 - 歌名」文件名；内嵌封面缓存到 `userData/local-covers/`；自动识别同名 `.lrc` 歌词；扫描过程经 `local:progress` 推送进度。
  - **本地媒体协议**：主进程注册 `studio-local://`（`track/<id>` 播放、`cover/<id>` 封面），只映射曲库索引里的文件，不暴露任意路径读取；CSP 的 `img-src` / `media-src` 放行 `studio-local:`。
  - **在线搜索 · 试听**：音乐库页可搜索网易云歌曲（复用 `api:search`），点击即播。
  - **全局迷你播放器**：固定在主界面底部的播放条（封面 / 标题 / 歌手 / 上一首 / 播放暂停 / 下一首 / 可点击进度条 / 音量 / 音质下拉 / 歌词跳转），跨页面持续播放，切歌自动续播下一首。
  - **音质可变**：`player:qualities` / `player:url` 统一取播放链接；网易云支持 标准 128k / 较高 192k / 极高 320k / 无损 999k 四档（`netease.songUrl` 新增 quality 参数，返回请求档位、实际码率与试听标记），切换音质保持播放进度与播放状态；本地歌曲固定「本地源文件」直达原文件。`player:lyric` 统一返回解析后的歌词（本地同名 `.lrc` 或网易云歌词 + 翻译）。
  - **歌词同步**：`electron/lyrics.js` 解析 LRC 时间轴（支持一行多时间标签、毫秒、`[offset:]` 与元数据），音乐库右侧歌词面板随播放高亮当前行并自动滚动、支持中英翻译对照、点击任意行跳转进度。
- **自有账号体系接口预留**：新增 `electron/account.js` 与 `account:status` / `account:register` / `account:login` 通道，「平台与外观」页展示「账号与同步（接口预留）」卡片与禁用按钮；返回预留通道列表（`account:status / register / login / logout / sync`）与计划同步字段（`platforms.sessions`、`theme`、`daily`、`recommend`、`distill`、`local.folders`），当前注册 / 登录返回 501 提示尚未开放。
- 新增 `tests/platforms.test.js`（15 项）：平台元数据与预留状态、主题规范化与解析、LRC 解析与翻译合并、ID3v2 / ID3v1 / FLAC 标签解析、本地扫描与封面 / 歌词识别、Store 旧配置迁移 / 多平台会话隔离 / 主题与本地曲库持久化、音质档位、预留账号状态。`npm test` 现共 55 项 Node 测试。

### 变更

- 应用与本地核心版本号升级到 2.0.0，打包产物更名为 `NeteasePlaylistStudio-Setup-2.0.0.exe` 与 `NeteasePlaylistStudio-2.0.0-win-x64.zip`。
- 品牌文案更新为「音乐工作台 · 多平台 · 听歌蒸馏 · 歌单」，窗口标题与页面标题同步更新；导航新增「音乐库」「平台与外观」两项（共 10 个标签页）。
- `electron/main.js` 注册 `studio-local` 特权协议并托管本地曲库媒体读取；`electron/preload.js` 白名单新增 15 个调用通道与 `local:progress` 事件。

## [1.5.0] - 2026-12-31

### 新增

- **应用内自动更新**：安装版接入 `electron-updater`，更新源为 GitHub Releases 最新发布（generic 源，读取 `releases/latest/download/latest.yml`）。
  - **检查**：应用启动约 4 秒后自动静默检查一次，之后每 6 小时检查一次；点击侧栏底部的版本号（v1.5.0）可随时手动检查，已是最新版本时会提示当前版本号。
  - **提示与下载**：发现新版本时顶栏右上角出现「发现新版本 vX · 立即更新」胶囊，并弹出更新说明（当前版本 → 新版本、Release Notes）；由用户点击「下载更新」后才开始下载，不静默下载、不强制重启。下载期间胶囊与弹窗实时显示百分比、已下载 / 总大小与下载速度，可关闭弹窗继续使用其他功能。
  - **安装**：下载完成后提示「立即重启并安装」，点击后应用退出、安装更新并自动重新打开；若暂不重启，下次退出应用时也会自动完成安装（`autoInstallOnAppQuit`）。本机登录状态、每日推荐与风格蒸馏数据都会保留。
  - **错误与重试**：网络不可用 / 超时、暂无发布清单（404）、安装包校验失败等底层错误转为中文提示；下载失败时保留新版本信息，可一键重试下载；下载中重复点击不会重复触发下载。
  - **适用范围**：仅安装版启用；开发模式（未打包）与冒烟测试模式不检查更新，点击版本号会提示原因。
- `electron/updater.js`：不直接依赖 Electron 的更新控制器 `createUpdater`（状态机 `idle → checking → available → downloading → downloaded → installing`，以及 `not-available / error`），附带 `normalizeReleaseNotes`（清洗 HTML 更新说明并限制 1200 字）、`friendlyUpdateError`、`sanitizeProgress`、`createBaseState`。新增 IPC 通道 `update:state` / `update:check` / `update:download` / `update:install` 与事件 `update:status`；支持 `STUDIO_UPDATE_MOCK` 冒烟模拟模式（`available / downloading / downloaded / not-available / error`）与 `STUDIO_UPDATE_URL` 临时覆盖更新源（仅本地测试用）。
- 渲染层：顶栏更新胶囊 `#update-pill`，更新说明 / 下载进度 / 下载完成 / 下载失败重试弹窗，侧栏底部版本号改为可点击的「检查更新」按钮（有新版本时高亮）。
- 新增 `tests/updater.test.js`（9 项）：更新说明清洗与长度限制、中文错误映射、进度数值清理、开发 / 冒烟 / 自定义更新源的支持判定、检查 → 下载进度 → 下载完成 → 重启安装完整状态流、无可用更新与并发检查去重、检查与下载失败及重试、模拟更新模式；`npm test` 现共 40 项 Node 测试。

### 变更

- 应用与本地核心版本号升级到 1.5.0，打包产物更名为 `NeteasePlaylistStudio-Setup-1.5.0.exe` 与 `NeteasePlaylistStudio-1.5.0-win-x64.zip`；新增运行时依赖 `electron-updater ^6.8.11`。
- `electron-builder.yml` 增加 `publish: generic` 配置指向 GitHub Releases 最新发布；发布工作流同时上传 `dist/latest.yml` 与 `dist/*.blockmap`，供应用内更新校验与差分下载使用。
- 侧栏版本号更新为 v1.5.0 并支持点击检查更新。

### 修复

- `scripts/make-icon.py` 启动时把标准输出 / 标准错误切换为 UTF-8（并对无法编码的字符做替换），修复在 GitHub Actions 的 Windows runner（默认 cp1252 编码）上打印中文进度时抛出 `UnicodeEncodeError`、导致发布工作流在「Generate app icon」步骤失败的问题。

## [1.4.0] - 2026-12-31

### 新增

- **风格蒸馏 · 长歌单（新的主页）**：工作台首页改为「风格蒸馏」，把每日推荐听歌蒸馏累积成一份长期风格长歌单。
  - **蒸馏进度**：累计完成「每日推荐听歌蒸馏」达到设定次数（可选 3 / 5 / 7 / 10 次，默认 7 次）后解锁长歌单。一次每日推荐会话至少实际播放过 1 首（听完 / 听了一段 / 短听 / 跳过）并点「结束并总结」，才计为 1 次有效蒸馏；未播放任何歌曲的总结不计入，同一 `日期#批次` 只计一次。
  - **自动触发**：达到门槛时，在听歌总结完成后于后台自动蒸馏一份长歌单（进程度实时显示）；之后每再完成设定次数会自动更新一次。也可在已达标时手动「重新蒸馏」，旧长歌单保留在历史里（最多 5 份）并支持切换查看。
  - **长歌单长度**：可选 30 / 50 / 80 首（默认 50 首）。候选来自风格锚点（最近播放 + 历史听完 / 听了一段）的相似歌曲、常听歌手热门歌曲、网易云每日推荐与私人 FM；排除最近播放过、历史每日推荐出现过以及上一份长歌单里的歌。候选不足时按顺序逐级放宽多样性约束（默认同歌手 ≤ 3、主曲风 ≤ 20%、同氛围 ≤ 34%）。
  - **蒸馏打分**：风格画像加重长期正向听歌（听完 +0.7、听了一段 +0.25）并叠加全部跳过原因降权；长歌单打分强调风格契合（60% 画像匹配 + 40% 来源相似 − 历史负反馈惩罚）。每首歌会标注推荐理由（如「契合蒸馏出的『流行』风格；与你常听的《…》相似」）和匹配度。
  - **界面**：新增「蒸馏进度」卡片（进度条、设置、生成按钮与后台任务进度条）、「风格长歌单」列表与历史切换、「蒸馏风格画像」；原概览页的功能入口收进「更多歌单工具」卡片并全部可点击跳转；「每日推荐」页新增当前蒸馏进度提示条。默认落地页改为「风格蒸馏」，导航顺序为 风格蒸馏 → 每日推荐 → 其余工具，切换标签页自动回到顶部。
  - **存储**：`studio-config.json` 新增 `distill` 字段（`threshold`、`length`、`lastMilestone`、最近 5 份 `playlists`），兼容旧配置；退出登录仍保留全部蒸馏与学习数据。
  - **接口**：新增 IPC `distill:state / distill:config / distill:generate` 与 `distill:progress / distill:done / distill:error` 事件；`daily:summary` 返回值增加 `distill.autoStarted`，会话记录补充 `played` 字段并兼容旧会话。
- `electron/recommend.js` 新增纯函数：`normalizeDistillConfig`、`sessionPlayedCount`、`countValidSessions`、`distillState`、`buildDistillTitle`；`buildTasteProfile` 支持 `completedWeight / partialWeight`，`scoreCandidate` 支持自定义 `tasteWeight / sourceWeight`，`selectDailyTracks` 支持自定义同歌手 / 同曲风 / 同氛围上限并据此逐级放宽。
- 新增 6 项单元测试（`tests/recommend.test.js`，共 31 项 Node 测试）：长歌单画像 / 打分权重、长歌单多样性上限、有效会话统计、里程碑与自动触发状态、配置校验与标题生成、Store 蒸馏持久化与旧配置兼容。

### 变更

- 应用与本地核心版本号升级到 1.4.0，打包产物更名为 `NeteasePlaylistStudio-Setup-1.4.0.exe` 与 `NeteasePlaylistStudio-1.4.0-win-x64.zip`。
- 侧栏品牌副标题改为「听歌蒸馏 · 歌单工作台」；顶栏标题默认「风格蒸馏」；页脚版本 v1.4.0。

## [1.3.0] - 2026-12-31

### 新增

- **每日推荐 · 听歌蒸馏**：新增独立页面（导航第 2 项）与 `electron/recommend.js` 纯函数模块，每天生成 20 首推荐。
  - **以最近播放为基准**：读取账号最近播放（`/record/recent/song`，按播放时间倒序取最近 100 首，取前 20 首作种子并逐首降权），最近播放不足 5 首时退回「我喜欢的音乐」。
  - **多路候选**：逐首种子调用 `/simi/song` 匹配相似歌曲，并融合网易云每日推荐（`/recommend/songs`，保留「超 80% 人播放」等推荐理由）与私人 FM（`/personal_fm`）；排除最近播放过的歌、当前批次和极短音频，再补全曲风 / 标签 / 语种 / BPM / 年份并估算能量、情绪与氛围。
  - **口味画像与打分**：从种子（按最近程度加权）与历史「听完 / 听了一段」正向记录蒸馏出曲风、标签、语种、氛围、歌手与平均 BPM / 能量 / 情绪画像；候选综合 `52% 画像匹配 + 48% 来源相似度 − 历史负反馈惩罚` 打分。每日挑选采用贪心 + 多样性约束（同歌手最多 2 首、主曲风最多 4 首、同氛围最多 7 首，候选不足时逐级放宽），同一天内结果固定，「换一批」会排除当天已推荐歌曲并另起一批；跨天自动生成新歌单并排除前一天的曲目。
  - **内置播放器真实计时**：新增页面内 `<audio>` 播放条（播放 / 暂停 / 上一首 / 下一首 / 点击进度条跳转 / 自动续播），按真实播放时间累计每首歌的收听时长；约 5 秒内切走记为「跳过」，不足 35% 且不足 60 秒记为「短听」，达到 75% 或自然播完记为「听完」，其余记为「听了一段」。已听完的歌重播后不会被降级；拿不到播放链接或加载失败标记「无法播放」并自动顺延下一首，不计入差评。
  - **听歌总结与原因追问**：点「结束并总结」或播完最后一首后，展示今日推荐 / 完整听完 / 听了一段 / 短听 / 跳过 / 无法播放 / 平均播放比例统计；对每首跳过与短听的歌，根据曲风、歌手、节奏快慢、氛围、能量推测可能因素并询问「是因为这些因素不想听吗？」。可一键「是，就这些」，也可「不是，我来选原因」从 11 类通用原因（不喜欢曲风 / 歌手、节奏太快 / 太慢、氛围不对、太吵 / 太安静、不喜欢唱腔、太熟悉听腻了、现在没心情听、其他）中多选并填写文字备注。
  - **反馈蒸馏**：确认后的原因写入本机并影响之后的候选打分——曲风 / 歌手原因降低同类曲风 / 同歌手权重，节奏太快 / 太慢按 BPM 降权，太吵 / 太安静按能量降权，氛围原因降低同氛围权重，听腻降低同歌手 / 同曲风权重；「现在没心情听」不调整口味；没有明确原因的跳过只作弱降权。画像页面实时展示已吸收的反馈条数。
  - 支持「存为网易云歌单」（复用新建歌单流程，只新建不改原歌单）；听歌记录、跳过原因与每日歌单只保存在本机 `studio-config.json`（`daily`、`recommend` 字段），兼容旧版配置文件，「退出登录」不会清空学习数据。
  - 接口层：新增 `netease.recentSongs / similarSongs / recommendSongs / personalFm / songUrl`，播放链接优先走 `/song/url`（实测 `/song/url/v1` 在部分网络环境会返回 `-460` 风控，故作为降级尝试）；新增 IPC 通道 `daily:today / daily:generate / daily:url / daily:event / daily:summary / daily:feedback` 与 `daily:progress` 进度事件；CSP 增加 `media-src https: http: blob:`（`connect-src` 仍为 `'none'`），桌面端允许内置播放器自动续播。
- 新增 `tests/recommend.test.js`（14 项）：播放行为分类、状态合并、画像蒸馏、正负反馈、候选评分、多样性挑选、原因归纳、听歌总结、画像摘要与 Store 持久化 / 旧配置兼容；`npm test` 现共 25 项 Node 测试。

### 变更

- 应用与本地核心版本号升级到 1.3.0，打包产物更名为 `NeteasePlaylistStudio-Setup-1.3.0.exe` 与 `NeteasePlaylistStudio-1.3.0-win-x64.zip`。
- 概览页新增「每日推荐 · 听歌蒸馏」入口卡片；侧栏「每日推荐」位于「概览」之后。
- 冒烟测试支持 `STUDIO_USER_DATA` 环境变量指定隔离的 userData 目录，可在不改动真实用户配置的情况下做隐藏窗口端到端验证。

## [1.2.0] - 2026-12-31

### 变更

- **界面视觉改版（整体更圆润）**：引入四级圆角令牌（卡片 26px、面板 20px、内层块 18px、输入框 16px、按钮 / 标签 / 顶栏胶囊形 999px，弹窗与主视觉 30px），参考 daisyUI 的 `box / field / selector` 圆角体系与 HeroUI 的柔和卡片风格；侧栏改为悬浮圆角面板，顶栏改为胶囊玻璃条，页面背景加入柔和的暖红 / 冷蓝径向渐变，阴影改为双层柔和投影，表格、分组、衔接列表、日志、Toast 与弹窗同步圆角化。纯 CSS 实现，未引入任何运行时依赖，离线与 CSP 约束保持不变。
- 应用与本地核心版本号升级到 1.2.0，打包产物更名为 `NeteasePlaylistStudio-Setup-1.2.0.exe` 与 `NeteasePlaylistStudio-1.2.0-win-x64.zip`。

### 修复

- 隐藏窗口模式下截图（`STUDIO_SMOKE` + `STUDIO_SCREENSHOT`）改为离屏渲染并对截图加超时保护，修复在 Windows 上隐藏窗口调用 `capturePage` 可能一直挂起的问题（仍不显示窗口、不抢占前台焦点）。

## [1.1.0] - 2026-12-30

### 新增

- **智能衔接**：新增独立页面与 `studio-core sequence` 子命令。综合 BPM（支持半速 / 倍速对拍）、曲风、推荐标签、能量、情绪明暗、语种与年代 7 个维度计算相邻两首歌的听感距离，支持平缓衔接 / 渐进升温 / 逐步降温 / 波浪律动 / 循环衔接 / BPM 递增递减 / 同曲风串联 8 种衔接风格；逐处输出衔接度（0–100）、等级（丝滑 / 自然 / 可过渡 / 反差）与过渡建议，可复制顺序、导出 Markdown / CSV 报告或按此顺序新建歌单。
  - 渐进升温 / 逐步降温：先按能量把曲目分成若干档，档内按与上一首的听感距离贪心排序，并锁定最低 / 最高能量曲目为首尾，能量曲线严格单调推进，结尾不会回落。
- **能量 / 情绪 / 氛围估算**：根据歌曲百科的曲风与推荐标签估算能量（0–100）、情绪明暗与氛围（热烈 / 力量 / 治愈 / 静谧），用于筛选排序与衔接排序。
- **接口工具**：把内置本地接口服务做成图形化工具箱 —— 服务状态检测、搜索歌曲、歌曲详情 + 百科标签 + 歌词、歌手热门歌曲、排行榜浏览；查询结果可加入「候选篮」，再一键新建歌单或带到解析流程。
- **筛选能力增强**：曲风标签筛选新增年份范围、氛围（热烈 / 力量 / 治愈 / 静谧）、按能量 / 年份 / 时长排序，新增歌曲发行年份补全。

### 变更

- 应用与本地核心版本号升级到 1.1.0，打包产物更名为 `NeteasePlaylistStudio-Setup-1.1.0.exe` 与 `NeteasePlaylistStudio-1.1.0-win-x64.zip`。
- 冒烟测试模式（`STUDIO_SMOKE=1`）改为隐藏窗口运行，不再抢占前台焦点。

## [1.0.0] - 2026-12-30

首个公开版本。

### 新增

- **扫码登录**：应用内二维码登录网易云，登录凭证仅保存在本机用户目录。
- **解析与重构**：支持公开歌单链接/ID 与「我喜欢的音乐」；语种 × 年代 / 语种 / 年代 / 去重 / 不分组 五种分组方式；组内支持热度、年份、时长排序；输出 Markdown 报告、CSV 明细与重构方案 JSON；支持按分组一键新建歌单。
- **曲风标签筛选**：基于歌曲百科的曲风、推荐标签、语种、BPM 进行多条件筛选，支持复制、导出 CSV 与新建歌单。
- **歌单筛选器**：手动勾选、按歌手批量屏蔽、搜索与全选/反选，一键创建新歌单。
- **风格分组报告**：全曲库合并去重并按曲风生成 HTML / Markdown 核对报告（只读）。
- **Windows 安装包与免安装压缩包**：NSIS 安装包（`NeteasePlaylistStudio-Setup-*.exe`）与便携 zip（`NeteasePlaylistStudio-*-win-x64.zip`）。
- 进程内嵌的本地网易云接口服务（仅监听 127.0.0.1，自动选择可用端口）。
- 本地计算核心 `studio-core.exe`（PyInstaller 打包，无需用户另装 Python）。