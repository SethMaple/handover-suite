import { SECTIONS, validateJournal, validateState } from './spec.js'

const SECRET_PATTERNS = [
  { id: 'private-key', label: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { id: 'anthropic-key', label: 'Anthropic API key', re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { id: 'openai-key', label: 'OpenAI-style API key', re: /sk-[A-Za-z0-9_-]{24,}/ },
  { id: 'github-token', label: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { id: 'google-key', label: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/ },
  { id: 'aws-key', label: 'AWS access key id', re: /AKIA[0-9A-Z]{16}/ },
  { id: 'jwt', label: 'JWT', re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { id: 'slack-token', label: 'Slack token', re: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { id: 'bearer', label: 'Bearer token', re: /Bearer\s+[A-Za-z0-9._-]{24,}/i },
  { id: 'assignment', label: 'credential assignment', re: /\b(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd)\b\s*[:=]\s*['"]?[A-Za-z0-9_\-./+]{12,}/i },
]

const PRIVACY_PATTERNS = [
  { id: 'home-path', label: 'absolute home path', re: /(?:\/root\/|\/home\/[^/\s]+\/|[A-Za-z]:\\Users\\[^\\\s]+\\)/ },
  { id: 'phone-cn', label: 'Chinese mobile number', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ },
  { id: 'email-private', label: 'email address', re: /[A-Za-z0-9._%+-]+@(?:qq|163|126|gmail|outlook|hotmail)\.com/i },
]

function scanLines(text, patterns) {
  const findings = []
  const lines = String(text ?? '').split('\n')
  lines.forEach((line, index) => {
    const seen = new Set()
    for (const pattern of patterns) {
      const match = pattern.re.exec(line)
      if (!match) continue
      const value = match[0]
      // The same token can match several patterns; report it once.
      if (seen.has(value)) continue
      seen.add(value)
      findings.push({
        id: pattern.id,
        label: pattern.label,
        line: index + 1,
        preview: `${value.slice(0, 4)}***${value.slice(-2)}`,
      })
    }
  })
  return findings
}

export function scanSecrets(text) {
  return scanLines(text, SECRET_PATTERNS)
}

export function scanPrivacy(text) {
  return scanLines(text, PRIVACY_PATTERNS)
}

/**
 * Full audit: spec conformance, state/journal consistency, secrets, privacy,
 * freshness and archive presence. Never rewrites files.
 */
export function audit({ state, journal, config = {}, now = Date.now(), checkPrivacy = true } = {}) {
  const errors = []
  const warnings = []
  const info = {}

  const journalReport = validateJournal(journal ?? '')
  for (const message of journalReport.errors) errors.push({ code: 'journal', message })
  for (const n of journalReport.unexpectedTitle) {
    warnings.push({ code: 'journal-title', message: `section ${n} heading does not match a known title alias` })
  }

  if (state === null || state === undefined) {
    errors.push({ code: 'state', message: '.handover/state.json is missing — run `handover-kit init` first' })
  } else {
    const stateReport = validateState(state)
    for (const item of stateReport.errors) errors.push({ code: 'state', field: item.field, message: item.message })
    for (const message of stateReport.warnings) warnings.push({ code: 'state', message })
    info.status = state.status
    info.specVersion = state.specVersion
    info.updatedAt = state.updatedAt
    info.handovers = state.handovers?.length ?? 0

    const hours = state.updatedAt ? Math.round(((now - Date.parse(state.updatedAt)) / 3_600_000) * 10) / 10 : null
    info.ageHours = hours
    if (hours !== null && Number.isFinite(hours) && config.staleAfterHours && hours > config.staleAfterHours) {
      warnings.push({ code: 'stale', message: `handover is ${hours}h old (threshold ${config.staleAfterHours}h)` })
    }
    if (state.status === 'handed-over' && !state.handovers?.length) {
      warnings.push({ code: 'state', message: 'status is handed-over but no handover record exists' })
    }
    if (journal && state.latestTask?.summary && !String(journal).includes(state.latestTask.summary.slice(0, 24))) {
      warnings.push({ code: 'drift', message: 'journal and state.json disagree on the latest task — re-run execute to re-render' })
    }
  }

  const secrets = scanSecrets(journal ?? '')
  if (secrets.length) errors.push({ code: 'secret', message: `journal contains ${secrets.length} credential-like value(s); values are masked below` })
  const privacy = checkPrivacy ? scanPrivacy(journal ?? '') : []
  for (const finding of privacy) {
    warnings.push({ code: 'privacy', message: `line ${finding.line}: ${finding.label}` })
  }

  const sectionCount = Object.keys(journalReport.sections).length
  info.sections = sectionCount
  if (sectionCount > 0 && sectionCount < SECTIONS.length) {
    warnings.push({ code: 'journal', message: `only ${sectionCount}/12 sections found` })
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    secrets,
    privacy,
    info,
  }
}
