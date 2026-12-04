import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ensureDir, readJson, readText, relPath, writeJson, writeText, exists } from '../util/fsx.js'
import { SPEC_VERSION, emptyState, renderJournal, transition } from './spec.js'

export const HANDOVER_DIR = '.handover'

export function projectPaths(root) {
  const dir = path.join(root, HANDOVER_DIR)
  return {
    root,
    dir,
    state: path.join(dir, 'state.json'),
    journal: path.join(dir, 'journal.md'),
    seed: path.join(dir, 'seed.md'),
    config: path.join(dir, 'config.json'),
    archive: path.join(dir, 'archive'),
    gitignore: path.join(dir, '.gitignore'),
  }
}

export const DEFAULT_CONFIG = {
  specVersion: SPEC_VERSION,
  threshold: 0.5,
  staleAfterHours: 24,
  language: 'zh',
  archiveLimit: 50,
}

export function loadConfig(root) {
  const paths = projectPaths(root)
  const config = readJson(paths.config, {})
  return { ...DEFAULT_CONFIG, ...config }
}

export function saveConfig(root, patch) {
  const paths = projectPaths(root)
  const next = { ...loadConfig(root), ...patch }
  writeJson(paths.config, next)
  return next
}

export function load(root) {
  const paths = projectPaths(root)
  return {
    paths,
    state: readJson(paths.state, null),
    journal: readText(paths.journal, null),
    config: loadConfig(root),
  }
}

export function initProject(root, { project, agent = 'unknown', lang = 'zh', force = false, now = new Date().toISOString() } = {}) {
  const paths = projectPaths(root)
  ensureDir(paths.archive)
  const created = []
  if (!exists(paths.state) || force) {
    const state = emptyState({ project: project ?? path.basename(path.resolve(root)), agent, now })
    // Keep the scaffold honest: an empty journal must fail `audit` until filled in.
    state.goal = '（一句话：这个项目要解决什么问题）'
    state.finalGoal = '（做完是什么样，可验收）'
    state.latestTask.summary = ''
    state.latestTask.completion = ''
    state.nextSteps = [{ id: 's1', action: '（下一步具体做什么）', files: [] }]
    writeJson(paths.state, state)
    created.push(relPath(root, paths.state))
  }
  if (!exists(paths.journal) || force) {
    const state = readJson(paths.state)
    writeText(paths.journal, renderJournal(state, { lang }))
    created.push(relPath(root, paths.journal))
  }
  if (!exists(paths.config) || force) {
    writeJson(paths.config, { ...DEFAULT_CONFIG, language: lang })
    created.push(relPath(root, paths.config))
  }
  if (!exists(paths.gitignore) || force) {
    writeText(
      paths.gitignore,
      ['# Keep the handover journal, ignore machine-local noise', 'seed.md', '*.tmp', ''].join('\n'),
    )
    created.push(relPath(root, paths.gitignore))
  }
  return { created, paths }
}

/** Change status without writing a new handover or archiving a copy. */
export function saveStatus(root, state, to, now = new Date().toISOString()) {
  const paths = projectPaths(root)
  const next = transition(state, to, now)
  writeJson(paths.state, next)
  writeText(paths.journal, renderJournal(next, { lang: loadConfig(root).language }))
  return next
}

function stamp(now) {
  return now.toISOString().replace(/[:.]/g, '-')
}

/**
 * Persist a handover: write state.json and journal.md, archive a copy, prune old
 * archives, and write seed.md (the exact message a new session should receive).
 */
export function saveHandover(root, state, { seed, now = new Date().toISOString(), keepArchives } = {}) {
  const paths = projectPaths(root)
  ensureDir(paths.archive)
  const config = loadConfig(root)
  const next = { ...state, specVersion: SPEC_VERSION, updatedAt: now }
  const journal = renderJournal(next, { lang: config.language })
  const id = next.handovers?.at(-1)?.id ?? randomUUID().slice(0, 8)
  const archiveFile = path.join(paths.archive, `${stamp(new Date(now))}-${id}.md`)
  writeJson(paths.state, next)
  writeText(paths.journal, journal)
  writeText(archiveFile, journal)
  if (seed !== undefined) writeText(paths.seed, seed)
  prune(paths.archive, keepArchives ?? config.archiveLimit)
  return { state: next, journal, archive: archiveFile, paths }
}

function prune(dir, keep) {
  if (!Number.isFinite(keep) || keep <= 0) return
  const entries = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const entry of entries.slice(keep)) {
    fs.rmSync(path.join(dir, entry.name), { force: true })
  }
}

export function ageHours(iso, now = Date.now()) {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return null
  return Math.round(((now - at) / 3_600_000) * 10) / 10
}

export function isStale(state, config, now = Date.now()) {
  const hours = ageHours(state?.updatedAt, now)
  return hours === null ? true : hours > config.staleAfterHours
}
