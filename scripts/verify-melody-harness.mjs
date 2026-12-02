#!/usr/bin/env node
// Melody Moves developer harness (M1 PR 4), driven in Chromium on the on
// build, as a phone (real touch events), an iPad (touch, landscape) and a
// desktop (mouse and keyboard). AC-14: place, move, lengthen, shorten,
// delete, undo and redo by touch, mouse and keyboard; plus the D1 sizes,
// tap vs scroll, hit-testing, confirmations in the page, saving, rotation,
// export, playback, rhythm first, giving pitches and the timing check.
// M2 PR 5: chords from Chord Moves, the chord list and its edits, the four
// groups, the limitations note, the suggestion line, chords on/off, the
// PR 4 review notes, and chord onsets in the timing check.
//
//   VITE_MELODY_MOVES=on npx vite build --outDir dist-melody-on
//   node scripts/verify-melody-harness.mjs
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

// 4189: not used by any other check (verify-demo uses 4184 and leaves its
// preview server running for the rest of the CI job).
const PORT = 4189
const BASE = `http://localhost:${PORT}`
const URL_ = `${BASE}/melody-moves`
const server = spawn('npx', ['vite', 'preview', '--outDir', 'dist-melody-on', '--port', String(PORT), '--strictPort'], { stdio: 'pipe', detached: true })
let serverOutput = ''
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`preview server did not start on port ${PORT}:\n${serverOutput}`)), 30000)
  const onData = d => {
    serverOutput += String(d)
    if (String(d).replace(/\x1b\[[0-9;]*m/g, '').includes(`:${PORT}`)) { clearTimeout(timer); resolve() }
  }
  server.stdout.on('data', onData)
  server.stderr.on('data', onData)
  server.on('exit', code => { clearTimeout(timer); reject(new Error(`preview server exited (${code}) on port ${PORT}:\n${serverOutput}`)) })
})
const stopServer = () => { try { process.kill(-server.pid) } catch {} }

const failures = []
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'}  ${label}${detail ? `  (${detail})` : ''}`)
  if (!ok) failures.push(label)
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--autoplay-policy=no-user-gesture-required'] })

async function openHarness(contextOptions) {
  const context = await browser.newContext(contextOptions)
  const page = await context.newPage()
  const errors = []
  const dialogs = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('dialog', d => { dialogs.push(d.message()); d.dismiss() })
  await page.goto(URL_, { waitUntil: 'load' })
  await page.waitForSelector('[data-testid="harness"]', { timeout: 30000 })
  return { context, page, errors, dialogs }
}

const notes = page => page.$$eval('[data-testid="note"]', els => els.map(e => ({ id: +e.dataset.noteId, pitch: +e.dataset.pitch, start: +e.dataset.start, length: +e.dataset.length, selected: e.dataset.selected === 'true' })))
const geometry = page => page.$eval('[data-testid="grid"]', el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, col: +el.dataset.colPx, row: +el.dataset.rowPx, step: +el.dataset.step, top0: +el.dataset.topPitch } })
// Viewport point of a cell (tick, pitch) centre, after scrolling it into view.
async function cellPoint(page, tick, pitch) {
  await page.$eval('[data-testid="grid-scroll"]', (el, { tick, pitch }) => {
    const g = el.querySelector('[data-testid="grid"]')
    const col = +g.dataset.colPx / +g.dataset.step
    el.scrollLeft = Math.max(0, tick * col - 60)
    el.scrollTop = Math.max(0, (+g.dataset.topPitch - pitch) * +g.dataset.rowPx - 80)
    el.scrollIntoView({ block: 'center' }) // a click elsewhere may have scrolled the page
  }, { tick, pitch })
  const g = await geometry(page)
  return { x: g.left + (tick / g.step) * g.col + g.col / 2, y: g.top + (g.top0 - pitch) * g.row + g.row / 2, g }
}
// Buttons by name, inside a container so the status line's own Undo is not confused with the action bar's.
const button = (page, name, within = 'action-bar') => page.getByTestId(within).getByRole('button', { name, exact: true })
const confirmButton = (page, name) => button(page, name, 'confirm')
const givingButton = (page, name) => button(page, name, 'giving')

async function touch(page, cdp, points) {
  const [first, ...rest] = points
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] })
  for (const p of rest) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(80)
}
const drag = (x, y, dx, dy, steps = 6) => Array.from({ length: steps + 1 }, (_, i) => ({ x: x + (dx * i) / steps, y: y + (dy * i) / steps }))

// MM-02: the ruler stays at the top of the grid at every vertical scroll
// position, and still sets the cursor where it is tapped.
async function rulerStaysInView(page, label) {
  const r = await page.evaluate(async () => {
    const s = document.querySelector('[data-testid="grid-scroll"]')
    const ru = document.querySelector('[data-testid="ruler"]')
    const frame = () => new Promise(res => requestAnimationFrame(() => res()))
    const out = []
    for (const y of [0, 150, 400, 900, s.scrollHeight]) {
      s.scrollTop = y; await frame()
      out.push({ y: Math.round(s.scrollTop), off: Math.round(ru.getBoundingClientRect().top - s.getBoundingClientRect().top) })
    }
    s.scrollTop = s.scrollHeight; s.scrollLeft = 0; await frame()
    return { out, max: s.scrollHeight - s.clientHeight }
  })
  const bad = r.out.filter(o => Math.abs(o.off - 1) > 2) // 1 px: the scroll box's border
  check(`${label}: the ruler stays at the top while scrolling through the pitches (MM-02)`, bad.length === 0 && r.out.at(-1).y >= r.max - 1, JSON.stringify(r.out))
  // Tap the ruler on beat 2 at the bottom of the scroll range: the cursor moves there.
  const ruler = await page.locator('[data-testid="ruler"]').boundingBox()
  const geo = await geometry(page)
  await page.mouse.click(geo.left + (12 * geo.col) / geo.step + 3, ruler.y + ruler.height / 2)
  const tick = +(await page.getAttribute('[data-testid="cursor"]', 'data-tick'))
  check(`${label}: the ruler still sets the cursor when scrolled to the lowest pitches`, tick === 12, `cursor at ${tick}`)
  await page.evaluate(() => { const s = document.querySelector('[data-testid="grid-scroll"]'); s.scrollTop = 0 })
  await page.click('[data-testid="ruler"]', { position: { x: 5, y: 10 } })
}

