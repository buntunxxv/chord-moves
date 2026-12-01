// Storage failures (AP 82; D1-R44, R45) and restored-data validation, in
// plain Node with fake backends.
import test from 'node:test'
import assert from 'node:assert/strict'
import { MAIN_KEY, RECOVERY_PREFIX, VERSION, createMelodyStore, parseStored, restoreComposition, serialise } from './storage.js'
import { createComposition, createEditor, dispatch } from './core/index.js'

// A Map-backed device. `faults` switch on failures.
function fakeBackend(seed = {}, faults = {}) {
  const data = new Map(Object.entries(seed))
  const writes = []
  return {
    data,
    writes,
    persistence: () => (faults.unavailable ? 'none' : faults.temporary ? 'temporary' : 'device'),
    read(key) {
      if (faults.unavailable) return { ok: false, reason: 'unavailable' }
      if (faults.readThrows?.(key)) return { ok: false, reason: 'failed' }
      const v = data.has(key) ? data.get(key) : null
      return { ok: true, value: faults.readBack && data.has(key) ? faults.readBack(key, v) : v }
    },
    write(key, value) {
      writes.push(key)
      if (faults.unavailable) return { ok: false, reason: 'unavailable' }
      if (faults.quota?.(key)) return { ok: false, reason: 'quota' }
      if (faults.writeFails?.(key)) return { ok: false, reason: 'failed' }
      data.set(key, String(value))
      return { ok: true }
    },
  }
}

const melody = () => {
  let s = createEditor()
  for (const [tick, pitch] of [[0, 60], [6, 62], [12, 64]]) s = dispatch(s, { type: 'place', tick, pitch }).state
  return dispatch(s, { type: 'setHome', pitchClass: 7 }).state.composition
}
const fixedNow = () => new Date('2026-11-29T18:00:00.000Z')

// ---------- happy path ----------

test('a save reads back before it says "Saved on this device"; load restores exactly', () => {
  const b = fakeBackend()
  const store = createMelodyStore({ backend: b })
  assert.equal(store.load().status.state, 'empty')
  const c = melody()
  const st = store.save(c)
  assert.equal(st.state, 'saved')
  assert.equal(st.message, 'Saved on this device')
  assert.equal(st.offerMidiExport, false)
  const again = createMelodyStore({ backend: b }).load()
  assert.deepEqual(again.composition, c)
  assert.equal(JSON.parse(b.data.get(MAIN_KEY)).version, VERSION, 'stored data carries a version number')
  assert.match(MAIN_KEY, /^kyndaTools\.melodyMoves\./)
})

// ---------- unavailable, throwing, failed or full ----------

test('storage unavailable (blocked): not saved, persistent, offers MIDI export; nothing written', () => {
  const b = fakeBackend({}, { unavailable: true })
  const store = createMelodyStore({ backend: b })
  const l = store.load()
  assert.equal(l.composition, null)
  assert.equal(l.status.state, 'not-saved')
  assert.equal(l.status.reason, 'unavailable')
  assert.equal(l.status.offerMidiExport, true)
  const st = store.save(melody())
  assert.equal(st.state, 'not-saved')
  assert.match(st.message, /Export MIDI/)
  assert.equal(b.data.size, 0)
})

test('storage that throws on read: not saved, reason given', () => {
  const store = createMelodyStore({ backend: fakeBackend({}, { readThrows: () => true }) })
  const l = store.load()
  assert.equal(l.status.state, 'not-saved')
  assert.equal(l.status.reason, 'read-failed')
  assert.equal(l.status.offerMidiExport, true)
})

test('R45 regression: the first read of the main key fails but writing works: autosave never overwrites it', () => {
  // Something is stored that cannot be read this time (a transient failure,
  // or data the browser refuses to hand back). It may be the author's melody.
  const existing = serialise(melody())
  const b = fakeBackend({ [MAIN_KEY]: existing }, { readThrows: k => k === MAIN_KEY })
  const store = createMelodyStore({ backend: b })
  const l = store.load()
  assert.equal(l.composition, null)
  assert.equal(l.status.reason, 'read-failed')
  for (let i = 0; i < 5; i++) {
    const st = store.save(melody())
    assert.equal(st.state, 'not-saved')
    assert.equal(st.reason, 'read-failed')
    assert.equal(st.offerMidiExport, true)
  }
  assert.ok(!b.writes.includes(MAIN_KEY), 'nothing ever written to the main key')
  assert.equal(b.data.get(MAIN_KEY), existing, 'the stored data is exactly as it was')
  assert.equal(store.locked, true)
})

