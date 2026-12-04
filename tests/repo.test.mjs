/**
 * Repository hygiene tests.
 *
 * These are the rules that keep a public repository usable: a real license, one
 * version number, no build artifacts in the tree, no duplicated documents, and
 * a checksum manifest that actually matches what ships. They run in CI on every
 * operating system, so a Windows checkout is checked as well.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, test } from 'node:test'

import { MANIFEST, ROOT, buildManifest, listShippedFiles } from '../scripts/lib/manifest.mjs'

const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
/** True for a file or a directory: `package.json` "files" mixes both. */
const exists = (rel) => {
  try {
    statSync(join(ROOT, rel))
    return true
  } catch {
    return false
  }
}

const VERSION = read('VERSION').trim()
const MANIFESTS = ['package.json', 'kit/source/package.json']

describe('version', () => {
  test('VERSION is a semver string', () => {
    assert.match(VERSION, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
  })

  test('every package.json carries the same version as VERSION', () => {
    for (const rel of MANIFESTS) {
      const pkg = JSON.parse(read(rel))
      assert.equal(pkg.version, VERSION, `${rel} version`)
    }
  })

  test('CHANGELOG documents the current version', () => {
    const changelog = read('CHANGELOG.md')
    assert.match(changelog, new RegExp(`^##\\s+\\[?${VERSION.replace(/\./g, '\\.')}\\]?\\s*$`, 'm'))
  })
})

describe('licensing', () => {
  test('LICENSE is the MIT text', () => {
    const license = read('LICENSE')
    assert.match(license, /^MIT License/)
    assert.match(license, /Permission is hereby granted, free of charge/)
    assert.match(license, /THE SOFTWARE IS PROVIDED "AS IS"/)
  })

  test('NOTICE explains scope and third-party status', () => {
    const notice = read('NOTICE')
    assert.match(notice, /Third-party code/)
    assert.match(notice, /independent, community project/)
  })

  test('kit keeps its own LICENSE inside the published package', () => {
    assert.ok(exists('kit/source/LICENSE'))
  })

  test('both package manifests declare license, repository, homepage, bugs, author', () => {
    for (const rel of MANIFESTS) {
      const pkg = JSON.parse(read(rel))
      assert.equal(pkg.license, 'MIT', `${rel} license`)
      assert.ok(pkg.repository?.url, `${rel} repository`)
      assert.ok(pkg.homepage, `${rel} homepage`)
      assert.ok(pkg.bugs?.url, `${rel} bugs`)
      assert.ok(pkg.author, `${rel} author`)
    }
  })
})

describe('repository hygiene', () => {
  test('no build artifacts are committed', () => {
    const artifacts = listShippedFiles().filter((rel) => /\.(tgz|tar\.gz)$/.test(rel))
    assert.deepEqual(artifacts, [], 'tarballs belong to releases, not to the tree')
  })

  test('no document exists twice', () => {
    // Only the documentation trees: example fixtures under
    // `kit/source/examples/` intentionally contain an archive copy of a journal.
    const groups = new Map()
    for (const rel of listShippedFiles()) {
      if (!isDocument(rel)) continue
      const digest = digestOf(rel)
      const bucket = groups.get(digest) ?? []
      bucket.push(rel)
      groups.set(digest, bucket)
    }
    const duplicates = [...groups.values()].filter((paths) => paths.length > 1)
    assert.deepEqual(duplicates, [], 'the same document must live in exactly one place')
  })

  test('CHECKSUMS.txt matches every shipped file', () => {
    assert.ok(exists(MANIFEST), `${MANIFEST} is missing`)
    assert.equal(read(MANIFEST), buildManifest().text)
  })

  test('the host plugin imports nothing outside the Node standard library', () => {
    const source = read('host/plugin/handover/index.js')
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1])
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:'), `unexpected import: ${specifier}`)
    }
  })
})

describe('manifests', () => {
  test('keywords are unique, lowercase and non-empty', () => {
    for (const rel of MANIFESTS) {
      const keywords = JSON.parse(read(rel)).keywords ?? []
      assert.ok(keywords.length > 0, `${rel} has no keywords`)
      assert.equal(new Set(keywords).size, keywords.length, `${rel} keywords are not unique`)
      for (const keyword of keywords) {
        assert.equal(keyword, keyword.toLowerCase(), `${rel} keyword not lowercase: ${keyword}`)
        assert.ok(keyword.trim().length > 0, `${rel} has a blank keyword`)
      }
    }
  })

  test('the kit package ships the files it claims to ship', () => {
    const pkg = JSON.parse(read('kit/source/package.json'))
    for (const entry of pkg.files ?? []) {
      assert.ok(
        exists(join('kit/source', entry)),
        `kit/source/package.json "files" lists a missing path: ${entry}`,
      )
    }
  })
})

describe('documentation', () => {
  test('both README editions exist and reference each other', () => {
    assert.match(read('README.md'), /README\.zh-CN\.md/)
    assert.match(read('README.zh-CN.md'), /README\.md/)
  })

  test('relative links in shipped Markdown resolve', () => {
    const broken = []
    for (const rel of documentationFiles()) {
      const text = read(rel)
      for (const target of markdownLinks(text)) {
        if (/^(?:[a-z]+:|\/|#)/i.test(target)) continue
        const clean = target.split('#')[0].split('?')[0]
        if (!clean) continue
        const resolved = resolve(dirname(join(ROOT, rel)), decodeURI(clean))
        const inside = relative(ROOT, resolved)
        if (inside.startsWith('..') || !statExists(resolved)) {
          broken.push(`${rel} -> ${target}`)
        }
      }
    }
    assert.deepEqual(broken, [], 'fix or remove these relative links')
  })
})

// --- helpers ---------------------------------------------------------------

function statExists(path) {
  try {
    statSync(path)
    return true
  } catch {
    return false
  }
}

function digestOf(rel) {
  return createHash('sha256').update(readFileSync(join(ROOT, rel))).digest('hex')
}

/** Documentation trees only: suite docs, kit docs, and the top-level reports. */
function isDocument(rel) {
  if (!rel.endsWith('.md')) return false
  if (!rel.includes('/')) return true
  return rel.startsWith('docs/') || rel.startsWith('kit/source/docs/')
}

function documentationFiles() {
  const out = ['README.md', 'README.zh-CN.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md']
  for (const dir of ['docs', 'kit/source', 'kit/source/docs']) {
    let entries
    try {
      entries = readdirSync(join(ROOT, dir), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) out.push(`${dir}/${entry.name}`)
    }
  }
  return [...new Set(out)].filter(exists)
}

function markdownLinks(text) {
  const links = []
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    links.push(match[1])
  }
  return links
}
