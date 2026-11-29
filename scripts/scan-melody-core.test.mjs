// The AC-33 scan passes on the real core and fails on each planted fault.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanCore } from './scan-melody-core.mjs'

test('the real Melody Moves core is clean', () => {
  const { files, findings } = scanCore()
  assert.ok(files >= 8)
  assert.deepEqual(findings, [])
})

function scanOne(source, name = 'mod.js') {
  const dir = mkdtempSync(join(tmpdir(), 'mm-core-scan-'))
  try {
    mkdirSync(join(dir, 'core'))
    writeFileSync(join(dir, 'core', 'ok.js'), 'export const x = 1\n')
    writeFileSync(join(dir, 'core', name), source)
    return scanCore(join(dir, 'core')).findings
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const FAULTS = {
  'a package import': "import * as Tone from 'tone'\n",
  'React': "import { useState } from 'react'\n",
  'an import from outside the core': "import { safeStorage } from '../../shared/safeStorage.js'\n",
  'a re-export from outside': "export * from '../synth.js'\n",
  'a node built-in in a module': "import { readFileSync } from 'node:fs'\n",
  'a dynamic import of a package': "const t = await import('tone')\n",
  'a computed dynamic import': "const m = await import(name)\n",
  'window': 'export const w = () => window.innerWidth\n',
  'document': "export const d = () => document.title\n",
  'navigator': 'export const n = () => navigator.userAgent\n',
  'localStorage': "export const s = () => localStorage.getItem('k')\n",
  'AudioContext': 'export const a = () => new AudioContext()\n',
  'setTimeout': 'export const t = f => setTimeout(f, 1)\n',
  'Math.random': 'export const r = () => Math.random()\n',
  'Date': 'export const now = () => Date.now()\n',
}

for (const [what, source] of Object.entries(FAULTS)) {
  test(`the scan fails on ${what}`, () => {
    assert.ok(scanOne(source).length > 0, `no finding for: ${source}`)
  })
}

test('comments, strings, property names and object keys are not findings', () => {
  const src = [
    '// window, document and localStorage are not used here',
    '/* import x from "tone" */',
    "export const msg = 'the window of time'",
    'export const o = { document: 1 }',
    'export const p = o => o.navigator',
    "export * from './ok.js'",
  ].join('\n')
  assert.deepEqual(scanOne(src), [])
})

test('test files may import node:test and node:assert, and read globalThis', () => {
  const src = "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('x', () => assert.ok(!('window' in globalThis)))\n"
  assert.deepEqual(scanOne(src, 'x.test.js'), [])
  assert.ok(scanOne("import { readFileSync } from 'node:fs'\n", 'y.test.js').length > 0)
})
