/**
 * handover-kit MCP server (stdio, JSON-RPC 2.0, newline-delimited).
 *
 * Zero dependencies on purpose: it must run under `npx -y handover-kit mcp`
 * in Claude Code/Desktop, Gemini CLI, Cursor, Qoder, WorkBuddy, Codex and DSH.
 */
import readline from 'node:readline'
import { createRequire } from 'node:module'
import { executeHandover } from '../core/execute.js'
import { importJournal } from '../core/import.js'
import { load, projectPaths, ageHours } from '../core/store.js'
import { parseJournal, validateJournal, validateState } from '../core/spec.js'
import { readText, exists } from '../util/fsx.js'
import path from 'node:path'

const require = createRequire(import.meta.url)
const pkg = require('../../package.json')

export const SUPPORTED_PROTOCOL = '2025-06-18'

const TOOLS = [
  {
    name: 'handover_status',
    description:
      'Read the current handover state for a project: spec conformance, status, age, latest task, next step. Read-only. Use when context is above the threshold or the user asks whether it is time to hand over.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Project root (defaults to the server working directory).' },
        ratio: { type: 'number', description: 'Optional current context usage ratio 0–1, e.g. 0.62.' },
        threshold: { type: 'number', description: 'Optional threshold, default from .handover/config.json (0.5).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'handover_plan',
    description:
      'List what is missing before a handover can be written (empty fields, missing sections, stale state) and the exact commands to fix them. Read-only.',
    inputSchema: {
      type: 'object',
      properties: { projectDir: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'handover_execute',
    description:
      'Write the handover: updates .handover/state.json, renders the 12-section journal.md, writes seed.md (the first message for the new session) and archives a copy. Does not create the new session — this server is agent-agnostic, so start the new session in your own client and send seed.md. `journal` (Markdown) or `patch` (partial state JSON) may supply the content.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string' },
        journal: { type: 'string', description: 'Full 12-section Markdown journal; parsed into state fields.' },
        patch: { type: 'object', description: 'Partial state object merged into the existing state.' },
        nextTask: { type: 'string', description: 'One concrete instruction for the new session.' },
        agent: { type: 'string', description: 'Current agent id, e.g. claude-code.' },
        model: { type: 'string', description: 'Model id to record (does not switch models).' },
        trigger: { type: 'string', enum: ['manual', 'threshold', 'degradation', 'goal-drift', 'schedule'] },
        ratio: { type: 'number' },
        threshold: { type: 'number' },
        allowSecrets: { type: 'boolean', description: 'Skip the credential scan. Not recommended.' },
      },
      required: ['nextTask'],
      additionalProperties: false,
    },
  },
  {
    name: 'handover_read',
    description: 'Return the current .handover/journal.md, optionally a single numbered section (1–12).',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string' },
        section: { type: 'integer', minimum: 1, maximum: 12 },
      },
      additionalProperties: false,
    },
  },
]

function text(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function fail(message) {
  return { content: [{ type: 'text', text: String(message) }], isError: true }
}

function rootOf(args) {
  return path.resolve(args?.projectDir ?? process.cwd())
}

function statusOf(root, { ratio, threshold } = {}) {
  const { state, config } = load(root)
  const limit = threshold ?? config.threshold
  const report = state ? validateState(state) : { ok: false, errors: [{ field: 'state', message: 'missing .handover/state.json' }], warnings: [] }
  const journal = readText(projectPaths(root).journal, null)
  const journalReport = journal ? validateJournal(journal) : { ok: false, errors: ['missing journal.md'], missing: [] }
  return {
    projectDir: root,
    specVersion: state?.specVersion ?? null,
    status: state?.status ?? null,
    updatedAt: state?.updatedAt ?? null,
    ageHours: ageHours(state?.updatedAt),
    handovers: state?.handovers?.length ?? 0,
    latestTask: state?.latestTask?.summary ?? null,
    completion: state?.latestTask?.completion ?? null,
    nextStep: state?.nextSteps?.[0]?.action ?? null,
    stateValid: report.ok,
    stateErrors: report.errors,
    journalValid: journalReport.ok,
    journalErrors: journalReport.errors,
    ratio: typeof ratio === 'number' ? ratio : null,
    threshold: limit,
    shouldHandover: typeof ratio === 'number' ? ratio >= limit : null,
    hasJournal: journal !== null,
  }
}

function planOf(root) {
  const { state, journal, config } = load(root)
  const missing = []
  if (!state) {
    missing.push({ field: '.handover/state.json', fix: 'handover-kit init' })
    return { projectDir: root, ready: false, missing }
  }
  const report = validateState(state)
  for (const item of report.errors) missing.push({ field: item.field || 'state', fix: item.message })
  const journalReport = journal ? validateJournal(journal) : { missing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], empty: [] }
  for (const n of journalReport.missing ?? []) missing.push({ field: `journal section ${n}`, fix: 'regenerate with `handover-kit execute`' })
  const hours = ageHours(state.updatedAt)
  if (hours !== null && config.staleAfterHours && hours > config.staleAfterHours) {
    missing.push({ field: 'freshness', fix: `last update ${hours}h ago; refresh before handing over` })
  }
  return {
    projectDir: root,
    ready: missing.length === 0,
    missing,
    nextStep: state.nextSteps?.[0]?.action ?? null,
    warnings: report.warnings,
  }
}

