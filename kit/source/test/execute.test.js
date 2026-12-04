import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initProject, load, projectPaths } from '../src/core/store.js'
import { executeHandover } from '../src/core/execute.js'
import { audit } from '../src/core/audit.js'
import { importJournal } from '../src/core/import.js'

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'))
}

const patch = {
  goal: 'cross-agent handover',
  finalGoal: 'usable by three agents',
  progress: { summary: 'core done', completed: ['CLI'], remaining: [] },
  latestTask: { summary: 'wiring execute', completion: 'written, needs verification', verified: ['unit test'], pending: ['manual run'] },
  nextSteps: [{ id: 's1', action: 'run the demo', files: [] }],
  constraints: ['no secrets'],
}

test('init scaffolds state, journal, config and gitignore', () => {
  const root = tempProject()
  const { created } = initProject(root, { project: 'demo', now: '2026-01-01T00:00:00.000Z' })
  assert.equal(created.length, 4)
  const { state, journal } = load(root)
  assert.equal(state.project.name, 'demo')
  assert.match(journal, /## 12\. 风险预警/)
})

test('execute refuses an incomplete handover with field names', () => {
  const root = tempProject()
  initProject(root)
  assert.throws(() => executeHandover(root, {}), /latestTask\.summary/)
})

test('execute writes journal, state, seed and an archive copy', () => {
  const root = tempProject()
  initProject(root, { project: 'demo' })
  const result = executeHandover(root, patch, { nextTask: 'run the demo', now: '2026-01-01T01:00:00.000Z' })
  assert.equal(result.state.status, 'handed-over')
  assert.match(result.seed, /## 下一步任务/)
  assert.match(result.seed, /run the demo/)
  assert.match(result.seed, /最近任务内容/)
  const paths = projectPaths(root)
  assert.ok(fs.existsSync(paths.seed))
  assert.ok(fs.existsSync(path.join(root, result.archive)))
  const { state } = load(root)
  assert.equal(state.handovers.length, 1)
  assert.equal(state.trigger.kind, 'manual')
})

test('execute records the trigger ratio when given', () => {
  const root = tempProject()
  initProject(root)
  const result = executeHandover(root, { ...patch, trigger: { kind: 'threshold', ratio: 0.61, threshold: 0.5 } })
  assert.equal(result.state.trigger.kind, 'threshold')
  assert.equal(result.state.trigger.ratio, 0.61)
})

test('execute refuses credential-like values unless allowed', () => {
  const root = tempProject()
  initProject(root)
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwx'
  assert.throws(() => executeHandover(root, { ...patch, latestTask: { ...patch.latestTask, summary: `token ${secret}` } }), /credential/)
  const ok = executeHandover(root, { ...patch, latestTask: { ...patch.latestTask, summary: `token ${secret}` } }, { allowSecrets: true })
  assert.equal(ok.state.status, 'handed-over')
})

test('reference mode does not embed the whole journal', () => {
  const root = tempProject()
  initProject(root)
  const result = executeHandover(root, patch, { mode: 'reference' })
  assert.match(result.seed, /先读取上面的交接文件/)
  assert.doesNotMatch(result.seed, /## 12\. 风险预警/)
})

test('audit passes a complete handover and flags a secret', () => {
  const root = tempProject()
  initProject(root)
  executeHandover(root, patch)
  const clean = load(root)
  const report = audit({ state: clean.state, journal: clean.journal, config: clean.config, checkPrivacy: false })
  assert.equal(report.ok, true, JSON.stringify(report.errors))

  const dirty = audit({
    state: clean.state,
    journal: `${clean.journal}\nsk-ant-api03-abcdefghijklmnopqrstuvwx\n`,
    config: clean.config,
    checkPrivacy: false,
  })
  assert.equal(dirty.ok, false)
  assert.equal(dirty.secrets.length, 1)
  assert.ok(dirty.secrets[0].preview.endsWith('wx'))
})

test('importJournal maps a Markdown-only handover into state fields', () => {
  const root = tempProject()
  initProject(root)
  const { journal } = executeHandover(root, patch)
  const imported = importJournal(journal)
  assert.equal(imported.goal, 'cross-agent handover')
  assert.equal(imported.latestTask.summary, 'wiring execute')
  assert.ok(imported.latestTask.verified.length > 0)
  assert.equal(imported.nextSteps[0].action, 'run the demo')
  assert.equal(imported.acceptance.length, 0)
})
