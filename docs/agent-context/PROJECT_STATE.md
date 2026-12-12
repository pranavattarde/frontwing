# PROJECT STATE -- FrontWing

Last updated 2026-12-12 on `main`.

## Current design direction

The homepage leads with the latest classified race, a measured position change, a selectable timing chart and a link to the same lap in Ghost Battle. Race Engineer lives below the timing evidence and is reachable directly at `/#race-engineer`. The race calendar, news and investigation history open on demand. Long session work belongs in the race briefing, replay or strategy workspace.

The shared header uses locally hosted Barlow Condensed and DM Sans. React and the static reading pages load `public/appearance.js` and `public/appearance.css` before first paint. The default follows system appearance until the user chooses Light or Dark. Check both themes on the workspace routes, static reading pages, narrow phones and desktop. Motion respects reduced-motion and the paddock menu preference.

The homepage reads `/api/sessions/latest/feature` from the gateway. The query joins the latest classified session, its moment and the measured lap endpoints from one database snapshot. The older catalogue fallback shows only the measured start and end gaps. Keep missing laps visibly unavailable.

## Homepage UX checks from October 2026

- Production Vite build passes: 1,045 modules. The lazy Three.js vendor size warning remains unchanged.
- Targeted ESLint checks pass with zero errors.
- Browser QA at 1280 x 720 and 390 x 844, normal zoom: no horizontal overflow; desktop body text 18 px, phone input 16 px and submit button 52 px tall.
- Real weekend schedule renders all five sessions in readable IST and circuit-local rows. Phone schedule uses a single-column reading layout.
- Real editorial feed contains five articles with source links. News uses a readable drawer, rather than loading all stories into the landing page.
- Verified suggestion prefill without submission, keyboard modal loop, Escape/focus restoration, mobile motion pause and both tool destinations.
- QuestionBar now accepts optional inputId and submitLabel props. Existing analytical pages retain their default input and submit behavior.
- No new runtime dependency, backend or schema change. Hero timeout allows 30 seconds for gateway cold starts.

Screenshots: `docs/ui-redesign/ux-rebuild-desktop.jpg`, `ux-rebuild-mobile.jpg`, `ux-rebuild-full-page.jpg`, `ux-weekend-schedule.jpg`, `ux-news-drawer.jpg`.

## Release and infrastructure

Both custom domains follow main through Vercel. The Express gateway runs on Render and the FastAPI worker runs on Hugging Face Spaces. CD checks both frontend revisions, archive PATCH preflights, gateway readiness and the worker source fingerprint. The independent daily workflow uses GitHub OIDC to publish and verify the schedule and news feed.

The race publisher checks every 15 minutes from Friday through Sunday and hourly on the other days (UTC). It synchronizes the most recent classified race and its lap times, then publishes a measured 3D replay for its first two finishers in PostgreSQL. FastF1 supplies the session and classification. When its position stream is unavailable, Ghost Battle can align archived OpenF1 car and position samples for the same race, driver and lap. The current-season event list uses published classifications. An open page checks for updates every five minutes and preserves a selected historical event.

Express owns private history and stores investigation jobs in PostgreSQL. A retry uses the original request ID. A worker lease can expire after the turn commits, so recovery checks for that saved turn before dispatching work again. The frontend can recover active work from the gateway after a reload or device change. Redis stores reusable data and the browser keeps the pending draft for the signed-in session.

The gateway migration CLI serializes schema upgrades. Compose loads the race fixture only for an empty installation. CI applies migrations twice, verifies the fixture and checks telemetry file hashes against the session manifest. Session briefings expose sample coverage and its revision. Backfills record the requested drivers and lap numbers durably.

The PostgreSQL view `investigation_job_metrics` reports 24-hour job totals, p95 elapsed time, oldest pending age, repeat dispatches and known provider costs, grouped by workspace, state and gateway cache use. Configure `MODEL_RATES_USD_PER_MILLION` in the worker with model IDs mapped to numeric `input` and `output` prices. Calls without a configured rate have unknown cost. An investigation that used only cached evidence incurs zero new provider cost.

## Maintenance and evidence limits

- Preserve lazy loading of GhostBattle3D and its generated URL-state guard.
- Preserve real API contracts, explicit query/generate actions and correct `/strategy?id=...` history routing.
- Keep authentic circuit geometry and honest unavailable states; do not fabricate telemetry or news.
- Full service-suite results from previous sessions are historical unless reverified for this release.
- Unrelated untracked interview documents and scratch scripts are untouched.
- Update this state file and prepend CHANGELOG.md for subsequent work; RULES_AND_GOTCHAS.md is append-only.
