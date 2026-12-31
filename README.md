# 多平台音乐工作台 · NeteasePlaylistStudio

> 从「网易云歌单工作台」升级而来的多平台音乐工作台：用户可自选平台登录（网易云音乐、本地音乐已接入；QQ 音乐 / 酷狗 / 酷我 / 汽水的登录与内容接口已预留），每个平台账号、内容与品牌配色相互独立，也支持统一或自定义配色方案；内置本地/在线统一播放器，支持音质切换、本地歌曲播放与同步歌词。原有的「风格蒸馏」长歌单、每日推荐听歌蒸馏、歌单解析重构、曲风标签筛选、智能衔接等工具全部保留。Windows 桌面应用，数据只在本机处理。

<p>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-4f6ef7" />
  <img alt="electron" src="https://img.shields.io/badge/Electron-45-2b2e3b" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-1d9d61" />
  <img alt="version" src="https://img.shields.io/badge/version-2.0.1-e0352b" />
</p>

## 功能

| 模块 | 说明 |
|---|---|
| **平台与外观** | 平台中心（网易云音乐 / 本地音乐 / QQ 音乐 / 酷狗 / 酷我 / 汽水）：点选「设为当前」切换工作区，账号、内容与配色互不影响；每个平台自带品牌配色，支持 **跟随平台 / 统一配色 / 自定义主色与强调色** 三种配色方案并本机持久化。|
| **音乐库 · 本地与在线播放** | 扫描本机音乐文件夹（MP3 / FLAC / WAV / M4A / AAC / OGG / OPUS / WMA / APE / AIFF，**以及网易云 `.ncm`、QQ 音乐 `.qmc0/.qmcflac/.mflac/.mgg/...`、酷狗 `.kgm/.kgma/.vpr`、酷我 `.kwm`、虾米 `.xm`、QQ TM `.tm0/.tm2/.tm3/.tm6` 等平台加密下载文件——内置解码，直接扫描、解密解析内嵌标题/歌手/专辑/封面/时长并边读边解密播放**），读取 ID3v2 / ID3v1 / FLAC / OGG / M4A / WAV 标签与内嵌封面、同名 `.lrc` 歌词；也可搜索网易云曲库在线试听；底部全局迷你播放器支持播放 / 暂停 / 上下首 / 进度跳转 / 音量、**四档音质切换**（标准 / 较高 / 极高 / 无损）与**同步歌词**（翻译对照、点击跳转）。|
| **账号与云同步（后续规划）** | 后续计划采用自有云服务器账号体系：用户可选择登录并将数据同步到云端，但不强制所有用户注册登录。当前界面暂不显示该入口（v2.0.1 起隐藏），`account:*` 预留接口保留，现阶段所有数据仅保存在本机。 |
| **风格蒸馏 · 长歌单（主页）** | 累计完成设定次数（3 / 5 / 7 / 10 次，默认 7 次）的每日推荐听歌蒸馏后，自动用沉淀下来的长期口味画像（最近播放 + 历史听完 / 听了一段 + 全部跳过原因）生成一份 30 / 50 / 80 首长歌单。候选来自风格锚点的相似歌曲、常听歌手热门、网易云每日推荐与私人 FM，排除已听过与上一份长歌单的曲目；打分 = 60% 风格契合 + 40% 来源相似 − 跳过原因降权。每再完成设定次数自动更新一次，也可手动重新蒸馏；保留最近 5 份历史并支持切换、一键存为网易云歌单。 |
| **每日推荐 · 听歌蒸馏** | 以账号最近播放为基准（不足时退回「我喜欢的音乐」），逐首匹配相似歌曲并融合网易云每日推荐与私人 FM，结合曲风 / 标签 / 语种 / BPM / 氛围画像，每天生成 20 首（同歌手最多 2 首、曲风限流）。应用内置播放器按真实收听时长把每首分为听完 / 听了一段 / 短听 / 跳过 / 无法播放；结束后汇总今日听歌，对跳过与短听的歌逐首询问「是因为这些因素不想听吗？」，可一键确认、改选通用原因或自行填写文字；确认过的原因（曲风、歌手、节奏快慢、氛围、吵闹 / 安静等）会降低同类候选权重。至少实际听过 1 首并点「结束并总结」即计 1 次有效蒸馏，累计到门槛会自动生成长歌单。 |
| **解析与重构** | 读取歌单（公开链接/ID，或登录后读「我喜欢的音乐」与私有歌单），标注语种、年代、可播放状态与重复项；按语种×年代 / 语种 / 年代 / 仅去重 分组，组内可按热度、年份、时长排序；输出 `report.md`、`analysis.csv`、`restructured_plan.json`，并可在网易云里按分组一键新建歌单。 |
| **曲风标签筛选** | 读取歌曲百科的曲风（songTag）、推荐标签（songBizTag）、语种、BPM 与发行年份，估算能量（0–100）、情绪明暗与氛围（热烈 / 力量 / 治愈 / 静谧）；支持关键词、曲风、语种、标签、氛围、BPM 范围、年份范围筛选，按歌手整批排除，按 BPM / 能量 / 年份 / 时长排序；复制结果、导出 CSV、用筛选结果直接新建歌单。 |
| **歌单筛选器** | 手动勾选想保留的曲目、按歌手整批屏蔽（可撤销）、全选/反选/搜索，输入名称即可创建新歌单并写入所选曲目。 |
| **智能衔接** | 为歌单求解「上一首自然流向下一首」的播放顺序：综合 BPM（支持半速 / 倍速对拍）、曲风、推荐标签、能量、情绪明暗、语种与年代 7 个维度计算相邻听感距离，多种衔接风格（平缓 / 渐进升温 / 逐步降温 / 波浪 / 循环 / BPM 递增递减 / 同曲风串联），逐处给出衔接度、等级与过渡建议，可导出报告或按此顺序新建歌单。 |
| **风格分组报告** | 将全部自建歌单（含「我喜欢的音乐」）合并去重，按曲风（流行·抒情 / 流行·动感 / 摇滚 / 民谣 / R&B / 电子 / 说唱 …）生成单文件 HTML 与 Markdown 核对报告。**只读，不写入账号。** |
| **接口工具** | 把内置接口服务做成随手可用的工具箱：搜索歌曲、查询歌曲详情 + 百科标签 + 能量氛围 + 歌词、歌手热门歌曲、排行榜浏览；结果可加入「候选篮」，再一键新建歌单或带到解析流程。 |
| **应用内自动更新** | 安装版启动后自动检查 GitHub Releases 最新版本（也可点击侧栏底部版本号手动检查）；发现新版本时顶栏出现更新胶囊并展示更新说明，由你点击后后台下载并实时显示进度与速度，下载完成一键重启并安装，保留本机登录与听歌学习数据。开发模式与测试模式不启用。 |

