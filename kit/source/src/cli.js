import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { audit } from './core/audit.js'
import { executeHandover } from './core/execute.js'
import { importJournal } from './core/import.js'
import { load, projectPaths, initProject, ageHours, loadConfig, DEFAULT_CONFIG, saveStatus } from './core/store.js'
import { DESCRIPTIONS, TARGETS, detectTargets, exportTargets } from './exporters/index.js'
import { parseJournal, validateState } from './core/spec.js'
import { startServer, selfTest } from './mcp/server.js'
import { readText, exists, relPath } from './util/fsx.js'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')

const HELP = `handover-kit ${pkg.version} — agent-agnostic session handover

Usage: handover-kit <command> [options]

Commands
  init      Scaffold .handover/ (state.json, journal.md, config.json)
  status    Show spec conformance, age, latest task, next step
  plan      List what is missing before handing over
  execute   Write the handover (journal + state + seed + archive)
  show      Print the journal (--section 4 for one section)
  resume    Mark the handover as picked up by the new session (status: active)
  done      Mark the work as finished (status: done)
  audit     Validate journal/state, scan for secrets and private paths
  export    Write rule files / MCP config for an agent (--target)
  mcp       Start the MCP stdio server (tools + resources)
  hook      Claude Code hook entry (session-start | pre-compact)

Common options
  --dir <path>       Project root (default: cwd)
  --json             Machine-readable output
  --lang zh|en       Journal/rule language (default: zh)
  --force            Overwrite files that were not created by handover-kit
  --dry-run          Show what would change without writing

Typical flow
  handover-kit init --agent claude-code
  handover-kit plan
  handover-kit execute --next "implement the retry logic in src/net.js"
  # open a new session and send .handover/seed.md

Docs: docs/SPEC.md · docs/INTEGRATIONS.md · README.md
`

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      flags.help = true
      continue
    }
    if (arg.startsWith('--')) {
      const body = arg.slice(2)
      const eq = body.indexOf('=')
      if (eq !== -1) {
        flags[body.slice(0, eq)] = body.slice(eq + 1)
        continue
      }
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        flags[body] = next
        i += 1
      } else {
        flags[body] = true
      }
      continue
    }
    positional.push(arg)
  }
  return { flags, positional }
}

function rootFrom(flags) {
  return path.resolve(flags.dir ?? process.cwd())
}

function display(root, absolute) {
  return relPath(root, absolute)
}

function parseRatio(value) {
  if (value === undefined) return undefined
  const text = String(value).trim()
  const number = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text)
  if (!Number.isFinite(number) || number < 0 || number > 1) {
    throw new Error(`--ratio must be 0–1 or a percentage, got: ${text}`)
  }
  return number
}

function emit(flags, value, human) {
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
  } else {
    const text = typeof human === 'function' ? human(value) : human
    if (text !== undefined) process.stdout.write(`${String(text).replace(/\n+$/, '')}\n`)
  }
}

function statusPayload(root, { ratio, threshold, config }) {
  const { state, journal } = load(root)
  const limit = threshold ?? config.threshold
  if (!state) {
    return {
      ok: false,
      initialized: false,
      hint: 'run `handover-kit init` to create .handover/',
      threshold: limit,
      ratio: ratio ?? null,
      shouldHandover: ratio === undefined ? null : ratio >= limit,
    }
  }
  const report = audit({ state, journal, config, checkPrivacy: false })
  const journalReport = journal ? parseJournal(journal) : { sections: {} }
  return {
    ok: report.ok,
    initialized: true,
    project: state.project?.name ?? null,
    specVersion: state.specVersion ?? null,
    status: state.status ?? null,
    agent: state.session?.agent ?? null,
    model: state.session?.model ?? null,
    updatedAt: state.updatedAt ?? null,
    ageHours: ageHours(state.updatedAt),
    handovers: state.handovers?.length ?? 0,
    latestTask: state.latestTask?.summary ?? null,
    completion: state.latestTask?.completion ?? null,
    nextStep: state.nextSteps?.[0]?.action ?? null,
    sections: Object.keys(journalReport.sections).length,
    stateValid: validateState(state).ok,
    errors: report.errors,
    warnings: report.warnings,
    ratio: ratio ?? null,
    threshold: limit,
    shouldHandover: ratio === undefined ? null : ratio >= limit,
  }
}

