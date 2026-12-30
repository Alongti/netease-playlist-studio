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

## 3. 灵感来源（未包含其源代码）

- https://github.com/jrenc2002/NeteasePlaylistClassifier —— 歌曲百科标签筛选的产品形态
- https://github.com/JunbeiZhang/playlist-picker —— 本地歌单筛选器的产品形态

## 4. 运行依赖（安装包内自动包含其许可）

- Electron（MIT）
- electron-builder 打包的 NSIS 运行时（zlib、nsis 等，各自保留原始许可）
- NeteaseCloudMusicApi 的传递依赖（见 `node_modules` 各自 LICENSE）

## 5. 说明

- 所有第三方 MIT 许可的版权与许可声明均保留在本声明及对应源文件中。
- 本项目与网易云音乐官方无关，未使用其任何私有的、未公开的素材或商标标识作为自有知识产权声明。