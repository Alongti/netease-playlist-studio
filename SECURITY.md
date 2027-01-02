# 安全策略

## 支持范围

| 版本 | 是否接收安全修复 |
|---|---|
| 2.0.x | ✅ |

## 报告漏洞

如果你发现了安全问题（例如：渲染进程可绕过白名单调用任意通道、任意文件读写、Cookie 泄漏到外部等），请**不要**在公开 Issue 中提交细节。

请通过本仓库的 **Security → Report a vulnerability**（GitHub 私密漏洞报告）提交，并尽量包含：

- 受影响的版本与操作系统
- 复现步骤或 PoC
- 可能的影响范围

我们会在 7 天内回复，并在修复后公开致谢。

## 安全设计要点

- `renderer/` 设置了严格 CSP，禁止外部脚本与网络直连（`connect-src 'none'`）；`media-src` 仅放行 `https: http: blob: studio-local:`，`img-src` 放行 `'self' data: https: studio-local:`，用于内置播放器加载网易云音频流、本地歌曲与缓存封面，不开放脚本或数据接口。
- 本地媒体协议 `studio-local://` 只接受曲库索引里的曲目 id（`track/<id>` 播放、`cover/<id>` 封面），按 id 查表后返回对应文件，无法用它读取任意本地路径。
- 加密音乐文件（网易云 `.ncm`、QQ 音乐 QMC、酷狗 KGM/KGMA/VPR、酷我 KWM、虾米 XM、QQ TM）由内置解码器在内存流中边读边解密（`Range` 请求只解密对应区段），不会生成解密后的副本；解码器均为纯 Node 实现、不执行文件内容、不联网，仅按格式解析固定字段并做 AES / TEA / 异或等运算。酷狗解码依赖随应用分发的静态掩码文件 `electron/vendor/kgm-mask.bin`（4 MiB 二进制数据，启动时不下载任何外部数据）；QMC 需联网取密钥的 STag 尾部与双层加密 EKey 不尝试联网解析，直接返回中文错误。
- 多平台会话相互隔离：`studio-config.json` 的 `platforms.sessions` 按平台分别保存登录凭证与 `method`（`qr / cookie`）；网易云音乐（扫码登录）、本地音乐（免登录）、QQ 音乐（`loginMode: 'qr'`，QQ 扫码登录或导入 Cookie 兜底）、酷狗 / 酷我 / 汽水音乐（`loginMode: 'cookie'`，导入官方网页 Cookie）均具备独立会话，可在「平台与外观」分别登录 / 退出，互不影响。
  - Cookie 安全边界：`electron/adapters/http.js` 丢弃 `opts.headers` 中的 `Cookie / Set-Cookie` 头；登录 Cookie 只能通过显式 `opts.cookie` + `opts.cookieHosts` 发送，`hostAllowedForCookie` 按官方域名后缀白名单匹配（QQ `y.qq.com`、酷狗 `kugou.com`、酷我 `kuwo.cn`、汽水 `qishui.com / douyin.com`；`evil-y.qq.com` 等不命中），未登录请求不带 Cookie。
  - `electron/platform-login.js` 的 `sanitizeCookie` 校验 Cookie 输入（去 `Cookie:` 前缀、拒绝换行 / 控制字符、≤ 8192 字符、≤ 80 项、字段名 `[A-Za-z0-9_.-]+`），`importCookie` 按平台校验关键凭据并只生成脱敏 `profile`；`platform:loginStatus / loginQr / loginQrCheck / loginCookie / logout` 的返回值与界面均不包含 Cookie 原文，Cookie 不写入日志 / 错误信息 / 文档 / 提交。
  - QQ 扫码登录：二维码 `qrsig` 与 pending 状态只保存在主进程内存（5 分钟过期、一次性 key），每一步跳转严格校验协议与允许的官方域名（`xui.ptlogin2.qq.com` / `ssl.ptlogin2.graph.qq.com` / `graph.qq.com` / `y.qq.com` / `u.y.qq.com`），拒绝未知或越权回调地址；抖音 OAuth 扫码需要 ticket-guard P-256 签名与额外凭据，未接入。
  - 能力与降级：能力矩阵见 `electron/platforms.js` 的 `capabilities` 与 `capabilitiesLoggedIn`；需要登录 / 会员 / 签名的接口（QQ / 酷狗会员与无版权曲目、酷狗与酷我歌词受限接口、汽水 PC / App 整曲与 CENC 加密流）直接中文降级或仅播放官方试听片段，不绕过付费限制与 DRM。汽水音乐适配器只使用内存中的匿名 `client_token` 与每次启动随机生成的 19 位 `device_id`（不落盘、不打印），只播放官方下发的明文 m4a，带 `encrypt_info`（CENC-AES-CTR）的音频档位一律跳过、不解密；会员曲目仅使用官方 30 / 60 秒试听片段。自有账号体系（`account:*`）为预留通道，当前不联网。
- 每日推荐的听歌记录、跳过原因，以及风格蒸馏设置与生成的长歌单只写入本机 `studio-config.json`（`daily`、`recommend`、`distill` 字段），不会上传；「退出登录」只清除 Cookie 与账号资料，如需清除听歌学习数据可删除该文件。
- `contextIsolation: true`、`nodeIntegration: false`，仅通过 `preload.js` 暴露白名单 IPC 通道。
- 文件打开/导出路径限制在应用导出目录（`文档/NeteasePlaylistStudio`）内。
- 登录 Cookie（网易云及各第三方平台）只保存在本机用户目录（`%APPDATA%/NeteasePlaylistStudio/studio-config.json`），不会写入日志或发送给无关第三方；第三方平台 Cookie 仅随发往其官方域名的请求携带。请遵守各平台用户协议，勿将 Cookie 分享给他人。
- 应用内自动更新只访问本项目的 GitHub Releases（`releases/latest/download/latest.yml` 与新版安装包），不携带 Cookie 或听歌数据；不静默下载、不强制重启，下载与安装都由用户点击触发，安装包按 `latest.yml` 中的 sha512 校验，更新源仅支持 HTTPS（`STUDIO_UPDATE_URL` 只用于本地测试）。
- 请勿把真实的 `studio-config.json`、Cookie 或导出的个人歌单提交到本仓库。