# PROJECT STATE -- FrontWing

Last updated 2026-11-30 on `main`.

## Current design direction

The user rejected the earlier compact homepage because it reduced type sizes and compressed unrelated content to hit a literal screen count. That layout is superseded. Do not restore it or use viewport height as the main acceptance criterion.

The homepage now has a single investigation workspace with a visible field label and Investigate button. The current race is supporting context beside it on desktop; phones show a concise weekend summary above the question area. Full schedules and news open on demand. Strategy Engineer and Ghost Battle have separate readable entry rows. History, saved items, pinning, groups and deletion remain in the canonical archive; authenticated users can continue their latest investigation from the homepage.

## UX acceptance criteria

- Primary copy is 18 px on desktop and 17 px on phones. Input is 16 px or larger. Labels and controls retain comfortable sizes; metadata is at least 12 px.
- The enabled Investigate button has 4.90:1 text contrast. Interactive targets are at least 44 px.
- Keep one clear primary action, readable hierarchy, purposeful spacing and progressive disclosure. Avoid miniature timetables, duplicate hero/query sections, mixed-content tab walls and decorative fake 3D demos.
- Suggested question intents only prefill; explicit submission remains necessary. The race calendar loads independently of the editorial feed.
- Dialogs have accessible names, focus traps, Escape support, body scroll locking and focus restoration. Existing motion pause and reduced-motion preferences are honored.
- Keep the original exclusions, including no hover animation, gradients, shadows, soft cards, Lucide or team-car advertising on the homepage.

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
