#!/usr/bin/env node
// Proves the shared progression module is browser-free (M2 PR 1; AP 62).
//
//   node scripts/scan-shared-progression.mjs [dir]   default src/shared/progression
//
// Unlike the Melody Moves core, this module may use Tonal and Chord Moves'
// own pure utilities: that is how it reuses the authoritative voicing code
// instead of copying it (AP 130). So the scan follows every import, from each
// module file, through every file it reaches, and requires:
//   - the only package anywhere in that closure is "tonal";
//   - every reached file is a plain .js module (no .jsx, no React);
//   - no reached file uses a browser or platform global (window, document,
//     navigator, storage, audio contexts, timers, fetch, React, Tone, ...).
// Test files (*.test.js) may also import node:test, node:assert, node:fs and
// "tone" (to check Tone reads note names as the reader does); their own
// imports are not followed. The tests themselves run in plain Node with the
// browser globals removed (scripts/lib/plain-node.mjs).
// Exits 1 with a list of findings.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_DIR = 'src/shared/progression'
const PACKAGES = new Set(['tonal'])
const TEST_ALLOWED = new Set(['node:test', 'node:assert', 'node:assert/strict', 'node:fs', 'tone'])
const FORBIDDEN_GLOBALS = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB',
  'AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'AudioWorklet',
  'requestAnimationFrame', 'setTimeout', 'setInterval', 'fetch', 'XMLHttpRequest',
  'HTMLElement', 'self', 'require', 'Tone', 'React', 'safeStorage',
]

function walk(d) {
  return readdirSync(d).flatMap(name => {
    const p = join(d, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

function stripComments(src) {
  let out = ''
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1
      out += src.slice(i, j + 1)
      i = j
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      out += src.slice(i, end + 2).replace(/[^\n]/g, ' ')
      i = end + 1
    } else out += c
  }
  return out
}

const stripStrings = code => code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, m => m[0] + ' '.repeat(m.length - 2) + m[0])

function specifiersOf(code) {
  return [
    ...code.matchAll(/\bimport\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/g),
    ...code.matchAll(/\bexport\s+(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+['"]([^'"]+)['"]/g),
    ...code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map(m => m[1])
}

export function scanSharedProgression(dir = DEFAULT_DIR) {
  const root = resolve(dir)
  const findings = []
  const own = walk(root).filter(f => f.endsWith('.js') || f.endsWith('.mjs'))
  const queue = own.map(f => ({ file: f, isTest: /\.test\.m?js$/.test(f) }))
  const seen = new Set()
  while (queue.length) {
    const { file, isTest } = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    const rel = relative(process.cwd(), file)
    if (extname(file) !== '.js' && extname(file) !== '.mjs') { findings.push(`${rel}: not a plain .js module`); continue }
    if (!existsSync(file)) { findings.push(`${rel}: imported but missing`); continue }
    const code = stripComments(readFileSync(file, 'utf8'))
    if (/\bimport\s*\(\s*[^'"\s]/.test(code)) findings.push(`${rel}: dynamic import with a computed path`)
    for (const spec of specifiersOf(code)) {
      if (isTest && TEST_ALLOWED.has(spec)) continue
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        if (!PACKAGES.has(spec)) findings.push(`${rel}: imports "${spec}" (only "tonal" is allowed)`)
        continue
      }
      const target = resolve(dirname(file), spec)
      // A test's own helpers are not followed; module imports always are.
      if (isTest && !target.startsWith(root)) {
        if (extname(target) !== '.js') findings.push(`${rel}: imports "${spec}", not a plain .js module`)
        continue
      }
      queue.push({ file: target, isTest: false })
    }
    const bare = stripStrings(code)
    for (const name of FORBIDDEN_GLOBALS) {
      const re = new RegExp(`(?<![.\\w$])${name}(?![\\w$])(?!\\s*:)`)
      if (re.test(bare)) findings.push(`${rel}: uses ${name}`)
    }
  }
  return { files: own.length, reached: seen.size, findings }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] || DEFAULT_DIR
  const { files, reached, findings } = scanSharedProgression(dir)
  if (!files) {
    console.error(`✗ ${dir}: no source files found`)
    process.exit(1)
  }
  if (findings.length) {
    console.error(`✗ ${dir}: not browser-free:\n  ${findings.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`✓ ${dir}: ${files} files, ${reached} modules reached; only "tonal" as a package, no .jsx, no browser globals`)
}
