# handover-suite

**换会话不丢上下文。** 一个仓库、两套互补的交接实现：一套 DSH 宿主插件，能替你开好下一个会话；一套协议级的 kit，把交接写到磁盘上，任何 Agent 都能接着用。

[![CI](https://github.com/SethMaple/handover-suite/actions/workflows/ci.yml/badge.svg)](https://github.com/SethMaple/handover-suite/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org)
[![Runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](#哪些验证过哪些没有)

[English](README.md)

---

## 包里有两套东西

|  | **宿主版**（`host/`） | **跨 Agent 版**（`kit/`） |
|---|---|---|
| 核心能力 | 交接调度：读上下文占比、开新会话、注入交接 MD | 交接协议：`.handover/` 里一份 12 段 MD + 机器可读 state |
| 能读上下文占比 | 能，直接读宿主 | 不能，要手动传 `--ratio` |
| 能自己开新会话 | 能（`auto` 直接开；`draft` 暂存，等你在目标文件夹里新建） | 不能，只落盘 `seed.md`，由人开新会话 |
| 适用客户端 | DSH（手机 App / Windows / macOS 桌面 / CLI） | Claude Code、Codex、Gemini CLI、Cursor、Qoder、WorkBuddy、DSH（走 MCP） |
| 运行时依赖 | 无（插件只 import `node:*`） | Node ≥ 20，零 npm 依赖 |
| 形态 | 技能 `SKILL.md` + Cordis 插件 | CLI + MCP stdio server + 规则文件导出 |

两套是**互补**的，不是重复的：宿主版拿得到「上下文用了多少」，kit 拿得到「跨客户端的可提交文件」。各自的短板正好是对方的长处。

## 快速开始

```bash
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite

bash verify.sh        # 先检查，不写任何文件
bash install.sh       # 两套都装
```

Windows（PowerShell 5.1 或 7）：

```powershell
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite

powershell -ExecutionPolicy Bypass -File .\verify.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

装完**完全退出 DSH**（桌面版含托盘进程）再打开。新会话里问一句：「调用 handover_status 看看上下文占用」——能看到 token 占比才算宿主版生效。

## 只装一套

| 你的情况 | 命令 |
|---|---|
| 只在 DSH 里用（手机 / 桌面） | `bash install.sh --host` / `.\install.ps1 -Target host` |
| 还要在 Claude Code / Cursor 等里接续 | `bash install.sh --kit` / `.\install.ps1 -Target kit` |
| 不确定，或两边都要 | `bash install.sh`（默认两套都装） |

kit 从 `kit/source` 安装：如果旁边有 `handover-kit-*.tgz` 发布资产就直接用，没有就由安装脚本自己 `npm pack`。全程不需要联网。

## 一次交接是怎么走的

![交接流程：先看上下文占比，写了 journal 与 state，下一个会话带着「核心要求高于后续计划」的约束开始](docs/assets/flow.svg)

1. **触发**：`handover_status` 报当前上下文占比；到阈值（默认 0.5）就建议交接，而不是等上下文被截断。
2. **交接**：`handover_execute` 写出 12 段交接 MD 与 `.handover/state.json`，然后按模式走——`auto` 直接开新会话，`draft` 只暂存交接。
3. **接续**：新会话收到交接内容，并附带一条规则：**核心要求与合规准则优先于后续计划**。

两种模式的逐项对照见 [docs/MODES.zh-CN.md](docs/MODES.zh-CN.md)。一句话版本：`auto` 少一步，但进不了手机 App 的文件夹分组；`draft` 多一条消息，抽屉分组不丢。

## kit 30 秒上手

![真实运行的一次 handover-kit：init、带 journal 的 execute，然后 status](docs/assets/terminal-demo.svg)

```bash
cd kit/source && npm pack           # 然后：npm install -g handover-kit-*.tgz
handover-kit init --dir . --agent claude
handover-kit execute --dir . --journal handover.md --next "先跑测试，再更新 changelog"
handover-kit status --dir .
```

## 一键自检

```bash
bash verify.sh --full                                        # Linux / macOS / Git Bash
powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full   # Windows
```

检查仓库结构、版本一致性、仓库卫生、校验和清单、两套能力的实际行为；加 `--full` 再跑全部单元测试。**通过项数随环境变化**——没装 DSH、没有 npm 的机器会多几项「跳过」而不是通过，脚本会打印真实计数，不再写死一个总数。

## 哪些验证过，哪些没有

「在我机器上能跑」不是兼容性声明，所以照实列：

| 范围 | 状态 |
|---|---|
| 宿主插件单元测试 | 10 个用例，CI 每个平台都跑 |
| kit 单元测试 | 28 个用例，CI 每个平台都跑 |
| 仓库测试（许可、版本、文档、校验和） | CI 每个平台都跑 |
| Linux / macOS 安装 + 自检 | CI 在 `ubuntu-latest`、`macos-latest` 上跑 |
| Windows 安装 + 自检 | CI 在 `windows-latest` 上跑；`install.ps1` / `verify.ps1` 在 1.1.0 首次于真实 Windows 上实测 |
| DSH 手机 App（`mode: draft`） | 作者本人在用；CI 不覆盖 |
| Claude Code、Codex、Gemini CLI、Cursor、Qoder、WorkBuddy | MCP / 规则文件导出有测试；**真实客户端不是每个都验证过**——逐客户端状态见 [kit/source/docs/INTEGRATIONS.md](kit/source/docs/INTEGRATIONS.md)，没实测的行一律标了 `unverified` |

## 目录结构

```
handover-suite/
├── host/                        宿主版
│   ├── plugin/handover/index.js Cordis 插件（handover_status / handover_execute）
│   └── skills/handover/SKILL.md DSH 技能
├── kit/source/                  handover-kit 的 npm 包
│   ├── bin/ src/ test/ schema/  CLI、核心逻辑、测试、state schema
│   └── docs/                    kit 的规范、接入、威胁模型
├── docs/                        套件文档（安装、模式、发布、配图）
├── scripts/                     patch-ctl、check-version、checksums
├── tests/                       宿主插件测试 + 仓库卫生测试
├── install.sh   install.ps1     装宿主版和/或 kit（离线）
├── uninstall.sh uninstall.ps1   只删本仓库装进去的东西
├── verify.sh    verify.ps1      自检，加 `--full` 跑测试
├── CHECKSUMS.txt                全部文件的 SHA-256
├── LICENSE  NOTICE              MIT，以及范围与来源说明
└── .github/                     CI、issue 表单、PR 模板
```

## 文档

| 文档 | 内容 |
|---|---|
| [docs/README.md](docs/README.md) | 文档索引，以及「同一份文档只存一处」的规则 |
| [docs/INSTALL.zh-CN.md](docs/INSTALL.zh-CN.md) | 分平台安装细节、手机上切换 `auto`/`draft` |
| [docs/AGENT-INSTALL.md](docs/AGENT-INSTALL.md) | 同一套步骤写给 AI Agent 看，附禁止事项 |
| [docs/MODES.zh-CN.md](docs/MODES.zh-CN.md) | `auto` vs `draft` 的逐项对照与选择建议 |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | 发布流程：升版本、校验和、打 tag、发 npm |
| [kit/source/docs/SPEC.md](kit/source/docs/SPEC.md) | 交接格式、state schema、状态机 |
| [kit/source/docs/INTEGRATIONS.md](kit/source/docs/INTEGRATIONS.md) | 逐客户端接入步骤，标注已验证/未验证 |
| [kit/source/docs/SECURITY.md](kit/source/docs/SECURITY.md) | 威胁模型：交接里的密钥、MCP、hooks、提示注入 |
| [CHANGELOG.md](CHANGELOG.md) | 每个版本改了什么 |

## 参与与安全

- [CONTRIBUTING.md](CONTRIBUTING.md)：要跑哪些检查、文档规则、单一版本号政策、发布步骤。
- [SECURITY.md](SECURITY.md)：私下报告渠道、范围、以及明确不在范围内的东西。
- 零运行时依赖、测试不联网——这两条靠评审保证，不靠工具强制。

## 许可

MIT，见 [LICENSE](LICENSE)。[NOTICE](NOTICE) 写清了授权范围、本项目是独立社区项目（不属于 DSH、也未获其背书），以及没有打包任何第三方运行时代码。

## 版本

`1.1.0`——套件与 kit 共用一个版本号，`VERSION` 是唯一真源，版本不一致 CI 会失败。变更见 [CHANGELOG.md](CHANGELOG.md)。
