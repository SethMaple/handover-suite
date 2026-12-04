// handover 插件的宿主侧单元测试（不启动 DSH，只用假 ctx）。
//
//   node --test tests/handover-plugin.test.mjs
//
// 覆盖三件事：
//   1. 旧会话属于某个项目（Workspace）时，新会话建在同一个项目里；
//   2. 旧会话没有项目时，退回按 cwd 建；
//   3. 交接中途失败时，刚建出来的空会话会被归档，而不是留在列表里。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const pluginUrl = new URL('../host/plugin/handover/index.js', import.meta.url)

function createHarness({ workspace = undefined, promptError = undefined } = {}) {
  const createCalls = []
  const promptCalls = []
  const archived = []
  const registry = new Map()
  const handlers = new Map()
  const selections = []
  const agent = {
    id: 'session-old',
    model: { current: () => ({ provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' }) },
    session: { header: { id: 'session-old', cwd: '/root/workspace' } },
  }
  const newAgent = {
    model: { select: (selection) => selections.push(selection) },
    session: { header: { id: 'session-new', cwd: '/root/workspace' } },
  }
  const ctx = {
    provide: () => {},
    on: (event, handler) => {
      handlers.set(event, handler)
    },
    emit: () => {},
    tools: { register: (tool) => registry.set(tool.name, tool) },
    tokenMeter: {
      contextPressure: () => ({ pressureTokens: 100, contextWindow: 1000 }),
      measure: () => ({ totalTokens: 100 }),
    },
    llm: {
      listProviders: () => [],
      resolveModelInfo: async () => ({ contextWindow: 1000 }),
      resolveCallConfig: async (selection) => selection,
    },
    agents: { get: () => newAgent },
    sessionController: {
      create: async (request) => {
        createCalls.push(request)
        if (request.workspaceId !== undefined && workspace !== undefined) {
          // 宿主会把新会话挂进 Workspace。
          if (!workspace.sessionIds.includes('session-new')) workspace.sessionIds.push('session-new')
        }
        return { sessionId: 'session-new' }
      },
      prompt: async (request) => {
        promptCalls.push(request)
        if (promptError !== undefined) throw promptError
      },
    },
    sessionTitle: { rename: () => {} },
    workspaceRegistry: {
      list: () => (workspace === undefined ? [] : [workspace]),
      archiveSession: async (sessionId) => {
        archived.push(sessionId)
      },
    },
    get(name) {
      return this[name]
    },
  }
  Object.assign(ctx, { registry, handlers, selections, agent, createCalls, promptCalls, archived })
  return ctx
}

const JOURNAL = [
  '# 工作交接',
  '## 1. 项目目标',
  '做一件事。',
  '**核心要求**',
  '- R1：保持原样。',
  '## 4. 最近任务内容',
  '在改 A。',
  '## 5. 最近任务完成程度',
  '改到一半。',
].join('\n')

async function load() {
  const module = await import(pluginUrl)
  return module
}

test('新会话建在旧会话所在的项目里', async () => {
  const ctx = createHarness({
    workspace: { id: 'ws-1', path: '/root/workspace', sessionIds: ['session-old'] },
  })
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  const result = await tool.execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent })

  assert.deepEqual(ctx.createCalls, [{ workspaceId: 'ws-1' }])
  assert.equal(result.workspaceId, 'ws-1')
  assert.equal(result.cwd, '/root/workspace')
  assert.equal(result.accepted, true)
  assert.equal(ctx.promptCalls.length, 1)
})

test('没有项目时退回按 cwd 建会话', async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  const result = await tool.execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent })

  assert.deepEqual(ctx.createCalls, [{ cwd: '/root/workspace' }])
  assert.equal(result.workspaceId, undefined)
  assert.equal(result.accepted, true)
})

