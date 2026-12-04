# handover-kit

**换会话不丢上下文。** 给任意 Agent 用的会话交接工具包：一个 12 段的 Markdown 交接、一份机器可读的状态、一个 CLI、一个 MCP 服务器，以及给 Claude Code / Codex / Gemini CLI / Cursor / Qoder / WorkBuddy / DSH 的接入文件。

零依赖，Node ≥ 20。

```bash
npx -y handover-kit init --agent claude-code
npx -y handover-kit execute --next "接着实现 src/net.js 的重试逻辑"
# 把 .handover/seed.md 作为新会话的第一条消息发过去
```

离线发布包（zip）里带安装脚本，Agent 也能照着装：

```bash
bash install.sh --local --dir . --agent claude
```

## 为什么需要它

上下文快满时，直接开新会话的代价是：新会话不知道刚才在干什么、做到哪一步、为什么这么决策，于是重读代码、重复已完成的工作，甚至推翻已确认的结论。

现有做法各有缺口：

- Agent 自带的压缩，压完还在同一个会话里，目标偏移和错误会一路继承。
- 手写交接，格式随意，新会话不知道该信哪一段，也没法机器校验。
- 只在单一 Agent 里可用的插件，换个客户端就没了。

`handover-kit` 把交接变成**协议**：固定的 12 段、必填的「最近任务内容 / 完成程度」、状态机、密钥扫描、归档，并且同时提供 CLI 和 MCP，让 Claude、Codex、Gemini、Cursor、Qoder、WorkBuddy、DSH 用同一套文件接续。

## 它产出什么

```
.handover/
├── journal.md      # 12 段交接，给人和模型读
├── state.json      # 机器可读，工具和 CI 的真相来源
├── seed.md         # 新会话的第一条消息（embed 全文 / reference 指针）
├── config.json     # 阈值、语言、归档上限
├── archive/        # 每次交接的只读副本
└── skills/handover/SKILL.md   # 可选：可移植技能
```

`journal.md` 永远从 `state.json` 渲染，两者不会各说各话。手写的 Markdown 也能导入（`execute --journal file.md`），下次渲染时以 state 为准。

## 12 个章节

| # | 章节 | # | 章节 |
|---|---|---|---|
| 1 | 项目目标 | 7 | 活跃模块 |
| 2 | 最终目标 | 8 | 关键决策 |
| 3 | 已完成阶段 | 9 | 后续计划 |
| 4 | **最近任务内容**（必填） | 10 | 合规准则 |
| 5 | **最近任务完成程度**（必填） | 11 | 验收标准 |
| 6 | 当前进度 | 12 | 风险预警 |

为什么 4、5 必填：新会话缺的不是「项目是什么」，而是「刚才在做什么、做到哪一步」。少了这两段，它只能重读或重做。

完整规范（JSON Schema、状态机、版本兼容）：[docs/SPEC.md](docs/SPEC.md)。

## 命令

| 命令 | 作用 |
|---|---|
| `init` | 创建 `.handover/`，可指定 `--agent`、`--lang` |
| `status` | 占比、状态、年龄、最近任务、下一步；`--json` 给机器读 |
| `plan` | 列出交接前还缺什么，每条都带修复命令 |
| `execute` | 写 journal + state + seed + 归档 |
| `show` | 打印交接全文，或 `--section 4` 看单节 |
| `audit` | 校验规范、扫描密钥与隐私路径；有错退出码 1 |
| `export` | 给某个 Agent 写规则文件 / MCP 配置 |
| `resume` / `done` | 新会话接手 / 工作完成，切换状态 |
| `mcp` | 启动 MCP stdio 服务器 |
| `hook` | Claude Code 的 SessionStart / PreCompact 钩子入口 |

常用参数：`--dir`、`--json`、`--lang zh|en`、`--ratio 0.62`、`--threshold 0.5`、`--dry-run`、`--force`。

### 典型流程

```bash
# 1. 初始化（会生成待填模板）
handover-kit init --agent claude-code --lang zh

# 2. 填不了的地方它不会假装通过
handover-kit plan
#   还差 2 项：
#     - latestTask.summary：required — the new session must know what you were doing
#     - latestTask.completion：required — say what is verified and what is left

# 3. 用 JSON patch 写入内容并交接
handover-kit execute --from handover-patch.json \
  --next "先跑 npm test，再补 docs/INTEGRATIONS.md 的 Cursor 一节" \
  --ratio 0.63

# 4. 新会话：发送 .handover/seed.md；接手后
handover-kit resume
```

