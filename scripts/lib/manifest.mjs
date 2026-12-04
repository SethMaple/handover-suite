/**
 * Shared file inventory for `scripts/checksums.mjs` and `tests/repo.test.mjs`.
 *
 * One definition of "which files ship" keeps the generated `CHECKSUMS.txt` and
 * the test that validates it from drifting apart.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const MANIFEST = 'CHECKSUMS.txt'

export const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.verify-tmp',
  'dist',
  'build',
  'out',
  'coverage',
])

export const SKIP_FILE_RES = [
  /(^|\/)\.DS_Store$/,
  /(^|\/)Thumbs\.db$/,
  /(^|\/)desktop\.ini$/,
  /\.bak(-|$)/,
  /\.tmp-/,
  /\.tgz$/,
  /\.tar\.gz$/,
  /(^|\/)npm-debug\.log/,
]

/** Repo-relative POSIX paths of every file that ships, sorted. */
export function listShippedFiles(root = ROOT) {
  const out = []
  walk(root, out, root)
  return out.sort()
}

function walk(dir, out, root) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    const rel = relative(root, full).split(sep).join(posix.sep)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(full, out, root)
    } else if (entry.isFile()) {
      if (rel === MANIFEST) continue
      if (SKIP_FILE_RES.some((re) => re.test(rel))) continue
      out.push(rel)
    }
  }
}

export function sha256Of(rel, root = ROOT) {
  return createHash('sha256').update(readFileSync(join(root, rel))).digest('hex')
}

/**
 * `sha256sum` compatible manifest text: `<hex>  <path>` per line, LF endings,
 * sorted by path so regenerating it is deterministic.
 */
export function buildManifest(root = ROOT) {
  const files = listShippedFiles(root)
  const lines = files.map((rel) => `${sha256Of(rel, root)}  ${rel}`)
  return { files, lines, text: `${lines.join('\n')}\n` }
}
