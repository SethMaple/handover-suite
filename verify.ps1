#Requires -Version 5.1
<#
  handover-suite 自检（Windows）—— 与 verify.sh 的检查项一一对应。

    powershell -ExecutionPolicy Bypass -File .\verify.ps1
    powershell -ExecutionPolicy Bypass -File .\verify.ps1 -Full   # 加跑单元测试

  通过项数随环境变化：没装 DSH、没有 npm 时，对应检查会显示为「跳过」而不是通过。
#>
[CmdletBinding()]
param(
  [string]$DshHome = '',
  [switch]$Full
)

$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $DshHome) { $DshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' } }
$script:pass = 0
$script:fail = 0
$script:skipped = 0

function OK($m) { Write-Host "  OK  $m" -ForegroundColor Green; $script:pass++ }
function BAD($m) { Write-Host "  XX  $m" -ForegroundColor Red; $script:fail++ }
function SKIP($m) { Write-Host "  ..  $m" -ForegroundColor DarkGray; $script:skipped++ }
function Head($m) { Write-Host ""; Write-Host $m }

$node = Get-Command node -ErrorAction SilentlyContinue
$npm = Get-Command npm -ErrorAction SilentlyContinue
$tmp = Join-Path $env:TEMP ("handover-verify-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

# Node 在非 TTY 下用 TAP 报告器输出「# pass N」，所以自检固定用
# --test-reporter=tap 并解析这一行，避免用例数被渲染成「?」。
function Count-Cases($logPath) {
  if (-not (Test-Path $logPath)) { return 0 }
  $lines = @(Get-Content -Path $logPath -Encoding UTF8)
  $tap = $lines | Where-Object { $_ -match '^# pass (\d+)$' } | Select-Object -Last 1
  if ($tap -and $tap -match '^# pass (\d+)$') { return [int]$Matches[1] }
  return [int](($lines | Where-Object { $_ -match '^ok \d+' }).Count)
}

function Invoke-NodeTests {
  param(
    [string]$Label,
    [string]$LogPath,
    [string[]]$Arguments,
    [string]$WorkDir = ''
  )
  if ($WorkDir) { Push-Location $WorkDir }
  try { & node @Arguments *> $LogPath } finally { if ($WorkDir) { Pop-Location } }
  if ($LASTEXITCODE -eq 0) {
    OK "$Label（$(Count-Cases $LogPath) 个用例）"
  } else {
    BAD "$Label 失败，日志："
    Get-Content -Path $LogPath -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "     $_" }
  }
}

try {
  Head "1. 仓库结构"
  $need = @(
    'VERSION', 'LICENSE', 'NOTICE', 'README.md', 'README.zh-CN.md', 'CHANGELOG.md',
    'CONTRIBUTING.md', 'SECURITY.md', '.gitignore', '.gitattributes', '.editorconfig',
    'install.sh', 'uninstall.sh', 'install.ps1', 'uninstall.ps1', 'verify.sh', 'verify.ps1',
    'package.json', 'scripts\patch-ctl.mjs', 'scripts\check-version.mjs', 'scripts\checksums.mjs',
    'host\skills\handover\SKILL.md', 'host\plugin\handover\index.js',
    'docs\README.md', 'docs\INSTALL.zh-CN.md', 'docs\MODES.zh-CN.md', 'docs\AGENT-INSTALL.md', 'docs\PUBLISHING.md',
    'kit\source\package.json', 'kit\source\LICENSE', 'kit\source\bin\handover-kit.js',
    'kit\source\docs\SPEC.md', 'kit\source\docs\INTEGRATIONS.md', 'kit\source\docs\SECURITY.md',
    'tests\handover-plugin.test.mjs', 'tests\repo.test.mjs',
    '.github\workflows\ci.yml', '.github\PULL_REQUEST_TEMPLATE.md',
    '.github\ISSUE_TEMPLATE\bug_report.yml', '.github\ISSUE_TEMPLATE\feature_request.yml',
    '.github\ISSUE_TEMPLATE\config.yml'
  )
  foreach ($f in $need) {
    if (Test-Path (Join-Path $Root $f)) { OK $f } else { BAD "缺少 $f" }
  }

  Head "2. 版本一致性"
  if ($node) {
    $versionLog = Join-Path $tmp 'version.log'
    & node (Join-Path $Root 'scripts\check-version.mjs') --check *> $versionLog
    if ($LASTEXITCODE -eq 0) {
      $v = (Get-Content (Join-Path $Root 'VERSION') -Raw).Trim()
      OK "VERSION / package.json × 2 / CHANGELOG / 文档固定版本一致（$v）"
    } else {
      BAD "版本不一致："
      Get-Content $versionLog | ForEach-Object { Write-Host "     $_" }
    }
  } else { SKIP "没有 node，跳过版本一致性检查" }

  Head "3. 仓库卫生"
  $tgz = @(Get-ChildItem -Path $Root -Filter '*.tgz' -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\node_modules\\' })
  if ($tgz.Count -eq 0) { OK "没有提交构建产物（*.tgz）" }
  else { BAD "仓库里有 $($tgz.Count) 个 *.tgz，构建产物应作为 release 资产" }

  $docsDir = Join-Path $Root 'docs'
  $kitDocsDir = Join-Path $Root 'kit\source\docs'
  if ((Test-Path $docsDir) -and (Test-Path $kitDocsDir)) {
    $kitHashes = @{}
    foreach ($g in Get-ChildItem $kitDocsDir -Filter '*.md' -File -ErrorAction SilentlyContinue) {
      $kitHashes[(Get-FileHash $g.FullName -Algorithm SHA256).Hash] = $g.Name
    }
    $dups = @()
    foreach ($f in Get-ChildItem $docsDir -Filter '*.md' -File -ErrorAction SilentlyContinue) {
      $h = (Get-FileHash $f.FullName -Algorithm SHA256).Hash
      if ($kitHashes.ContainsKey($h)) { $dups += "$($f.Name)=kit/source/docs/$($kitHashes[$h])" }
    }
    if ($dups.Count -eq 0) { OK "docs/ 与 kit/source/docs/ 没有逐字节重复" }
    else { BAD "重复文档：$($dups -join ', ')" }
  } else { SKIP "缺少 docs/ 或 kit/source/docs/" }

  if ($node) {
    $csLog = Join-Path $tmp 'checksums.log'
    & node (Join-Path $Root 'scripts\checksums.mjs') --check *> $csLog
    if ($LASTEXITCODE -eq 0) { OK "CHECKSUMS.txt 覆盖全部文件，且内容一致" }
    else {
      BAD "CHECKSUMS.txt 与目录不一致："
      Get-Content $csLog | ForEach-Object { Write-Host "     $_" }
    }
  } else { SKIP "没有 node，跳过清单覆盖检查" }

  Head "4. 逐文件校验和"
  $checksums = Join-Path $Root 'CHECKSUMS.txt'
  if (Test-Path $checksums) {
    $badCount = 0
    foreach ($line in Get-Content $checksums) {
      if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$') { continue }
      $expect = $Matches[1].ToLower()
      $file = Join-Path $Root $Matches[2].Trim()
      if (-not (Test-Path $file)) { $badCount++; continue }
      if ((Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLower() -ne $expect) { $badCount++ }
    }
    if ($badCount -eq 0) { OK "sha256 逐文件校验通过" } else { BAD "$badCount 个文件不匹配" }
  } else { SKIP "没有 CHECKSUMS.txt" }

  Head "5. 运行时"
  if ($node) {
    $major = [int](& node -p "process.versions.node.split('.')[0]")
    if ($major -ge 20) { OK "node $(& node -v)" } else { BAD "node $(& node -v) 太旧，需要 >= 20" }
  } else { BAD "找不到 node" }
  if ($npm) { OK "npm $(& npm -v)" } else { SKIP "没有 npm（只装宿主版时不需要）" }

  Head "6. 宿主版"
  $plugin = Join-Path $Root 'host\plugin\handover\index.js'
  $skill = Join-Path $Root 'host\skills\handover\SKILL.md'
  if ($node) {
    & node --check $plugin 2>$null
    if ($LASTEXITCODE -eq 0) { OK "插件语法正确" } else { BAD "插件语法错误" }
  }
  $head = @(Get-Content $skill -TotalCount 5)
  if ($head | Where-Object { $_ -match '^name: handover' }) { OK "技能 front matter 正常（name: handover）" }
  else { BAD "技能 front matter 不是预期格式" }
  if ($node) {
    & node (Join-Path $Root 'scripts\patch-ctl.mjs') list (Join-Path $DshHome 'cordis.patch.yml') *> $null
    if ($LASTEXITCODE -eq 0) { OK "patch-ctl 可用" } else { BAD "patch-ctl 无法运行" }
  }

  $found = @()
  $patchFiles = @(Join-Path $DshHome 'cordis.patch.yml')
  $profiles = Join-Path $DshHome 'profiles'
  if (Test-Path $profiles) {
    $patchFiles += Get-ChildItem $profiles -Directory -ErrorAction SilentlyContinue |
      ForEach-Object { Join-Path $_.FullName 'cordis.patch.yml' }
  }
  foreach ($f in $patchFiles) {
    if (-not (Test-Path $f)) { continue }
    if (Select-String -Path $f -Pattern '^\s*-?\s*id:\s*"?handover"?\s*$' -ErrorAction SilentlyContinue) { $found += $f }
  }
  if ($found.Count -gt 0) { foreach ($f in $found) { OK "已注册：$f" } }
  else { SKIP "尚未注册（还没装宿主版，或装在别的 DSH_HOME）" }
  if (Test-Path (Join-Path $DshHome 'skills\handover\SKILL.md')) { OK "技能已落地：$DshHome\skills\handover" }
  else { SKIP "技能尚未装到 $DshHome" }

  Head "7. 跨 Agent 版（kit CLI 实测）"
  $kitBin = Join-Path $Root 'kit\source\bin\handover-kit.js'
  if ($node -and (Test-Path $kitBin)) {
    & node $kitBin --help *> $null
    if ($LASTEXITCODE -eq 0) { OK "CLI 可运行" } else { BAD "CLI 无法运行" }

    $proj = Join-Path $tmp 'proj'
    New-Item -ItemType Directory -Force -Path $proj | Out-Null
    & node $kitBin init --dir $proj --agent generic *> $null
    if (Test-Path (Join-Path $proj '.handover\state.json')) { OK "init 生成 .handover/state.json" }
    else { BAD "init 失败" }

    $demoJournal = Join-Path $Root 'kit\source\examples\demo\.handover\journal.md'
    $executeOk = $false
    if (Test-Path $demoJournal) {
      & node $kitBin execute --dir $proj --journal $demoJournal --next '自检占位' *> $null
      $executeOk = ($LASTEXITCODE -eq 0)
    }
    if ($executeOk) {
      if (Test-Path (Join-Path $proj '.handover\journal.md')) { OK "execute 写出 journal.md" } else { BAD "execute 没写出 journal.md" }
      if (Test-Path (Join-Path $proj '.handover\seed.md')) { OK "execute 写出 seed.md" } else { BAD "execute 没写出 seed.md" }
    } else { BAD "execute 失败" }

    & node $kitBin audit --dir $proj *> $null
    if ($LASTEXITCODE -eq 0) { OK "audit 通过" } else { BAD "audit 报错" }
    & node $kitBin status --dir $proj *> $null
    if ($LASTEXITCODE -eq 0) { OK "status 可用" } else { BAD "status 失败" }
  } else { BAD "找不到 kit 源码入口或 node" }

  Head "8. kit 可打包"
  if ($npm) {
    $packLog = Join-Path $tmp 'pack.log'
    Push-Location (Join-Path $Root 'kit\source')
    try { & npm pack --dry-run *> $packLog } finally { Pop-Location }
    if ($LASTEXITCODE -eq 0) { OK "npm pack --dry-run 通过（安装脚本用它现场打包）" }
    else {
      BAD "npm pack 失败："
      Get-Content $packLog -Tail 10 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "     $_" }
    }
  } else { SKIP "没有 npm，跳过打包检查" }

  if ($Full) {
    Head "9. 宿主插件单元测试"
    if ($node) {
      Invoke-NodeTests -Label '插件测试通过' -LogPath (Join-Path $tmp 'host-test.log') `
        -Arguments @('--test', '--test-reporter=tap', (Join-Path $Root 'tests\handover-plugin.test.mjs'))
    } else { SKIP "没有 node" }

    Head "10. 仓库卫生单元测试"
    if ($node) {
      Invoke-NodeTests -Label '仓库卫生测试通过' -LogPath (Join-Path $tmp 'repo-test.log') `
        -Arguments @('--test', '--test-reporter=tap', (Join-Path $Root 'tests\repo.test.mjs'))
    } else { SKIP "没有 node" }

    Head "11. kit 单元测试"
    if ($node) {
      Invoke-NodeTests -Label 'kit 测试通过' -LogPath (Join-Path $tmp 'kit-test.log') `
        -Arguments @('--test', '--test-reporter=tap') -WorkDir (Join-Path $Root 'kit\source')
    } else { SKIP "没有 node" }
  }

  Head "结果"
  Write-Host "  通过 $script:pass 项，失败 $script:fail 项，跳过 $script:skipped 项"
  Write-Host "  （项数随环境变化：没装 DSH、没有 npm 时会少几项通过、多几项跳过）"
  if ($script:fail -gt 0) {
    Write-Host "  → 有失败项，先别装，把这份输出留存。"
    exit 1
  }
  Write-Host "  → 检查项全部通过。"
  exit 0
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
