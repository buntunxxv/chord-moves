#!/usr/bin/env node
// Previews stay behind Vercel Authentication (M1 PR 1, AP 68).
// Fetches preview URLs with no credentials and fails if any serves the app.
// A protected deployment answers 401 (Vercel's login page) or redirects to
// vercel.com; an open one answers 200 with the app's HTML.
//   PREVIEW_URLS="https://a.vercel.app https://b.vercel.app" node scripts/verify-preview-protected.mjs
const urls = (process.env.PREVIEW_URLS || '').split(/\s+/).filter(u => u && u !== 'null')
if (!urls.length) { console.error('No PREVIEW_URLS given'); process.exit(1) }
let failed = 0
for (const url of urls) {
  const res = await fetch(url, { redirect: 'manual' })
  const location = res.headers.get('location') || ''
  const body = res.status === 200 ? await res.text() : ''
  const servesApp = res.status === 200 && body.includes('<div id="root">')
  const protectedOk = res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400 && /vercel\.com/.test(location))
  const ok = protectedOk && !servesApp
  console.log(`${ok ? '✓' : '✗'}  ${url} -> ${res.status}${location ? ' ' + location.slice(0, 80) : ''}${ok ? ' (protected)' : ' (NOT protected)'}`)
  if (!ok) failed++
}
process.exit(failed ? 1 : 0)
