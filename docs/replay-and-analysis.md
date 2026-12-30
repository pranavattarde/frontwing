# FrontWing replay and race analysis

This guide covers the eight releases from December 2026. Both [frontwing.pranavattarde.in](https://frontwing.pranavattarde.in) and [frontwing.pancred.space](https://frontwing.pancred.space) serve the same application. Saved moments, scores, preferences and downloaded telemetry are local to each browser and origin. A shared replay or duel link works without copying that storage.

## Start with a comparison

1. Open [Ghost Battle](https://frontwing.pranavattarde.in/ghost-battle). Pick a session and two drivers with usable traces. Fastest-lap ghosts start at zero. The race replay uses the session clock. The lap comparison samples both cars at a common distance.
2. Choose **Split** and **Dual cockpit**. Select an engine under **Listen to**. Enable engine sound deliberately. Audio stays off on a newly opened link.
3. In **Corner DNA**, select the shared braking window, jump to entry and loop it. The graph shows speed against distance. The upper ticks mark brake onset and the lower ticks mark the return to 90% throttle. Use **Exit loop** or scrub to continue.
4. Open **Replay director** and try “Where was the biggest gain?” or “Go to 0:41.25”. **Play highlights** visits measured events. The on-screen caption includes the evidence. **Replay engineer** is the separate path for signed-in AI questions.
5. Pause at the relevant point and use **Copy replay link**. For a video, start a few seconds earlier and open **Battle Studio**.

## What shipped

| Phase | Feature | What to expect |
| --- | --- | --- |
| 1 | [Replay reliability](https://github.com/pranavattarde/frontwing/commit/247f1d1) | Public lap cache, full-field worker, prefetch near a race interval boundary, adaptive rendering and bounded retries. Offline tests cover event and season selection. |
| 2 | [Cockpit](https://github.com/pranavattarde/frontwing/commit/26b72f9) | Team-tinted visor, rear mirrors and up to two nearby engines with stereo position and relative-speed pitch. |
| 3 | [Venue and weather](https://github.com/pranavattarde/frontwing/commit/7d766a7) | 32 venue profiles, timed spray, wet road lighting and session weather summaries. |
| 4 | [Corner DNA](https://github.com/pranavattarde/frontwing/commit/f047260) | Two independent cockpit cameras, selectable listening position, paired braking windows and distance or time loops. |
| 5 | [Replay director](https://github.com/pranavattarde/frontwing/commit/3898379) | Local command matching, recorded highlights, captions and optional local speech. |
| 6 | [Battle Studio](https://github.com/pranavattarde/frontwing/commit/87967ae) | Portrait or original framing, timing graphics, one timed camera cut, half-speed segment and opt-in engine recording. |
| 7 | [Pit wall challenge](https://github.com/pranavattarde/frontwing/commit/ecab7e6) | Make calls with earlier laps visible, compare them with the archive and replay the outcome. |
| 8 | [Race pace duel](../frontend/src/components/history/DriverDuel.jsx) | Compare favourites and rivals across a season, inspect earlier visits, share the exact round and open the replay. |

## What the measurements mean

**Measured and rendered signals.** The recording provides samples at its native frequency. The viewer interpolates between samples and can seek to fractional seconds. Millisecond formatting does not add sensor precision. Missing positions hide cars for that interval. The 2D map remains available if WebGL fails. Steering, wheel travel, driver motion and kerb response are derived from the trace. Engine timbre, head movement, visor, lighting and buildings are interpretations. The two mirrors share one rear render with a lower update rate on constrained devices.

**Weather.** Recorded ranges and rainfall describe a session. They do not determine the conditions on an individual lap. Published roster observations take precedence over [the static snapshot](../frontend/src/lib/archivedWeather.js). The initial snapshot covers 6,332 readings from 40 race sessions. Dry and rain controls change the presentation only. A driver in a wet simulation retains the recorded speed and lap time. Split view isolates the two cars and suppresses shared spray.

**Corner timing.** [Corner DNA](../frontend/src/components/ghost-battle/cornerDNA.js) pairs observed off-to-on braking transitions with a speed loss of at least 18 km/h and overlapping braking intervals. The clocks are interpolated at the same two distances. A missing continuous trace or an unmatched braking event produces no result. Zone labels are distances rather than official corner numbers. Full-race director comparisons use matched lap times. Speed and braking searches in that mode cover the loaded window.

**Voice and video.** Dictation is offered only when the browser exposes local recognition. Readout uses an installed English voice. Typed commands and captions remain available. The director resolves a bounded set of commands against the loaded event. It rejects ambiguous or unavailable readings. The authenticated engineer still uses the existing backend and account history.

Battle Studio renders locally using the browser's canvas, audio and media recording APIs. Choose 5, 10 or 15 seconds of source time. Half speed from second 1 through second 3 adds about two seconds to playback. Portrait output is 720 × 1280. Engine audio requires an active cockpit audio graph and RPM at the start. It uses neither the microphone nor system audio. Audio recording holds the camera. Silent edits can cut to a second shot. A missing audio track is reported explicitly. MP4 and WebM availability depends on the encoder. If MP4 stalls, retry in WebM. Keep the tab visible and avoid scrubbing during capture. The output cap is 32 MiB.

## Pit wall and Driver DNA

Open the [pit wall challenge](https://frontwing.pranavattarde.in/strategy/latest?challenge=1) or pick a past session in Strategy playground. Only earlier crossings appear before the reveal. The tyre call scores when the next recorded out-lap identifies the compound. Physical safety-car calls require confirmed flags. The FastF1 import preserves known track states on future refreshes. Virtual and physical safety cars are distinct. Existing records and other sources can lack this field. The challenge skips unavailable outcomes and counts only the first scored attempt per driver, lap and recording revision in this browser. Practice and rewind do not change that tally.

Open [My paddock](https://frontwing.pranavattarde.in/paddock) or [Driver DNA](https://frontwing.pranavattarde.in/history?tab=dna). Pick a season and two drivers. The chart accepts pointer, touch and arrow keys. **Copy duel** preserves the selected pair, season and round. A [shared comparison](https://frontwing.pranavattarde.in/history?tab=dna&year=2025&driver=VER&against=NOR&duel=2025_bahrain_gp_race#pace-duel) opens above the live season analysis so it stays in view while the other results load. Circuit history loads up to three earlier archived seasons on demand.

The [pace calculation](../frontend/src/components/history/duelModel.js) compares lap numbers with five or more timed cars. It excludes lap one, known wet and intermediate stints, known tyre changes and either driver's time outside 7% of the field median. Each round needs at least five matched laps. The season figure is the median of round medians. Recent form compares the last three eligible rounds with the three before them. The example lap is the closest to the median. Traffic, tyre age, layout changes and missing stint metadata can still influence results. The archive date appears above the duel.

## Storage, costs and recovery

- The gateway sends compressed cached bytes directly when supported. Comparison POSTs are marked no-store for shared HTTP caches. Browser storage only accepts complete public comparisons with an explicit field list. The limit is eight entries up to 1 MiB each. Current-season entries remain fresh for five minutes and older seasons for an hour. A labelled saved copy can cover a service outage for up to 72 hours. **Refresh telemetry** requests the network path again.
- Race playback checks the session, revision and interval before using a window. Lookahead is limited to the next window and skips hidden tabs, offline mode, data saver and slow links. Rendering quality changes never change the replay clock.
- No new paid API, subscription, database migration or background service is required. These changes use the existing React, CSS, Three.js, React Three Fiber, Node and Python stack and native browser APIs. The [compute forecast](hosting.md) needs a current dashboard reading. An absent reading means unknown usage. The forecast cannot enforce a provider quota.
- New weather and safety fields are optional. A missing field disables that evidence. No private account information is needed to restore a public comparison.

## Release test record

The release candidate passed 146 frontend tests and the production build. Frontend lint had no errors and 14 existing warnings. The checks also included 11 gateway cache tests, nine archived race-answer cases, three budget cases, two roster weather tests and nine safety-flag cases. The archive answer tests use recorded data and mocked service boundaries. They do not evaluate every answer from a live language model.

Browser checks used a single isolated headless Chromium instance at a time. Desktop and mobile sizes were emulated. These are reproducible checks for future releases.

| Scenario | Expected result |
| --- | --- |
| Load the 22-driver Silverstone fixture, reload and refresh manually | One comparison POST through reload, two after refresh. The test fixture compressed from 1,471,102 to 357,211 bytes. |
| Switch between cockpit and T-cam | Rear view changes with the driver, pause silences the graph and leaving cockpit closes audio. |
| Change surface and light while paused | Visor droplets and spray follow the simulation setting, while the measured timestamp is retained. |
| Compare Leclerc and Russell, select a braking window and loop it | Each pane shows its own cockpit. Exit loop restores continuous playback. |
| Ask for the biggest gain, then seek to 0:41.25 | The result reports two distances and a measured time difference. The second command selects 41.250 seconds. |
| Export a five-second portrait edit with half speed and engine audio | A WebM test produced a 720 × 1280 clip with 7.2 seconds of decoded stereo audio. The software MP4 encoder stalled on the low-memory test setup. |
| Play Albon’s lap 14 with the 2026 British GP recording | The recorded pit entry and medium out-lap tyre score two matches. A second attempt is practice. |
| Copy a 2025 Bahrain duel between Verstappen and Norris | Desktop and mobile restore the season, both drivers and the selected round, including when the live insights request is unavailable. |

## Release checks and interruption recovery

Keep development in a separate worktree. Before a push, review the staged paths and run the frontend unit suite, lint and production build. For backend or AI changes, run the focused gateway and Python tests as well. The full commands and CI dependencies live in [ci.yml](../.github/workflows/ci.yml). Check small and large viewports in a disposable headless browser. Run a single browser at a time on low-memory hosts.

If interrupted, inspect `git status -sb`, `git log -1` and `git ls-remote origin refs/heads/main`. Worktree-only changes can remain local until tested. If a commit is already on the remote, inspect deployment state before considering another push. Keep main fast-forward only. Use a reviewed revert commit for a rollback, and keep user edits separate.

GitHub branch updates can be atomic. Hosting platforms still deploy independently. Check `/release.json` on each domain and run `python .github/scripts/verify_release.py` from the intended release commit. This also checks a deep link, gateway readiness, CORS, the telemetry bundle and the AI service's source revision. If the AI revision lags after a Python change, compare the Space's current source with its expected parent before publishing the changed module. Preserve the existing Space settings and telemetry. Wait for readiness and rerun verification. An old failed run can remain in GitHub history after a successful recovery.
