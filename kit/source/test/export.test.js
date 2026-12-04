import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exportTargets, detectTargets, TARGETS } from '../src/exporters/index.js'
import { BEGIN, END } from '../src/exporters/rules.js'

function tempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hk-export-'))
}

test('every advertised target is exported without throwing', () => {
  const root = tempProject()
  const result = exportTargets(root, TARGETS.filter((t) => t !== 'all'))
  assert.ok(result.files.length > 0)
  for (const file of result.files) {
    assert.notEqual(file.action, 'conflict', `${file.path} conflicted`)
  }
  assert.ok(fs.existsSync(path.join(root, 'AGENTS.md')))
  assert.ok(fs.existsSync(path.join(root, '.mcp.json')))
  assert.ok(fs.existsSync(path.join(root, '.gemini', 'settings.json')))
  assert.ok(fs.existsSync(path.join(root, '.cursor', 'rules', 'handover.mdc')))
})

test('AGENTS.md keeps existing content and only manages its own block', () => {
  const root = tempProject()
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Team rules\n\n- use tabs\n')
  exportTargets(root, ['agents'])
  exportTargets(root, ['agents'])
  const text = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8')
  assert.match(text, /# Team rules/)
  assert.equal(text.split(BEGIN).length - 1, 1)
  assert.equal(text.split(END).length - 1, 1)
})

test('existing MCP servers survive the merge', () => {
  const root = tempProject()
  fs.writeFileSync(
    path.join(root, '.mcp.json'),
    JSON.stringify({ mcpServers: { other: { command: 'node', args: ['other.js'] } }, theme: 'dark' }),
  )
  exportTargets(root, ['claude'])
  const config = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'))
  assert.equal(config.theme, 'dark')
  assert.equal(config.mcpServers.other.command, 'node')
  assert.deepEqual(config.mcpServers.handover.args, ['-y', 'handover-kit', 'mcp'])
})

test('existing Claude hooks are preserved and ours is added once', () => {
  const root = tempProject()
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true })
  fs.writeFileSync(
    path.join(root, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo existing' }] }] } }),
  )
  exportTargets(root, ['claude'])
  exportTargets(root, ['claude'])
  const config = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8'))
  assert.equal(config.hooks.SessionStart.length, 2)
  assert.ok(JSON.stringify(config.hooks).includes('echo existing'))
  assert.equal(JSON.stringify(config.hooks).split('handover-kit').length - 1, 2)
})

test('a foreign MCP server named handover is reported as a conflict, not replaced', () => {
  const root = tempProject()
  fs.writeFileSync(
    path.join(root, '.mcp.json'),
    JSON.stringify({ mcpServers: { handover: { command: 'node', args: ['mine.js'] } } }),
  )
  const result = exportTargets(root, ['claude'])
  const entry = result.files.find((file) => file.path === '.mcp.json')
  assert.equal(entry.action, 'conflict')
  const config = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'))
  assert.equal(config.mcpServers.handover.command, 'node')
})

test('dry-run reports files but writes nothing', () => {
  const root = tempProject()
  const result = exportTargets(root, ['agents'], { dryRun: true })
  assert.ok(result.files.every((file) => file.action !== 'unchanged'))
  assert.equal(fs.existsSync(path.join(root, 'AGENTS.md')), false)
})

test('detectTargets spots an existing Claude setup', () => {
  const root = tempProject()
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# x\n')
  fs.mkdirSync(path.join(root, '.cursor'), { recursive: true })
  assert.deepEqual(detectTargets(root), ['claude', 'cursor'])
})

test('--force overwrites a hand-written SKILL.md', () => {
  const root = tempProject()
  const skill = path.join(root, '.claude', 'skills', 'handover', 'SKILL.md')
  fs.mkdirSync(path.dirname(skill), { recursive: true })
  fs.writeFileSync(skill, 'my own skill\n')
  const skipped = exportTargets(root, ['claude'])
  assert.equal(skipped.files.find((file) => file.path.endsWith('SKILL.md')).action, 'skipped')
  const forced = exportTargets(root, ['claude'], { force: true })
  assert.equal(forced.files.find((file) => file.path.endsWith('SKILL.md')).action, 'updated')
  assert.match(fs.readFileSync(skill, 'utf8'), /name: handover/)
})
