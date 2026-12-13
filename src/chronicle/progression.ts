import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { canonicalAccountForLegacyActor } from "@/wayfarer/accounts";
import { publishTaleSessionEvent } from "@/lib/events";
import { providerForBlock } from "@/chronicle/block-registry";
import { puzzleIntentSchema, puzzleDefinitionSchema, sequencePuzzleTarget } from "@/chronicle/sequence-puzzle";
import { selectPuzzleVariant } from "@/chronicle/puzzle-composition";
import { eachPlayerProgress, freezeEachPlayerRoster, recordEachPlayerSolve } from "@/chronicle/puzzle-each-player";
import {
  activePuzzleCrew,
  isEachPlayerPuzzle,
  isPrivatePuzzleLedgerEvent,
  privatePuzzleLedgerTypes,
  readEachPlayerLedger,
} from "@/chronicle/puzzle-each-player-ledger";
import {
  recordedPuzzleVariant,
  recordedPuzzleVariants,
  puzzleVariantContextFor,
} from "@/chronicle/puzzle-variant-source";
import { snapshotFromStudio, parsePublishedSnapshot } from "@/chronicle/publishing";
import { enabledSnapshotBlocks, planCanonicalCompletion } from "@/chronicle/runtime-semantics";
import { getStudioTale } from "@/chronicle/studio-service";
import type {
  JsonObject,
  PublishedBlock,
  PublishedTaleSnapshot,
  VerificationProviderType,
  VerificationSubmission,
} from "@/chronicle/types";
import { parseJsonArray, parseJsonObject } from "@/chronicle/types";
import { logger } from "@/lib/logger";
import { playerSafeAssetIds, playerSafeObject } from "@/platform/libraries";
import { projectPlayerBlock } from "@/chronicle/journal-contract";
import { resolveArtifactGrantReceipt } from "@/chronicle/artifact-grant";
import { isPlayerPresentationEventType, toClientEvent } from "@/domain/visibility";
import type { ClientProgressEvent } from "@/domain/story";
import {
  captainAuthorityClauses,
  hasCaptainAuthority,
  type CanonicalCaptainActor,
} from "@/chronicle/captain-authorization";
import { projectLandfallJourney } from "@/landfall/journey-projection";
import { landfallCompletionOptions, landfallOutcomeSatisfies } from "@/landfall/completion";
import { observationContextReached } from "@/landfall/observation-context";
import { playerLandfallEvidenceSchema, qualifyPlayerLandfallEvidence } from "@/landfall/server-evidence";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const futureProviders = new Set(["visionLocation", "visionObject", "watchglass", "externalWebhook"]);
const MAX_CANONICAL_PLAYER_PRESENTATION_HISTORY = 100;

async function resolveCaptainActor(actorId: string): Promise<CanonicalCaptainActor> {
  const accountId = await canonicalAccountForLegacyActor(actorId);
  if (!accountId) throw new Error("Captain account authority is unavailable.");
  const account = await db.userAccount.findUnique({ where: { id: accountId }, select: { legacyGameMasterId: true } });
  return { accountId, legacyGameMasterId: account?.legacyGameMasterId ?? null };
}

type CanonicalPresentationEvent = Readonly<{
  id: string;
  eventType: string;
  sequence: number;
  payload: string;
  createdAt: Date;
}>;

/**
 * The compatibility Player route is sourced from a canonical TaleSession.
 * Keep the delivery history on that same source rather than attempting to
 * reconstruct a legacy Campaign event for newly issued canonical commands.
 */
export function buildCanonicalPlayerPresentationHistory(
  events: readonly CanonicalPresentationEvent[],
): ClientProgressEvent[] {
  return events
    .filter((event) => isPlayerPresentationEventType(event.eventType))
    .sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id))
    .map((event) =>
      toClientEvent({
        id: event.id,
        type: event.eventType,
        sequence: event.sequence,
        payload: event.payload,
        releaseAt: event.createdAt,
      }),
    );
}

export const verificationSubmissionSchema = z.object({
  schemaVersion: z.literal(1),
  eventId: z.string().min(8).max(128),
  idempotencyKey: z.string().min(8).max(200),
  eventType: z.enum(["verification.observation", "verification.result"]),
  providerType: z.enum([
    "captainManual",
    "playerConfirmation",
    "textAnswer",
    "timer",
    "visionLocation",
    "visionObject",
    "watchglass",
    "externalWebhook",
  ]),
  providerInstanceId: z.string().max(160).optional(),
  sessionId: z.string().min(8).max(128),
  publishedVersionId: z.string().min(1).max(128),
  blockId: z.string().min(8).max(128),
  verificationRequestId: z.string().min(8).max(128),
  observedAt: z.string().datetime(),
  result: z.enum(["match", "notMatch", "uncertain"]),
  confidence: z.number().min(0).max(1).optional(),
  evidence: z.record(z.string(), z.unknown()).optional(),
});

export class VerificationRejectedError extends Error {
  constructor(public readonly reason: string) {
    super(`Verification event rejected: ${reason}`);
  }
}

/** A Captain prepared a command against a Voyage sequence that is no longer current. */
export class CaptainCommandConflictError extends Error {
  constructor() {
    super("Voyage changed while this command was being prepared. Refresh current state before continuing.");
  }
}

const identity = (session: { publishedVersionId: string | null; draftRevisionId: string | null }) =>
  session.publishedVersionId ?? `draft:${session.draftRevisionId ?? "unknown"}`;
const blocksOf = enabledSnapshotBlocks;
const blockById = (snapshot: PublishedTaleSnapshot, id: string | null) =>
  id ? (blocksOf(snapshot).find((block) => block.id === id) ?? null) : null;
const chapterByBlock = (snapshot: PublishedTaleSnapshot, id: string | null) =>
  snapshot.chapters.find((chapter) => chapter.blocks.some((block) => block.id === id)) ?? null;
const snapshotOf = (session: { previewSnapshot: string | null; version: { contentSnapshot: string } | null }) => {
  const value = session.previewSnapshot ?? session.version?.contentSnapshot;
  if (!value) throw new Error("This session has no playable story snapshot.");
  return parsePublishedSnapshot(value);
};

async function lastEnteredPuzzleVariant(tx: Prisma.TransactionClient, sessionId: string, blockId: string) {
  const entry = await tx.taleSessionEvent.findFirst({
    where: { sessionId, blockId, eventType: "blockEntered", payload: { contains: '"puzzleVariantId":' } },
    orderBy: { sequence: "desc" },
    select: { payload: true },
  });
  return recordedPuzzleVariant(entry?.payload);
}

async function appendEvent(
  tx: Prisma.TransactionClient,
  session: { id: string; publishedVersionId: string | null; draftRevisionId: string | null },
  input: {
    eventType: string;
    sourceType: string;
    sourceId?: string | null;
    blockId?: string | null;
    idempotencyKey: string;
    payload?: JsonObject;
    correlationId?: string;
    verificationRequestId?: string;
  },
) {
  const prior = await tx.taleSessionEvent.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (prior) return prior;
  const sequence = await tx.taleSession.update({
    where: { id: session.id },
    data: { currentSequence: { increment: 1 } },
    select: { currentSequence: true },
  });
  return tx.taleSessionEvent.create({
    data: {
      sessionId: session.id,
      publishedVersionId: identity(session),
      blockId: input.blockId ?? null,
      eventType: input.eventType,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      idempotencyKey: input.idempotencyKey,
      payload: JSON.stringify(input.payload ?? {}),
      sequence: sequence.currentSequence,
      correlationId: input.correlationId,
      verificationRequestId: input.verificationRequestId,
    },
  });
}

async function createRequest(tx: Prisma.TransactionClient, sessionId: string, block: PublishedBlock) {
  const providerType = providerForBlock(block.blockType, block.configuration, block.completion);
  if (!providerType) return null;
  if (futureProviders.has(providerType))
    throw new Error(`${providerType} is reserved for a future paired helper and cannot be active in Phase 1.`);
  const existing = await tx.taleVerificationRequest.findFirst({
    where: { sessionId, blockId: block.id, status: "PENDING" },
  });
  if (existing) return existing;
  const duration = Number(block.configuration.durationSeconds ?? 0);
  return tx.taleVerificationRequest.create({
    data: {
      sessionId,
      blockId: block.id,
      providerType,
      expiresAt: providerType === "timer" && duration > 0 ? new Date(Date.now() + duration * 1000) : null,
      configurationSnapshot: JSON.stringify(block.configuration),
    },
  });
}

