#!/usr/bin/env node
/**
 * Minimal MCP client: proves the server speaks the protocol over stdio from a
 * real child process. Useful when a client shows "server failed to start".
 *
 *   node scripts/smoke.mjs [projectDir]
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const bin = path.resolve(here, '..', 'bin', 'handover-kit.js')
const root = path.resolve(process.argv[2] ?? process.cwd())

const child = spawn(process.execPath, [bin, 'mcp', '--dir', root], { stdio: ['pipe', 'pipe', 'inherit'] })
const pending = new Map()
let buffer = ''

child.stdout.setEncoding('utf8')
child.stdout.on('data', (chunk) => {
  buffer += chunk
  let index
  while ((index = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (!line) continue
    const message = JSON.parse(line)
    const resolve = pending.get(message.id)
    if (resolve) {
      pending.delete(message.id)
      resolve(message)
    }
  }
})

let nextId = 1
function request(method, params) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 5000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      resolve(message)
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`ok   ${label}`)
  } else {
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`)
    child.kill()
    process.exitCode = 1
  }
}

try {
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } })
  check('initialize', init.result?.serverInfo?.name === 'handover-kit')
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)

  const tools = await request('tools/list', {})
  const names = (tools.result?.tools ?? []).map((tool) => tool.name)
  check('tools/list', names.includes('handover_status') && names.includes('handover_execute'), names.join(','))

  const status = await request('tools/call', { name: 'handover_status', arguments: { ratio: 0.62 } })
  const value = JSON.parse(status.result?.content?.[0]?.text ?? '{}')
  check('handover_status', value.status !== undefined && value.ratio === 0.62, JSON.stringify(value).slice(0, 120))
  check('ratio advice', value.shouldHandover === true)

  const plan = await request('tools/call', { name: 'handover_plan', arguments: {} })
  const parsed = JSON.parse(plan.result?.content?.[0]?.text ?? '{}')
  check('handover_plan', Array.isArray(parsed.missing))
  console.log(`\nproject: ${root}`)
  console.log(`status : ${value.status ?? 'uninitialized'} · journal ${value.journalValid ? 'ok' : 'missing'} · ${value.handovers ?? 0} handover(s)`)
  console.log(`plan   : ${parsed.ready ? 'ready' : `${parsed.missing.length} item(s) missing`}`)
} finally {
  child.stdin.end()
  setTimeout(() => child.kill(), 50)
}
