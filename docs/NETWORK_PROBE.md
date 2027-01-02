# 第三方平台接口探测记录（R-028：匿名能力 + 登录调研）

- 探测日期：2027-01-01（UTC+8，阳江）；**汽水音乐补充探测：2027-01-02**；**全部第三方平台登录方式调研与实测：2027-01-02**
- 探测方式：Node 22 原生 `fetch` / 命令行临时脚本（脚本与原始结果保存在 `build/` 临时目录，不提交、不含任何凭据）
- 请求约束：匿名端点仅发送公开匿名请求、不携带任何用户 Cookie / Token；登录调研使用本机公开登录端点实测（未使用真实账号、未记录 Cookie / Token / 二维码内容）；超时 9s；桌面端 UA；不绕过付费 / DRM
- 登录策略（2027-01-02，用户指示「全部；接入登录的功能」）：为全部可登录平台接入登录功能——本地音乐免登录、网易云音乐保持扫码登录；QQ 音乐支持 QQ 扫码登录（`loginMode: 'qr'`，并可用导入 Cookie 兜底）；酷狗 / 酷我 / 汽水音乐经实测无可用匿名扫码端点，采用「导入官方网页 Cookie」登录（`loginMode: 'cookie'`）；第三方平台登录 Cookie 只保存在本机 `store.platforms.sessions[id]`、只随对应平台官方域名请求携带、返回值与界面仅显示脱敏账号；汽水音乐完整使用仍需官方客户端 / 登录官方账号，会员整曲与 PC 端签名接口（`x-helios` / `x-medusa`）不绕过，详见下文「2027-01-02 登录方式调研与实测」
- 记录口径：HTTP 状态、响应是否可解析（JSON / JSONP / 文本）、是否可用、是否需要 Cookie / 签名 / Referer、返回关键字段名；**不记录用户数据、Cookie、Token 或任何凭据值**

## 结论速览

| 平台 | 搜索 | 歌曲详情 | 播放链接 | 歌词 | 歌单 | 登录方式 | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| QQ 音乐 | ✅ | ✅ | 匿名 ❌ / 登录后接口可用（视账号与曲目权限） | ✅ | ❌ | QQ 扫码（Cookie 兜底） | 匿名搜索 / 详情 / 歌词可用；登录后可请求播放链接 |
| 酷狗音乐 | ✅ | ❌ | 匿名 ❌ / 登录后视账号权限 | ❌ 内容下载受限 | ❌ | 导入官方网页 Cookie | 匿名仅搜索；登录后尝试播放链接 |
| 酷我音乐 | ✅ | ❌ | ✅ 标准码流（匿名可播） | 匿名 ❌ / 登录后尝试 `getLrc` | ❌ | 导入官方网页 Cookie | 匿名搜索 + 试听；登录后尝试歌词接口 |
| 汽水音乐 | ✅ | ✅ | 匿名 / 登录均可：免费曲目整曲 / 会员仅官方试听片段 | ✅ | ❌ | 导入官方网页 Cookie（仅保存账号态） | 搜索 / 详情 / 歌词 / 明文 m4a 可播；CENC 加密流与会员整曲不绕过，完整使用需官方客户端 |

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
- 匿名可用：搜索、歌曲详情、歌词（逐字 KRC 转换为标准 LRC）、免费曲目整曲明文 m4a 播放、会员曲目官方 30 / 60 秒试听片段。`electron/platforms.js` 中汽水从 `reserved` 推进为 `ready`（`loginMode: 'cookie'`、`adapter: true`），能力矩阵 `search / songDetail / songUrl / lyric / login = true`，`playlist = false`；`capabilitiesLoggedIn` 为空对象（登录不新增匿名范围之外的播放能力）。
- 适配器实现：`electron/adapters/soda.js`。匿名 `client_token` 只在内存缓存，遇到失效错误码（`28001003 / 28001007 / 28001008 / 10007`）丢弃旧令牌、重新领取并最多重试一次；任何 `encrypt_info` 非空的档位一律跳过，若没有明文档位则返回 403 中文降级错误；会员曲目通过 `video_meta` 推算的音频时长短于曲目时长 85% 时标记 `trial: true` 并附 `trialMessage`，界面 toast 说明「仅官方试听片段」；`playlist()` 返回 501 降级。
- 合规与隐私：不接收、不保存、不发送任何未授权 Cookie / 登录态，不接入抖音 OAuth 扫码（需要 ticket-guard P-256 签名与额外凭据存储），也不通过签名解锁会员整曲；随机 `device_id` 每次进程启动重新生成，不落盘；`electron/adapters/http.js` 对 `opts.headers` 中的 `Cookie / Set-Cookie` 头一律丢弃，登录 Cookie 只能经 `opts.cookie + opts.cookieHosts` 官方域名白名单（`qishui.com / douyin.com`）发送。
- 登录与告知（2027-01-02 更新）：因汽水音乐平台特殊性，完整使用需登录汽水官方账号；当前不支持汽水扫码登录，可在平台卡片「导入 Cookie 登录」粘贴官方网页 Cookie（仅保存在本机 store，用于保存账号态并在搜索 / 详情 / 歌词 / 播放请求中附带凭据，可随时退出登录）；匿名与登录后均仅支持搜索、歌曲详情、歌词与免费曲目播放，会员曲目仅能播放官方试听片段（整曲需官方客户端，本应用不绕过签名与付费限制）。该告知在 `electron/platforms.js` 的 soda `notice / note / features` 与渲染层平台卡片、能力弹窗、切换 toast、平台页 hero、音乐库在线搜索提示位、搜索结果与试听片段 toast 中展示。

