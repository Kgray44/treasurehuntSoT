import { z } from "zod";

export const schemaVersion = z.literal(1);
export const identifier = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const timestamp = z.string().datetime({ offset: true });
const revision = z.number().int().positive().safe();
export const waypointType = z.enum([
  "AREA_ARRIVAL",
  "EXACT_LANDMARK",
  "VIEWPOINT",
  "PLANAR_SURFACE",
  "OBJECT_INSPECTION",
  "ITEM_HELD",
  "TEXT_SYMBOL_CODE",
  "STATE_VERIFICATION",
  "SEQUENCE",
  "HYBRID",
]);
export const strategyFamily = z.enum([
  "GLOBAL_RETRIEVAL",
  "LOCAL_FEATURES",
  "PLANAR_GEOMETRY",
  "SPARSE_3D",
  "OBJECT",
  "INSTANCE_RETRIEVAL",
  "SEGMENTATION",
  "OCR",
  "STATE",
  "TEMPORAL",
  "OOD",
  "CONTEXT_FUSION",
]);
export const evidenceRole = z.enum([
  "TARGET_CANONICAL",
  "POSITIVE_VARIATION",
  "BORDERLINE_POSITIVE",
  "HARD_NEGATIVE",
  "BACKGROUND_NEGATIVE",
  "LOCKED_POSITIVE",
  "LOCKED_BORDERLINE",
  "LOCKED_HARD_NEGATIVE",
  "COMPATIBILITY_FIXTURE",
  "FIELD_PILOT",
]);
export const captureSource = z.enum(["GAME_WINDOW", "BROWSER_CAMERA", "NATIVE_CAMERA", "CREATOR_IMPORT", "FIXTURE"]);
export const mode = z.enum([
  "DEVELOPMENT_MOCK",
  "SHADOW",
  "CAPTAIN_CONFIRMED",
  "AUTOMATIC",
  "MANUAL_FALLBACK",
  "DISABLED",
]);
export const compatibility = z.enum([
  "COMPATIBLE",
  "COMPATIBLE_WITH_LIMITATIONS",
  "NEEDS_RETEST",
  "INCOMPATIBLE",
  "UNKNOWN",
  "SUSPENDED",
]);
export const outcome = z.enum([
  "CONFIRMED",
  "NOT_AT_TARGET",
  "AMBIGUOUS",
  "INSUFFICIENT_EVIDENCE",
  "STALE_OR_WRONG_CONTEXT",
  "SYSTEM_ERROR",
  "CANCELLED",
]);
export const retention = z.enum([
  "TRANSIENT",
  "METADATA_ONLY",
  "PROTECTED_CREATOR_MEDIA",
  "LOCKED_CORPUS",
  "DERIVED_PACKAGE",
]);
export const gateKind = z.enum(["REQUIRED", "SUPPORTING", "VETO", "ALTERNATIVE", "CONTEXT", "FALLBACK"]);
export const vetoReason = z.enum(["AMBIGUITY", "OOD", "STALE", "REPLAY", "INTEGRITY", "HARD_NEGATIVE"]);
export const certificationState = z.enum([
  "UNCERTIFIED",
  "SHADOW_APPROVED",
  "CAPTAIN_CONFIRMED_APPROVED",
  "AUTOMATIC_CANDIDATE",
  "AUTOMATIC_CERTIFIED",
  "RETEST_REQUIRED",
  "SUSPENDED",
  "REVOKED",
]);
export const waypointState = z.enum([
  "DRAFT",
  "RECORDING",
  "DATA_REVIEW",
  "BUILD_READY",
  "BUILDING",
  "BUILD_FAILED",
  "TESTABLE",
  "SHADOW_APPROVED",
  "CAPTAIN_CONFIRMED_APPROVED",
  "AUTOMATIC_CANDIDATE",
  "AUTOMATIC_CERTIFIED",
  "RETEST_REQUIRED",
  "SUSPENDED",
  "DEPRECATED",
  "ARCHIVED",
]);
export const exactVersion = z.strictObject({ id: identifier, version: revision });
export const providerRef = z.strictObject({ id: identifier, version: identifier, modelDigest: digest });
export const packageRef = z.strictObject({ id: identifier, sha256: digest });
export const policy = z.enum(["BROAD", "BALANCED", "STRICT", "STORY_CRITICAL", "CUSTOM"]);
const consent = z.enum(["SYNTHETIC", "CREATOR_AUTHORIZED", "COLLECTION_DENIED"]);
const partition = z.enum(["BUILD", "CALIBRATION", "LOCKED", "COMPATIBILITY", "FIELD"]);
const allowedPartitions = {
  TARGET_CANONICAL: ["BUILD"],
  POSITIVE_VARIATION: ["BUILD", "CALIBRATION"],
  BORDERLINE_POSITIVE: ["CALIBRATION"],
  HARD_NEGATIVE: ["BUILD", "CALIBRATION"],
  BACKGROUND_NEGATIVE: ["BUILD"],
  LOCKED_POSITIVE: ["LOCKED"],
  LOCKED_BORDERLINE: ["LOCKED"],
  LOCKED_HARD_NEGATIVE: ["LOCKED"],
  COMPATIBILITY_FIXTURE: ["COMPATIBILITY"],
  FIELD_PILOT: ["FIELD"],
} satisfies Record<z.infer<typeof evidenceRole>, string[]>;

