/**
 * dsh-handover — 会话交接调度器（宿主侧 Cordis 插件）
 *
 * 能力：
 *  1. handover_status  — 读当前会话上下文占比、上下文窗口、可用模型、推荐模型
 *  2. handover_execute — 新建会话 + 切目标模型 + 注入交接 MD + 发送下一步任务
 *  3. 事件 handover/created / handover/triggered 供 UI 或其他插件订阅
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 本插件不 import 任何 @deepseek-ai/* 或 schemastery：
 * 工具定义直接写成宿主注册器接受的对象（name / description / JSON Schema
 * parameters / output { schema, render } / execute），因此在任意安装路径
 * （手机 / Windows / macOS 桌面 App、CLI、源码树）都能加载。
 */
function defineTool(options) {
  return {
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    output: {
      schema: options.output.schema,
      render: options.output.render,
    },
    async execute(args, exec) {
      return options.execute(args ?? {}, exec)
    },
  }
}

export const name = 'handover'
export const inject = ['tools', 'sessionController', 'tokenMeter', 'llm', 'agents']

const HANDOVER_EVENT = 'handover/created'
const TRIGGER_EVENT = 'handover/triggered'

function clamp01(value) {
  if (!Number.isFinite(value)) return null
  return Math.max(0, Math.min(1, value))
}

/**
 * Drop undefined-valued keys before handing a value to a tool result.
 * Tool outputs must survive a lossless JSON round trip; a key holding
 * `undefined` fails that check even when the schema marks it optional.
 */
function compact(value) {
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = entry
  }
  return out
}

/** 交接暂存后的触发词：用户在新会话里发它，插件把「继续交接」换成真正的交接内容。 */
const TRIGGER_TEXTS = new Set(['继续交接', '/继续交接', 'continue-handover', '/continue-handover'])
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** 交接暂存文件：交接完成后、新会话开始前，journal 与下一步任务先落到这里。 */
function pendingPath() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'handover', 'pending.json')
}

function writePendingFile(value) {
  const file = pendingPath()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
  return file
}

function readPendingFile() {
  try {
    const value = JSON.parse(readFileSync(pendingPath(), 'utf8'))
    if (value === null || typeof value !== 'object') return undefined
    if (typeof value.seed !== 'string' || value.seed.length === 0) return undefined
    const createdAt = Date.parse(value.createdAt)
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > PENDING_MAX_AGE_MS) return undefined
    return value
  } catch {
    return undefined
  }
}

function clearPendingFile() {
  try {
    unlinkSync(pendingPath())
  } catch {
    /* 已消费或不存在 */
  }
}

function messageText(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
}

function isResumeTrigger(message) {
  const text = messageText(message).trim()
  return TRIGGER_TEXTS.has(text)
}

async function contextWindowOf(ctx, agent, modelInfo) {
  const pressure = ctx.tokenMeter.contextPressure(agent.session)
  if (Number.isInteger(pressure.contextWindow) && pressure.contextWindow > 0) return pressure.contextWindow
  if (modelInfo && Number.isInteger(modelInfo.contextWindow) && modelInfo.contextWindow > 0) return modelInfo.contextWindow
  return undefined
}

async function readStatus(ctx, agent, threshold) {
  const session = agent.session
  const current = agent.model?.current?.() ?? undefined
  let modelInfo
  if (current !== undefined) {
    try {
      modelInfo = await ctx.llm.resolveModelInfo(current.provider, current.model)
    } catch {
      modelInfo = undefined
    }
  }
  const pressure = ctx.tokenMeter.contextPressure(session)
  let measured
  try {
    measured = ctx.tokenMeter.measure(session)
  } catch {
    measured = undefined
  }
  const pressureTokens = pressure.pressureTokens ?? measured?.totalTokens ?? 0
  const contextWindow = await contextWindowOf(ctx, agent, modelInfo)
  const ratio = contextWindow === undefined ? undefined : clamp01(pressureTokens / contextWindow)
  // `agent.model.current()` omits reasoningEffort when the recorded selection
  // never set one, so every optional field must be compacted away here.
  return compact({
    sessionId: agent.id,
    cwd: session.header?.cwd,
    provider: current?.provider,
    model: current?.model,
    reasoningEffort: current?.reasoningEffort,
    pressureTokens,
    contextWindow,
    ratio,
    threshold,
    shouldHandover: ratio !== undefined && ratio >= threshold,
    source: pressure.pressureTokens !== undefined ? 'provider-usage' : 'estimate',
  })
}

