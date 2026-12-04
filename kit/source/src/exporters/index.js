import path from 'node:path'
import { deepMerge, exists, readJson, readText, relPath, writeJson, writeText, upsertBlock } from '../util/fsx.js'
import { BEGIN, END, claudeMdBlock, cursorRule, ruleBlock, skillMarkdown } from './rules.js'

export const TARGETS = ['agents', 'claude', 'gemini', 'cursor', 'qoder', 'codex', 'skills', 'all']

export const DESCRIPTIONS = {
  agents: 'AGENTS.md — Codex, Cursor, and other AGENTS.md-aware agents',
  claude: 'CLAUDE.md + .mcp.json + .claude/settings.json hooks + .claude/skills/handover/SKILL.md',
  gemini: 'GEMINI.md + .gemini/settings.json (mcpServers)',
  cursor: '.cursor/rules/handover.mdc + .cursor/mcp.json',
  qoder: '.qoder/rules/handover.md + .qoder/mcp.json (experimental)',
  codex: 'AGENTS.md plus a ~/.codex/config.toml snippet printed to stdout',
  skills: '.handover/skills/handover/SKILL.md (portable Agent Skills package)',
}

export const DEFAULT_MCP = { command: 'npx', args: ['-y', 'handover-kit', 'mcp'] }

function record(files, file, action, root, extra = {}) {
  const item = { path: relPath(root, file), action, ...extra }
  files.push(item)
  return item
}

function writeGuarded(root, file, content, { force = false, dryRun = false } = {}) {
  const current = readText(file)
  if (current === content) return 'unchanged'
  if (current !== null && !current.includes('handover-kit') && !force) return 'skipped'
  if (!dryRun) writeText(file, content)
  return current === null ? 'created' : 'updated'
}

function ensureBlock(root, file, block, options) {
  const current = readText(file, '')
  const next = upsertBlock(current, block, { begin: BEGIN, end: END })
  if (next === current) return 'unchanged'
  if (!options.dryRun) writeText(file, next)
  return current.length === 0 ? 'created' : 'updated'
}

function ensureJson(root, file, patch, options) {
  const current = readJson(file, null)
  const next = current === null ? patch : deepMerge(current, patch)
  if (current !== null && JSON.stringify(current) === JSON.stringify(next)) return 'unchanged'
  if (!options.dryRun) writeJson(file, next)
  return current === null ? 'created' : 'updated'
}

/** Add our MCP server without touching other servers. */
function ensureMcpServer(root, file, options) {
  const current = readJson(file, {})
  const servers = { ...(current.mcpServers ?? {}) }
  const ours = servers.handover
  if (ours && !(ours.args ?? []).some((arg) => String(arg).includes('handover-kit'))) {
    // Another tool already owns the name — do not silently replace it.
    return { action: 'conflict', file }
  }
  servers.handover = options.mcp ?? DEFAULT_MCP
  const next = { ...current, mcpServers: servers }
  if (JSON.stringify(current) === JSON.stringify(next)) return { action: 'unchanged', file }
  if (!options.dryRun) writeJson(file, next)
  return { action: current.mcpServers ? 'updated' : 'created', file }
}

const HOOK_EVENTS = {
  SessionStart: { timeout: 15 },
  PreCompact: { timeout: 20 },
}

/** Append Claude Code hook groups; keep any hooks the user already has. */
function ensureClaudeHooks(root, file, options) {
  const current = readJson(file, {})
  const hooks = { ...(current.hooks ?? {}) }
  let changed = false
  for (const [event, meta] of Object.entries(HOOK_EVENTS)) {
    const existing = Array.isArray(hooks[event]) ? hooks[event] : []
    if (existing.some((group) => JSON.stringify(group).includes('handover-kit'))) continue
    const command = `${options.command} hook ${event === 'SessionStart' ? 'session-start' : 'pre-compact'}`
    hooks[event] = [...existing, { hooks: [{ type: 'command', command, timeout: meta.timeout }] }]
    changed = true
  }
  if (!changed) return { action: 'unchanged', file }
  const next = { ...current, hooks }
  if (!options.dryRun) writeJson(file, next)
  return { action: current.hooks ? 'updated' : 'created', file }
}

