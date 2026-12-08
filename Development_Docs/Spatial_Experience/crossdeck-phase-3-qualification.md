# Crossdeck Phase 3 — Pass the Chart

## Candidate and scope

The carried-forward implementation is commit `747490b86e4df9f477c7932110a3d89b3aec15b4` (tree `5b88094695e097ffbf13d09d29e39af64b5d4144`). It includes the earlier `c730d3b406d` branch tip and descends from protected main `99ba57e00564b0dbbba94267854feae1e1fefa24`. The publication commit adds this handoff record. The existing camera recipe and timing, authorization and privacy boundaries are carried forward.

| Phase 3 obligation | Candidate behavior and authority |
| --- | --- |
| Intent, selected object and gesture grammar | Explicit Chart selection and opt-in camera arming precede deliberate grip and release. Tracking loss, stale or competing input, selection change and expiry retire the attempt. The current Chart interpreter and the Watchglass observation path have browser replay evidence. The shared calibrated Reach envelope remains an upstream gate. |
| Receiver arbitration and authority | Pickup freezes the eligible paired roster. An eligible claimant can accept the pinned read-only offer. Multiple claims require a visible choice. Disconnect, expiry, or revocation prevents stale choice and delivery. Identically named screens display a code in the chooser and receipt. |
| Transaction, presentation and recovery | Lost send requests and responses reconcile against the existing transaction before retry. The receipt attributes the intended screen and authoritative request time, with supplemental browser observation timestamps. The presentation follows delivery state, including reduced motion and missing or late acknowledgment. |
| Accessible fallback and device feedback | Manual send and receiver acceptance remain available with the camera disabled or unavailable. The keyboard can choose or dismiss a screen and recover focus. Haptic requests use Sextant capability state and leave visible feedback available. Qualified proximity, native haptics and assistive announcements need the gates below. |

## Verification and evidence custody

The retained December 2 production build was made at `8385fd324b040bd0e6c55d7ea2b5bf11312ddc05`. The intervening commits update fixtures and lab coverage. Retained Chromium runs exercised paced photographs through production MediaPipe, including tracking loss, exact receiver choice, receipt recovery and gestures-off fallback. WebKit runs exercised pairing, private-note confirmation, cancelled and declined transfers, crew read-only delivery, personal return and revocation. These are browser and replay results. The prior 18-file Crossdeck and Journal unit run passed 225 tests at `d5d1562cc51`. The service and recognizer rerun passed 43 at `e1fca67e257`.

| Preserved evidence | Result | Original SHA-256 |
| --- | --- | --- |
| D0 `crossdeck.air-handoff` receipt | PASS · provider simulation | `229e60379fcdbedd33e32383d001a06a1f2736afaee29b265a77a88432664d42` |
| D1 `crossdeck.air-handoff` receipt | PASS · Chromium mobile emulation, browser haptic request | `524af67cf9544e1c4276876e69037b579528d622183ae623cb7d33dd0af0067a` |
| D2 `crossdeck.air-handoff` receipt | UNSUPPORTED · no task-owned Android emulator supplied | `d34d91fc60311174a0097312e625b7785dad21b938e7cfa7f986585a2f6d7037` |
| Production Chromium candidate report index | PASS · production model using prerecorded fixtures, plus fallback | `5ea2cc912432d706c9f94684bf34651dcf02265edbccc4c3784790e52bd988ae` |
| WebKit bounded recovery report index | PASS · historical Windows WebKit browser evidence | `8948c62a2e205f06cd11aef53ba666d8817e11b106bc30638f6ff7a7da11d478` |
| Scoped unit log | PASS · 225 tests across 18 files | `5039be1ff66928f2402bd4ea9d41644e9ff07eeb2ea961c0413f2f73697e89bb` |

The D0, D1 and D2 receipts record source commit `747490b86e4df9f477c7932110a3d89b3aec15b4`, tier-specific input fingerprints and `dirty: true`. Treat them as historical development receipts. The original reports and receipts remain under the owned workspace's `artifacts/crossdeck`. This public record omits machine paths, raw reports, media and session data.

The existing hosted Landfall Device Lab provisions Android and iOS for its registered jobs. Its accepted scenario selector and runner steps do not run the Crossdeck paired application journey. Crossdeck has a D2 adapter that requires a task-owned emulator, ADB, Android Chrome and the isolated app origin. This Windows host did not supply that runtime. Crossdeck's scenario pack exposes D0–D2 and currently has no D3 executor. A native pass requires the actual Crossdeck workflow on the provisioned simulator, with the exact candidate, receiver identity, assertions and cleanup receipt. Local Windows WebKit and Chromium device emulation remain browser evidence.

## Device Sea Trials handoff

Use an exact candidate, a synthetic published Voyage with at least two distinguishable released Charts and authorized test surfaces. Record device, OS, browser or native build, source/receiver roles, qualified provider and calibration identity, and exact source/receipt IDs. Confirm cleanup by revoking temporary pairings and ending camera use. Keep recordings bounded and exclude account identifiers, secrets and raw camera footage from shared evidence.

| Gate | Run and record |
| --- | --- |
| D4 · single physical receiver | Exercise both directions on supported Android and iOS combinations, including tablet where supported. Select the intended Chart among similar targets, grab, acquire the receiver, release deliberately, then verify pinned read-only content and a matching acknowledgment. Record observed release and receipt times, calibration, actual vibration and assistive announcement. |
| D4 · negative and recovery | Test ordinary hand motion, wrong or ambiguous targets, multiple hands, stale release, tracking loss, permission denial/revocation, camera restart, tab/background/lock, and disconnected or revoked receivers. Confirm no unintended transfer, clean recovery, preserved source and equivalent mouse, touch or keyboard send. Exercise reduced motion and the no-haptics path. |
| D5 · co-located multi-device | Run with multiple eligible screens and with late-joining or same-named screens. Verify explicit resolution of ambiguous claims, reject an ineligible screen, and use proximity only after Sextant qualifies and authenticates the session. Interrupt the connection before and after commit, then verify clean rejoin, one transfer, one recoverable receipt and authorized content only. Record end-to-end timing and any misses or false positives. |

## Remaining integration gates

- [Reach #910](https://github.com/Kgray44/treasurehuntSoT/pull/910) must qualify selection and the fresh grip/release envelope, including interaction ID, target/version, observation provenance, provider generation and calibration.
- [Sextant #709](https://github.com/Kgray44/treasurehuntSoT/pull/709) must qualify camera lifecycle, native haptics and authenticated proximity. The explicit receiver picker remains the available ambiguity path.
- Execute D2 Android and D3 Apple virtual-device profiles when suitable Crossdeck executors are available, then D4/D5 and owner walkthrough through Device Sea Trials. Close source-bound Product Experience admission and ordinary Sounding Line V3 before protected integration and landed smoke.

The scope follows [Crossdeck Phase 3](../Governing/Project_Crossdeck_Multi_Surface_Chronicle_Experience_System_Governing_Document_v1.0.md#phase-3---pass-the-chart) and the [Reach Air Handoff amendment](../Governing/Project_Crossdeck_Governing_Amendment_v1.1_Reach_Air_Handoff_Intent.md).
