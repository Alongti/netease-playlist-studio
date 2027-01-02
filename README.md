# 🎵 多平台音乐工作台 · NeteasePlaylistStudio

> Windows 桌面音乐工作台：网易云音乐 + 本地曲库 + 多平台扩展。数据只在本机处理。

<p>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-4f6ef7" />
  <img alt="electron" src="https://img.shields.io/badge/Electron-45-2b2e3b" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-1d9d61" />
  <img alt="version" src="https://img.shields.io/badge/version-2.0.6-e0352b" />
</p>

## ✨ 特性

- 🎧 **多平台切换与登录**：网易云音乐（扫码登录）、本地音乐（免登录）完整接入；QQ 音乐（匿名搜索 / 歌曲详情 / 歌词；支持 **QQ 扫码登录**或导入 Cookie，登录后可请求播放链接）、酷狗（匿名搜索；支持导入官方网页 Cookie 登录后请求播放链接）、酷我（匿名搜索 / 标准码流试听；支持导入官方网页 Cookie 登录）、汽水音乐（搜索 / 歌曲详情 / 歌词 / 播放，免费曲目整曲、会员曲目仅官方试听片段；支持导入官方 Cookie 保存账号态，不支持扫码登录；因平台特殊性，完整使用需登录汽水官方账号，会员整曲仍需官方客户端，应用不绕过签名与付费限制）均已接入适配器；登录凭证只保存在本机、可随时退出，各平台账号、内容与配色互不影响
- 🎨 **平台配色**：跟随平台 / 统一配色 / 自定义主色与强调色，实时预览
- 📂 **本地曲库**：扫描 MP3 / FLAC / WAV / M4A / AAC / OGG / OPUS / WMA / APE / AIFF，自动读取标签、封面与同名 `.lrc` 歌词
- 🔓 **加密音乐内置解码**：网易云 `.ncm`、QQ 音乐 QMC（`.qmc0/.qmcflac/.mflac/.mgg` 等）、酷狗 `.kgm/.kgma/.vpr`、酷我 `.kwm`、虾米 `.xm`、QQ TM（`.tm0/.tm2/.tm3/.tm6`），扫描即解密读取标题 / 歌手 / 专辑 / 封面 / 时长，边读边解密播放，不生成解密文件
- ▶️ **统一播放器**：播放 / 暂停 / 上下首 / 进度 / 音量，四档音质（标准 / 较高 / 极高 / 无损），同步歌词（翻译对照、点击跳转）
- 💿 **歌曲详情 · 完整播放器**：点击每日推荐卡片或底部播放条打开深色详情页：黑胶旋转封面、歌词 / 百科 / 相似推荐三标签页，底部红心（喜欢状态与数量）、评论数、上一首 / 播放暂停 / 下一首、播放队列、音质、加入歌单、歌词、音量、更多菜单；数据按当前平台能力适配，未接入的部分给出中文提示
- 🔍 **在线试听**：搜索网易云曲库直接试听（把 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐设为当前平台后，音乐库在线搜索改用对应平台匿名接口）
- ⭐ **风格蒸馏 · 长歌单**：累计有效蒸馏次数后自动生成 30 / 50 / 80 首长歌单，保留最近 5 份历史，可一键存为网易云歌单
- 📻 **每日推荐 · 听歌蒸馏**：每天 20 首，按真实收听时长记录听完 / 听了一段 / 短听 / 跳过，跳过原因会降低同类候选权重
- 🧩 **歌单解析与重构**：读取歌单，按语种×年代分组、排序、去重，导出 `report.md` / `analysis.csv` / `restructured_plan.json`，可一键新建歌单
- 🏷️ **曲风标签筛选**：按曲风、标签、语种、BPM、年份、氛围筛选，支持复制、导出 CSV、新建歌单
- ☑️ **歌单筛选器**：勾选保留、按歌手屏蔽、全选 / 反选 / 搜索，一键新建歌单
- 🔀 **智能衔接**：按 BPM、曲风、标签、能量、情绪、语种、年代 7 个维度求解播放顺序，可导出报告或新建歌单
- 🗂️ **风格分组报告**：合并全部自建歌单，生成 HTML / Markdown 分组报告（只读）
- 🧰 **接口工具**：搜索歌曲、详情、百科标签、歌词、歌手热门、排行榜，结果可加入「候选篮」再建歌单
- 🔄 **应用内自动更新**：每次启动自动检查版本，发现新版本直接弹窗提示并展示精简更新内容；无新版本提示「已是最新」，支持后台下载进度、**暂停下载**与**重新下载**（重新建立连接、进度从头开始），一键重启安装并保留登录与听歌数据
- ☁️ **账号与云同步（规划中）**：后续接入自有云服务器，登录可选、数据可上云；当前界面暂不显示，全部数据仅保存在本机