async function enterBlock(
  tx: Prisma.TransactionClient,
  session: { id: string; publishedVersionId: string | null; draftRevisionId: string | null },
  snapshot: PublishedTaleSnapshot,
  block: PublishedBlock,
  sourceType: string,
  sourceId: string | null,
  correlationId: string,
) {
  const chapter = chapterByBlock(snapshot, block.id);
  await tx.taleSession.update({
    where: { id: session.id },
    data: { currentBlockId: block.id, currentChapterId: chapter?.id ?? null, lastHeartbeatAt: new Date() },
  });
  if (session.publishedVersionId)
    await tx.revealState.upsert({
      where: {
        playthroughId_contentType_contentKey: {
          playthroughId: session.id,
          contentType: "BLOCK",
          contentKey: block.id,
        },
      },
      update: {},
      create: {
        playthroughId: session.id,
        contentType: "BLOCK",
        contentKey: block.id,
        revealedBy: sourceId ?? sourceType,
      },
    });
  const puzzle =
    block.blockType === "sequencePuzzle" && block.configuration.variationSet
      ? puzzleDefinitionSchema.safeParse(block.configuration)
      : null;
  const variantId =
    puzzle && puzzle.success && puzzle.data.version === 2
      ? selectPuzzleVariant(
          puzzle.data,
          puzzleVariantContextFor(snapshot, session.id)(
            block,
            await lastEnteredPuzzleVariant(tx, session.id, block.id),
          ),
        )
      : null;
  if (puzzle && !variantId) throw new Error("This puzzle board is unavailable. Contact your Captain.");
  const event = await appendEvent(tx, session, {
    eventType: "blockEntered",
    sourceType,
    sourceId,
    blockId: block.id,
    idempotencyKey: `${correlationId}:enter:${block.id}`,
    payload: {
      chapterId: chapter?.id,
      blockType: block.blockType,
      ...(variantId ? { puzzleVariantId: variantId } : {}),
    },
    correlationId,
  });
  if (isEachPlayerPuzzle(block)) {
    const frozen = freezeEachPlayerRoster(event.id, await activePuzzleCrew(tx, session.id));
    await appendEvent(tx, session, {
      eventType: privatePuzzleLedgerTypes[0],
      sourceType: "system",
      blockId: block.id,
      idempotencyKey: `puzzle-roster:${event.id}`,
      correlationId: event.id,
      payload: { entryId: event.id, eligible: frozen.eligible },
    });
  }
  if (snapshot.landfall) {
    const prior = await tx.taleSessionEvent.findMany({
      where: { sessionId: session.id, eventType: { startsWith: "landfall" } },
      orderBy: [{ sequence: "asc" }, { id: "asc" }],
      take: 2048,
      select: { id: true, blockId: true, sequence: true, eventType: true, payload: true, createdAt: true },
    });
    const journey = projectLandfallJourney(snapshot.landfall, prior);
    const transition = snapshot.landfall.transitions.find(
      (item) =>
        item.fromWorldspaceId === journey.activeWorldspaceId &&
        ((item.trigger.type === "BLOCK" && item.trigger.id === block.id) ||
          (item.trigger.type === "CHAPTER" && item.trigger.id === chapter?.id)),
    );
    if (transition)
      await appendEvent(tx, session, {
        eventType: "landfallWorldspaceEntered",
        sourceType: "progression",
        blockId: block.id,
        idempotencyKey: `${correlationId}:landfall:world:${transition.id}`,
        payload: { worldspaceId: transition.toWorldspaceId, transitionId: transition.id },
        correlationId,
      });
    const activeWorldspaceId = transition?.toWorldspaceId ?? journey.activeWorldspaceId;
    const worldspaceId = String(block.configuration.worldspaceId ?? "");
    if (worldspaceId === activeWorldspaceId && block.blockType === "routeJourney") {
      const routeId = String(block.configuration.routeId ?? "");
      if (snapshot.landfall.routes.some((item) => item.id === routeId && item.worldspaceId === worldspaceId)) {
        const selectedRoute = snapshot.landfall.routes.find((item) => item.id === routeId)!;
        if (selectedRoute.presentation?.revealOnSelection !== false)
          await appendEvent(tx, session, {
            eventType: "landfallRouteRevealed",
            sourceType: "progression",
            blockId: block.id,
            idempotencyKey: `${correlationId}:landfall:route-reveal:${routeId}`,
            payload: { routeId },
            correlationId,
          });
        await appendEvent(tx, session, {
          eventType: "landfallRouteSelected",
          sourceType: "progression",
          blockId: block.id,
          idempotencyKey: `${correlationId}:landfall:route-select:${routeId}`,
          payload: { routeId },
          correlationId,
        });
        for (const waypointId of selectedRoute.waypointIds)
          if (snapshot.landfall.waypoints.some((item) => item.id === waypointId && item.visibility.hiddenUntilRevealed))
            await appendEvent(tx, session, {
              eventType: "landfallWaypointRevealed",
              sourceType: "progression",
              blockId: block.id,
              idempotencyKey: `${correlationId}:landfall:route-waypoint:${waypointId}`,
              payload: { waypointId },
              correlationId,
            });
      }
    }
    if (worldspaceId === activeWorldspaceId && ["waypointJourney", "locationObservation"].includes(block.blockType)) {
      const waypointId = String(block.configuration.waypointId ?? "");
      if (snapshot.landfall.waypoints.some((item) => item.id === waypointId && item.worldspaceId === worldspaceId))
        await appendEvent(tx, session, {
          eventType: "landfallWaypointSelected",
          sourceType: "progression",
          blockId: block.id,
          idempotencyKey: `${correlationId}:landfall:waypoint-select:${waypointId}`,
          payload: { waypointId },
          correlationId,
        });
    }
  }
  const request = await createRequest(tx, session.id, block);
  if (request)
    await appendEvent(tx, session, {
      eventType: "verificationRequested",
      sourceType: "progression",
      blockId: block.id,
      idempotencyKey: `${correlationId}:request:${block.id}`,
      payload: { providerType: request.providerType },
      correlationId,
      verificationRequestId: request.id,
    });
  return event;
}

export { conditionPasses, mutateVariables } from "@/chronicle/runtime-semantics";

async function completeBlock(
  tx: Prisma.TransactionClient,
  session: {
    id: string;
    publishedVersionId: string | null;
    draftRevisionId: string | null;
    variables: string;
    inventory: string;
  },
  snapshot: PublishedTaleSnapshot,
  block: PublishedBlock,
  sourceType: string,
  sourceId: string | null,
  key: string,
  selectedTarget?: string,
) {
  const completedBefore = await tx.taleSessionEvent.findFirst({
    where: { sessionId: session.id, blockId: block.id, eventType: "blockCompleted" },
  });
  if (completedBefore) return completedBefore;
  if (isEachPlayerPuzzle(block)) {
    const ledger = await readEachPlayerLedger(tx, session.id, block.id);
    if (
      sourceType !== "player" ||
      ledger.receipts.length !== ledger.eligible.length ||
      ledger.receipts.some((receipt) => receipt.targetId !== selectedTarget)
    )
      throw new Error("Only the completed Each Player ledger can advance this puzzle.");
  }
  const initialInventory = parseJsonArray<string>(session.inventory);
  const plan = planCanonicalCompletion(
    snapshot,
    {
      currentBlockId: block.id,
      variables: parseJsonObject(session.variables),
      inventory: initialInventory,
      status: "ACTIVE",
    },
    { selectedTargetId: selectedTarget },
  );
  const variables = plan.state.variables;
  const inventory = plan.state.inventory;
  if (plan.addedArtifactId && !initialInventory.includes(plan.addedArtifactId)) {
    const artifactId = plan.addedArtifactId;
    await tx.revealState.upsert({
      where: {
        playthroughId_contentType_contentKey: {
          playthroughId: session.id,
          contentType: "ARTIFACT",
          contentKey: artifactId,
        },
      },
      update: {},
      create: {
        playthroughId: session.id,
        contentType: "ARTIFACT",
        contentKey: artifactId,
        revealedBy: sourceId ?? sourceType,
      },
    });
    const grantEvent = await appendEvent(tx, session, {
      eventType: "artifactGranted",
      sourceType,
      sourceId,
      blockId: block.id,
      idempotencyKey: `grant:${session.id}:${block.id}:${artifactId}`,
      payload: { artifactId },
      correlationId: key,
    });
    // The event remains the canonical progression fact.  The receipt freezes
    // server-resolved recipients so later membership/role changes cannot
    // rewrite personal ownership.
    if (session.publishedVersionId) {
      const memberships = await tx.playthroughMembership.findMany({
        where: { playthroughId: session.id },
        select: { id: true, playerProfileId: true, status: true, crewRole: true, joinedAt: true, removedAt: true },
      });
      const receipt = resolveArtifactGrantReceipt({
        artifactDefinitionId: artifactId,
        playthroughId: session.id,
        publishedVersionId: session.publishedVersionId,
        sourceEventId: grantEvent.id,
        sourceBlockId: block.id,
        occurredAt: grantEvent.createdAt,
        configuration: block.configuration,
        memberships,
      });
      await tx.artifactGrantReceipt.create({
        data: {
          sessionId: session.id,
          sourceEventId: receipt.sourceEventId,
          grantId: receipt.grantId,
          schemaVersion: receipt.schemaVersion,
          artifactDefinitionId: receipt.artifactDefinitionId,
          artifactOccurrenceId: receipt.artifactOccurrenceId,
          publishedVersionId: receipt.publishedVersionId,
          sourceBlockId: receipt.sourceBlockId,
          recipientPolicy: receipt.recipientPolicy,
          resolvedRecipientMembershipIds: JSON.stringify(receipt.resolvedRecipientMembershipIds),
          resolvedRecipientProfileIds: JSON.stringify(receipt.resolvedRecipientProfileIds),
          discoveringMembershipId: receipt.discoveringMembershipId,
          requiredCrewRole: receipt.requiredCrewRole,
          sharedInventoryAction: receipt.sharedInventoryAction,
          personalGrantState: receipt.personalGrantState,
          custodyKind: receipt.custodyKind,
          assemblyDefinitionId: receipt.assemblyDefinitionId,
          componentRole: receipt.componentRole,
          receiptState: receipt.receiptState,
          occurredAt: new Date(receipt.occurredAt),
          correctionOfGrantId: receipt.correctionOfGrantId,
          correctionReason: receipt.correctionReason,
        },
      });
    }
  }
  await tx.taleSession.update({
    where: { id: session.id },
    data: { variables: JSON.stringify(variables), inventory: JSON.stringify(inventory) },
  });
  const completed = await appendEvent(tx, session, {
    eventType: "blockCompleted",
    sourceType,
    sourceId,
    blockId: block.id,
    idempotencyKey: `${key}:complete`,
    payload: { blockType: block.blockType },
    correlationId: key,
  });
  if (snapshot.landfall && block.blockType === "locationReveal") {
    const { worldspaceId, targetType, targetId } = block.configuration;
    const targetExists =
      targetType === "WAYPOINT"
        ? snapshot.landfall.waypoints.some((item) => item.id === targetId && item.worldspaceId === worldspaceId)
        : targetType === "ROUTE"
          ? snapshot.landfall.routes.some((item) => item.id === targetId && item.worldspaceId === worldspaceId)
          : targetType === "OVERLAY"
            ? snapshot.landfall.maps.some(
                (item) =>
                  item.worldspaceId === worldspaceId && item.overlays?.some((overlay) => overlay.id === targetId),
              )
            : false;
    if (!targetExists) throw new Error("LANDFALL_REVEAL_TARGET_UNAVAILABLE");
    await appendEvent(tx, session, {
      eventType:
        targetType === "WAYPOINT"
          ? "landfallWaypointRevealed"
          : targetType === "OVERLAY"
            ? "landfallOverlayRevealed"
            : "landfallRouteRevealed",
      sourceType,
      sourceId,
      blockId: block.id,
      idempotencyKey: `${key}:landfall:reveal`,
      payload:
        targetType === "WAYPOINT"
          ? { waypointId: targetId }
          : targetType === "OVERLAY"
            ? { overlayId: targetId }
            : { routeId: targetId },
      correlationId: key,
    });
    if (targetType === "ROUTE") {
      const route = snapshot.landfall.routes.find((item) => item.id === targetId)!;
      for (const waypointId of route.waypointIds)
        if (snapshot.landfall.waypoints.some((item) => item.id === waypointId && item.visibility.hiddenUntilRevealed))
          await appendEvent(tx, session, {
            eventType: "landfallWaypointRevealed",
            sourceType,
            sourceId,
            blockId: block.id,
            idempotencyKey: `${key}:landfall:route-waypoint:${waypointId}`,
            payload: { waypointId },
            correlationId: key,
          });
    }
  }
  if (snapshot.landfall && block.blockType === "locationChoice" && selectedTarget) {
    const options = Array.isArray(block.configuration.choices) ? block.configuration.choices : [];
    const selected = options.find(
      (item) => item && typeof item === "object" && (item as JsonObject).targetBlockId === selectedTarget,
    ) as JsonObject | undefined;
    const waypointId = String(selected?.targetWaypointId ?? "");
    const routeId = String(selected?.targetRouteId ?? "");
    const worldspaceId = String(block.configuration.worldspaceId ?? "");
    if (
      waypointId &&
      snapshot.landfall.waypoints.some((item) => item.id === waypointId && item.worldspaceId === worldspaceId)
    ) {
      await appendEvent(tx, session, {
        eventType: "landfallWaypointRevealed",
        sourceType,
        sourceId,
        blockId: block.id,
        idempotencyKey: `${key}:landfall:choice-reveal`,
        payload: { waypointId },
        correlationId: key,
      });
      await appendEvent(tx, session, {
        eventType: "landfallWaypointSelected",
        sourceType,
        sourceId,
        blockId: block.id,
        idempotencyKey: `${key}:landfall:choice`,
        payload: { waypointId },
        correlationId: key,
      });
    } else if (
      routeId &&
      snapshot.landfall.routes.some((item) => item.id === routeId && item.worldspaceId === worldspaceId)
    ) {
      const selectedRoute = snapshot.landfall.routes.find((item) => item.id === routeId)!;
      if (selectedRoute.presentation?.revealOnSelection !== false)
        await appendEvent(tx, session, {
          eventType: "landfallRouteRevealed",
          sourceType,
          sourceId,
          blockId: block.id,
          idempotencyKey: `${key}:landfall:choice-reveal`,
          payload: { routeId },
          correlationId: key,
        });
      await appendEvent(tx, session, {
        eventType: "landfallRouteSelected",
        sourceType,
        sourceId,
        blockId: block.id,
        idempotencyKey: `${key}:landfall:choice`,
        payload: { routeId },
        correlationId: key,
      });
      for (const waypointId of selectedRoute.waypointIds)
        if (snapshot.landfall.waypoints.some((item) => item.id === waypointId && item.visibility.hiddenUntilRevealed))
          await appendEvent(tx, session, {
            eventType: "landfallWaypointRevealed",
            sourceType,
            sourceId,
            blockId: block.id,
            idempotencyKey: `${key}:landfall:choice-waypoint:${waypointId}`,
            payload: { waypointId },
            correlationId: key,
          });
    } else throw new Error("LANDFALL_CHOICE_TARGET_UNAVAILABLE");
  }
  if (session.publishedVersionId)
    await tx.revealState.updateMany({
      where: { playthroughId: session.id, contentType: "BLOCK", contentKey: block.id },
      data: { status: "COMPLETED" },
    });
  if (block.blockType === "chapterComplete")
    await appendEvent(tx, session, {
      eventType: "chapterCompleted",
      sourceType,
      sourceId,
      blockId: block.id,
      idempotencyKey: `${key}:chapter`,
      payload: { chapterId: chapterByBlock(snapshot, block.id)?.id },
      correlationId: key,
    });
  if (block.blockType === "taleComplete") {
    await tx.taleSession.update({ where: { id: session.id }, data: { status: "COMPLETED", completedAt: new Date() } });
    await tx.playthroughMembership.updateMany({
      where: { playthroughId: session.id, status: { in: ["READY", "ACTIVE_MEMBER"] } },
      data: { status: "COMPLETED_MEMBER", completedAt: new Date() },
    });
    await appendEvent(tx, session, {
      eventType: "sessionCompleted",
      sourceType,
      sourceId,
      blockId: block.id,
      idempotencyKey: `${key}:session`,
      payload: { taleId: snapshot.tale.id },
      correlationId: key,
    });
    return completed;
  }
  for (const automaticBlockId of plan.automaticBlockIds) {
    const automaticBlock = blockById(snapshot, automaticBlockId);
    if (!automaticBlock) throw new Error("A planned automatic Passage is unavailable.");
    await enterBlock(tx, session, snapshot, automaticBlock, "progression", null, `${key}:logic`);
    await appendEvent(tx, session, {
      eventType: "blockCompleted",
      sourceType: "progression",
      blockId: automaticBlock.id,
      idempotencyKey: `${key}:logic:${automaticBlock.id}`,
      payload: { automatic: true },
      correlationId: key,
    });
  }
  if (plan.state.status === "PAUSED") {
    await tx.taleSession.update({ where: { id: session.id }, data: { status: "PAUSED" } });
    await appendEvent(tx, session, {
      eventType: "progressionStopped",
      sourceType: "progression",
      blockId: block.id,
      idempotencyKey: `${key}:stopped`,
      payload: { reason: "No valid next connection" },
      correlationId: key,
    });
  } else {
    const next = plan.nextBlockId ? blockById(snapshot, plan.nextBlockId) : null;
    if (!next) throw new Error("A planned next Passage is unavailable.");
    await enterBlock(tx, session, snapshot, next, sourceType, sourceId, key);
  }
  return completed;
}

