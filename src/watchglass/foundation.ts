import {
  attemptSchema,
  fixtureResultSchema,
  identifier,
  receiptSchema,
  timestamp,
  type VisionReceipt,
} from "./contracts";
import { canonicalDigest } from "./package-identity";
import { classifyCapturePolicy } from "./privacy";

export function evaluateFixture(input: unknown, rawResult: unknown, receipt: { id: string; createdAt: string }) {
  const attempt = attemptSchema.parse(input);
  const privacy = classifyCapturePolicy({
    schemaVersion: 1,
    source: attempt.source,
    boundary: "FIXTURE",
    purpose: "SYNTHETIC_TEST",
    consent: "SYNTHETIC",
    retention: "METADATA_ONLY",
    foreground: false,
  });
  if (!privacy.allowed) throw new Error("WATCHGLASS_CAPTURE_POLICY_DENIED");
  const result = fixtureResultSchema.parse(rawResult);
  const id = identifier.parse(receipt.id);
  const createdAt = timestamp.parse(receipt.createdAt);
  const time = Date.parse(createdAt);
  if (time < Date.parse(attempt.startedAt)) throw new Error("WATCHGLASS_FIXTURE_TIME_INVALID");
  const outcome = time >= Date.parse(attempt.deadlineAt) ? "STALE_OR_WRONG_CONTEXT" : result.outcome;
  return receiptSchema.parse({
    schemaVersion: 1,
    id,
    attemptId: attempt.id,
    waypointVersionId: attempt.waypointVersionId,
    packageSha256: attempt.packageSha256,
    source: "FIXTURE",
    progressionEligibility: false,
    createdAt,
    outcome,
    gates: result.gates,
    traceDigest: canonicalDigest({ attempt, result, outcome, createdAt }),
  });
}

export function projectReceipt(input: VisionReceipt) {
  const receipt = receiptSchema.parse(input);
  return {
    id: receipt.id,
    outcome: receipt.outcome,
    source: receipt.source,
    progressionEligibility: receipt.progressionEligibility,
    createdAt: receipt.createdAt,
  };
}

export function watchglassFoundationEnabled() {
  const explicitlyConfigured = process.env.WATCHGLASS_FOUNDATION_ENABLED;
  if (explicitlyConfigured !== undefined) return explicitlyConfigured === "true";
  // The existing isolated Sounding Line runtime can exercise fixtures while deployment defaults to disabled.
  return (
    process.env.SOUNDING_LINE_TASK_OWNED_HTTP === "1" &&
    process.env.FOREVER_VALIDATION_ISOLATION === "1" &&
    /^[a-f0-9]{64}$/.test(process.env.FOREVER_VALIDATION_NONCE_HASH ?? "") &&
    /^file:.*[\\/]validation-isolated-[^\\/]+\.db$/i.test(process.env.DATABASE_URL ?? "")
  );
}