async function sizes(page, label, wantRow) {
  const small = await page.$$eval('button, select, input[type="number"], a[href]', els => els.filter(e => e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label'), w: r.width, h: r.height } }).filter(r => r.w < 43.5 || r.h < 43.5))
  check(`${label}: every control is at least 44 × 44 px (D1-R30)`, small.length === 0, small.slice(0, 5).map(s => `${s.t} ${s.w.toFixed(0)}×${s.h.toFixed(0)}`).join(', '))
  const g = await geometry(page)
  check(`${label}: grid columns ≥ 32 px, rows ${wantRow} px (D1-R31)`, g.col >= 32 && g.row === wantRow, `column ${g.col.toFixed(1)} px, row ${g.row} px`)
  const kb = await page.$$eval('[data-testid="keyboard"] button', els => els.map(e => +e.dataset.pitch % 12))
  check(`${label}: keyboard gives all 12 pitches (D1-R19)`, new Set(kb).size === 12, `${kb.length} keys`)
}

try {
  // ---------------- phone, touch ----------------
  {
    const { context, page, errors, dialogs } = await openHarness({ ...devices['iPhone 13'] })
    const cdp = await context.newCDPSession(page)
    console.log('\nPhone (iPhone 13 emulation, touch)')
    check('Phone: harness loads with its title', (await page.title()) === 'Melody Moves (in development) — Kynda Learning')
    await sizes(page, 'Phone', 40)
    check('Phone: one octave of keys on a phone (D1-R19)', (await page.$$('[data-testid="keyboard"] button')).length === 12)
    await rulerStaysInView(page, 'Phone')

    // Tap an empty cell: place, select (D1-R17).
    let p = await cellPoint(page, 12, 64)
    await touch(page, cdp, [p])
    let ns = await notes(page)
    check('Touch tap on empty grid places a note one grid step long and selects it', ns.length === 1 && ns[0].start === 12 && ns[0].pitch === 64 && ns[0].length === 6 && ns[0].selected, JSON.stringify(ns))
    check('Save status after the edit: "Saved on this device"', (await page.textContent('[data-testid="save-status"]')).includes('Saved on this device'))

    // A touch moving more than 10 px scrolls and places nothing (D1-R18).
    const before = await page.$eval('[data-testid="grid-scroll"]', el => [el.scrollLeft, el.scrollTop])
    p = await cellPoint(page, 30, 67)
    const sb = await page.$eval('[data-testid="grid-scroll"]', el => [el.scrollLeft, el.scrollTop])
    await touch(page, cdp, drag(p.x, p.y, -60, -50))
    const sa = await page.$eval('[data-testid="grid-scroll"]', el => [el.scrollLeft, el.scrollTop])
    check('Touch drag on empty grid scrolls and places nothing (D1-R18, R32)', (await notes(page)).length === 1 && (sa[0] !== sb[0] || sa[1] !== sb[1]), `scroll ${sb} -> ${sa}; was ${before}`)

    // Select first, then drag (PD-31): drag the selected note later by two steps.
    p = await cellPoint(page, 12, 64)
    await touch(page, cdp, drag(p.x, p.y, 2 * p.g.col, 0))
    ns = await notes(page)
    check('Touch drag on the selected note moves it in whole grid steps (one action)', ns[0].start === 24, JSON.stringify(ns))
    await button(page, 'Undo').click()
    check('Undo restores the drag as one step (D1-R13)', (await notes(page))[0].start === 12)

    // End handle drag lengthens.
    p = await cellPoint(page, 12, 64)
    const endX = p.x - p.g.col / 2 + p.g.col // the note's end
    await touch(page, cdp, drag(endX + 8, p.y, 2 * p.g.col, 0))
    ns = await notes(page)
    check('Touch drag on the end handle lengthens the note (D1-R28)', ns[0].length === 18, JSON.stringify(ns))

    // Adjacent note: a tap in the handle area without movement goes to what is underneath (D1-R47).
    await button(page, 'Undo').click()
    p = await cellPoint(page, 18, 64)
    await touch(page, cdp, [p]) // places a note where the first ends, selects it
    p = await cellPoint(page, 12, 64)
    await touch(page, cdp, [p]) // select the first again
    p = await cellPoint(page, 18, 64)
    await touch(page, cdp, [{ x: p.x - p.g.col / 2 + 4, y: p.y }]) // inside the first note's handle, on the second
    ns = await notes(page)
    check('Tap inside a handle area selects the adjacent note underneath (D1-R47)', ns.find(n => n.start === 18)?.selected === true, JSON.stringify(ns))

    // Buttons: Longer, Shorter, Earlier, Later, Delete; disabled when they cannot act.
    await button(page, 'Shorter').click() // quaver -> 3 ticks, the minimum
    ns = await notes(page)
    check('Shorter by button; at the 3-tick minimum Shorter is visibly disabled (D1-R6, R27)', ns.find(n => n.start === 18)?.length === 3 && await button(page, 'Shorter').isDisabled(), JSON.stringify(ns))
    await button(page, 'Longer').click()
    check('Longer by button', (await notes(page)).find(n => n.start === 18)?.length === 9)
    await button(page, 'Delete').click()
    check('Delete removes the selected note; nothing selected (D1-R8, R24)', (await notes(page)).length === 1 && (await page.textContent('[data-testid="selection"]')).includes('Nothing selected'))

    // Keyboard entry at the cursor (D1-R19, R23).
    await page.locator('[data-testid="ruler"]').click({ position: { x: 2, y: 10 } })
    await page.locator('[data-testid="keyboard"] button[data-pitch="67"]').tap()
    await page.locator('[data-testid="keyboard"] button[data-pitch="69"]').tap()
    ns = await notes(page)
    check('Keyboard taps place notes at the cursor and advance it', ns.some(n => n.start === 0 && n.pitch === 67) && ns.some(n => n.start === 6 && n.pitch === 69), JSON.stringify(ns))

    // Rotation keeps all state (D1-R37).
    const keep = JSON.stringify(await notes(page))
    await page.setViewportSize({ width: 844, height: 390 })
    await page.waitForTimeout(200)
    check('Rotating keeps all state (D1-R37)', JSON.stringify(await notes(page)) === keep)
    await page.setViewportSize({ width: 390, height: 844 })

    // Loop shortening with notes asks in the page (D1-R9); never a browser dialogue.
    await page.locator('[data-testid="keyboard"] button[data-pitch="71"]').tap()
    p = await cellPoint(page, 60, 64)
    await page.locator('select').first().selectOption('4')
    p = await cellPoint(page, 150, 64)
    await touch(page, cdp, [p])
    await page.locator('select').first().selectOption('2')
    check('Shortening the loop over notes asks first, in the page (D1-R9)', await page.isVisible('[data-testid="confirm"]'))
    await confirmButton(page, 'Cancel').click()
    check('Cancel keeps the loop and the notes', (await notes(page)).some(n => n.start === 150))
    await page.locator('select').first().selectOption('2')
    await confirmButton(page, 'Shorten').click()
    check('Shorten removes the notes past the new end', !(await notes(page)).some(n => n.start >= 96))
    check('No browser dialogue was ever shown', dialogs.length === 0, dialogs.join(' | '))

    // Reload: the melody is restored and saved; history cleared (D1-R16, R44).
    const saved = JSON.stringify((await notes(page)).map(({ pitch, start, length }) => ({ pitch, start, length })))
    await page.reload()
    await page.waitForSelector('[data-testid="harness"]')
    const after = JSON.stringify((await notes(page)).map(({ pitch, start, length }) => ({ pitch, start, length })))
    check('Reload restores the melody from this device', after === saved)
    check('…and says "Saved on this device"; undo history cleared', (await page.textContent('[data-testid="save-status"]')).includes('Saved on this device') && await button(page, 'Undo').isDisabled())
    check('Phone: no page errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ---------------- iPad, touch, landscape ----------------
  {
    const { context, page, errors } = await openHarness({ ...devices['iPad (gen 7) landscape'] })
    console.log('\niPad (landscape emulation, touch)')
    await sizes(page, 'iPad', 40)
    check('iPad: two octaves of keys (D1-R19)', (await page.$$('[data-testid="keyboard"] button')).length === 24)
    await rulerStaysInView(page, 'iPad')
    check('iPad: action bar beside the grid', await page.isVisible('[data-testid="action-bar"]'))
    check('iPad: no page errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ---------------- desktop, mouse and keyboard ----------------
  {
    const { context, page, errors, dialogs } = await openHarness({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    console.log('\nDesktop (mouse and keyboard)')
    await sizes(page, 'Desktop', 24)
    // Mouse placement and drag.
    let p = await cellPoint(page, 0, 60)
    await page.mouse.click(p.x, p.y)
    p = await cellPoint(page, 12, 62)
    await page.mouse.click(p.x, p.y)
    let ns = await notes(page)
    check('Mouse click places notes', ns.length === 2)
    p = await cellPoint(page, 12, 62)
    await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + p.g.col * 2, p.y, { steps: 5 }); await page.mouse.up()
    check('Mouse drag moves the selected note', (await notes(page)).some(n => n.pitch === 62 && n.start === 24), JSON.stringify({ notes: await notes(page), p: { x: Math.round(p.x), y: Math.round(p.y) }, hit: await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e?.dataset?.testid ?? e?.tagName }, p) }))

    // Keyboard shortcuts (D1-R43).
    await page.keyboard.press('ArrowUp')
    check('Up: step in the frame (D before → E)', (await notes(page)).some(n => n.start === 24 && n.pitch === 64))
    await page.keyboard.press('Shift+ArrowDown')
    check('Shift+Down: a semitone', (await notes(page)).some(n => n.start === 24 && n.pitch === 63))
    await page.keyboard.press('Shift+ArrowRight')
    check('Shift+Right: later', (await notes(page)).some(n => n.start === 30))
    await page.keyboard.press(']')
    check('] longer', (await notes(page)).some(n => n.start === 30 && n.length === 12))
    await page.keyboard.press('[')
    check('[ shorter', (await notes(page)).some(n => n.start === 30 && n.length === 6))
    await page.keyboard.press('Control+z')
    check('Ctrl+Z undo', (await notes(page)).some(n => n.start === 30 && n.length === 12))
    await page.keyboard.press('Control+Shift+Z')
    check('Ctrl+Shift+Z redo', (await notes(page)).some(n => n.start === 30 && n.length === 6))
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+y')
    check('Ctrl+Y redo', (await notes(page)).some(n => n.start === 30 && n.length === 6))
    await page.keyboard.press('ArrowLeft')
    check('Left: previous note selected', (await notes(page)).find(n => n.start === 0)?.selected === true)
    await page.keyboard.press('Escape')
    check('Escape deselects', (await notes(page)).every(n => !n.selected))
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Delete')
    check('Delete key deletes the selected note', (await notes(page)).length === 1)
    // Shortcuts off while typing in the tempo field.
    const tempo = page.getByLabel('Tempo')
    await tempo.click()
    await tempo.press('ArrowUp')
    await page.keyboard.press('Backspace')
    check('Shortcuts are off while typing in the tempo field (D1-R43)', (await notes(page)).length === 1)
    await tempo.fill('120')
    await tempo.press('Enter')
    check('Tempo typed', (await tempo.inputValue()) === '120')
    await button(page, 'Undo').click()
    await page.waitForTimeout(100)
    const undone = await tempo.inputValue()
    await button(page, 'Redo').click()
    await page.waitForTimeout(100)
    check('The tempo field follows Undo and Redo (PR 4 correction)', undone !== '120' && (await tempo.inputValue()) === '120', `undo → ${undone}, redo → ${await tempo.inputValue()}`)

    // Play and stop (D1-R38, R41).
    await page.locator('[data-testid="play"]').click()
    await page.waitForTimeout(700)
    check('Play: the playhead moves', await page.isVisible('[data-testid="playhead"]'))
    await page.keyboard.press('Space')
    await page.waitForTimeout(100)
    check('Space stops; the playhead returns to the cursor', !(await page.isVisible('[data-testid="playhead"]')) && (await page.textContent('[data-testid="play"]')) === 'Play')

    // Export MIDI (D1-R46).
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-midi"]').click()])
    check('Export MIDI downloads a .mid file with the straight-timing note beside it', /\.mid$/.test(download.suggestedFilename()) && (await page.textContent('body')).includes('MIDI exports straight timing'), download.suggestedFilename())

    // A confirmation re-asks when the melody changes while it is open (PR 4 correction).
    await button(page, 'Clear melody').click()
    const asked = await page.textContent('[data-testid="confirm-message"]')
    await page.locator('[data-testid="keyboard"] button[data-pitch="65"]').click() // adds a note while the question is open
    const countBefore = (await notes(page)).length
    await confirmButton(page, 'Clear').click()
    const reasked = await page.isVisible('[data-testid="confirm-notice"]')
    const msgNow = await page.textContent('[data-testid="confirm-message"]')
    check('A confirmation is not applied after the melody changed; it asks again with the current details', reasked && (await notes(page)).length === countBefore && msgNow !== asked, `before: "${asked}" / now: "${msgNow}"`)
    await confirmButton(page, 'Clear').click()
    check('…and applies once confirmed again', (await notes(page)).length === 0 && !(await page.isVisible('[data-testid="confirm"]')))

    // Rhythm first, then giving pitches (D1-R20, R21).
    await page.locator('select').first().selectOption('1')
    await tempo.fill('160'); await tempo.press('Enter')
    await page.locator('[data-testid="tap-rhythm"]').click()
    await page.waitForTimeout(700) // inside the count-in bar (1.5 s at 160 BPM)
    await page.locator('[data-testid="tap-pad"]').dispatchEvent('pointerdown')
    await page.waitForTimeout(100)
    await page.locator('[data-testid="tap-pad"]').dispatchEvent('pointerup')
    check('A tap during the count-in is ignored (PR 4 correction)', (await page.textContent('[data-testid="tap-count"]')).startsWith('0 taps'))
    await page.waitForTimeout(1000) // now inside the pass
    for (let i = 0; i < 4; i++) {
      await page.locator('[data-testid="tap-pad"]').dispatchEvent('pointerdown')
      await page.waitForTimeout(120)
      await page.locator('[data-testid="tap-pad"]').dispatchEvent('pointerup')
      await page.waitForTimeout(220)
    }
    await page.waitForSelector('[data-testid="giving"]', { timeout: 4000 }).catch(() => {})
    ns = await notes(page)
    check('Tap rhythm: one pass of taps becomes notes at the rhythm pitch', ns.length === 4 && ns.every(n => n.pitch === ns[0].pitch), JSON.stringify(ns))
    check('Tap timing is reported in milliseconds (D1-R22)', await page.isVisible('[data-testid="tap-stats"]'))
    check('"Giving pitches" mode starts at the first new note', await page.isVisible('[data-testid="giving"]'))
    check('Tap rhythm plays exactly one pass: playback has stopped by itself (PR 4 correction)', (await page.textContent('[data-testid="play"]')) === 'Play' && await page.isVisible('[data-testid="tap-rhythm"]'))
    await page.locator('[data-testid="keyboard"] button[data-pitch="64"]').click()
    await page.locator('[data-testid="keyboard"] button[data-pitch="67"]').click()
    ns = await notes(page)
    check('Giving pitches: each key sets the current note and moves on', ns[0].pitch === 64 && ns[1].pitch === 67, JSON.stringify(ns.map(n => n.pitch)))
    // Delete the current note while giving pitches: the mode skips to the next note (PR 4 correction).
    const cur = +(await page.getAttribute('[data-testid="giving"]', 'data-note-id'))
    await button(page, 'Delete').click()
    await page.waitForTimeout(100)
    const nextId = await page.getAttribute('[data-testid="giving"]', 'data-note-id').catch(() => null)
    ns = await notes(page)
    check('Deleting the current note while giving pitches skips to the next note; the mode continues', nextId !== null && +nextId !== cur && ns.some(n => n.id === +nextId) && ns.length === 3, `was ${cur}, now ${nextId}; ${JSON.stringify(ns)}`)
    await givingButton(page, 'Done').click()
    check('Done leaves the mode; editing was never locked', !(await page.isVisible('[data-testid="giving"]')))

    // MM-01: a first-beat tap 25 ms before the pass starts is kept and lands on beat 1.
    await button(page, 'Clear melody').click()
    if (await page.isVisible('[data-testid="confirm"]')) await confirmButton(page, 'Clear').click()
    await page.locator('[data-testid="tap-rhythm"]').click()
    const early = await page.evaluate(async () => {
      const h = window.__melodyMovesHarness
      const sleep = ms => new Promise(r => setTimeout(r, ms))
      while (!h.tapRun()) await sleep(2)
      const { passStart, earlyWindow } = h.tapRun()
      while (h.audibleNow() < passStart - 0.025) await sleep(1)
      const pad = document.querySelector('[data-testid="tap-pad"]')
      pad.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
      const at = h.audibleNow() - passStart
      const kept = h.tapRun()?.down !== null
      await sleep(80)
      pad.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      return { at, earlyWindow, kept }
    })
    await page.waitForSelector('[data-testid="giving"]', { timeout: 4000 }).catch(() => {})
    ns = await notes(page)
    const stats = await page.textContent('[data-testid="tap-stats"]').catch(() => '')
    check('MM-01: a first-beat tap just before the pass starts is kept and placed on beat 1', early.at < 0 && early.at > -early.earlyWindow && early.kept && ns.length === 1 && ns[0].start === 0, `tap at ${(early.at * 1000).toFixed(1)} ms, window ${(early.earlyWindow * 1000).toFixed(1)} ms; ${JSON.stringify(ns)}`)
    check('MM-01: the timing report shows that tap as early (negative)', /mean -\d/.test(stats), stats)
    if (await page.isVisible('[data-testid="giving"]')) await givingButton(page, 'Done').click()
    check('Desktop: no browser dialogue', dialogs.length === 0)
    check('Desktop: no page errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // ---------------- chords (M2 PR 5) ----------------
  {
    // Chord Moves' own storage, as Chord Moves writes it: a current
    // progression and two saved ones (one longer than 8 chords).
    const e = (chord, notes, k = 0) => ({ chord, notes, guitarPositionIndex: 0, keysPositionIndex: k })
    const C = e('C', ['C4', 'E4', 'G4']); const Am = e('Am', ['A3', 'C4', 'E4']); const F = e('F', ['F3', 'A3', 'C4']); const G7 = e('G7', ['G3', 'B3', 'D4', 'F4'])
    const current = [C, Am, F, G7, e('C7#9', ['C3', 'E3', 'G3', 'Bb3', 'D#4'], 1)]
    const saved = [
      { name: 'Verse', savedAt: '2026-11-28T09:00:00.000Z', chords: [e('Dm', ['D4', 'F4', 'A4']), G7, C] },
      { name: 'Long', savedAt: '2026-11-29T09:00:00.000Z', chords: [C, F, G7, Am, C, F, G7, Am, F, G7] },
      { name: 'Low', savedAt: null, chords: [C, e('C', ['C-1', 'E-1', 'G-1'], 1)] },
    ]
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await context.addInitScript(({ current, saved }) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('chordMovesProgression', JSON.stringify(current))
      localStorage.setItem('chordMovesSavedProgressions', JSON.stringify(saved))
      localStorage.setItem('cm_tier', 'pro')
    }, { current, saved })
    const page = await context.newPage()
    const errors = []
    const dialogs = []
    page.on('pageerror', x => errors.push(String(x)))
    page.on('dialog', d => { dialogs.push(d.message()); d.dismiss() })
    await page.goto(URL_, { waitUntil: 'load' })
    await page.waitForSelector('[data-testid="harness"]', { timeout: 30000 })
    console.log('\nChords (desktop, Chord Moves data on this device, Pro voicings)')
    const chords = () => page.$$eval('[data-testid="chord"]', els => els.map(x => ({ id: +x.dataset.chordId, symbol: x.dataset.symbol, start: +x.dataset.start, length: +x.dataset.length, text: x.textContent })))
    const cmBefore = await page.evaluate(() => [localStorage.getItem('chordMovesProgression'), localStorage.getItem('chordMovesSavedProgressions')])
    check('Chords: the voicing note says chords sound as Chord Moves plays them (Pro here)', (await page.textContent('[data-testid="chord-voicing-note"]')).includes('Pro voicings'))
    check('Chords: the four groups are all offered, 25 types in all (AP 59)', (await page.$$('[data-testid="chord-group"]')).length === 4 && (await page.$$('[data-testid="chord-picker"] button[data-type-id]')).length === 25)
    check('Chords: the limitations note lists L1 to L7', ((await page.textContent('[data-testid="limitations-note"]')).match(/\bL[1-7] /g) ?? []).length >= 7)

    await page.getByTestId('import-open').click()
    const opts = await page.$$eval('[data-testid="import-option"]', els => els.map(x => x.textContent))
    check('Import offers the current progression and every saved one', opts.length === 4 && opts[0].includes('Current progression · 5 chords') && opts[1].includes('Saved "Verse"') && opts[2].includes('10 chords'), JSON.stringify(opts))
    await page.getByTestId('import-go').click()
    let cs = await chords()
    check('Import: one bar per chord from bar 1 (Decision E)', JSON.stringify(cs.map(c => [c.symbol, c.start, c.length])) === JSON.stringify([['C', 0, 48], ['Am', 48, 48], ['F', 96, 48], ['G7', 144, 48], ['C7#9', 192, 48]]), JSON.stringify(cs))
    check('Import: the loop grows to 8 bars to hold 5 chords', (await page.inputValue('select >> nth=0')) === '8')
    check('Import: the chord lane shows each chord above the grid', (await page.$$('[data-testid="lane-chord"]')).length === 5)
    check('Import: a six- or five-note chord is shown with its note count', cs[4].text.includes('5 notes'), cs[4].text)
    const joins = await page.textContent('[data-testid="chord-joins"]').catch(() => '')
    check('Neighbouring chords that release and strike the same pitch on one tick are listed', joins.includes('C → Am (C4 E4, bar 2 beat 1)'), joins)
    const sug = await page.textContent('[data-testid="suggestion"]')
    check('Import: the key reading is shown as a suggestion with its reason; the frame is unchanged (AC-23c)', /Suggested reading of the imported chords: C Major\./i.test(sug) && (await page.textContent('[data-testid="harness"]')).includes('(starting frame)'), sug)
    await page.getByTestId('suggestion-apply').click()
    check('Use as home: applying the suggestion is the author\'s own action', (await page.textContent('[data-testid="harness"]')).includes('(your frame)') && (await page.textContent('[data-testid="suggestion"]')).includes('This is your frame'))
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click()

    // Re-import: existing chords are replaced only after a confirmation that names them.
    await page.getByTestId('import-open').click()
    await page.getByTestId('import-option').nth(2).click()
    check('More than 8 chords: the author picks which 8', await page.isVisible('[data-testid="import-window"]'))
    await page.selectOption('[data-testid="import-window"]', '2')
    await page.getByTestId('import-go').click()
    const msg = await page.textContent('[data-testid="confirm-message"]').catch(() => '')
    check('Importing over chords asks first, in the page, naming the chords that go', /replaces the 5 chords already here \(C, Am, F, G7, C7#9\)/.test(msg), msg)
    await confirmButton(page, 'Import').click()
    cs = await chords()
    check('…the chosen window (chords 3 to 10) is imported', cs.length === 8 && cs[0].symbol === 'G7' && cs[7].symbol === 'G7', JSON.stringify(cs.map(c => c.symbol)))
    check('…and the two left out are named', (await page.textContent('[data-testid="status-line"]')).includes('Not imported: C (outside the 8 chords chosen), F (outside the 8 chords chosen)'))
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click()
    cs = await chords()
    check('One undo restores the previous chords exactly', cs.length === 5 && cs[4].symbol === 'C7#9')

    // Chord edits as buttons.
    await page.locator('[data-testid="chord"][data-symbol="F"]').click()
    const sel = page.getByTestId('chord-selected')
    check('Selecting a chord shows its construction and the pitches it sounds for you', (await sel.textContent()).includes('Construction: F A C') && (await sel.textContent()).includes('Sounding for you: F3 A3 C4'), await sel.textContent())
    await sel.getByRole('button', { name: 'Shorter', exact: true }).click()
    await sel.getByRole('button', { name: 'Later', exact: true }).click()
    cs = await chords()
    let f = cs.find(c => c.symbol === 'F')
    check('Shorter and Later edit the chord by the grid step', f && f.length < 48 && f.start > 96, JSON.stringify(f))
    await sel.getByRole('button', { name: 'Delete chord', exact: true }).click()
    check('Delete chord removes it', !(await chords()).some(c => c.symbol === 'F'))
    await button(page, 'Undo').click(); await button(page, 'Undo').click(); await button(page, 'Undo').click()
    f = (await chords()).find(c => c.symbol === 'F')
    check('Undo restores each chord edit in turn', f && f.start === 96 && f.length === 48, JSON.stringify(f))
    // Change the voicing and the bass of a builder chord.
    await page.locator('[data-testid="chord"][data-symbol="C"]').first().click()
    await page.selectOption('[data-testid="chord-voicing"]', '1')
    check('Voicing: Drop-2 for the selected chord', (await page.getByTestId('chord-selected').textContent()).includes('voicing: Drop-2'))
    await page.selectOption('[data-testid="chord-bass"]', 'E')
    check('Bass: a slash bass for the selected chord', (await chords()).some(c => c.symbol === 'C/E'))
    // Add a chord from Group 4 at the cursor in an empty bar.
    await page.getByRole('button', { name: 'Clear chords' }).click()
    await page.locator('[data-testid="chord-picker"] button[data-type-id="13"]').click()
    await page.getByTestId('add-chord').click()
    cs = await chords()
    check('Add a Group 4 chord at the cursor (C13, six notes)', cs.length === 1 && cs[0].symbol === 'C13' && cs[0].start === 0 && cs[0].text.includes('6 notes'), JSON.stringify(cs))
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click(); await page.getByRole('button', { name: 'Undo', exact: true }).first().click()

    // PR 4 review checks shown in the page.
    await page.getByTestId('import-open').click()
    await page.getByTestId('import-option').nth(3).click()
    await page.getByTestId('import-go').click()
    if (await page.isVisible('[data-testid="confirm"]')) await confirmButton(page, 'Import').click()
    const skippedText = await page.textContent('[data-testid="chord-skipped"]').catch(() => '')
    check('A voicing that playback and export leave out is warned about, with the reason', /^⚠ C \(bar 2 beat 1\) is not heard and not exported: Drop-2 \(Pro\) gives E-2, outside the MIDI range/.test(skippedText), skippedText)
    check('…and is shown faded in the lane and as "not played" in the list', (await chords())[1].text.includes('not played'))
    // A chord sustained over the bar playback starts from: C held for 2 bars.
    await page.getByRole('button', { name: 'Clear chords' }).click()
    const ruler = await page.locator('[data-testid="ruler"]').boundingBox()
    const geo = await geometry(page)
    await page.$eval('[data-testid="grid-scroll"]', el => { el.scrollLeft = 0 })
    await page.mouse.click(geo.left + 3, ruler.y + ruler.height / 2)
    await page.locator('[data-testid="chord-picker"] button[data-type-id="maj"]').click()
    await page.getByTestId('add-chord').click()
    for (let i = 0; i < 20 && !(await chords())[0]?.text.includes('2 bars'); i++) await page.getByTestId('chord-selected').getByRole('button', { name: 'Longer', exact: true }).click()
    await page.locator('[data-testid="ruler"]').scrollIntoViewIfNeeded()
    const ruler2 = await page.locator('[data-testid="ruler"]').boundingBox()
    const geo2 = await geometry(page)
    await page.mouse.click(geo2.left + (48 * geo2.col) / geo2.step + 3, ruler2.y + ruler2.height / 2)
    const sus = await page.textContent('[data-testid="chord-sustained"]').catch(() => '')
    check('Playing from a bar inside a sustained chord says it is struck there and held to its end', sus.startsWith('Playing from bar 2: C (from bar 1) is struck at the start of bar 2 and held until its end at bar 3 beat 1'), `${sus} | chords ${JSON.stringify((await chords()).map(c => c.text))} | cursor ${await page.getAttribute('[data-testid="cursor"]', 'data-tick')}`)
    // A melody pitch the chord also sounds.
    await page.$eval('[data-testid="grid-scroll"]', el => { el.scrollLeft = 0 })
    const ruler3 = await page.locator('[data-testid="ruler"]').boundingBox()
    const geo3 = await geometry(page)
    await page.mouse.click(geo3.left + 3, ruler3.y + ruler3.height / 2)
    await page.locator('[data-testid="keyboard"] button[data-pitch="64"]').click()
    const sh = await page.textContent('[data-testid="chord-shared"]').catch(() => '')
    check('A pitch the melody and the chord sound together is listed', sh.includes('E4 with C (bar 1 beat 1)'), sh)

    // Chords on and off while playing.
    await page.locator('[data-testid="play"]').click()
    await page.waitForTimeout(300)
    await page.getByTestId('chords-on').uncheck()
    await page.waitForTimeout(200)
    await page.getByTestId('chords-on').check()
    check('Chords on/off while playing keeps playing', (await page.textContent('[data-testid="play"]')) === 'Stop')
    await page.locator('[data-testid="play"]').click()

    const download = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-midi').click()]).then(([d]) => d)
    check('Export MIDI with chords downloads a file', /\.mid$/.test(download.suggestedFilename()))
    const cmAfter = await page.evaluate(() => [localStorage.getItem('chordMovesProgression'), localStorage.getItem('chordMovesSavedProgressions')])
    check('Chord Moves\' stored progressions are byte-identical afterwards (AP 43)', cmAfter[0] === cmBefore[0] && cmAfter[1] === cmBefore[1])
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[data-testid="harness"]')
    check('Chords are saved on this device and restored on reload', (await chords()).some(c => c.symbol === 'C' && c.length === 96))
    await sizes(page, 'Desktop with chords', 24)
    check('Chords: no browser dialogue', dialogs.length === 0, dialogs.join(' | '))
    check('Chords: no page errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }

  // Free voicings: a logged-out Chord Moves user hears Close.
  {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } })
    await context.addInitScript(() => { localStorage.setItem('chordMovesProgression', JSON.stringify([{ chord: 'C7#9', notes: ['C3', 'E3', 'G3', 'Bb3', 'D#4'], guitarPositionIndex: 0, keysPositionIndex: 1 }])) })
    const page = await context.newPage()
    await page.goto(URL_, { waitUntil: 'load' })
    await page.waitForSelector('[data-testid="harness"]')
    await page.getByTestId('import-open').click()
    await page.getByTestId('import-go').click()
    await page.locator('[data-testid="chord"]').first().click()
    const t = await page.textContent('[data-testid="chord-selected"]')
    check('Without Pro: Drop-2 chosen, Close heard, as in Chord Moves', (await page.textContent('[data-testid="chord-voicing-note"]')).includes('Close voicings') && t.includes('Drop-2 chosen; Close heard') && t.includes('Sounding for you: C3 E3 G3 Bb3 D#4'), t)
    await context.close()
  }

  // ---------------- audio unlock inside the first gesture ----------------
  {
    // A browser with the normal autoplay policy: audio may start only inside a gesture.
    const strict = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
    const context = await strict.newContext({ viewport: { width: 1024, height: 768 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto(URL_, { waitUntil: 'load' })
    await page.waitForSelector('[data-testid="harness"]', { timeout: 30000 })
    console.log('\nAudio unlock (normal autoplay policy)')
    const before = await page.evaluate(() => typeof window.__melodyMovesAudioState === 'function' ? window.__melodyMovesAudioState() : 'not created')
    const p = await cellPoint(page, 0, 60)
    await page.mouse.click(p.x, p.y)
    await page.waitForTimeout(300)
    const after = await page.evaluate(() => typeof window.__melodyMovesAudioState === 'function' ? window.__melodyMovesAudioState() : 'not created')
    check('The first tap on the grid unlocks audio inside that gesture', after === 'running', `before ${before}, after ${after}`)

    // MM-03: recovery after an interruption (Chromium cannot lock a screen,
    // so the page is hidden and the context suspended by hand).
    const hide = state => page.evaluate(st => {
      Object.defineProperty(document, 'visibilityState', { value: st, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    await page.locator('[data-testid="play"]').click()
    await page.waitForTimeout(400)
    await hide('hidden')
    await page.evaluate(() => window.__melodyMovesHarness.suspendAudio())
    await page.waitForTimeout(1200)
    const whileHidden = await page.evaluate(() => window.__melodyMovesAudioState())
    check('MM-03: hiding the page stops playback', (await page.textContent('[data-testid="play"]')) === 'Play', `audio ${whileHidden}`)
    await hide('visible')
    await page.locator('[data-testid="play"]').click()
    await page.waitForTimeout(600)
    const st1 = await page.evaluate(() => window.__melodyMovesAudioState())
    check('MM-03: after an interruption, one tap on Play restarts audio and playback', st1 === 'running' && await page.isVisible('[data-testid="playhead"]'), `audio ${st1}`)
    await page.locator('[data-testid="play"]').click() // Stop
    // Hidden and shown again while the context still claims to run: the next
    // Play restarts it fully (suspend and resume inside the gesture).
    await hide('hidden'); await hide('visible')
    await page.locator('[data-testid="play"]').click()
    await page.waitForTimeout(600)
    const log = await page.evaluate(() => window.__melodyMovesHarness.audioLog())
    const lastUnlock = log.filter(e => e.kind === 'unlock').at(-1)
    const lastResult = log.filter(e => e.kind === 'unlocked').at(-1)
    check('MM-03: a context flagged as interrupted is cycled inside the gesture and plays', lastUnlock?.cycle === true && lastResult?.result === 'running' && await page.isVisible('[data-testid="playhead"]'), JSON.stringify(lastUnlock))
    check('MM-03: no "Audio did not start" report when audio started', !(await page.textContent('[data-testid="status-line"]')).includes('Audio did not start'))
    await page.locator('[data-testid="play"]').click()
    check('Audio unlock: no page errors', errors.length === 0, errors.join(' | '))
    await strict.close()
  }

  // ---------------- timing check page ----------------
  {
    const { context, page, errors } = await openHarness({ viewport: { width: 1024, height: 768 } })
    await page.goto(`${URL_}?timing-check`)
    await page.getByRole('button', { name: 'Run timing check' }).click()
    await page.waitForSelector('[data-testid="timing-result"], [data-testid="timing-failed"]', { timeout: 60000 })
    const json = await page.locator('[data-testid="timing-result"] textarea').inputValue().catch(() => '')
    const r = json ? JSON.parse(json) : null
    console.log('\nTiming check page (Chromium)')
    check('Timing check runs on the device and reports numbers', r && r.complete, r ? `raw n ${r.keysChainRawMs.n}, compensated n ${r.melodyCompensatedMs.n}, click n ${r.clickMs.n}, complete ${r.complete}` : json.slice(0, 200))
    if (r) check('Timing check: compensated melody measured on the device matches the render check (mean within ±0.5 ms, worst ±2 ms)', r.melodyCompensatedMs.n >= 8 && Math.abs(r.melodyCompensatedMs.meanMs) <= 0.5 && Math.abs(r.melodyCompensatedMs.worstMs) <= 2, `raw ${r.keysChainRawMs.minMs.toFixed(2)}–${r.keysChainRawMs.maxMs.toFixed(2)} ms; compensated (measured) ${r.melodyCompensatedMs.minMs.toFixed(2)}–${r.melodyCompensatedMs.maxMs.toFixed(2)} ms, mean ${r.melodyCompensatedMs.meanMs.toFixed(2)} ms; click worst ${r.clickMs.worstMs.toFixed(2)} ms at ${r.sampleRate} Hz`)
    if (r) check('Timing check: the raw delay is measured separately and is the larger one', r.keysChainRawMs.n >= 8 && r.keysChainRawMs.meanMs > 5)
    if (r) check('Timing check: chord onsets, with the same compensation, measured in the same render (±2 ms)', r.chordCompensatedMs?.n === 8 && Math.abs(r.chordCompensatedMs.worstMs) <= 2 && Math.max(...r.chordCompensatedMs.notesPerChord) >= 6, r.chordCompensatedMs ? `${r.chordCompensatedMs.minMs.toFixed(2)}–${r.chordCompensatedMs.maxMs.toFixed(2)} ms, mean ${r.chordCompensatedMs.meanMs.toFixed(2)} ms; notes ${r.chordCompensatedMs.notesPerChord.join(',')}` : 'missing')
    check('Timing check: no page errors', errors.length === 0, errors.join(' | '))
    await context.close()
  }
} catch (err) {
  failures.push(String(err?.stack || err))
  console.error(err)
} finally {
  await browser.close()
  stopServer()
}
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`)
  process.exit(1)
}
console.log('\nMelody Moves harness: all checks passed.')
process.exit(0)
