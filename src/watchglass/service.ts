import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  bindingSchema,
  buildInputSchema,
  compatibility,
  identifier,
  receiptSchema,
  waypointDefinitionSchema,
} from "./contracts";
import { validateCompletionBinding } from "./completion";
import { evaluateFixture, projectReceipt, watchglassFoundationEnabled } from "./foundation";
import {
  canonicalDigest,
  identifyBuild,
  packageManifestSchema,
  packageDigest,
  signatureSchema,
  verifyFixtureSignature,
} from "./package-identity";
import { mayCreateFixture, waypointAccess, type WatchglassActor } from "./access";

const libraryFields = {
  id: true,
  name: true,
  versions: {
    orderBy: { version: "desc" as const },
    take: 25,
    select: {
      id: true,
      version: true,
      type: true,
      digest: true,
      definition: true,
      packages: { orderBy: { id: "asc" as const }, take: 20, select: { id: true, state: true, compatibility: true } },
    },
  },
} satisfies Prisma.WatchglassWaypointSelect;

export async function listWatchglassLibrary(actor: WatchglassActor) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace) return [];
  const rows = await db.watchglassWaypoint.findMany({
    where: { ...waypointAccess(actor), archivedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 50,
    select: libraryFields,
  });
  return rows.map(({ id, name, versions }) => ({
    id,
    name,
    versions: versions.map(({ definition, digest, packages, ...record }) => {
      const parsed = waypointDefinitionSchema.safeParse(definition);
      const readable = parsed.success && parsed.data.type === record.type && canonicalDigest(definition) === digest;
      return {
        ...record,
        readable,
        packages: readable
          ? packages.map((entry) => ({
              id: entry.id,
              state: packageState.safeParse(entry.state).data ?? "UNAVAILABLE",
              compatibility: compatibility.safeParse(entry.compatibility).data ?? "UNKNOWN",
            }))
          : [],
      };
    }),
  }));
}

const packageState = z.enum(["FIXTURE_ONLY", "AVAILABLE", "SUSPENDED", "REVOKED", "UNAVAILABLE"]);

function chronicleScope(actor: WatchglassActor): Prisma.ChronicleWhereInput {
  const chronicleGrants = actor.roles.flatMap((role) =>
    !role.revokedAt && role.role === "CREATOR" && ["CHRONICLE", "TALE"].includes(role.scopeType) && role.scopeId
      ? [role.scopeId]
      : [],
  );
  return { OR: [{ creatorAccountId: actor.accountId }, { id: { in: chronicleGrants } }] };
}

export async function inspectWatchglassBinding(actor: WatchglassActor, bindingId: string, chronicleId: string) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace || !identifier.safeParse(bindingId).success)
    return null;
  const row = await db.watchglassBinding.findFirst({
    where: {
      id: bindingId,
      chronicleId,
      chronicle: chronicleScope(actor),
      package: { version: { waypoint: waypointAccess(actor) } },
    },
    select: {
      id: true,
      checkpointId: true,
      document: true,
      package: {
        select: {
          id: true,
          digest: true,
          state: true,
          compatibility: true,
          manifest: true,
          signature: true,
          version: { select: { id: true, version: true, definition: true, digest: true } },
        },
      },
    },
  });
  if (!row) return null;
  const parsed = bindingSchema.safeParse(row.document);
  const manifest = packageManifestSchema.safeParse(row.package.manifest);
  const signature = signatureSchema.safeParse(row.package.signature);
  const definition = waypointDefinitionSchema.safeParse(row.package.version.definition);
  if (
    !parsed.success ||
    !manifest.success ||
    !signature.success ||
    !definition.success ||
    packageDigest(manifest.data) !== row.package.digest ||
    (row.package.state === "FIXTURE_ONLY" &&
      !verifyFixtureSignature(Buffer.from(row.package.digest, "hex"), signature.data)) ||
    canonicalDigest(definition.data) !== row.package.version.digest ||
    manifest.data.waypointVersionId !== row.package.version.id
  )
    return { state: "UNAVAILABLE" as const };
  const build = await db.watchglassBuild.findUnique({
    where: {
      versionId_inputDigest: { versionId: row.package.version.id, inputDigest: manifest.data.buildInputDigest },
    },
    select: { input: true, state: true },
  });
  const buildInput = buildInputSchema.safeParse(build?.input);
  if (
    !buildInput.success ||
    build?.state !== "COMPLETE" ||
    identifyBuild(buildInput.data) !== manifest.data.buildInputDigest
  )
    return { state: "UNAVAILABLE" as const };
  const pinnedProvider = buildInput.data.providerRequirements.find(
    (provider) => provider.id === parsed.data.provider.id,
  );
  if (!pinnedProvider) return { state: "UNAVAILABLE" as const };
  const pin = {
    bindingId: row.id,
    waypointVersionId: parsed.data.waypointVersionId,
    waypointVersion: parsed.data.waypointVersion,
    package: parsed.data.package,
    provider: parsed.data.provider,
  };
  const state = validateCompletionBinding(
    pin,
    parsed.data.fallback,
    {
      binding: row.document,
      waypointVersionId: row.package.version.id,
      waypointVersion: row.package.version.version,
      package: { id: row.package.id, sha256: row.package.digest },
      provider: pinnedProvider,
      compatibility: compatibility.safeParse(row.package.compatibility).data ?? "UNKNOWN",
      providerState:
        row.package.state === "FIXTURE_ONLY" && parsed.data.provider.id === "watchglass-fixture-v1"
          ? "FIXTURE_ONLY"
          : "NOT_CONFIGURED",
    },
    { chronicleId, checkpointId: row.checkpointId },
  );
  return {
    state,
    waypointVersion: pin.waypointVersion,
    packageDigest: pin.package.sha256,
    fallback: parsed.data.fallback,
  };
}

