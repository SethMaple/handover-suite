import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { initProject } from '../src/core/store.js'
import { executeHandover } from '../src/core/execute.js'
import { handleMessage, SUPPORTED_PROTOCOL } from '../src/mcp/server.js'

const BIN = path.resolve('bin/handover-kit.js')

function tempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-mcp-'))
  initProject(root, { project: 'demo' })
  executeHandover(root, {
    goal: 'demo goal',
    finalGoal: 'demo done',
    latestTask: { summary: 'testing MCP', completion: 'unit test written', verified: ['x'], pending: [] },
    nextSteps: [{ id: 's1', action: 'call the server', files: [] }],
  })
  return root
}

test('initialize negotiates the protocol version and advertises tools', () => {
  const root = tempProject()
  const response = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: SUPPORTED_PROTOCOL } }, { root })
  assert.equal(response.result.protocolVersion, SUPPORTED_PROTOCOL)
  assert.equal(response.result.serverInfo.name, 'handover-kit')
  const list = handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { root })
  assert.deepEqual(list.result.tools.map((tool) => tool.name).sort(), ['handover_execute', 'handover_plan', 'handover_read', 'handover_status'])
})

test('handover_status returns ratio advice', () => {
  const root = tempProject()
  const { result } = handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'handover_status', arguments: { ratio: 0.62, threshold: 0.5 } } },
    { root },
  )
  const value = JSON.parse(result.content[0].text)
  assert.equal(value.shouldHandover, true)
  assert.equal(value.status, 'handed-over')
  assert.ok(value.journalValid)
})

test('unknown tool and unknown method return protocol errors', () => {
  const root = tempProject()
  const tool = handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope' } }, { root })
  assert.equal(tool.error.code, -32602)
  const method = handleMessage({ jsonrpc: '2.0', id: 2, method: 'nope/nope' }, { root })
  assert.equal(method.error.code, -32601)
})

test('stdio server answers initialize, tools/list and tools/call', async () => {
  const root = tempProject()
  const child = spawn(process.execPath, [BIN, 'mcp', '--dir', root], { stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = []
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line) lines.push(JSON.parse(line))
    }
  })

  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
  const waitFor = async (id, timeout = 5000) => {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const found = lines.find((line) => line.id === id)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`timeout waiting for response ${id}; got ${JSON.stringify(lines)}`)
  }

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
    assert.equal((await waitFor(1)).result.serverInfo.name, 'handover-kit')
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'handover_plan', arguments: {} } })
    const plan = await waitFor(2)
    assert.match(plan.result.content[0].text, /ready/)
  } finally {
    child.stdin.end()
    child.kill()
  }
})
