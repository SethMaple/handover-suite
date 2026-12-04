#!/usr/bin/env node
/**
 * Keep every version string in this repository in step with `VERSION`.
 *
 *   node scripts/check-version.mjs           # report and fail on any mismatch
 *   node scripts/check-version.mjs --check   # same (explicit form used by CI)
 *   node scripts/check-version.mjs --write   # rewrite package.json versions
 *
 * The suite uses one fixed version for both parts: `VERSION` is the single
 * source of truth, and `package.json` files copy it. See CONTRIBUTING.md.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const WRITE = process.argv.includes('--write')
const PIN_FILES = [
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'docs/PUBLISHING.md',
  'docs/INSTALL.zh-CN.md',
  'docs/AGENT-INSTALL.md',
  'kit/source/README.md',
  'kit/source/README.zh-CN.md',
  'kit/source/docs/INTEGRATIONS.md',
  'kit/source/docs/SECURITY.md',
]

const problems = []
const fixes = []

function read(rel) {
  return readFileSync(join(ROOT, rel), 'utf8')
}

function version() {
  const v = read('VERSION').trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v)) {
    problems.push(`VERSION is not a semver string: ${JSON.stringify(v)}`)
  }
  return v
}

const want = version()

// --- 1. package.json files -------------------------------------------------
for (const rel of ['package.json', 'kit/source/package.json']) {
  const raw = read(rel)
  const pkg = JSON.parse(raw)
  if (pkg.version !== want) {
    if (WRITE) {
      const next = raw.replace(
        /("version"\s*:\s*")[^"]*(")/,
        (_, a, b) => `${a}${want}${b}`,
      )
      writeFileSync(join(ROOT, rel), next)
      fixes.push(`${rel}: ${pkg.version} -> ${want}`)
    } else {
      problems.push(`${rel}: version is ${pkg.version}, VERSION says ${want}`)
    }
  }
}

// --- 2. pinned versions in docs -------------------------------------------
const PIN_RE = /handover-kit@(\d+\.\d+\.\d+)/g
for (const rel of PIN_FILES) {
  let text
  try {
    text = read(rel)
  } catch {
    continue
  }
  for (const match of text.matchAll(PIN_RE)) {
    if (match[1] !== want) {
      problems.push(`${rel}: pins ${match[0]}, VERSION says ${want}`)
    }
  }
}

// --- 3. changelog has an entry for this version ---------------------------
const changelog = read('CHANGELOG.md')
if (!new RegExp(`^##\\s+\\[?${want.replace(/\./g, '\\.')}\\]?\\s*$`, 'm').test(changelog)) {
  problems.push(`CHANGELOG.md has no "## ${want}" section`)
}

// --- 4. report -------------------------------------------------------------
for (const fix of fixes) console.log(`  fixed  ${fix}`)
if (problems.length > 0) {
  console.error('')
  for (const problem of problems) console.error(`  FAIL  ${problem}`)
  console.error(`\n版本不一致（${relative(ROOT, join(ROOT, 'VERSION'))} = ${want}）。`)
  console.error('改 VERSION，然后跑：node scripts/check-version.mjs --write')
  process.exit(1)
}
console.log(`版本一致：${want}（VERSION / package.json × 2 / CHANGELOG / 文档里的固定版本引用）`)
