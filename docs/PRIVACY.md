# 隐私说明

本应用是一个**本地优先**的桌面工具：不设服务器、不收集遥测、不需要注册任何账号。

## 我们保存了什么

| 数据 | 位置 | 是否离开本机 |
|---|---|---|
| 网易云登录 Cookie（`MUSIC_U`、`__csrf` 等） | `%APPDATA%/NeteasePlaylistStudio/studio-config.json` | 否。仅在向 `music.163.com` / 本地接口（127.0.0.1）发起请求时使用 |
| 昵称、头像地址 | 同上 | 否 |
| 每日推荐歌单、每首歌的播放/跳过记录与跳过原因反馈 | 同上（`daily`、`recommend` 字段） | 否，仅本机用于后续推荐打分；退出登录不会清空 |
| 风格蒸馏设置（门槛次数、长歌单长度）与最近 5 份长歌单（曲目、画像快照） | 同上（`distill` 字段） | 否，仅本机展示与后续重新蒸馏；退出登录不会清空 |
| 多平台会话（`platforms.sessions`）：网易云登录 Cookie / 昵称头像，以及 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐经「扫码登录」或「导入 Cookie 登录」保存的登录凭证、脱敏账号名（如 `QQ 用户 12***89`）与登录方式（`qr / cookie`） | 同上（`platforms.sessions`，每平台独立） | 否。仅在向对应平台官方域名发起请求时使用（见下方「网络请求」）；不经由任何第三方服务器，不上传 |
| 配色方案（`theme`） | 同上 | 否，仅保存在本机 |
| 本地曲库索引（`local`：所选文件夹、曲目标题 / 歌手 / 专辑 / 封面缓存文件名）与内嵌封面缓存 | 同上（`local` 字段）与 `%APPDATA%/NeteasePlaylistStudio/local-covers/` | 否，只读取你选择的本机文件夹，解密仅在内存中进行、不上传，也不复制音频文件 |
| 解析报告、CSV、重构方案、风格分组 HTML | `文档/NeteasePlaylistStudio/` | 否，只有你自己打开或分享文件时才会离开本机 |
| 临时曲风标签缓存 | 仅内存（应用退出即清空） | 否 |

## 我们不会做什么

- 不会把 Cookie、歌单内容或使用记录发送到任何第三方服务器（第三方平台登录 Cookie 只发送给该平台自己的官方域名，用于你主动发起的搜索 / 详情 / 歌词 / 播放请求）。
- 不会在日志、错误提示、界面或 IPC 返回值中输出 Cookie 原文；第三方平台账号只显示脱敏名称。
- 不会修改或删除你的网易云原歌单（写操作只做「新建歌单」与「追加歌曲」）。
- 不包含任何统计 SDK、崩溃上报或广告组件。

## 网络请求

应用只会访问以下地址：