async function listCatalogue(ctx) {
  const providers = ctx.llm.listProviders()
  const result = []
  for (const provider of providers) {
    let models = []
    try {
      models = await ctx.llm.listModels(provider.id)
    } catch (error) {
      result.push({ provider: provider.id, displayName: provider.displayName, error: String(error?.message ?? error), models: [] })
      continue
    }
    result.push({
      provider: provider.id,
      displayName: provider.displayName,
      models: models.map((model) => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
      })),
    })
  }
  return result
}

/**
 * 未指定模型时的默认选择：沿用旧会话正在用的模型与推理强度。
 * 交接不是升级模型的时机——50% 触发的自动交接、以及手动交接但用户
 * 没点名模型时，都走这里；只有显式传入 provider/model 才换。
 */
function inheritSelection(current) {
  return {
    provider: current?.provider,
    model: current?.model,
    reasoningEffort: current?.reasoningEffort,
    reason: '未指定模型，沿用旧会话模型',
  }
}

/**
 * 旧会话所在的 Workspace（项目文件夹）。
 *
 * 宿主把会话按 Workspace 归属分组；只传 cwd 建出来的会话不属于任何 Workspace，
 * 会落在「未分组 / 全部对话」里，而不是旧会话所在的项目文件夹。老版本宿主没有
 * workspaceRegistry 时返回 undefined，调用方退回 cwd。
 */
function owningWorkspace(ctx, sessionId) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || registry === null || typeof registry.list !== 'function') return undefined
  try {
    return registry.list().find((workspace) => workspace.sessionIds.includes(sessionId))
  } catch {
    return undefined
  }
}

/** 只认「项目已经不存在」这一类错误；其它错误原样抛出，避免重复建会话。 */
function isWorkspaceGone(error) {
  const code = error?.code ?? error?.rpcError?.code ?? error?.cause?.code
  if (code === 'workspace/not-found') return true
  const message = String(error?.message ?? error ?? '')
  return message.includes('workspace/not-found') || /workspace .*not found/i.test(message)
}

/**
 * 在旧会话的项目里建新会话；项目刚好被移除时退回 cwd，不让一次交接因为项目状态
 * 变化失败。其它失败（例如挂载失败）直接抛出，由调用方归档，不再建第二个会话。
 */
async function createSessionAt(ctx, workspace, cwd) {
  if (workspace === undefined) return { created: await ctx.sessionController.create({ cwd }), placed: false }
  try {
    return { created: await ctx.sessionController.create({ workspaceId: workspace.id }), placed: true }
  } catch (error) {
    if (!isWorkspaceGone(error)) throw error
    return { created: await ctx.sessionController.create({ cwd }), placed: false }
  }
}

/**
 * 交接中途失败时收走刚建出来的空会话，避免它在会话列表里留下一条「无用会话」。
 * 归档只是从列表隐藏，不删除日志；失败不影响原始错误。
 */
async function archiveOrphan(ctx, sessionId) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || registry === null || typeof registry.archiveSession !== 'function') return false
  try {
    await registry.archiveSession(sessionId, { stopActivity: true })
    return true
  } catch {
    return false
  }
}

