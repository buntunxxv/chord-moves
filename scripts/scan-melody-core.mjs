#!/usr/bin/env node
// AC-33: proves the Melody Moves core is platform-independent (AP 62).
//
//   node scripts/scan-melody-core.mjs [dir]     default src/tools/melody-moves/core
//
// For every .js file in the folder (recursively):
//   - each import / export-from / dynamic import() must be a relative path
//     that stays inside the folder: no packages (React, Tone, tonal, ...), no
//     browser or app modules, no node: built-ins. Test files (*.test.js) may
//     also import node:test and node:assert, and nothing else from outside.
//   - outside comments, no browser or platform global is used (window,
//     document, navigator, storage, audio contexts, timers, fetch, ...), and
//     no source of non-determinism (Math.random, Date) in non-test modules.
//     Test files may read globalThis (plainNode.test.js checks it is bare).
// Exits 1 with a list of findings. scripts/scan-melody-core.test.mjs shows
// the scan fails on planted faults.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_DIR = 'src/tools/melody-moves/core'
const TEST_ALLOWED = new Set(['node:test', 'node:assert', 'node:assert/strict'])
const FORBIDDEN_GLOBALS = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB',
  'AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'AudioWorklet',
  'requestAnimationFrame', 'setTimeout', 'setInterval', 'fetch', 'XMLHttpRequest',
  'HTMLElement', 'globalThis', 'self', 'process', 'require', 'Tone', 'React',
]
const NONDETERMINISTIC = [/\bMath\.random\b/, /\bDate\b/, /\bperformance\b/, /\bcrypto\b/]

function walk(d) {
  return readdirSync(d).flatMap(name => {
    const p = join(d, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

// Removes comments, keeping string contents (import paths live in strings).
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

// Blanks string contents so words inside report messages are not read as code.
function stripStrings(code) {
  return code.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, m => m[0] + ' '.repeat(m.length - 2) + m[0])
}

export function scanCore(dir = DEFAULT_DIR) {
  const root = resolve(dir)
  const findings = []
  const files = walk(root).filter(f => f.endsWith('.js') || f.endsWith('.mjs'))
  for (const file of files) {
    const rel = relative(process.cwd(), file)
    const isTest = /\.test\.m?js$/.test(file)
    const code = stripComments(readFileSync(file, 'utf8'))
    const specifiers = [
      ...code.matchAll(/\bimport\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/g),
      ...code.matchAll(/\bexport\s+(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+['"]([^'"]+)['"]/g),
      ...code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map(m => m[1])
    if (/\bimport\s*\(\s*[^'"\s]/.test(code)) findings.push(`${rel}: dynamic import with a computed path`)
    for (const spec of specifiers) {
      if (isTest && TEST_ALLOWED.has(spec)) continue
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        findings.push(`${rel}: imports "${spec}" (only relative imports inside the core are allowed)`)
        continue
      }
      const target = resolve(dirname(file), spec)
      if (target !== root && !target.startsWith(root + sep)) findings.push(`${rel}: imports "${spec}", outside the core`)
    }
    const bare = stripStrings(code)
    for (const name of FORBIDDEN_GLOBALS) {
      // Tests may read globalThis, to check that browser globals are absent.
      if (isTest && name === 'globalThis') continue
      // A property access (x.window) or an object key (window:) is not a global use.
      const re = new RegExp(`(?<![.\\w$])${name}(?![\\w$])(?!\\s*:)`)
      if (re.test(bare)) findings.push(`${rel}: uses ${name}`)
    }
    if (!isTest) for (const re of NONDETERMINISTIC) if (re.test(bare)) findings.push(`${rel}: uses ${re.source.replace(/\\b/g, '').replace(/\\/g, '')} (the core is deterministic)`)
  }
  return { files: files.length, findings }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] || DEFAULT_DIR
  const { files, findings } = scanCore(dir)
  if (!files) {
    console.error(`✗ ${dir}: no source files found`)
    process.exit(1)
  }
  if (findings.length) {
    console.error(`✗ ${dir}: not platform-independent (AC-33):\n  ${findings.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`✓ ${dir}: ${files} files, relative imports inside the core only, no browser globals (AC-33)`)
}
