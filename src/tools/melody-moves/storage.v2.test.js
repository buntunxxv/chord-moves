// Storage version 2 (M2 PR 3, Decision F): harmony, import information and
// the inferred reading saved and restored; version 1 migration; every AP 82
// failure case with harmony present; and the chord-record check (shape and
// musical consistency, M2 PR 2) applied on restore, so a bad chord never
// loads. In plain Node with fake backends.
import test from 'node:test'
import assert from 'node:assert/strict'
import { MAIN_KEY, RECOVERY_PREFIX, VERSION, createMelodyStore, parseStored, restoreComposition, serialise } from './storage.js'
import { createComposition, importProgression, setFeel, setHome, setTempo } from './core/index.js'
import { REC } from './core/testHelpers.js'

function fakeBackend(seed = {}, faults = {}) {
  const data = new Map(Object.entries(seed))
  const writes = []
  return {
    data,
    writes,
    persistence: () => 'device',
    read(key) {
      if (faults.readThrows?.(key)) return { ok: false, reason: 'failed' }
      const v = data.has(key) ? data.get(key) : null
      return { ok: true, value: faults.readBack && data.has(key) ? faults.readBack(key, v) : v }
    },
    write(key, value) {
      writes.push(key)
      if (faults.quota?.(key)) return { ok: false, reason: 'quota' }
      if (faults.writeFails?.(key)) return { ok: false, reason: 'failed' }
      data.set(key, faults.storeAs ? faults.storeAs(key, String(value)) : String(value))
      return { ok: true }
    },
  }
}
const fixedNow = () => new Date('2026-12-01T10:00:00.000Z')
const SOURCE = { kind: 'saved', name: 'Verse', savedAt: '2026-11-30T10:00:00.000Z', readerVersion: 1 }

// A populated composition: author frame, tempo, feel, notes, imported
// harmony (including an unrepresentable Pro voicing), import information
// and an inferred reading.
function withHarmony() {
  let c = createComposition({ notes: [{ id: 1, pitch: 60, start: 0, length: 12 }, { id: 2, pitch: 64, start: 24, length: 6 }], nextId: 3 })
  c = setHome(c, { tonic: 2, type: 'minor' }).composition
  c = setTempo(c, 132).composition
  c = setFeel(c, 'swung-quavers').composition
  const names = ['C', 'Am/G', 'C11', 'F# · B · F (notes only)', 'C low Drop-2 (unrepresentable)']
  return importProgression(c, { entries: [...names.map(n => ({ record: REC[n] })), { record: null, reasons: ['not a playable note'] }], source: SOURCE }).composition
}
// What M1 (storage version 1) wrote: no harmony, no import information.
function version1(c) {
  const { harmony, nextChordId, importInfo, ...rest } = c
  const { inferredReading, ...tc } = rest.tonalCentre
  return JSON.stringify({ format: 'kynda-melody-moves', version: 1, composition: { ...rest, tonalCentre: tc } })
}

test('version 2 round-trip: harmony records, import information and the inferred reading restore exactly', () => {
  const c = withHarmony()
  assert.equal(VERSION, 2)
  const parsed = parseStored(serialise(c))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.version, 2)
  assert.deepEqual(parsed.composition, c)
  assert.equal(parsed.composition.harmony[4].chord.sounding.pro.representable, false, 'the unrepresentable voicing and its limitation survive')
  assert.deepEqual(parsed.composition.importInfo.notImported, [{ index: 5, symbol: null, reason: 'not a playable note' }])
  const store = createMelodyStore({ backend: fakeBackend(), now: fixedNow })
  store.load()
  assert.equal(store.save(c).state, 'saved')
})

// ---------- migration from version 1 ----------

test('migration: populated version 1 data (author frame, tempo, feel) loads as version 2 with empty harmony', () => {
  const old = createComposition({ notes: [{ id: 1, pitch: 62, start: 6, length: 12 }, { id: 4, pitch: 69, start: 36, length: 3 }], nextId: 5, loopBars: 2 })
  const authored = setFeel(setTempo(setHome(old, { tonic: 9, type: 'minor-pentatonic' }).composition, 72).composition, 'swung-semiquavers').composition
  const raw = version1(authored)
  const backend = fakeBackend({ [MAIN_KEY]: raw })
  const store = createMelodyStore({ backend, now: fixedNow })
  const loaded = store.load()
  assert.equal(loaded.status.state, 'saved', 'the version 1 copy is on the device')
  assert.deepEqual(loaded.composition, authored, 'notes, loop, tempo, feel, frame and intended centre kept; empty harmony')
  assert.deepEqual(loaded.composition.harmony, [])
  assert.equal(loaded.composition.importInfo, null)
  assert.equal(loaded.composition.tonalCentre.inferredReading, null)
  assert.equal(backend.data.get(MAIN_KEY), raw, 'loading writes nothing')
  assert.deepEqual(backend.writes, [])
})

