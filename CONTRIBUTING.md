# 贡献指南

感谢你愿意改进「网易云歌单工作台」！请先阅读以下约定，能让你的 PR 更快被合并。

## 开发流程

1. Fork 并克隆仓库，创建分支：`git checkout -b feat/your-feature`。
2. 安装依赖：`npm install`（国内网络可参考 README 的镜像说明）。
3. 提交前请确认：
   - `npm test` 通过（Node 单元测试）
   - `python -m unittest discover -s tests -p "test_*.py"` 通过（Python 核心测试）
   - 如果修改了 Electron 主进程，请用 `npm start` 手动走一遍受影响的功能
4. 提交 PR，并描述：改动内容、测试方式、是否影响用户数据。

## 代码约定

- 渲染进程 `renderer/` 不直接发起网络请求、不引入第三方脚本；所有外部访问走 `window.studio.invoke` 白名单通道。
- `electron/preload.js` 的通道白名单、`ipc.js` 的参数校验和路径限制（`assertInsideOutputs`）请勿随意放宽。
- 任何写回网易云的操作只允许「新建歌单 / 追加歌曲」，禁止加入修改或删除用户原歌单的能力。
- 不要在日志、错误信息或界面中输出完整 Cookie / 登录凭证。
- 涉及曲风词典的调整请说明依据，并保持 `python/references/classify.py` 的 MIT 许可头/声明与 `THIRD_PARTY_NOTICES.md` 同步。

## 提交信息

建议使用 Conventional Commits：`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:`，例如：

```
feat(classify): 支持按 BPM 区间筛选
fix(weapi): 增加加歌失败重试与错误提示
```

## 安全问题

发现安全漏洞请不要公开提 Issue，按 [SECURITY.md](SECURITY.md) 的方式私下联系维护者。

## 行为准则

参与本项目即表示你同意遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。