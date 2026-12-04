#Requires -Version 5.1
<#
  handover-suite 卸载脚本（Windows）
  只删本包装的东西，不动项目和别人的插件。

    .\uninstall.ps1                 # 两套都卸
    .\uninstall.ps1 -Target host
    .\uninstall.ps1 -Target kit
    .\uninstall.ps1 -DryRun
#>
[CmdletBinding()]
param(
  [ValidateSet('all', 'host', 'kit')][string]$Target = 'all',
  [string]$DshHome = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $DshHome) { $DshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' } }

function Step($msg) { Write-Host ""; Write-Host "== $msg" }
function Info($msg) { Write-Host "   $msg" }
function Warn($msg) { Write-Host "   ! $msg" -ForegroundColor Yellow }
function ToPosix($p) { $p -replace '\\', '/' }

function Get-PatchFiles {
  $list = @(Join-Path $DshHome 'cordis.patch.yml')
  $profiles = Join-Path $DshHome 'profiles'
  if (Test-Path $profiles) {
    $list += Get-ChildItem -Path $profiles -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName 'cordis.patch.yml' }
  }
  return $list | Where-Object { Test-Path $_ }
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

function Uninstall-Host {
  Step "卸载宿主版"
  $pluginFile = Join-Path $DshHome 'handover\index.js'
  $skillDir = Join-Path $DshHome 'skills\handover'
  $node = Get-Command node -ErrorAction SilentlyContinue

  foreach ($f in (Get-PatchFiles)) {
    if (-not (Select-String -Path $f -Pattern '^\s*-?\s*id:\s*"?handover"?\s*$' -ErrorAction SilentlyContinue)) { continue }
    $name = Get-RegisteredName $f
    if ($node -and (ToPosix $name) -eq (ToPosix $pluginFile)) {
      if ($DryRun) { Info "[dry-run] 从 $f 移除 id: handover" }
      else {
        & node (Join-Path $Root 'scripts\patch-ctl.mjs') remove $f --id handover
        if ($LASTEXITCODE -ne 0) { Warn "移除 $f 失败，请手动删除 id: handover 那一段" }
      }
    } elseif (-not $node) {
      Warn "没有 node，无法自动改 $f；请手动删除 id: handover 那一段"
    } else {
      Warn "跳过 $f：那里注册的是 $name，不是本包装的 $pluginFile"
    }
  }

  foreach ($d in @($pluginFile, $skillDir)) {
    if (Test-Path $d) {
      if ($DryRun) { Info "[dry-run] 删除 $d" }
      else { Remove-Item -Recurse -Force $d; Info "已删除 $d" }
    }
  }
}

function Uninstall-Kit {
  Step "卸载跨 Agent 版"
  $npm = Get-Command npm -ErrorAction SilentlyContinue
  if (-not $npm) { Warn "找不到 npm，跳过（如果装过，请手动 npm uninstall -g handover-kit）"; return }
  & npm ls -g --depth=0 handover-kit 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) {
    if ($DryRun) { Info "[dry-run] npm uninstall -g handover-kit" }
    else {
      & npm uninstall -g handover-kit | Out-Null
      if ($LASTEXITCODE -eq 0) { Info "已全局卸载 handover-kit" }
      else { Warn "npm uninstall -g handover-kit 失败（权限或仍在使用中），请手动执行一次" }
    }
  } else {
    Info "没有全局安装 handover-kit，跳过"
  }
  Info "项目里的 .handover\ 目录未动（要删请自行删除）"
}

if ($Target -eq 'host' -or $Target -eq 'all') { Uninstall-Host }
if ($Target -eq 'kit' -or $Target -eq 'all') { Uninstall-Kit }

Step "完成"
if ($Target -ne 'kit') { Info "重启 DSH 客户端后插件才会消失" }
if ($DryRun) { Info "（dry-run：本次没有删除任何东西）" }