const emit = (sessionId: string, event: { id: string; eventType: string; sequence: number; createdAt: Date }) =>
  publishTaleSessionEvent(sessionId, {
    id: event.id,
    eventType: event.eventType,
    sequence: event.sequence,
    createdAt: event.createdAt.toISOString(),
  });

export async function startTaleSession(
  slug: string,
  input: {
    ownerLabel?: string;
    aliasEdited?: boolean;
    accountId?: string;
    profileId?: string;
    canonicalDisplayName?: string;
  } = {},
) {
  const tale = await db.chronicle.findFirst({
    where: {
      slug,
      archivedAt: null,
      latestPublishedVersionId: { not: null },
      visibility: { in: ["PUBLIC", "UNLISTED"] },
    },
    include: { versions: { where: { isCurrent: true }, take: 1 } },
  });
  const version = tale?.versions[0];
  if (!tale || !version) throw new Error("This Chronicle is not currently available.");
  const snapshot = parsePublishedSnapshot(version.contentSnapshot);
  const first = blocksOf(snapshot)[0];
  if (!first) throw new Error("This published Chronicle has no playable first Passage.");
  const token = randomBytes(32).toString("base64url");
  const key = randomUUID();
  const signedIn = Boolean(input.accountId && input.profileId && input.canonicalDisplayName);
  const alias = (input.ownerLabel?.trim() || input.canonicalDisplayName || "Guest Player").slice(0, 80);
  if (signedIn && !input.aliasEdited && alias !== input.canonicalDisplayName)
    throw new Error("Use Edit for this Chronicle before choosing a Chronicle-specific Player name.");
  const created = await db.$transaction(async (tx) => {
    const player = signedIn
      ? await tx.playerProfile.findUniqueOrThrow({ where: { id: input.profileId! } })
      : await tx.playerProfile.create({
          data: { displayName: alias, preferences: JSON.stringify({ compatibilitySessionCookie: true }) },
        });
    const session = await tx.taleSession.create({
      data: {
        taleId: tale.id,
        publishedVersionId: version.id,
        ownerLabel: alias,
        voyageName: `${alias}'s voyage`,
        accessTokenHash: digest(token),
        launchedAt: new Date(),
        currentChapterId: chapterByBlock(snapshot, first.id)?.id,
        currentBlockId: first.id,
      },
    });
    await tx.playthroughMembership.create({
      data: {
        playthroughId: session.id,
        playerProfileId: player.id,
        status: "ACTIVE_MEMBER",
        participationAlias: alias,
        participationAliasEditedAt: signedIn && input.aliasEdited ? new Date() : null,
        joinedAt: session.startedAt,
      },
    });
    await appendEvent(tx, session, {
      eventType: "sessionStarted",
      sourceType: "player",
      blockId: first.id,
      idempotencyKey: `${key}:session`,
      payload: { taleId: tale.id, versionId: version.id },
      correlationId: key,
    });
    const event = await enterBlock(tx, session, snapshot, first, "player", null, key);
    await tx.platformAuditEvent.create({
      data: {
        actorType: signedIn ? "ACCOUNT" : "ANONYMOUS",
        actorAccountId: input.accountId,
        action: "COMPATIBILITY_PLAYTHROUGH_STARTED",
        resourceType: "PLAYTHROUGH",
        resourceId: session.id,
        correlationId: key,
        metadata: JSON.stringify({ taleId: tale.id, versionId: version.id, aliasEdited: Boolean(input.aliasEdited) }),
      },
    });
    return { session, event };
  });
  emit(created.session.id, created.event);
  logger.info(
    { area: "chronicle-session", sessionId: created.session.id, taleId: tale.id, versionId: version.id },
    "Published Chronicle Voyage started",
  );
  return { sessionId: created.session.id, token, taleSlug: slug, versionId: version.id };
}

export async function launchTalePlaythrough(sessionId: string, actorId: string, expectedVersion?: number) {
  const actor = await resolveCaptainActor(actorId);
  const captainAccountId = actor.accountId;
  const session = await db.taleSession.findUniqueOrThrow({
    where: { id: sessionId },
    include: { version: true, memberships: true, invitations: true },
  });
  if (session.previewMode || !session.version) throw new Error("Only a published real voyage can be launched.");
  if (!hasCaptainAuthority(session, actor)) throw new Error("This voyage is assigned to another Captain.");
  if (!["READY", "SCHEDULED"].includes(session.status))
    throw new Error(`This voyage is ${session.status.toLocaleLowerCase()} and is not ready to launch.`);
  // A Captain-only Voyage deliberately has no Player membership to wait for.
  // Once a Crew seat exists, launch still retains the ordinary readiness gate
  // so an unjoined/unfinished invitation never becomes an implicit launch.
  if (session.memberships.length > 0 && !session.memberships.some((membership) => membership.status === "READY"))
    throw new Error("At least one accepted Player must be ready before launch.");
  const snapshot = snapshotOf(session);
  const configured = parseJsonObject(session.configuration).startingBlockId;
  const first = blockById(snapshot, typeof configured === "string" ? configured : null) ?? blocksOf(snapshot)[0];
  if (!first) throw new Error("This published version has no playable entry block.");
  const correlationId = randomUUID();
  const event = await db.$transaction(async (tx) => {
    const claimed = await tx.taleSession.updateMany({
      where: {
        id: sessionId,
        status: { in: ["READY", "SCHEDULED"] },
        concurrencyVersion: expectedVersion ?? session.concurrencyVersion,
      },
      data: {
        status: "ACTIVE",
        launchedAt: new Date(),
        captainId: actorId,
        captainAccountId,
        concurrencyVersion: { increment: 1 },
      },
    });
    if (!claimed.count) throw new Error("Voyage state changed before launch. Refresh and review the current state.");
    await tx.playthroughMembership.updateMany({
      where: { playthroughId: sessionId, status: "READY" },
      data: { status: "ACTIVE_MEMBER" },
    });
    await tx.invitation.updateMany({
      where: { playthroughId: sessionId, status: { in: ["ACCEPTED", "READY", "JOINED"] } },
      data: { status: "CONSUMED" },
    });
    await appendEvent(tx, session, {
      eventType: "sessionLaunched",
      sourceType: "captain",
      sourceId: actorId,
      blockId: first.id,
      idempotencyKey: `${correlationId}:launch`,
      payload: { versionId: session.version!.id },
      correlationId,
    });
    const entered = await enterBlock(tx, session, snapshot, first, "captain", actorId, correlationId);
    await tx.platformAuditEvent.create({
      data: {
        actorType: "CAPTAIN",
        actorId,
        action: "PLAYTHROUGH_LAUNCHED",
        resourceType: "PLAYTHROUGH",
        resourceId: sessionId,
        correlationId,
        metadata: JSON.stringify({ versionId: session.version!.id }),
      },
    });
    return entered;
  });
  emit(sessionId, event);
  return { accepted: true, state: await getTaleSessionState(sessionId, undefined, true) };
}

export async function getCatalogSessionStatus(sessionId: string, token: string) {
  const session = await db.taleSession.findUnique({
    where: { id: sessionId },
    select: { id: true, taleId: true, status: true, previewMode: true, accessTokenHash: true, completedAt: true },
  });
  if (!session || session.previewMode || digest(token) !== session.accessTokenHash) return null;
  return {
    sessionId: session.id,
    taleId: session.taleId,
    status: session.completedAt || session.status === "COMPLETED" ? "COMPLETED" : session.status,
  };
}

