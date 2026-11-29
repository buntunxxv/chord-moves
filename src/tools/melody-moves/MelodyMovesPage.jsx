// Melody Moves developer harness (M1 PR 4). Exists only in builds with
// VITE_MELODY_MOVES=on (src/app/releaseFlags.js); off builds contain none of
// this file. Functional only, no visual design (AP 69): it implements the
// D1 interactions over the core (./core), playback (./playback), storage
// and MIDI export, by touch, mouse and keyboard.
//
// The interaction rules themselves (hit-testing, tap vs scroll, geometry,
// taps, shortcuts) live in ./harness/interaction.js and are tested in Node;
// scripts/verify-melody-harness.mjs drives this page in a browser.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as core from './core/index.js'
import { createMelodyStore } from './storage.js'
import { MIDI_EXPORT_NOTE, buildMelodyMidiBytes, melodyFilename } from './midi.js'
import { downloadMidiFile } from '../../utils/midiExport.js'
import {
  MIN_TARGET_PX, ROW_PX_MOUSE, ROW_PX_TOUCH, columnWidth, createGesture, dragEndTick, dragMoveTarget,
  gridGeometry, handleRect, hitTest, shortcutFor, tapTimingStats, tapsToTicks, zoomChoices,
} from './harness/interaction.js'

export const MELODY_MOVES_TITLE = 'Melody Moves (in development) — Kynda Learning'
const TimingCheck = lazy(() => import('./harness/TimingCheck.jsx'))

const { PLAYABLE_HIGH, PLAYABLE_LOW, TICKS_PER_BAR, GRID_STEPS, LOOP_BAR_OPTIONS, FEELS, TEMPO_MIN, TEMPO_MAX } = core
const STEP_NAMES = { 3: 'semiquaver', 6: 'quaver', 12: 'crotchet' }
const FEEL_NAMES = { straight: 'Straight', 'swung-quavers': 'Swung quavers', 'swung-semiquavers': 'Swung semiquavers' }
const PC_NAMES = core.PITCH_CLASS_NAMES
const BLACK = new Set([1, 3, 6, 8, 10])
const btn = { minWidth: MIN_TARGET_PX, minHeight: MIN_TARGET_PX, padding: '0 10px', fontSize: 15 }
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

function describeNote(n, step) {
  const bar = Math.floor(n.start / TICKS_PER_BAR) + 1
  const beat = Math.floor((n.start % TICKS_PER_BAR) / 12) + 1
  const sub = n.start % 12
  const where = sub ? `beat ${beat} + ${sub / 3} semiquaver${sub === 3 ? '' : 's'}` : `beat ${beat}`
  const len = n.length % 3 ? `${n.length} ticks` : n.length === step ? STEP_NAMES[step] : `${n.length / 3} semiquavers`
  return `${core.pitchName(n.pitch)} · bar ${bar} ${where} · ${len}`
}