test('nothing is saved before load() has looked at what is already there', () => {
  const b = fakeBackend({ [MAIN_KEY]: 'garbage' })
  const store = createMelodyStore({ backend: b })
  const st = store.save(melody())
  assert.equal(st.state, 'not-saved')
  assert.equal(st.reason, 'not-loaded')
  assert.equal(b.writes.length, 0)
})

test('storage that lasts only for the visit is never presented as saved on the device', () => {
  const b = fakeBackend({}, { temporary: true })
  const store = createMelodyStore({ backend: b })
  assert.equal(store.load().status.reason, 'temporary')
  const st = store.save(melody())
  assert.equal(st.state, 'not-saved')
  assert.equal(st.reason, 'temporary')
  assert.doesNotMatch(st.message, /^Saved/)
  assert.equal(st.offerMidiExport, true)
  assert.equal(b.writes.length, 0)
})

test('a failed write and a quota-exceeded write never say saved', () => {
  for (const [faults, reason] of [[{ writeFails: k => k === MAIN_KEY }, 'failed'], [{ quota: k => k === MAIN_KEY }, 'quota']]) {
    const store = createMelodyStore({ backend: fakeBackend({}, faults) })
    store.load()
    const st = store.save(melody())
    assert.equal(st.state, 'not-saved')
    assert.equal(st.reason, reason)
    assert.equal(st.offerMidiExport, true)
    assert.equal(store.status.state, 'not-saved', 'persistent until a save succeeds')
  }
})

test('a write that does not read back the same is not saved', () => {
  const store = createMelodyStore({ backend: fakeBackend({}, { readBack: (k, v) => (k === MAIN_KEY ? v.slice(0, -1) : v) }) })
  store.load()
  const st = store.save(melody())
  assert.equal(st.state, 'not-saved')
  assert.equal(st.reason, 'verify')
})

test('the not-saved status clears only after a later write reads back', () => {
  let failing = true
  const store = createMelodyStore({ backend: fakeBackend({}, { writeFails: () => failing }) })
  store.load()
  assert.equal(store.save(melody()).state, 'not-saved')
  failing = false
  assert.equal(store.save(melody()).state, 'saved')
})

// ---------- unreadable data: D1-R45 ----------

const UNREADABLE = {
  corrupt: '{"format":"kynda-melody-moves","version":1,"composition":',
  'not JSON at all': 'hello',
  'wrong format': JSON.stringify({ format: 'something-else', version: 1 }),
  newer: JSON.stringify({ format: 'kynda-melody-moves', version: 2, composition: {} }),
  'unknown version': JSON.stringify({ format: 'kynda-melody-moves', version: 'one', composition: {} }),
  malformed: JSON.stringify({ format: 'kynda-melody-moves', version: 1, composition: { notes: 'x' } }),
  'overlapping notes': JSON.stringify({ format: 'kynda-melody-moves', version: 1, composition: { ...createComposition(), notes: [{ id: 1, pitch: 60, start: 0, length: 12 }, { id: 2, pitch: 62, start: 6, length: 6 }], nextId: 3 } }),
}

for (const [what, raw] of Object.entries(UNREADABLE)) {
  test(`R45 ${what}: copied to a verified recovery key before anything is written, then a new melody starts`, () => {
    const b = fakeBackend({ [MAIN_KEY]: raw })
    const store = createMelodyStore({ backend: b, now: fixedNow })
    const l = store.load()
    assert.equal(l.composition, null, 'malformed data is never loaded')
    assert.equal(l.notice.kind, 'recovered')
    assert.match(l.notice.key, new RegExp(`^${RECOVERY_PREFIX.replace(/\./g, '\\.')}`))
    assert.equal(b.data.get(l.notice.key), raw, 'the copy is exact')
    assert.equal(b.writes[0], l.notice.key, 'the recovery copy is the first write')
    assert.match(l.notice.message, /copy of the earlier one is kept/)
    assert.equal(b.data.get(MAIN_KEY), raw, 'main key untouched by load')
    assert.equal(store.save(melody()).state, 'saved', 'a new melody can then be saved')
    assert.equal(b.data.get(l.notice.key), raw, 'the copy survives the new save')
  })
}