function humanStatus(value) {
  if (!value.initialized) return `handover-kit ${pkg.version}\n未初始化：${value.hint}`
  const lines = []
  lines.push(`handover-kit ${pkg.version} · ${value.project ?? 'unnamed'}`)
  lines.push(`状态 ${value.status} · 规格 ${value.specVersion} · 更新 ${value.updatedAt ?? '?'}${value.ageHours === null ? '' : `（${value.ageHours}h 前）`}`)
  lines.push(`交接 ${value.handovers} 次 · 章节 ${value.sections}/12 · 校验 ${value.ok ? '通过' : '有问题'}`)
  if (value.ratio !== null) {
    const pct = `${(value.ratio * 100).toFixed(1)}%`
    lines.push(`上下文 ${pct} / 阈值 ${(value.threshold * 100).toFixed(0)}% → ${value.shouldHandover ? '建议交接' : '可继续'}`)
  }
  if (value.latestTask) lines.push(`最近任务：${oneLine(value.latestTask)}`)
  if (value.completion) lines.push(`完成程度：${oneLine(value.completion)}`)
  if (value.nextStep) lines.push(`下一步：${oneLine(value.nextStep)}`)
  for (const error of value.errors ?? []) lines.push(`✗ ${error.field ? `${error.field}: ` : ''}${error.message}`)
  for (const warning of value.warnings ?? []) lines.push(`! ${warning.message}`)
  return lines.join('\n')
}

function oneLine(text, max = 160) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function commandInit(flags) {
  const root = rootFrom(flags)
  const result = initProject(root, {
    project: flags.project,
    agent: flags.agent ?? 'unknown',
    lang: flags.lang ?? 'zh',
    force: Boolean(flags.force),
  })
  const detected = detectTargets(root)
  const next = []
  if (detected.length) next.push(`handover-kit export --target ${detected.join(',')}`)
  next.push('编辑 .handover/state.json 填好目标与最近任务')
  next.push('handover-kit execute --next "<下一步>"')
  return emit({ ...flags, json: flags.json }, { ok: true, root: '.', created: result.created, detected }, () => [
    `已创建 ${result.created.length} 个文件：`,
    ...result.created.map((file) => `  + ${file}`),
    '',
    '下一步：',
    ...next.map((item) => `  ${item}`),
  ].join('\n'))
}

function commandStatus(flags) {
  const root = rootFrom(flags)
  const config = loadConfig(root)
  const value = statusPayload(root, {
    ratio: parseRatio(flags.ratio),
    threshold: parseRatio(flags.threshold),
    config,
  })
  emit(flags, value, humanStatus)
  return value.ok ? 0 : flags.json ? 1 : 0
}

function commandPlan(flags) {
  const root = rootFrom(flags)
  const { state, journal, config } = load(root)
  const missing = []
  const warnings = []
  if (!state) {
    missing.push({ field: '.handover/state.json', fix: '运行 handover-kit init' })
  } else {
    const report = validateState(state)
    for (const item of report.errors) missing.push({ field: item.field || 'state', fix: item.message })
    warnings.push(...report.warnings)
    const hours = ageHours(state.updatedAt)
    if (hours !== null && config.staleAfterHours && hours > config.staleAfterHours) {
      missing.push({ field: 'freshness', fix: `上次更新 ${hours}h 前（阈值 ${config.staleAfterHours}h），先刷新内容` })
    }
    if (state.status === 'handed-over') {
      warnings.push('状态已是 handed-over：确认是否已经在新会话里继续，避免重复交接')
    }
  }
  if (journal) {
    const absent = []
    const parsed = parseJournal(journal)
    for (let n = 1; n <= 12; n += 1) {
      if (!parsed.sections[n]) absent.push(n)
    }
    if (absent.length) missing.push({ field: 'journal', fix: `缺少章节 ${absent.join(', ')}；用 execute 重新生成` })
  } else {
    missing.push({ field: '.handover/journal.md', fix: '运行 handover-kit execute' })
  }
  const value = { ok: missing.length === 0, ready: missing.length === 0, missing, warnings, nextStep: state?.nextSteps?.[0]?.action ?? null }
  return emit(flags, value, () => [
    missing.length === 0 ? '可以交接：必填字段齐全。' : `还差 ${missing.length} 项：`,
    ...missing.map((item) => `  - ${item.field}：${item.fix}`),
    ...(warnings.length ? ['', '提醒：', ...warnings.map((item) => `  ! ${item}`)] : []),
    '',
    '执行：handover-kit execute --next "<下一步具体做什么>"',
  ].join('\n'))
}