export async function readFoundationHealth() {
  if (!watchglassFoundationEnabled()) return { state: "DISABLED" as const, fixtures: null };
  try {
    const fixtures = await db.watchglassPackage.count({ where: { state: "FIXTURE_ONLY" } });
    return { state: "FOUNDATION_READY" as const, fixtures };
  } catch {
    return { state: "SCHEMA_UNAVAILABLE" as const, fixtures: null };
  }
}

/** Internal validation fixture. The caller supplies an existing authenticated Creator and Chronicle. */
export async function recordFixtureAttempt(
  actor: WatchglassActor,
  bindingId: string,
  result: unknown,
  now: Date,
  client: Pick<typeof db, "$transaction"> = db,
) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace) throw new Error("WATCHGLASS_DISABLED_OR_FORBIDDEN");
  const id = identifier.parse(bindingId);
  return client.$transaction(async (tx) => {
    const bindingRow = await tx.watchglassBinding.findFirst({
      where: {
        id,
        package: {
          state: "FIXTURE_ONLY",
          compatibility: "COMPATIBLE",
          version: { waypoint: { ownerAccountId: actor.accountId, archivedAt: null } },
        },
        chronicle: { creatorAccountId: actor.accountId },
      },
      select: {
        id: true,
        chronicleId: true,
        checkpointId: true,
        versionId: true,
        packageId: true,
        packageDigest: true,
        document: true,
        package: { select: { version: { select: { version: true } } } },
      },
    });
    if (!bindingRow || !mayCreateFixture(actor, actor.accountId)) throw new Error("WATCHGLASS_BINDING_NOT_AVAILABLE");
    const binding = bindingSchema.parse(bindingRow.document);
    if (
      binding.id !== bindingRow.id ||
      binding.chronicleId !== bindingRow.chronicleId ||
      binding.checkpointId !== bindingRow.checkpointId ||
      binding.waypointVersionId !== bindingRow.versionId ||
      binding.waypointVersion !== bindingRow.package.version.version ||
      binding.package.id !== bindingRow.packageId ||
      binding.package.sha256 !== bindingRow.packageDigest ||
      binding.provider.id !== "watchglass-fixture-v1" ||
      binding.runtimeMode !== "DEVELOPMENT_MOCK"
    )
      throw new Error("WATCHGLASS_BINDING_INVALID");
    const startedAt = now.toISOString();
    const deadlineAt = new Date(now.getTime() + 30_000).toISOString();
    const attempt = {
      schemaVersion: 1,
      id: randomUUID(),
      bindingId: id,
      waypointVersionId: binding.waypointVersionId,
      packageSha256: binding.package.sha256,
      startedAt,
      deadlineAt,
      source: "FIXTURE",
      runtimeMode: "DEVELOPMENT_MOCK",
    } as const;
    const receipt = evaluateFixture(attempt, result, { id: randomUUID(), createdAt: startedAt });
    await tx.watchglassAttempt.create({
      data: {
        id: attempt.id,
        bindingId: id,
        actorAccountId: actor.accountId,
        startedAt: now,
        deadlineAt: new Date(deadlineAt),
        document: attempt,
      },
    });
    await tx.watchglassReceipt.create({
      data: {
        id: receipt.id,
        attemptId: attempt.id,
        sequence: 1,
        outcome: receipt.outcome,
        createdAt: new Date(receipt.createdAt),
        document: receipt,
      },
    });
    return projectReceipt(receipt);
  });
}

