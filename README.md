# Codex · Command Code 额度

一个 **MiniMax Code（MCode）** 本地插件：在会话侧栏的「订阅额度」面板里，同时查看 **Codex（ChatGPT）** 与 **Command Code** 套餐的额度剩余、窗口重置时间、余额和计费周期用量。

![面板预览](docs/preview.png)

> 截图为效果预览，使用虚构的示例账号与数值。

## 功能

- **Codex（ChatGPT）**：读取本机 MCode 的 OpenAI Codex 登录（`codex-auth.json`），向 `chatgpt.com/backend-api/wham/usage` 查询 5 小时 / 每周限流窗口、Credits 与重置卡数量；失败时回退到本机 Codex CLI（`codex app-server`）。
- **Command Code**：使用 Command Code API Key 调用 `api.commandcode.ai` 的账单与用量接口，展示 5 小时、每周、月度额度窗口，以及充值余额、计费周期 Token / 请求数 / 花费。
- **同心双环**：每个窗口左侧是同心双环——内环为已用额度，环心直接显示 `● 已用` 与百分比；外环为蓝色，环旁蓝点标注「重置已过 xx%」。两环均从 12 点方向顺时针填充，内环超过外环说明额度消耗快于时间流逝。
- **剩余为主数字**：每个窗口右侧显示 `剩余 xx%`，底部显示 `重置于 …` 与 `x 后重置`。
- **`/ccusage` 命令**：一条命令汇总 Codex 与 Command Code 的剩余额度，并打开面板。
- **关闭后自动重开**：面板底部的「关闭面板后自动重新打开（保持侧栏常开）」开关默认开启，误关「订阅额度」标签页会立刻自动重开。想真正关闭时先关掉该开关；关闭后可用 `/ccusage` 或点击输入框上方的紧凑徽标重新打开。
- **可选紧凑徽标**：默认关闭；在面板底部打开后，输入框上方会出现 `额度 剩余 xx%` 的小按钮，点击即可打开/重新打开面板。
- 每 5 分钟自动刷新，倒计时每分钟更新。

## 安装

1. 将本仓库内容放到 MCode 数据目录下的插件目录，目录名用 `commandcode-usage`：
   - Windows：`%USERPROFILE%\.minimax\plugins\commandcode-usage\`
   - macOS / Linux：`~/.minimax/plugins/commandcode-usage/`

   `.minimax-plugin/plugin.json` 需要位于该目录根部，例如：

   ```text
   commandcode-usage/
     .minimax-plugin/plugin.json
     codex-usage-server.mjs
     codex-usage.mcp.json
     hooks/…
     icon.png
   ```

2. 在 MCode 的插件管理中确认「Codex · Command Code 额度」已被识别并启用（本地插件默认启用）。
3. 打开侧栏「订阅额度」面板，或输入 `/ccusage`。
4. 首次使用需要粘贴 **Command Code API Key**（`~/.commandcode/auth.json` 里的值，或环境变量 `COMMANDCODE_API_KEY`），点击「保存并读取」。

   Key 只保存在本机 MCode 插件存储中，仅用于向 `api.commandcode.ai` 查询额度。

**前提条件**

- 已在 MCode 中登录 OpenAI Codex（ChatGPT）账号（用于 Codex 额度）。
- 有效的 Command Code API Key（用于 Command Code 额度）。
- 本机有 Node.js（捆绑的本地 MCP 助手 `codex-usage-server.mjs` 需要 `node`；Codex CLI 回退需要已安装 `codex`）。

## 数据与隐私

- Command Code API Key 只保存在本机 MCode 的插件存储（`ctx.store`）中，不写入仓库、不随插件打包。
- Codex 令牌只读取本机 `codex-auth.json`，插件不会写入、刷新或上传它。
- 对外请求只有服务方自己的接口：`api.commandcode.ai`（Command Code）和 `chatgpt.com/backend-api/wham/usage`（Codex）；Codex 桥接助手作为本机后台进程（空闲 20 分钟自动退出）只监听 `127.0.0.1` 的 `17893–17900` 端口，供扩展面板读取。
- 无遥测、无统计数据收集。

## 目录结构

```text
.minimax-plugin/plugin.json   插件清单（名称、版本、入口声明）
codex-usage-server.mjs        捆绑的本地 MCP 助手：读取 Codex 额度，并保证本机回环 HTTP 桥守护进程常驻
codex-usage.mcp.json          MCP server 声明
hooks/register.tsx            面板 / 输入框徽标 / /ccusage 命令的渲染与刷新逻辑
hooks/register.test.tsx       单元与渲染测试
hooks/usage.ts                Command Code 接口响应解析与统计
hooks/codex.ts                Codex 快照解析
hooks/format.ts               百分比、时间、颜色等展示辅助
hooks/graphics.ts             双环 SVG 生成
hooks/state.ts                面板状态定义
hooks/hooks.json              模块入口声明
tsconfig.json                 TypeScript 配置（仅用于编辑器类型检查）
icon.png                      插件图标
docs/preview.png              README 预览图（示例数据）
```

## 开发与测试

在 MCode 中将该目录作为开发扩展加载后运行 `extension test`：12 项测试覆盖接口解析、面板渲染、双环 SVG、徽标、`/ccusage` 与「重试 Codex」的独立刷新。

面板里的「重试 Codex」只刷新 Codex，不影响 Command Code；底部的「刷新」才会同时刷新两者。Codex 桥接助手会在 MCode 首次连接插件后自动在后台常驻；若首次打开提示未启动，在会话里发送任意一条消息后再点「重试 Codex」即可。

## 免责声明

本项目为个人开发的非官方插件，与 Command Code、OpenAI、MiniMax 无隶属或背书关系；所调用的接口可能随服务方调整而变化，额度数据以服务方官方界面为准。
