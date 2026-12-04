/**
 * Text written into each agent's rule file. Kept deliberately short: rule files
 * are read on every turn, so a 500-line protocol would burn context.
 */

export const BEGIN = '<!-- handover-kit:begin -->'
export const END = '<!-- handover-kit:end -->'

export function ruleBlock({ command = 'npx -y handover-kit', lang = 'zh' } = {}) {
  const zh = lang !== 'en'
  const body = zh
    ? [
        '# 会话交接协议（handover-kit 1.0）',
        '',
        '本仓库用 `.handover/` 保存跨会话交接：`journal.md` 是给人/模型看的 12 段交接，`state.json` 是给工具读的机器状态。',
        '',
        '## 什么时候交接',
        '- 上下文占用 ≥ 50%，或用户说「交接 / 换会话 / 继续」时：立即交接，不要反问。',
        '- 出现明显降智（重复犯错、忘记已确认事实、连续工具失败）或工作目标已偏移时：也交接。',
        '- 没有触发条件时不要为交接而交接。',
        '',
        '## 怎么做',
        `1. \`${command} status\` 看占比与状态；\`${command} plan\` 看缺什么。`,
        `2. 把「最近任务内容」「最近任务完成程度」写进 \`state.json\`（或 \`--from\` 一个 JSON patch），再 \`${command} execute --next "<下一步>"\`。`,
        '3. 新开会话，把 `.handover/seed.md` 的内容作为第一条消息发过去（embed 模式自带全文）。',
        '4. 旧会话保留原样，不要删除。',
        '',
        '## 硬约束',
        '- 12 段标题固定编号 1–12；第 4、5 段不能为空。',
        '- 只写已确认事实，推测标「待验证」；不写密码、token、验证码、手机号、本机绝对路径。',
        '- 交接默认沿用原模型与推理强度，只有用户点名才换。',
      ].join('\n')
    : [
        '# Session handover protocol (handover-kit 1.0)',
        '',
        'This repo keeps cross-session handovers in `.handover/`: `journal.md` is the 12-section handover for humans/LLMs, `state.json` is the machine-readable state.',
        '',
        '## When',
        '- Context usage ≥ 50%, or the user says "hand over / new session / continue": do it immediately, do not ask first.',
        '- Clear degradation (repeated mistakes, forgotten facts, repeated tool failures) or goal drift: hand over too.',
        '- Otherwise do not rotate sessions just for the sake of it.',
        '',
        '## How',
        `1. \`${command} status\` for usage/state; \`${command} plan\` for what is missing.`,
        `2. Fill "latest task" and "completion status" in \`state.json\` (or pass a JSON patch with \`--from\`), then \`${command} execute --next "<next step>"\`.`,
        '3. Open a new session and send `.handover/seed.md` as the first message (embed mode carries the full journal).',
        '4. Leave the old session untouched; never delete it.',
        '',
        '## Hard rules',
        '- Keep the 12 numbered headings; sections 4 and 5 must not be empty.',
        '- Facts only; mark guesses as "unverified". No passwords, tokens, codes, phone numbers or absolute local paths.',
        '- Keep the previous model and reasoning effort unless the user explicitly asks to switch.',
      ].join('\n')
  return [BEGIN, body, END].join('\n')
}

export function claudeMdBlock(opts = {}) {
  return ruleBlock(opts).replace('# 会话交接协议（handover-kit 1.0）', '# 会话交接协议（handover-kit 1.0）\n\n> Claude Code: `handover` MCP server + SessionStart/PreCompact hooks are installed by `handover-kit export --target claude`.')
}

export function skillMarkdown({ command = 'npx -y handover-kit' } = {}) {
  return [
    '---',
    'name: handover',
    'description: Rotate to a fresh session without losing context. Use when context usage passes 50%, the model is degrading, the goal drifted, or the user asks to hand over / start a new session.',
    '---',
    '',
    '# Handover',
    '',
    '## Trigger',
    'Run when ANY is true: context ≥ 50%; user asks to hand over / switch session; repeated mistakes or forgotten confirmed facts; the goal changed since the session started. Otherwise keep working.',
    '',
    '## Procedure',
    `1. \`${command} status --json\` — read ratio, threshold, current state.`,
    `2. \`${command} plan --json\` — lists missing fields. Fill them.`,
    '3. Write the 12 sections. Sections 4 (latest task) and 5 (completion) are mandatory: say what you were doing and exactly what is verified vs. left.',
    `4. \`${command} execute --next "<one concrete next step>" --json\` — writes \`.handover/journal.md\`, \`state.json\`, \`seed.md\`, and archives a copy.`,
    '5. Start a new session and send `.handover/seed.md` (embed mode) or point it at `.handover/journal.md` (reference mode).',
    '6. End the old turn with: "Handed over to session <id>". Never hand over twice in a row.',
    '',
    '## Rules',
    '- Default to the same model and reasoning effort; switch only when the user names one.',
    '- Facts only, mark guesses as unverified.',
    '- No secrets, phone numbers, or absolute machine paths in the journal.',
    '- Old session stays untouched.',
  ].join('\n')
}

export function cursorRule({ command = 'npx -y handover-kit' } = {}) {
  return [
    '---',
    'description: Session handover protocol (handover-kit)',
    'alwaysApply: true',
    '---',
    '',
    ruleBlock({ command, lang: 'zh' }).replace(BEGIN, '').replace(END, '').trim(),
  ].join('\n')
}