function composeSeed(journal, nextTask, status) {
  const lines = []
  lines.push('# 工作交接（自动生成）')
  lines.push('')
  lines.push('这是上一个会话完成的交接（由交接调度器生成，手动发起或上下文达到阈值触发）。请把它当作当前工作的事实来源。')
  lines.push('')
  lines.push('**事实优先级**：「核心要求」/「合规准则」> 其他各节 > 「后续计划」。凡是用户明确提过的要求，都以交接里逐条列出的原话为准；后续计划只是建议，与核心要求冲突时以核心要求为准。')
  lines.push('')
  lines.push(`- 交接时间：${new Date().toISOString()}`)
  if (status?.model !== undefined) lines.push(`- 上一个会话模型：${status.provider}/${status.model}`)
  if (status?.pressureTokens !== undefined) {
    const pct = status.ratio === null || status.ratio === undefined ? '未知' : `${(status.ratio * 100).toFixed(1)}%`
    lines.push(`- 上一个会话上下文：约 ${status.pressureTokens} tokens（${pct}）`)
  }
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push(journal.trim())
  lines.push('')
  lines.push('---')
  lines.push('')
  lines.push('## 下一步任务')
  lines.push('')
  lines.push(nextTask.trim())
  lines.push('')
  if (!(journal.includes('最近任务内容') && journal.includes('最近任务完成程度'))) {
    lines.push('> 说明：本交接未单独列出「最近任务内容 / 最近任务完成程度」，以「当前进度」和「下一步任务」为准。')
    lines.push('')
  }
  if (!journal.includes('核心要求')) {
    lines.push('> 注意：本交接没有列「核心要求」清单。开工前先回溯交接里出现的用户原话，别只按「后续计划」往前冲。')
    lines.push('')
  }
  lines.push('## 接续要求')
  lines.push('')
  lines.push('1. 先读「核心要求」与「合规准则」，把它们当成硬约束；交接里逐条列出的用户原话不要改写、不要漏。')
  lines.push('2. 再读「最近任务内容」与「最近任务完成程度」，只做还没完成的部分；已完成的部分不要重做。')
  lines.push('3. 直接从「下一步任务」开始执行，不要先问用户要不要继续。')
  lines.push('4. 全部做完后向用户报告：改了哪些文件、怎么验证的、还剩什么；逐条对照「核心要求」说明覆盖情况。')
  lines.push('5. 需要确认的事实先读文件/查证，不要凭记忆下结论。')
  return lines.join('\n')
}

