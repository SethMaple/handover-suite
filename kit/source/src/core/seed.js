import { labels } from './spec.js'

/**
 * Build the message a fresh session should receive.
 *
 * `embed`     — full journal inline (works even if the new session cannot read files)
 * `reference` — pointer plus a compact digest (saves tokens; requires file access)
 */
export function renderSeed(state, journal, { mode = 'embed', journalPath = '.handover/journal.md', nextTask, lang } = {}) {
  const language = lang ?? (state?.language ?? 'zh')
  const L = labels(language)
  const en = language === 'en'
  const trigger = state?.trigger ?? {}
  const ratio = typeof trigger.ratio === 'number' ? `${(trigger.ratio * 100).toFixed(1)}%` : null
  const threshold = typeof trigger.threshold === 'number' ? `${(trigger.threshold * 100).toFixed(0)}%` : null
  const lines = []
  lines.push(en ? '# Work handover (handover-kit 1.0)' : '# 工作交接（handover-kit 1.0）')
  lines.push('')
  lines.push(en ? 'This is the handover written by the previous session. Treat it as the source of truth.' : '这是上一个会话完成的交接。请把它当作当前工作的事实来源。')
  lines.push('')
  lines.push(`- ${en ? 'Time' : '交接时间'}：${state?.updatedAt ?? new Date().toISOString()}`)
  if (state?.session?.agent) lines.push(`- ${en ? 'From' : '来源'}：${state.session.agent}${state.session.model ? ` / ${state.session.model}` : ''}`)
  lines.push(`- ${en ? 'Trigger' : '触发'}：${trigger.kind ?? 'manual'}${ratio ? `（${ratio}${threshold ? ` / ${threshold}` : ''}）` : ''}`)
  lines.push(`- ${en ? 'Journal' : '交接文件'}：\`${journalPath}\``)
  lines.push('')

  if (mode === 'embed') {
    // Drop the YAML frontmatter: the header above already carries the metadata.
    const body = String(journal ?? '').replace(/^---\n[\s\S]*?\n---\n/, '').trim()
    lines.push('---', '', body, '')
  } else {
    lines.push('---', '')
    lines.push(en ? 'Read the journal first, then continue from the next step.' : '先读取上面的交接文件，再从「下一步任务」继续。')
    lines.push('')
    const digest = []
    if (state?.goal) digest.push(`- ${en ? 'Goal' : '目标'}：${oneLine(state.goal)}`)
    if (state?.latestTask?.summary) digest.push(`- ${en ? 'Last task' : '最近任务'}：${oneLine(state.latestTask.summary)}`)
    if (state?.latestTask?.completion) digest.push(`- ${en ? 'State' : '完成程度'}：${oneLine(state.latestTask.completion)}`)
    if (state?.progress?.summary) digest.push(`- ${en ? 'Progress' : '当前进度'}：${oneLine(state.progress.summary)}`)
    if (digest.length) lines.push(...digest, '')
  }

  lines.push('---', '')
  lines.push(en ? '## Next task' : '## 下一步任务', '')
  const task = String(nextTask ?? '').trim() || defaultNextTask(state, en)
  lines.push(task, '')

  lines.push(en ? '## Continuation rules' : '## 接续要求', '')
  lines.push(en
    ? '1. Read "Latest task" and "Completion status" first; only do what is not finished, do not redo completed work.'
    : '1. 先读「最近任务内容」与「最近任务完成程度」，只做还没完成的部分；已完成的部分不要重做。')
  lines.push(en
    ? '2. Start from "Next task" immediately; do not ask the user whether to continue.'
    : '2. 直接从「下一步任务」开始执行，不要先问用户要不要继续。')
  lines.push(en
    ? '3. When done, report: files changed, how you verified, and what is left.'
    : '3. 全部做完后向用户报告：改了哪些文件、怎么验证的、还剩什么。')
  lines.push(en
    ? '4. Verify facts by reading files or running commands; do not answer from memory.'
    : '4. 需要确认的事实先读文件/查证，不要凭记忆下结论。')
  if (state?.status === 'blocked') {
    lines.push('')
    lines.push(en
      ? `> Blocked by: ${state.latestTask?.blockedBy}. Ask the user for that unblock before continuing.`
      : `> 卡点：${state.latestTask?.blockedBy}。继续前先向用户确认如何解除。`)
  }
  lines.push('')
  return lines.join('\n')
}

function oneLine(text, max = 240) {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function defaultNextTask(state, en) {
  const first = state?.nextSteps?.[0]
  if (!first) return en ? 'Read the journal and continue the remaining work.' : '读取交接内容，继续未完成的工作。'
  return `${first.action}${first.files?.length ? `（${first.files.join(', ')}）` : ''}`
}
