/**
 * handover-spec 1.0 — the 12-section journal and the state object.
 *
 * The journal is for humans and LLM readers; state.json is for tooling.
 * Both are derived from one state object so they cannot drift.
 */
import { compact } from '../util/fsx.js'

export const SPEC_VERSION = '1.0'

export const SECTIONS = [
  { n: 1, key: 'goal', zh: '项目目标', en: 'Project goal' },
  { n: 2, key: 'finalGoal', zh: '最终目标', en: 'Final goal' },
  { n: 3, key: 'completed', zh: '已完成阶段', en: 'Completed phases' },
  { n: 4, key: 'latestTask', zh: '最近任务内容', en: 'Latest task', required: true },
  { n: 5, key: 'completion', zh: '最近任务完成程度', en: 'Completion status', required: true },
  { n: 6, key: 'progress', zh: '当前进度', en: 'Current progress' },
  { n: 7, key: 'modules', zh: '活跃模块', en: 'Active modules' },
  { n: 8, key: 'decisions', zh: '关键决策', en: 'Key decisions' },
  { n: 9, key: 'next', zh: '后续计划', en: 'Next steps' },
  { n: 10, key: 'constraints', zh: '合规准则', en: 'Constraints' },
  { n: 11, key: 'acceptance', zh: '验收标准', en: 'Acceptance criteria' },
  { n: 12, key: 'risks', zh: '风险预警', en: 'Risks' },
]

export const STATUSES = ['active', 'handover-requested', 'handed-over', 'blocked', 'done']
export const TRIGGERS = ['manual', 'threshold', 'degradation', 'goal-drift', 'schedule']

const LABELS = {
  zh: {
    title: '工作交接',
    completed: '已完成',
    remaining: '未完成',
    blocked: '卡点',
    none: '无',
    verified: '已验证',
    pending: '待验证',
    todo: '待办',
  },
  en: {
    title: 'Work handover',
    completed: 'Done',
    remaining: 'Remaining',
    blocked: 'Blocked by',
    none: 'None',
    verified: 'Verified',
    pending: 'Unverified',
    todo: 'Todo',
  },
}

export function labels(lang = 'zh') {
  return LABELS[lang] ?? LABELS.zh
}

export function heading(segment, lang = 'zh') {
  return `## ${segment.n}. ${lang === 'en' ? segment.en : segment.zh}`
}

/** A blank, schema-valid state object. */
export function emptyState({ project = 'unnamed', agent = 'unknown', model = '', now = new Date().toISOString() } = {}) {
  return {
    specVersion: SPEC_VERSION,
    project: { name: project },
    status: 'active',
    goal: '',
    finalGoal: '',
    session: compact({ agent, model, reasoningEffort: undefined, id: undefined }),
    createdAt: now,
    updatedAt: now,
    trigger: { kind: 'manual' },
    progress: { summary: '', completed: [], remaining: [] },
    latestTask: { summary: '', completion: '', verified: [], pending: [], blockedBy: null },
    nextSteps: [],
    decisions: [],
    modules: [],
    constraints: [],
    acceptance: [],
    risks: [],
    artifacts: [],
    handovers: [],
  }
}

function bullets(items, render, empty) {
  if (!Array.isArray(items) || items.length === 0) return empty
  return items.map((item) => `- ${render(item)}`).join('\n')
}