export default function MelodyMovesPage() {
  useEffect(() => { document.title = MELODY_MOVES_TITLE }, [])
  const timingMode = typeof location !== 'undefined' && new URLSearchParams(location.search).has('timing-check')
  return (
    <main style={{ padding: 8, background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', fontFamily: 'var(--font)', boxSizing: 'border-box' }}>
      <h1 data-testid="melody-moves-heading" style={{ fontSize: 18, margin: '4px 0' }}>Melody Moves</h1>
      {timingMode
        ? <Suspense fallback={<p>Loading the timing check…</p>}><TimingCheck /></Suspense>
        : <Harness />}
    </main>
  )
}

function Harness() {
  // ---------- state ----------
  const storeRef = useRef(null)
  const [loadNotice, setLoadNotice] = useState(null)
  const [editor, setEditor] = useState(() => {
    const store = createMelodyStore()
    storeRef.current = store
    const loaded = store.load()
    if (loaded.notice) queueMicrotask(() => setLoadNotice(loaded.notice.message))
    return core.createEditor(loaded.composition ? { composition: loaded.composition } : {})
  })
  const [saveStatus, setSaveStatus] = useState(() => storeRef.current.status)
  const [reports, setReports] = useState([])
  const [confirm, setConfirm] = useState(null) // { message, okLabel, onOk }
  const [giving, setGiving] = useState(null) // note id being given a pitch
  const [countIn, setCountIn] = useState(false)
  const [click, setClick] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState(null)
  const [follow, setFollow] = useState(true)
  const [zoomBars, setZoomBars] = useState(2)
  const [keyboardBase, setKeyboardBase] = useState(60) // C4
  const [rhythmPitch, setRhythmPitch] = useState(60)
  const [tapRun, setTapRun] = useState(null) // { phase, taps, passStart, passEnd }
  const [tapStats, setTapStats] = useState(null)
  const [drag, setDrag] = useState(null) // { kind: 'move'|'end', dx }
  const [tempoText, setTempoText] = useState(String(editor.composition.tempo))
  const [vw, setVw] = useState(() => (typeof window === 'undefined' ? 1024 : window.innerWidth))
  const touch = useMemo(() => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches, [])
  const playerRef = useRef(null)
  const gridScrollRef = useRef(null)
  const gridRef = useRef(null)
  const gestureRef = useRef(null)
  const editorRef = useRef(editor)
  editorRef.current = editor

  const comp = editor.composition
  const L = core.loopEnd(comp)
  const step = editor.gridStep
  const selected = editor.selection === null ? null : core.findNote(comp, editor.selection)

  useEffect(() => {
    const onResize = () => setVw(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const wide = vw >= 700
  const gridViewportPx = Math.max(200, Math.min(vw, 1600) - (wide ? 260 : 60))
  const zooms = zoomChoices({ viewportPx: gridViewportPx, gridStep: step, loopBars: comp.loopBars })
  const bars = zooms.includes(zoomBars) ? zoomBars : zooms.at(-1)
  const colPx = columnWidth({ viewportPx: gridViewportPx, barsVisible: bars, gridStep: step })
  const rowPx = touch ? ROW_PX_TOUCH : ROW_PX_MOUSE
  const g = useMemo(() => gridGeometry({ gridStep: step, columnPx: colPx, rowPx, topPitch: PLAYABLE_HIGH }), [step, colPx, rowPx])
  const rows = PLAYABLE_HIGH - PLAYABLE_LOW + 1
  const frame = comp.tonalCentre.frame

  // ---------- audio ----------
  const player = useCallback(async () => {
    if (!playerRef.current) {
      const { createMelodyPlayer } = await import('./playback/audio.js')
      playerRef.current = createMelodyPlayer()
    }
    return playerRef.current
  }, [])
  // Must start inside the gesture (D1-R42): the player's unlock runs first.
  const preview = useCallback(pitch => { player().then(p => p.preview(pitch)).catch(() => {}) }, [player])

  // ---------- dispatch: one author action ----------
  const apply = useCallback((action, { sound } = {}) => {
    const before = editorRef.current
    const r = core.dispatch(before, action)
    if (r.state !== before) {
      editorRef.current = r.state
      setEditor(r.state)
    }
    if (r.reports.length) setReports(r.reports)
    else if (r.changed) setReports([])
    if (r.changed && r.state.composition !== before.composition) {
      setSaveStatus({ ...storeRef.current.status, state: 'saving', message: 'Saving…' })
      setSaveStatus(storeRef.current.save(r.state.composition))
      if (playerRef.current?.playing) playerRef.current.update(r.state.composition)
    }
    if (sound !== undefined && sound !== null) preview(sound)
    return r
  }, [preview])

  const can = action => {
    if (action.type === 'undo') return core.canUndo(editor)
    if (action.type === 'redo') return core.canRedo(editor)
    return core.dispatch(editor, action).changed
  }
  const pitchOfSelectedAfter = r => (r.state.selection !== null ? core.findNote(r.state.composition, r.state.selection)?.pitch : null)

  // ---------- transport ----------
  const stop = useCallback(() => {
    playerRef.current?.stop()
    setPlaying(false)
    setPlayhead(null)
  }, [])
  const play = useCallback(async () => {
    const p = await player()
    const ok = await p.play(editorRef.current.composition, { fromBar: core.cursorBar(editorRef.current), countIn, click })
    if (ok) setPlaying(true)
  }, [player, countIn, click])
  const togglePlay = () => (playing ? stop() : play())

  useEffect(() => { playerRef.current?.setClick(click) }, [click])

  // Playhead and follow (D1-R36).
  useEffect(() => {
    if (!playing) return undefined
    let raf = 0
    const tick = () => {
      const pos = playerRef.current?.position()
      if (pos) {
        setPlayhead(pos)
        const el = gridScrollRef.current
        if (el && follow && !pos.countIn) {
          const x = g.xOfTick(pos.loopTick)
          if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 40)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, follow, g])

  // ---------- loop length, clear: confirmations in the page (D1-R9, R12) ----------
  function chooseLoop(barsWanted) {
    const { removed, trimmed } = core.loopChangeEffects(comp, barsWanted)
    if (barsWanted < comp.loopBars && (removed.length || trimmed.length)) {
      const parts = []
      if (removed.length) parts.push(`remove ${plural(removed.length, 'note')} (${removed.map(n => core.pitchName(n.pitch)).join(', ')})`)
      if (trimmed.length) parts.push(`trim ${trimmed.map(n => core.pitchName(n.pitch)).join(', ')}`)
      setConfirm({ message: `Shortening to ${plural(barsWanted, 'bar')} will ${parts.join(' and ')}.`, okLabel: 'Shorten', onOk: () => apply({ type: 'setLoopBars', bars: barsWanted }) })
    } else apply({ type: 'setLoopBars', bars: barsWanted })
  }
  function clearMelody() {
    setConfirm({ message: `Clear the melody? ${plural(comp.notes.length, 'note')} will go.`, okLabel: 'Clear', onOk: () => apply({ type: 'clear' }) })
  }

  // ---------- giving pitches (D1-R21) ----------
  const notesInOrder = comp.notes
  function nextNoteAfter(id, dir) {
    const cur = core.findNote(comp, id)
    if (!cur) return null
    const list = dir > 0 ? notesInOrder.filter(n => n.start > cur.start) : notesInOrder.filter(n => n.start < cur.start).reverse()
    return list[0]?.id ?? null
  }
  function startGiving(fromId) {
    const first = fromId ?? notesInOrder.find(n => n.start >= editor.cursor)?.id ?? notesInOrder[0]?.id ?? null
    if (first === null) return
    setGiving(first)
    apply({ type: 'select', id: first })
  }
  useEffect(() => { if (giving !== null && !core.findNote(comp, giving)) setGiving(null) }, [comp, giving])

  // ---------- keyboard entry (D1-R19) ----------
  function keyTap(pitch) {
    setRhythmPitch(pitch)
    if (giving !== null && core.findNote(comp, giving)) {
      const r = apply({ type: 'setPitch', id: giving, pitch }, { sound: pitch })
      const next = nextNoteAfter(giving, +1)
      if (next !== null) { setGiving(next); apply({ type: 'select', id: next }) } else setGiving(null)
      return r
    }
    return apply({ type: 'placeAtCursor', pitch }, { sound: pitch })
  }

  // ---------- rhythm first: tap pass (D1-R20, R22) ----------
  async function startTapRhythm() {
    const p = await player()
    stop()
    const ok = await p.play(editorRef.current.composition, { fromBar: 0, countIn: true, click: true })
    if (!ok) return
    setPlaying(true)
    const passStart = p.timeOfTick(0)
    const passEnd = p.timeOfTick(core.loopEnd(editorRef.current.composition))
    setTapRun({ phase: 'running', taps: [], down: null, passStart, passEnd })
  }
  const tapDown = () => setTapRun(t => (t && t.down === null ? { ...t, down: playerRef.current.audibleNow() } : t))
  const tapUp = () => setTapRun(t => (t && t.down !== null ? { ...t, down: null, taps: [...t.taps, { down: t.down, up: playerRef.current.audibleNow() }] } : t))
  const finishTapRun = useCallback(run => {
    playerRef.current?.stop()
    setPlaying(false)
    setPlayhead(null)
    setTapRun(null)
    const ed = editorRef.current
    const c = ed.composition
    const taps = run.taps.filter(t => t.down < run.passEnd)
    if (run.down !== null && run.down < run.passEnd) taps.push({ down: run.down, up: run.passEnd })
    if (!taps.length) return
    setTapStats(tapTimingStats(taps, { passStart: run.passStart, tempo: c.tempo, feel: c.feel, gridStep: ed.gridStep }))
    const ticks = tapsToTicks(taps, { passStart: run.passStart, tempo: c.tempo, feel: c.feel })
    const action = { type: 'rhythmPass', taps: ticks, pitch: rhythmPitch }
    const effects = core.rhythmPassEffects(c, { taps: ticks, step: ed.gridStep, pitch: rhythmPitch })
    const after = r => { if (r.changed) startGiving(r.state.selection) }
    if (effects.replaced.length || effects.shortened.length) {
      const names = [...effects.replaced.map(n => `replace ${core.pitchName(n.pitch)}`), ...effects.shortened.map(n => `shorten ${core.pitchName(n.pitch)}`)]
      setConfirm({ message: `Applying these taps will ${names.join(', ')}.`, okLabel: 'Apply', cancelLabel: 'Discard', onOk: () => after(apply(action)) })
    } else after(apply(action))
  }, [apply, rhythmPitch]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tapRun) return undefined
    const id = setInterval(() => {
      if (playerRef.current && playerRef.current.audibleNow() >= tapRun.passEnd) finishTapRun(tapRun)
    }, 20)
    return () => clearInterval(id)
  }, [tapRun, finishTapRun])

  // ---------- desktop keyboard (D1-R43) ----------
  useEffect(() => {
    function onKey(e) {
      const t = e.target
      const inTextField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (tapRun && (e.code === 'Space' || e.key === ' ') && !inTextField) {
        e.preventDefault()
        if (e.type === 'keydown' && !e.repeat) tapDown()
        if (e.type === 'keyup') tapUp()
        return
      }
      if (e.type !== 'keydown') return
      const a = shortcutFor(e, { inTextField })
      if (!a) return
      e.preventDefault()
      if (a.type === 'toggle-play') togglePlay()
      else {
        const r = apply(a)
        if (['pitchStep', 'pitchSemitone'].includes(a.type) && r.changed) preview(pitchOfSelectedAfter(r))
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey) }
  })

  // ---------- grid pointer handling (D1-R17, R18, R28, R32, R47) ----------
  function gridPoint(e) {
    const r = gridRef.current.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return
    const p = gridPoint(e)
    const hit = hitTest({ notes: comp.notes, selection: editor.selection, geometry: g, ...p })
    const el = gridScrollRef.current
    gestureRef.current = { gesture: createGesture(hit, { selection: editor.selection }), x0: e.clientX, y0: e.clientY, sl: el.scrollLeft, st: el.scrollTop }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  function onPointerMove(e) {
    const gs = gestureRef.current
    if (!gs) return
    const dx = e.clientX - gs.x0
    const dy = e.clientY - gs.y0
    const mode = gs.gesture.move(dx, dy)
    if (mode === 'scroll') {
      const el = gridScrollRef.current
      el.scrollLeft = gs.sl - dx
      el.scrollTop = gs.st - dy
      setFollow(false)
    } else if (mode === 'drag-move') setDrag({ kind: 'move', dx })
    else if (mode === 'drag-end') setDrag({ kind: 'end', dx })
  }
  function onPointerUp() {
    const gs = gestureRef.current
    gestureRef.current = null
    setDrag(null)
    if (!gs) return
    const r = gs.gesture.end()
    if (r.type === 'tap') {
      const t = r.target
      if (t.kind === 'note') {
        apply({ type: 'select', id: t.id })
        if (giving !== null) setGiving(t.id)
        preview(core.findNote(comp, t.id).pitch)
      } else if (t.tick < L) {
        apply({ type: 'place', tick: t.tick, pitch: t.pitch }, { sound: t.pitch })
      }
    } else if (r.type === 'drag-move' && selected) {
      apply({ type: 'moveTo', id: selected.id, start: dragMoveTarget(selected, g, r.dx, 0).start })
    } else if (r.type === 'drag-end' && selected) {
      apply({ type: 'setEnd', id: selected.id, end: dragEndTick(selected, g, r.dx) })
    }
  }
  function onPointerCancel() {
    gestureRef.current?.gesture.cancel()
    gestureRef.current = null
    setDrag(null)
  }
  function onRuler(e) {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    const tick = Math.min(Math.max(0, Math.floor(x / colPx) * step), L - 3)
    apply({ type: 'setCursor', tick })
  }

  // Start the view around C4–C5.
  useEffect(() => {
    const el = gridScrollRef.current
    if (el) el.scrollTop = g.yOfPitch(76)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function octave(dir) {
    setKeyboardBase(b => Math.min(Math.max(PLAYABLE_LOW, b + 12 * dir), PLAYABLE_HIGH - 11))
    const el = gridScrollRef.current
    if (el) el.scrollTop = Math.max(0, el.scrollTop - dir * 12 * rowPx)
  }

  // ---------- render ----------
  const gridWidth = g.xOfTick(L)
  const gridHeight = rows * rowPx
  const keyboardOctaves = wide ? 2 : 1
  const keys = []
  for (let p = keyboardBase; p < keyboardBase + 12 * keyboardOctaves && p <= PLAYABLE_HIGH; p++) keys.push(p)

  const actionButtons = [
    ['Prev', { type: 'selectPrev' }], ['Next', { type: 'selectNext' }],
    ['Earlier', { type: 'moveBy', direction: -1 }], ['Later', { type: 'moveBy', direction: +1 }],
    ['Up step', { type: 'pitchStep', direction: +1 }], ['Down step', { type: 'pitchStep', direction: -1 }],
    ['Up ½', { type: 'pitchSemitone', direction: +1 }], ['Down ½', { type: 'pitchSemitone', direction: -1 }],
    ['Shorter', { type: 'shorter' }], ['Longer', { type: 'longer' }], ['Delete', { type: 'delete' }],
    ['Undo', { type: 'undo' }], ['Redo', { type: 'redo' }],
  ]
  const navEnabled = a => (a.type === 'selectPrev' || a.type === 'selectNext') ? comp.notes.length > 0 : can(a)
  const runAction = a => {
    const r = apply(a)
    if (['pitchStep', 'pitchSemitone'].includes(a.type) && r.changed) preview(pitchOfSelectedAfter(r))
  }

  const sideActions = (
    <div data-testid="action-bar" style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {actionButtons.map(([label, a]) => (
        <button key={label} type="button" style={btn} disabled={!navEnabled(a)} onClick={() => runAction(a)}>{label}</button>
      ))}
      <button type="button" style={btn} disabled={!comp.notes.length} onClick={() => startGiving(null)}>Give pitches</button>
      <button type="button" style={btn} disabled={!comp.notes.length} onClick={clearMelody}>Clear melody</button>
    </div>
  )

  return (
    <div data-testid="harness" style={{ maxWidth: 1600 }}>
      {/* Transport (D1-R38) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <button type="button" style={btn} data-testid="play" onClick={togglePlay}>{playing ? 'Stop' : 'Play'}</button>
        <label>Loop <select style={btn} value={comp.loopBars} onChange={e => chooseLoop(Number(e.target.value))}>
          {LOOP_BAR_OPTIONS.map(b => <option key={b} value={b}>{plural(b, 'bar')}</option>)}
        </select></label>
        <span>Tempo
          <button type="button" style={btn} onClick={() => { const r = apply({ type: 'setTempo', bpm: comp.tempo - 1 }); setTempoText(String(r.state.composition.tempo)) }}>−</button>
          <input aria-label="Tempo" type="number" inputMode="numeric" min={TEMPO_MIN} max={TEMPO_MAX} style={{ ...btn, width: 72 }} value={tempoText}
            onChange={e => setTempoText(e.target.value)}
            onBlur={() => { const n = Number(tempoText); const r = Number.isFinite(n) && tempoText !== '' ? apply({ type: 'setTempo', bpm: n }) : null; setTempoText(String((r?.state ?? editor).composition.tempo)) }}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          <button type="button" style={btn} onClick={() => { const r = apply({ type: 'setTempo', bpm: comp.tempo + 1 }); setTempoText(String(r.state.composition.tempo)) }}>+</button>
        </span>
        <label>Feel <select style={btn} value={comp.feel} onChange={e => apply({ type: 'setFeel', feel: e.target.value })}>
          {FEELS.map(f => <option key={f} value={f}>{FEEL_NAMES[f]}</option>)}
        </select></label>
        <label style={{ ...btn, display: 'inline-flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={click} onChange={e => setClick(e.target.checked)} />Click</label>
        <label style={{ ...btn, display: 'inline-flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={countIn} onChange={e => setCountIn(e.target.checked)} />Count-in</label>
        <label>Grid <select style={btn} value={step} onChange={e => apply({ type: 'setGridStep', step: Number(e.target.value) })}>
          {Object.values(GRID_STEPS).map(s => <option key={s} value={s}>{STEP_NAMES[s]}</option>)}
        </select></label>
        <label>Home <select style={btn} value={frame.tonic} onChange={e => apply({ type: 'setHome', pitchClass: Number(e.target.value) })}>
          {PC_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
        </select></label>
        <label>Frame <select style={btn} value={frame.type} onChange={e => apply({ type: 'setFrameType', frameType: e.target.value })}>
          {Object.entries(core.FRAME_TYPES).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
        </select></label>
        <span>{frame.source === 'starting' ? '(starting frame)' : '(your frame)'}</span>
      </div>

      {/* Save status (D1-R44, R45), always visible */}
      <p data-testid="save-status" role="status" style={{ margin: '6px 0' }}>
        {saveStatus.message}
        {saveStatus.offerMidiExport ? ' ' : ''}
        {saveStatus.offerMidiExport && <button type="button" style={btn} onClick={exportMidi}>Export MIDI</button>}
      </p>
      {loadNotice && <p data-testid="load-notice">{loadNotice}</p>}
      <p style={{ margin: '2px 0', fontSize: 13 }}>Undo history is kept for this visit only: it is cleared when the page reloads.</p>

      {/* Confirmation, in the page (D1 Part 1, principle 5) */}
      {confirm && (
        <div data-testid="confirm" role="alertdialog" aria-label="Confirm" style={{ border: '2px solid currentColor', padding: 8, margin: '6px 0' }}>
          <p style={{ margin: '0 0 6px' }}>{confirm.message}</p>
          <button type="button" style={btn} onClick={() => { const c = confirm; setConfirm(null); c.onOk() }}>{confirm.okLabel}</button>{' '}
          <button type="button" style={btn} onClick={() => setConfirm(null)}>{confirm.cancelLabel ?? 'Cancel'}</button>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {/* View controls (D1-R33, R34, R36) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, margin: '4px 0' }}>
            <span>Show</span>
            {zooms.map(b => <button key={b} type="button" style={btn} aria-pressed={b === bars} onClick={() => setZoomBars(b)}>{plural(b, 'bar')}</button>)}
            <button type="button" style={btn} onClick={() => octave(+1)}>Octave +</button>
            <button type="button" style={btn} onClick={() => octave(-1)}>Octave −</button>
            <button type="button" style={btn} disabled={follow} onClick={() => setFollow(true)}>Follow</button>
          </div>
          {/* Ruler + grid (D1-R17, R18, R23, R31, R32, R35) */}
          <div ref={gridScrollRef} data-testid="grid-scroll" onWheel={() => setFollow(false)}
            style={{ overflow: 'auto', maxHeight: touch ? '46vh' : '52vh', border: '1px solid currentColor', position: 'relative', display: 'flex' }}>
            <div style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--bg)', flex: '0 0 auto' }}>
              <div style={{ height: MIN_TARGET_PX }} />
              {Array.from({ length: rows }, (_, i) => {
                const p = PLAYABLE_HIGH - i
                return <div key={p} style={{ height: rowPx, width: 44, fontSize: 12, lineHeight: `${rowPx}px`, borderBottom: '1px solid rgba(128,128,128,.25)', fontWeight: core.inFrame(p, frame) ? 700 : 400 }}>
                  {core.pitchName(p)}{core.inFrame(p, frame) ? ' •' : ''}
                </div>
              })}
            </div>
            <div style={{ flex: '0 0 auto' }}>
              <div data-testid="ruler" onClick={onRuler} style={{ position: 'sticky', top: 0, zIndex: 1, height: MIN_TARGET_PX, width: gridWidth, background: 'var(--bg)', borderBottom: '1px solid currentColor', cursor: 'pointer' }}>
                {Array.from({ length: L / 12 }, (_, b) => (
                  <span key={b} style={{ position: 'absolute', left: g.xOfTick(b * 12) + 2, top: 4, fontSize: 12, fontWeight: b % 4 ? 400 : 700 }}>{b % 4 ? b % 4 + 1 : `${b / 4 + 1}`}</span>
                ))}
                <span data-testid="cursor" data-tick={editor.cursor} style={{ position: 'absolute', left: g.xOfTick(editor.cursor), bottom: 0, width: 0, height: 0, borderLeft: '7px solid transparent', borderRight: '7px solid transparent', borderBottom: '12px solid currentColor', transform: 'translateX(-7px)' }} />
              </div>
              <div ref={gridRef} data-testid="grid" data-col-px={colPx} data-row-px={rowPx} data-step={step} data-top-pitch={PLAYABLE_HIGH} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
                style={{ position: 'relative', width: gridWidth, height: gridHeight, touchAction: 'none', userSelect: 'none',
                  backgroundImage: `repeating-linear-gradient(to right, rgba(128,128,128,.25) 0 1px, transparent 1px ${colPx}px), repeating-linear-gradient(to bottom, rgba(128,128,128,.2) 0 1px, transparent 1px ${rowPx}px)` }}>
                {Array.from({ length: comp.loopBars + 1 }, (_, b) => <div key={b} style={{ position: 'absolute', left: g.xOfTick(b * TICKS_PER_BAR), top: 0, bottom: 0, width: 2, background: 'currentColor', opacity: 0.5 }} />)}
                {comp.notes.map(n => {
                  const sel = n.id === editor.selection
                  const dx = sel && drag?.kind === 'move' ? Math.round(drag.dx / colPx) * colPx : 0
                  const dw = sel && drag?.kind === 'end' ? drag.dx : 0
                  return <div key={n.id} data-testid="note" data-note-id={n.id} data-selected={sel ? 'true' : 'false'} data-pitch={n.pitch} data-start={n.start} data-length={n.length}
                    aria-label={describeNote(n, step)}
                    style={{ position: 'absolute', left: g.xOfTick(n.start) + dx, top: g.yOfPitch(n.pitch) + 2, width: Math.max(4, g.xOfTick(n.length) + dw - 2), height: rowPx - 4,
                      background: 'currentColor', opacity: sel ? 0.9 : 0.55, outline: sel ? '3px solid currentColor' : 'none', outlineOffset: 2, pointerEvents: 'none' }} />
                })}
                {selected && (() => { const r = handleRect(selected, g); return <div data-testid="end-handle" style={{ position: 'absolute', left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top, border: '2px dashed currentColor', boxSizing: 'border-box', pointerEvents: 'none' }} /> })()}
                {playing && playhead && !playhead.countIn && <div data-testid="playhead" style={{ position: 'absolute', left: g.xOfTick(playhead.loopTick), top: 0, bottom: 0, width: 2, background: 'currentColor', pointerEvents: 'none' }} />}
              </div>
            </div>
          </div>
          {/* Selection line (D1-R24, R26) */}
          <p data-testid="selection" style={{ margin: '6px 0', minHeight: MIN_TARGET_PX, display: 'flex', alignItems: 'center', gap: 6 }}>
            {selected ? <>{describeNote(selected, step)} <button type="button" style={btn} aria-label="Deselect" onClick={() => apply({ type: 'deselect' })}>×</button></> : 'Nothing selected'}
          </p>
          {!wide && sideActions}
        </div>
        {wide && <div style={{ width: 240 }}>{sideActions}</div>}
      </div>

      {/* Status line (D1-R29) */}
      <p data-testid="status-line" role="status" style={{ minHeight: MIN_TARGET_PX, display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0' }}>
        {reports.map(r => r.message).join(' · ')}
        {reports.length > 0 && core.canUndo(editor) && <button type="button" style={btn} onClick={() => apply({ type: 'undo' })}>Undo</button>}
      </p>

      {/* Giving pitches (D1-R21) */}
      {giving !== null && (
        <div data-testid="giving" style={{ border: '2px solid currentColor', padding: 6, margin: '6px 0' }}>
          <strong>Giving pitches</strong>: tap a key for {core.findNote(comp, giving) ? describeNote(core.findNote(comp, giving), step) : 'this note'}.{' '}
          <button type="button" style={btn} onClick={() => { const n = nextNoteAfter(giving, +1); if (n !== null) { setGiving(n); apply({ type: 'select', id: n }) } else setGiving(null) }}>Skip</button>{' '}
          <button type="button" style={btn} onClick={() => { const n = nextNoteAfter(giving, -1); if (n !== null) { setGiving(n); apply({ type: 'select', id: n }) } }}>Back</button>{' '}
          <button type="button" style={btn} onClick={() => setGiving(null)}>Done</button>
        </div>
      )}

      {/* On-screen keyboard (D1-R19, R34) */}
      <div data-testid="keyboard" style={{ margin: '6px 0' }}>
        {[true, false].map(black => (
          <div key={String(black)} style={{ display: 'flex', gap: 2, marginBottom: 2 }}>
            {keys.filter(p => BLACK.has(p % 12) === black).map(p => (
              <button key={p} type="button" data-pitch={p} style={{ ...btn, padding: 0, width: MIN_TARGET_PX, fontWeight: black ? 400 : 700 }} onClick={() => keyTap(p)}>{core.pitchName(p)}</button>
            ))}
          </div>
        ))}
      </div>

      {/* Rhythm first (D1-R20, R22) and export (D1-R46) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {!tapRun
          ? <button type="button" style={btn} data-testid="tap-rhythm" onClick={startTapRhythm}>Tap rhythm</button>
          : <>
              <button type="button" data-testid="tap-pad" style={{ ...btn, minWidth: 160, minHeight: 88 }}
                onPointerDown={e => { e.preventDefault(); tapDown() }} onPointerUp={tapUp} onPointerCancel={tapUp}>Tap here (or Space)</button>
              <button type="button" style={btn} onClick={() => finishTapRun(tapRun)}>Stop</button>
              <span>{tapRun.taps.length} taps · pitch {core.pitchName(rhythmPitch)}</span>
            </>}
        <button type="button" style={btn} data-testid="export-midi" onClick={exportMidi}>Export MIDI</button>
        <span style={{ fontSize: 13 }}>{MIDI_EXPORT_NOTE}</span>
        <a href="?timing-check" style={{ ...btn, display: 'inline-flex', alignItems: 'center' }}>Timing check</a>
      </div>
      {tapStats && <p data-testid="tap-stats" style={{ fontSize: 13 }}>Tap timing: {tapStats.count} taps, mean {tapStats.meanMs.toFixed(1)} ms, median {tapStats.medianMs.toFixed(1)} ms, spread (sd) {tapStats.sdMs.toFixed(1)} ms, range {tapStats.minMs.toFixed(1)} to {tapStats.maxMs.toFixed(1)} ms (positive = after the grid).</p>}
    </div>
  )

  function exportMidi() {
    downloadMidiFile(buildMelodyMidiBytes(editorRef.current.composition), melodyFilename(editorRef.current.composition))
  }
}
