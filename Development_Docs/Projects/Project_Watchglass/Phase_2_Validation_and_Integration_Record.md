# Watchglass Phase 2 validation and integration

Initial validation used protected main `62a6a8c6666160c2b59bbde22e7ce1d81fa861a8`. The candidate includes the subsequent protected main `e3bdcf738fba292cb7fb159ff500c02736fb41ea`. The governing Phase 2 exit gate is in Part II, pages 70–71. The requirement ledger maps implementation and proof. Enable `WATCHGLASS_FOUNDATION_ENABLED=true` and `WATCHGLASS_CAPTURE_ENABLED=true` only after applying both environment-appropriate schema changes and configuring Sealed Hold storage and scanning. The default is disabled. Native mobile remains an explicit unavailable adapter seam.

## Software proof

- Local results include TypeScript validation, 149 focused Vitest checks, three pairing and native-provider checks, and five Playwright journeys. The Creator clip journey exercises a failed upload, then receives HTTP 201 through task-owned Sealed Hold storage and its synthetic scanner. The Windows browser journey selects the controlled window through the local paired process. Independent review passed after two repairs.
- Sounding Line measured a failure of the 100 ms cumulative long-task budget when navigating from the Journal to the Chronicle Library. The Player capture component now loads independently when enabled. The 28 focused Player Library and Watchglass tests and the synthetic Player camera journey passed after this change.

- Run `node --test scripts/watchglass/pairing.test.mjs` for origin and session binding, command authentication, signed replies, replay, expiry and revocation.
- Run `npm exec -- vitest run src/watchglass src/sextant/phase3.test.ts` for capture contracts, bounds, provenance, frame quality, and shared camera permission lifecycle.
- Set `WATCHGLASS_WINDOWS_DESKTOP_SMOKE=true` in an owned Windows checkout and run `node --test scripts/watchglass/windows-provider.smoke.test.mjs`. This test creates an application window, captures the selected client area, checks image size, and verifies source rejection after exit. It exercises Windows native capture against a controlled fixture.
- The browser specs exercise the actual sign-in, Studio and Player flows. The camera fixture uses generated pixels and the private upload rehearsal requires the task-owned synthetic scanner. The Windows companion spec uses a local process and selected controlled window.
- The empty SQLite migration deployment applied 81 migrations. An independent previous-schema replay preserved a sentinel account through the additive migration. Both foreign-key checks passed. The MySQL Prisma schema validated and the MySQL deployment rehearsal remains pending.

## Physical qualification

| Surface              | Required evidence                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows game capture | Creator and Player select the intended real game and verify a usable preview and sustained frames. Record Windows build, GPU and driver, game build, window mode, resolution, aspect, DPI and monitor. Exercise resize, secondary monitor, mixed DPI, minimize, alt-tab, game restart and sleep/resume. Classify exclusive fullscreen and HDR when available. |
| Real browser camera  | Explicitly select a physical camera on supported phones and desktop browsers. Exercise first permission, denial, settings grant, revocation, lens or orientation change, backgrounding and return. Verify visible indicator, keyboard, screen reader and fallback. Use only a controlled view with consent to retain a clip.                                  |
| Capture overhead     | For Windows, record equivalent off, paired-idle, preview and sustained capture runs. Collect steady-state FPS, p95 frame time, CPU, GPU and working set. On physical mobile take matching idle and capture readings for battery and thermal state. Compare each declared device and mode before calling it qualified.                                         |
| Sealed Hold          | Exercise clean, quarantined and unavailable scanner states with the configured MySQL and private providers. Verify interruption recovery and retention against those providers.                                                                                                                                                                               |

Physical checks require owner-controlled hardware, source selection, and performance witnesses. The controlled Windows fixture and synthetic browser camera have separate provenance and supply software proof only. The draft remains held for the governed exit gate.

[Independent browser review and capture hashes](../../Testing/Product_Experience/evidence/watchglass-open-the-glass/review.json)