test('migration: the version 1 copy stays until a verified version 2 save replaces it', () => {
  const raw = version1(withHarmony())
  // A failed save leaves the version 1 data exactly as it was.
  for (const faults of [{ quota: () => true }, { writeFails: () => true }]) {
    const backend = fakeBackend({ [MAIN_KEY]: raw }, faults)
    const store = createMelodyStore({ backend, now: fixedNow })
    const c = store.load().composition
    assert.equal(store.save(importProgression(c, { entries: [{ record: REC.G7 }], source: SOURCE }).composition).state, 'not-saved')
    assert.equal(backend.data.get(MAIN_KEY), raw)
  }
  // A save that reads back differently is not counted as saved.
  const mangle = fakeBackend({ [MAIN_KEY]: raw }, { readBack: (k, v) => (v.includes('"version":2') ? v.replace('"Verse"', '"Chorus"') : v) })
  const ms = createMelodyStore({ backend: mangle, now: fixedNow })
  const mc = ms.load().composition
  assert.equal(ms.save(importProgression(mc, { entries: [{ record: REC.G7 }], source: SOURCE }).composition).reason, 'verify')
  // A verified save upgrades it.
  const backend = fakeBackend({ [MAIN_KEY]: raw })
  const store = createMelodyStore({ backend, now: fixedNow })
  const c = importProgression(store.load().composition, { entries: [{ record: REC.G7 }], source: SOURCE }).composition
  assert.equal(store.save(c).state, 'saved')
  assert.equal(JSON.parse(backend.data.get(MAIN_KEY)).version, 2)
  assert.deepEqual(createMelodyStore({ backend, now: fixedNow }).load().composition, c)
})

// ---------- migration protection (review correction, 1 Dec 2026) ----------
// Before the first version 2 write replaces version 1 data, a verified
// recovery copy of the version 1 data must exist; without one, nothing is
// written over it.

const recoveryKeys = backend => [...backend.data.keys()].filter(k => k.startsWith(RECOVERY_PREFIX))
function populatedV1() {
  const old = createComposition({ notes: [{ id: 1, pitch: 62, start: 6, length: 12 }, { id: 4, pitch: 69, start: 36, length: 3 }], nextId: 5, loopBars: 2 })
  return setFeel(setTempo(setHome(old, { tonic: 9, type: 'minor-pentatonic' }).composition, 72).composition, 'swung-semiquavers').composition
}
const edit = c => setTempo(c, 96).composition

test('migration protection: the version 1 data is copied and verified before the first version 2 write', () => {
  const authored = populatedV1()
  const raw = version1(authored)
  const backend = fakeBackend({ [MAIN_KEY]: raw })
  const store = createMelodyStore({ backend, now: fixedNow })
  const c = store.load().composition
  assert.equal(store.save(edit(c)).state, 'saved')
  const copies = recoveryKeys(backend)
  assert.equal(copies.length, 1)
  assert.equal(store.migrationCopyKey, copies[0])
  assert.ok(backend.writes.indexOf(copies[0]) < backend.writes.indexOf(MAIN_KEY), 'the copy is written before the main key')
  assert.equal(backend.data.get(copies[0]), raw, 'the copy is the version 1 data, byte for byte')
  // Only once: later autosaves make no further copies.
  store.save(setTempo(c, 100).composition)
  store.save(setTempo(c, 104).composition)
  assert.equal(recoveryKeys(backend).length, 1)
})

test('migration protection: a write that succeeds but reads back differently leaves the version 1 melody recoverable, also after a restart', () => {
  const authored = populatedV1()
  const raw = version1(authored)
  // The main key's write "succeeds" but what is kept is cut short.
  const backend = fakeBackend({ [MAIN_KEY]: raw }, { storeAs: (k, v) => (k === MAIN_KEY && v.includes('"version":2') ? v.slice(0, -12) : v) })
  const store = createMelodyStore({ backend, now: fixedNow })
  const c = store.load().composition
  const st = store.save(edit(c))
  assert.equal(st.state, 'not-saved')
  assert.equal(st.reason, 'verify')
  const copyKey = store.migrationCopyKey
  assert.equal(backend.data.get(copyKey), raw)
  const restored = parseStored(backend.data.get(copyKey))
  assert.equal(restored.ok, true)
  assert.deepEqual(restored.composition, authored, 'frame, intended centre, tempo, feel and notes all recoverable')

  // Restart: the damaged main key goes to its own recovery copy; the version 1 copy is untouched.
  const later = createMelodyStore({ backend, now: () => new Date('2026-12-01T11:00:00.000Z') })
  const loaded = later.load()
  assert.equal(loaded.notice.kind, 'recovered')
  assert.equal(backend.data.get(copyKey), raw, 'the version 1 copy survives the restart unchanged')
  assert.deepEqual(parseStored(backend.data.get(copyKey)).composition, authored)
  assert.equal(recoveryKeys(backend).length, 2)
})

