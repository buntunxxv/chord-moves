// The shared progression scan passes on the real module and fails on each
// planted fault, including one hidden in a file the module only reaches.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanSharedProgression } from './scan-shared-progression.mjs'

test('the real shared progression module is clean', () => {
  const { files, reached, findings } = scanSharedProgression()
  assert.ok(files >= 4)
  assert.ok(reached > files, 'imports are followed')
  assert.deepEqual(findings, [])
})

function scanWith(source, helper = 'export const h = 1\n') {
  const dir = mkdtempSync(join(tmpdir(), 'shared-prog-scan-'))
  try {
    mkdirSync(join(dir, 'progression'))
    mkdirSync(join(dir, 'utils'))
    writeFileSync(join(dir, 'utils', 'helper.js'), helper)
    writeFileSync(join(dir, 'progression', 'mod.js'), source)
    return scanSharedProgression(join(dir, 'progression')).findings
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const FAULTS = {
  'a package other than tonal': "import * as Tone from 'tone'\n",
  'React': "import { useState } from 'react'\n",
  'window': 'export const w = () => window.innerWidth\n',
  'localStorage': "export const s = () => localStorage.getItem('k')\n",
  'safeStorage': "export const s = () => safeStorage.getItem('k')\n",
  'setTimeout': 'export const t = f => setTimeout(f, 1)\n',
  'a computed dynamic import': 'const m = await import(name)\n',
  'a .jsx import': "import X from '../utils/X.jsx'\n",
}

for (const [name, source] of Object.entries(FAULTS)) {
  test(`fails on ${name}`, () => assert.ok(scanWith(source).length > 0))
}

test('fails on a browser global inside a module the code only reaches', () => {
  const findings = scanWith("import { h } from '../utils/helper.js'\nexport const x = h\n", 'export const h = () => document.title\n')
  assert.ok(findings.some(f => f.includes('helper.js') && f.includes('document')))
})

test('fails on a package import inside a reached module', () => {
  const findings = scanWith("import { h } from '../utils/helper.js'\nexport const x = h\n", "import { Howl } from 'howler'\nexport const h = 1\n")
  assert.ok(findings.some(f => f.includes('howler')))
})

test('passes on tonal and plain relative modules', () => {
  assert.deepEqual(scanWith("import { Note } from 'tonal'\nimport { h } from '../utils/helper.js'\nexport const x = [Note, h]\n"), [])
})
