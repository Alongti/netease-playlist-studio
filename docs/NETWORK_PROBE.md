# 第三方平台匿名接口探测记录（R-028）

- 探测日期：2027-01-01（UTC+8，阳江）；**汽水音乐补充探测：2027-01-02**
- 探测方式：Node 22 原生 `fetch` / 命令行临时脚本（脚本与原始结果保存在 `build/` 临时目录，不提交、不含任何凭据）
- 请求约束：仅匿名公开请求，不携带任何用户 Cookie / Token；超时 9s；桌面端 UA；不绕过付费 / DRM
- 汽水音乐告知策略（2027-01-02，用户指示）：因汽水音乐平台特殊性，完整使用需登录官方账号；当前应用**不提供汽水登录**（不接入 Cookie 导入 / 扫码登录，也不通过原生签名解锁会员整曲），界面明确告知匿名仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段（`electron/platforms.js` 的 soda `notice / note / features`、平台卡片、能力弹窗、切换 toast、平台页 hero、音乐库在线搜索提示位 `#lib-search-notice`、汽水搜索与试听片段 toast）
- 记录口径：HTTP 状态、响应是否可解析（JSON / JSONP / 文本）、是否可用、是否需要 Cookie / 签名 / Referer、返回关键字段名；不记录用户数据与任何凭据值

## 结论速览

| 平台 | 搜索 | 歌曲详情 | 播放链接 | 歌词 | 歌单 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| QQ 音乐 | ✅ | ✅ | ❌ 需登录/会员 | ✅ | ❌ | 匿名搜索 / 详情 / 歌词可用；播放链接不可用 |
| 酷狗音乐 | ✅ | ❌ | ❌ 需登录/会员 | ❌ 内容下载受限 | ❌ | 仅匿名搜索可用 |
| 酷我音乐 | ✅ | ❌ | ✅ 标准码流 | ❌ 接口受限 | ❌ | 匿名搜索 + 试听；歌词不可用 |
| 汽水音乐 | ✅ | ✅ | ✅ 免费曲目整曲 / 会员仅官方试听片段 | ✅ | ❌ | 匿名搜索 / 详情 / 歌词 / 明文 m4a 可播；CENC 加密流与会员整曲不绕过 |

能力矩阵以 `electron/platform-adapters.js` 与 `electron/platforms.js` 为准。

---

## QQ 音乐（qq）

### 可用端点

| URL 模式 | 状态 | 可解析 | 结论 | 依赖 | 关键字段 |
| --- | --- | --- | --- | --- | --- |
| `GET https://shc.y.qq.com/soso/fcgi-bin/client_search_cp?w=<kw>&format=json&n=<n>&p=<page>` | 200 | JSON | ✅ 匿名搜索 | Referer `https://y.qq.com/` | `data.song.list[]`：`songmid`、`songname`、`songid`、`singer[].name`、`albumname`、`albummid`、`albumid`、`interval`（秒） |
| `GET https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=<mid>&format=json` | 200 | JSON | ✅ 匿名详情 | Referer `https://y.qq.com/` | `data[0]`：`name`、`singer`、`album.name`、`interval` |
| `GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=<mid>&format=json&g_tk=5381` | 200 | JSON | ✅ 匿名歌词 | Referer `https://y.qq.com/`；`lyric` / `trans` 为 **base64**，需解码 | `lyric`、`trans`、`retcode`、`code` |

### 不可用端点

| URL 模式 | 状态 | 结论 |
| --- | --- | --- |
| `GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=<kw>&format=json&n=<n>&p=<page>` | 500（空响应） | 同接口主域当前不可用，搜索走 `shc` 镜像 |
| `POST https://u.y.qq.com/cgi-bin/musicu.fcg`（`vkey.GetVkeyServer`，`loginflag=0` 匿名） | 200 | 响应 `req_0.data.midurlinfo[0].purl` 为空：**匿名拿不到播放链接，需登录 / 会员**；适配器对该能力返回 401 中文降级错误 |
| `GET https://c.y.qq.com/soso/fcgi-bin/client_music_search_songlist` | 200 | 仅返回 `code/message` 空结果，歌单搜索未采用 |

## 酷狗音乐（kugou）

### 可用端点

