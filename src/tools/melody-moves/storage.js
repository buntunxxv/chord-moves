// Melody Moves device storage (M1 PR 3; D1-R44, R45; AP 82).
//
// Device only, under kyndaTools.melodyMoves.*, through safeStorage's checked
// reads and writes (src/utils/safeStorage.js: storageBacking, writeChecked,
// readChecked). The stored data carries a format name and version number.
//
// Rules:
//   - "Saved on this device" only after a write has succeeded and reads back
//     exactly. Otherwise "Saving…" or a persistent not-saved status with the
//     reason, offering MIDI export. Memory is never counted as the device.
//   - Restored data is validated before use: shape, then the core invariant
//     (checkInvariant). Malformed data is never loaded.
//   - Only real device storage counts. The live demo's sandbox (or any store
//     that lasts only for the visit) is never presented as saved on the
//     device.
//   - If the main key cannot be read at start, whatever is there may be the
//     author's melody: nothing is written to the main key for the rest of
//     the session (D1-R45 applies: unreadable data is never overwritten).
//   - Nothing is saved before load() has looked at what is already there.
//   - Corrupted, unreadable, unknown-version or newer-version data is copied
//     to a new recovery key and the copy is read back and verified before
//     anything else is written; only then does a new melody start, with the
//     author told. If the copy cannot be made and verified, the data is left
//     exactly as it is, nothing is written to the main key for the rest of the
//     session, and the status says not saved with the reason (D1-R45).
//
// Version 2 (M2 PR 3, Decision F) adds the harmony (each chord's four-layer
// record, as the shared reader produced it), the import information and the
// inferred reading. Every restored chord record is checked for shape and
// musical consistency (checkChordRecord, through the core invariant): one bad
// chord sends the whole stored melody to recovery, never a partial load.
// Version 1 data still loads, as a version 2 composition with empty harmony.
// Migration protection (review correction, 1 Dec 2026): before the first
// version 2 write replaces it, the version 1 data is copied to a new
// recovery key and the copy is read back and verified. If that copy cannot
// be made and verified, the main key is not written at all, and the status
// says not saved with the reason. So a version 2 write that then fails to
// read back can never lose the version 1 melody: it stays recoverable from
// its verified copy, including after the store restarts. This happens once
// per load of version 1 data, not on ordinary autosaves. Newer or unknown
// versions go to recovery.
//
// The backend is injectable so the failure cases are tested in plain Node.
import { readChecked, storageBacking, writeChecked } from '../../utils/safeStorage.js'
import { checkImportInfo, checkInvariant, createComposition, isValidReading } from './core/index.js'

export const STORAGE_PREFIX = 'kyndaTools.melodyMoves.'
export const MAIN_KEY = STORAGE_PREFIX + 'melody'
export const RECOVERY_PREFIX = STORAGE_PREFIX + 'recovery.'
export const FORMAT = 'kynda-melody-moves'
export const VERSION = 2
export const READABLE_VERSIONS = Object.freeze([1, 2])

// persistence(): 'device' (localStorage), 'temporary' (the demo sandbox:
// lasts only for the visit) or 'none' (blocked).
export const deviceBackend = {
  persistence: () => ({ device: 'device', sandbox: 'temporary' })[storageBacking()] ?? 'none',
  read: key => readChecked(key),
  write: (key, value) => writeChecked(key, value),
}

const MESSAGES = {
  saved: 'Saved on this device',
  saving: 'Saving…',
  empty: 'Not saved yet',
  unavailable: 'Not saved: this browser is not letting Melody Moves keep anything on this device. Export MIDI to keep your melody.',
  temporary: 'Not saved on this device: storage here lasts only for this visit. Export MIDI to keep your melody.',
  'read-failed': 'Not saved: Melody Moves could not read what is already saved on this device, so nothing new is saved over it. Export MIDI to keep your melody.',
  'not-loaded': 'Not saved yet: Melody Moves has not checked this device for an earlier melody.',
  quota: 'Not saved: this device has no room left for Melody Moves. Export MIDI to keep your melody.',
  failed: 'Not saved: the last save did not reach this device. Export MIDI to keep your melody.',
  verify: 'Not saved: the saved copy did not read back the same. Export MIDI to keep your melody.',
  'migration-copy-failed': 'Not saved: before saving in the new format, Melody Moves could not keep a safe copy of the melody already on this device, so nothing has been saved over it. Export MIDI to keep your melody.',
  'recovery-failed': 'Not saved: an earlier melody on this device could not be opened, and a safe copy of it could not be made, so it has been left exactly as it was. Nothing new is saved. Export MIDI to keep your melody.',
}