function commandExecute(flags) {
  const root = rootFrom(flags)
  let patch = {}
  if (flags.from) {
    const file = path.resolve(root, String(flags.from))
    if (!exists(file)) throw new Error(`--from: file not found: ${display(root, file)}`)
    patch = JSON.parse(fs.readFileSync(file, 'utf8'))
  }
  if (flags.journal) {
    const file = path.resolve(root, String(flags.journal))
    if (!exists(file)) throw new Error(`--journal: file not found: ${display(root, file)}`)
    const imported = importJournal(fs.readFileSync(file, 'utf8'))
    patch = { ...imported, ...patch, latestTask: { ...imported.latestTask, ...(patch.latestTask ?? {}) } }
  }
  for (const [key, value] of [['status', flags.status], ['goal', flags.goal], ['finalGoal', flags['final-goal']]]) {
    if (value !== undefined) patch[key] = value
  }
  if (flags.agent || flags.model || flags.effort) {
    patch.session = {
      ...(patch.session ?? {}),
      ...(flags.agent ? { agent: flags.agent } : {}),
      ...(flags.model ? { model: flags.model } : {}),
      ...(flags.effort ? { reasoningEffort: flags.effort } : {}),
    }
  }
  if (flags.summary !== undefined) patch.progress = { ...(patch.progress ?? {}), summary: flags.summary }
  if (flags.ratio !== undefined || flags.threshold !== undefined || flags.trigger !== undefined) {
    patch.trigger = {
      kind: flags.trigger ?? 'manual',
      ...(flags.ratio !== undefined ? { ratio: parseRatio(flags.ratio) } : {}),
      ...(flags.threshold !== undefined ? { threshold: parseRatio(flags.threshold) } : {}),
    }
  }
  if (flags['to-session']) patch.pendingSessionId = flags['to-session']

  const result = executeHandover(root, patch, {
    nextTask: flags.next,
    mode: flags.mode === 'reference' ? 'reference' : 'embed',
    allowSecrets: Boolean(flags['allow-secrets']),
    lang: flags.lang,
  })
  const payload = {
    ok: true,
    status: result.state.status,
    trigger: result.state.trigger,
    paths: result.paths,
    archive: result.archive,
    warnings: result.warnings,
    nextStep: result.state.nextSteps?.[0]?.action ?? null,
    seed: result.seed,
  }
  return emit(flags, payload, () => [
    `已写入 ${result.paths.journal}（归档 ${result.archive}）`,
    `状态 ${result.state.status} · 触发 ${result.state.trigger.kind} · 待办 ${result.state.nextSteps.length} 条`,
    ...(result.warnings.length ? ['提醒：', ...result.warnings.map((item) => `  ! ${item}`)] : []),
    '',
    '下一步：新开会话，把 .handover/seed.md 作为第一条消息发过去。',
    '（embed 模式已含交接全文；reference 模式只给指针和摘要）',
  ].join('\n'))
}

function commandSetStatus(flags, to) {
  const root = rootFrom(flags)
  const { state } = load(root)
  if (!state) throw new Error('还没有 .handover/state.json，先运行 handover-kit init')
  const next = saveStatus(root, state, to)
  return emit(flags, { ok: true, status: next.status, updatedAt: next.updatedAt }, () =>
    `状态已切换：${state.status} → ${next.status}（.handover/journal.md 已同步）`,
  )
}

function commandShow(flags) {
  const root = rootFrom(flags)
  const journal = readText(projectPaths(root).journal, null)
  if (journal === null) throw new Error('还没有 .handover/journal.md，先运行 handover-kit execute')
  if (flags.section) {
    const parsed = parseJournal(journal)
    const section = parsed.sections[Number(flags.section)]
    if (!section) throw new Error(`第 ${flags.section} 节不存在`)
    process.stdout.write(`${section.body}\n`)
    return 0
  }
  process.stdout.write(journal)
  return 0
}

function commandAudit(flags) {
  const root = rootFrom(flags)
  const { state, journal, config } = load(root)
  const report = audit({ state, journal, config, checkPrivacy: flags.privacy !== 'off' })
  const value = { ...report, projectDir: '.' }
  emit(flags, value, () => {
    const lines = [report.ok ? '审计通过。' : '审计未通过。']
    if (report.info.status) {
      lines.push(`状态 ${report.info.status} · 章节 ${report.info.sections}/12 · 交接 ${report.info.handovers ?? 0} 次 · ${report.info.ageHours ?? '?'}h 前`)
    }
    for (const error of report.errors) lines.push(`✗ ${error.field ? `${error.field}: ` : ''}${error.message}`)
    for (const finding of report.secrets) lines.push(`✗ 密钥嫌疑 第 ${finding.line} 行（${finding.label}）：${finding.preview}`)
    for (const warning of report.warnings) lines.push(`! ${warning.message}`)
    for (const finding of report.privacy) lines.push(`! 隐私 第 ${finding.line} 行：${finding.label}`)
    return lines.join('\n')
  })
  if (!report.ok) return 1
  if (flags.strict && report.warnings.length) return 1
  return 0
}