| URL 模式 | 状态 | 可解析 | 结论 | 依赖 | 关键字段 |
| --- | --- | --- | --- | --- | --- |
| `GET https://songsearch.kugou.com/song_search_v2?keyword=<kw>&page=<p>&pagesize=<n>` | 200 | JSON | ✅ 匿名搜索 | 无 Cookie | `data.lists[]`：`FileHash`、`HQFileHash`、`SongName`、`SingerName`、`AlbumName`、`AlbumID`、`Duration`（秒）、`Image`、`AlbumImage` |

### 不可用端点

| URL 模式 | 状态 | 结论 |
| --- | --- | --- |
| `GET https://mobilecdn.kugou.com/api/v3/search/song` | 请求失败 `ERR_TLS_CERT_ALTNAME_INVALID` | 该主机 TLS 证书域名不匹配，不可用 |
| `GET https://mobilecdn.kugou.com/api/v3/search/special` | 同上 | 歌单搜索端点不可用 |
| `GET https://wwwapi.kugou.com/yy/index.php?r=play/getdata&hash=<hash>&mid=<匿名占位>&platid=4&album_id=<id>&appid=1014` | 200 JSON | `err_code=30020`、`privilege=0`、`data.play_url` 为空：**匿名拿不到播放链接，需登录 / 会员**；适配器返回 403 中文降级错误 |
| `GET https://krcs.kugou.com/search?hash=<hash>&ver=1&man=yes&client=pc` | 200 JSON | 仅能拿到歌词**候选清单** `candidates[]`（`id`、`accesskey`、`song`、`singer`）；歌词内容下载端点已变更或需签名，见下 |
| `GET https://krcs.kugou.com/lyric/download?accesskey=<key>&hash=<hash>&ver=1&client=pc` | 404 | 下载路径不存在 |
| `GET https://krcs.kugou.com/download?accesskey=<key>&hash=<hash>&...` | 200 JSON | `status=400`、`error_code=20010` Bad Request：**匿名无法下载歌词正文**；适配器歌词能力返回 502 中文降级错误 |

## 酷我音乐（kuwo）

### 可用端点

| URL 模式 | 状态 | 可解析 | 结论 | 依赖 | 关键字段 |
| --- | --- | --- | --- | --- | --- |
| `GET http://search.kuwo.cn/r.s?all=<kw>&ft=music&itemset=web_2013&client=kt&pn=<p>&rn=<n>&rformat=json&encoding=utf8` | 200 | 文本（单引号 Python repr，需宽松正则解析） | ✅ 匿名搜索 | 无 Cookie | `abslist[]`：`MUSICRID`（去 `MUSIC_` 前缀即 rid）、`SONGNAME`/`NAME`、`ARTIST`、`ALBUM`、`DURATION`（秒）、`ONLINE`、`PAY`、`PICPATH` |
| `GET http://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_<rid>` | 200 | 文本 | ✅ 匿名标准码流试听 | 无 Cookie；响应体为 mp3 URL 即放行，否则按 VIP / 无版权降级 | 响应体：`https://….mp3` |

### 不可用端点

| URL 模式 | 状态 | 结论 |
| --- | --- | --- |
| `GET https://www.kuwo.cn/api/www/search/searchMusicBykeyWord?key=<kw>&pn=1&rn=20&httpsStatus=1` | 200 JSON | `success:false`、`The request is illegal!`：需 csrf / Cookie，匿名被拒 |
| `GET https://www.kuwo.cn/api/v1/www/music/playUrl?mid=<rid>&type=music&httpsStatus=1` | 200 JSON | 同上 `illegal`，匿名不可用；播放链接统一走 `antiserver` |
| `GET http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=<rid>` | 200 JSON | `status=301`、`音乐查询失败`：歌词接口受限，匿名不可用 |
| `GET https://www.kuwo.cn/api/www/lyric/getLrc?musicId=<rid>` | 200 JSON | `The request is illegal!`，需 csrf / Cookie |

> 说明：`antiserver` 仅返回标准码流；VIP / 付费曲目可能返回非 URL 的失败文本，适配器据此给出「需要 VIP / 无版权，暂不可播放」提示，不做绕过。

## 汽水音乐（soda，字节 / 抖音系；2027-01-02 复测）

