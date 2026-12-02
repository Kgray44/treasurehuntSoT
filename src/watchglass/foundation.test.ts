import { describe, expect, it } from "vitest";
import { canonicalDigest, identifyBuild, verifyPackage, type PackageSigner } from "./package-identity";
import { buildInputSchema, receiptSchema } from "./contracts";
import { evaluateFixture, projectReceipt } from "./foundation";

const digest = "a".repeat(64);
const evidence = {
  id: "reference-1",
  sha256: digest,
  role: "TARGET_CANONICAL",
  partition: "BUILD",
  recordingId: "recording-1",
  source: "FIXTURE",
};
const build = {
  schemaVersion: 1,
  waypointVersionId: "waypoint-v1",
  waypointType: "EXACT_LANDMARK",
  environmentProfiles: [{ id: "fixture-env", version: 1 }],
  reliabilityProfiles: [{ id: "balanced", policy: "BALANCED" }],
  evidence: [evidence],
  spatialPolicy: { frame: "REFERENCE_RELATIVE" },
  regionPolicy: [],
  strategyGraph: [{ id: "scene", family: "GLOBAL_RETRIEVAL", version: 1, gate: "SUPPORTING", requires: [] }],
  providerRequirements: [{ id: "fixture", version: "1.0.0", modelDigest: digest }],
  calibrationPolicy: { datasetId: "calibration" },
  lockedTestPolicy: { datasetId: "locked" },
  privacyPolicy: { consent: "SYNTHETIC", retention: "METADATA_ONLY" },
  compatibilityPolicy: { minimumReaderVersion: 1 },
  deterministicSeed: "fixture-seed",
  determinism: "BIT_REPRODUCIBLE",
};

import { classifyCapturePolicy } from "./privacy";

describe("Watchglass foundational contracts", () => {
  it("allows bounded consent with transient player pixels and rejects ambient and retained capture", () => {
    const player = {
      schemaVersion: 1,
      source: "BROWSER_CAMERA",
      purpose: "PLAYER_VERIFICATION",
      boundary: "APPROVED_CAMERA",
      consent: "CAMERA_APPROVED",
      retention: "TRANSIENT",
      foreground: true,
    };
    expect(classifyCapturePolicy(player)).toMatchObject({ allowed: true, dataClass: "TRANSIENT_PLAYER_PIXELS" });
    expect(classifyCapturePolicy({ ...player, retention: "PROTECTED_CREATOR_MEDIA" }).allowed).toBe(false);
    expect(classifyCapturePolicy({ ...player, foreground: false }).allowed).toBe(false);
    expect(classifyCapturePolicy({ ...player, source: "GAME_WINDOW", boundary: "FULL_DESKTOP" }).allowed).toBe(false);
    expect(classifyCapturePolicy({ ...player, consent: "NOT_GRANTED" }).allowed).toBe(false);
  });
  it("rejects unknown fields, historical unrecognized schemas and locked evidence leakage", () => {
    expect(buildInputSchema.safeParse(build).success).toBe(true);
    expect(buildInputSchema.safeParse({ ...build, localPath: "private.txt" }).success).toBe(false);
    expect(buildInputSchema.safeParse({ ...build, schemaVersion: 0 }).success).toBe(false);
    const locked = { ...evidence, id: "lock", role: "LOCKED_POSITIVE", partition: "LOCKED" };
    expect(buildInputSchema.safeParse({ ...build, evidence: [evidence, locked] }).success).toBe(false);
  });

  it("normalizes sets and object keys while preserving declared strategy order and version identity", () => {
    const alternate = { ...evidence, id: "reference-2", sha256: "b".repeat(64) };
    expect(identifyBuild({ ...build, evidence: [evidence, alternate] })).toBe(
      identifyBuild({ ...build, evidence: [alternate, evidence] }),
    );
    expect(identifyBuild(build)).not.toBe(identifyBuild({ ...build, waypointVersionId: "waypoint-v2" }));
    expect(canonicalDigest({ a: 1, b: 2 })).toBe(canonicalDigest({ b: 2, a: 1 }));
    expect(canonicalDigest(["a", "b"])).not.toBe(canonicalDigest(["b", "a"]));
  });

  it("fails closed when artifacts, order, or trust do not match the signed manifest", async () => {
    const bytes = Buffer.from("fixture");
    const { sha256, packageDigest } = await import("./package-identity");
    const manifest = {
      schemaVersion: 1,
      waypointVersionId: build.waypointVersionId,
      buildInputDigest: identifyBuild(build),
      minimumReaderVersion: 1,
      artifacts: [{ path: "fixture.json", format: "RULES_JSON", byteLength: bytes.length, sha256: sha256(bytes) }],
    };
    const identity = packageDigest(manifest);
    const signer: PackageSigner = {
      sign: async (data) => ({ keyId: "trusted", signature: sha256(data) }),
      verify: async (data, signature) => signature.keyId === "trusted" && signature.signature === sha256(data),
    };
    const signature = await signer.sign(Buffer.from(identity, "hex"));
    expect(await verifyPackage(manifest, signature, [{ path: "fixture.json", bytes }], signer)).toBe(identity);
    await expect(
      verifyPackage(manifest, signature, [{ path: "fixture.json", bytes: Buffer.from("changed") }], signer),
    ).rejects.toThrow();
    await expect(
      verifyPackage(manifest, { ...signature, keyId: "unknown" }, [{ path: "fixture.json", bytes }], signer),
    ).rejects.toThrow();
    expect(() =>
      packageDigest({ ...manifest, artifacts: [{ ...manifest.artifacts[0], path: "../fixture.json" }] }),
    ).toThrow();
  });

  it("produces an explicitly synthetic receipt without eligibility and projects only safe facts", () => {
    const now = "2026-12-02T05:00:00.000Z";
    const result = evaluateFixture(
      {
        id: "attempt-1",
        bindingId: "binding-1",
        waypointVersionId: "waypoint-v1",
        packageSha256: digest,
        startedAt: now,
        deadlineAt: "2026-12-02T05:00:30.000Z",
        source: "FIXTURE",
        runtimeMode: "DEVELOPMENT_MOCK",
        schemaVersion: 1,
      },
      { schemaVersion: 1, outcome: "CONFIRMED", gates: [{ id: "fixture", kind: "REQUIRED", state: "PASS" }] },
      { id: "receipt-1", createdAt: now },
    );
    expect(receiptSchema.parse(result).progressionEligibility).toBe(false);
    expect(projectReceipt(result)).toEqual({
      id: "receipt-1",
      outcome: "CONFIRMED",
      source: "FIXTURE",
      progressionEligibility: false,
      createdAt: now,
    });
    expect(receiptSchema.safeParse({ ...result, progressionEligibility: true }).success).toBe(false);
  });
});