export async function startPreviewSession(taleId: string, creatorId: string, startBlockId?: string) {
  const creatorAccountId = await canonicalAccountForLegacyActor(creatorId);
  const studio = await getStudioTale(taleId);
  const snapshot = snapshotFromStudio(studio);
  const first = blockById(snapshot, startBlockId ?? null) ?? blocksOf(snapshot)[0];
  if (!first) throw new Error("Add a Passage before opening Preview Voyage.");
  const token = randomBytes(32).toString("base64url");
  const key = randomUUID();
  const created = await db.$transaction(async (tx) => {
    const session = await tx.taleSession.create({
      data: {
        taleId,
        ownerLabel: "Studio preview",
        captainId: creatorId,
        captainAccountId: creatorAccountId,
        accessTokenHash: digest(token),
        currentChapterId: chapterByBlock(snapshot, first.id)?.id,
        currentBlockId: first.id,
        previewMode: true,
        draftRevisionId: studio.draft.id,
        previewSnapshot: JSON.stringify(snapshot),
        expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000),
      },
    });
    await appendEvent(tx, session, {
      eventType: "previewStarted",
      sourceType: "studio",
      sourceId: creatorId,
      blockId: first.id,
      idempotencyKey: `${key}:session`,
      payload: { draftRevisionId: studio.draft.id },
      correlationId: key,
    });
    const event = await enterBlock(tx, session, snapshot, first, "studio", creatorId, key);
    return { session, event };
  });
  emit(created.session.id, created.event);
  return { sessionId: created.session.id, token, taleSlug: studio.tale.slug, versionId: `draft:${studio.draft.id}` };
}

export async function startPublishedPreviewSession(taleId: string, versionId: string, creatorId: string) {
  const creatorAccountId = await canonicalAccountForLegacyActor(creatorId);
  const version = await db.publishedTaleVersion.findFirstOrThrow({
    where: { id: versionId, taleId },
    include: { tale: true },
  });
  const snapshot = parsePublishedSnapshot(version.contentSnapshot);
  const first = blocksOf(snapshot)[0];
  if (!first) throw new Error("This published version has no playable entry block.");
  const token = randomBytes(32).toString("base64url");
  const key = randomUUID();
  const created = await db.$transaction(async (tx) => {
    const session = await tx.taleSession.create({
      data: {
        taleId,
        publishedVersionId: version.id,
        ownerLabel: `Studio preview v${version.versionLabel}`,
        captainId: creatorId,
        captainAccountId: creatorAccountId,
        accessTokenHash: digest(token),
        currentChapterId: chapterByBlock(snapshot, first.id)?.id,
        currentBlockId: first.id,
        previewMode: true,
        expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000),
      },
    });
    await appendEvent(tx, session, {
      eventType: "publishedPreviewStarted",
      sourceType: "studio",
      sourceId: creatorId,
      blockId: first.id,
      idempotencyKey: `${key}:session`,
      payload: { versionId: version.id, versionLabel: version.versionLabel },
      correlationId: key,
    });
    const event = await enterBlock(tx, session, snapshot, first, "studio", creatorId, key);
    return { session, event };
  });
  emit(created.session.id, created.event);
  return { sessionId: created.session.id, token, taleSlug: version.tale.slug, versionId: version.id };
}

export async function getTaleSessionState(
  sessionId: string,
  token?: string,
  captain = false,
  authorizedPlayer = false,
  authorizedPlayerProfileId?: string,
) {
  const [session, journalEvents, presentationEvents, landfallEvents] = await Promise.all([
    db.taleSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: {
        version: true,
        verificationRequests: { where: { status: "PENDING" }, orderBy: { requestedAt: "desc" }, take: 1 },
        events: { orderBy: { sequence: "desc" }, take: 40 },
        revealStates: { where: { contentType: "BLOCK" }, orderBy: { revealedAt: "asc" } },
      },
    }),
    db.taleSessionEvent.findMany({
      where: { sessionId, eventType: { in: ["blockEntered", "blockCompleted", "hintReleased"] } },
      orderBy: { sequence: "asc" },
      select: { blockId: true, eventType: true, createdAt: true, payload: true },
    }),
    db.taleSessionEvent.findMany({
      where: { sessionId },
      orderBy: [{ sequence: "desc" }, { id: "desc" }],
      take: MAX_CANONICAL_PLAYER_PRESENTATION_HISTORY,
      select: { id: true, blockId: true, eventType: true, sequence: true, payload: true, createdAt: true },
    }),
    db.taleSessionEvent.findMany({
      where: { sessionId, eventType: { startsWith: "landfall" } },
      orderBy: [{ sequence: "asc" }, { id: "asc" }],
      take: 2048,
      select: { id: true, blockId: true, eventType: true, sequence: true, payload: true, createdAt: true },
    }),
  ]);
  if (!captain && !authorizedPlayer && (!token || digest(token) !== session.accessTokenHash))
    throw new Error("This Voyage is not available in this browser.");
  if (session.expiresAt && session.expiresAt < new Date()) throw new Error("This preview session has expired.");
  const snapshot = snapshotOf(session);
  const block = blockById(snapshot, session.currentBlockId);
  const chapter = chapterByBlock(snapshot, session.currentBlockId);
  const request = session.verificationRequests[0] ?? null;
  const revealedAt = new Map<string, Date>();
  const completedAt = new Map<string, Date>();
  const releasedHintCounts = new Map<string, number>();
  for (const state of session.revealStates) revealedAt.set(state.contentKey, state.revealedAt);
  for (const event of journalEvents) {
    if (!event.blockId) continue;
    if (event.eventType === "blockEntered" && !revealedAt.has(event.blockId))
      revealedAt.set(event.blockId, event.createdAt);
    if (event.eventType === "blockCompleted") completedAt.set(event.blockId, event.createdAt);
    if (event.eventType === "hintReleased")
      releasedHintCounts.set(event.blockId, (releasedHintCounts.get(event.blockId) ?? 0) + 1);
  }
  if (session.currentBlockId && !revealedAt.has(session.currentBlockId))
    revealedAt.set(session.currentBlockId, session.updatedAt);
  const playerChoices = Object.fromEntries(
    Object.entries(parseJsonObject(session.variables))
      .filter(([key, value]) => key.startsWith("choice:") && typeof value === "string")
      .map(([key, value]) => [key.slice("choice:".length), String(value)]),
  );
  const puzzleVariantFor = puzzleVariantContextFor(snapshot, session.id);
  const selectedVariants = recordedPuzzleVariants(journalEvents);
  const playerBlock = block
    ? projectPlayerBlock(block, {
        releasedHintCount: releasedHintCounts.get(block.id),
        locationContextReached: observationContextReached(block, landfallEvents),
        puzzleVariant: puzzleVariantFor(block, selectedVariants.get(block.id)),
      })
    : null;
  const crewProgress = block && isEachPlayerPuzzle(block) ? await readEachPlayerLedger(db, sessionId, block.id) : null;
  const presentationHistory = buildCanonicalPlayerPresentationHistory(presentationEvents);
  const journal = {
    mode: session.previewMode
      ? ("preview" as const)
      : session.status === "COMPLETED"
        ? ("historical" as const)
        : ("active" as const),
    currentChapterId: session.currentChapterId,
    currentBlockId: session.currentBlockId,
    chapters: snapshot.chapters
      .map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle ?? null,
        orderIndex: item.orderIndex,
        blocks: item.blocks
          .filter((candidate) => revealedAt.has(candidate.id))
          .map((candidate) => {
            const projected = projectPlayerBlock(candidate, {
              releasedHintCount: releasedHintCounts.get(candidate.id),
              locationContextReached: observationContextReached(candidate, landfallEvents),
              puzzleVariant: puzzleVariantFor(candidate, selectedVariants.get(candidate.id)),
            });
            if (!projected) return null;
            const complete = completedAt.get(candidate.id) ?? null;
            return {
              ...projected,
              progress: complete
                ? ("completed" as const)
                : candidate.id === session.currentBlockId
                  ? ("active" as const)
                  : ("released" as const),
              releasedAt: revealedAt.get(candidate.id)?.toISOString() ?? null,
              completedAt: complete?.toISOString() ?? null,
              selectedTargetId: playerChoices[candidate.id] ?? null,
            };
          })
          .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate)),
      }))
      .filter((item) => item.blocks.length > 0),
  };
  const allowedAssetIds = captain
    ? new Set(snapshot.assets.map((asset) => asset.id))
    : playerSafeAssetIds(
        session.version?.contentSnapshot ?? session.previewSnapshot ?? JSON.stringify(snapshot),
        session.events.map((event) => event.blockId),
        session.inventory,
        { events: landfallEvents, chapterId: session.currentChapterId, blockId: session.currentBlockId },
      );
  return {
    session: {
      id: session.id,
      status: session.status,
      previewMode: session.previewMode,
      versionId: identity(session),
      ownerLabel: session.ownerLabel,
      currentSequence: session.currentSequence,
      startedAt: session.startedAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      completedAt: session.completedAt?.toISOString() ?? null,
      versionLabel: session.version?.versionLabel ?? (session.previewMode ? "Draft preview" : "Unpublished"),
      versionPublishedAt: session.version?.publishedAt.toISOString() ?? null,
      versionChecksum: session.version?.checksum ?? null,
    },
    tale: snapshot.tale,
    chapter: chapter
      ? { id: chapter.id, title: chapter.title, subtitle: chapter.subtitle, orderIndex: chapter.orderIndex }
      : null,
    block: captain ? (block ? { ...block, creatorNotes: block.creatorNotes } : null) : playerBlock,
    ...(crewProgress
      ? {
          puzzleCrewProgress: {
            entryId: crewProgress.entryId,
            ...eachPlayerProgress(crewProgress),
            eligible: Boolean(
              authorizedPlayer &&
                crewProgress.eligible.some((member) => member.profileId === authorizedPlayerProfileId),
            ),
            solvedByYou: Boolean(
              authorizedPlayer &&
                crewProgress.receipts.some((receipt) => receipt.member.profileId === authorizedPlayerProfileId),
            ),
          },
        }
      : {}),
    pendingVerification: request
      ? {
          id: request.id,
          providerType: request.providerType,
          requestedAt: request.requestedAt.toISOString(),
          expiresAt: request.expiresAt?.toISOString() ?? null,
          status: request.status,
        }
      : null,
    inventory: parseJsonArray<string>(session.inventory),
    variables: captain ? parseJsonObject(session.variables) : undefined,
    journal: captain ? undefined : journal,
    presentationHistory: captain ? undefined : presentationHistory,
    events: session.events.map((event) => ({
      id: event.id,
      eventType: event.eventType,
      sourceType: event.sourceType,
      blockId: event.blockId,
      sequence: event.sequence,
      payload: isPrivatePuzzleLedgerEvent(event.eventType)
        ? {}
        : captain
          ? parseJsonObject(event.payload)
          : playerSafeObject(parseJsonObject(event.payload)),
      createdAt: event.createdAt.toISOString(),
    })),
    assets: snapshot.assets
      .filter((asset) => allowedAssetIds.has(asset.id))
      .map((asset) => ({
        id: asset.id,
        mediaType: asset.mediaType,
        displayName: asset.displayName,
        description: asset.description,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        url: `/api/media/${asset.id}?version=${encodeURIComponent(identity(session))}&session=${encodeURIComponent(
          session.id,
        )}`,
      })),
    chapters: captain
      ? snapshot.chapters.map((item) => ({
          id: item.id,
          title: item.title,
          blocks: item.blocks.map((candidate) => ({
            id: candidate.id,
            title: candidate.title,
            blockType: candidate.blockType,
          })),
        }))
      : undefined,
  };
}

export function normalized(value: string, config: JsonObject) {
  let result = config.normalizeWhitespace === false ? value : value.trim().replace(/\s+/g, " ");
  if (!config.caseSensitive) result = result.toLocaleLowerCase();
  return result;
}

