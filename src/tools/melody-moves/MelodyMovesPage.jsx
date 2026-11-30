// Melody Moves placeholder (M1 PR 1). Exists only in builds with
// VITE_MELODY_MOVES=on (src/app/releaseFlags.js); off builds contain none of
// this file. It proves the flag, route and directory entry end to end; the
// developer harness replaces it in M1 PR 4.
import { useEffect } from 'react'

export const MELODY_MOVES_TITLE = 'Melody Moves (in development) — Kynda Learning'

export default function MelodyMovesPage() {
  useEffect(() => {
    document.title = MELODY_MOVES_TITLE
  }, [])
  return (
    <main style={{ padding: 16, background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', fontFamily: 'var(--font)' }}>
      <h1 data-testid="melody-moves-heading">Melody Moves</h1>
      <p>In development. Visible on preview builds only.</p>
    </main>
  )
}
