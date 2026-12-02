import { z } from "zod";
import {
  buildInputSchema,
  captureMetadataSchema,
  captureSource,
  compatibility,
  digest,
  evidenceRole,
  exactVersion,
  identifier,
  providerRef,
  schemaVersion,
  strategyFamily,
  timestamp,
  waypointType,
} from "./contracts";

const strategyRuntimeInput = z.strictObject({
  schemaVersion,
  attemptId: identifier,
  environment: exactVersion,
  observation: captureMetadataSchema,
  packageDigest: digest,
  provider: providerRef,
});
const score = z
  .strictObject({
    value: z.number().min(0).max(1),
    meaning: z.enum(["PROVIDER_SCORE", "CALIBRATED_PROBABILITY"]),
    calibration: exactVersion.optional(),
  })
  .refine(
    (score) => (score.meaning === "CALIBRATED_PROBABILITY") === Boolean(score.calibration),
    "Calibrated probabilities require an exact calibration reference",
  );

const measurements = {
  GLOBAL_RETRIEVAL: z.strictObject({ margin: z.number().min(-1).max(1) }),
  LOCAL_FEATURES: z.strictObject({ inliers: z.number().int().nonnegative(), coverage: z.number().min(0).max(1) }),
  PLANAR_GEOMETRY: z.strictObject({
    residualPixels: z.number().nonnegative(),
    poseUncertaintyDegrees: z.number().nonnegative(),
  }),
  SPARSE_3D: z.strictObject({
    reprojectionPixels: z.number().nonnegative(),
    poseUncertainty: z.number().nonnegative(),
    frame: z.enum(["REFERENCE_RELATIVE", "APPROXIMATELY_METRIC", "FIELD_VALIDATED_METRIC"]),
  }),
  OBJECT: z.strictObject({ present: z.boolean(), distinctCount: z.number().int().nonnegative() }),
  INSTANCE_RETRIEVAL: z.strictObject({ candidateMargin: z.number().min(-1).max(1) }),
  SEGMENTATION: z.strictObject({ coverage: z.number().min(0).max(1) }),
  OCR: z.strictObject({ expectedTextMatched: z.boolean(), regionId: identifier }),
  STATE: z.strictObject({ stateMatched: z.boolean(), changed: z.boolean() }),
  TEMPORAL: z.strictObject({
    frameCount: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    matched: z.boolean(),
  }),
  OOD: z.strictObject({ distribution: z.enum(["IN_DISTRIBUTION", "OUT_OF_DISTRIBUTION", "UNKNOWN"]) }),
  CONTEXT_FUSION: z.strictObject({ context: z.enum(["AGREES", "DISAGREES", "UNKNOWN"]), contextRef: identifier }),
} satisfies Record<z.infer<typeof strategyFamily>, z.ZodType>;

export const strategyRegistry = Object.fromEntries(
  strategyFamily.options.map(
    (family) =>
      [
        family,
        {
          family,
          schemaVersion: 1 as const,
          supportedWaypointTypes: waypointType.options.filter(
            (type) => type !== "SEQUENCE" || family === "TEMPORAL" || family === "CONTEXT_FUSION",
          ),
          state: "NOT_CONFIGURED" as const,
          requiredEvidenceRoles: [evidenceRole.enum.TARGET_CANONICAL],
          optionalEvidenceRoles: [evidenceRole.enum.HARD_NEGATIVE, evidenceRole.enum.POSITIVE_VARIATION],
          buildCapabilities: ["DECLARED_EVIDENCE_ONLY"] as const,
          runtimeCapabilities: ["BOUNDED_TYPED_OBSERVATION"] as const,
          buildProvider: null,
          runtimeProvider: null,
          buildInputSchema,
          runtimeInputSchema: strategyRuntimeInput,
          evidenceSchema: z.discriminatedUnion("state", [
            z.strictObject({
              schemaVersion,
              family: z.literal(family),
              state: z.literal("OBSERVED"),
              score,
              measurement: measurements[family],
            }),
            z.strictObject({
              schemaVersion,
              family: z.literal(family),
              state: z.literal("ABSTAINED"),
              reason: z.enum(["INSUFFICIENT_EVIDENCE", "OOD", "INCOMPATIBLE", "UNAVAILABLE"]),
            }),
          ]),
          privacyPolicy: "DERIVED_EVIDENCE_ONLY" as const,
          compatibilityPolicy: "EXACT_PROVIDER_AND_MODEL" as const,
          deterministicPolicy: "DECLARE_BEFORE_BUILD" as const,
        },
      ] as const,
  ),
);

export const providerHealthSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    version: identifier,
    checkedAt: timestamp,
    configuration: z.enum(["DISABLED", "NOT_CONFIGURED", "FIXTURE_ONLY", "CONFIGURED"]),
    health: z.enum(["NOT_CHECKED", "READY", "DEGRADED", "UNAVAILABLE"]),
    compatibility,
  })
  .refine(
    ({ configuration, health }) =>
      health !== "READY" || configuration === "FIXTURE_ONLY" || configuration === "CONFIGURED",
    "An inactive provider cannot report ready",
  );

export interface CaptureSourceAdapter {
  readonly source: z.infer<typeof captureSource>;
  readonly capabilities: Readonly<{ frameLimit: number; byteLimit: number; foregroundOnly: boolean }>;
  health(): Promise<z.infer<typeof providerHealthSchema>>;
  open(options: { signal: AbortSignal; frameLimit: number; byteLimit: number }): Promise<{
    frames: AsyncIterable<{ metadata: z.infer<typeof captureMetadataSchema>; pixels: Uint8Array }>;
    close(): Promise<void>;
  }>;
}