export async function appendFixtureCorrection(actor: WatchglassActor, previousId: string, result: unknown, now: Date) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace) throw new Error("WATCHGLASS_DISABLED_OR_FORBIDDEN");
  return db.$transaction(async (tx) => {
    const previous = await tx.watchglassReceipt.findFirst({
      where: { id: identifier.parse(previousId), attempt: { actorAccountId: actor.accountId } },
      select: {
        attemptId: true,
        sequence: true,
        document: true,
        createdAt: true,
        attempt: { select: { document: true } },
      },
    });
    if (!previous || now < previous.createdAt) throw new Error("WATCHGLASS_RECEIPT_UNAVAILABLE");
    const original = receiptSchema.parse(previous.document);
    const generated = evaluateFixture(previous.attempt.document, result, {
      id: randomUUID(),
      createdAt: original.createdAt,
    });
    const correction = receiptSchema.parse({
      ...generated,
      createdAt: now.toISOString(),
      correctionOfReceiptId: original.id,
      traceDigest: canonicalDigest({ generated, previousId: original.id, correctedAt: now.toISOString() }),
    });
    await tx.watchglassReceipt.create({
      data: {
        id: correction.id,
        attemptId: previous.attemptId,
        sequence: previous.sequence + 1,
        correctionOfReceiptId: original.id,
        outcome: correction.outcome,
        createdAt: now,
        document: correction,
      },
    });
    return projectReceipt(correction);
  });
}

export async function listWatchglassBindings(actor: WatchglassActor) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace) return [];
  return db.watchglassBinding.findMany({
    where: {
      chronicle: chronicleScope(actor),
      package: { version: { waypoint: { ...waypointAccess(actor), archivedAt: null } } },
    },
    orderBy: { id: "asc" },
    take: 50,
    select: {
      id: true,
      chronicleId: true,
      chronicle: { select: { title: true } },
      package: { select: { version: { select: { version: true, waypoint: { select: { name: true } } } } } },
    },
  });
}

export async function appendWatchglassVersion(
  actor: WatchglassActor,
  waypointId: string,
  expectedLatest: number,
  definitionInput: unknown,
) {
  if (!watchglassFoundationEnabled() || !actor.creatorWorkspace) throw new Error("WATCHGLASS_DISABLED_OR_FORBIDDEN");
  const id = identifier.parse(waypointId);
  const latest = z.number().int().min(0).max(2_147_483_646).parse(expectedLatest);
  const definition = waypointDefinitionSchema.parse(definitionInput);
  const digest = canonicalDigest(definition);
  return db.$transaction(async (tx) => {
    const waypoint = await tx.watchglassWaypoint.findFirst({
      where: { id, ownerAccountId: actor.accountId, archivedAt: null },
      select: {
        versions: { orderBy: { version: "desc" }, take: 1, select: { id: true, version: true, digest: true } },
      },
    });
    if (!waypoint) throw new Error("WATCHGLASS_WAYPOINT_UNAVAILABLE");
    const current = waypoint.versions[0];
    if (current?.version === latest + 1 && current.digest === digest) return current;
    if ((current?.version ?? 0) !== latest) throw new Error("WATCHGLASS_VERSION_CONFLICT");
    return tx.watchglassWaypointVersion.create({
      data: { waypointId: id, version: latest + 1, type: definition.type, definition, digest },
      select: { id: true, version: true, digest: true },
    });
  });
}