export const evidenceReference = z
  .strictObject({
    id: identifier,
    sha256: digest,
    role: evidenceRole,
    partition,
    recordingId: identifier,
    source: captureSource,
  })
  .refine(
    (reference) => allowedPartitions[reference.role].includes(reference.partition),
    "Evidence role does not belong to the partition",
  );

export const captureMetadataSchema = z
  .strictObject({
    schemaVersion,
    source: captureSource,
    sourceInstanceDigest: digest,
    observedAt: timestamp,
    width: z.number().int().min(1).max(16384),
    height: z.number().int().min(1).max(16384),
    pixelFormat: z.enum(["RGBA8", "BGRA8", "YUV420"]),
    sequence: z.number().int().nonnegative().safe(),
    health: z.enum(["HEALTHY", "DEGRADED", "PERMISSION_DENIED", "UNAVAILABLE"]),
    foreground: z.boolean(),
    consent,
    retention,
  })
  .superRefine((value, ctx) => {
    if (value.source === "FIXTURE" && value.consent !== "SYNTHETIC")
      ctx.addIssue({ code: "custom", path: ["consent"], message: "Fixtures require synthetic provenance" });
    if (value.source !== "FIXTURE" && value.consent === "SYNTHETIC")
      ctx.addIssue({ code: "custom", path: ["consent"], message: "Capture requires its actual consent class" });
    if (value.consent === "COLLECTION_DENIED" && value.health === "HEALTHY")
      ctx.addIssue({ code: "custom", path: ["health"], message: "Denied capture cannot report ready" });
  });

const governedAssetSchema = z
  .strictObject({
    reference: evidenceReference,
    ownerAccountId: identifier,
    environment: exactVersion,
    capturedAt: timestamp,
    byteLength: z.number().int().positive().safe(),
    width: z.number().int().min(1).max(16384),
    height: z.number().int().min(1).max(16384),
    frameDurationMs: z.number().int().nonnegative().safe(),
    consent: z.enum(["SYNTHETIC", "CREATOR_AUTHORIZED"]),
    retention: z.enum(["METADATA_ONLY", "PROTECTED_CREATOR_MEDIA", "LOCKED_CORPUS"]),
    protectedMediaRef: identifier.optional(),
    integrity: z.enum(["VERIFIED", "QUARANTINED", "REVOKED"]),
  })
  .refine(
    (asset) =>
      asset.reference.source === "FIXTURE"
        ? asset.consent === "SYNTHETIC" && asset.retention === "METADATA_ONLY" && !asset.protectedMediaRef
        : asset.consent === "CREATOR_AUTHORIZED" &&
          asset.retention !== "METADATA_ONLY" &&
          Boolean(asset.protectedMediaRef),
    "Protected media must have explicit consent and existing storage custody",
  );

function unique<T>(items: readonly T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}

export const evidenceSetSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    ownerAccountId: identifier,
    revision,
    assets: z.array(governedAssetSchema).max(4096),
  })
  .superRefine((value, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", path: ["assets"], message });
    if (
      !unique(value.assets, (asset) => asset.reference.id) ||
      !unique(value.assets, (asset) => asset.reference.sha256)
    )
      fail("Evidence identifiers and content must be unique");
    if (value.assets.some((asset) => asset.ownerAccountId !== value.ownerAccountId))
      fail("Evidence ownership mismatch");
    const sessions = new Map<string, string>();
    for (const { reference } of value.assets) {
      const first = sessions.get(reference.recordingId);
      if (first && first !== reference.partition) fail("Recording cannot span evidence partitions");
      sessions.set(reference.recordingId, reference.partition);
    }
  });

