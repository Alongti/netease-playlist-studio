# 安全策略

## 支持范围

| 版本 | 是否接收安全修复 |
|---|---|
| 1.5.x | ✅ |

## 报告漏洞

如果你发现了安全问题（例如：渲染进程可绕过白名单调用任意通道、任意文件读写、Cookie 泄漏到外部等），请**不要**在公开 Issue 中提交细节。

请通过本仓库的 **Security → Report a vulnerability**（GitHub 私密漏洞报告）提交，并尽量包含：

- 受影响的版本与操作系统
- 复现步骤或 PoC
- 可能的影响范围

我们会在 7 天内回复，并在修复后公开致谢。

## 安全设计要点

- `renderer/` 设置了严格 CSP，禁止外部脚本与网络直连（`connect-src 'none'`）；`media-src` 仅放行 `https: http: blob:`，用于内置播放器加载网易云歌曲音频流，不开放脚本或数据接口。
- 每日推荐的听歌记录、跳过原因，以及风格蒸馏设置与生成的长歌单只写入本机 `studio-config.json`（`daily`、`recommend`、`distill` 字段），不会上传；「退出登录」只清除 Cookie 与账号资料，如需清除听歌学习数据可删除该文件。
- `contextIsolation: true`、`nodeIntegration: false`，仅通过 `preload.js` 暴露白名单 IPC 通道。
- 文件打开/导出路径限制在应用导出目录（`文档/NeteasePlaylistStudio`）内。
- 登录 Cookie 只保存在本机用户目录（`%APPDATA%/NeteasePlaylistStudio/studio-config.json`），不会写入日志或发送到第三方。
- 应用内自动更新只访问本项目的 GitHub Releases（`releases/latest/download/latest.yml` 与新版安装包），不携带 Cookie 或听歌数据；不静默下载、不强制重启，下载与安装都由用户点击触发，安装包按 `latest.yml` 中的 sha512 校验，更新源仅支持 HTTPS（`STUDIO_UPDATE_URL` 只用于本地测试）。
- 请勿把真实的 `studio-config.json`、Cookie 或导出的个人歌单提交到本仓库。