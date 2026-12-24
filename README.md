# MCode 订阅额度

一个 **MiniMax Code（MCode）** 本地插件：在会话侧栏的「订阅额度」面板里，按 **Codex（ChatGPT）→ OpenDesign → OpenCode Go → Command Code** 的顺序，查看多个 AI 编程服务订阅套餐的额度剩余、窗口重置时间、余额与计费周期用量。每个供应商分组都可以折叠收起，并记住折叠状态。

![面板预览](docs/preview.png)

> 截图为效果预览，使用虚构的示例账号与数值（v0.4.0）。

## 功能

- **可折叠分组并记忆状态**：Codex、OpenDesign、OpenCode Go、Command Code 每个分组右上角都有「收起 / 展开」按钮；折叠后只保留标题与一行额度摘要。折叠状态保存在本机插件存储中，重新打开面板或重启 MCode 后仍然保持。
- **Codex（ChatGPT）**：读取本机 MCode 的 OpenAI Codex 登录（`codex-auth.json`），向 `chatgpt.com/backend-api/wham/usage` 查询 5 小时 / 每周限流窗口、Credits 与重置卡数量；失败时回退到本机 Codex CLI（`codex app-server`）。
- **OpenDesign**：使用 OpenDesign 官方设备授权（浏览器打开授权页确认授权码）连接账号，读取 Coding Plan 的 5 小时 / 每周（及月度，如有）额度窗口与 API 钱包余额，显示套餐名（Go / Go Plus / Go Pro / Go Max / Go Ultra 等）、已用 / 上限金额与重置时间。不读取、不改动 MCode 的模型 API Key。
- **OpenCode Go**：使用 OpenCode Go API Key 调用官方用量接口 `opencode.ai/zen/go/v1/usage`，展示滚动 5 小时、每周、月度三个额度窗口与重置时间；支持「已限流」标记与「Use balance（超额后使用工作区余额）」提示，并区分无效 Key（401）和未订阅 Go（403）。即使尚未订阅，也可以先配置好 Key；订阅后会自动显示额度。
- **Command Code**：使用 Command Code API Key 调用 `api.commandcode.ai` 的账单与用量接口，展示 5 小时、每周、月度额度窗口，以及充值余额、计费周期 Token / 请求数 / 花费。
- **同心双环**：每个窗口左侧是同心双环——内环为已用额度，环心直接显示 `● 已用` 与百分比；外环为蓝色，环旁蓝点标注「重置已过 xx%」。两环均从 12 点方向顺时针填充，内环超过外环说明额度消耗快于时间流逝。
- **剩余为主数字**：每个窗口右侧显示 `剩余 xx%`，底部显示 `重置于 …` 与 `x 后重置`。
- **`/ccusage` 命令**：一条命令按 Codex → OpenDesign → OpenCode Go → Command Code 汇总剩余额度，并打开面板。
- **关闭后自动重开**：面板底部的「关闭面板后自动重新打开（保持侧栏常开）」开关默认开启，误关「订阅额度」标签页会立刻自动重开。想真正关闭时先关掉该开关；关闭后可用 `/ccusage` 或点击输入框上方的紧凑徽标重新打开。
- **可选紧凑徽标**：默认关闭；在面板底部打开后，输入框上方会出现 `额度 剩余 xx%` 的小按钮（取四个来源各窗口中最紧张的一项），点击即可打开/重新打开面板。
- 每 5 分钟自动刷新，倒计时每分钟更新；OpenDesign 等待授权时每 3 秒轮询一次授权状态。

## 安装

> 仓库旧名为 `commandcode-usage`，现已重命名为 `mcode-quota`，旧链接会被 GitHub 自动重定向。插件的内部标识（`.minimax-plugin/plugin.json` 的 `name`）现已统一为 `mcode-quota`。由于 MCode 按插件标识隔离本地存储，从旧版 `commandcode-usage` 升级时需要重新填写 Command Code / OpenCode Go API Key，并重新连接 OpenDesign。

1. 将本仓库内容放到 MCode 数据目录下的插件目录，目录名用 `mcode-quota`：
   - Windows：`%USERPROFILE%\.minimax\plugins\mcode-quota\`
   - macOS / Linux：`~/.minimax/plugins/mcode-quota/`

   `.minimax-plugin/plugin.json` 需要位于该目录根部，例如：

   ```text
   mcode-quota/
     .minimax-plugin/plugin.json
     codex-usage-server.mjs
     codex-usage.mcp.json
     hooks/…
     icon.png
   ```

2. 在 MCode 的插件管理中确认「MCode 订阅额度」已被识别并启用（本地插件默认启用）。
3. 打开侧栏「订阅额度」面板，或输入 `/ccusage`。
4. **OpenDesign**：在面板里点「连接 OpenDesign」，浏览器打开授权页（`open-design.ai/cloud/cli/activate`）并核对授权码，确认后回到 MCode 点「我已完成授权」（等待授权时也会每 3 秒自动轮询）。授权成功后自动读取额度并保存登录凭据。
5. **OpenCode Go**：在 OpenCode Console 的 Go subscription 页面复制 API Key，粘贴到「OpenCode Go API Key」并点「保存并读取」。
6. **Command Code**：粘贴 **Command Code API Key**（`~/.commandcode/auth.json` 里的值，或环境变量 `COMMANDCODE_API_KEY`），点击「保存并读取」。

   所有 Key 只保存在本机 MCode 插件存储中，仅用于向对应服务方查询额度。

**前提条件**

- 已在 MCode 中登录 OpenAI Codex（ChatGPT）账号（用于 Codex 额度）。
- 拥有 OpenDesign 账号（Coding Plan 与/或 API 钱包；未订阅 Coding Plan 时仅显示 API 钱包余额）。
- 拥有 OpenCode Go 订阅（用于 OpenCode Go 额度；未订阅时配置 Key 后会提示没有 Go 订阅，不影响其他分组）。
- 有效的 Command Code API Key（用于 Command Code 额度）。
- 本机有 Node.js（捆绑的本地 MCP 助手 `codex-usage-server.mjs` 需要 `node`；Codex CLI 回退需要已安装 `codex`）。

> **为什么 OpenDesign 不用 MCode 里配置的 OpenDesign API Key？**
> OpenDesign 的普通 API Key（`amr-link.open-design.ai`）只能调用模型，不能查询订阅额度（查询额度接口用它会返回 401）。因此插件改用官方 CLI 设备授权流程获取控制台凭据（`controlKey`），与 OpenDesign 控制台看到的口径一致。
>
> **OpenCode Go 接口说明**：`GET https://opencode.ai/zen/go/v1/usage` 是 OpenCode 官方 CLI 使用的用量接口（2026-08-11 上线），返回 `usage.rolling / weekly / monthly` 三个窗口的已用百分比与重置时间。接口结构后续可能随 OpenCode 版本变化，若字段变化请反馈。

