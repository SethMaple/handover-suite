#!/usr/bin/env node
/**
 * patch-ctl — 对付 DSH 的 cordis.patch.yml，不需要 YAML 依赖。
 *
 * 只做三件事：查看有哪些插件条目、插入一条 handover、删掉 handover 那条。
 * 原理是「按缩进认块」，因为 patch 文件的结构固定为顶层数组 + insert 列表：
 *
 *   []                                   ← 空数组
 *   - insert:                            ← 顶层条目
 *       - id: handover                   ← 4 空格缩进的子项
 *         name: /path/index.js
 *         config: ...
 *
 * 用法：
 *   node patch-ctl.mjs list   <file>
 *   node patch-ctl.mjs add    <file> --id handover --name <plugin.js> [--config k=v ...]
 *   node patch-ctl.mjs remove <file> --id handover
 *   node patch-ctl.mjs check  <file>
 *
 * 退出码：0 成功 / 已存在 / 不存在（幂等）· 1 文件损坏或参数错误
 * 写入前自动备份为 <file>.bak-<时间戳>，写入使用 LF + 无 BOM。
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import { basename } from 'node:path'

const HEADER = `# 机器级用户 patch 层（$DSH_HOME/cordis.patch.yml）：对本机所有 profile 生效。
# 由 handover-suite 安装脚本维护，手改前请先备份。
`

function die(msg) {
  process.stderr.write(`patch-ctl: ${msg}\n`)
  process.exit(1)
}

function indentOf(line) {
  const m = /^([ \t]*)/.exec(line)
  return m[1].replace(/\t/g, '  ').length
}

function isBlank(line) {
  return /^[ \t]*$/.test(line)
}

function isComment(line) {
  return /^[ \t]*#/.test(line)
}

/** 找某个 id 的条目：返回 { start, idIndent, blockStart, blockEnd, parent } */
function findEntry(lines, id) {
  const idRe = new RegExp(`^[ \\t]*-?[ \\t]*id:[ \\t]*["']?${id}["']?[ \\t]*(#.*)?$`)
  for (let i = 0; i < lines.length; i++) {
    if (!idRe.test(lines[i])) continue
    const idIndent = indentOf(lines[i])

    // 往上找它的父条目（缩进更小的 insert / 顶层项）
    let parent = -1
    for (let j = i - 1; j >= 0; j--) {
      if (isBlank(lines[j]) || isComment(lines[j])) continue
      if (indentOf(lines[j]) < idIndent) {
        parent = j
        break
      }
    }

    // 往下找同一层的下一个兄弟条目，或块的结束
    let end = lines.length
    for (let j = i + 1; j < lines.length; j++) {
      if (isBlank(lines[j])) continue
      const ind = indentOf(lines[j])
      if (ind < idIndent) {
        end = j
        break
      }
      if (ind === idIndent && /^[ \t]*-/.test(lines[j])) {
        end = j
        break
      }
    }

    // 条目起点：`- id:` 那行就是起点；若 id 不在 "-" 行上，往上找本项的 "-" 行。
    // 注意不能一味往上吃缩进更深的行——那是上一个兄弟条目的续行。
    let start = i
    if (!/^[ \t]*-[ \t]*id:/.test(lines[i])) {
      for (let j = i - 1; j >= 0; j--) {
        if (isBlank(lines[j]) || isComment(lines[j])) continue
        const ind = indentOf(lines[j])
        if (ind < idIndent) break
        if (ind === idIndent && /^[ \t]*-/.test(lines[j])) {
          start = j
          break
        }
      }
    }

    // 父块范围：从 parent 到下一个缩进 <= parent 的行
    let blockStart = parent
    let blockEnd = end
    if (parent >= 0) {
      const pInd = indentOf(lines[parent])
      blockEnd = lines.length
      for (let j = parent + 1; j < lines.length; j++) {
        if (isBlank(lines[j])) continue
        if (indentOf(lines[j]) <= pInd) {
          blockEnd = j
          break
        }
      }
    }

    return { start, idIndent, end, parent, blockStart, blockEnd }
  }
  return null
}

/** 数一个块里有几个同级条目 */
function siblingCount(lines, entry) {
  if (entry.parent < 0) return 1
  let n = 0
  for (let j = entry.blockStart; j < entry.blockEnd; j++) {
    if (isBlank(lines[j]) || isComment(lines[j])) continue
    const ind = indentOf(lines[j])
    if (ind > indentOf(lines[entry.parent]) && /^[ \t]*-[ \t]*(id:|name:)/.test(lines[j])) n++
  }
  return n
}