test('migration protection: a write that succeeds but cannot be read back leaves the version 1 melody recoverable', () => {
  const authored = populatedV1()
  const raw = version1(authored)
  let wrote = false
  const backend = fakeBackend({ [MAIN_KEY]: raw }, { readThrows: k => k === MAIN_KEY && wrote })
  const realWrite = backend.write.bind(backend)
  backend.write = (k, v) => { const r = realWrite(k, v); if (k === MAIN_KEY) wrote = true; return r }
  const store = createMelodyStore({ backend, now: fixedNow })
  const c = store.load().composition
  assert.equal(store.save(edit(c)).reason, 'verify')
  assert.deepEqual(parseStored(backend.data.get(store.migrationCopyKey)).composition, authored)
  // After a restart where the main key is readable again, the copy is still there.
  wrote = false
  createMelodyStore({ backend, now: fixedNow }).load()
  assert.equal(backend.data.get(store.migrationCopyKey), raw)
})

test('migration protection: if the copy cannot be made or verified, the version 1 data is never overwritten', () => {
  const authored = populatedV1()
  const raw = version1(authored)
  const cases = {
    'the copy cannot be written': { writeFails: k => k.startsWith(RECOVERY_PREFIX) },
    'no room for the copy': { quota: k => k.startsWith(RECOVERY_PREFIX) },
    'the copy reads back differently': { readBack: (k, v) => (k.startsWith(RECOVERY_PREFIX) ? v.replace('72', '73') : v) },
    'the recovery key cannot be read': { readThrows: k => k.startsWith(RECOVERY_PREFIX) },
  }
  for (const [name, faults] of Object.entries(cases)) {
    const backend = fakeBackend({ [MAIN_KEY]: raw }, faults)
    const store = createMelodyStore({ backend, now: fixedNow })
    const c = store.load().composition
    const st = store.save(edit(c))
    assert.equal(st.state, 'not-saved', name)
    assert.equal(st.reason, 'migration-copy-failed', name)
    assert.equal(st.offerMidiExport, true)
    assert.match(st.message, /nothing has been saved over it/)
    assert.ok(!backend.writes.includes(MAIN_KEY), `${name}: the main key is not written`)
    assert.equal(backend.data.get(MAIN_KEY), raw, `${name}: version 1 data exactly as it was`)
    // A later save tries the copy again and still never writes without one.
    store.save(setTempo(c, 100).composition)
    assert.equal(backend.data.get(MAIN_KEY), raw)
    // Restart: the version 1 melody still loads.
    assert.deepEqual(createMelodyStore({ backend, now: fixedNow }).load().composition, authored, name)
  }
})

test('migration protection applies only to version 1 data: ordinary version 2 saves make no copy', () => {
  const backend = fakeBackend()
  const store = createMelodyStore({ backend, now: fixedNow })
  store.load()
  store.save(withHarmony())
  const again = createMelodyStore({ backend, now: fixedNow })
  const c = again.load().composition
  again.save(edit(c))
  assert.deepEqual(recoveryKeys(backend), [])
  assert.equal(again.migrationCopyKey, null)
})

test('migration: a version 1 file carrying harmony written by the M2 PR 2 code reads it as empty (version 1 has no harmony)', () => {
  const c = withHarmony()
  const raw = JSON.stringify({ format: 'kynda-melody-moves', version: 1, composition: c })
  const parsed = parseStored(raw)
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.composition.harmony, [])
  assert.equal(parsed.composition.importInfo, null)
})

// ---------- AP 82 failure cases, with harmony present ----------

test('AP 82 with harmony: a failed, quota-exceeded or unverified write never says saved', () => {
  const c = withHarmony()
  for (const [faults, reason] of [[{ writeFails: () => true }, 'failed'], [{ quota: () => true }, 'quota'], [{ readBack: (k, v) => v.slice(0, -2) }, 'verify']]) {
    const store = createMelodyStore({ backend: fakeBackend({}, faults), now: fixedNow })
    store.load()
    const st = store.save(c)
    assert.equal(st.state, 'not-saved')
    assert.equal(st.reason, reason)
    assert.equal(st.offerMidiExport, true)
  }
})