## 📥 下载与安装

到 [Releases](../../releases) 下载：

- `NeteasePlaylistStudio-Setup-2.0.6.exe` —— 安装版（可选安装目录、桌面 / 开始菜单快捷方式、应用内自动更新）
- `NeteasePlaylistStudio-2.0.6-win-x64.zip` —— 免安装版（解压后运行 `NeteasePlaylistStudio.exe`，可放 U 盘）

当前仅提供 Windows x64 版本，暂无移动端 App。

## 🚀 使用方式

1. 首次打开点右上角「扫码登录」，用手机《网易云音乐》App 扫码（凭证只保存在本机用户目录，不会上传）
2. 也可跳过登录，直接粘贴公开歌单链接或 ID（如 `https://music.163.com/playlist?id=3778678` 或 `3778678`）
3. 各页面速览（输出统一保存在 `文档/NeteasePlaylistStudio/`，可在结果区点「打开输出文件夹」查看）：
   - 🎛️ 「平台与外观」：查看平台状态、切换当前平台，选择跟随平台 / 统一配色 / 自定义配色方案；各平台卡片提供登录入口——QQ 音乐「扫码登录」（弹窗展示二维码，可改用 Cookie 导入），酷狗 / 酷我 / 汽水音乐「导入 Cookie 登录」（粘贴官网登录后的 Cookie 请求头，只保存在本机，可随时「退出登录」）
   - 📚 「音乐库」：点「添加文件夹」自动扫描（标签、封面、`.lrc` 歌词与各平台加密文件）；支持搜索网易云歌曲在线试听（当前平台为 QQ 音乐 / 酷狗 / 酷我 / 汽水音乐 时改用对应平台搜索接口，已登录会携带该平台官方域名 Cookie）；底部播放器切音质、看同步歌词，点击播放条打开歌曲详情页
   - ⭐ 「风格蒸馏」：默认主页，累计有效蒸馏次数并自动生成 / 手动重新蒸馏长歌单
   - 📻 「每日推荐」：每天 20 首，按真实收听时长记录听完 / 短听 / 跳过，结束总结并反馈跳过原因
   - 🔀 「智能衔接」：生成播放顺序与过渡建议并导出报告
   - 🧰 「接口工具」：搜索、详情、歌手热门、排行榜，结果可加入「候选篮」再建歌单
   - 🔄 「检查更新」：点侧栏底部版本号（v2.0.6）可手动检查；安装版每次启动自动检查并提示有无新版本，发现更新后下载并一键重启安装（开发模式、测试模式与免安装 zip 版不启用自动更新）

> 💡 **安全提示**：写回操作只会新建歌单并追加歌曲，不会修改或删除你的原歌单。批量新建 / 加歌存在一定账号风控风险，请自行决定使用频率。

## 🛠️ 从源码开发

环境要求：Windows 10/11、Node.js ≥ 22、Python ≥ 3.9（仅构建本地核心、生成应用图标时需要）。