function readLines(file) {
  if (!existsSync(file)) return null
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  return { raw, lines: raw.split(/\r?\n/) }
}

function backup(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
  const target = `${file}.bak-${stamp}`
  copyFileSync(file, target)
  return target
}

function writeIt(file, lines, dryRun) {
  let out = lines.join('\n')
  if (!out.endsWith('\n')) out += '\n'
  if (dryRun) {
    process.stdout.write(`--- 将写入 ${file} ---\n${out}`)
    return
  }
  let bak = null
  if (existsSync(file)) bak = backup(file)
  writeFileSync(file, out, { encoding: 'utf8' })
  process.stdout.write(`写入 ${file}${bak ? `\n备份 ${basename(bak)}` : ''}\n`)
}

function nonCommentBody(lines) {
  return lines
    .filter((l) => !isBlank(l) && !isComment(l))
    .map((l) => l.trim())
    .join('\n')
}

// ---------------------------------------------------------------- commands
function cmdList(file) {
  const doc = readLines(file)
  if (!doc) {
    process.stdout.write(`(文件不存在) ${file}\n`)
    return
  }
  const ids = []
  doc.lines.forEach((l, i) => {
    const m = /^[ \t]*-?[ \t]*id:[ \t]*["']?([\w.@/-]+)["']?/.exec(l)
    if (m) ids.push({ id: m[1], line: i + 1 })
  })
  if (ids.length === 0) process.stdout.write(`(没有插件条目) ${file}\n`)
  else for (const { id, line } of ids) process.stdout.write(`${file}:${line}  ${id}\n`)
}

function cmdAdd(file, opts, dryRun) {
  const { id, name, config } = opts
  if (!name) die('add 需要 --name <插件绝对路径>')
  const docId = id || 'handover'
  const doc = readLines(file)

  if (doc) {
    const found = findEntry(doc.lines, docId)
    if (found) {
      process.stdout.write(`已存在 id: ${docId}（${file}:${found.start + 1}），跳过\n`)
      return
    }
  }

  const q = (s) => (s.includes('"') ? s : `"${s}"`)
  const entry = ['- insert:', `    - id: ${docId}`, `      name: ${q(name)}`]
  if (config && Object.keys(config).length) {
    entry.push('      config:')
    for (const [k, v] of Object.entries(config)) entry.push(`        ${k}: ${v}`)
  }

  let lines
  if (!doc) {
    lines = HEADER.split('\n')
    lines = lines.filter((l) => l !== '')
    lines.push(...entry)
  } else {
    lines = doc.lines.slice()
    // 去掉尾随空行
    while (lines.length && isBlank(lines[lines.length - 1])) lines.pop()
    const body = nonCommentBody(lines)
    if (body === '[]') {
      // 把空数组那行换成我们的条目
      lines = lines.filter((l) => l.trim() !== '[]')
      while (lines.length && isBlank(lines[lines.length - 1])) lines.pop()
      lines.push(...entry)
    } else {
      lines.push('', ...entry)
    }
  }
  writeIt(file, lines, dryRun)
  process.stdout.write(`已注册 id: ${docId} → ${name}\n`)
}

function cmdRemove(file, opts, dryRun) {
  const docId = opts.id || 'handover'
  const doc = readLines(file)
  if (!doc) {
    process.stdout.write(`(文件不存在，无需卸载) ${file}\n`)
    return
  }
  const entry = findEntry(doc.lines, docId)
  if (!entry) {
    process.stdout.write(`没有 id: ${docId}，跳过\n`)
    return
  }

  const lines = doc.lines.slice()
  const siblings = siblingCount(lines, entry)
  let from
  let to
  if (siblings <= 1 && entry.parent >= 0) {
    // 这个 insert 块里只有我们要删的条目 → 整块删掉
    from = entry.blockStart
    to = entry.blockEnd
  } else {
    from = entry.start
    to = entry.end
  }
  // 连带吞掉紧跟的空行，保持文件整齐
  while (to < lines.length && isBlank(lines[to])) to++
  lines.splice(from, to - from)

  // 清理连续空行
  const cleaned = []
  for (const l of lines) {
    if (isBlank(l) && cleaned.length && isBlank(cleaned[cleaned.length - 1])) continue
    cleaned.push(l)
  }
  while (cleaned.length && isBlank(cleaned[cleaned.length - 1])) cleaned.pop()
  // 条目删空后留一个合法空数组，别让文件变成「只有注释的 null」
  if (nonCommentBody(cleaned) === '') cleaned.push('[]')
  cleaned.push('')

  writeIt(file, cleaned, dryRun)
  process.stdout.write(`已移除 id: ${docId}\n`)
}

function cmdCheck(file) {
  const doc = readLines(file)
  if (!doc) {
    process.stdout.write(`(文件不存在) ${file}\n`)
    process.exit(1)
  }
  const problems = []
  const lines = doc.lines
  const body = nonCommentBody(lines)
  if (body && body !== '[]' && !/^-\s/.test(body.split('\n')[0])) {
    problems.push('顶层不是数组（第一条有效行不是 - 开头）')
  }
  // 每个 insert 块至少要有一个子条目
  lines.forEach((l, i) => {
    if (!/^[ \t]*-[ \t]*insert:[ \t]*$/.test(l)) return
    const pInd = indentOf(l)
    let hasChild = false
    for (let j = i + 1; j < lines.length; j++) {
      if (isBlank(lines[j]) || isComment(lines[j])) continue
      const ind = indentOf(lines[j])
      if (ind <= pInd) break
      if (/^[ \t]*-[ \t]*(id:|name:)/.test(lines[j])) {
        hasChild = true
        break
      }
    }
    if (!hasChild) problems.push(`第 ${i + 1} 行的 insert: 没有任何子条目`)
  })
  // 每个 id 都要有 name
  lines.forEach((l, i) => {
    if (!/^[ \t]*-[ \t]*id:/.test(l)) return
    const idInd = indentOf(l)
    let hasName = false
    for (let j = i + 1; j < lines.length; j++) {
      if (isBlank(lines[j]) || isComment(lines[j])) continue
      const ind = indentOf(lines[j])
      if (ind < idInd) break
      if (ind === idInd && /^[ \t]*-[ \t]*(id|name):/.test(lines[j])) {
        if (/^[ \t]*-[ \t]*name:/.test(lines[j])) hasName = true
        break
      }
      if (/^[ \t]*(name):/.test(lines[j])) hasName = true
    }
    if (!hasName) problems.push(`第 ${i + 1} 行的 id 没有 name`)
  })

  if (problems.length) {
    process.stdout.write(`✗ ${file}\n`)
    for (const p of problems) process.stdout.write(`  - ${p}\n`)
    process.exit(1)
  }
  process.stdout.write(`✓ ${file} 结构正常\n`)
}

// ---------------------------------------------------------------- main
const argv = process.argv.slice(2)
const cmd = argv.shift()
if (!cmd || cmd === '-h' || cmd === '--help') {
  process.stdout.write(`用法:
  node patch-ctl.mjs list   <file>
  node patch-ctl.mjs add    <file> --id handover --name <plugin.js> [--config threshold=0.5]
  node patch-ctl.mjs remove <file> --id handover
  node patch-ctl.mjs check  <file>
选项: --dry-run 只打印不写入
`)
  process.exit(cmd ? 0 : 1)
}

const opts = { id: 'handover', name: '', config: {} }
const positional = []
let dryRun = false
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--dry-run') dryRun = true
  else if (a === '--id') opts.id = argv[++i]
  else if (a === '--name') opts.name = argv[++i]
  else if (a === '--config') {
    // 吃掉后面连续的非 -- 参数，支持：--config threshold=0.5 autoNudge=true
    let j = i + 1
    while (j < argv.length && !argv[j].startsWith('--')) {
      const kv = argv[j]
      const eq = kv.indexOf('=')
      if (eq > 0) opts.config[kv.slice(0, eq)] = kv.slice(eq + 1)
      j++
    }
    i = j - 1
  } else if (a.startsWith('--')) die(`未知选项 ${a}`)
  else positional.push(a)
}

const file = positional[0]
if (!file) die('缺少 patch 文件路径')

try {
  switch (cmd) {
    case 'list':
      cmdList(file)
      break
    case 'add':
      cmdAdd(file, opts, dryRun)
      break
    case 'remove':
      cmdRemove(file, opts, dryRun)
      break
    case 'check':
      cmdCheck(file)
      break
    default:
      die(`未知命令 ${cmd}`)
  }
} catch (e) {
  die(e && e.message ? e.message : String(e))
}
