# 安全策略

## 支持范围

| 版本 | 是否接收安全修复 |
|---|---|
| 1.2.x | ✅ |

## 报告漏洞

如果你发现了安全问题（例如：渲染进程可绕过白名单调用任意通道、任意文件读写、Cookie 泄漏到外部等），请**不要**在公开 Issue 中提交细节。

请通过本仓库的 **Security → Report a vulnerability**（GitHub 私密漏洞报告）提交，并尽量包含：

- 受影响的版本与操作系统
- 复现步骤或 PoC
- 可能的影响范围

我们会在 7 天内回复，并在修复后公开致谢。

## 安全设计要点

- `renderer/` 设置了严格 CSP，禁止外部脚本与网络直连（`connect-src 'none'`）。
- `contextIsolation: true`、`nodeIntegration: false`，仅通过 `preload.js` 暴露白名单 IPC 通道。
- 文件打开/导出路径限制在应用导出目录（`文档/NeteasePlaylistStudio`）内。
- 登录 Cookie 只保存在本机用户目录（`%APPDATA%/NeteasePlaylistStudio/studio-config.json`），不会写入日志或发送到第三方。
- 请勿把真实的 `studio-config.json`、Cookie 或导出的个人歌单提交到本仓库。