test('R45: an existing recovery copy is never overwritten', () => {
  const stamp = fixedNow().toISOString().replace(/[:.]/g, '-')
  const b = fakeBackend({ [MAIN_KEY]: 'garbage', [RECOVERY_PREFIX + stamp]: 'older copy' })
  const l = createMelodyStore({ backend: b, now: fixedNow }).load()
  assert.equal(b.data.get(RECOVERY_PREFIX + stamp), 'older copy')
  assert.equal(b.data.get(l.notice.key), 'garbage')
})

for (const [what, faults] of Object.entries({
  'the copy cannot be written': { writeFails: k => k.startsWith(RECOVERY_PREFIX) },
  'storage is full': { quota: k => k.startsWith(RECOVERY_PREFIX) },
  'the copy does not read back the same': { readBack: (k, v) => (k.startsWith(RECOVERY_PREFIX) ? v + 'x' : v) },
})) {
  test(`R45 when ${what}: data left exactly as it was, nothing written to the main key, not saved, MIDI offered`, () => {
    const raw = UNREADABLE.corrupt
    const b = fakeBackend({ [MAIN_KEY]: raw }, faults)
    const store = createMelodyStore({ backend: b, now: fixedNow })
    const l = store.load()
    assert.equal(l.composition, null)
    assert.equal(l.notice.kind, 'kept')
    assert.equal(l.status.state, 'not-saved')
    assert.equal(l.status.reason, 'recovery-failed')
    assert.equal(l.status.offerMidiExport, true)
    for (let i = 0; i < 3; i++) assert.equal(store.save(melody()).state, 'not-saved')
    assert.equal(b.data.get(MAIN_KEY), raw, 'main key exactly as it was')
    assert.ok(!b.writes.includes(MAIN_KEY), 'nothing ever written to the main key')
    assert.equal(store.locked, true)
  })
}

// ---------- validation of restored compositions (carried forward from PR 2) ----------

test('restoreComposition keeps only known fields and runs the core invariant', () => {
  const c = melody()
  const withExtra = { ...c, evil: '<script>', notes: c.notes.map(n => ({ ...n, colour: 'red' })) }
  const r = restoreComposition(withExtra)
  assert.deepEqual(r, c)
  assert.equal('evil' in r, false)
  for (const bad of [
    null, [], 'x', { ...c, notes: null }, { ...c, tempo: 300 }, { ...c, tempo: '90' }, { ...c, loopBars: 3 },
    { ...c, feel: 'shuffle' }, { ...c, nextId: 1 }, { ...c, notes: [{ id: 1, pitch: 200, start: 0, length: 6 }], nextId: 2 },
    { ...c, notes: [{ id: 1, pitch: 60, start: 1, length: 6 }], nextId: 2 },
    { ...c, notes: [{ id: 2, pitch: 60, start: 12, length: 6 }, { id: 1, pitch: 60, start: 0, length: 6 }], nextId: 3 },
    { ...c, tonalCentre: { ...c.tonalCentre, intendedCentre: 3 } }, // differs from the frame's home
    { ...c, tonalCentre: { frame: { tonic: 0, type: 'dorian', source: 'author' }, intendedCentre: null, inferredCentre: null } },
  ]) assert.equal(restoreComposition(bad), null, JSON.stringify(bad)?.slice(0, 80))
})

test('serialise / parseStored round-trip, and version rules', () => {
  const c = melody()
  assert.deepEqual(parseStored(serialise(c)), { ok: true, composition: c, version: 2 })
  assert.equal(parseStored(JSON.stringify({ format: 'kynda-melody-moves', version: 3 })).reason, 'newer-version')
  assert.equal(parseStored(JSON.stringify({ format: 'kynda-melody-moves', version: 0 })).reason, 'unknown-version')
  assert.equal(parseStored('{').reason, 'corrupt')
})

const BANNED = /\b(correct|incorrect|wrong|best|should|avoid|mistake|error|better)\b/i
test('AP 32: status and notice messages use none of the banned words', () => {
  const msgs = []
  for (const faults of [{}, { unavailable: true }, { temporary: true }, { readThrows: () => true }, { quota: () => true }, { writeFails: () => true }, { readBack: (k, v) => v + 'x' }]) {
    const s = createMelodyStore({ backend: fakeBackend({ [MAIN_KEY]: 'garbage' }, faults), now: fixedNow })
    const l = s.load()
    msgs.push(l.status.message, l.notice?.message, s.save(melody()).message)
  }
  for (const m of msgs.filter(Boolean)) assert.doesNotMatch(m, BANNED, m)
})