export function exportTargets(root, targets, options = {}) {
  const list = targets.includes('all') ? TARGETS.filter((t) => t !== 'all') : targets
  const unknown = list.filter((t) => !TARGETS.includes(t))
  if (unknown.length) throw new Error(`unknown target(s): ${unknown.join(', ')} — expected ${TARGETS.join('|')}`)

  const ctx = {
    force: Boolean(options.force),
    dryRun: Boolean(options.dryRun),
    command: options.command ?? 'npx -y handover-kit',
    lang: options.lang ?? 'zh',
    mcp: options.mcp ?? DEFAULT_MCP,
  }
  const files = []
  const notes = []
  const block = ruleBlock({ command: ctx.command, lang: ctx.lang })

  for (const target of list) {
    if (target === 'agents' || target === 'codex') {
      record(files, path.join(root, 'AGENTS.md'), ensureBlock(root, path.join(root, 'AGENTS.md'), block, ctx), root)
    }
    if (target === 'codex') {
      notes.push(
        [
          'Codex: add this to ~/.codex/config.toml (not merged automatically):',
          '',
          '[mcp_servers.handover]',
          `command = "${options.mcpCommand ?? 'npx'}"`,
          `args = ["-y", "handover-kit", "mcp"]`,
        ].join('\n'),
      )
    }
    if (target === 'claude') {
      const claudeMd = path.join(root, 'CLAUDE.md')
      record(files, claudeMd, ensureBlock(root, claudeMd, claudeMdBlock({ command: ctx.command }), ctx), root)
      const mcp = ensureMcpServer(root, path.join(root, '.mcp.json'), ctx)
      record(files, mcp.file, mcp.action, root)
      const hooks = ensureClaudeHooks(root, path.join(root, '.claude', 'settings.json'), { ...ctx, command: 'npx -y handover-kit' })
      record(files, hooks.file, hooks.action, root)
      const skill = path.join(root, '.claude', 'skills', 'handover', 'SKILL.md')
      record(files, skill, writeGuarded(root, skill, `${skillMarkdown({ command: ctx.command })}\n`, ctx), root)
    }
    if (target === 'gemini') {
      const geminiMd = path.join(root, 'GEMINI.md')
      record(files, geminiMd, ensureBlock(root, geminiMd, block, ctx), root, { note: 'GEMINI.md is read by Gemini CLI' })
      const mcp = ensureMcpServer(root, path.join(root, '.gemini', 'settings.json'), ctx)
      record(files, mcp.file, mcp.action, root)
    }
    if (target === 'cursor') {
      const rule = path.join(root, '.cursor', 'rules', 'handover.mdc')
      record(files, rule, writeGuarded(root, rule, `${cursorRule({ command: ctx.command })}\n`, ctx), root)
      const mcp = ensureMcpServer(root, path.join(root, '.cursor', 'mcp.json'), ctx)
      record(files, mcp.file, mcp.action, root)
    }
    if (target === 'qoder') {
      const rule = path.join(root, '.qoder', 'rules', 'handover.md')
      record(files, rule, writeGuarded(root, rule, `${block}\n`, ctx), root, { note: 'experimental — verify the rules directory for your Qoder build' })
      const mcp = ensureMcpServer(root, path.join(root, '.qoder', 'mcp.json'), ctx)
      record(files, mcp.file, mcp.action, root, { note: 'experimental' })
    }
    if (target === 'skills') {
      const skill = path.join(root, '.handover', 'skills', 'handover', 'SKILL.md')
      record(files, skill, writeGuarded(root, skill, `${skillMarkdown({ command: ctx.command })}\n`, ctx), root)
    }
  }

  const skipped = files.filter((f) => f.action === 'skipped')
  if (skipped.length) {
    notes.push(`${skipped.length} file(s) skipped because they exist and were not created by handover-kit; re-run with --force to overwrite.`)
  }
  return { files, notes }
}

/** Look at the repo and suggest which targets make sense. */
export function detectTargets(root) {
  const detected = []
  const check = (file) => exists(path.join(root, file))
  if (check('AGENTS.md') || check('codex.md')) detected.push('agents')
  if (check('CLAUDE.md') || check('.claude') || check('.mcp.json')) detected.push('claude')
  if (check('GEMINI.md') || check('.gemini')) detected.push('gemini')
  if (check('.cursor')) detected.push('cursor')
  if (check('.qoder')) detected.push('qoder')
  if (check('.handover/skills')) detected.push('skills')
  return detected
}