- `https://music.163.com`（读取歌单、歌曲百科、最近播放、相似歌曲、每日推荐、私人 FM、歌手热门；weapi 写入）
- `http://127.0.0.1:<动态端口>`（应用自己启动的本地接口服务）
- 第三方平台适配器（仅在你使用「音乐库」页在线搜索 / 试听，把 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐设为当前平台，或在「平台与外观」点击该平台登录 / 退出登录时才会发起，`electron/adapters/*` + `electron/platform-login.js`）：
  - **QQ 音乐**：`https://shc.y.qq.com`、`https://c.y.qq.com`、`https://u.y.qq.com`（搜索 / 歌曲详情 / 歌词 / 登录后的播放链接 `musicu.fcg`，登录 Cookie 只发给 `y.qq.com`）；扫码登录时访问 `https://xui.ptlogin2.qq.com/ssl/ptqrshow`（获取二维码与临时 `qrsig`）、`https://xui.ptlogin2.qq.com/ssl/ptqrlogin`（轮询扫码状态）、`https://ssl.ptlogin2.graph.qq.com/check_sig`、`https://graph.qq.com/oauth2.0/login_jump`、`https://graph.qq.com/oauth2.0/authorize`（仅确认扫码后，换取 QQ 音乐登录凭据）；`xui.ptlogin2.qq.com` 返回的 `qrsig` 只在主进程内存中临时使用（5 分钟过期、确认或取消即清除），不落盘。
  - **酷狗音乐**：`https://songsearch.kugou.com`、`https://wwwapi.kugou.com`（搜索 / 登录后播放链接，登录 Cookie 只发给 `kugou.com`）。
  - **酷我音乐**：`http://search.kuwo.cn`、`http://antiserver.kuwo.cn`、`https://www.kuwo.cn`（搜索 / 试听链接 / 登录后的歌词接口，登录 Cookie 只发给 `kuwo.cn`）。
  - **汽水音乐**：`https://open.qishui.com`（领取匿名 `client_token`）、`https://open.douyin.com`（车机公开协议搜索）、`https://beta-luna.douyin.com`（歌曲详情 / 歌词 / 音频元信息）、`https://p3-luna.douyinpic.com`（封面）、`https://v95-sz-luna.douyinvod.com` / `https://v11-luna.douyinvod.com`（官方下发的明文音频流）；登录 Cookie 只发给 `qishui.com / douyin.com` 官方域名。
  - 未登录时请求只带固定 UA / Referer 与匿名协议公共参数；已登录时，Cookie 只会随发往对应平台官方域名的请求携带（`electron/adapters/http.js` 对发往其它域名或 `opts.headers` 中的 `Cookie / Set-Cookie` 一律丢弃）。汽水音乐的匿名 `client_token` 与随机生成的 19 位 `device_id` 只存在内存，不写入配置文件或日志。
  - 需要登录或会员的能力（QQ 音乐 / 酷狗匿名播放、酷狗 / 酷我歌词受限接口、汽水音乐会员整曲与加密 CENC 音频）直接给出中文降级提示或官方试听片段，不绕过付费限制。酷我 / 汽水音乐返回的音频地址由页面内 `<audio>` 直接加载（不附带 Cookie）。
- 网易云音频 CDN（`*.music.126.net`，如 `m701.music.126.net`）：仅在「每日推荐」「音乐库」页使用内置播放器试听时，由页面内的 `<audio>` 直接加载歌曲音频流；不附带 Cookie，也不用于接口调用。「风格蒸馏」长歌单只展示歌曲信息，不加载音频。
- `studio-local://track/<id>` 与 `studio-local://cover/<id>`：只属于应用内部的本地媒体协议，由主进程按曲库索引返回你选择的本地音频文件与缓存封面（网易云 `.ncm`、QQ 音乐 QMC、酷狗 KGM、酷我 KWM、虾米 XM、QQ TM 等加密文件在内存中实时解码后返回，扫描时也只在内存中解密文件头以读取标签与封面），不产生任何网络请求。
- `https://github.com/Alongti/netease-playlist-studio/releases/latest/download/`（GitHub Releases）：仅安装版检查、下载应用更新时访问，读取 `latest.yml` 更新清单与新版本安装包；请求由 electron-updater 发出，不附带网易云 Cookie、登录信息或本机听歌数据。开发模式、打包冒烟模式与未点击检查时不会发起。

## 如何清除数据

1. 应用内右上角点击「退出」，会清空本机保存的 Cookie 与昵称/头像（每日推荐、听歌反馈与风格蒸馏长歌单仍保留在本机，方便下次登录继续学习）；第三方平台（QQ 音乐 / 酷狗 / 酷我 / 汽水音乐）可在「平台与外观」各平台卡片单独「退出登录」，立即清除该平台的本机会话，不影响其它平台。
2. 或手动删除 `%APPDATA%/NeteasePlaylistStudio/` 目录，可同时清除登录凭证、多平台会话、配色方案、本地曲库索引与封面缓存、每日推荐、风格蒸馏历史与全部听歌学习数据（不会删除你的本地音乐文件）。
3. 卸载安装包时默认不删除上述目录（避免误删你的导出报告），如需彻底清理请手动删除。

## 联系方式

如对隐私处理有疑问，请通过 GitHub Issues 联系维护者（请勿在 Issue 中粘贴真实 Cookie）。