## 下载与安装

到 [Releases](../../releases) 下载：

- `NeteasePlaylistStudio-Setup-2.0.1.exe` —— 安装版（可选安装目录、创建桌面与开始菜单快捷方式，支持应用内自动更新）
- `NeteasePlaylistStudio-2.0.1-win-x64.zip` —— 免安装版（解压到单独的文件夹后运行其中的 `NeteasePlaylistStudio.exe`，可放 U 盘）

当前仅提供 Windows x64 版本，暂无移动端 App。

## 使用方式

1. 首次打开点击右上角 **扫码登录**，用手机《网易云音乐》App 扫码（登录凭证只保存在本机用户目录，不会上传）。
2. 想直接分析公开歌单，可以跳过登录，直接粘贴歌单链接或 ID（例如 `https://music.163.com/playlist?id=3778678` 或 `3778678`）。
3. 各个功能页各司其职，输出文件统一保存在 `文档/NeteasePlaylistStudio/` 下，可在结果区「打开输出文件夹」直接查看。
   - 「平台与外观」：查看全部平台账号状态（网易云 / 本地已接入，QQ 音乐 / 酷狗 / 酷我 / 汽水接口预留），点「设为当前」切换平台；在下方选择「跟随平台 / 统一配色 / 自定义」配色方案，主色与强调色可实时预览。顶部平台徽标显示当前平台与品牌色。
   - 「音乐库」：点「添加文件夹」选择本机音乐目录并自动扫描（标签、封面、同名 `.lrc` 歌词；各平台加密下载文件也会被识别——网易云 `.ncm`、QQ 音乐 `.qmc0/.qmcflac/.mflac/.mgg` 等、酷狗 `.kgm/.kgma/.vpr`、酷我 `.kwm`、虾米 `.xm`、QQ TM `.tm0/.tm2/.tm3/.tm6`——扫描时在内存中解密读取内嵌标题 / 歌手 / 专辑 / 封面 / 时长，列表标签显示 `NCM·FLAC`、`MFLAC→FLAC`、`KWM→FLAC` 等，播放时内置解码器实时解密，不会生成额外的解密文件）；在下方搜索网易云歌曲在线试听；点击任意歌曲后用底部播放器控制播放，右侧歌词面板同步高亮，音质下拉可切换 标准 / 较高 / 极高 / 无损（本地歌曲为源文件，或 `NCM 解码 · FLAC`、`QMC 解码 · MP3` 等解码输出）。
   - 「风格蒸馏」是默认主页，显示当前累计有效蒸馏次数、达标门槛与长歌单长度（可选 3 / 5 / 7 / 10 次与 30 / 50 / 80 首，默认 7 次、50 首）。达到门槛后会在每日推荐总结完成时自动在后台蒸馏一份长歌单（带进度条），之后每再满设定次数自动更新一次；已达标时也可点「重新蒸馏 / 再蒸馏一份」手动生成（会排除上一份长歌单的歌曲，旧长歌单保留在历史里最多 5 份，可点击切换查看）。列表里每首标注推荐理由与匹配度，点「存为网易云歌单」即可把长歌单写回成新歌单。
   - 「每日推荐」需要先登录：首次进入会自动读取最近播放并生成当天 20 首（约 5–30 秒，页面有进度提示）；点列表任意一首即可用内置播放器试听，播放 / 暂停 / 上一首 / 下一首 / 拖动进度条都会真实计时。听到一半切歌记为「短听」，几乎没听就切记为「跳过」，自然播完或听满 75% 记为「听完」。点「结束并总结」或播完最后一首后，页面会汇总今日听歌，并对每首跳过 / 短听的歌问「是因为这些因素不想听吗？」——可点「是，就这些」、点「不是，我来选原因」勾选通用原因并填写备注。至少实际听过 1 首并点「结束并总结」计 1 次有效蒸馏；反馈只保存在本机，会立即影响之后「换一批」、「风格蒸馏」长歌单与下一天的推荐；「换一批」不会重复当天已经推荐过的歌，「存为网易云歌单」可把当日 20 首写回成新歌单。
   - 「智能衔接」会把排序结果与过渡建议写入 `衔接排序/<时间戳>/`（`sequence_report.md`、`sequence.csv`、`sequence_plan.json`），点「按此顺序新建歌单」即可写回成新歌单。
   - 「接口工具」使用应用内置的本地接口服务（`127.0.0.1` 动态端口），不依赖外部服务；查询结果可加入「候选篮」再统一建歌单。
   - 「检查更新」：点击侧栏底部版本号（v2.0.1）可手动检查新版本；发现新版本后顶栏右上角会出现更新胶囊，点击可查看更新内容并下载（显示进度与速度），下载完成后点「立即重启并安装」即可完成更新。安装版启动约 4 秒后也会自动检查一次，之后每 6 小时检查一次；开发模式与打包冒烟模式不检查更新。免安装 zip 版和开发模式不启用自动更新。