## 数据与隐私

- Command Code API Key、OpenCode Go API Key 与 OpenDesign 授权凭据（`controlKey`、待授权设备信息）只保存在本机 MCode 的插件存储（`ctx.store`）中，不写入仓库、不随插件打包；断开 OpenDesign 会清除本机保存的凭据与缓存快照。
- Codex 令牌只读取本机 `codex-auth.json`，插件不会写入、刷新或上传它。
- 对外请求只有服务方自己的接口：`api.commandcode.ai`（Command Code）、`chatgpt.com/backend-api/wham/usage`（Codex）、`amr-api.open-design.ai`（OpenDesign 设备授权与额度查询）、`opencode.ai`（OpenCode Go 用量查询）；OpenDesign 授权页链接指向 `open-design.ai`。Codex 桥接助手作为本机后台进程（空闲 20 分钟自动退出）只监听 `127.0.0.1` 的 `17893–17900` 端口，供扩展面板读取。
- 无遥测、无统计数据收集。

## 目录结构

```text
.minimax-plugin/plugin.json   插件清单（名称、版本、入口声明）
codex-usage-server.mjs        捆绑的本地 MCP 助手：读取 Codex 额度，并保证本机回环 HTTP 桥守护进程常驻
codex-usage.mcp.json          MCP server 声明
hooks/register.tsx            面板 / 输入框徽标 / /ccusage 命令的渲染、刷新与折叠逻辑
hooks/register.test.tsx       单元与渲染测试
hooks/usage.ts                Command Code 接口响应解析与统计
hooks/codex.ts                Codex 快照解析
hooks/opendesign.ts           OpenDesign 设备授权与额度响应解析
hooks/opencode.ts             OpenCode Go 用量响应解析
hooks/format.ts               百分比、时间、颜色等展示辅助
hooks/graphics.ts             双环 SVG 生成
hooks/state.ts                面板状态定义
hooks/hooks.json              模块入口声明
tsconfig.json                 TypeScript 配置（仅用于编辑器类型检查）
icon.png                      插件图标
docs/preview.png              README 预览图（示例数据）
LICENSE                       MIT 许可证
THIRD_PARTY_NOTICES.md        参考项目的版权与 MIT 许可证声明
```

## 开发与测试

在 MCode 中将该目录作为开发扩展加载后运行 `extension test`：18 项测试覆盖接口解析、面板渲染、双环 SVG、徽标、`/ccusage`、OpenDesign 设备授权、OpenCode Go 窗口 / 限流 / 错误提示、各供应商分组折叠与「重试 Codex」的独立刷新。

面板里的「重试 Codex」只刷新 Codex，「重试 OpenDesign」只刷新 OpenDesign，「重试 OpenCode」只刷新 OpenCode Go，Command Code 的「重试」只刷新 Command Code；底部的「刷新」才会同时刷新四者。Codex 桥接助手会在 MCode 首次连接插件后自动在后台常驻；若首次打开提示未启动，在会话里发送任意一条消息后再点「重试 Codex」即可。

## 致谢与参考

本项目在调研与实现过程中参考了以下 MIT 开源项目，版权归各自作者所有，许可证全文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)：

- [wjw1-Evan/dsh-provider-usage](https://github.com/wjw1-Evan/dsh-provider-usage)：DSH 的多供应商额度面板；本项目的整体设计思想（多供应商纵向分组、可折叠并记忆折叠状态、额度窗口与摘要呈现等）以及 OpenCode Go / Command Code 接口读取方式高度参考了该项目——即使具体代码为独立实现，设计上的借鉴也在此明确致谢。
- [TianzeLuo/dsh-commandcode-quota](https://github.com/TianzeLuo/dsh-commandcode-quota)：Command Code 套餐额度接口文档参考。

以上项目与本项目无隶属或背书关系。

## 许可证

本项目以 MIT 许可证开源，Copyright (c) 2026 Unstivl，详见 [LICENSE](LICENSE)。

## 免责声明

本项目为个人开发的非官方插件，与 Command Code、OpenDesign、OpenCode、OpenAI、MiniMax 无隶属或背书关系；所调用的接口可能随服务方调整而变化，额度数据以服务方官方界面为准。
