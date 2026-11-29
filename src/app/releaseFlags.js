// Build-time release flags (Melody Moves M1 PR 1, Agreed Principle 68).
//
// Melody Moves exists in a build only when VITE_MELODY_MOVES is exactly
// "on" (see isMelodyMovesOn in releaseState.js). Missing, empty or any other
// value means off. Vite replaces import.meta.env.VITE_MELODY_MOVES with a
// literal, so in an off build MELODY_MOVES_ON is the constant false and every
// branch it guards -- the route, the directory entry, the lazy import and its
// chunk -- is dropped. scripts/scan-melody-moves-off.mjs proves it on every
// CI run.
//
// Written out in full (no optional chaining, no helper call) so Vite can
// replace it; this module therefore only runs inside a Vite build.
// Vercel: Preview sets VITE_MELODY_MOVES=on, Production leaves it unset
// (docs/melody-moves-release.md). The intended production state is in
// release-state.json and is checked after every production deployment.
export { MELODY_MOVES_PATH } from './releaseState.js'
export const MELODY_MOVES_ON = import.meta.env.VITE_MELODY_MOVES === 'on'