> **安全提示**：所有写回操作只会 **新建** 歌单并追加歌曲，不会修改或删除你的原歌单。批量新建/加歌存在一定的账号风控风险，请自行决定使用频率。

## 从源码开发

环境要求：Windows 10/11、Node.js ≥ 22、Python ≥ 3.9（仅构建本地核心 / 生成应用图标时需要）。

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

### 构建安装包

```powershell
python -m pip install pyinstaller pillow
$env:PYTHON = "python"          # 或本机 python.exe 的完整路径
npm run dist                     # 生成图标 → 构建 python/dist/studio-core.exe → 打包 nsis 安装包与 zip
```

产物位于 `dist/`：

- `NeteasePlaylistStudio-Setup-<version>.exe`
- `NeteasePlaylistStudio-<version>-win-x64.zip`

## 项目结构

```
electron/            Electron 主进程
  main.js              应用入口、窗口、生命周期
  api-server.js        进程内启动本地 NeteaseCloudMusicApi（仅监听 127.0.0.1）
  ipc.js                IPC 处理器（登录、歌单、标签、智能衔接、每日推荐、风格蒸馏长歌单、接口工具、新建歌单、导出、打开目录）
  updater.js            应用内自动更新控制器（electron-updater，检查 / 下载 / 重启安装）
  platforms.js          多平台注册表与主题规则（平台元数据 / 品牌配色 / 配色方案规范化）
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
tests/                 Node 与 Python 单元测试（util / sequence / recommend / updater / platforms / ncm / qmc / other-decoders / decoders / python core）
docs/                  架构、隐私说明与截图
```

