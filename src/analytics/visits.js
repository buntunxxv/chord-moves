// Counting visits, where they came from, and progressions built. What each
// event means, and the queries that read them: docs/analytics.md.
//
// Nothing is stored on the visitor's device and no visitor id is made: the
// source is read from the address and referrer on each load, and "already
// counted" lives in memory until the page closes.
//
// Pure apart from what is passed in, so it runs in plain Node tests.
import { LEGACY_CHORD_MOVES_HOSTS, TOOLS_ORIGIN } from '../app/sites.js'

const LIVE_HOST = new URL(TOOLS_ORIGIN).hostname
const YOUTUBE = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$|^com\.google\.android\.youtube$|^youtube$/

// Paths main.jsx only redirects from; the page they lead to is what counts.
const MOVED_PATHS = ['/tools', '/demo', '/chordmoves/upgrade']

// 2 chords: a move has been chosen. 4: a full free-tier progression.
export const BUILD_MILESTONES = [2, 4]

// Link tags are typed by whoever made the link: keep short, plain values only.
function clean(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 60) || null
}

function named(source) {
  return source && YOUTUBE.test(source) ? 'youtube' : source
}

// The outside site a visitor followed a link from, or null.
export function referrerSource(referrer) {
  let host
  try { host = new URL(referrer).hostname.replace(/^www\./, '') } catch { return null }
  if (!host || host === LIVE_HOST || LEGACY_CHORD_MOVES_HOSTS.includes(host)) return null
  return named(clean(host))
}

// { source, campaign?, content? }. A tagged link (?utm_source=...) wins:
// YouTube's phone app often sends no referrer, so only the tag tells.
export function readSource(search, referrer) {
  const params = new URLSearchParams(search)
  const campaign = clean(params.get('utm_campaign'))
  const content = clean(params.get('utm_content'))
  return {
    source: named(clean(params.get('utm_source'))) || referrerSource(referrer) || 'direct',
    ...(campaign ? { campaign } : {}),
    ...(content ? { content } : {}),
  }
}

// chordmoves.co.uk hands over with a script redirect, after which the
// referrer is chordmoves.co.uk itself. Carries the real one as a tag.
export function keepSource(search, referrer) {
  const from = referrerSource(referrer)
  if (!from || new URLSearchParams(search).has('utm_source')) return search
  return `${search}${search ? '&' : '?'}utm_source=${from}`
}

// Real people on the live site only: not localhost, previews, or the
// automated browsers CI and the production check use.
export function isCounted(win) {
  return win.location.hostname === LIVE_HOST && !win.navigator.webdriver
}

export function createVisitTracker({ log, enabled, source, reloaded = false }) {
  const seenPaths = new Set()
  const firstDone = new Set()
  let reached = new Set()

  return {
    // Once per page per load, so moving back and forth is one visit.
    page(pathname) {
      const path = pathname.replace(/\/+$/, '') || '/'
      if (!enabled() || MOVED_PATHS.includes(path) || seenPaths.has(path)) return
      const landing = seenPaths.size === 0
      seenPaths.add(path)
      // Reloading the page is not another visit.
      if (landing && reloaded) return
      log('page_visit', { path: path.slice(0, 100), landing, ...source })
    },
    // The visitor took a progression from `before` to `after` chords. `how`:
    // 'chords' (one at a time), 'template' or 'import'. Starting from 0 is a
    // new progression; removing and re-adding a chord is not.
    progression(before, after, how) {
      if (!enabled()) return
      if (before === 0) reached = new Set()
      for (const chords of BUILD_MILESTONES) {
        if (before >= chords || after < chords || reached.has(chords)) continue
        reached.add(chords)
        const first = !firstDone.has(chords)
        firstDone.add(chords)
        log('progression_built', { chords, how, first, ...source })
      }
    },
  }
}
