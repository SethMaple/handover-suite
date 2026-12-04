import fs from 'node:fs'
import path from 'node:path'

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

export function readText(file, fallback = null) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}

export function readJson(file, fallback = null) {
  const text = readText(file)
  if (text === null) return fallback
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${file}: invalid JSON (${error.message})`)
  }
}

/** Write via a temp file in the same directory, then rename (atomic on POSIX). */
export function writeText(file, text) {
  ensureDir(path.dirname(file))
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

export function writeJson(file, value) {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function exists(file) {
  try {
    fs.accessSync(file)
    return true
  } catch {
    return false
  }
}

export function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

/** Recursively drop undefined so tool output stays lossless-JSON safe. */
export function compact(value) {
  if (Array.isArray(value)) return value.map(compact)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      out[key] = compact(entry)
    }
    return out
  }
  return value
}

/**
 * Deep-merge `patch` into `base` without dropping unrelated keys.
 * Objects merge recursively; arrays and scalars from the patch win.
 */
export function deepMerge(base, patch) {
  if (Array.isArray(base) && Array.isArray(patch)) return patch
  if (base && patch && typeof base === 'object' && typeof patch === 'object' && !Array.isArray(base) && !Array.isArray(patch)) {
    const out = { ...base }
    for (const [key, entry] of Object.entries(patch)) {
      out[key] = key in out ? deepMerge(out[key], entry) : entry
    }
    return out
  }
  return patch
}

/**
 * Insert or replace a marker-delimited block inside a text file.
 * Existing content outside the markers is preserved byte for byte.
 */
export function upsertBlock(text, block, { begin, end }) {
  const start = text.indexOf(begin)
  const stop = text.indexOf(end)
  if (start !== -1 && stop !== -1 && stop > start) {
    const before = text.slice(0, start)
    const after = text.slice(stop + end.length)
    return `${before}${block}${after}`
  }
  const base = text.endsWith('\n') || text.length === 0 ? text : `${text}\n`
  const prefix = base.length === 0 ? '' : base.endsWith('\n\n') ? base : `${base}\n`
  return `${prefix}${block}\n`
}

export function toPosix(p) {
  return p.split(path.sep).join('/')
}

/** Path relative to root, always POSIX style, never leaking absolute paths. */
export function relPath(root, target) {
  return toPosix(path.relative(root, target)) || '.'
}
