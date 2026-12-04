#Requires -Version 5.1
<#
  handover-suite 安装脚本（Windows）

    .\install.ps1                       # 两套都装
    .\install.ps1 -Target host          # 只装宿主版（DSH 技能 + 插件）
    .\install.ps1 -Target kit           # 只装跨 Agent 版（CLI + MCP）
    .\install.ps1 -Target all -Agent claude -Dir C:\work\myproj

  安全约定：不用管理员权限；写入前备份；重复执行幂等；全部离线。
  执行策略拦截时用：powershell -ExecutionPolicy Bypass -File .\install.ps1

  kit 不随仓库提供预构建 tgz：优先用旁边的 handover-kit-*.tgz（发布资产），
  没有就在 kit\source 里 npm pack 一个到临时目录。
#>
[CmdletBinding()]
param(
  [ValidateSet('all', 'host', 'kit')][string]$Target = 'all',
  [string]$DshHome = '',
  [string]$Dir = '',
  [string]$Agent = '',
  [switch]$KitLocal,
  [switch]$DryRun,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$script:PackDirs = @()
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Version = if (Test-Path (Join-Path $Root 'VERSION')) { (Get-Content (Join-Path $Root 'VERSION') -Raw).Trim() } else { 'unknown' }
if (-not $DshHome) { $DshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' } }
if (-not $Dir) { $Dir = (Get-Location).Path }

function Step($msg) { Write-Host ""; Write-Host "== $msg" }
function Info($msg) { Write-Host "   $msg" }
function Warn($msg) { Write-Host "   ! $msg" -ForegroundColor Yellow }
function Fatal($msg) { Write-Host ""; Write-Host "安装失败：$msg" -ForegroundColor Red; exit 1 }
function ToPosix($p) { $p -replace '\\', '/' }

Write-Host "handover-suite $Version"
Write-Host "   目标 DSH_HOME: $DshHome"

# ---------------------------------------------------------------- 0. 预检
Step "环境检查"
$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
if ($node) {
  $nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
  if ($nodeMajor -lt 20) { Fatal "Node $(& node -v) 太旧，需要 >= 20" }
  Info "node $(& node -v)"
} else {
  if ($Target -eq 'kit' -or $Target -eq 'all') { Fatal "找不到 node（交叉版需要 Node >= 20，装完 kit 也要用 node）" }
  Warn "没有 node：宿主版改用文本方式写配置（功能不受影响）"
}
if (($Target -eq 'kit' -or $Target -eq 'all') -and -not $npm) { Fatal "找不到 npm" }
if ($npm) { Info "npm $(& npm -v)" }

# ---------------------------------------------------------------- 1. 校验和
Step "校验包完整性"
$checksums = Join-Path $Root 'CHECKSUMS.txt'
if (Test-Path $checksums) {
  $bad = 0
  $checked = 0
  foreach ($line in Get-Content $checksums) {
    if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$') { continue }
    $expect = $Matches[1].ToLower()
    $rel = $Matches[2].Trim()
    $file = Join-Path $Root $rel
    if (-not (Test-Path $file)) { Warn "缺文件：$rel"; $bad++; continue }
    $actual = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLower()
    if ($actual -ne $expect) { Warn "校验失败：$rel"; $bad++ }
    $checked++
  }
  if ($bad -gt 0) { Fatal "有 $bad 个文件校验失败，包可能损坏" }
  Info "CHECKSUMS.txt 全部通过（$checked 个文件）"
} else {
  Warn "包内没有 CHECKSUMS.txt，跳过校验"
}

# ---------------------------------------------------------------- helpers
function Read-Lines($path) {
  if (-not (Test-Path $path)) { return $null }
  return @(Get-Content -Path $path -Encoding UTF8)
}

function Write-Lines($path, $lines) {
  $text = ($lines -join "`n")
  if (-not $text.EndsWith("`n")) { $text += "`n" }
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-PatchFiles {
  $list = @(Join-Path $DshHome 'cordis.patch.yml')
  $profiles = Join-Path $DshHome 'profiles'
  if (Test-Path $profiles) {
    $list += Get-ChildItem -Path $profiles -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName 'cordis.patch.yml' }
  }
  return $list | Where-Object { Test-Path $_ }
}

function Find-HandoverId($path) {
  return (Select-String -Path $path -Pattern '^\s*-?\s*id:\s*"?handover"?\s*$' -AllMatches -ErrorAction SilentlyContinue)
}

function Get-RegisteredName($path) {
  $lines = @(Get-Content -Path $path -Encoding UTF8)
  $hit = $false
  foreach ($l in $lines) {
    if (-not $hit) {
      if ($l -match '^\s*-?\s*id:\s*"?handover"?\s*$') { $hit = $true }
      continue
    }
    if ($l -match '^\s*id:') { break }
    if ($l -match '^\s*name:\s*(.+)$') { return ($Matches[1] -replace '["'']', '').Trim() }
  }
  return ''
}

# 文本方式注册（没有 node 时的兜底）
function Add-PatchByText($yml, $pluginFile) {
  $entry = @(
    '- insert:',
    '    - id: handover',
    ('      name: "' + (ToPosix $pluginFile) + '"'),
    '      config:',
    '        threshold: 0.5',
    '        autoNudge: true'
  )
  $header = @(
    '# 机器级用户 patch 层（$DSH_HOME/cordis.patch.yml）：对本机所有 profile 生效。',
    '# 由 handover-suite 安装脚本维护，手改前请先备份。'
  )
  if (-not (Test-Path $yml)) {
    Write-Lines $yml ($header + $entry)
    Info "已创建 $yml 并注册"
    return
  }
  Copy-Item $yml "$yml.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')" -Force
  $lines = @(Get-Content -Path $yml -Encoding UTF8)
  $body = ($lines | Where-Object { $_.Trim() -ne '' -and -not $_.TrimStart().StartsWith('#') }) -join "`n"
  if ($body.Trim() -eq '[]') {
    $lines = @($lines | Where-Object { $_.Trim() -ne '[]' })
    while ($lines.Count -ge 2 -and $lines[-1].Trim() -eq '') { $lines = @($lines[0..($lines.Count - 2)]) }
    Write-Lines $yml ($lines + $entry)
  } else {
    Write-Lines $yml ($lines + @('') + $entry)
  }
  Info "已注册到 $yml（文本方式）"
}

# ---------------------------------------------------------------- 2. 宿主版
function Install-Host {
  Step "安装宿主版（DSH 技能 + 插件）"
  $skillSrc = Join-Path $Root 'host\skills\handover\SKILL.md'
  $pluginSrc = Join-Path $Root 'host\plugin\handover\index.js'
  if (-not (Test-Path $skillSrc)) { Fatal "缺少 $skillSrc" }
  if (-not (Test-Path $pluginSrc)) { Fatal "缺少 $pluginSrc" }

  if ($node) {
    & node --check $pluginSrc
    if ($LASTEXITCODE -ne 0) { Fatal "插件语法检查失败" }
    Info "插件语法 OK"
  }

  $skillDir = Join-Path $DshHome 'skills\handover'
  $pluginDir = Join-Path $DshHome 'handover'
  $pluginFile = Join-Path $pluginDir 'index.js'
  $yml = Join-Path $DshHome 'cordis.patch.yml'

  if ($DryRun) {
    Info "[dry-run] 复制 SKILL.md → $skillDir"
    Info "[dry-run] 复制 index.js → $pluginFile"
    Info "[dry-run] 在 $yml 注册 id: handover"
    return
  }

  New-Item -ItemType Directory -Force -Path $skillDir | Out-Null
  New-Item -ItemType Directory -Force -Path $pluginDir | Out-Null
  Copy-Item $skillSrc (Join-Path $skillDir 'SKILL.md') -Force
  Copy-Item $pluginSrc $pluginFile -Force
  Info "技能 → $(Join-Path $skillDir 'SKILL.md')"
  Info "插件 → $pluginFile"

  $registered = @()
  foreach ($f in (Get-PatchFiles)) { if (Find-HandoverId $f) { $registered += $f } }

  if ($registered.Count -gt 0) {
    if (-not $Force) {
      foreach ($f in $registered) {
        $existing = Get-RegisteredName $f
        Info "已注册，跳过：$f"
        if ($existing -and (ToPosix $existing) -ne (ToPosix $pluginFile)) {
          Warn "它指向 $existing，不是本包的 $pluginFile（现有注册不动；要切换请加 -Force）"
        }
      }
      return
    }
    # -Force：先摘掉旧注册，再注册本包的，避免同一个 id 出现两次
    foreach ($f in $registered) {
      Info "移除旧注册：$f"
      if ($DryRun) { Info "[dry-run] 从 $f 移除 id: handover" }
      elseif ($node) {
        & node (Join-Path $Root 'scripts\patch-ctl.mjs') remove $f --id handover
        if ($LASTEXITCODE -ne 0) { Fatal "移除旧注册失败：$f" }
      } else {
        Warn "没有 node，无法自动移除 $f 的旧注册，请手动删除"
      }
    }
  }

  if ($node) {
    & node (Join-Path $Root 'scripts\patch-ctl.mjs') add $yml --id handover --name (ToPosix $pluginFile) --config threshold=0.5 autoNudge=true
    if ($LASTEXITCODE -ne 0) { Fatal "写入 $yml 失败" }
    & node (Join-Path $Root 'scripts\patch-ctl.mjs') check $yml
  } else {
    Add-PatchByText $yml $pluginFile
  }
}

# ---------------------------------------------------------------- 3. 跨 Agent 版

# 发行资产里有 handover-kit-*.tgz 就直接用；仓库里没有，就现场在 kit/source 里
# npm pack 一个到临时目录（离线，不联网）。tar 包是发布资产，不进仓库。
function Resolve-KitPackage {
  $candidates = @()
  $candidates += @(Get-ChildItem -Path (Join-Path $Root 'kit') -Filter 'handover-kit-*.tgz' -File -ErrorAction SilentlyContinue)
  $candidates += @(Get-ChildItem -Path $Root -Filter 'handover-kit-*.tgz' -File -ErrorAction SilentlyContinue)
  if ($candidates.Count -gt 0) {
    Info "使用预构建包：$($candidates[0].FullName)"
    return $candidates[0].FullName
  }

  $src = Join-Path $Root 'kit\source'
  if (-not (Test-Path (Join-Path $src 'package.json'))) { Fatal "缺少 $src\package.json，包不完整" }
  if ($DryRun) {
    Info "[dry-run] npm pack（在 kit\source 里）"
    return '<npm pack 现场生成的 handover-kit-*.tgz>'
  }
  if (-not $npm) { Fatal "打包 kit 需要 npm" }

  $packDir = Join-Path ([System.IO.Path]::GetTempPath()) ('handover-pack-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Force -Path $packDir | Out-Null
  Push-Location $src
  try { & npm pack --pack-destination $packDir --silent | Out-Null } finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { Fatal "npm pack 失败：kit/source" }
  $tgz = Get-ChildItem -Path $packDir -Filter 'handover-kit-*.tgz' -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $tgz) { Fatal "npm pack 没有产出 handover-kit-*.tgz" }
  $script:PackDirs += $packDir
  Info "没有预构建包，已现场打包：$($tgz.Name)"
  return $tgz.FullName
}

function Install-Kit {
  Step "安装跨 Agent 版（handover-kit CLI + MCP）"
  $pkg = Resolve-KitPackage
  if (-not $pkg) { Fatal "无法定位 kit 安装包" }

  if ($KitLocal) {
    if (-not (Test-Path (Join-Path $Dir 'package.json'))) { Fatal "-KitLocal 需要 $Dir\package.json（先 npm init -y）" }
    if ($DryRun) { Info "[dry-run] npm install --save-dev $pkg"; return }
    Push-Location $Dir
    try { & npm install --save-dev --no-fund --no-audit $pkg } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { Fatal "本地安装失败" }
    $bin = Join-Path $Dir 'node_modules\.bin\handover-kit.cmd'
    Info "已装成项目依赖：$bin"
  } else {
    if ($DryRun) { Info "[dry-run] npm install -g $pkg"; return }
    & npm install -g --no-fund --no-audit $pkg
    if ($LASTEXITCODE -ne 0) {
      Fatal "全局安装失败。改用：.\install.ps1 -Target kit -KitLocal -Dir <你的项目目录>"
    }
    $cmd = Get-Command handover-kit -ErrorAction SilentlyContinue
    if (-not $cmd) { Fatal "装完了却找不到 handover-kit，检查 npm 全局 bin 目录是否在 PATH" }
    $bin = $cmd.Source
    Info "已全局安装：$bin"
  }

  if ($Agent) {
    Step "为项目初始化交接文件（$Dir）"
    $target = switch ($Agent) { 'claude-code' { 'claude' } 'generic' { 'agents' } default { $Agent } }
    if (-not (Test-Path (Join-Path $Dir '.handover\state.json'))) {
      & $bin init --dir $Dir --agent $Agent
      if ($LASTEXITCODE -ne 0) { Warn "init 失败，可稍后手动执行" }
    } else { Info "已有 .handover\，跳过 init" }
    & $bin export --dir $Dir --target $target
    Info "交接文件在 $(Join-Path $Dir '.handover')"
  }
}

# ---------------------------------------------------------------- 4. 执行
try {
  if ($Target -eq 'host' -or $Target -eq 'all') { Install-Host }
  if ($Target -eq 'kit' -or $Target -eq 'all') { Install-Kit }
} finally {
  foreach ($packDir in $script:PackDirs) {
    Remove-Item -Recurse -Force $packDir -ErrorAction SilentlyContinue
  }
}

# ---------------------------------------------------------------- 5. 收尾
Step "完成"
if ($Target -ne 'kit') {
  Info "宿主版：完全退出 DSH（含托盘 / 后台进程）再重新打开"
  Info "验证：新会话里问「调用 handover_status 看看上下文占用」"
}
if ($Target -ne 'host') {
  Info "跨 Agent 版：handover-kit init / status / execute / mcp"
}
if ($DryRun) { Info "（dry-run：本次没有写入任何文件）" }
Info "自检：powershell -ExecutionPolicy Bypass -File .\verify.ps1"