export async function interactWithTaleSession(
  sessionId: string,
  token: string | undefined,
  input: {
    action: "continue" | "confirm" | "answer" | "choice" | "timer" | "puzzle" | "puzzleHint";
    idempotencyKey: string;
    answer?: string;
    targetBlockId?: string;
    puzzleBlockId?: string;
    puzzleCrewEntryId?: string;
    puzzleIntent?: unknown;
    hintIndex?: number;
  },
  authorizedPlayer = false,
  authorizedPlayerProfileId?: string,
) {
  const session = await db.taleSession.findUniqueOrThrow({ where: { id: sessionId }, include: { version: true } });
  if (!authorizedPlayer && (!token || digest(token) !== session.accessTokenHash))
    throw new Error("This voyage session is not available to this browser.");
  if (session.status !== "ACTIVE") throw new Error(`This session is ${session.status.toLowerCase()}.`);
  if (session.captainAuthorityState === "VACANT")
    throw new Error("This shared Voyage is in Succession Hold while Captaincy is vacant.");
  const snapshot = snapshotOf(session);
  const block = blockById(snapshot, session.currentBlockId);
  if (!block) throw new Error("The current Passage is unavailable.");
  const puzzleSourceId =
    block.blockType === "sequencePuzzle" && authorizedPlayer ? (authorizedPlayerProfileId ?? null) : null;
  const eachPlayer = isEachPlayerPuzzle(block);
  if (input.action === "puzzleHint") {
    if (block.blockType !== "sequencePuzzle" || input.puzzleBlockId !== block.id)
      throw new Error("This Passage does not accept a puzzle hint request.");
    const parsed = puzzleDefinitionSchema.safeParse(block.configuration);
    const index = input.hintIndex;
    if (
      !parsed.success ||
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= (parsed.data.hints?.length ?? 0)
    )
      throw new Error("That hint is unavailable.");
    const event = await db.$transaction(
      async (tx) => {
        // Lock the active Voyage before checking the ladder so retried and simultaneous
        // requests for the same rung cannot release a second hint.
        const current = await tx.taleSession.updateMany({
          where: {
            id: sessionId,
            currentBlockId: block.id,
            currentSequence: session.currentSequence,
            status: "ACTIVE",
            captainAuthorityState: session.captainAuthorityState,
          },
          data: { lastHeartbeatAt: new Date() },
        });
        if (!current.count) return null;
        if (eachPlayer) {
          const entry = await readEachPlayerLedger(tx, sessionId, block.id);
          const active = await activePuzzleCrew(tx, sessionId);
          if (
            input.puzzleCrewEntryId !== entry.entryId ||
            !puzzleSourceId ||
            !active.some(
              (member) =>
                member.profileId === puzzleSourceId &&
                entry.eligible.some(
                  (eligible) =>
                    eligible.profileId === member.profileId && eligible.membershipId === member.membershipId,
                ),
            )
          )
            throw new Error("Only a required Player can request a hint in this puzzle entry.");
        }
        const released = await tx.taleSessionEvent.count({
          where: { sessionId, blockId: block.id, eventType: "hintReleased" },
        });
        if (index < released) return null;
        if (index !== released) throw new Error("Ask for the next hint in order.");
        return appendEvent(tx, session, {
          eventType: "hintReleased",
          sourceType: "player",
          sourceId: puzzleSourceId,
          blockId: block.id,
          idempotencyKey: `puzzle-hint:${sessionId}:${block.id}:${index}`,
          payload: { assistance: "authoredHint", index },
        });
      },
      eachPlayer ? { isolationLevel: "Serializable" } : undefined,
    );
    if (event) emit(sessionId, event);
    return {
      accepted: Boolean(event),
      state: await getTaleSessionState(sessionId, token, false, authorizedPlayer, authorizedPlayerProfileId),
    };
  }
  if (
    (block.completion?.mode === "landfall" && block.blockType !== "locationObservation") ||
    ["waypointJourney", "routeJourney"].includes(block.blockType)
  )
    throw new Error("This Passage waits for its configured Landfall location outcome or fallback.");
  const request = await db.taleVerificationRequest.findFirst({
    where: { sessionId, blockId: block.id, status: "PENDING" },
    orderBy: { requestedAt: "desc" },
  });
  let selectedTarget = input.targetBlockId;
  if (block.blockType === "sequencePuzzle") {
    if (input.action !== "puzzle" || input.puzzleBlockId !== block.id)
      throw new Error("This Passage requires its own puzzle response.");
    if (eachPlayer && (!puzzleSourceId || typeof input.puzzleCrewEntryId !== "string"))
      throw new Error("An authenticated Player and the current puzzle entry are required.");
    if (!puzzleIntentSchema.safeParse(input.puzzleIntent).success)
      throw new Error("The puzzle response is incomplete.");
    const definition = puzzleDefinitionSchema.safeParse(block.configuration);
    if (!definition.success) throw new Error("This puzzle is unavailable. Contact your Captain.");
    const evidenceIds =
      definition.data.version === 2
        ? [...new Set(definition.data.strategies.flatMap(({ evidencePassageIds }) => evidencePassageIds ?? []))]
        : [];
    const visits = evidenceIds.length
      ? await db.taleSessionEvent.findMany({
          where: {
            sessionId,
            eventType: "blockEntered",
            blockId: { in: evidenceIds },
            sequence: { lte: session.currentSequence },
          },
          select: { blockId: true },
          distinct: ["blockId"],
        })
      : [];
    const recordedVariantId =
      definition.data.version === 2 && definition.data.variationSet
        ? await lastEnteredPuzzleVariant(db, sessionId, block.id)
        : undefined;
    const target = sequencePuzzleTarget(
      block,
      input.puzzleIntent,
      new Set(visits.flatMap(({ blockId }) => (blockId ? [blockId] : []))),
      puzzleVariantContextFor(snapshot, session.id)(block, recordedVariantId),
    );
    if (target === undefined) throw new Error("This puzzle is unavailable. Contact your Captain.");
    if (!target)
      return {
        accepted: false,
        state: await getTaleSessionState(sessionId, token, false, authorizedPlayer, authorizedPlayerProfileId),
      };
    selectedTarget = target;
  } else if (input.action === "puzzle") {
    throw new Error("The current Passage does not accept a puzzle response.");
  } else if (input.action === "answer") {
    if (!request || request.providerType !== "textAnswer") throw new Error("This block is not awaiting a text answer.");
    const config = parseJsonObject(request.configurationSnapshot);
    const answer = normalized(input.answer ?? "", config);
    const accepted =
      Array.isArray(config.acceptedAnswers) &&
      config.acceptedAnswers.some(
        (candidate) => typeof candidate === "string" && normalized(candidate, config) === answer,
      );
    if (!accepted) {
      const event = await db.$transaction((tx) =>
        appendEvent(tx, session, {
          eventType: "verificationRejected",
          sourceType: "player",
          blockId: block.id,
          idempotencyKey: `${input.idempotencyKey}:rejected`,
          payload: { providerType: "textAnswer" },
          verificationRequestId: request.id,
        }),
      );
      emit(sessionId, event);
      return {
        accepted: false,
        state: await getTaleSessionState(sessionId, token, false, authorizedPlayer, authorizedPlayerProfileId),
      };
    }
  } else if (input.action === "timer") {
    if (!request || request.providerType !== "timer" || !request.expiresAt || request.expiresAt > new Date())
      throw new Error("The configured wait is not complete.");
  } else if (input.action === "choice") {
    if (
      !block.connections.some(
        (connection) => connection.connectionType === "CHOICE" && connection.targetBlockId === input.targetBlockId,
      )
    )
      throw new Error("That choice is not connected to this block.");
  } else if (request?.providerType === "captainManual") throw new Error("The Captain must resolve this verification.");
  if (block.blockType === "locationObservation" && request?.providerType === "textAnswer" && input.action !== "answer")
    throw new Error("LANDFALL_OBSERVATION_RESPONSE_REQUIRED");
  const event = await db.$transaction(
    async (tx) => {
      const current = await tx.taleSession.findUniqueOrThrow({ where: { id: sessionId }, include: { version: true } });
      if (current.status !== "ACTIVE" || current.captainAuthorityState === "VACANT")
        throw new Error("This shared Voyage is in Succession Hold while Captaincy is vacant.");
      if (
        current.currentBlockId !== block.id ||
        (block.blockType === "sequencePuzzle" &&
          block.configuration.version === 2 &&
          current.currentSequence !== session.currentSequence)
      )
        throw new Error("The story has already advanced.");
      if (block.blockType === "sequencePuzzle" && block.configuration.version === 2) {
        const locked = await tx.taleSession.updateMany({
          where: {
            id: sessionId,
            currentBlockId: block.id,
            currentSequence: current.currentSequence,
            status: "ACTIVE",
            captainAuthorityState: current.captainAuthorityState,
          },
          data: { lastHeartbeatAt: new Date() },
        });
        if (!locked.count) throw new Error("The puzzle changed. Reopen the current Passage before trying again.");
      }
      if (eachPlayer) {
        if (!puzzleSourceId || !selectedTarget) throw new Error("The authenticated puzzle solution is unavailable.");
        const state = await readEachPlayerLedger(tx, sessionId, block.id);
        const crew = await activePuzzleCrew(tx, sessionId);
        const member = crew.find(({ profileId }) => profileId === puzzleSourceId);
        if (!member) throw new Error("This Player is not an active member of this Voyage.");
        const round = recordEachPlayerSolve(state, {
          entryId: input.puzzleCrewEntryId!,
          member,
          current: crew,
          resolvedTargetId: selectedTarget,
        });
        switch (round.status) {
          case "duplicate":
            return null;
          case "stale_entry":
            throw new Error("The puzzle entry changed. Reopen the Passage.");
          case "not_eligible":
            throw new Error("This Player is not part of the roster for this puzzle entry.");
          case "roster_blocked":
            throw new Error("A required Player is no longer in the Voyage roster.");
          case "route_conflict":
            throw new Error("Each required Player must complete the same outcome.");
          case "waiting":
          case "ready": {
            const receipt = await appendEvent(tx, current, {
              eventType: privatePuzzleLedgerTypes[1],
              sourceType: "player",
              sourceId: puzzleSourceId,
              blockId: block.id,
              idempotencyKey: "puzzle-solve:" + digest(JSON.stringify([state.entryId, member.membershipId])),
              correlationId: state.entryId,
              payload: round.receipt,
            });
            if (
              receipt.sessionId !== sessionId ||
              receipt.eventType !== privatePuzzleLedgerTypes[1] ||
              receipt.blockId !== block.id ||
              receipt.correlationId !== state.entryId ||
              receipt.sourceId !== puzzleSourceId ||
              receipt.payload !== JSON.stringify(round.receipt)
            )
              throw new Error("A conflicting puzzle receipt already exists.");
            if (round.status === "waiting") return receipt;
            selectedTarget = round.targetId;
            break;
          }
        }
      }
      if (block.blockType === "locationObservation") {
        const arrivals = await tx.taleSessionEvent.findMany({
          where: { sessionId, blockId: block.id, eventType: "landfallWaypointConfirmed" },
          select: { id: true, blockId: true, sequence: true, eventType: true, payload: true },
          take: 128,
        });
        if (!observationContextReached(block, arrivals)) throw new Error("LANDFALL_OBSERVATION_CONTEXT_REQUIRED");
        const responseAction =
          request?.providerType === "textAnswer"
            ? "answer"
            : request?.providerType === "timer"
              ? "timer"
              : block.connections.some((connection) => connection.connectionType === "CHOICE")
                ? "choice"
                : "confirm";
        if (input.action !== responseAction) throw new Error("LANDFALL_OBSERVATION_RESPONSE_REQUIRED");
        await appendEvent(tx, current, {
          eventType: "landfallObservationResponded",
          sourceType: "player",
          blockId: block.id,
          idempotencyKey: `${input.idempotencyKey}:observation`,
          payload: {
            worldspaceId: block.configuration.worldspaceId,
            waypointId: block.configuration.waypointId,
            response: responseAction === "confirm" ? "PLAYER_CONFIRMATION" : responseAction.toUpperCase(),
          },
          correlationId: input.idempotencyKey,
        });
      }
      if (request)
        await tx.taleVerificationRequest.update({
          where: { id: request.id },
          data: { status: "SATISFIED", resolvedAt: new Date() },
        });
      if (request)
        await appendEvent(tx, current, {
          eventType: "verificationSatisfied",
          sourceType: "player",
          blockId: block.id,
          idempotencyKey: `${input.idempotencyKey}:verified`,
          payload: { providerType: request.providerType },
          verificationRequestId: request.id,
          correlationId: input.idempotencyKey,
        });
      return completeBlock(
        tx,
        current,
        snapshot,
        block,
        "player",
        puzzleSourceId,
        input.idempotencyKey,
        selectedTarget,
      );
    },
    eachPlayer ? { isolationLevel: "Serializable" } : undefined,
  );
  if (event) emit(sessionId, event);
  return {
    accepted: true,
    state: await getTaleSessionState(sessionId, token, false, authorizedPlayer, authorizedPlayerProfileId),
  };
}