---

## 2027-01-02 登录方式调研与实测

> 以下记录只包含端点路径、HTTP 状态、响应码与字段名；**不包含任何 Cookie、Token、二维码内容或账号数据**。除 QQ 扫码起始链路用本机 Node 对官方端点做过真实探测外，其余登录链路仅在 `tests/platform-login.test.js` 中用 mock 验证。参考的开源实现（`@yakult-green-tea/qq-music-api@3.4.0`、`MakcRe/KuGouMusicApi`、`qishui-music-api@0.2.1`）仅用于确认公开端点与参数格式，未复制其代码。

### QQ 音乐（qr 扫码，可用；并支持 Cookie 导入兜底）

| 步骤 | 方法与 URL | 实测 / 结论 | 关键参数与返回 |
| --- | --- | --- | --- |
| 1. 获取二维码 | `GET https://xui.ptlogin2.qq.com/ssl/ptqrshow` | 200，`image/png`，响应头 `Set-Cookie: qrsig=…`（Domain=`ptlogin2.qq.com`） | `appid=716027609&e=2&l=M&s=3&d=72&v=4&t=<rand>&daid=383&pt_3rd_aid=100497308&u1=https%3A%2F%2Fgraph.qq.com%2Foauth2.0%2Flogin_jump`；本机实测模块 `start()` 成功返回 `data:image/png;base64,…` 二维码、`expiresIn=300`，`qrsig` 仅存主进程内存 |
| 2. 轮询扫码状态 | `GET https://xui.ptlogin2.qq.com/ssl/ptqrlogin`（携带 `qrsig` Cookie） | 200，`ptuiCB('66', …)` 等待扫码；实测返回 `code=66`、中文提示「请使用手机 QQ 扫码登录」；旧式多余参数（`action` / `msid` / `uuid` 等）返回 `ptuiCB('7', …, '提交参数错误')` | 仅需 `u1`、`from_ui=1`、`aid=716027609`、`daid=383`、`pt_3rd_aid=100497308`、`ptqrtoken=hash33(qrsig, 0)`；状态码：`66` 未扫 / `67` 已扫待确认 / `65` 二维码过期 / `0` 成功并返回 `check_sig` 地址 |
| 3. check_sig → login_jump | `GET https://ssl.ptlogin2.graph.qq.com/check_sig?...`（302 至 `https://graph.qq.com/oauth2.0/login_jump`） | 协议确认（无真实扫码，mock 覆盖）；严格校验只允许官方域名与路径，`p_uin / p_skey / pt_oauth_token` 等 Cookie 只在主进程内存流转 | `check_sig` 的 302 会下发 `Domain=graph.qq.com` 的 Cookie |
| 4. 换取授权 code | `POST https://graph.qq.com/oauth2.0/authorize`（表单） | 302 到 `https://y.qq.com/portal/wx_redirect.html?code=<32位hex>&state=…` | `response_type=code`、`client_id=100497308`、`redirect_uri=https://y.qq.com/portal/wx_redirect.html`、`scope=get_user_info,get_app_friends`、`state=<16字节hex>`、`g_tk=hash33(p_skey, 5381)`、`switch=''`、`from_ptlogin=1`、`src=1`、`update_auth=1`、`openapi=1010_1030`、`auth_time`、`ui=uuid` |
| 5. 换取 QQ 音乐登录凭据 | `POST https://u.y.qq.com/cgi-bin/musicu.fcg`（JSON） | 200，响应 `req.data{musicid, musickey, loginType: 2}`；转换为 Cookie `uin / qqmusic_uin / qm_keyst / qqmusic_key` 保存到本机 store（不返回渲染层） | `{comm:{g_tk:5381,platform:'yqq',ct:24,cv:0}, req:{module:'QQConnectLogin.LoginServer', method:'QQLogin', param:{code}}}` |
| 6. 登录后播放链接 | `POST https://u.y.qq.com/cgi-bin/musicu.fcg`（`music.vkey.GetVkey/UrlGetVkey`，携带登录 Cookie，仅发往 `y.qq.com`） | 协议实现（mock 测试覆盖，无真实账号回归）；响应 `req_0.data.midurlinfo[0].purl` + `sip[]` | comm `{ct:24, cv:4747474, platform:'yqq.json', format:'json', uin, g_tk:webGtk(musickey), g_tk_new_20200303}`；param `{filename:['M500<mid>.mp3'|'M800<mid>.mp3'|'F000<mid>.flac'], guid:'1429839143', songmid:[mid], songtype:[0], uin, loginflag:1, platform:'20'}`；无 `purl`（VIP / 无版权）→ 403 中文降级；`code/global code ≠ 0`（登录失效）→ 401 中文提示 |

