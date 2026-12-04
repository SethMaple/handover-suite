import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyState, parseJournal, renderJournal, validateJournal, validateState, canTransition, transition, SECTIONS } from '../src/core/spec.js'

function filledState() {
  const state = emptyState({ project: 'demo', agent: 'claude-code', model: 'm', now: '2026-01-01T00:00:00.000Z' })
  state.goal = 'ship a cross-agent handover tool'
  state.finalGoal = 'three agents run it'
  state.progress = { summary: 'core done', completed: ['CLI'], remaining: ['docs'] }
  state.latestTask = {
    summary: 'writing tests',
    completion: 'spec tests done, MCP test pending',
    verified: ['spec roundtrip'],
    pending: ['MCP test'],
    blockedBy: null,
  }
  state.nextSteps = [{ id: 's1', action: 'write MCP test', files: ['test/mcp.test.js'] }]
  state.constraints = ['no secrets']
  state.acceptance = [{ criterion: 'tests pass', met: false }]
  state.risks = [{ risk: 'client drift', trigger: 'new client version', mitigation: 'integration tests' }]
  return state
}

test('renders all 12 sections and parses them back', () => {
  const state = filledState()
  const markdown = renderJournal(state)
  const parsed = parseJournal(markdown)
  assert.equal(Object.keys(parsed.sections).length, 12)
  assert.equal(parsed.frontmatter.handover, '1.0')
  assert.match(parsed.sections[4].body, /writing tests/)
  assert.match(parsed.sections[5].body, /spec tests done/)
  assert.deepEqual(parsed.frontmatter.project, 'demo')
})

test('accepts English headings', () => {
  const markdown = renderJournal(filledState(), { lang: 'en' })
  const report = validateJournal(markdown)
  assert.equal(report.ok, true, report.errors.join('; '))
  assert.equal(report.unexpectedTitle.length, 0)
})

test('rejects a journal missing sections or with empty required sections', () => {
  const markdown = renderJournal(filledState()).replace(/## 5\.[\s\S]*?(?=## 6\.)/, '')
  const report = validateJournal(markdown)
  assert.equal(report.ok, false)
  assert.ok(report.missing.includes(5))
  assert.ok(report.errors.some((error) => error.includes('section 5')))
})

test('state validation requires latest task and completion', () => {
  const state = filledState()
  state.latestTask = { summary: '', completion: '', verified: [], pending: [] }
  const report = validateState(state)
  assert.equal(report.ok, false)
  assert.deepEqual(report.errors.map((error) => error.field).sort(), ['latestTask.completion', 'latestTask.summary'])
})

test('state validation requires at least one next step', () => {
  const state = filledState()
  state.nextSteps = []
  const report = validateState(state)
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((error) => error.field === 'nextSteps'))
})

test('blocked status requires blockedBy', () => {
  const state = filledState()
  state.status = 'blocked'
  state.latestTask.blockedBy = ''
  const report = validateState(state)
  assert.ok(report.errors.some((error) => error.field === 'latestTask.blockedBy'))
})

test('state machine allows the documented transitions only', () => {
  assert.equal(canTransition('active', 'handed-over'), true)
  assert.equal(canTransition('handed-over', 'active'), true)
  assert.equal(canTransition('done', 'handed-over'), false)
  assert.throws(() => transition({ ...filledState(), status: 'done' }, 'handed-over'))
  assert.equal(transition({ ...filledState(), status: 'handed-over' }, 'active', '2026-01-02T00:00:00.000Z').status, 'active')
})

test('every section has a stable key and number', () => {
  assert.equal(SECTIONS.length, 12)
  assert.deepEqual(SECTIONS.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
})
