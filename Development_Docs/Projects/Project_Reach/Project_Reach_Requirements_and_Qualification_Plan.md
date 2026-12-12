---
title: Project Reach requirements and qualification plan
audience: product-engineering
status: governing-not-implemented
canonical_for: reach-requirements-qualification-plan
last_reviewed: 2026-10-09
---

# Project Reach requirements and qualification plan

This plan traces the full initial constitution to implementation phases and pending scenario declarations. It is a specification and evidence plan, not a passing test record. Numerical gates are in Reach governing Section 27 and must be frozen with a reproducible reference setup before measurement.

| Requirement family             | Governing sections | Phase | Primary scenario declarations                                               | Required proof                                          |
| ------------------------------ | ------------------ | ----- | --------------------------------------------------------------------------- | ------------------------------------------------------- |
| Browser/provider/lifecycle     | 6–8, 19            | 1     | permission-and-lease; background-and-worker-restart                         | D0/D1 and real camera teardown                          |
| Calibration and frames         | 8–11               | 1–2   | calibration-held-out-validation; mirror-and-frame-epochs; calibration-drift | Independent D4 validation and drift evidence            |
| Eligible target geometry       | 12–13              | 2     | dense-target-acquisition; target-version-and-authorization                  | D0 geometry cases plus D4 acquisition                   |
| Selection/activation grammar   | 5, 14–15, 20       | 2–3   | false-activation-and-rearm; stale-and-reordered-observations                | Deterministic adversarial and physical no-action trials |
| Manipulation/identity recovery | 16–17              | 3     | rotation-and-constraints; two-hand-degeneracy; hand-loss-and-identity-swap  | D0 constraints plus D4 continuity                       |
| Crossdeck transaction seam     | 18                 | 4     | handoff-release-and-ack                                                     | Actual transaction fault proof and D4/D5 ceremony       |
| Input/accessibility            | 21–23              | 2–5   | modality-and-accessibility; relative-mode-fallback                          | Equivalent conventional outcomes and real usability     |
| Privacy/compatibility          | 24–25              | 1–5   | privacy-persistence-and-cleanup; target-version-and-authorization           | Data/export/delete and authored-definition validation   |
| Performance/field experience   | 26–28              | 1–5   | latency-jitter-and-fatigue                                                  | Exact setup, p95 metrics, per-user results and D5       |

All scenario names have the `reach.` prefix in the [registry](../../Spatial_Experience/reach-interaction-registry.json). Phase 1 registers seven D0 oracles through the shared Device Lab loader, with focused D1 browser tests and explicit pending physical gates. Ten later-phase scenarios remain non-executable. All 55 accepted pre-Reach catalog declarations are retained; the additive catalog contains 72 declarations. See the [implementation and validation record](Project_Reach_Phase_1_Implementation_and_Validation_Record.md) for actual evidence and remaining limits. Catalog declarations never substitute for passing receipts.

## Reference qualification design

Phase 1 selects and records desktop/laptop camera configurations, supported browser/backend versions, normal viewing distance, calibration layout and target angular size. Use held-out targets, repeated trials, randomized order, positive and no-action intervals, left/right hands and realistic camera placements. Include failures in usability outcomes and report training versus validation distributions separately.

Phase 2 freezes the numerical acquisition protocol and measures unsnapped pointing, snapped target success and ambiguity independently. At least 600 no-action opportunities are required for the initial false-activation confidence report. Zero observed failures is not a universal zero-failure claim. Capture-to-visible latency includes observation/inference/dispatch/render stages and instrumentation uncertainty.

Phase 3 adds wraparound, constrained axes, degenerate scale, hand crossing, bystanders, occlusion and reference recovery. Phase 4 uses real owner-domain adapters and acknowledgment/fault behavior. Phase 5 adds field lighting/placement, thermal/resource degradation, comfort/fatigue and assistive input. Optional modes remain explicitly unqualified until their own gates pass.

## Evidence deliverables per implemented phase

Record the implemented scope, exact source identity, requirement/scenario mapping, settings/model/calibration versions, focused automated results, physical tier/setup/provenance, observed distributions, faults/recovery, resource cleanup, unresolved limitations, ordinary Sounding Line decision and landed-tree smoke. Preserve failed attempts and later corrections. Only actual evidence can become a validation or completion record.

## Phase 2 qualification record

The Pointing Playground exposes target selection after the session passes its independent calibration check. The live path uses the current Watchglass hand observation and Sextant camera session. The guided demo uses synthetic landmarks with the camera off. The Compass and Chart buttons offer the same local outcome using the keyboard, a pointer or touch. Practice selections stay in memory and the screen clears them when the user leaves the exercise.

The acquisition policy is versioned in `src/reach/aim-session.ts`. It uses CSS-pixel target geometry, a bounded snap region, a stable highlight and fresh open-to-closed pinch evidence. The target's version, geometry epoch and authorization must still match when selection is emitted and applied. The playground registers each target with its owning surface, semantic object, visibility, geometry, permissions and fallback action. A confirmed pinch produces a one-use receipt bound to its observation and target registration. The registry checks current geometry and permission before applying the receipt. Overlapping candidates abstain. Lost tracking, invalid observations, stale frames, context changes and conventional input cancel the pending gesture. Pinch distance is normalized by observed palm width. It is a gesture feature and carries no model probability or domain authority.

### Controlled physical trials

Status: pending. The laptop reports an enumerated webcam. Controlled trials require a present, consenting participant, recorded camera and browser setup, and independently measured acquisition and latency. Keep the governing limits unchanged until the owner approves a versioned revision.

- Record camera, browser, backend, model digest, capture dimensions, camera distance and pose, CSS scale, effective target dimensions, the active hand, calibration mode, policy version and candidate source. Reset the session after camera, viewport or participant changes.
- In the playground, choose Standard for separated targets, Near edges for edge trials, or Overlapping for ambiguity trials. Each layout change clears the selection and requires a fresh aim. Measure the rendered target sizes and gaps on the reference viewport before counting a trial.

- Randomize targets outside fit training. Use qualified desktop targets at least 48 CSS pixels across, spaced by at least 24 CSS pixels edge to edge. Include edge positions, separate dense or overlapping targets, zoom, resize and mirror changes. Test each hand separately. Use separate trials for relative movement and absolute estimation.
- Count every prompted trial. Record timeout, abstention, raw and filtered unsnapped error, snapped acquisition, measured selection time, and whether the selection was correct. Test hand exit, occlusion, short gaps, repeated pinches and cancellation. Confirm equivalent keyboard and touch outcomes.
- Use at least 600 randomized no-action opportunities across the cohort, including conversation, scratching, incidental gestures and a distractor hand. Report per-participant and per-mode counts and a one-sided 95% upper confidence bound. Explain any dependence or exclusions.
- Apply the governing Phase 2 gates: at least 95% correct acquisition within 1.5 s, at least 95% deliberate selection, p95 absolute unsnapped error at most 3% of viewport diagonal, stationary reticle p95 jitter at most 1%, and p95 camera-to-visible latency at most 120 ms. Any silent activation from unresolved ambiguity or tracking loss fails the gate. Measure exposure-to-visible latency on the reference setup and include instrumentation uncertainty.
- Retain consented aggregate measurements and teardown receipts. Keep raw webcam data out of the normal session export. Record the physical evidence separately from deterministic and browser simulator receipts.