- 结论：QQ 扫码链路从获取二维码到轮询（66 等待）**本机实测可用**；扫码确认后的换票 / 登录后播放为按公开协议实现并 mock 覆盖，需要用户用手机 QQ 实际扫码才能完成端到端确认。
- 登录态请求：搜索 / 详情 / 歌词 / 播放链接在已登录时附带本机 Cookie，仅发往 `y.qq.com` 官方域名；未登录时不带 Cookie，播放链接返回 401 中文提示「QQ 音乐播放链接需要登录，请先在平台卡片登录 QQ 音乐（支持 QQ 扫码登录或导入 Cookie）」。

### 酷狗音乐（扫码不可用 → 导入官方网页 Cookie）

| 探测端点 | 结果 | 结论 |
| --- | --- | --- |
| `GET https://login-user.kugou.com/v2/qrcode?...&signature=<md5>`（Web 签名 salt `NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt`，参数按 key 排序拼接后 MD5） | 200，`{"data":null,"status":0,"error_code":20010}` | 匿名扫码取 key 不可用 |
| `GET https://login-user.kugou.com/v2/get_userinfo_qrcode?...&signature=<md5>` | 200，`{"data":null,"status":0,"error_code":20010}` | 扫码状态查询不可用 |
| 参考开源实现（`MakcRe/KuGouMusicApi` `module/login_qr_key.js` / `login_qr_check.js` / `util/helper.js`）签名规则 | — | 签名格式已对齐仍返回 `error_code:20010`，判定该端点当前对匿名桌面请求不开放，**最终采用导入官方网页 Cookie（需含 `token` 与 `userid`）** |
| 登录后请求 | 搜索 / 播放 `play/getdata` 在已登录时携带 Cookie，仅发往 `kugou.com` 官方域名；`play_url` 存在即播放，为空返回 403 中文降级（VIP / 版权受限 / Cookie 过期）；歌词下载接口需额外签名，登录 Cookie 不解锁，保持 502 中文提示 | 协议实现 + mock 覆盖，无真实账号回归 |

### 酷我音乐（扫码不可用 → 导入官方网页 Cookie）