const unit = z.number().min(0).max(1);
const xyz = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const spatialPolicy = z
  .strictObject({
    frame: z.enum(["REFERENCE_RELATIVE", "APPROXIMATELY_METRIC", "FIELD_VALIDATED_METRIC"]),
    position: z.strictObject({ min: xyz, max: xyz }).optional(),
    angularToleranceDegrees: z.number().min(0).max(180).optional(),
  })
  .refine(({ position }) => !position || position.min.every((min, i) => min <= position.max[i]), "Invalid pose bounds");
const region = z
  .strictObject({
    id: identifier,
    role: z.enum(["REQUIRED", "IGNORED"]),
    x: unit,
    y: unit,
    width: unit.positive(),
    height: unit.positive(),
  })
  .refine((region) => region.x + region.width <= 1 && region.y + region.height <= 1, "Region exceeds normalized frame");
const node = z.strictObject({
  id: identifier,
  family: strategyFamily,
  version: revision,
  gate: gateKind,
  requires: z.array(identifier).max(32),
});
const profile = z.strictObject({ id: identifier, policy, calibrationRevision: exactVersion.optional() });
const graph = z
  .array(node)
  .min(1)
  .max(64)
  .superRefine((nodes, ctx) => {
    const defined = new Set<string>();
    for (const [index, node] of nodes.entries()) {
      if (defined.has(node.id) || !unique(node.requires, String) || node.requires.some((ref) => !defined.has(ref))) {
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: "Strategy must have a unique identity and reference earlier gates",
        });
      }
      defined.add(node.id);
    }
  });

export const waypointDefinitionSchema = z
  .strictObject({
    schemaVersion,
    type: waypointType,
    strategies: graph,
    environments: z.array(exactVersion).min(1).max(32),
    reliabilityProfiles: z.array(profile).min(1).max(16),
    regions: z.array(region).max(64),
    spatialPolicy,
    components: z.array(exactVersion).max(32),
  })
  .superRefine((definition, ctx) => {
    if ((definition.type === "SEQUENCE") !== definition.components.length > 0)
      ctx.addIssue({
        code: "custom",
        path: ["components"],
        message: "Only ordered sequences require component waypoint versions",
      });
    const mandatory = definition.strategies.filter(({ gate }) => gate === "REQUIRED");
    if (
      definition.type === "VIEWPOINT" &&
      !mandatory.some(({ family }) => family === "SPARSE_3D" || family === "PLANAR_GEOMETRY")
    )
      ctx.addIssue({ code: "custom", path: ["strategies"], message: "Viewpoint requires a geometry gate" });
    if (
      definition.type === "OBJECT_INSPECTION" &&
      !mandatory.some(({ family }) => family === "OBJECT" || family === "INSTANCE_RETRIEVAL")
    )
      ctx.addIssue({
        code: "custom",
        path: ["strategies"],
        message: "Object inspection requires object or instance evidence",
      });
  });

export const buildInputSchema = z
  .strictObject({
    schemaVersion,
    waypointVersionId: identifier,
    waypointType,
    environmentProfiles: z.array(exactVersion).min(1).max(32),
    reliabilityProfiles: z.array(profile).min(1).max(16),
    evidence: z.array(evidenceReference).min(1).max(4096),
    spatialPolicy,
    regionPolicy: z.array(region).max(64),
    strategyGraph: graph,
    providerRequirements: z.array(providerRef).min(1).max(64),
    calibrationPolicy: z.strictObject({ datasetId: identifier }),
    lockedTestPolicy: z.strictObject({ datasetId: identifier }),
    privacyPolicy: z.strictObject({
      consent: z.enum(["SYNTHETIC", "CREATOR_AUTHORIZED"]),
      retention: z.enum(["METADATA_ONLY", "PROTECTED_CREATOR_MEDIA"]),
    }),
    compatibilityPolicy: z.strictObject({ minimumReaderVersion: revision }),
    deterministicSeed: identifier,
    determinism: z.enum(["BIT_REPRODUCIBLE", "FUNCTIONALLY_DETERMINISTIC", "STATISTICALLY_REPRODUCIBLE"]),
  })
  .superRefine((value, ctx) => {
    const fail = (field: string, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
    if (value.calibrationPolicy.datasetId === value.lockedTestPolicy.datasetId)
      fail("lockedTestPolicy", "Locked evaluation and calibration require separate datasets");
    if (!unique(value.evidence, (item) => item.sha256) || !unique(value.evidence, (item) => item.id))
      fail("evidence", "Build references must have distinct identity and content");
    if (value.evidence.some((item) => item.partition !== "BUILD"))
      fail("evidence", "Build input may only expose its fitting partition");
    if (value.evidence.some((item) => (item.source === "FIXTURE") !== (value.privacyPolicy.consent === "SYNTHETIC")))
      fail("privacyPolicy", "Build inputs must match their declared consent and synthetic provenance");
    if (
      !unique(value.environmentProfiles, (ref) => ref.id) ||
      !unique(value.reliabilityProfiles, (item) => item.id) ||
      !unique(value.regionPolicy, (item) => item.id) ||
      !unique(value.providerRequirements, (item) => item.id)
    )
      fail("providerRequirements", "Set identifiers must be unique within each field");
  });

export const buildRecordSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    waypointVersionId: identifier,
    buildInputDigest: digest,
    state: z.enum(["PENDING", "BUILDING", "FAILED", "COMPLETE"]),
    package: packageRef.optional(),
    failure: z
      .enum(["INVALID_INPUT", "PROVIDER_UNAVAILABLE", "INCOMPATIBLE", "INTEGRITY_ERROR", "CANCELLED"])
      .optional(),
  })
  .refine(
    ({ state, package: output, failure }) =>
      (state === "COMPLETE") === Boolean(output) && (state === "FAILED") === Boolean(failure),
    "Build outcome metadata must match terminal state",
  );