> 2027-01-01 首次探测的「无可用匿名接口」结论已作废。2027-01-02 参考两个开源实现记录的公开端点后复测：npm `qishui-music-api@0.2.1`（MIT，车机 LunaOpenSDK 协议）与 `guohuiyuan/music-lib`（Go，PC / Web 端点）。全程匿名：不登录、不带 Cookie、不做业务请求签名，只使用官方下发给匿名客户端的 `client_token` 与明文音频流。

### 可用端点

| URL 模式 | 状态 | 可解析 | 结论 | 依赖 | 关键字段 |
| --- | --- | --- | --- | --- | --- |
| `GET https://open.qishui.com/api/luna/v1/platform/client/token/get/?<公共参数>&trigger_type=cold_start` | 200 | JSON | ✅ 匿名访问令牌 | 车机公开协议公共参数（`aid=765213` 等，见 `electron/adapters/soda.js` `CAR_COMMON`）；本地随机 19 位 `device_id`（每次进程启动重新生成）；UA `LunaOpenSDK/1.0.10` | `err_no:0`、`client_token`（22 字符，只在内存缓存，不落盘 / 不打印）、`expires_time` |
| `POST https://open.douyin.com/api/luna/v1/platform/search/?<公共参数>`（头 `access-token: <client_token>`，JSON body `{ q, cursor, search_id, from_search_id, search_method:'input', search_type:'track', search_scene:'normal', scene_name:'search', ab_param:'', last_viewed_media:{}, common_params:{} }`） | 200 | JSON | ✅ 匿名搜索（曲目） | 匿名 `client_token`；无 Cookie、无业务签名 | `data.result_groups[id=tracks].data[].entity.track`：`base_info{id,name,duration_ms}`、`related_info.artist_links[].name`、`related_info.album_link{id,name}`、`display_info.cover_url{uri,template_prefix,urls}`；`has_more`、`next_cursor` |
| `GET https://beta-luna.douyin.com/luna/h5/seo_track?track_id=<id>&device_platform=web` | 200 | JSON | ✅ 匿名歌曲详情 + 歌词 + 播放链接 | 无签名、无 Cookie；Web UA（Chrome 134） | `seo_track.track{id,name,duration,artists[],album{id,name,url_cover{uri,template_prefix,urls}},limited_free_info}`；`lyric.content`（逐字 KRC）；`track_player{expire_at,video_model}`（`video_model` 为 JSON 字符串：`video_list[]{main_url,backup_url,video_meta{quality,bitrate,real_bitrate,size,vtype,codec_type},encrypt_info}`） |
| 同上 `video_list[].main_url`（主机 `v95-sz-luna.douyinvod.com` / `v11-luna.douyinvod.com`） | 200；`Range` 请求 206 | `audio/mp4` 明文 MP4 | ✅ 免费曲目整曲匿名可播；会员曲目为官方 30 / 60 秒试听片段 | 页面 `<audio>` 直接加载 | `ftypM4A` 容器；`mvhd` 时长与 `video_meta.bitrate / size` 推算一致（实测：免费曲 172.9s / 185.4s；会员曲 60.0s、30.0s）；前 64KB 无 `pssh / tenc / senc / saiz / saio` 等 CENC 盒子（免费曲与试听片段均 `encrypt_info: null`） |
| 封面：`https://p3-luna.douyinpic.com/img/<uri>~<template_prefix>-resize:960:960.png` | 200 | `image/png` | ✅ 匿名可加载 | 无 | 由 `cover_url{uri,template_prefix,urls}` 拼接 |

### 不可用 / 受限端点