const status = (state, reason = null) => ({
  state, // 'saved' | 'saving' | 'empty' | 'not-saved'
  reason,
  message: MESSAGES[state === 'not-saved' ? reason : state],
  offerMidiExport: state === 'not-saved',
})

export function serialise(composition) {
  return JSON.stringify({ format: FORMAT, version: VERSION, composition })
}

const isInt = x => Number.isInteger(x)
const isPc = x => x === null || (isInt(x) && x >= 0 && x < 12)

// Rebuilds a composition from untrusted data, keeping only known fields, or
// returns null if anything is the wrong shape or the invariant fails (which
// includes every chord record's check). `version` is the stored version:
// version 1 has no harmony, import information or inferred reading.
export function restoreComposition(data, version = VERSION) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const { notes, loopBars, tempo, feel, tonalCentre, nextId } = data
  if (!Array.isArray(notes) || !isInt(loopBars) || !isInt(tempo) || typeof feel !== 'string' || !isInt(nextId)) return null
  if (!tonalCentre || typeof tonalCentre !== 'object') return null
  const f = tonalCentre.frame
  if (!f || typeof f !== 'object' || !isInt(f.tonic) || typeof f.type !== 'string' || typeof f.source !== 'string') return null
  if (!isPc(tonalCentre.intendedCentre ?? null) || !isPc(tonalCentre.inferredCentre ?? null)) return null
  const clean = []
  for (const n of notes) {
    if (!n || typeof n !== 'object' || ![n.id, n.pitch, n.start, n.length].every(isInt)) return null
    clean.push({ id: n.id, pitch: n.pitch, start: n.start, length: n.length })
  }
  // Version 2 fields; version 1 data has none of them (migrated empty).
  let harmony = []
  let nextChordId = 1
  let importInfo = null
  let inferredReading = null
  if (version >= 2) {
    if (!Array.isArray(data.harmony) || !isInt(data.nextChordId)) return null
    for (const ch of data.harmony) {
      if (!ch || typeof ch !== 'object' || ![ch.id, ch.start, ch.length].every(isInt) || !ch.chord || typeof ch.chord !== 'object') return null
      harmony.push({ id: ch.id, start: ch.start, length: ch.length, chord: ch.chord })
    }
    nextChordId = data.nextChordId
    importInfo = data.importInfo ?? null
    if (checkImportInfo(importInfo).length) return null
    inferredReading = tonalCentre.inferredReading ?? null
    if (inferredReading !== null) {
      if (!isValidReading(inferredReading)) return null
      inferredReading = { tonic: inferredReading.tonic, type: inferredReading.type, reason: inferredReading.reason, source: inferredReading.source }
    }
  }
  const composition = createComposition({
    notes: clean,
    loopBars,
    tempo,
    feel,
    nextId,
    tonalCentre: {
      frame: { tonic: f.tonic, type: f.type, source: f.source },
      intendedCentre: tonalCentre.intendedCentre ?? null,
      inferredCentre: tonalCentre.inferredCentre ?? null,
      inferredReading,
    },
    harmony,
    nextChordId,
    importInfo,
  })
  // Stored notes and chords must already be in start order; the model never reorders silently.
  if (clean.some((n, i) => i && clean[i - 1].start > n.start)) return null
  if (harmony.some((h, i) => i && harmony[i - 1].start > h.start)) return null
  return checkInvariant(composition).length ? null : composition
}

// { ok: true, composition, version } or { ok: false, reason: 'corrupt' | 'newer-version' | 'unknown-version' | 'invalid' }
export function parseStored(raw) {
  let data
  try { data = JSON.parse(raw) } catch { return { ok: false, reason: 'corrupt' } }
  if (!data || typeof data !== 'object' || data.format !== FORMAT) return { ok: false, reason: 'corrupt' }
  if (!isInt(data.version)) return { ok: false, reason: 'unknown-version' }
  if (data.version > VERSION) return { ok: false, reason: 'newer-version' }
  if (!READABLE_VERSIONS.includes(data.version)) return { ok: false, reason: 'unknown-version' }
  const composition = restoreComposition(data.composition, data.version)
  return composition ? { ok: true, composition, version: data.version } : { ok: false, reason: 'invalid' }
}