function sectionBodies(state, lang) {
  const L = labels(lang)
  const p = state.progress ?? {}
  const t = state.latestTask ?? {}
  return {
    1: state.goal || '',
    2: state.finalGoal || '',
    3: bullets(p.completed, (item) => (typeof item === 'string' ? item : `${item.phase ?? ''}：${item.detail ?? ''}`), L.none),
    4: t.summary || '',
    5: [
      ...(t.completion ? [t.completion, ''] : []),
      `- ${L.completed}：${(t.verified ?? []).length ? t.verified.join('；') : L.none}`,
      `- ${L.remaining}：${(t.pending ?? []).length ? t.pending.join('；') : L.none}`,
      `- ${L.blocked}：${t.blockedBy || L.none}`,
    ].join('\n').trim(),
    6: p.summary || '',
    7: bullets(
      state.modules,
      (m) => `\`${m.path}\`：${m.role ?? ''}${m.state ? `（${m.state}）` : ''}`,
      L.none,
    ),
    8: bullets(
      state.decisions,
      (d) => `${d.decision}${d.reason ? ` ｜ 理由：${d.reason}` : ''}${d.impact ? ` ｜ 影响：${d.impact}` : ''}`,
      L.none,
    ),
    9: (state.nextSteps ?? []).length
      ? state.nextSteps
          .map((step, index) => `${index + 1}. ${step.action}${step.files?.length ? `（${step.files.join(', ')}）` : ''}${step.command ? ` — \`${step.command}\`` : ''}`)
          .join('\n')
      : L.none,
    10: bullets(state.constraints, (item) => (typeof item === 'string' ? item : `${item.rule ?? ''}${item.reason ? `（${item.reason}）` : ''}`), L.none),
    11: (state.acceptance ?? []).length
      ? state.acceptance.map((item) => `- [${item.met ? 'x' : ' '}] ${item.criterion}`).join('\n')
      : L.none,
    12: bullets(
      state.risks,
      (r) => `${r.risk}${r.trigger ? ` ｜ 触发条件：${r.trigger}` : ''}${r.mitigation ? ` ｜ 应对：${r.mitigation}` : ''}`,
      L.none,
    ),
  }
}

/** Render state into the canonical 12-section journal. */
export function renderJournal(state, { lang = 'zh' } = {}) {
  const L = labels(lang)
  const pairs = [
    ['handover', SPEC_VERSION],
    ['status', state.status ?? 'active'],
    ['project', state.project?.name],
    ['agent', state.session?.agent],
    ['model', state.session?.model],
    ['trigger', state.trigger?.kind],
    ['createdAt', state.createdAt],
    ['updatedAt', state.updatedAt],
  ]
  const front = ['---', ...pairs.filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`), '---', '']
  const bodies = sectionBodies(state, lang)
  const parts = [...front, `# ${L.title}`, '']
  for (const segment of SECTIONS) {
    parts.push(heading(segment, lang), '', String(bodies[segment.n] ?? '').trim() || L.none, '')
  }
  return `${parts.join('\n').trimEnd()}\n`
}