| URL 模式 | 状态 | 结论 |
| --- | --- | --- |
| `POST https://open.douyin.com/api/luna/v1/platform/search/`（`search_type: 'playlist'`）、`/playlist/detail/`、`/feed/song-tab/`、`/feed/mode/`、`/artist/tracks/` | 200 `err_no:0` | 匿名可读到推荐流与歌单条目，但搜索 / 歌单里的曲目不携带 `player_info`，且歌单浏览没有界面与 IPC 通道；`playlist` 能力保持 false |
| 车机协议 `player_info.full.video_model_info.video_model.video_list` | 200 | 四档（medium / higher / highest / lossless）全部 `encrypt_info{encrypt:true, encryption_method:'cenc-aes-ctr', kid, spade_a}`：**CENC 加密音频，不做解密、不绕过**；适配器播放只走 seo_track 的明文流 |
| `GET https://api.qishui.com/luna/pc/search/track?...&device_platform=web`、`GET https://api.qishui.com/luna/pc/track_v2?...&device_platform=web` | 200 空 body | Web PC 曲目搜索 / 详情需要 App 级请求签名（`x-helios` / `x-medusa`，由官方客户端原生安全组件逐请求生成）才返回内容，匿名不可用 |
| `GET https://api.qishui.com/luna/pc/search/playlist?...`、`GET https://api.qishui.com/luna/pc/playlist/detail?...` | 200 JSON | 匿名可读歌单（无需签名），但曲目 `audio_info` 为空、无播放入口；未接入 |
| `GET https://api.qishui.com/luna/pc/charts?...` | 404 | 无此匿名路径 |
| `POST /api/luna/v1/platform/media/player/ /media/detail/ /track/detail/ /lyrics/ /search/suggest/` | 200 空响应 | 车机协议不存在这些端点（网关空响应） |
| 会员整曲 | — | 仅能通过 App 原生签名（`x-helios` / `x-medusa`）与登录态获取，匿名不接入；Web / 分享页端点对会员曲目只下发官方试听片段（与是否登录无关，参考 `guohuiyuan/music-lib` 注释与本次实测） |
| `GET https://music.douyin.com/`、`GET https://www.douyin.com/aweme/v1/web/music/list/` | 200 HTML / 403 | 2027-01-01 首次探测结论：页面壳 / `Blocked by ArgusSecurityPlugin`（需 `X-Bogus` / `a_bogus` / `msToken` 与登录态） |

**结论**：
- 匿名可用：搜索、歌曲详情、歌词（逐字 KRC 转换为标准 LRC）、免费曲目整曲明文 m4a 播放、会员曲目官方 30 / 60 秒试听片段。`electron/platforms.js` 中汽水从 `reserved` 推进为 `ready`（`loginMode: 'none'`、`adapter: true`），能力矩阵 `search / songDetail / songUrl / lyric = true`，`playlist / login = false`。
- 适配器实现：`electron/adapters/soda.js`。匿名 `client_token` 只在内存缓存，遇到失效错误码（`28001003 / 28001007 / 28001008 / 10007`）丢弃旧令牌、重新领取并最多重试一次；任何 `encrypt_info` 非空的档位一律跳过，若没有明文档位则返回 403 中文降级错误；会员曲目通过 `video_meta` 推算的音频时长短于曲目时长 85% 时标记 `trial: true` 并附 `trialMessage`，界面 toast 说明「仅官方试听片段」；`playlist()` 返回 501 降级。
- 合规与隐私：不接收、不保存、不发送任何汽水 Cookie / 登录态，不接入抖音 OAuth / 扫码授权（因此不做「导入 Cookie / 扫码登录」方案，也不通过签名解锁会员整曲）；随机 `device_id` 每次进程启动重新生成，不落盘；`electron/adapters/http.js` 对调用方传入的 `Cookie / Set-Cookie` 头一律丢弃。
- 界面告知（用户指示，2027-01-02）：因汽水音乐平台特殊性，完整使用需登录官方账号，当前应用暂不提供汽水登录；匿名仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段。该告知在 `electron/platforms.js` 的 soda `notice / note / features` 与渲染层平台卡片、能力弹窗、切换 toast、平台页 hero、音乐库在线搜索提示位、搜索结果与试听片段 toast 中展示。

---

## 合规与实现备注

- 所有请求只从主进程适配器发出；适配器不保存、不打印、不落盘任何 Cookie / 凭据。
- 代码中不出现任何账号凭据；错误信息只包含端点类别与错误码。
- 付费 / VIP / 无版权曲目：拿不到链接即返回明确降级提示，不尝试解密 DRM 或绕过版权限制。
- 探测用的临时脚本与原始响应片段在探测完成后已从工作区移除；结论以本文档与 `electron/adapters/` 实现为准，不纳入交付与版本发布。
