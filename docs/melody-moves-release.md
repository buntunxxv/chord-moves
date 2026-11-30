# Melody Moves: release safety and switch-off runbook

Melody Moves M1 PR 1 (Agreed Principles 68, 84, 85; AC-35, AC-36). Melody Moves is in development and must be unreachable in production until M7.

## 1. The build flag

| | |
|---|---|
| Setting | `VITE_MELODY_MOVES` (a build-time variable, read by Vite) |
| On | only the exact value `on` |
| Off | missing, empty, or any other value (`ON`, `true`, `1`, …) |
| Where it is read | `src/main.jsx` (route and lazy import) and `src/app/tools.js` via `src/app/releaseFlags.js` (directory entry). The rule is `isMelodyMovesOn` in `src/app/releaseState.js`. |

**When off** (production): there is no Melody Moves route, no tools-directory entry and no Melody Moves code in the build. `/melody-moves` and every path below it go to `/`. Every other path behaves as before: an unknown path is still not redirected, and neither is `/melody-movesx`.

**When on** (previews): `/melody-moves` loads a placeholder page titled "Melody Moves (in development) — Kynda Learning", and the directory lists it. M1 PR 4 replaces the placeholder with the developer harness.

**What CI proves on every pull request** (`.github/workflows/ci.yml`):

1. `scripts/scan-melody-moves-off.mjs dist`: the production build contains no Melody Moves file, name, title or page marker. The path `/melody-moves` appears exactly once, in the entry chunk's redirect.
2. Every existing check runs on that off build.
3. `npm run test:release-off`: in a browser, `/melody-moves`, `/melody-moves/` and `/melody-moves/anything/below?x=1` land on `/`; the directory has no entry; every existing page renders; `/chordmoves` keeps its title; other paths are unchanged.
4. An on build (`VITE_MELODY_MOVES=on`). The scan must *find* Melody Moves in it, which shows the scan can fail. Then `npm run test:release-on` loads the route and every existing page.

## 2. Vercel settings (founder)

Claude cannot read or set Vercel environment variables (403), so the founder sets them once:

1. Vercel → project **chord-moves** → Settings → Environment Variables.
2. Add `VITE_MELODY_MOVES` with value `on`, ticking **Preview** only. Leave **Production** and **Development** unticked.
3. Save, then redeploy the latest preview (Deployments → the preview → ⋯ → Redeploy). Vite reads the variable at build time, so only builds started after the change pick it up.

This is confirmed by behaviour, not by reading the setting: on a preview, `/melody-moves` shows the placeholder; on production, it goes to `/`. The production check below asserts the second part after every deployment.

## 3. Preview access

Verified 28 Nov 2026 through the Vercel API:

- **Vercel Authentication** (`ssoProtection`) is on for `all_except_custom_domains`. Every `*.vercel.app` URL is protected: deployment URLs, branch aliases and `chord-moves-git-main-kyndaltd.vercel.app`.
- **No custom domain points at a preview.** The project's domains are `tools.kyndalearning.co.uk`, `www.chordmoves.co.uk` and three domains that redirect to it, plus `chord-compass-seven.vercel.app`. None is tied to a git branch, so all serve production.
- **Checked automatically after each production deployment:** `scripts/verify-preview-protected.mjs` fetches the newest preview and the `main` branch alias without credentials. It fails if either serves the app instead of Vercel's login (401 or a redirect to vercel.com).

**Giving a tester without a Vercel account access to one preview:**

1. Vercel → project → Deployments → open the preview deployment.
2. Click **Share**. Vercel creates a shareable link for that deployment only (the URL carries a `_vercel_share` token). Set an expiry if offered.
3. Send that link. It opens that one deployment, not other previews and not later deployments.

**Revoking it:** open the same deployment → **Share** → revoke the link. With the API, the deployment's protection-bypass endpoint takes `revoke: { secret, regenerate: false }`. Links with an expiry stop working on their own. Claude's Vercel connector can also create a temporary link (23 hours) when the founder asks for one.

## 4. Post-deployment production check

`.github/workflows/verify-production.yml` runs when Vercel reports a successful **Production** deployment to GitHub. Vercel creates GitHub deployments as `vercel[bot]` with environment `Production` or `Preview`; this was verified 28 Nov 2026 from the GitHub deployments API. It can also be started by hand (Actions → Verify production → Run workflow).

The check:

1. Builds the deployed commit as production does (flag unset) and reads its entry bundle name (`assets/index-….js`).
2. Waits, for up to 15 minutes, until `https://tools.kyndalearning.co.uk/` serves that same entry bundle. A local build and Vercel's build of the same commit produce the same name; this was checked on several previews.
3. Loads every existing page (`/`, `/chordmoves`, `/metronome`, `/ear-trainer`, `/chord-scales`, `/rhythm-dice`, `/chord-dice`, `/upgrade`): each must stay on its path, show its own text and raise no page errors. `/chordmoves` must keep the title "Chord Moves — Kynda Learning".
4. Reads the intended state from `release-state.json` (`melodyMoves.production`, `off` until M7):
   - `off`: `/melody-moves` and every path below it go to `/`, and the directory has no entry;
   - `on`: the route loads, renders and keeps its own title.

   A mismatch fails the run. Changing `release-state.json` is part of M7.
5. Checks that previews refuse visitors without a Vercel login (section 3).

Any failure is a red run in Actions. **Merge gate (AP 85):** the next Melody Moves PR merges only after this check has passed for the previous PR's production deployment. If it fails, stop: fix it or switch Melody Moves off (section 5) before anything else merges.

## 5. Switch-off runbook (AC-35)

Use this if Melody Moves must stop being reachable on an environment where it is on. Until M7 that means a preview; from M7 it also means production.

**Never use a Vercel rollback** (Instant Rollback or promoting an older deployment). It would also revert every other tool to an older build.

1. Vercel → project → Settings → Environment Variables → `VITE_MELODY_MOVES`. For that environment, delete it or change it to `off`, and save.
2. Redeploy the **same commit** that is live: Deployments → the current deployment for that environment → ⋯ → **Redeploy**. Do not tick "Use existing Build Cache" if offered; the flag is read at build time.
3. When the new deployment is Ready, open `/melody-moves` on it. It must go to `/`, and the directory must not list Melody Moves.
4. Check every other tool:
   - production: the Verify production workflow runs by itself after the redeploy. Its run must be green.
   - preview: open the tools on the preview, or run `BASE=<preview URL with a share link> node scripts/verify-production.mjs` (Melody Moves expected off only if `release-state.json` says off).
5. Record what was done, the deployment URL and the check result in the Build & Session Log.

To switch it back on, reverse steps 1 and 2 (value `on`) and check that `/melody-moves` loads.

### Preview rehearsal (required by M1 PR 1)

1. With `VITE_MELODY_MOVES=on` set for Preview, redeploy this PR's preview. `/melody-moves` shows the placeholder; the directory lists Melody Moves.
2. Change the Preview value to `off` and redeploy the same commit. `/melody-moves` goes to `/`; there is no directory entry; every other tool works.
3. Set Preview back to `on` and redeploy, so later previews have Melody Moves.

Result, with deployment URLs: recorded in the Build & Session Log.
