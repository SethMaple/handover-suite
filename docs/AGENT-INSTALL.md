# 给 AI Agent 的安装说明

你可以照这份文档在一台机器上装好 `handover-suite`。装之前先读「禁止事项」。

## 先判断要装哪套

| 这台机器上有什么 | 装什么 |
|---|---|
| DSH（手机 App / 桌面版 / CLI） | 宿主版 `--host`（必装） |
| Claude Code / Codex / Cursor / Gemini CLI | 另加 kit `--kit` |
| 两者都有 | 默认 `--all` |

不确定就 `--all`，两套不会互相破坏。

## 环境要求

- `node` ≥ 20（kit 必需；只装宿主版时可以没有，脚本会退回文本方式）
- `npm`（只有装 kit 时需要）
- `$DSH_HOME` 默认 `~/.dsh`（Windows `%USERPROFILE%\.dsh`），一般不用改
- `git`（用仓库方式装时需要；也可以让用户给你一个解压好的目录）

## 安装（三步）

```bash
# 1. 拿到代码：克隆，或者解压发布页的 handover-suite-<版本>.zip
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite

# 2. 先自检，确认包没坏（不会写任何文件）
bash verify.sh

# 3. 安装
bash install.sh              # 或 --host / --kit；Windows 用 install.ps1
```

Windows：

```powershell
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite
powershell -ExecutionPolicy Bypass -File .\verify.ps1
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

kit 没有预构建的 tgz 时由安装脚本自己 `npm pack`，离线可完成；不需要你手动下载。

## 装完必须做的验证

1. **宿主版**：确认 `$DSH_HOME/handover/index.js` 存在，且 `$DSH_HOME/cordis.patch.yml` 里有 `id: handover`。然后请用户**完全退出并重开** DSH——你不能代替用户重启客户端。
2. **kit**：`handover-kit --help` 能跑；在项目里 `handover-kit init --dir <项目> --agent <agent>` 能生成 `.handover/`。
3. 想更彻底，让用户跑 `bash verify.sh --full`，把输出贴给你；失败项会指出具体缺口。

## 禁止事项

- 不要用 `sudo`；不要装到系统目录。
- 不要改别人的插件条目，不要动 `cordis.patch.yml` 里 `id: handover` 以外的内容。
- 不要覆盖已有注册：脚本发现 `id: handover` 已存在会跳过；要替换必须由用户明确同意后加 `--force`。
- 不要自动重启客户端的进程，也不要杀进程，交给用户。
- 不要删用户项目里的 `.handover/` 目录。
- 配置文件写 UTF-8 **无 BOM**，路径一律正斜杠。
- 装完不要把 `$DSH_HOME` 里的凭据、token、会话内容读出来或贴到任何地方。
- 不要把仓库里的 `LICENSE` / `NOTICE` 删掉或改写后再分发。

## 出问题怎么办

| 症状 | 处理 |
|---|---|
| `校验和不匹配` | 包传输损坏，重新 clone / 解压，别强行装 |
| `找不到 node` 且要装 kit | 先让用户装 Node ≥ 20，或只装 `--host` |
| `npm pack 失败` | 确认 `kit/source/package.json` 存在、npm 能写临时目录；否则改用 `--kit-local --dir <项目>` |
| 新会话没有 `handover_status` | 检查注册指向的文件是否真实存在；请用户完全重启客户端 |
| `patch 文件结构检查有问题` | 打开 `$DSH_HOME/cordis.patch.yml`，从最近的 `.bak-*` 备份恢复，再重试 |
| npm 全局安装失败 | 改用 `--kit-local --dir <项目>` |
| 交接了但新会话没进 App 的文件夹 | 当前是 `mode: auto`；改用 `draft` |

更多细节见 [INSTALL.zh-CN.md](INSTALL.zh-CN.md)；两种模式的取舍见 [MODES.zh-CN.md](MODES.zh-CN.md)。
