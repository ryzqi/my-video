---
name: workbench-ego
description: 仅在明确要求配置或检查创作者工作台的项目内 ego lite、核对浏览器能力或平台配方时使用。只读自检不启动浏览器；不接管账号，不自动发布，不替代生活视频生产入口。
---

# 工作台的 ego lite 入口

先确定项目根目录（本机 `G:/mmm`），只用其下的 `.tools/ego/Application/0.6.6.32/ego-browser.exe`。不使用全局 PATH，不跨项目查找账号或程序文件。

## 先区分三种结果

1. **文件可用**。在项目根运行 `pwsh -NoProfile -File scripts/workbench/prepare-ego.ps1 -CheckOnly`。该命令只核对本地程序、签名和配套指南，不探测登录。缺失时仅在用户要求配置且已安装对应正式版本的情况下，去掉 `-CheckOnly`，复用本机受信任的程序文件。版本或签名不符即停，不运行安装器、不升级、不改全局配置。详见[工作台手册](../../../docs/workbench.md)。
2. **连接可用**。不得由上一步推断。浏览器任务前，先读项目内 `.tools/ego/Application/0.6.6.32/ego-skills/ego-browser/SKILL.md`，用下方命令完整阅读对应版本指南；压缩上下文或版本变化后重新读取。遵循官方要求。若此前启动或连接失败，直接走配套 `references/mcp.md`；不得重试 CLI、代开浏览器或换工具绕过。当前客户端不在支持列表且没有所需 MCP 工具时，报告阻塞并停止浏览器操作。
3. **平台配方可用**。这与连接是两件事。先看[配方合同](../../../packages/ego-recipes/README.md)。本仓没有核验过的执行器，不能靠修改配置解锁雷达、填表、上传、定时发布或回采。可转用人工授权的原帖证据和 CSV。

```powershell
& 'G:/mmm/.tools/ego/Application/0.6.6.32/ego-browser.exe' skill
```

## 经授权的任务边界

- 一个目标一个 TaskSpace，沿用同一目标的空间。空间名不等于隔离账号；不迁移用户资料、Cookie、密钥。不接管用户已有页面。
- 遇到登录、验证码、二次验证或人工步骤，按官方指南 `await task.handOff()` 并停止本轮；用户接管时不要继续操作。任务完成后另起一轮 `await task.finish({ keep: [] })`。
- 只报告实际核对到的步骤。对外写入、发布、付费、系统安装和全局配置均须另获覆盖目标与影响的明确授权。表单可读不代表上传、发布或平台审核成功。