test('项目失效时退回 cwd，交接不失败', async () => {
  const ctx = createHarness({ workspace: { id: 'ws-gone', path: '/root/workspace', sessionIds: ['session-old'] } })
  const realCreate = ctx.sessionController.create
  ctx.sessionController.create = async (request) => {
    if (request.workspaceId !== undefined) {
      ctx.createCalls.push(request)
      throw new Error('workspace/not-found')
    }
    return await realCreate(request)
  }
  const plugin = await load()
  plugin.apply(ctx, {})
  const result = await ctx.registry.get('handover_execute').execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent })

  assert.deepEqual(ctx.createCalls, [{ workspaceId: 'ws-gone' }, { cwd: '/root/workspace' }])
  assert.equal(result.accepted, true)
  assert.equal(result.workspaceId, undefined)
})

test('交接没写成时归档刚建的空会话，不留在列表里', async () => {
  const ctx = createHarness({ promptError: new Error('prompt failed') })
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')

  await assert.rejects(
    tool.execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent }),
    /prompt failed/,
  )
  assert.equal(ctx.createCalls.length, 1)
  assert.deepEqual(ctx.archived, ['session-new'])
})

test('同一旧会话重复调用交接，复用已建会话', async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  const first = await tool.execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent })
  const second = await tool.execute({ journal: JOURNAL, nextTask: '继续改 A' }, { agent: ctx.agent })

  assert.equal(ctx.createCalls.length, 1)
  assert.equal(second.sessionId, first.sessionId)
  assert.equal(second.accepted, true)
})

test('journal 为空时直接拒绝，不建会话', async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')

  await assert.rejects(tool.execute({ journal: '   ', nextTask: 'x' }, { agent: ctx.agent }), /journal/)
  assert.equal(ctx.createCalls.length, 0)
})


async function withTempHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'handover-test-'))
  const before = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    return await fn(home)
  } finally {
    if (before === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = before
    rmSync(home, { recursive: true, force: true })
  }
}

test('draft 模式只暂存，不建会话', () => withTempHome(async (home) => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  const result = await tool.execute({ journal: JOURNAL, nextTask: '继续改 A', mode: 'draft' }, { agent: ctx.agent })

  assert.equal(ctx.createCalls.length, 0)
  assert.equal(result.staged, true)
  assert.ok(existsSync(join(home, 'handover', 'pending.json')))
}))

test('「继续交接」在 pre-step 被换成真实交接内容，并消费暂存', () => withTempHome(async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  await tool.execute({ journal: JOURNAL, nextTask: '继续改 A', mode: 'draft' }, { agent: ctx.agent })

  const preStep = ctx.handlers.get('agent/pre-step')
  const decision = {
    kind: 'enter',
    messages: [{ id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续交接' }] }],
  }
  const out = await preStep(
    { agent: { session: { header: { id: 'session-new' } } }, messages: [] },
    async () => decision,
  )
  assert.equal(out.kind, 'enter')
  assert.match(out.messages[0].content[0].text, /最近任务内容/)
  assert.match(out.messages[0].content[0].text, /继续改 A/)
  assert.equal(existsSync(join(process.env.DSH_HOME, 'handover', 'pending.json')), false)
}))

test('普通消息不会被替换', () => withTempHome(async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  await tool.execute({ journal: JOURNAL, nextTask: '继续改 A', mode: 'draft' }, { agent: ctx.agent })

  const preStep = ctx.handlers.get('agent/pre-step')
  const decision = {
    kind: 'enter',
    messages: [{ id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] }],
  }
  const out = await preStep(
    { agent: { session: { header: { id: 'session-new' } } }, messages: [] },
    async () => decision,
  )
  assert.equal(out.messages[0].content[0].text, '你好')
}))

test('「继续交接」沿用暂存里的模型', () => withTempHome(async () => {
  const ctx = createHarness()
  const plugin = await load()
  plugin.apply(ctx, {})
  const tool = ctx.registry.get('handover_execute')
  await tool.execute({ journal: JOURNAL, nextTask: '继续改 A', mode: 'draft' }, { agent: ctx.agent })

  const onEvent = ctx.handlers.get('session/event')
  onEvent(
    { id: 'session-new' },
    { type: 'user/message', data: { message: { role: 'user', content: [{ type: 'text', text: '继续交接' }] } } },
  )
  assert.deepEqual(ctx.selections, [{ provider: 'provider-a', model: 'model-a', reasoningEffort: 'high' }])
}))