export function apply(ctx, config) {
  if (defineTool === undefined) return
  const settings = config ?? {}
  const rawThreshold = Number(settings.threshold ?? 0.5)
  const threshold = Number.isFinite(rawThreshold) ? Math.max(0.1, Math.min(0.95, rawThreshold)) : 0.5
  const autoNudge = settings.autoNudge === true
  // 每个会话只自动提醒一次：阈值提醒会唤醒新回合，重复注入会反复烧 token；
  // 交接完成后也记在这里，避免旧会话再被提醒一次。
  const nudged = new Set()
  // 每个旧会话只交接一次：模型若重试或重复调用 handover_execute，直接返回已经建好的
  // 那个会话，不再新建，避免会话列表里多出「无用会话」。
  const handedOver = new Map()

  ctx.provide('handover', {
    threshold,
    status: (agent) => readStatus(ctx, agent, threshold),
    catalogue: () => listCatalogue(ctx),
  })

  ctx.tools.register(defineTool({
    name: 'handover_status',
    description:
      '读取当前会话的上下文占用、上下文窗口、占比与当前模型。默认沿用旧会话模型——交接本身不换模型。上下文占比达到阈值（默认 50%）时应整理交接并切换新会话。只读，不改变任何状态。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['sessionId', 'pressureTokens', 'threshold', 'shouldHandover'],
        properties: {
          sessionId: { type: 'string' },
          cwd: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          reasoningEffort: { type: 'string' },
          pressureTokens: { type: 'integer' },
          contextWindow: { type: 'integer' },
          ratio: { type: 'number' },
          threshold: { type: 'number' },
          shouldHandover: { type: 'boolean' },
          source: { type: 'string' },
          recommendedProvider: { type: 'string' },
          recommendedModel: { type: 'string' },
          recommendedEffort: { type: 'string' },
          recommendedReason: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const pct = value.ratio === null || value.ratio === undefined ? '未知' : `${(value.ratio * 100).toFixed(1)}%`
        const verdict = value.shouldHandover ? '已达到交接阈值，建议整理交接并切换新会话。' : '未达到交接阈值，可以继续当前会话。'
        const recText = value.recommendedModel === undefined ? '' : `\n交接后模型：${value.recommendedProvider}/${value.recommendedModel}${value.recommendedEffort === undefined ? '' : ` + ${value.recommendedEffort}`}${value.recommendedReason ? `（${value.recommendedReason}）` : ''}`
        return [{
          type: 'text',
          text: `上下文占用：${value.pressureTokens} / ${value.contextWindow ?? '未知'} tokens（${pct}，来源 ${value.source}）\n当前模型：${value.provider ?? '?'}/${value.model ?? '?'}\n阈值：${(value.threshold * 100).toFixed(0)}%\n${verdict}${recText}`,
        }]
      },
    },
    async execute(_args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('handover_status requires an owning agent session')
      const status = await readStatus(ctx, agent, threshold)
      const inherited = inheritSelection(status)
      return compact({
        ...status,
        recommendedProvider: inherited.provider,
        recommendedModel: inherited.model,
        recommendedEffort: inherited.reasoningEffort,
        recommendedReason: inherited.reason,
      })
    },
  }))

  ctx.tools.register(defineTool({
    name: 'handover_execute',
    description:
      '执行会话交接：把交接 Markdown 与下一步任务写进新会话并立即开始执行。默认 auto：直接建新会话（落在旧会话的项目里）；mode=draft：只暂存交接，让用户在目标项目文件夹里新建会话后发送「继续交接」——App 的「文件夹」分组只有 draft 能保住。模型默认沿用旧会话正在用的模型。旧会话保持原样。成功后本回合应结束。journal 必须是完整交接文本，且必须含「核心要求」（逐条列出用户在本会话提出的要求，尽量保留原话）与「最近任务内容」「最近任务完成程度」三节，否则新会话会漏掉关键要求；完整结构：项目目标、最终目标、核心要求、已完成阶段、最近任务内容、最近任务完成程度、当前进度、活跃模块、关键决策、后续计划、合规准则、验收标准、风险预警。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['journal', 'nextTask'],
      properties: {
        journal: { type: 'string', description: '完整的交接 Markdown 文本；必须含「最近任务内容」与「最近任务完成程度」两节，供新会话自动接续。' },
        nextTask: { type: 'string', description: '新会话要立即执行的下一步任务指令（从哪继续、下一步具体做什么）。' },
        provider: { type: 'string', description: '目标模型 provider；省略沿用旧会话模型。' },
        model: { type: 'string', description: '目标模型 id；省略沿用旧会话模型。' },
        reasoningEffort: { type: 'string', enum: ['low', 'high', 'max'], description: '目标模型推理强度；省略沿用旧会话强度。本机适配器支持 low / high / max。' },
        cwd: { type: 'string', description: '新会话工作目录；省略沿用当前会话。' },
        title: { type: 'string', description: '新会话标题。' },
        mode: { type: 'string', enum: ['auto', 'draft'], description: 'auto（默认）：直接建新会话并继续；draft：只暂存交接，等用户在目标项目文件夹里新建会话后发送「继续交接」。App 的「文件夹」分组只能用 draft 保住。' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['accepted'],
        properties: {
          sessionId: { type: 'string' },
          workspaceId: { type: 'string' },
          staged: { type: 'boolean' },
          pendingPath: { type: 'string' },
          cwd: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          reasoningEffort: { type: 'string' },
          title: { type: 'string' },
          accepted: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.staged === true
          ? `交接已暂存（${value.cwd ?? '当前目录'}）。现在点「新对话」→ 输入框旁的文件夹按钮选中旧会话所在的文件夹 → 发送「继续交接」；新会话会自动接上，交接内容不会丢。`
          : `已创建新会话 ${value.sessionId}（${value.provider ?? '沿用默认'}/${value.model ?? '沿用默认'}，${value.workspaceId === undefined ? `工作目录 ${value.cwd ?? '未知'}` : `项目 ${value.workspaceId}`}），交接内容已写入并开始执行下一步任务。旧会话可以结束了。`,
      }],
    },
    async execute(args, exec) {
      const agent = exec.agent
      if (agent === undefined) throw new Error('handover_execute requires an owning agent session')
      const journal = String(args.journal ?? '').trim()
      const nextTask = String(args.nextTask ?? '').trim()
      if (journal.length === 0) throw new Error('handover_execute: journal 不能为空')
      if (nextTask.length === 0) throw new Error('handover_execute: nextTask 不能为空')

      const previous = handedOver.get(agent.id)
      if (previous !== undefined) {
        return compact({
          sessionId: previous.sessionId,
          workspaceId: previous.workspaceId,
          cwd: previous.cwd,
          accepted: true,
        })
      }

      const status = await readStatus(ctx, agent, threshold)
      const cwd = (args.cwd ?? settings.defaultCwd ?? status.cwd ?? '').trim() || status.cwd
      if (cwd === undefined || cwd.length === 0) throw new Error('handover_execute: 无法确定工作目录，请显式传入 cwd')

      // 文件夹模式：App 的「文件夹」是客户端本地数据，宿主建出来的会话进不去；
      // 先只暂存交接，等用户在目标文件夹里新建会话、发送触发词，再由 pre-step 换上真内容。
      const mode = args.mode ?? settings.mode ?? 'auto'
      if (mode === 'draft') {
        const pending = compact({
          version: 1,
          createdAt: new Date().toISOString(),
          fromSessionId: agent.id,
          cwd,
          provider: status.provider,
          model: status.model,
          reasoningEffort: status.reasoningEffort,
          title: args.title,
          seed: composeSeed(journal, nextTask, status),
        })
        const file = writePendingFile(pending)
        nudged.add(agent.id)
        return compact({
          staged: true,
          cwd,
          pendingPath: file,
          provider: status.provider,
          model: status.model,
          reasoningEffort: status.reasoningEffort,
          title: args.title,
          accepted: true,
        })
      }

      // 新会话放进旧会话所在的项目（Workspace）。宿主按 Workspace 归属给会话分组：
      // 只传 cwd 建出来的会话不属于任何项目，会显示在「未分组 / 全部对话」，而不是
      // 旧会话的项目文件夹。显式传了 cwd 时尊重调用方，不自动改投项目。
      const workspace = args.cwd === undefined ? owningWorkspace(ctx, agent.id) : undefined
      const locationCwd = workspace?.path ?? cwd

      let sessionId
      try {
        const { created, placed } = await createSessionAt(ctx, workspace, cwd)
        sessionId = created.sessionId
        // 建会话时可能已经退回 cwd（项目刚被删）；只有真的按项目建了才这样上报。
        const placedWorkspaceId = placed && workspace !== undefined ? workspace.id : undefined

        // 默认沿用旧会话模型；只有显式传了 provider/model 才切换。
        const provider = args.provider ?? status.provider
        const model = args.model ?? status.model
        if (provider === undefined || model === undefined) throw new Error('handover_execute: 无法确定目标模型，请显式传入 provider 与 model')
        const inherited = provider === status.provider && model === status.model
        const reasoningEffort = args.reasoningEffort ?? (inherited ? status.reasoningEffort : undefined)

        const requested = {
          provider,
          model,
          ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
        }
        let effectiveEffort = reasoningEffort
        try {
          const resolved = await ctx.llm.resolveCallConfig(requested)
          // Adapter defaults (e.g. a model-wide default effort) win over "unset";
          // recording the effective effort keeps the new session on the same
          // reasoning strength as the recommended route.
          effectiveEffort = resolved?.reasoningEffort ?? reasoningEffort
        } catch (error) {
          throw new Error(`handover_execute: 目标模型不可用（${provider}/${model}）：${error instanceof Error ? error.message : String(error)}`)
        }
        const selection = {
          provider,
          model,
          ...(effectiveEffort === undefined ? {} : { reasoningEffort: effectiveEffort }),
        }
        // 只切换新会话的模型，不写全局默认（sessionController.selectModel 会 saveSelection）。
        const newAgent = ctx.agents.get(sessionId)
        if (newAgent === undefined) throw new Error('handover_execute: 新会话没有活跃的 Agent')
        newAgent.model.select(selection)

        if (args.title !== undefined && args.title.trim().length > 0) {
          try {
            ctx.get('sessionTitle')?.rename(newAgent.session, args.title)
          } catch {
            /* 标题失败不影响交接 */
          }
        }

        const seed = composeSeed(journal, nextTask, status)
        const requestId = randomUUID()
        // 第二个参数是 AbortSignal（不是 source）：controller 内部会自己构造 user source。
        await ctx.sessionController.prompt({
          sessionId,
          requestId,
          mode: 'followup',
          content: [{ type: 'text', text: seed }],
        }, new AbortController().signal)

        const payload = compact({
          fromSessionId: agent.id,
          sessionId,
          workspaceId: placedWorkspaceId,
          cwd: locationCwd,
          provider,
          model,
          reasoningEffort: effectiveEffort,
          title: args.title,
          pressureTokens: status.pressureTokens,
          contextWindow: status.contextWindow,
          ratio: status.ratio,
        })
        ctx.emit(HANDOVER_EVENT, payload)
        // 旧会话已经完成交接：即使占比仍超阈值，也不要再提醒它交接一次；
        // 同时记住这次交接的目标会话，重复调用会直接返回它。
        handedOver.set(agent.id, { sessionId, workspaceId: placedWorkspaceId, cwd: locationCwd })
        nudged.add(agent.id)

        return compact({
          sessionId,
          workspaceId: placedWorkspaceId,
          cwd: locationCwd,
          provider,
          model,
          reasoningEffort: effectiveEffort,
          title: args.title,
          accepted: true,
        })
      } catch (error) {
        // 会话已经建出来但交接没写成：把它归档，别在列表里留一条「无用会话」。
        if (sessionId !== undefined) await archiveOrphan(ctx, sessionId)
        throw error
      }
    },
  }))

  // 文件夹模式：模型看到「继续交接」之前，把这条消息换成真正的交接内容。
  // pre-step 的 messages 是即将发给模型的副本，替换不会改动用户看到的原文。
  ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
    const decision = await next()
    // 这个钩子每一轮都会跑；任何异常都不能影响正常对话，失败就按原样返回。
    try {
      if (decision?.kind !== 'enter') return decision
      const pending = readPendingFile()
      if (pending === undefined) return decision
      const sessionId = agent?.session?.header?.id
      if (sessionId !== undefined && pending.fromSessionId === sessionId) return decision
      let replaced = false
      const mapped = decision.messages.map((message) => {
        if (replaced || message?.role !== 'user' || !isResumeTrigger(message)) return message
        replaced = true
        return { ...message, content: [{ type: 'text', text: pending.seed }] }
      })
      if (!replaced) return decision
      if (typeof pending.title === 'string' && pending.title.length > 0) {
        try {
          // 新会话是 App 建的，标题还没设：沿用交接时指定的标题。
          ctx.get('sessionTitle')?.rename(agent.session, pending.title)
        } catch {
          /* 标题失败不影响交接 */
        }
      }
      clearPendingFile()
      return { ...decision, messages: mapped }
    } catch {
      return decision
    }
  })

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'user/message') {
      if (!isResumeTrigger(event.data?.message)) return
      const pending = readPendingFile()
      if (pending === undefined || pending.fromSessionId === session.id) return
      const agent = ctx.agents?.get(session.id)
      if (agent === undefined) return
      if (pending.provider !== undefined && pending.model !== undefined) {
        try {
          // 新会话沿用旧会话的模型；失败就保持 App 给的默认值。
          agent.model.select(compact({
            provider: pending.provider,
            model: pending.model,
            reasoningEffort: pending.reasoningEffort,
          }))
        } catch {
          /* 模型不可用时保持默认 */
        }
      }
      return
    }
    if (event?.type !== 'turn/end') return
    const agent = ctx.agents?.get(session.id)
    if (agent === undefined) return
    const pressure = ctx.tokenMeter.contextPressure(session)
    if (pressure.pressureTokens === undefined || pressure.contextWindow === undefined) return
    const ratio = pressure.pressureTokens / pressure.contextWindow
    if (ratio < threshold) return
    ctx.emit(TRIGGER_EVENT, { sessionId: session.id, pressureTokens: pressure.pressureTokens, contextWindow: pressure.contextWindow, ratio, threshold })
    if (!autoNudge) return
    if (nudged.has(session.id)) return
    nudged.add(session.id)
    try {
      agent.followup({
        role: 'user',
        content: [{
          type: 'text',
          text: `[自动交接] 当前上下文已占用 ${(ratio * 100).toFixed(1)}%，达到交接阈值 ${(threshold * 100).toFixed(0)}%。这是阈值触发的自动交接：直接执行，不要询问用户、不要等待确认。\n1. 调用 handover_status 确认占比；\n2. 按固定 12 段模板生成交接 Markdown，必须包含「最近任务内容」与「最近任务完成程度」；\n3. 调用 handover_execute（不传 provider/model，新会话沿用当前模型）；\n4. 按 handover_execute 的返回结果回复用户后结束本回合（auto 模式报新会话 id；draft 模式提示去新对话选文件夹并发送「继续交接」）。`,
        }],
      })
    } catch {
      // 注入失败时允许下个回合重试。
      nudged.delete(session.id)
    }
  })
}