更多设计说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 隐私

- 所有请求都由本机主进程发出，不经过任何第三方服务器；本地接口只监听 `127.0.0.1`。
- 安装版检查与下载更新时只访问本项目的 GitHub Releases 页面（获取 `latest.yml` 清单与新版本安装包），不会附带 Cookie 或本机听歌数据。
- 登录 Cookie 存储在应用的本机用户数据目录（`%APPDATA%/NeteasePlaylistStudio/studio-config.json` 的 `platforms.sessions` 中，每个平台独立一份），每日推荐、每首歌的听歌 / 跳过反馈以及风格蒸馏设置与历史长歌单（`daily`、`recommend`、`distill` 字段）、配色方案（`theme`）与本地曲库索引（`local`，只保存文件路径与标签，不复制音频）也保存在同一文件中；本地内嵌封面缓存在 `%APPDATA%/NeteasePlaylistStudio/local-covers/`。各平台加密下载文件（`.ncm`、QMC、KGM、KWM、XM、TM）只在扫描读取标签与播放时于内存流中实时解密，不会把解密后的音频写入磁盘。试听时页面内的 `<audio>` 直接向网易云音频 CDN 或本地 `studio-local://` 协议拉取音频流，不附带 Cookie。卸载时可自行删除。
- 详见 [docs/PRIVACY.md](docs/PRIVACY.md)。

## 免责声明

- 本项目与网易云音乐官方无关，仅供个人学习与整理自己的歌单使用。
- 接口来自公开的 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 及公开的 weapi 签名算法，随时可能因官方调整而失效。
- 请遵守网易云音乐的用户协议，不要高频调用或用于商业用途。

## 致谢

- [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) —— 本地接口服务（MIT）
- [netease-playlist-organizer](https://github.com/S-Sophia-H/netease-playlist-organizer) —— 曲风分类词典与分组报告思路（MIT）
- [NeteasePlaylistClassifier](https://github.com/jrenc2002/NeteasePlaylistClassifier) —— 歌曲百科标签筛选的产品灵感
- [playlist-picker](https://github.com/JunbeiZhang/playlist-picker) —— 本地歌单筛选器的产品灵感

完整许可信息见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可证

[MIT](LICENSE) © 2026 NeteasePlaylistStudio contributors