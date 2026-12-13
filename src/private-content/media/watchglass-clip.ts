import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { db } from "@/lib/db";
import type { PrivateProviderRuntime } from "../providers";
import { validatePrivateVideo } from "../media-validation";
import type { RecordingContext } from "@/watchglass/capture-contracts";
import { protectedMediaFailure } from "./contracts";

export async function retainWatchglassClip(input: {
  accountId: string;
  metadata: RecordingContext;
  bytes: Buffer;
  runtime: PrivateProviderRuntime;
  signal?: AbortSignal;
  synthetic: boolean;
}) {
  const { accountId, metadata, bytes, runtime, signal } = input;
  const hash = createHash("sha256").update(bytes).digest("hex");
  const provenance = input.synthetic ? "SYNTHETIC" : "SELF_REPORTED_CLIENT_OBSERVATION";
  const document = { ...metadata, schemaVersion: 1, sha256: hash, provenance };
  const where = { ownerAccountId_clientId: { ownerAccountId: accountId, clientId: metadata.id } };
  const prior = await db.watchglassRecording.findUnique({ where, include: { protectedMedia: true } });
  if (prior) {
    const previous = prior.document as Record<string, unknown>;
    if (
      prior.protectedMedia.withdrawnAt ||
      prior.protectedMedia.archivedAt ||
      prior.protectedMedia.scanState !== "CLEAN" ||
      Object.entries(document).some(([key, value]) => previous[key] !== value)
    )
      throw protectedMediaFailure("PROTECTED_MEDIA_CONFLICT");
    return { id: prior.id, reused: true, provenance };
  }
  validatePrivateVideo(bytes, metadata.mediaType);
  if (!runtime.configuration.PRIVATE_CONTENT_ENABLED) throw protectedMediaFailure("PROTECTED_MEDIA_IMPORT_UNAVAILABLE");
  const health = await Promise.all([runtime.storage.health(), runtime.scanner.health()]);
  if (
    health.some((item) => !item.configured || !item.healthy) ||
    (!input.synthetic && runtime.scanner.name === "synthetic-test-scanner")
  )
    throw protectedMediaFailure("PROTECTED_MEDIA_IMPORT_UNAVAILABLE");
  signal?.throwIfAborted();
  const staged = await runtime.storage.put(
    "objects",
    "watchglass/" + randomUUID() + "/" + hash,
    Readable.from([bytes]),
    { contentLength: bytes.length, expectedSha256: hash, signal },
  );
  let keepObject = false;
  try {
    const result = await runtime.scanner.scan({ object: staged, mediaType: metadata.mediaType, signal });
    if (result.state !== "CLEAN") throw protectedMediaFailure("PROTECTED_MEDIA_SOURCE_NOT_CLEAN");
    signal?.throwIfAborted();
    const saved = await db.$transaction(async (tx) => {
      const object = await tx.privateAssetObject.upsert({
        where: { sha256: hash },
        create: {
          sha256: hash,
          byteLength: staged.byteLength,
          mediaType: metadata.mediaType,
          representation: "video",
          storageKey: staged.key,
          storageProvider: runtime.storage.name,
          scanStatus: "CLEAN",
          finalizedAt: new Date(),
        },
        update: {},
      });
      if (!object.finalizedAt || object.scanStatus !== "CLEAN" || object.mediaType !== metadata.mediaType)
        throw protectedMediaFailure("PROTECTED_MEDIA_SOURCE_NOT_CLEAN");
      await tx.privateContentScan.create({
        data: {
          objectId: object.id,
          provider: result.provider,
          state: result.state,
          safeCode: result.safeCode,
          scannedAt: new Date(),
        },
      });
      const media = await tx.protectedMedia.upsert({
        where: {
          sourcePrivateAssetObjectId_ownerAccountId: {
            sourcePrivateAssetObjectId: object.id,
            ownerAccountId: accountId,
          },
        },
        create: {
          sourcePrivateAssetObjectId: object.id,
          ownerAccountId: accountId,
          mediaKind: "VIDEO",
          declaredMediaType: metadata.mediaType,
          detectedMediaType: metadata.mediaType,
          byteLength: staged.byteLength,
          sha256: hash,
          scanState: "CLEAN",
          accessibilityDescription: "Creator Watchglass evidence recording",
        },
        update: {},
      });
      if (media.withdrawnAt || media.archivedAt || media.scanState !== "CLEAN")
        throw protectedMediaFailure("PROTECTED_MEDIA_NOT_FOUND");
      const recording = await tx.watchglassRecording.create({
        data: { ownerAccountId: accountId, clientId: metadata.id, protectedMediaId: media.id, document },
        select: { id: true },
      });
      await tx.protectedMediaAssociation.create({
        data: {
          protectedMediaId: media.id,
          authority: "SEALED_HOLD",
          subjectKind: "WATCHGLASS_RECORDING",
          subjectOpaqueId: recording.id,
          purpose: "CREATOR_PREVIEW",
          role: "WATCHGLASS_EVIDENCE",
          ownerAccountId: accountId,
          sourceRevision: "watchglass-recording-v1",
        },
      });
      return { recording, usedStaged: object.storageKey === staged.key };
    });
    keepObject = saved.usedStaged;
    return { id: saved.recording.id, reused: false, provenance };
  } finally {
    if (!keepObject) {
      const durable = await db.privateAssetObject.findUnique({ where: { sha256: hash }, select: { storageKey: true } });
      if (durable?.storageKey !== staged.key) await runtime.storage.remove(staged);
    }
  }
}