/**
 * A bounded observation is checked against the pinned Landfall definition in
 * the same One Voyage transaction that writes the durable visit. No browser
 * confidence flag or raw coordinate is stored as canonical progress.
 */
export async function submitPlayerLandfallEvidence(unchecked: unknown, playerProfileId?: string) {
  const request = playerLandfallEvidenceSchema.parse(unchecked);
  const canonicalKey = `landfall:${request.sessionId}:${request.evidenceId}`;
  const result = await db.$transaction(async (tx) => {
    const duplicate = await tx.taleSessionEvent.findUnique({ where: { idempotencyKey: canonicalKey } });
    if (duplicate) {
      const prior = (() => {
        try {
          return JSON.parse(duplicate.payload) as Record<string, unknown>;
        } catch {
          return null;
        }
      })();
      if (
        duplicate.sessionId !== request.sessionId ||
        duplicate.eventType !== "landfallWaypointConfirmed" ||
        prior?.evidenceId !== request.evidenceId ||
        prior?.waypointId !== request.waypointId ||
        prior?.worldspaceId !== request.worldspaceId
      )
        throw new Error("LANDFALL_EVIDENCE_IDENTITY_MISMATCH");
      if (playerProfileId && prior?.actorProfileId !== playerProfileId)
        throw new Error("LANDFALL_EVIDENCE_ACTOR_MISMATCH");
      const pinned = await tx.taleSession.findUniqueOrThrow({
        where: { id: request.sessionId },
        select: { publishedVersionId: true },
      });
      if (pinned.publishedVersionId !== request.publishedVersionId) throw new Error("LANDFALL_STALE_VERSION");
      return { event: duplicate, duplicate: true, advanced: false };
    }
    const session = await tx.taleSession.findUniqueOrThrow({
      where: { id: request.sessionId },
      include: { version: true },
    });
    if (session.status !== "ACTIVE" || session.previewMode || session.captainAuthorityState === "VACANT")
      throw new Error("LANDFALL_SESSION_UNAVAILABLE");
    if (identity(session) !== request.publishedVersionId) throw new Error("LANDFALL_STALE_VERSION");
    if (session.currentSequence !== request.expectedSequence) throw new CaptainCommandConflictError();
    const snapshot = snapshotOf(session);
    if (!snapshot.landfall) throw new Error("LANDFALL_DEFINITION_UNAVAILABLE");
    const events = await tx.taleSessionEvent.findMany({
      where: { sessionId: session.id, eventType: { startsWith: "landfall" } },
      orderBy: [{ sequence: "asc" }, { id: "asc" }],
      take: 2048,
      select: { id: true, blockId: true, sequence: true, eventType: true, payload: true, createdAt: true },
    });
    const block = blockById(snapshot, session.currentBlockId);
    const observationRevisit =
      block?.blockType === "locationObservation" &&
      block.configuration.worldspaceId === request.worldspaceId &&
      block.configuration.waypointId === request.waypointId &&
      !observationContextReached(block, events);
    const journey = projectLandfallJourney(snapshot.landfall, events, {
      chapterId: session.currentChapterId,
      blockId: session.currentBlockId,
      now: Date.now(),
      observationWaypointId: observationRevisit ? request.waypointId : null,
    });
    const requirement = block ? landfallCompletionOptions(block.completion ?? {}) : null;
    if (
      (request.method === "PLAYER_FALLBACK" ||
        request.sources?.some((source) => source.method === "PLAYER_FALLBACK")) &&
      requirement &&
      requirement.worldspaceId === request.worldspaceId &&
      requirement.locationId === request.waypointId &&
      !requirement.allowPlayerFallback
    )
      throw new Error("LANDFALL_PLAYER_FALLBACK_UNAVAILABLE");
    const qualified = qualifyPlayerLandfallEvidence({
      definition: snapshot.landfall,
      request,
      journey,
      now: Date.now(),
      observationRevisit,
      playerProfileId,
      minimumOutcome:
        requirement?.worldspaceId === request.worldspaceId && requirement.locationId === request.waypointId
          ? observationRevisit &&
            snapshot.landfall.waypoints.find((item) => item.id === request.waypointId)?.evidenceProfile
              .precisionProfile === "EXACT_OBJECT"
            ? "LIKELY_INSIDE"
            : requirement.requiredOutcome
          : undefined,
      minimumDwellSeconds:
        requirement?.worldspaceId === request.worldspaceId && requirement.locationId === request.waypointId
          ? requirement.dwellSeconds
          : undefined,
    });
    const event = await appendEvent(tx, session, {
      eventType: "landfallWaypointConfirmed",
      sourceType: "landfall",
      blockId: session.currentBlockId,
      idempotencyKey: canonicalKey,
      payload: {
        ...qualified,
        ...(playerProfileId ? { actorProfileId: playerProfileId, publishedVersionId: request.publishedVersionId } : {}),
      },
      correlationId: request.idempotencyKey,
    });
    const waypointJourneyComplete = Boolean(
      block?.blockType === "waypointJourney" &&
        block.configuration.worldspaceId === qualified.worldspaceId &&
        block.configuration.waypointId === qualified.waypointId,
    );
    const routeJourneyComplete = Boolean(
      block?.blockType === "routeJourney" &&
        block.configuration.worldspaceId === qualified.worldspaceId &&
        snapshot.landfall.routes.some(
          (route) =>
            route.id === block.configuration.routeId &&
            route.worldspaceId === qualified.worldspaceId &&
            route.waypointIds.every((id) => journey.visitedIds.includes(id) || id === qualified.waypointId),
        ),
    );
    const advanced = Boolean(
      waypointJourneyComplete ||
        routeJourneyComplete ||
        (requirement &&
          requirement.worldspaceId === qualified.worldspaceId &&
          requirement.locationId === qualified.waypointId &&
          landfallOutcomeSatisfies(qualified.outcome, requirement.requiredOutcome)),
    );
    const responsePending = block?.blockType === "locationObservation";
    if (advanced && block && !responsePending)
      await completeBlock(tx, session, snapshot, block, "landfall", null, canonicalKey);
    return { event, duplicate: false, advanced: advanced && !responsePending };
  });
  if (!result.duplicate) emit(request.sessionId, result.event);
  return {
    duplicate: result.duplicate,
    advanced: result.advanced,
    receipt: {
      sessionId: request.sessionId,
      evidenceId: request.evidenceId,
      publishedVersionId: request.publishedVersionId,
      waypointId: request.waypointId,
      status: "CONFIRMED" as const,
      confirmedAt: result.event.createdAt.toISOString(),
      canonicalEventId: result.event.id,
      canonicalSequence: result.event.sequence,
    },
  };
}

export const captainLandfallCommandSchema = z.strictObject({
  action: z.enum([
    "revealWaypoint",
    "revealRoute",
    "selectWaypoint",
    "selectRoute",
    "skipWaypoint",
    "confirmArrival",
    "pause",
    "resume",
  ]),
  targetId: z.string().min(1).max(191).optional(),
  reason: z.string().trim().min(1).max(500).optional(),
  expectedSequence: z.number().int().nonnegative(),
  idempotencyKey: z.string().trim().min(12).max(191),
});