`--from` 的 patch 只需要写变化的字段：

```json
{
  "latestTask": {
    "summary": "实现 MCP stdio 握手",
    "completion": "initialize/tools/list 已过测，tools/call 报错待修",
    "verified": ["node --test test/mcp.test.js"],
    "pending": ["修 tools/call 参数校验"]
  },
  "nextSteps": [{ "id": "s1", "action": "修 tools/call", "files": ["src/mcp/server.js"] }]
}
```

## 接入各 Agent

```bash
npx -y handover-kit export --target claude    # CLAUDE.md + .mcp.json + hooks + skill
npx -y handover-kit export --target gemini    # GEMINI.md + .gemini/settings.json
npx -y handover-kit export --target codex     # AGENTS.md + 打印 config.toml 片段
npx -y handover-kit export --target cursor    # .cursor/rules + .cursor/mcp.json
npx -y handover-kit export --target qoder     # .qoder/rules + .qoder/mcp.json（实验）
npx -y handover-kit export --target agents    # AGENTS.md
```

导出是幂等的：只改自己 `<!-- handover-kit:begin/end -->` 之间的内容，合并 JSON 时保留你已有的 MCP 服务器和 hooks；同名 `handover` 服务器已存在且不属于本工具时，报 `conflict` 而不是覆盖。

逐个客户端的步骤、已验证/待验证状态见 [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)。**没有实测过的接入都标了 unverified**，不要当成承诺。

## MCP

```json
{
  "mcpServers": {
    "handover": { "command": "npx", "args": ["-y", "handover-kit", "mcp"] }
  }
}
```

工具：`handover_status`、`handover_plan`、`handover_execute`、`handover_read`；资源：`handover://journal`、`handover://state`。

MCP 服务器**不会替你新建会话**——它不知道你用的是哪个客户端。`handover_execute` 写完文件后返回 `seed` 全文和路径，由当前客户端开新会话并发送。

服务器默认以进程工作目录为项目根。客户端不保证在项目根启动时，在配置里加 `"cwd"`。

自检：

```bash
node bin/handover-kit.js mcp --dir . --selftest
```

## 自动触发

- **Claude Code**：`export --target claude` 装上 `SessionStart`（注入上次交接的最近任务和下一步）与 `PreCompact`（journal 过期时提示先交接）。两个钩子都不会阻塞压缩。
- **其他 Agent**：`AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 里的规则会告诉模型在占比 ≥ 50%、降智或目标偏移时主动交接。规则是否被遵守取决于客户端，不保证。

真正的阈值检测需要宿主提供用量数据（DSH 的插件就是这么做的：`tokenMeter.contextPressure`）。跨客户端的 CLI 拿不到，所以用 `--ratio` 显式传入，或依赖客户端自己的提醒。

## 设计取舍

- **state 是真相，Markdown 是渲染**：一份数据，两个视图，不会漂移。
- **零依赖**：`npx` 即用，不因为一个依赖树在客户端的 Node 版本上炸掉。
- **MCP + CLI 双形态**：MCP 给支持协议的客户端，CLI 给只能跑 shell 的 Agent 和 CI。
- **不新建会话**：跨客户端没有统一 API，硬做只能支持一家；交给客户端自己开新会话更可靠。
- **交接默认沿用原模型**：换模型是用户的决定，不是交接的副作用。

## 开发

```bash
npm test        # node:test，28 个用例
npm run check   # 语法检查
npm run smoke   # 用真实子进程跑 MCP 握手
npm run demo    # 在 examples/demo 上跑一遍
```

## 安全

- `execute` 和 `audit` 会拒绝 API key、JWT、私钥、`password=…` 这类值写入 journal。
- `audit` 额外提示本机绝对路径、手机号、个人邮箱。
- 默认不联网、不上传、不读环境变量里的密钥。
- 详见 [docs/SECURITY.md](docs/SECURITY.md)。

## 已知限制

1. 各客户端接入状态见表格；除 GitHub 上的配置格式外，本项目没有在真实客户端里逐一实测。
2. MCP 服务器用进程工作目录当项目根；客户端不在项目根启动时需要手动配 `cwd`。
3. 自动交接的「降智判断」是提示词层面的，不是模型内部指标。
4. `journal.md` 适合进 git；`seed.md` 默认被 `.handover/.gitignore` 忽略。

## License

MIT。
