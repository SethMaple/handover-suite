# 安装细节（手机 / Windows / macOS / Linux）

安装脚本做的四件事，知道了就不容易踩坑：

1. `host/` 里两个文件复制到 `$DSH_HOME`（技能目录 + 插件目录）
2. 在 `cordis.patch.yml` 注册 `id: handover`
3. 在 `kit/source` 里 `npm pack` 出 `handover-kit-<版本>.tgz`，交给 npm 安装（若旁边已有发布资产里的 tgz，直接用那个）
4. （可选）用 `--agent` 给某个项目初始化 `.handover/`

`$DSH_HOME` 默认值：Linux / macOS / 手机 = `~/.dsh`，Windows = `%USERPROFILE%\.dsh`。

---

## 手机（Android，DSH App 内置 Ubuntu）

```bash
# 克隆，或者解压发布页的 handover-suite-<版本>.zip
git clone https://github.com/SethMaple/handover-suite.git ~/handover-suite
cd ~/handover-suite
bash install.sh
```

注意：

- 手机上 DSH App 往往**已经内置** handover 工具。脚本检测到 `id: handover` 已有注册就只复制文件、跳过注册，不会重复插一个插件。
- 装完要**完全杀掉 App 再打开**（不是只关会话），插件才会重新加载。
- npm 全局安装需要写 `/usr/local`，proot 环境里默认就是 root，不需要 sudo。

### 手机：切换 auto / draft

两种模式的代价与选择建议见 `docs/MODES.zh-CN.md`。这里只说手机上怎么改。

手机上**真正生效**的是 profile 层这一份（机器级的 `~/.dsh/cordis.patch.yml` 只对本机所有 profile 兜底，被 profile 覆盖）：

```
~/.dsh/profiles/web/cordis.patch.yml
```

1. 先备份（别跳过）：

   ```bash
   cp ~/.dsh/profiles/web/cordis.patch.yml \
      ~/.dsh/profiles/web/cordis.patch.yml.bak-$(date +%Y%m%d-%H%M%S)
   ```

2. 找到 `id: handover` 那一块，把 `mode:` 改成 `auto` 或 `draft`；没有 `mode:` 就补一行，缩进和 `threshold:` 对齐：

   ```yaml
   - id: handover
     name: "<你的 DSH_HOME>/handover/index.js"   # 换成实际路径，正斜杠
     config:
       threshold: 0.5
       autoNudge: true
       mode: draft       # auto=直接建新会话；draft=只暂存，等你选好文件夹后发「继续交接」
   ```

3. 改完检查结构没被改坏（不会写入，只检查）：

   ```bash
   node scripts/patch-ctl.mjs check ~/.dsh/profiles/web/cordis.patch.yml
   ```

4. **完全杀掉 App 再打开**——只关会话不会重载插件。

5. 验证：

   ```bash
   grep -A6 'id: handover' ~/.dsh/profiles/web/cordis.patch.yml
   ```

   再做一次交接看行为：`draft` 回「交接已暂存…」，`auto` 直接给新会话 id。

不写 `mode:` 时插件按 `auto` 走（安装脚本只写 `threshold` / `autoNudge`）。不想改配置、只切一次，就让 Agent 调用时传 `mode: 'draft'`。

## Windows

```powershell
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

- 不要用管理员身份，装到用户目录就够。
- npm 全局装失败（权限/路径），改用：`.\install.ps1 -Target kit -KitLocal -Dir C:\work\proj`
- 没有 node 也能只装宿主版：脚本会退回「文本方式」追加 YAML，功能一样。

## macOS / Linux

```bash
git clone https://github.com/SethMaple/handover-suite.git
cd handover-suite
bash install.sh
```

macOS 若 npm 全局目录需要 sudo，别加 sudo，改用 `--kit-local`。

---

## 手动安装（脚本跑不通时）

### 宿主版

1. `host/skills/handover/SKILL.md` → `$DSH_HOME/skills/handover/SKILL.md`
2. `host/plugin/handover/index.js` → `$DSH_HOME/handover/index.js`
3. 在 `$DSH_HOME/cordis.patch.yml` 顶层数组追加（路径换成本机实际路径，**正斜杠**）：

```yaml
- insert:
    - id: handover
      name: "/绝对路径/handover/index.js"
      config:
        threshold: 0.5
        autoNudge: true
        mode: auto          # auto=直接建新会话；draft=只暂存，等你在「新对话」里选好目标文件夹后发「继续交接」
```

4. 完全退出并重开 DSH。

若文件里原本是空数组 `[]`，先把 `[]` 那行删掉再加。

> 手机 App 上，实际生效的注册通常在 `$DSH_HOME/profiles/web/cordis.patch.yml`，而不是这里的机器级文件；改模式请按「手机：切换 auto / draft」一节操作。

### kit

```bash
cd kit/source
npm pack                                  # 产出 handover-kit-<版本>.tgz
npm install -g ./handover-kit-*.tgz
handover-kit init --dir <项目目录> --agent claude
handover-kit export --dir <项目目录> --target claude
```

---

## 常见问题

**新会话里没有 `handover_status` 工具？**
1. 确认插件文件在 `$DSH_HOME/handover/index.js`
2. 确认 `cordis.patch.yml` 里有 `id: handover`，且 `name` 指向真实文件
3. 完全退出客户端（Windows 检查托盘/任务管理器里有没有残留进程）
4. 还不行就跑 `bash verify.sh`，把输出留着

**启动报插件加载失败？**
多半是 `name` 路径写错或用了反斜杠。`verify.sh` 的第 4 节会指出注册在哪个文件。

**和已有的 handover 插件冲突？**
脚本不会覆盖已有注册。要切换到本包版本：`bash install.sh --host --force`（会先备份 yml）。

**交接了但新会话没进 App 的「文件夹」？**
说明当前是 `auto` 模式——它建出来的会话进不了 App 的文件夹分组。换成 `draft`（见「手机：切换 auto / draft」），交接后在新对话里选好文件夹、发「继续交接」即可。

**kit 装完 `handover-kit: command not found`？**
npm 全局 bin 不在 PATH。查：`npm bin -g`，把它加进 PATH，或用 `--kit-local` 装到项目里走 `npx handover-kit`。