export function callTool(name, args = {}, defaultRoot) {
  const root = rootOf({ ...args, projectDir: args.projectDir ?? defaultRoot })
  if (name === 'handover_status') return text(statusOf(root, args))
  if (name === 'handover_plan') return text(planOf(root))
  if (name === 'handover_read') {
    const journal = readText(projectPaths(root).journal, null)
    if (journal === null) return fail(`no journal under ${root}`)
    if (!args.section) return text(journal)
    const parsed = parseJournal(journal)
    const section = parsed.sections[args.section]
    return section ? text(section.body) : fail(`section ${args.section} not found`)
  }
  if (name === 'handover_execute') {
    try {
      let patch = args.patch ?? {}
      if (args.journal) {
        const imported = importJournal(args.journal)
        patch = { ...imported, ...patch, latestTask: { ...imported.latestTask, ...(patch.latestTask ?? {}) } }
      }
      const current = load(root).state
      if (!current) throw new Error('missing .handover/state.json — run `handover-kit init` first')
      patch = {
        ...patch,
        session: {
          ...(current.session ?? {}),
          ...(patch.session ?? {}),
          ...(args.agent ? { agent: args.agent } : {}),
          ...(args.model ? { model: args.model } : {}),
        },
        trigger: {
          kind: args.trigger ?? 'manual',
          ...(args.ratio !== undefined ? { ratio: args.ratio } : {}),
          ...(args.threshold !== undefined ? { threshold: args.threshold } : {}),
        },
      }
      const result = executeHandover(root, patch, {
        nextTask: args.nextTask,
        allowSecrets: args.allowSecrets === true,
        mode: 'embed',
      })
      return text({
        ok: true,
        status: result.state.status,
        paths: result.paths,
        archive: result.archive,
        warnings: result.warnings,
        seed: result.seed,
        next: 'Open a new session in your client and send the `seed` text as its first message.',
      })
    } catch (error) {
      return fail(error.message)
    }
  }
  return fail(`unknown tool: ${name}`)
}

export function handleMessage(message, { root } = {}) {
  const { id, method, params } = message ?? {}
  if (!method) return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'invalid request' } }
  const base = { jsonrpc: '2.0', id: id ?? null }
  if (method === 'initialize') {
    return {
      ...base,
      result: {
        protocolVersion: params?.protocolVersion ?? SUPPORTED_PROTOCOL,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: { name: 'handover-kit', version: pkg.version },
        instructions:
          'Agent-agnostic session handover. Call handover_status when context passes the threshold, handover_plan to see what is missing, handover_execute to write .handover/journal.md + seed.md, then start a new session in your own client and send seed.md.',
      },
    }
  }
  if (method.startsWith('notifications/')) return null
  if (method === 'ping') return { ...base, result: {} }
  if (method === 'tools/list') return { ...base, result: { tools: TOOLS } }
  if (method === 'tools/call') {
    const name = params?.name
    if (!TOOLS.some((tool) => tool.name === name)) {
      return { ...base, error: { code: -32602, message: `unknown tool: ${name}` } }
    }
    return { ...base, result: callTool(name, params?.arguments ?? {}, root) }
  }
  if (method === 'resources/list') {
    return {
      ...base,
      result: {
        resources: [
          { uri: 'handover://journal', name: 'Handover journal', mimeType: 'text/markdown' },
          { uri: 'handover://state', name: 'Handover state (JSON)', mimeType: 'application/json' },
        ],
      },
    }
  }
  if (method === 'resources/read') {
    const rootDir = path.resolve(root ?? process.cwd())
    const uri = params?.uri
    const file = uri === 'handover://journal' ? projectPaths(rootDir).journal : uri === 'handover://state' ? projectPaths(rootDir).state : null
    if (!file) return { ...base, error: { code: -32602, message: `unknown resource: ${uri}` } }
    if (!exists(file)) return { ...base, error: { code: -32002, message: `resource not available: ${uri}` } }
    return {
      ...base,
      result: { contents: [{ uri, mimeType: file.endsWith('.json') ? 'application/json' : 'text/markdown', text: readText(file, '') }] },
    }
  }
  if (method === 'prompts/list') return { ...base, result: { prompts: [] } }
  return { ...base, error: { code: -32601, message: `method not found: ${method}` } }
}

/** Start the stdio server. Resolves when stdin closes. */
export function startServer({ root = process.cwd(), input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, terminal: false })
  const send = (value) => output.write(`${JSON.stringify(value)}\n`)
  return new Promise((resolve) => {
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let message
      try {
        message = JSON.parse(trimmed)
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })
        return
      }
      try {
        const response = handleMessage(message, { root })
        if (response) send(response)
      } catch (error) {
        process.stderr.write(`handover-kit mcp: ${error.stack ?? error}\n`)
        if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: String(error.message ?? error) } })
      }
    })
    rl.on('close', resolve)
  })
}

/** Tiny client used by tests and `handover-kit mcp --selftest`. */
export async function selfTest(root) {
  const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: SUPPORTED_PROTOCOL } }, { root })
  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { root })
  const status = handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'handover_status', arguments: {} } }, { root })
  return { init, tools: list.result.tools.map((tool) => tool.name), status: status.result }
}