/** Landfall owner command on the same Captain authority and Tale Session event stream as Helm. */
export async function captainLandfallCommand(sessionId: string, actorId: string, unchecked: unknown) {
  const command = captainLandfallCommandSchema.parse(unchecked);
  const actor = await resolveCaptainActor(actorId);
  const eventType = {
    revealWaypoint: "landfallWaypointRevealed",
    revealRoute: "landfallRouteRevealed",
    selectWaypoint: "landfallWaypointSelected",
    selectRoute: "landfallRouteSelected",
    skipWaypoint: "landfallWaypointSkipped",
    confirmArrival: "landfallWaypointConfirmed",
    pause: "landfallProgressPaused",
    resume: "landfallProgressResumed",
  }[command.action];
  const result = await db.$transaction(async (tx) => {
    const session = await tx.taleSession.findUniqueOrThrow({ where: { id: sessionId }, include: { version: true } });
    if (!hasCaptainAuthority(session, actor) || session.previewMode || session.status !== "ACTIVE")
      throw new Error("LANDFALL_CAPTAIN_AUTHORITY_UNAVAILABLE");
    const duplicate = await tx.taleSessionEvent.findUnique({ where: { idempotencyKey: command.idempotencyKey } });
    if (duplicate) {
      const prior = parseJsonObject(duplicate.payload);
      if (
        duplicate.sessionId !== sessionId ||
        duplicate.eventType !== eventType ||
        prior.action !== command.action ||
        prior.targetId !== (command.targetId ?? null) ||
        prior.reason !== command.reason ||
        duplicate.sourceId !== actor.accountId
      )
        throw new Error("LANDFALL_COMMAND_IDENTITY_MISMATCH");
      return { event: duplicate, duplicate: true };
    }
    if (session.currentSequence !== command.expectedSequence) throw new CaptainCommandConflictError();
    const snapshot = snapshotOf(session);
    if (!snapshot.landfall) throw new Error("LANDFALL_DEFINITION_UNAVAILABLE");
    const events = await tx.taleSessionEvent.findMany({
      where: { sessionId, eventType: { startsWith: "landfall" } },
      orderBy: [{ sequence: "asc" }, { id: "asc" }],
      take: 2048,
      select: { id: true, blockId: true, sequence: true, eventType: true, payload: true, createdAt: true },
    });
    const activeBlock = blockById(snapshot, session.currentBlockId);
    const observationRevisit =
      command.action === "confirmArrival" &&
      activeBlock?.blockType === "locationObservation" &&
      activeBlock.configuration.waypointId === command.targetId &&
      !observationContextReached(activeBlock, events);
    const journey = projectLandfallJourney(snapshot.landfall, events, {
      chapterId: session.currentChapterId,
      blockId: session.currentBlockId,
      observationWaypointId: observationRevisit ? command.targetId : null,
    });
    const waypoint = snapshot.landfall.waypoints.find(
      (item) => item.id === command.targetId && item.worldspaceId === journey.activeWorldspaceId,
    );
    const route = snapshot.landfall.routes.find(
      (item) => item.id === command.targetId && item.worldspaceId === journey.activeWorldspaceId,
    );
    if (["revealWaypoint", "selectWaypoint", "skipWaypoint", "confirmArrival"].includes(command.action) && !waypoint)
      throw new Error("LANDFALL_WAYPOINT_UNAVAILABLE");
    if (["revealRoute", "selectRoute"].includes(command.action) && !route)
      throw new Error("LANDFALL_ROUTE_UNAVAILABLE");
    if (
      ["selectWaypoint", "skipWaypoint", "confirmArrival"].includes(command.action) &&
      !journey.availableWaypoints.some((item) => item.id === waypoint?.id)
    )
      throw new Error("LANDFALL_WAYPOINT_NOT_RELEASED");
    if (command.action === "selectRoute" && route?.model === "HIDDEN" && !journey.revealedRouteIds.includes(route.id))
      throw new Error("LANDFALL_ROUTE_NOT_RELEASED");
    if (["skipWaypoint", "confirmArrival"].includes(command.action) && !waypoint?.evidenceProfile.allowCaptainOverride)
      throw new Error("LANDFALL_CAPTAIN_OVERRIDE_UNAVAILABLE");
    if (
      ["skipWaypoint", "confirmArrival", "selectWaypoint"].includes(command.action) &&
      journey.visitedIds.includes(waypoint!.id) &&
      !observationRevisit
    )
      throw new Error("LANDFALL_WAYPOINT_ALREADY_VISITED");
    if (["skipWaypoint", "confirmArrival"].includes(command.action) && waypoint?.id !== journey.activeWaypointId)
      throw new Error("LANDFALL_WRONG_WAYPOINT");
    if (
      command.action === "selectWaypoint" &&
      journey.activeRoute &&
      !["FLEXIBLE", "BRANCHING", "CAPTAIN_DIRECTED"].includes(journey.activeRoute.model) &&
      waypoint?.id !== journey.activeWaypointId
    )
      throw new Error("LANDFALL_ROUTE_SEQUENCE_CONFLICT");
    const activeRequirement = activeBlock ? landfallCompletionOptions(activeBlock.completion ?? {}) : null;
    if (
      ["skipWaypoint", "confirmArrival"].includes(command.action) &&
      activeRequirement &&
      activeRequirement.worldspaceId === waypoint?.worldspaceId &&
      activeRequirement.locationId === waypoint?.id &&
      !activeRequirement.allowCaptainOverride
    )
      throw new Error("LANDFALL_CAPTAIN_OVERRIDE_UNAVAILABLE");
    if (["skipWaypoint", "confirmArrival"].includes(command.action) && !command.reason)
      throw new Error("LANDFALL_CAPTAIN_REASON_REQUIRED");
    if (command.action === "pause" && journey.paused) throw new Error("LANDFALL_ALREADY_PAUSED");
    if (command.action === "resume" && !journey.paused) throw new Error("LANDFALL_NOT_PAUSED");
    const payload = {
      action: command.action,
      targetId: command.targetId ?? null,
      ...(waypoint ? { waypointId: waypoint.id, worldspaceId: waypoint.worldspaceId } : {}),
      ...(route ? { routeId: route.id, worldspaceId: route.worldspaceId } : {}),
      ...(command.reason ? { reason: command.reason } : {}),
      ...(command.action === "confirmArrival"
        ? {
            method: "CAPTAIN_CONFIRMATION",
            outcome: "CONFIRMED",
            captainAccountId: actor.accountId,
            publishedVersionId: identity(session),
            observedAt: new Date().toISOString(),
            ...(waypoint?.regionId
              ? {
                  contextualSummary: {
                    state: "CONFIRMED",
                    regionId: waypoint.regionId,
                    mapId: waypoint.mapId,
                    level:
                      snapshot.landfall.context?.regions.find((region) => region.id === waypoint.regionId)?.level ??
                      null,
                    evidenceCategories: ["CAPTAIN_CONFIRMATION"],
                    fallbackUsed: true,
                  },
                }
              : {}),
          }
        : {}),
    };
    const event = await appendEvent(tx, session, {
      eventType,
      sourceType: "captain",
      sourceId: actor.accountId,
      blockId: session.currentBlockId,
      idempotencyKey: command.idempotencyKey,
      payload,
      correlationId: command.idempotencyKey,
    });
    const block = activeBlock;
    if (block && waypoint && ["confirmArrival", "skipWaypoint"].includes(command.action)) {
      const requirement = activeRequirement;
      const currentWaypointComplete =
        block.blockType === "waypointJourney" && block.configuration.waypointId === waypoint.id;
      const routeJourneyComplete =
        block.blockType === "routeJourney" &&
        snapshot.landfall.routes.some(
          (item) =>
            item.id === block.configuration.routeId &&
            item.waypointIds.every(
              (id) => journey.visitedIds.includes(id) || journey.skippedIds.includes(id) || id === waypoint.id,
            ),
        );
      const providerComplete =
        command.action === "confirmArrival" &&
        Boolean(
          requirement &&
            requirement.allowCaptainOverride &&
            requirement.locationId === waypoint.id &&
            requirement.worldspaceId === waypoint.worldspaceId,
        );
      if (
        block.blockType !== "locationObservation" &&
        (currentWaypointComplete || routeJourneyComplete || providerComplete)
      )
        await completeBlock(tx, session, snapshot, block, "captain", actor.accountId, command.idempotencyKey);
    }
    return { event, duplicate: false };
  });
  if (!result.duplicate) emit(sessionId, result.event);
  return {
    accepted: true,
    duplicate: result.duplicate,
    canonicalEventId: result.event.id,
    canonicalSequence: result.event.sequence,
  };
}

export async function submitVerification(
  unchecked: VerificationSubmission,
  actor: { sourceType: string; sourceId?: string; expectedSequence?: number },
) {
  const submission = verificationSubmissionSchema.parse(unchecked);
  const duplicate = await db.taleVerificationEvent.findUnique({ where: { idempotencyKey: submission.idempotencyKey } });
  if (duplicate) return { duplicate: true, accepted: duplicate.accepted, rejectionReason: duplicate.rejectionReason };
  const request = await db.taleVerificationRequest.findUnique({
    where: { id: submission.verificationRequestId },
    include: { session: { include: { version: true } } },
  });
  if (!request) throw new VerificationRejectedError("unknownRequest");
  let reason: string | null = null;
  if (request.sessionId !== submission.sessionId) reason = "wrongSession";
  else if (request.session.captainAuthorityState === "VACANT") reason = "successionHold";
  else if (identity(request.session) !== submission.publishedVersionId) reason = "wrongVersion";
  else if (request.blockId !== submission.blockId || request.session.currentBlockId !== submission.blockId)
    reason = "wrongBlock";
  else if (request.status !== "PENDING") reason = "staleRequest";
  else if (new Date(submission.observedAt).getTime() < request.requestedAt.getTime() - 1000)
    reason = "staleObservation";
  else if (request.expiresAt && request.expiresAt < new Date()) reason = "expiredRequest";
  else if (
    request.providerType !== submission.providerType &&
    !["captainOverride", "simulator"].includes(actor.sourceType)
  )
    reason = "wrongProvider";
  if (reason) {
    logger.warn(
      {
        area: "chronicle-verification",
        sessionId: submission.sessionId,
        requestId: submission.verificationRequestId,
        reason,
      },
      "Verification event rejected",
    );
    await db.taleVerificationEvent.create({
      data: {
        requestId: request.id,
        eventId: submission.eventId,
        idempotencyKey: submission.idempotencyKey,
        providerType: submission.providerType,
        providerInstanceId: submission.providerInstanceId,
        result: submission.result,
        confidence: submission.confidence,
        evidence: JSON.stringify(submission.evidence ?? {}),
        observedAt: new Date(submission.observedAt),
        accepted: false,
        rejectionReason: reason,
      },
    });
    throw new VerificationRejectedError(reason);
  }
  const snapshot = snapshotOf(request.session);
  const block = blockById(snapshot, request.blockId);
  if (!block) throw new VerificationRejectedError("unknownBlock");
  const event = await db.$transaction(async (tx) => {
    await tx.taleVerificationEvent.create({
      data: {
        requestId: request.id,
        eventId: submission.eventId,
        idempotencyKey: submission.idempotencyKey,
        providerType: submission.providerType,
        providerInstanceId: submission.providerInstanceId,
        result: submission.result,
        confidence: submission.confidence,
        evidence: JSON.stringify(submission.evidence ?? {}),
        observedAt: new Date(submission.observedAt),
        accepted: true,
      },
    });
    const current = await tx.taleSession.findUniqueOrThrow({
      where: { id: request.sessionId },
      include: { version: true },
    });
    if (actor.expectedSequence !== undefined && current.currentSequence !== actor.expectedSequence)
      throw new CaptainCommandConflictError();
    if (current.captainAuthorityState === "VACANT") throw new VerificationRejectedError("successionHold");
    if (block.blockType === "locationObservation" && submission.result === "match") {
      const arrivals = await tx.taleSessionEvent.findMany({
        where: { sessionId: current.id, blockId: block.id, eventType: "landfallWaypointConfirmed" },
        select: { id: true, blockId: true, sequence: true, eventType: true, payload: true },
        take: 128,
      });
      if (!observationContextReached(block, arrivals)) throw new VerificationRejectedError("locationContextRequired");
      await appendEvent(tx, current, {
        eventType: "landfallObservationResponded",
        sourceType: actor.sourceType,
        sourceId: actor.sourceId,
        blockId: block.id,
        idempotencyKey: `${submission.idempotencyKey}:observation`,
        payload: {
          worldspaceId: block.configuration.worldspaceId,
          waypointId: block.configuration.waypointId,
          response: submission.providerType,
        },
        correlationId: submission.eventId,
      });
    }
    if (submission.result !== "match")
      return appendEvent(tx, current, {
        eventType: submission.result === "uncertain" ? "verificationUncertain" : "verificationRejected",
        sourceType: actor.sourceType,
        sourceId: actor.sourceId,
        blockId: block.id,
        idempotencyKey: `${submission.idempotencyKey}:outcome`,
        payload: { providerType: submission.providerType, confidence: submission.confidence },
        verificationRequestId: request.id,
        correlationId: submission.eventId,
      });
    await tx.taleVerificationRequest.update({
      where: { id: request.id },
      data: { status: "SATISFIED", resolvedAt: new Date(), satisfiedByEventId: submission.eventId },
    });
    await appendEvent(tx, current, {
      eventType: actor.sourceType === "captainOverride" ? "captainManualUnlock" : "verificationSatisfied",
      sourceType: actor.sourceType,
      sourceId: actor.sourceId,
      blockId: block.id,
      idempotencyKey: `${submission.idempotencyKey}:satisfied`,
      payload: { providerType: submission.providerType, confidence: submission.confidence },
      verificationRequestId: request.id,
      correlationId: submission.eventId,
    });
    return completeBlock(
      tx,
      current,
      snapshot,
      block,
      actor.sourceType,
      actor.sourceId ?? null,
      submission.idempotencyKey,
    );
  });
  emit(request.sessionId, event);
  logger.info(
    {
      area: "chronicle-verification",
      sessionId: request.sessionId,
      requestId: request.id,
      sourceType: actor.sourceType,
    },
    "Verification event accepted",
  );
  return { duplicate: false, accepted: true, rejectionReason: null };
}

