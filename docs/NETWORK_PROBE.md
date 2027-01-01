# 第三方平台匿名接口探测记录（R-028）

- 探测日期：2027-01-01（UTC+8，阳江）
- 探测方式：Node 22 原生 `fetch` / 命令行临时脚本（脚本与原始结果保存在 `build/` 临时目录，不提交、不含任何凭据）
- 请求约束：仅匿名公开请求，不携带任何用户 Cookie / Token；超时 9s；桌面端 UA；不绕过付费 / DRM
- 记录口径：HTTP 状态、响应是否可解析（JSON / JSONP / 文本）、是否可用、是否需要 Cookie / 签名 / Referer、返回关键字段名；不记录用户数据与任何凭据值

## 结论速览

| 平台 | 搜索 | 歌曲详情 | 播放链接 | 歌词 | 歌单 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| QQ 音乐 | ✅ | ✅ | ❌ 需登录/会员 | ✅ | ❌ | 匿名搜索 / 详情 / 歌词可用；播放链接不可用 |
| 酷狗音乐 | ✅ | ❌ | ❌ 需登录/会员 | ❌ 内容下载受限 | ❌ | 仅匿名搜索可用 |
| 酷我音乐 | ✅ | ❌ | ✅ 标准码流 | ❌ 接口受限 | ❌ | 匿名搜索 + 试听；歌词不可用 |
| 汽水音乐 | ❌ | ❌ | ❌ | ❌ | ❌ | 需签名 / 登录，被风控拦截，保留预留 |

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

## 汽水音乐（soda，字节 / 抖音系）

| URL 模式 | 状态 | 结论 |
| --- | --- | --- |
| `GET https://music.douyin.com/` | 200 HTML | 仅页面壳，无可直接取用的数据接口 |
| `GET https://api.qishui.com/` | 404 HTML | 根路径不存在 |
| `GET https://www.douyin.com/aweme/v1/web/music/list/?count=10` | 403 | `Blocked by ArgusSecurityPlugin`：需 `X-Bogus` / `a_bogus` / `msToken` 签名与登录态，匿名被风控拦截 |
| `GET https://music.douyin.com/qishui/api/search/song?keyword=<kw>` | 200 HTML | 猜测端点返回页面而非 JSON，不可用 |

**结论**：未找到可匿名访问的稳定公开接口；保留 `reserved`，适配器全能力关闭，调用时返回 501 中文降级错误。后续若接入，需要官方开放接口或在合规前提下处理签名与登录态。

---

## 合规与实现备注

- 所有请求只从主进程适配器发出；适配器不保存、不打印、不落盘任何 Cookie / 凭据。
- 代码中不出现任何账号凭据；错误信息只包含端点类别与错误码。
- 付费 / VIP / 无版权曲目：拿不到链接即返回明确降级提示，不尝试解密 DRM 或绕过版权限制。
- 探测用的临时脚本与原始响应片段在探测完成后已从工作区移除；结论以本文档与 `electron/adapters/` 实现为准，不纳入交付与版本发布。
