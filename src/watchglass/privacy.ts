import { z } from "zod";
import { captureSource, retention, schemaVersion } from "./contracts";

export const evidenceDataClass = z.enum([
  "TRANSIENT_PLAYER_PIXELS",
  "PROTECTED_CREATOR_SOURCE",
  "DERIVED_PACKAGE",
  "SANITIZED_RECEIPT",
  "PRIVATE_CONTEXT",
  "PUBLIC_METADATA",
]);

const capturePurpose = z.enum(["PLAYER_VERIFICATION", "CREATOR_REFERENCE", "SYNTHETIC_TEST"]);
const captureBoundary = z.enum(["SELECTED_WINDOW", "APPROVED_CAMERA", "PROTECTED_IMPORT", "FIXTURE"]);

export const capturePolicySchema = z.strictObject({
  schemaVersion,
  source: captureSource,
  purpose: capturePurpose,
  boundary: captureBoundary,
  consent: z.enum(["NOT_GRANTED", "CAMERA_APPROVED", "WINDOW_SELECTED", "IMPORT_APPROVED", "SYNTHETIC"]),
  retention,
  foreground: z.boolean(),
});

const allowedSources = {
  GAME_WINDOW: { boundary: "SELECTED_WINDOW", consent: "WINDOW_SELECTED" },
  BROWSER_CAMERA: { boundary: "APPROVED_CAMERA", consent: "CAMERA_APPROVED" },
  NATIVE_CAMERA: { boundary: "APPROVED_CAMERA", consent: "CAMERA_APPROVED" },
  CREATOR_IMPORT: { boundary: "PROTECTED_IMPORT", consent: "IMPORT_APPROVED" },
  FIXTURE: { boundary: "FIXTURE", consent: "SYNTHETIC" },
} as const;

/** The policy classifies admissible requests. Phase 1 provides no installed physical capture adapters. */
export function classifyCapturePolicy(input: unknown) {
  const parsed = capturePolicySchema.safeParse(input);
  if (!parsed.success) return { allowed: false, reason: "INVALID_CAPTURE_POLICY" } as const;
  const value = parsed.data;
  const expected = allowedSources[value.source];
  if (value.boundary !== expected.boundary || value.consent !== expected.consent)
    return { allowed: false, reason: "BOUNDARY_OR_CONSENT_REQUIRED" } as const;
  if (value.source === "FIXTURE")
    return value.purpose === "SYNTHETIC_TEST" && value.retention === "METADATA_ONLY"
      ? ({ allowed: true, dataClass: evidenceDataClass.enum.SANITIZED_RECEIPT } as const)
      : ({ allowed: false, reason: "SYNTHETIC_CUSTODY_ONLY" } as const);
  if (value.purpose === "SYNTHETIC_TEST" || !value.foreground)
    return { allowed: false, reason: "FOREGROUND_REQUIRED" } as const;
  if (value.purpose === "PLAYER_VERIFICATION")
    return value.source !== "CREATOR_IMPORT" && value.retention === "TRANSIENT"
      ? ({ allowed: true, dataClass: evidenceDataClass.enum.TRANSIENT_PLAYER_PIXELS } as const)
      : ({ allowed: false, reason: "PLAYER_PIXELS_MUST_BE_TRANSIENT" } as const);
  return value.retention === "PROTECTED_CREATOR_MEDIA"
    ? ({ allowed: true, dataClass: evidenceDataClass.enum.PROTECTED_CREATOR_SOURCE } as const)
    : ({ allowed: false, reason: "PROTECTED_CUSTODY_REQUIRED" } as const);
}
