// The on-device timing check page (M1 PR 4): /melody-moves?timing-check.
// Numbers for the founder's device runs (Safari 15 on an iPad Air 2, a
// current iPhone), to copy into the PR and the Build & Session Log.
import { useState } from 'react'
import { runDeviceTiming } from './deviceTiming.js'

const f = x => (typeof x === 'number' ? x.toFixed(2) : String(x))

export default function TimingCheck() {
  const [state, setState] = useState({ phase: 'idle' })
  async function run() {
    setState({ phase: 'running' })
    try {
      setState({ phase: 'done', result: await runDeviceTiming() })
    } catch (err) {
      setState({ phase: 'failed', message: String(err?.message || err) })
    }
  }
  const r = state.result
  const json = r ? JSON.stringify(r, null, 2) : ''
  return (
    <section data-testid="timing-check">
      <h2 style={{ fontSize: 16 }}>Timing check (this device)</h2>
      <p>Renders melody, chords and click offline in this browser, at its own sample rate, and measures when each sound starts. It takes a few seconds. Reload the page before running it again.</p>
      <button type="button" style={{ minWidth: 44, minHeight: 44 }} disabled={state.phase === 'running' || state.phase === 'done'} onClick={run}>
        {state.phase === 'running' ? 'Measuring…' : 'Run timing check'}
      </button>{' '}
      <a href="?" style={{ display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>Back to the harness</a>
      {state.phase === 'failed' && <p data-testid="timing-failed">The check could not run: {state.message}</p>}
      {r && (
        <div data-testid="timing-result">
          <table>
            <tbody>
              <tr><td>Sample rate</td><td>{r.sampleRate} Hz</td></tr>
              <tr><td>Keys chain delay, no compensation</td><td>{f(r.keysChainRawMs.minMs)} to {f(r.keysChainRawMs.maxMs)} ms (mean {f(r.keysChainRawMs.meanMs)}, {r.keysChainRawMs.n} onsets)</td></tr>
              <tr><td>Melody with the current {f(r.compensationMs)} ms compensation (measured)</td><td>{f(r.melodyCompensatedMs.minMs)} to {f(r.melodyCompensatedMs.maxMs)} ms from the grid (mean {f(r.melodyCompensatedMs.meanMs)}, worst {f(r.melodyCompensatedMs.worstMs)}, {r.melodyCompensatedMs.n} onsets)</td></tr>
              <tr><td>Chords with the same compensation (measured)</td><td>{r.chordCompensatedMs ? <>{f(r.chordCompensatedMs.minMs)} to {f(r.chordCompensatedMs.maxMs)} ms from the grid (mean {f(r.chordCompensatedMs.meanMs)}, worst {f(r.chordCompensatedMs.worstMs)}, {r.chordCompensatedMs.n} chords of {r.chordCompensatedMs.notesPerChord.join(', ')} notes)</> : 'not measured'}</td></tr>
              <tr><td>Click onset</td><td>worst {f(r.clickMs.worstMs)} ms ({r.clickMs.n} clicks)</td></tr>
              <tr><td>All onsets found</td><td>{r.complete ? 'yes' : 'no'}</td></tr>
            </tbody>
          </table>
          <p>Copy these results into the PR:</p>
          <textarea readOnly value={json} rows={12} style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }} />
          <button type="button" style={{ minWidth: 44, minHeight: 44 }} onClick={() => navigator.clipboard?.writeText(json)}>Copy results</button>
        </div>
      )}
    </section>
  )
}
