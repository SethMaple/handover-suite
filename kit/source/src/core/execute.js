import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { deepMerge, relPath } from '../util/fsx.js'
import { load, saveHandover, isStale } from './store.js'
import { renderSeed } from './seed.js'
import { validateState, renderJournal, SPEC_VERSION } from './spec.js'
import { scanSecrets } from './audit.js'

function dedupe(list) {
  return [...new Set((list ?? []).filter((item) => item !== undefined && item !== null && item !== ''))]
}

function formatErrors(errors) {
  return errors.map((item) => (item.field ? `${item.field}: ${item.message}` : item.message)).join('\n  - ')
}

/**
 * Persist a handover.
 *
 * `patch` may contain any subset of the state object. Arrays replace, objects
 * merge. `nextTask` overrides the first next step in the seed message.
 */
export function executeHandover(root, patch = {}, options = {}) {
  const { nextTask, mode = 'embed', now = new Date().toISOString(), allowSecrets = false, lang } = options
  const loaded = load(root)
  if (!loaded.state) {
    throw new Error(`no handover state under ${relPath(process.cwd(), path.join(root, '.handover'))} — run \`handover-kit init\` first`)
  }

  const merged = deepMerge(loaded.state, patch)
  const state = {
    ...merged,
    specVersion: SPEC_VERSION,
    status: 'handed-over',
    updatedAt: now,
    trigger: { kind: 'manual', ...(merged.trigger ?? {}) },
  }

  if (!state.goal && patch.goal === undefined && !allowSecrets) {
    // A handover without a goal is not a handover; fail early with the field name.
    const report = validateState(state)
    throw new Error(`handover state is incomplete:\n  - ${formatErrors(report.errors)}`)
  }

  const report = validateState(state)
  if (!report.ok) throw new Error(`handover state is incomplete:\n  - ${formatErrors(report.errors)}`)

  const seedText = renderSeed(state, null, {
    mode,
    journalPath: '.handover/journal.md',
    nextTask,
    lang: lang ?? loaded.config.language,
  })
  const journalForScan = JSON.stringify(state)
  const secrets = scanSecrets(journalForScan)
  if (secrets.length && !allowSecrets) {
    throw new Error(`refusing to write ${secrets.length} credential-like value(s) into the journal; remove them or pass --allow-secrets`)
  }

  const record = {
    id: randomUUID().slice(0, 8),
    at: now,
    fromSession: state.session?.id,
    toSession: state.pendingSessionId ?? undefined,
    agent: state.session?.agent,
    model: state.session?.model,
    trigger: state.trigger.kind,
    journal: '.handover/journal.md',
    summary: (state.latestTask?.summary ?? '').slice(0, 160),
  }
  state.handovers = dedupe([...(state.handovers ?? []), record])
  delete state.pendingSessionId

  // The seed embeds the journal, so render the journal before the seed.
  const language = lang ?? loaded.config.language
  const preview = renderJournal(state, { lang: language })
  const seed = renderSeed({ ...state, language }, preview, {
    mode,
    journalPath: '.handover/journal.md',
    nextTask,
    lang: language,
  })
  const saved = saveHandover(root, state, { seed, now, keepArchives: loaded.config.archiveLimit })

  return {
    state: saved.state,
    journal: saved.journal,
    seed,
    archive: relPath(root, saved.archive),
    paths: {
      dir: relPath(root, saved.paths.dir),
      state: relPath(root, saved.paths.state),
      journal: relPath(root, saved.paths.journal),
      seed: relPath(root, saved.paths.seed),
    },
    staleBefore: isStale(loaded.state, loaded.config),
    warnings: report.warnings,
  }
}
