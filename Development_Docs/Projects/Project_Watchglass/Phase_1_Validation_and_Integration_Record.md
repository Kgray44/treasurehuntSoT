# Watchglass Phase 1 validation and integration record

Phase 1 implements the canonical foundation for Vision Waypoints on protected main `e5d583d600ad82e1a81c7067c77c48b66aaea3c5`. See the design record and machine-readable requirements for source ownership, the historical audit, the test plan and the qualification boundaries.

## Implementation manifest

- `src/watchglass/` contains the domain, package identity, policy, provider contracts, authorization, service projections, and deterministic fixtures. Attempts and append-only corrections remain synthetic and carry no progression authority.
- `prisma/schema.sqlite.prisma` and `prisma/schema.prisma` define the shared model and relationships. The corresponding `20261122190000_watchglass_phase1` migrations are additive. No existing product rows are backfilled.
- `src/drydock/` registers the versioned completion contract and retains accessible fallback and external-evidence requirements. `src/chronicle/` keeps Watchglass in the unavailable provider lane. `src/animation/watchglass/` records presentation contracts with a static-text fallback.
- `src/app/studio/vision-waypoints` and `src/app/admin/providers/watchglass` expose the new surfaces. The Studio and Admiralty entry points retain their established access checks. `testing/contracts.json` records both experience journeys.

## Verification

The focused suite exercises current hand and room consumers, strict schemas, capture policy, package identity, trust, privacy projection, authorization, and progression isolation. The isolated browser test seeds real persistence, lets the owner inspect an exact historical binding after adding a newer version, records a synthetic attempt and an append-only correction, and checks that a foreign Creator cannot inspect the binding. The test exercises existing sign-in and the natural Studio and Admiralty routes.

SQLite migrations ran on an empty database and against a pre-Watchglass database with a sentinel account. Both runs applied all 80 migrations and passed SQLite foreign-key checks. The baseline has unrelated historical schema differences. The new Watchglass tables were present in both rehearsals. MySQL Prisma schema validation passed. MySQL deployment remains untested.

## Integration and qualification

Deploy the matching schema migration before enabling `WATCHGLASS_FOUNDATION_ENABLED`. It defaults to disabled. The synthetic fixture seeder belongs to owned test databases only. Any loaded historical schema, package identity, or binding that cannot be verified remains unavailable.

The phase demonstrates persisted, synthetic evidence. It grants no field recognition or automatic progression authority. Production capture adapters, inference models, and certification are later phases. Hosted ordinary Sounding Line V3, merge and landed smoke are recorded by their exact protected checks and the workspace lifecycle manager.

## Local qualification results

- Production build and TypeScript validation passed, with existing Turbopack tracing warnings outside Watchglass.
- Focused Watchglass, room perception, Drydock and progression coverage passed 123 tests.
- Chromium desktop and WebKit mobile exercised the real Studio and Admiralty journeys using synthetic accounts. The visual reviewer inspected the settled application captures before source. [Independent review and evidence manifest](../../Testing/Product_Experience/evidence/watchglass-polish-the-lens/review.json)
- All 20 Homeport checks passed after registering both Watchglass destinations and their capability-gated paths in the existing source and screen inventories.