```powershell
git clone https://github.com/Alongti/netease-playlist-studio.git
cd netease-playlist-studio
npm install

# 开发模式运行（本地核心优先用 python/dist/studio-core.exe，没有则回退到本机 python 运行源码）
npm start

# 单元测试
npm test
python -m unittest discover -s tests -p "test_*.py"
```

国内网络如果 Electron 下载慢，可先设置镜像再安装：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npm install
node node_modules/electron/install.js
```

### 📦 构建安装包

```powershell
python -m pip install pyinstaller pillow
$env:PYTHON = "python"          # 或本机 python.exe 的完整路径
npm run dist                     # 生成图标 → 构建 python/dist/studio-core.exe → 打包 nsis 安装包与 zip
```

产物位于 `dist/`：

- `NeteasePlaylistStudio-Setup-<version>.exe`
- `NeteasePlaylistStudio-<version>-win-x64.zip`

## 📁 项目结构

```
electron/            Electron 主进程
  main.js              应用入口、窗口、生命周期
  api-server.js        进程内启动本地 NeteaseCloudMusicApi（仅监听 127.0.0.1）
  ipc.js                IPC 处理器（登录、歌单、标签、智能衔接、每日推荐、风格蒸馏长歌单、接口工具、新建歌单、导出、打开目录）
  updater.js            应用内自动更新控制器（electron-updater，启动自检 / 下载 / 重启安装）
  platforms.js          多平台注册表与主题规则（平台元数据 / 品牌配色 / 配色方案规范化）
  platform-adapters.js  第三方平台适配器注册、能力矩阵与 IPC 通道（platform:adapterInfo / search / songDetail / songUrl / lyric）
  platform-login.js     第三方平台登录服务（QQ 扫码登录链路、Cookie 导入校验与脱敏、platform:login* / platform:logout IPC）
  adapters/             QQ 音乐 / 酷狗 / 酷我 / 汽水适配器（http.js、qq.js、kugou.js、kuwo.js、soda.js；支持官方域名白名单携带登录 Cookie）
  lyrics.js             LRC 歌词解析（时间轴 / 翻译合并，纯函数）
  local-library.js      本地曲库扫描与音频标签解析（ID3v2 / ID3v1 / FLAC、同名 .lrc）
  audio-tags.js         解密后音频的容器嗅探与内嵌标签 / 封面 / 时长解析（ID3v2 / FLAC / OGG / M4A / WAV）
  decoders.js           加密音频解码器统一注册表（NCM / QMC / KGM / KWM / XM / TM 统一 header 与流式解密）
  ncm.js                网易云 .ncm 加密下载文件解码器（元数据 / 封面 / 流式音频解密）
  qmc.js                QQ 音乐 QMC 加密解码器（静态 / Map v2 / RC4 密码，支持任意 Range 流式解密）
  kgm.js                酷狗 .kgm / .kgma / .vpr 解码器（依赖 vendor/kgm-mask.bin 4 MiB 掩码）
  kwm.js                酷我 .kwm 解码器
  xm.js                 虾米 .xm 解码器
  tm.js                 QQ TM（.tm0/.tm2/.tm3/.tm6）解码器
  vendor/kgm-mask.bin   酷狗 KGM 解码掩码（静态数据，来源 unlock-music）
  account.js            自有账号体系预留接口描述（account:status / register / login / sync）
  netease.js            业务接口封装（读取走本地 API，写入走 weapi；搜索、详情、歌词、歌手、榜单、最近播放 / 相似歌曲 / 每日推荐 / 播放链接等）
  recommend.js          每日推荐与风格蒸馏纯函数（播放行为分类、口味画像、候选评分、多样性挑选、跳过原因归纳、听歌总结、有效次数与里程碑）
  sequence.js           能量 / 情绪 / 氛围估算等纯函数（供筛选与衔接使用）
  weapi.js              weapi 加密签名
  python.js             调用本地计算核心 studio-core.exe
  store.js              本地配置（Cookie、每日推荐、听歌反馈、风格蒸馏设置与历史长歌单只存本机）
  preload.js            contextBridge 白名单