export function createMelodyStore({ backend = deviceBackend, now = () => new Date() } = {}) {
  let current = status('empty')
  let locked = false // D1-R45: unreadable data kept; nothing is written to the main key
  let loaded = false
  let lastSaved = null
  // Version 1 data loaded and not yet copied: its raw text. Cleared once a
  // verified recovery copy exists (migrationCopyKey).
  let migrationPending = null
  let migrationCopyKey = null
  const persistence = () => (backend.persistence ? backend.persistence() : backend.available() ? 'device' : 'none')

  // Copies `raw` to a fresh recovery key and verifies it. Returns the key or null.
  function keepRecoveryCopy(raw) {
    const stamp = now().toISOString().replace(/[:.]/g, '-')
    for (let n = 0; n < 20; n++) {
      const key = `${RECOVERY_PREFIX}${stamp}${n ? `-${n}` : ''}`
      const existing = backend.read(key)
      if (!existing.ok) return null
      if (existing.value !== null) continue // never overwrite an earlier copy
      if (!backend.write(key, raw).ok) return null
      const back = backend.read(key)
      return back.ok && back.value === raw ? key : null
    }
    return null
  }

  // -> { composition, status, notice }
  //   composition: the restored melody, or null (start a new one)
  //   notice: null, or { kind: 'recovered', key, message }, or { kind: 'kept', message }
  function load() {
    loaded = true
    const kind = persistence()
    if (kind !== 'device') {
      current = status('not-saved', kind === 'temporary' ? 'temporary' : 'unavailable')
      return { composition: null, status: current, notice: null }
    }
    const got = backend.read(MAIN_KEY)
    if (!got.ok) {
      // Something may be there that could not be read: keep it untouched.
      locked = true
      current = status('not-saved', 'read-failed')
      return { composition: null, status: current, notice: null }
    }
    if (got.value === null) {
      current = status('empty')
      return { composition: null, status: current, notice: null }
    }
    const parsed = parseStored(got.value)
    if (parsed.ok) {
      lastSaved = got.value
      if (parsed.version < VERSION) migrationPending = got.value
      current = status('saved')
      return { composition: parsed.composition, status: current, notice: null }
    }
    const key = keepRecoveryCopy(got.value)
    if (key) {
      current = status('empty')
      return {
        composition: null,
        status: current,
        notice: { kind: 'recovered', key, reason: parsed.reason, message: 'An earlier melody on this device could not be opened, so a new melody has started. A copy of the earlier one is kept on this device.' },
      }
    }
    locked = true
    current = status('not-saved', 'recovery-failed')
    return { composition: null, status: current, notice: { kind: 'kept', reason: parsed.reason, message: MESSAGES['recovery-failed'] } }
  }

  // Autosave after every completed action. Returns the new status.
  function save(composition) {
    if (!loaded) return (current = status('not-saved', 'not-loaded'))
    if (locked) return current
    const kind = persistence()
    if (kind !== 'device') return (current = status('not-saved', kind === 'temporary' ? 'temporary' : 'unavailable'))
    const raw = serialise(composition)
    if (raw === lastSaved && current.state === 'saved') return current
    current = status('saving')
    // First write over version 1 data: keep a verified copy of it first.
    if (migrationPending !== null) {
      const key = keepRecoveryCopy(migrationPending)
      if (!key) return (current = status('not-saved', 'migration-copy-failed'))
      migrationCopyKey = key
      migrationPending = null
    }
    const w = backend.write(MAIN_KEY, raw)
    if (!w.ok) return (current = status('not-saved', w.reason === 'quota' ? 'quota' : w.reason === 'unavailable' ? 'unavailable' : 'failed'))
    const back = backend.read(MAIN_KEY)
    if (!back.ok || back.value !== raw || !parseStored(back.value).ok) return (current = status('not-saved', 'verify'))
    lastSaved = raw
    return (current = status('saved'))
  }

  return {
    load,
    save,
    get status() { return current },
    get locked() { return locked },
    // The verified recovery key holding the version 1 data, once copied.
    get migrationCopyKey() { return migrationCopyKey },
  }
}
