// Preload for the Melody Moves core tests (AP 83): run them in plain Node
// with no DOM or browser globals. Node 21+ defines `navigator` (and newer
// versions `localStorage`) on globalThis; they are removed here so the core
// cannot lean on them. No jsdom or happy-dom is loaded. The core's
// plainNode.test.js then checks that none of these exist.
//
//   node --import ./scripts/lib/plain-node.mjs --test src/tools/melody-moves/core/*.test.js
export const BROWSER_GLOBALS = [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB',
  'AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'requestAnimationFrame',
  'HTMLElement', 'Element', 'Node', 'location', 'history',
]
for (const name of BROWSER_GLOBALS) {
  if (name in globalThis) {
    const d = Object.getOwnPropertyDescriptor(globalThis, name)
    if (d && !d.configurable) throw new Error(`plain-node: cannot remove global ${name}`)
    delete globalThis[name]
  }
}
globalThis.__MELODY_CORE_PLAIN_NODE__ = true