| 探测端点 | 结果 | 结论 |
| --- | --- | --- |
| `GET https://www.kuwo.cn/api/www/login/getQRCode`、`/api/www/login/qrcode`、`/api/www/login/getLoginQrCode`、`/api/www/user/getUserInfo` | 200 JSON `{"success":false,"message":"The request is illegal!"}` | 匿名扫码 / 用户信息端点需 csrf 等校验，不可直接用 |
| `GET https://passport.kuwo.cn/login/qrcode` | 502 | 不可用 |
| 登录后请求 | 搜索（`http://search.kuwo.cn/r.s`）与试听链接（`http://antiserver.kuwo.cn/anti.s`）匿名可用；歌词在已登录时请求 `https://www.kuwo.cn/api/www/lyric/getLrc?musicId=<rid>&httpsStatus=1`（携带 Cookie 与 `csrf` 头，取 `kw_token`），失败统一 502 中文降级；Cookie 仅发往 `kuwo.cn` 官方域名 | **最终采用导入官方网页 Cookie（需含 `kw_token`）**；协议实现 + mock 覆盖，无真实账号回归 |

### 汽水音乐（抖音 OAuth 扫码不落地 → 导入官方网页 Cookie，仅保存账号态）

| 探测 / 调研项 | 结果 | 结论 |
| --- | --- | --- |
| `open.douyin.com/oauth/get_qrcode` 等抖音 OAuth 车机扫码端点 | 匿名探测返回「缺少参数」；开源参考 `qishui-music-api@0.2.1` 的 `auth.cjs` 依赖抖音车机 OAuth 二维码 + `bd-ticket-guard` P-256 请求签名与额外凭据存储 | 不适合在桌面端落地（需模拟车机客户端与原生签名组件），**不接入抖音 OAuth 扫码** |
| 导入官方网页 Cookie | 需包含 `sessionid / sessionid_ss / sid_tt / sid_guard / uid_tt` 之一；仅保存账号态（脱敏昵称 `汽水用户 <uid_tt 脱敏>`）并在搜索 / 详情 / 歌词 / 播放请求中附带，Cookie 只发往 `qishui.com / douyin.com` 官方域名 | **采用导入官方网页 Cookie**，不支持汽水扫码登录 |
| 登录后能力 | PC / App 整曲端点（`api.qishui.com/luna/pc/*`）仍需原生签名 `x-helios / x-medusa`；Web / 分享页对会员曲目仍只下发官方试听片段；车机协议含 CENC 加密档位一律跳过 | 登录不新增匿名范围之外的播放能力（`capabilitiesLoggedIn: {}`），不绕过签名 / 付费 DRM；界面明确告知完整使用需登录汽水官方账号、会员整曲需官方客户端 |

### 通用约定（全部平台）

- 登录状态只保存在本机 `studio-config.json` 的 `platforms.sessions[platformId]`（`{ cookie, profile, updatedAt, method }`），每平台独立、可单独退出，互不影响；网易云登录不受影响。
- `platform:loginStatus` 只返回 `{ platform, loggedIn, method, profile }`；`platform:loginCookie` 只返回 `{ ok, platform, loggedIn, method, profile }`，都不含 Cookie 原文；脱敏规则为首 2 位 + `***` + 末 2 位（长度 ≤ 4 显示 `***`）。
- 凭据不写入日志、错误信息、文档或 git 提交；用户需自行遵守各平台用户协议，本应用不提供绕过会员 / 签名 / DRM 的能力。

## 合规与实现备注

- 所有请求只从主进程适配器 / 登录服务发出；适配器不打印、不落盘任何 Cookie / 凭据（登录 Cookie 仅由用户主动登录后保存在本机 store，并且只通过 `opts.cookie + opts.cookieHosts` 官方域名白名单发送）。
- 代码中不出现任何账号凭据；错误信息只包含端点类别与错误码。
- 付费 / VIP / 无版权曲目：拿不到链接即返回明确降级提示，不尝试解密 DRM 或绕过版权限制。
- 探测用的临时脚本与原始响应片段在探测完成后已从工作区移除；结论以本文档与 `electron/adapters/` 实现为准，不纳入交付与版本发布。
