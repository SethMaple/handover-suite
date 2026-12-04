#!/usr/bin/env node
/**
 * Generate or verify `CHECKSUMS.txt`.
 *
 *   node scripts/checksums.mjs           # rewrite CHECKSUMS.txt
 *   node scripts/checksums.mjs --check   # verify, exit 1 on any difference
 *
 * The file uses `sha256sum` output format (`<hex>  <path>`) so that
 * `sha256sum -c CHECKSUMS.txt` and `shasum -a 256 -c CHECKSUMS.txt` work
 * unchanged on Linux, macOS and Git Bash. The inventory itself lives in
 * `scripts/lib/manifest.mjs` so the tests can share it.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { MANIFEST, ROOT, buildManifest } from './lib/manifest.mjs'

const CHECK = process.argv.includes('--check')
const { files, lines, text } = buildManifest()

if (!CHECK) {
  writeFileSync(join(ROOT, MANIFEST), text)
  console.log(`已写入 ${MANIFEST}：${files.length} 个文件`)
  process.exit(0)
}

let actual
try {
  actual = readFileSync(join(ROOT, MANIFEST), 'utf8')
} catch {
  console.error(`  FAIL  没有 ${MANIFEST}，先跑：node scripts/checksums.mjs`)
  process.exit(1)
}

if (actual === text) {
  console.log(`CHECKSUMS.txt 一致：${files.length} 个文件`)
  process.exit(0)
}

const want = new Set(lines)
const have = new Set(actual.split('\n').filter(Boolean))
const missing = lines.filter((line) => !have.has(line))
const extra = [...have].filter((line) => !want.has(line))

if (missing.length > 0) {
  console.error(`  清单缺少 ${missing.length} 项（文件被新增或改动）：`)
  for (const line of missing.slice(0, 10)) console.error(`    + ${line.slice(66)}`)
}
if (extra.length > 0) {
  console.error(`  清单多出 ${extra.length} 项（文件被删除或改动）：`)
  for (const line of extra.slice(0, 10)) console.error(`    - ${line.slice(66)}`)
}
if (missing.length === 0 && extra.length === 0) {
  console.error('  清单行序或换行不一致（必须按路径排序、LF 结尾）')
}
console.error('\n重新生成：node scripts/checksums.mjs')
process.exit(1)