export async function captainSessionAction(
  sessionId: string,
  actorId: string,
  input: {
    action:
      | "approve"
      | "reject"
      | "override"
      | "pause"
      | "resume"
      | "jump"
      | "rollback"
      | "presentation"
      | "releaseHint";
    reason?: string;
    targetBlockId?: string;
    idempotencyKey: string;
    expectedSequence?: number;
  },
) {
  const actor = await resolveCaptainActor(actorId);
  const session = await db.taleSession.findUniqueOrThrow({
    where: { id: sessionId },
    include: {
      version: true,
      verificationRequests: { where: { status: "PENDING" }, orderBy: { requestedAt: "desc" }, take: 1 },
      events: { where: { eventType: "blockEntered" }, orderBy: { sequence: "desc" }, take: 2 },
    },
  });
  if (!hasCaptainAuthority(session, actor)) throw new Error("This voyage is assigned to another Captain.");
  const snapshot = snapshotOf(session);
  const request = session.verificationRequests[0];
  if (["approve", "reject", "override"].includes(input.action)) {
    if (!request) throw new Error("This session has no pending verification request.");
    return submitVerification(
      {
        schemaVersion: 1,
        eventId: randomUUID(),
        idempotencyKey: input.idempotencyKey,
        eventType: "verification.result",
        providerType: request.providerType as VerificationProviderType,
        providerInstanceId: `captain:${actorId}`,
        sessionId,
        publishedVersionId: identity(session),
        blockId: request.blockId,
        verificationRequestId: request.id,
        observedAt: new Date().toISOString(),
        result: input.action === "reject" ? "notMatch" : "match",
        confidence: 1,
        evidence: { reason: input.reason ?? "Captain action", override: input.action === "override" },
      },
      {
        sourceType: input.action === "override" ? "captainOverride" : "captainManual",
        sourceId: actorId,
        expectedSequence: input.expectedSequence,
      },
    );
  }
  const event = await db.$transaction(async (tx) => {
    const current = await tx.taleSession.findUniqueOrThrow({ where: { id: sessionId }, include: { version: true } });
    const duplicate = await tx.taleSessionEvent.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (duplicate) return duplicate;
    if (input.expectedSequence !== undefined && current.currentSequence !== input.expectedSequence)
      throw new CaptainCommandConflictError();
    if (input.action === "pause" || input.action === "resume") {
      await tx.taleSession.update({
        where: { id: sessionId },
        data: { status: input.action === "pause" ? "PAUSED" : "ACTIVE" },
      });
      return appendEvent(tx, current, {
        eventType: input.action === "pause" ? "sessionPaused" : "sessionResumed",
        sourceType: "captain",
        sourceId: actorId,
        blockId: current.currentBlockId,
        idempotencyKey: input.idempotencyKey,
        payload: { reason: input.reason ?? null },
      });
    }
    if (input.action === "releaseHint") {
      const activeBlock = blockById(snapshotOf(current), current.currentBlockId);
      if (
        blockById(snapshot, session.currentBlockId)?.blockType === "sequencePuzzle" &&
        activeBlock?.id !== session.currentBlockId
      )
        throw new CaptainCommandConflictError();
      if (activeBlock?.blockType === "sequencePuzzle") {
        if (!hasCaptainAuthority(current, actor) || current.captainAuthorityState === "VACANT")
          throw new Error("This Voyage has no active Captain authority for the puzzle.");
        const definition = puzzleDefinitionSchema.safeParse(activeBlock.configuration);
        if (!definition.success) throw new Error("This puzzle is unavailable.");
        const locked = await tx.taleSession.updateMany({
          where: {
            id: sessionId,
            currentBlockId: activeBlock.id,
            currentSequence: input.expectedSequence ?? session.currentSequence,
            status: "ACTIVE",
            captainId: current.captainId,
            captainAccountId: current.captainAccountId,
            captainAuthorityState: current.captainAuthorityState,
          },
          data: { lastHeartbeatAt: new Date() },
        });
        if (!locked.count) throw new CaptainCommandConflictError();
        const index = await tx.taleSessionEvent.count({
          where: { sessionId, blockId: activeBlock.id, eventType: "hintReleased" },
        });
        if (index >= (definition.data.hints?.length ?? 0))
          throw new Error("This puzzle has no further authored hints.");
        return appendEvent(tx, current, {
          eventType: "hintReleased",
          sourceType: "captain",
          sourceId: actorId,
          blockId: activeBlock.id,
          idempotencyKey: input.idempotencyKey,
          payload: { privateReason: input.reason ?? null, assistance: "captainHint", index },
        });
      }
    }
    if (input.action === "presentation" || input.action === "releaseHint")
      return appendEvent(tx, current, {
        eventType: input.action === "presentation" ? "presentationTriggered" : "hintReleased",
        sourceType: "captain",
        sourceId: actorId,
        blockId: current.currentBlockId,
        idempotencyKey: input.idempotencyKey,
        payload: { reason: input.reason ?? null },
      });
    const targetId = input.action === "rollback" ? session.events[1]?.blockId : input.targetBlockId;
    const target = blockById(snapshot, targetId ?? null);
    if (!target) throw new Error("Choose a valid target block.");
    await tx.taleVerificationRequest.updateMany({
      where: { sessionId, status: "PENDING" },
      data: { status: "CANCELLED", resolvedAt: new Date() },
    });
    await tx.taleSession.update({ where: { id: sessionId }, data: { status: "ACTIVE" } });
    const audit = await appendEvent(tx, current, {
      eventType: input.action === "rollback" ? "captainRollback" : "captainJump",
      sourceType: "captain",
      sourceId: actorId,
      blockId: current.currentBlockId,
      idempotencyKey: input.idempotencyKey,
      payload: {
        fromBlockId: current.currentBlockId,
        targetBlockId: target.id,
        reason: input.reason ?? "No reason supplied",
      },
    });
    await enterBlock(tx, current, snapshot, target, "captain", actorId, input.idempotencyKey);
    return audit;
  });
  emit(sessionId, event);
  return { accepted: true };
}

export async function listCaptainSessions(actor: CanonicalCaptainActor) {
  const sessions = await db.taleSession.findMany({
    where: { previewMode: false, OR: captainAuthorityClauses(actor) },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: { tale: true, version: true, verificationRequests: { where: { status: "PENDING" }, take: 1 } },
  });
  return sessions.map((session) => ({
    id: session.id,
    taleId: session.taleId,
    taleTitle: session.tale.title,
    versionLabel: session.version?.versionLabel ?? "Draft preview",
    ownerLabel: session.ownerLabel,
    status: session.status,
    previewMode: session.previewMode,
    currentBlockId: session.currentBlockId,
    pendingVerification: session.verificationRequests[0]
      ? {
          id: session.verificationRequests[0].id,
          providerType: session.verificationRequests[0].providerType,
          requestedAt: session.verificationRequests[0].requestedAt.toISOString(),
        }
      : null,
    lastEventAt: session.updatedAt.toISOString(),
    connected: Boolean(session.lastHeartbeatAt && Date.now() - session.lastHeartbeatAt.getTime() < 45000),
  }));
}

export async function createHelperPairing(sessionId: string, deviceId: string, actorId: string) {
  const actor = await resolveCaptainActor(actorId);
  const session = await db.taleSession.findUniqueOrThrow({ where: { id: sessionId } });
  if (!hasCaptainAuthority(session, actor)) throw new Error("This Voyage is not assigned to your account.");
  if (!session.publishedVersionId || session.previewMode || !["ACTIVE", "PAUSED"].includes(session.status))
    throw new Error("Helper devices can only pair with an active published tale session.");
  const token = randomBytes(32).toString("base64url");
  const pairing = await db.taleHelperPairing.create({
    data: { sessionId, deviceId, tokenHash: digest(token), expiresAt: new Date(Date.now() + 15 * 60 * 1000) },
  });
  return { pairingId: pairing.id, token, expiresAt: pairing.expiresAt.toISOString() };
}

export async function getHelperScope(token: string) {
  const pairing = await db.taleHelperPairing.findFirst({
    where: { tokenHash: digest(token), status: "ACTIVE", revokedAt: null, expiresAt: { gt: new Date() } },
    include: {
      session: {
        include: {
          verificationRequests: { where: { status: "PENDING" }, orderBy: { requestedAt: "desc" }, take: 1 },
        },
      },
    },
  });
  if (!pairing || !pairing.session.publishedVersionId || pairing.session.previewMode)
    throw new VerificationRejectedError("invalidPairing");
  const now = new Date();
  await db.$transaction([
    db.taleHelperPairing.update({ where: { id: pairing.id }, data: { lastSeenAt: now } }),
    db.taleSession.update({ where: { id: pairing.sessionId }, data: { lastHeartbeatAt: now } }),
  ]);
  const request = pairing.session.verificationRequests[0] ?? null;
  return {
    pairing: {
      id: pairing.id,
      deviceId: pairing.deviceId,
      status: pairing.status,
      expiresAt: pairing.expiresAt.toISOString(),
      heartbeatAt: now.toISOString(),
    },
    scope: {
      sessionId: pairing.sessionId,
      sessionStatus: pairing.session.status,
      publishedVersionId: pairing.session.publishedVersionId,
      currentBlockId: pairing.session.currentBlockId,
      verificationRequest: request
        ? {
            id: request.id,
            blockId: request.blockId,
            providerType: request.providerType,
            status: request.status,
            requestedAt: request.requestedAt.toISOString(),
            expiresAt: request.expiresAt?.toISOString() ?? null,
          }
        : null,
    },
  };
}

export async function revokeHelperPairing(pairingId: string, actorId: string) {
  const actor = await resolveCaptainActor(actorId);
  const pairing = await db.taleHelperPairing.findUniqueOrThrow({
    where: { id: pairingId },
    include: { session: true },
  });
  if (!hasCaptainAuthority(pairing.session, actor)) throw new Error("This Voyage is not assigned to your account.");
  const revokedAt = new Date();
  const updated = await db.taleHelperPairing.update({
    where: { id: pairingId },
    data: { status: "REVOKED", revokedAt },
  });
  const session = pairing.session;
  const event = await db.$transaction((tx) =>
    appendEvent(tx, session, {
      eventType: "helperPairingRevoked",
      sourceType: "captain",
      sourceId: actorId,
      blockId: session.currentBlockId,
      idempotencyKey: `helper-revoke:${pairingId}`,
      payload: { pairingId, deviceId: pairing.deviceId },
    }),
  );
  emit(session.id, event);
  return { id: updated.id, status: updated.status, revokedAt: revokedAt.toISOString() };
}

export async function submitHelperVerification(token: string, submission: VerificationSubmission) {
  const pairing = await db.taleHelperPairing.findFirst({
    where: { tokenHash: digest(token), status: "ACTIVE", revokedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!pairing || pairing.sessionId !== submission.sessionId) throw new VerificationRejectedError("invalidPairing");
  await db.taleHelperPairing.update({ where: { id: pairing.id }, data: { lastSeenAt: new Date() } });
  return submitVerification(submission, { sourceType: "helper", sourceId: pairing.deviceId });
}
