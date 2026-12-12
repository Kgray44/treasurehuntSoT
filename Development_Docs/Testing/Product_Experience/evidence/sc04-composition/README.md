# SC-04 Puzzle Workshop evidence

Implementation source `56df426738408005ff78253ea56746df2fa95af1` against protected base `e3bdcf738fba292cb7fb159ff500c02736fb41ea`. The example Chronicles were authored through Studio and persisted in an isolated loopback fixture.

## Owner walkthrough

1. Open a Chronicle from Studio Library and choose **Puzzle Workshop**. Create a **Combination lock**, or pick **Blank board** and add three rotary wheels.
2. Move each wheel by its dotted handle or use the placement controls. Turn the wheels and choose **Use current setting as the solution**. Add a hint and set **Solved destination** when the target Passage is ready.
3. Open **Playtest**, choose **Phone**, and try a wrong setting. Request a hint, solve the lock, and reset it. The rehearsal preserves the draft and has no Voyage side effects.
4. Open **Detailed → Challenge flow** to add objectives, solutions and named story outcomes. **Engineering** shows route diagnostics and typed state. Save a starter through **Puzzle Library** and copy it into another Chronicle to verify independence.

## See the product

| Journey                   | Actual application evidence                                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Design before and after   | [Phase 2 desktop](baseline-workshop.png), [empty Workshop](01-empty-workshop.png), [brass combination lock](02-wheel-inspector.png)                                                                        |
| Mobile Creator and Player | [Phase 2 phone](baseline-player-phone.png), [phone design board](07-mobile-authoring.png), [live phone Player](08-mobile-player.png), [finish action](09-mobile-player-resolved.png)                       |
| Rehearsal and reuse       | [embedded phone retry](03-embedded-phone-retry.png), [independent porcelain copy](04-library-copy.png)                                                                                                     |
| Authored logic            | [Detailed](05-challenge-flow.png), [Engineering](06-engineering.png), [clue and alternate routes](12-branching-flow.png), [published alternate ending](13-published-alternate.png)                         |
| Matching                  | [pointer-authored board](10-matching-board.png), [phone rehearsal](11-matching-phone.png)                                                                                                                  |
| Motion                    | [desktop design and manipulation](creator-normal-motion.webm), [phone retry, hint and solve with reduced motion](player-touch-reduced-motion.webm), [matching by touch](matching-touch-normal-motion.webm) |

Persisted Creator-authored examples include the [combination lock](combination-lock-authored.json), [mixed signal station](mixed-station-authored.json), [published relay cabinet](relay-cabinet-authored.json), [matching board](matching-board-authored.json), and [independent porcelain copy](porcelain-starter-copy-authored.json). These examples contain synthetic Creator solution data.

## Review and verification

The production build and its TypeScript check passed. The focused Chronicle, Drydock and Player suite passed 460 tests. Four composed-puzzle journeys and two legacy journeys passed on the same built source using the Sounding Line task-owned loopback cookie adapter. The phone journeys include browser taps, a lever adjustment, a declined attempt, on-request assistance and completion. The published relay exercise ran both routes in Drydock, played the alternate path on the immutable Version, then verified clue identity in fork and restore.

The independent reviewer inspected the rendered journeys before source. The first review found heavy framing, a crowded phone Studio header, a fixed Journal dock obscuring the puzzle, low-contrast hints, and a missed matching drag. The repairs reduced framing, surfaced the board on the first phone screen, put the Player puzzle in the Journal reading flow, highlighted pointer drop targets, moved Playtest beside solution recording, and moved Finish Voyage next to the final Passage. The repaired hint sampled approximately 12.4:1 contrast in the reduced-motion recording.

The implementation reuses the canonical Chronicle Passage, private Creator reuse service, One Voyage progression and Drydock. Version 1 puzzle definitions retain their original semantics. Version 2 needs one valid solution and one continuation. More solutions, outcomes, stages, hints and voluntary fallback are author choices. Persisted strategies can require a visit to an earlier clue. Player payloads carry playable controls and released hints. The authoritative resolver evaluates submitted state separately.

## Audit dispositions

| Findings            | Disposition                                                                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PW-01, PW-02        | A single solution and continuation are valid. Optional alternate strategies, retries, shared destinations and explicit fallback work in the composed definition.                                                              |
| PW-03, PW-04, PW-05 | Persisted visual board with rotary wheels, switches, levers, buttons, keypads, tiles, matching, local locks and scenery. Wheel, switch and lever controls use direct input. Existing version 1 controls retain compatibility. |
| PW-06, PW-07, PW-08 | Authored challenge-flow paths, embedded desktop and phone rehearsal, and distinct Guided, Detailed and Engineering views.                                                                                                     |
| PW-09, PW-10        | Private versioned starters, cross-Chronicle instantiation, multiple boards, and earlier-Passage evidence. Fork and restore remap clue references.                                                                             |
| PW-11               | Current Voyage Player participation is supported. Broader crew and device participation remains program work.                                                                                                                 |
| PW-12, PW-13        | Compact phone tools, a non-overlapping Player surface, differentiated materials, and standard and reduced-motion interaction recordings.                                                                                      |
| PW-14, PW-15        | Visible-control journeys and independent AI review exercised the first-use path. First-time human usability and owner acceptance remain open.                                                                                 |

Remaining program work includes collaborative participation, seeded variation, advanced spatial and device mechanisms, empirical analytics, Community distribution, and additional presentation authoring such as managed imagery and governed audio or haptics. The local key mechanism uses puzzle pieces. Artifact custody and device capabilities remain with their existing owners.
