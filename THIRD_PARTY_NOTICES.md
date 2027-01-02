# 第三方组件与许可声明

本项目基于 MIT 协议开源。以下第三方组件/代码被随应用一并分发或参考：

## 1. NeteaseCloudMusicApi（随应用分发）

- 来源：https://github.com/Binaryify/NeteaseCloudMusicApi （npm 包 `NeteaseCloudMusicApi@4.34.1`）
- 许可：MIT
- 用途：在应用主进程内启动本地接口服务（仅监听 `127.0.0.1`），用于读取歌单、歌曲详情与歌曲百科标签。

## 2. netease-playlist-organizer（部分代码，随应用分发）

- 来源：https://github.com/S-Sophia-H/netease-playlist-organizer
- 许可：MIT，Copyright (c) 2026 WorkBuddy user
- 随项目分发/改编的文件：
  - `python/references/classify.py`（增加 UTF-8 编码参数）
  - `python/references/generate_report.py`（增加 UTF-8 编码参数）
  - `electron/weapi.js`（按同仓库 `references/crypto.mjs` 的公开算法改写为 CommonJS）
- 用途：曲风分类词典与风格分组 HTML/Markdown 报告生成、weapi 签名算法。

## 3. unlock-music（参考算法与静态掩码数据）

- 来源：https://gitlab.com/ix64/unlock-music （unlock-music/cli 同源实现与公开格式资料）
- 许可：MIT
- 随项目分发/参考的文件：
  - `electron/qmc.js`、`electron/kgm.js`、`electron/kwm.js`、`electron/xm.js`、`electron/tm.js`（按 unlock-music 的公开解密算法改写为纯 Node CommonJS 实现，不含其源代码）
  - `electron/vendor/kgm-mask.bin`（酷狗 KGM 解码掩码，4 MiB 静态二进制数据，原样取自其 `public/static/kgm.mask`）
- 用途：解码用户本机已下载的 QQ 音乐 QMC、酷狗 KGM/KGMA/VPR、酷我 KWM、虾米 XM、QQ TM 加密音频文件。

## 4. 灵感来源（未包含其源代码）

- https://github.com/jrenc2002/NeteasePlaylistClassifier —— 歌曲百科标签筛选的产品形态
- https://github.com/JunbeiZhang/playlist-picker —— 本地歌单筛选器的产品形态
- https://github.com/GSQZ/qishui-music-api（npm `qishui-music-api@0.2.1`，MIT）与 https://github.com/guohuiyuan/music-lib —— 汽水音乐匿名公开端点的协议资料参考（车机 LunaOpenSDK 公共参数、Web `seo_track` 端点）；`electron/adapters/soda.js` 为按探测结果自行实现的纯 Node 代码，未复制其源码、未引入其依赖

## 5. 运行依赖（安装包内自动包含其许可）

- Electron（MIT）
- electron-builder 打包的 NSIS 运行时（zlib、nsis 等，各自保留原始许可）
- NeteaseCloudMusicApi 的传递依赖（见 `node_modules` 各自 LICENSE）

## 6. 说明

- 所有第三方 MIT 许可的版权与许可声明均保留在本声明及对应源文件中。
- 本项目与网易云音乐官方无关，未使用其任何私有的、未公开的素材或商标标识作为自有知识产权声明。