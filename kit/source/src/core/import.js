import { parseJournal } from './spec.js'

function lines(body) {
  return String(body ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function bulletLines(body) {
  return lines(body)
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
}

export function splitInline(text, separators = ['｜', '|']) {
  for (const separator of separators) {
    if (!text.includes(separator)) continue
    const [head, ...rest] = text.split(separator)
    const tail = {}
    for (const part of rest) {
      const at = part.indexOf('：')
      const atEn = part.indexOf(':')
      const index = at === -1 ? atEn : at
      if (index === -1) continue
      tail[part.slice(0, index).trim()] = part.slice(index + 1).trim()
    }
    return { head: head.trim(), tail }
  }
  return { head: text.trim(), tail: {} }
}

function pick(tail, keys) {
  for (const key of keys) {
    if (tail[key]) return tail[key]
  }
  return undefined
}

function parseCompletionSection(body) {
  const result = { verified: [], pending: [], blockedBy: null, completion: '' }
  for (const raw of bulletLines(body)) {
    const text = raw.replace(/^\*\*/, '').replace(/\*\*$/, '')
    const match = /^([^：:]{1,8})[：:]\s*(.*)$/.exec(text)
    if (!match) continue
    const key = match[1].trim()
    const value = match[2].trim()
    if (/已完成|done|verified|完成/i.test(key)) result.verified.push(value)
    else if (/未完成|remaining|pending|待验证/i.test(key)) result.pending.push(value)
    else if (/卡点|blocked/i.test(key)) result.blockedBy = /^(无|none|n\/a)$/i.test(value) ? null : value
  }
  result.verified = result.verified.filter((v) => !/^(无|none)$/i.test(v))
  result.pending = result.pending.filter((v) => !/^(无|none)$/i.test(v))
  result.completion = result.verified.length || result.pending.length
    ? `已完成：${result.verified.join('；') || '无'}；未完成：${result.pending.join('；') || '无'}`
    : bulletLines(body).join('；')
  return result
}

/**
 * Best-effort import of a Markdown journal into the state object.
 * Agents that can only write Markdown still produce a valid handover; values
 * that cannot be recovered are left empty so `audit` can ask for them.
 */
export function importJournal(markdown) {
  const { sections, frontmatter } = parseJournal(markdown)
  const body = (n) => sections[n]?.body ?? ''
  const state = {}

  if (frontmatter.project) state.project = { name: frontmatter.project }
  state.goal = lines(body(1)).join(' ').trim()
  state.finalGoal = lines(body(2)).join(' ').trim()
  state.progress = {
    summary: lines(body(6)).join(' ').trim(),
    completed: bulletLines(body(3)),
    remaining: [],
  }
  state.latestTask = { summary: lines(body(4)).join('\n').trim(), ...parseCompletionSection(body(5)) }
  state.progress.remaining = [...state.latestTask.pending]
  state.modules = bulletLines(body(7)).map((line) => {
    const match = /^`?([^`：]+)`?\s*[：:]\s*(.*)$/.exec(line)
    if (!match) return { path: line, role: '', state: '' }
    const role = match[2].replace(/（[^）]*）$/, '').trim()
    const stateMatch = /（([^）]*)）\s*$/.exec(match[2])
    return { path: match[1].trim(), role, state: stateMatch ? stateMatch[1] : '' }
  })
  state.decisions = bulletLines(body(8)).map((line) => {
    const { head, tail } = splitInline(line)
    return {
      decision: head,
      reason: pick(tail, ['理由', 'reason']) ?? '',
      impact: pick(tail, ['影响', 'impact']) ?? '',
    }
  })
  state.nextSteps = lines(body(9))
    .filter((line) => /^\d+[.)]\s+/.test(line))
    .map((line, index) => {
      const text = line.replace(/^\d+[.)]\s+/, '')
      const command = /`([^`]+)`\s*$/.exec(text)?.[1]
      const files = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((p) => p !== command)
      return {
        id: `s${index + 1}`,
        action: text.replace(/—\s*`[^`]+`\s*$/, '').replace(/（[^）]*）\s*$/, '').trim() || text,
        files,
        command,
      }
    })
  state.constraints = bulletLines(body(10))
  state.acceptance = bulletLines(body(11)).map((line) => {
    const checked = /^\[[xX]\]\s*/.test(line)
    return { criterion: line.replace(/^\[[ xX]\]\s*/, '').trim(), met: checked }
  })
  state.risks = bulletLines(body(12)).map((line) => {
    const { head, tail } = splitInline(line)
    return {
      risk: head,
      trigger: pick(tail, ['触发条件', 'trigger']) ?? '',
      mitigation: pick(tail, ['应对', 'mitigation']) ?? '',
    }
  })
  if (!state.modules.length) state.modules = []
  if (!state.decisions.length) state.decisions = []
  if (!state.constraints.length) state.constraints = []
  if (!state.acceptance.length) state.acceptance = []
  if (!state.risks.length) state.risks = []
  return state
}