function parseFrontmatter(text) {
  if (!text.startsWith('---\n')) return { data: {}, body: text }
  const end = text.indexOf('\n---', 4)
  if (end === -1) return { data: {}, body: text }
  const data = {}
  for (const line of text.slice(4, end).split('\n')) {
    const at = line.indexOf(':')
    if (at === -1) continue
    data[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return { data, body: text.slice(text.indexOf('\n', end + 4) + 1) }
}

/** Parse a journal into frontmatter plus `{ [sectionNumber]: { title, body } }`. */
export function parseJournal(markdown) {
  const { data, body } = parseFrontmatter(String(markdown ?? ''))
  const sections = {}
  const lines = body.split('\n')
  let current = null
  for (const line of lines) {
    const match = /^##\s+(\d{1,2})\.\s*(.*)$/.exec(line.trimEnd())
    if (match) {
      const n = Number(match[1])
      current = { number: n, title: match[2].trim(), body: [] }
      sections[n] = { title: current.title, body: '' }
      continue
    }
    if (current && /^#\s/.test(line)) {
      current = null
      continue
    }
    if (current) sections[current.number].lines = sections[current.number].lines ?? []
    if (current) sections[current.number].lines.push(line)
  }
  for (const value of Object.values(sections)) {
    value.body = (value.lines ?? []).join('\n').trim()
    delete value.lines
  }
  return { frontmatter: data, sections }
}

const ALIASES = {
  1: ['项目目标', 'project goal', 'goal'],
  2: ['最终目标', 'final goal', 'definition of done'],
  3: ['已完成阶段', 'completed phases', 'completed'],
  4: ['最近任务内容', 'latest task', 'current task'],
  5: ['最近任务完成程度', 'completion status', 'completion'],
  6: ['当前进度', 'current progress', 'progress'],
  7: ['活跃模块', 'active modules', 'modules'],
  8: ['关键决策', 'key decisions', 'decisions'],
  9: ['后续计划', 'next steps', 'plan'],
  10: ['合规准则', 'constraints', 'rules'],
  11: ['验收标准', 'acceptance criteria', 'acceptance'],
  12: ['风险预警', 'risks', 'risk'],
}

export function matchSection(number, title) {
  const normalized = String(title ?? '').trim().toLowerCase()
  return (ALIASES[number] ?? []).some((alias) => normalized === alias.toLowerCase())
}

/** Validate journal structure. Missing sections are errors; empty required ones too. */
export function validateJournal(markdown) {
  const parsed = parseJournal(markdown)
  const missing = []
  const empty = []
  const wrongTitle = []
  for (const segment of SECTIONS) {
    const found = parsed.sections[segment.n]
    if (!found) {
      missing.push(segment.n)
      continue
    }
    if (!matchSection(segment.n, found.title)) wrongTitle.push(segment.n)
    if (!found.body) empty.push(segment.n)
  }
  const errors = []
  if (missing.length) errors.push(`missing sections: ${missing.join(', ')}`)
  for (const segment of SECTIONS.filter((s) => s.required && missing.includes(s.n))) {
    errors.push(`section ${segment.n} (${segment.key}) is required`)
  }
  for (const segment of SECTIONS.filter((s) => s.required)) {
    if (empty.includes(segment.n)) errors.push(`section ${segment.n} (${segment.key}) must not be empty`)
  }
  if (!parsed.frontmatter.handover) errors.push('missing frontmatter field: handover')
  return {
    ok: errors.length === 0,
    errors,
    missing,
    empty,
    unexpectedTitle: wrongTitle,
    sections: parsed.sections,
    frontmatter: parsed.frontmatter,
  }
}

/** Validate the machine-readable state; returns `{ ok, errors, warnings }`. */
export function validateState(state) {
  const errors = []
  const warnings = []
  const push = (field, message) => errors.push({ field, message })

  if (!state || typeof state !== 'object') return { ok: false, errors: [{ field: '', message: 'state must be an object' }], warnings }
  if (state.specVersion !== SPEC_VERSION) push('specVersion', `expected "${SPEC_VERSION}", got ${JSON.stringify(state.specVersion)}`)
  if (!STATUSES.includes(state.status)) push('status', `must be one of ${STATUSES.join('|')}`)
  if (!state.project?.name) push('project.name', 'required')
  if (!state.goal) push('goal', 'required')
  if (!state.finalGoal) push('finalGoal', 'required')
  if (!state.progress || typeof state.progress !== 'object') push('progress', 'required object')
  if (!state.latestTask?.summary) push('latestTask.summary', 'required — the new session must know what you were doing')
  if (!state.latestTask?.completion) push('latestTask.completion', 'required — say what is verified and what is left')
  if (!Array.isArray(state.nextSteps) || state.nextSteps.length === 0) push('nextSteps', 'at least one actionable step is required')
  for (const [index, step] of (state.nextSteps ?? []).entries()) {
    if (!step.action) push(`nextSteps[${index}].action`, 'required')
  }
  if (state.status === 'blocked' && !state.latestTask?.blockedBy) push('latestTask.blockedBy', 'required when status is blocked')
  if (state.handovers !== undefined && !Array.isArray(state.handovers)) push('handovers', 'must be an array')
  if (state.acceptance !== undefined && !Array.isArray(state.acceptance)) push('acceptance', 'must be an array')
  if (!Array.isArray(state.constraints) || state.constraints.length === 0) warnings.push('constraints is empty — the new session may violate local rules')
  if (!Array.isArray(state.risks) || state.risks.length === 0) warnings.push('risks is empty')
  if (!Array.isArray(state.acceptance) || state.acceptance.length === 0) warnings.push('acceptance is empty — completion cannot be verified')
  return { ok: errors.length === 0, errors, warnings }
}

/**
 * State machine:
 *   active ──request──▶ handover-requested ──execute──▶ handed-over
 *   handed-over ──resume──▶ active        active ──finish──▶ done
 *   any status ──block──▶ blocked ──unblock──▶ active
 */
export function canTransition(from, to) {
  const table = {
    active: ['handover-requested', 'handed-over', 'blocked', 'done'],
    'handover-requested': ['handed-over', 'active', 'blocked'],
    'handed-over': ['active', 'done'],
    blocked: ['active', 'handover-requested'],
    done: ['active'],
  }
  return (table[from] ?? []).includes(to)
}

export function transition(state, to, now = new Date().toISOString()) {
  if (!STATUSES.includes(to)) throw new Error(`unknown status: ${to}`)
  if (!canTransition(state.status ?? 'active', to)) {
    throw new Error(`invalid transition: ${state.status} -> ${to}`)
  }
  return { ...state, status: to, updatedAt: now }
}
