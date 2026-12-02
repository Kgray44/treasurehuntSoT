import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { buildInputSchema, digest, identifier, schemaVersion } from "./contracts";

export function sha256(bytes: Uint8Array | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

function compare(a: string, b: string) {
  return a < b ? -1 : a === b ? 0 : 1;
}

function canonicalJson(value: unknown): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + Array.from(value, canonicalJson).join(",") + "]";
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const record = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(record)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonicalJson(record[key]))
        .join(",") +
      "}"
    );
  }
  throw new Error("WATCHGLASS_NON_CANONICAL_VALUE");
}

export function canonicalDigest(value: unknown) {
  return sha256(canonicalJson(value));
}

export function identifyBuild(input: unknown) {
  const parsed = buildInputSchema.parse(input);
  const byId = <T extends { id: string }>(entries: T[]) => [...entries].sort((a, b) => compare(a.id, b.id));
  return canonicalDigest({
    ...parsed,
    environmentProfiles: byId(parsed.environmentProfiles),
    reliabilityProfiles: byId(parsed.reliabilityProfiles),
    evidence: byId(parsed.evidence),
    regionPolicy: byId(parsed.regionPolicy),
    providerRequirements: byId(parsed.providerRequirements),
    strategyGraph: parsed.strategyGraph.map((node) => ({ ...node, requires: [...node.requires].sort() })),
  });
}

const allowedFormat = {
  RULES_JSON: ".json",
  MODEL_ONNX: ".onnx",
  DESCRIPTORS: ".bin",
  GEOMETRY_JSON: ".json",
  REGION_MASK: ".png",
} as const;
const maxArtifactBytes = 32 * 1024 ** 2;
const maxPackageBytes = 128 * 1024 ** 2;
const packageArtifactSchema = z
  .strictObject({
    path: z
      .string()
      .max(256)
      .regex(/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.[a-z0-9]+$/),
    format: z.enum(["RULES_JSON", "MODEL_ONNX", "DESCRIPTORS", "GEOMETRY_JSON", "REGION_MASK"]),
    byteLength: z.number().int().min(1).max(maxArtifactBytes),
    sha256: digest,
  })
  .refine(
    (artifact) => artifact.path.endsWith(allowedFormat[artifact.format]),
    "Artifact format and suffix must agree",
  );

export const packageManifestSchema = z
  .strictObject({
    schemaVersion,
    waypointVersionId: identifier,
    buildInputDigest: digest,
    minimumReaderVersion: z.number().int().positive().safe(),
    artifacts: z.array(packageArtifactSchema).min(1).max(128),
  })
  .refine(({ artifacts }) => {
    const size = artifacts.reduce((sum, artifact) => sum + artifact.byteLength, 0);
    return (
      size <= maxPackageBytes &&
      artifacts.every((artifact, i) => !i || compare(artifacts[i - 1].path, artifact.path) < 0)
    );
  }, "Artifacts must be unique, bounded and in canonical path order");

export const signatureSchema = z.strictObject({
  keyId: identifier,
  signature: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^[A-Za-z0-9_-]+$/),
});
type Signature = z.infer<typeof signatureSchema>;

export interface PackageSigner {
  sign(data: Uint8Array): Promise<Signature>;
  verify(data: Uint8Array, signature: Signature): Promise<boolean>;
}

export function packageDigest(input: unknown) {
  return canonicalDigest(packageManifestSchema.parse(input));
}

export async function verifyPackage(
  input: unknown,
  rawSignature: unknown,
  artifacts: readonly { path: string; bytes: Uint8Array }[],
  trust: Pick<PackageSigner, "verify">,
  readerVersion = 1,
) {
  const manifest = packageManifestSchema.parse(input);
  const signature = signatureSchema.parse(rawSignature);
  if (!Number.isSafeInteger(readerVersion) || readerVersion < manifest.minimumReaderVersion)
    throw new Error("WATCHGLASS_PACKAGE_READER_INCOMPATIBLE");
  const identity = packageDigest(manifest);
  if (!(await trust.verify(Buffer.from(identity, "hex"), signature)))
    throw new Error("WATCHGLASS_PACKAGE_SIGNATURE_UNTRUSTED");
  if (
    artifacts.length !== manifest.artifacts.length ||
    manifest.artifacts.some((item, index) => {
      const data = artifacts[index];
      return data.path !== item.path || data.bytes.byteLength !== item.byteLength || sha256(data.bytes) !== item.sha256;
    })
  )
    throw new Error("WATCHGLASS_PACKAGE_INTEGRITY_ERROR");
  return identity;
}
/** This key is intentionally public and conveys only synthetic fixture provenance. */
const fixtureKey = createPublicKey({
  key: Buffer.from("302a300506032b6570032100d04ab232742bb4ab3a1368bd4615e4e6d0224ab71a016baf8520a332c9778737", "hex"),
  format: "der",
  type: "spki",
});
export const fixtureKeyId = "watchglass-nonproduction-fixture";
export function verifyFixtureSignature(data: Uint8Array, signature: Signature) {
  return (
    signature.keyId === fixtureKeyId && verify(null, data, fixtureKey, Buffer.from(signature.signature, "base64url"))
  );
}