function commandExport(flags) {
  const root = rootFrom(flags)
  if (flags.list) {
    return emit(flags, { targets: TARGETS, descriptions: DESCRIPTIONS }, () =>
      TARGETS.map((target) => `${target.padEnd(8)} ${DESCRIPTIONS[target] ?? ''}`).join('\n'),
    )
  }
  let targets = String(flags.target ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  if (targets.length === 0) {
    const detected = detectTargets(root)
    targets = detected.length ? detected : ['agents']
  }
  const result = exportTargets(root, targets, {
    force: Boolean(flags.force),
    dryRun: Boolean(flags['dry-run']),
    lang: flags.lang ?? loadConfig(root).language,
  })
  return emit(flags, { ok: true, targets, ...result }, () => [
    `${flags['dry-run'] ? '（dry-run，未写入）' : ''}targets: ${targets.join(', ')}`,
    ...result.files.map((file) => `  ${file.action.padEnd(9)} ${file.path}${file.note ? `  # ${file.note}` : ''}`),
    ...(result.notes.length ? ['', ...result.notes] : []),
  ].join('\n'))
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('')
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => {
      data += chunk
    })
    process.stdin.on('end', () => resolve(data))
    setTimeout(() => resolve(data), 1500).unref?.()
  })
}

async function commandHook(positional, flags) {
  const event = positional[1] ?? String(flags.event ?? '')
  const raw = await readStdin()
  let payload = {}
  try {
    payload = raw ? JSON.parse(raw) : {}
  } catch {
    payload = {}
  }
  const root = path.resolve(payload.cwd ?? flags.dir ?? process.cwd())
  const { state, journal, config } = load(root)
  const warn = (message) => {
    process.stdout.write(`${JSON.stringify({ systemMessage: message })}\n`)
  }
  try {
    if (event === 'session-start') {
      if (!state || !journal) return 0
      const hours = ageHours(state.updatedAt)
      const note = [
        `handover-kit: last handover ${state.updatedAt ?? '?'}${hours === null ? '' : ` (${hours}h ago)`}, status ${state.status}.`,
        state.latestTask?.summary ? `Latest task: ${oneLine(state.latestTask.summary, 200)}` : '',
        state.nextSteps?.[0]?.action ? `Next step: ${oneLine(state.nextSteps[0].action, 200)}` : '',
        'Before editing, read .handover/journal.md; it is the source of truth for this work.',
      ].filter(Boolean)
      process.stdout.write(`${JSON.stringify({
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: note.join('\n') },
      })}\n`)
      return 0
    }
    if (event === 'pre-compact') {
      const hours = ageHours(state?.updatedAt)
      const stale = !state || hours === null || hours > (config.staleAfterHours ?? DEFAULT_CONFIG.staleAfterHours)
      if (state?.status === 'handed-over' && !stale) return 0
      warn(
        stale
          ? `handover-kit: compaction is about to drop context and .handover/ is stale. Write a handover first: handover-kit execute --next "<next step>", then start a new session with .handover/seed.md.`
          : `handover-kit: .handover/journal.md is current (${hours}h ago). A new session can resume from it after compaction.`,
      )
      return 0
    }
    return 0
  } catch {
    return 0
  }
}

function commandMcp(flags) {
  const root = rootFrom(flags)
  if (flags.selftest) {
    return selfTest(root).then((result) => emit({ json: true }, result))
  }
  process.stderr.write(`handover-kit mcp: serving ${root}\n`)
  return startServer({ root })
}

export async function main(argv = process.argv.slice(2)) {
  const { flags, positional } = parseArgs(argv)
  const command = positional[0]
  if (flags.help || command === undefined || command === 'help') {
    process.stdout.write(HELP)
    return 0
  }
  switch (command) {
    case 'init':
      return commandInit(flags)
    case 'status':
      return commandStatus(flags)
    case 'plan':
      return commandPlan(flags)
    case 'execute':
      return commandExecute(flags)
    case 'resume':
      return commandSetStatus(flags, 'active')
    case 'done':
      return commandSetStatus(flags, 'done')
    case 'show':
      return commandShow(flags)
    case 'audit':
      return commandAudit(flags)
    case 'export':
      return commandExport(flags)
    case 'hook':
      return commandHook(positional, flags)
    case 'mcp':
      return commandMcp(flags)
    default:
      process.stderr.write(`unknown command: ${command}\n\n${HELP}`)
      return 2
  }
}