export const certificationSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    revision,
    waypointVersionId: identifier,
    package: packageRef,
    state: certificationState,
    maximumRuntimeMode: mode,
    lockedCorpusDigest: digest,
    fieldEvidenceDigest: digest.optional(),
    operatingEnvelope: z.array(exactVersion).min(1).max(32),
    validFrom: timestamp,
    expiresAt: timestamp,
  })
  .refine(
    (value) =>
      Date.parse(value.validFrom) < Date.parse(value.expiresAt) &&
      (value.maximumRuntimeMode !== "AUTOMATIC" ||
        (value.state === "AUTOMATIC_CERTIFIED" && Boolean(value.fieldEvidenceDigest))),
    "Certification time or mode exceeds its recorded authority",
  );

export const bindingSchema = z.strictObject({
  schemaVersion,
  id: identifier,
  chronicleId: identifier,
  checkpointId: identifier,
  waypointVersionId: identifier,
  waypointVersion: revision,
  package: packageRef,
  provider: providerRef,
  environment: exactVersion,
  runtimeMode: mode,
  fallback: z.enum(["captainManual", "playerConfirmation"]),
  retention: z.literal("METADATA_ONLY"),
});
export const attemptSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    bindingId: identifier,
    waypointVersionId: identifier,
    packageSha256: digest,
    startedAt: timestamp,
    deadlineAt: timestamp,
    source: z.literal("FIXTURE"),
    runtimeMode: z.literal("DEVELOPMENT_MOCK"),
  })
  .refine(({ startedAt, deadlineAt }) => {
    const duration = Date.parse(deadlineAt) - Date.parse(startedAt);
    return duration > 0 && duration <= 120_000;
  }, "Attempt deadline must bound a positive duration");

const gateSummary = z
  .strictObject({
    id: identifier,
    kind: gateKind,
    state: z.enum(["PASS", "FAIL", "UNKNOWN"]),
    veto: vetoReason.optional(),
  })
  .refine((value) => value.veto === undefined || value.kind === "VETO", "Only veto gates carry a veto reason");
export const fixtureResultSchema = z
  .strictObject({
    schemaVersion,
    outcome,
    gates: z.array(gateSummary).max(64),
  })
  .refine(({ gates }) => unique(gates, (gate) => gate.id), "Duplicate gate");
export const receiptSchema = z
  .strictObject({
    schemaVersion,
    id: identifier,
    attemptId: identifier,
    waypointVersionId: identifier,
    packageSha256: digest,
    source: z.literal("FIXTURE"),
    progressionEligibility: z.literal(false),
    createdAt: timestamp,
    outcome,
    gates: z.array(gateSummary).max(64),
    traceDigest: digest,
    correctionOfReceiptId: identifier.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.correctionOfReceiptId === value.id || !unique(value.gates, (gate) => gate.id))
      ctx.addIssue({ code: "custom", path: ["gates"], message: "Invalid receipt history or duplicate gate" });
    if (
      value.outcome === "CONFIRMED" &&
      (!value.gates.some((gate) => gate.kind === "REQUIRED" && gate.state === "PASS") ||
        value.gates.some((gate) => ["REQUIRED", "VETO"].includes(gate.kind) && gate.state !== "PASS"))
    )
      ctx.addIssue({
        code: "custom",
        path: ["outcome"],
        message: "Confirmation requires passing required gates and cleared vetoes",
      });
  });

export type VisionBinding = z.infer<typeof bindingSchema>;
export type VisionReceipt = z.infer<typeof receiptSchema>;
export type VisionAttempt = z.infer<typeof attemptSchema>;