test('AP 82 / D1-R45 with harmony: a main key that cannot be read is never overwritten', () => {
  const raw = serialise(withHarmony())
  const backend = fakeBackend({ [MAIN_KEY]: raw }, { readThrows: k => k === MAIN_KEY })
  const store = createMelodyStore({ backend, now: fixedNow })
  assert.equal(store.load().status.reason, 'read-failed')
  store.save(createComposition())
  assert.equal(backend.data.get(MAIN_KEY), raw)
  assert.deepEqual(backend.writes, [])
})

function damaged(change) {
  const data = JSON.parse(serialise(withHarmony()))
  change(data.composition)
  return JSON.stringify(data)
}
const BAD = {
  'a stored name that is not its MIDI pitch': c => { c.harmony[0].chord.stored.midi[0] = 61 },
  'a sounding name that is not its MIDI pitch': c => { c.harmony[1].chord.sounding.pro.midi[0] = 44 },
  'a construction spelling that is not its pitch classes': c => { c.harmony[2].chord.construction.pcs = [0, 1, 2, 3, 4] },
  'a bass name that is not its pitch class': c => { c.harmony[1].chord.identity.bass.pc = 8 },
  'an unknown construction filled in': c => { c.harmony[3].chord.construction.rootPc = 6 },
  'an unrepresentable voicing that claims to play': c => { c.harmony[4].chord.sounding.pro.representable = true },
  'a chord record with no sounding layer': c => { delete c.harmony[0].chord.sounding },
  'overlapping chords': c => { c.harmony[1].start = 24 },
  'a chord shorter than a crotchet': c => { c.harmony[0].length = 6 },
  'chords out of order': c => { c.harmony.reverse() },
  'missing nextChordId': c => { delete c.nextChordId },
  'invalid import information': c => { c.importInfo.window.count = 0 },
  'an inferred reading that is not the inferred centre': c => { c.tonalCentre.inferredCentre = (c.tonalCentre.inferredReading.tonic + 1) % 12 },
  'an inferred reading from an unknown source': c => { c.tonalCentre.inferredReading.source = 'guess' },
}

test('restored chords are checked for shape and musical consistency: any bad chord rejects the whole stored melody', () => {
  for (const [what, change] of Object.entries(BAD)) {
    assert.equal(parseStored(damaged(change)).reason, 'invalid', what)
  }
})

test('AP 82 / D1-R45 with harmony: invalid stored data is copied to a verified recovery key, then a new melody starts', () => {
  for (const [what, change] of Object.entries(BAD)) {
    const raw = damaged(change)
    const backend = fakeBackend({ [MAIN_KEY]: raw })
    const store = createMelodyStore({ backend, now: fixedNow })
    const r = store.load()
    assert.equal(r.composition, null, what)
    assert.equal(r.notice.kind, 'recovered', what)
    assert.equal(r.notice.reason, 'invalid', what)
    assert.ok(r.notice.key.startsWith(RECOVERY_PREFIX))
    assert.equal(backend.data.get(r.notice.key), raw, `${what}: the copy is exact`)
    assert.equal(backend.data.get(MAIN_KEY), raw, `${what}: the main key is untouched until the next save`)
  }
})

test('AP 82 / D1-R45 with harmony: newer-version, unknown-version and corrupt data are kept; if no copy can be made, nothing is written', () => {
  const c = withHarmony()
  for (const [raw, reason] of [
    [JSON.stringify({ format: 'kynda-melody-moves', version: 3, composition: c }), 'newer-version'],
    [JSON.stringify({ format: 'kynda-melody-moves', version: 0, composition: c }), 'unknown-version'],
    [serialise(c).slice(0, 200), 'corrupt'],
  ]) {
    const ok = fakeBackend({ [MAIN_KEY]: raw })
    const r = createMelodyStore({ backend: ok, now: fixedNow }).load()
    assert.equal(r.notice.reason, reason)
    assert.equal(ok.data.get(r.notice.key), raw)
    const noCopy = fakeBackend({ [MAIN_KEY]: raw }, { writeFails: k => k.startsWith(RECOVERY_PREFIX) })
    const store = createMelodyStore({ backend: noCopy, now: fixedNow })
    const kept = store.load()
    assert.equal(kept.notice.kind, 'kept')
    assert.equal(store.save(createComposition()).reason, 'recovery-failed')
    assert.equal(noCopy.data.get(MAIN_KEY), raw, 'left exactly as it was')
  }
})

test('restore keeps only known fields on each chord entry; the record itself is kept as the reader wrote it', () => {
  const data = JSON.parse(serialise(withHarmony()))
  data.composition.harmony[0].extra = 'x'
  data.composition.extra = 'y'
  const c = restoreComposition(data.composition, 2)
  assert.deepEqual(Object.keys(c.harmony[0]).sort(), ['chord', 'id', 'length', 'start'])
  assert.equal(c.extra, undefined)
  assert.deepEqual(c.harmony[0].chord, REC.C)
})