renderer/            渲染进程（原生 HTML/CSS/JS，无网络直连）
python/              本地计算核心
  studio_core.py         CLI 入口：refactor / style-report / sequence / version
  refactor.py            歌单解析与重构（语种×年代、去重、CSV/Markdown 报告）
  sequence.py            智能衔接排序（多维度听感距离、贪心 + 2-opt 优化、过渡建议）
  references/            曲风分类与 HTML/Markdown 报告生成（MIT，见 THIRD_PARTY_NOTICES.md）
scripts/build-core.mjs  用 PyInstaller 打包 studio-core.exe
scripts/make-icon.py    用 Pillow 生成 build/icon.ico 与应用图标（build/icon.png）
scripts/find-encrypted-samples.js  只读扫描本机加密音乐样本（.ncm / .qmc* / .mflac* / .kgm* / .kwm / .xm / .tm*），供真实样本验证用
tests/                 Node 与 Python 单元测试（util / sequence / recommend / updater / platforms / platform-adapters / player-detail / find-samples / ncm / qmc / other-decoders / decoders / python core）
docs/                  架构、隐私说明、平台接口探测记录（NETWORK_PROBE.md）与截图
```

更多设计说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 🔒 隐私

- 所有请求都由本机主进程发出，不经过任何第三方服务器；本地接口只监听 `127.0.0.1`
- 网易云音乐与 QQ / 酷狗 / 酷我 / 汽水音乐的登录凭证只保存在本机 `studio-config.json`（每平台独立会话，界面与返回值仅显示脱敏昵称 / 账号）；第三方平台 Cookie 只会发送到对应平台官方域名（QQ `y.qq.com`、酷狗 `kugou.com`、酷我 `kuwo.cn`、汽水 `qishui.com / douyin.com`），未登录不带 Cookie，`opts.headers` 中的 Cookie 一律丢弃
- 需要登录 / 会员 / 签名的能力（QQ / 酷狗会员与无版权曲目、酷狗与酷我歌词受限接口、汽水会员整曲与 PC 端签名接口）如实给出中文降级提示或仅播放官方试听片段，不绕过付费限制；汽水音乐只播放官方下发的明文音频流，带 CENC 加密标记的音频一律跳过、不解密
- 安装版检查 / 下载更新时只访问本项目的 GitHub Releases 页面，不附带 Cookie 或听歌数据
- 登录 Cookie 与每日推荐、听歌反馈、风格蒸馏记录、配色方案、本地曲库索引保存在本机 `%APPDATA%/NeteasePlaylistStudio/studio-config.json`；本地内嵌封面缓存在同目录 `local-covers/`
- 各平台加密文件只在扫描读标签与播放时于内存流中实时解密，不会把解密后的音频写入磁盘
- 详见 [docs/PRIVACY.md](docs/PRIVACY.md)

## ⚠️ 免责声明

- 本项目与网易云音乐官方无关，仅供个人学习与整理自己的歌单使用
- 接口来自公开的 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 及公开的 weapi 签名算法，随时可能因官方调整而失效
- 请遵守网易云音乐的用户协议，不要高频调用或用于商业用途

## 🙏 致谢

- [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi)：本地接口服务（MIT）
- [netease-playlist-organizer](https://github.com/S-Sophia-H/netease-playlist-organizer)：曲风分类词典与分组报告思路（MIT）
- [NeteasePlaylistClassifier](https://github.com/jrenc2002/NeteasePlaylistClassifier)：歌曲百科标签筛选的产品灵感
- [playlist-picker](https://github.com/JunbeiZhang/playlist-picker)：本地歌单筛选器的产品灵感

完整许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 📄 许可证

[MIT](LICENSE) © 2026 NeteasePlaylistStudio contributors
