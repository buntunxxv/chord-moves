import { supabase } from '../supabase'
import { inSandbox } from '../utils/safeStorage'
import { createVisitTracker, isCounted, readSource } from './visits'

// Fire-and-forget event log — never blocks or throws into the UI. Records
// the live site only: test runs, previews and localhost used to land here too.
export function logEvent(eventType, meta = {}) {
  if (!isCounted(window)) return
  supabase.from('chord_moves_events').insert({ event_type: eventType, meta }).then(
    () => {},
    () => {}
  )
}

// Page visits and progressions built (see visits.js). The live demo plays
// itself on a sandboxed store, so what it builds is not counted.
export const visits = createVisitTracker({
  log: logEvent,
  enabled: () => !inSandbox(),
  source: readSource(window.location.search, document.referrer),
  reloaded: performance.getEntriesByType?.('navigation')[0]?.type === 'reload',
})
