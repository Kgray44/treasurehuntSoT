import { createPrivateKey, sign } from "node:crypto";
import { db } from "@/lib/db";
import { bindingSchema, buildInputSchema, evidenceSetSchema, waypointDefinitionSchema } from "./contracts";
import {
  canonicalDigest,
  fixtureKeyId,
  identifyBuild,
  packageDigest,
  sha256,
  verifyPackage,
  verifyFixtureSignature,
  type PackageSigner,
} from "./package-identity";
import { mayCreateFixture, type WatchglassActor } from "./access";
import { watchglassFoundationEnabled } from "./foundation";

const fixtureBytes = Buffer.from('{"fixture":true}');
const fixtureProvider = { id: "watchglass-fixture-v1", version: "1.0.0", modelDigest: sha256(fixtureBytes) };
const environment = { id: "watchglass-synthetic", version: 1 };
const strategies = [{ id: "fixture", family: "GLOBAL_RETRIEVAL", version: 1, gate: "REQUIRED", requires: [] }] as const;
const fixtureArtifact = {
  path: "fixture.json",
  format: "RULES_JSON",
  byteLength: fixtureBytes.length,
  sha256: sha256(fixtureBytes),
};

const syntheticKeySeed = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, 17)]);
const privateKey = createPrivateKey({ key: syntheticKeySeed, format: "der", type: "pkcs8" });

const fixtureSigner: PackageSigner = {
  sign: async (data) => ({ keyId: fixtureKeyId, signature: sign(null, data, privateKey).toString("base64url") }),
  verify: async (data, signature) => verifyFixtureSignature(data, signature),
};

export async function seedVisionFixture(
  actor: WatchglassActor,
  subject: { waypointId: string; chronicleId: string; checkpointId: string },
  now: Date,
) {
  if (
    !watchglassFoundationEnabled() ||
    (process.env.NODE_ENV === "production" && process.env.FOREVER_VALIDATION_ISOLATION !== "1") ||
    !mayCreateFixture(actor, actor.accountId) ||
    !subject.waypointId.startsWith("watchglass-fixture-")
  )
    throw new Error("WATCHGLASS_FIXTURE_FORBIDDEN");
  const { waypointId, chronicleId, checkpointId } = subject;
  const versionId = waypointId + "-v1";
  const packageId = waypointId + "-pkg";
  const bindingId = waypointId + "-binding";
  const evidence = {
    id: waypointId + "-source",
    sha256: sha256(fixtureBytes),
    role: "TARGET_CANONICAL",
    partition: "BUILD",
    recordingId: waypointId + "-recording",
    source: "FIXTURE",
  };
  const definition = waypointDefinitionSchema.parse({
    schemaVersion: 1,
    type: "AREA_ARRIVAL",
    strategies,
    environments: [environment],
    reliabilityProfiles: [{ id: "broad", policy: "BROAD" }],
    regions: [],
    spatialPolicy: { frame: "REFERENCE_RELATIVE" },
    components: [],
  });
  const { type, reliabilityProfiles, spatialPolicy } = definition;
  const input = buildInputSchema.parse({
    schemaVersion: 1,
    waypointVersionId: versionId,
    waypointType: type,
    environmentProfiles: [environment],
    reliabilityProfiles,
    spatialPolicy,
    evidence: [evidence],
    regionPolicy: [],
    strategyGraph: strategies,
    providerRequirements: [fixtureProvider],
    calibrationPolicy: { datasetId: "fixture-calibration" },
    lockedTestPolicy: { datasetId: "fixture-locked" },
    privacyPolicy: { consent: "SYNTHETIC", retention: "METADATA_ONLY" },
    compatibilityPolicy: { minimumReaderVersion: 1 },
    deterministicSeed: "watchglass-fixture",
    determinism: "BIT_REPRODUCIBLE",
  });
  const buildInputDigest = identifyBuild(input);
  const manifest = {
    schemaVersion: 1,
    waypointVersionId: versionId,
    buildInputDigest,
    minimumReaderVersion: 1,
    artifacts: [fixtureArtifact],
  };
  const packageSha256 = packageDigest(manifest);
  const signature = await fixtureSigner.sign(Buffer.from(packageSha256, "hex"));
  await verifyPackage(manifest, signature, [{ path: fixtureArtifact.path, bytes: fixtureBytes }], fixtureSigner);
  const dataset = evidenceSetSchema.parse({
    schemaVersion: 1,
    id: waypointId + "-set",
    ownerAccountId: actor.accountId,
    revision: 1,
    assets: [
      {
        reference: evidence,
        ownerAccountId: actor.accountId,
        environment,
        capturedAt: now.toISOString(),
        byteLength: fixtureBytes.length,
        width: 1,
        height: 1,
        frameDurationMs: 0,
        consent: "SYNTHETIC",
        retention: "METADATA_ONLY",
        integrity: "VERIFIED",
      },
    ],
  });
  const binding = bindingSchema.parse({
    schemaVersion: 1,
    id: bindingId,
    chronicleId,
    checkpointId,
    waypointVersionId: versionId,
    waypointVersion: 1,
    package: { id: packageId, sha256: packageSha256 },
    provider: fixtureProvider,
    environment,
    runtimeMode: "DEVELOPMENT_MOCK",
    fallback: "captainManual",
    retention: "METADATA_ONLY",
  });

  await db.$transaction(async (tx) => {
    const block = await tx.storyBlock.findFirst({
      where: {
        id: checkpointId,
        chapter: { draft: { taleId: chronicleId, tale: { creatorAccountId: actor.accountId } } },
      },
      select: { id: true },
    });
    if (!block) throw new Error("WATCHGLASS_FIXTURE_CHECKPOINT_UNAVAILABLE");
    const prior = await tx.watchglassBinding.findFirst({
      where: {
        id: bindingId,
        chronicleId,
        checkpointId,
        packageDigest: packageSha256,
        package: { version: { waypoint: { ownerAccountId: actor.accountId } } },
      },
      select: { id: true },
    });
    if (prior) return;
    await tx.watchglassWaypoint.create({
      data: {
        id: waypointId,
        ownerAccountId: actor.accountId,
        name: "Synthetic harbor approach",
        versions: { create: { id: versionId, version: 1, type, definition, digest: canonicalDigest(definition) } },
      },
    });
    await tx.watchglassEvidenceSet.create({
      data: {
        id: dataset.id,
        versionId,
        revision: 1,
        digest: canonicalDigest(dataset),
        document: dataset,
      },
    });
    await tx.watchglassBuild.create({ data: { versionId, inputDigest: buildInputDigest, input, state: "COMPLETE" } });
    await tx.watchglassPackage.create({
      data: {
        id: packageId,
        versionId,
        digest: packageSha256,
        inputDigest: buildInputDigest,
        manifest,
        signature,
        state: "FIXTURE_ONLY",
        compatibility: "COMPATIBLE",
      },
    });
    await tx.watchglassBinding.create({
      data: {
        id: bindingId,
        versionId,
        chronicleId,
        checkpointId,
        packageId,
        packageDigest: packageSha256,
        document: binding,
      },
    });
  });
  return bindingId;
}
