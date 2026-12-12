import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  containsInstalledCommunityReuse,
  isInstalledCommunityChronicle,
  snapshotContainsInstalledCommunityReuse,
} from "@/community/creator-installed-library";
import { getBlockDefinition } from "@/chronicle/block-registry";
import { puzzleMomentsSchema } from "@/chronicle/sequence-puzzle";
import { compositionDraftSchema } from "@/chronicle/puzzle-composition";
import { journalPresentationSchema } from "@/chronicle/journal-contract";
import type { JsonObject, StudioDraftInput } from "@/chronicle/types";
import { parseJsonObject, parsePublishedSnapshot } from "@/chronicle/types";
import { canonicalAccountForLegacyActor } from "@/wayfarer/accounts";
import { parseReusableEnvelope } from "@/studio/reusable-content";
import { spatialItemKind } from "@/parallax/contracts";
import { validateSpatialMoment } from "@/parallax/publication";
import { studioRegistryFromDrydock } from "@/drydock/contracts/registry";
import { parseStoredLandfallDefinition, validateLandfallDefinition } from "@/landfall/definition";

export const slugSchema = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens.");

export function slugify(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

const blockInputSchema = z.object({
  id: z.string().min(8).max(128),
  blockType: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  internalLabel: z.string().max(160).nullish(),
  configuration: z.record(z.string(), z.unknown()),
  presentation: journalPresentationSchema.optional(),
  completion: z.record(z.string(), z.unknown()).optional(),
  creatorNotes: z.string().max(10000).nullish(),
  isEnabled: z.boolean().optional(),
  schemaVersion: z.number().int().min(1).max(100).optional(),
  nextBlockId: z.string().min(8).max(128).nullish(),
  connections: z
    .array(
      z.object({
        targetBlockId: z.string().min(8).max(128),
        connectionType: z.string().min(1).max(80),
        label: z.string().max(400).nullish(),
        conditionExpression: z.string().max(10000).nullish(),
        orderIndex: z.number().int().min(0).max(10000).optional(),
      }),
    )
    .max(1000)
    .optional(),
});

export const studioDraftSchema = z.object({
  autosaveVersion: z.number().int().min(1),
  landfall: z.unknown().nullable().optional(),
  tale: z.object({
    title: z.string().min(1).max(160),
    slug: slugSchema,
    subtitle: z.string().max(240).nullish(),
    shortDescription: z.string().max(600).nullish(),
    longDescription: z.string().max(20000).nullish(),
    coverAssetId: z.string().max(128).nullish(),
    theme: z.string().max(80).optional(),
    visibility: z.enum(["PRIVATE", "UNLISTED", "PUBLIC"]).optional(),
    playerCountMin: z.number().int().min(1).max(20).optional(),
    playerCountMax: z.number().int().min(1).max(20).optional(),
    estimatedDuration: z.number().int().min(1).max(10000).nullish(),
    contentWarnings: z.string().max(4000).nullish(),
  }),
  chapters: z
    .array(
      z.object({
        id: z.string().min(8).max(128),
        title: z.string().min(1).max(160),
        subtitle: z.string().max(240).nullish(),
        description: z.string().max(10000).nullish(),
        coverAssetId: z.string().max(128).nullish(),
        estimatedDuration: z.number().int().min(1).max(10000).nullish(),
        isOptional: z.boolean().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
        blocks: z.array(blockInputSchema).max(1000),
      }),
    )
    .max(200),
  reusableUsage: z
    .object({
      itemId: z.string().min(8).max(128),
      versionId: z.string().min(8).max(128),
      sourceKind: z.string().min(1).max(80),
      insertedBlockIds: z.array(z.string().min(8).max(128)).max(1000),
      insertedChapterIds: z.array(z.string().min(8).max(128)).max(200),
      provenance: z.object({
        sourceOwnerId: z.string().min(1).max(128),
        sourceItemId: z.string().min(8).max(128).optional(),
        sourceVersionId: z.string().min(8).max(128).optional(),
        modified: z.boolean(),
      }),
    })
    .optional(),
});

export class DraftConflictError extends Error {
  constructor(public readonly currentVersion: number) {
    super(
      "This Chronicle changed in another window. Your unsaved changes remain in this browser. Review the latest saved draft before continuing.",
    );
  }
}

function publicAsset(asset: Awaited<ReturnType<typeof db.taleAsset.findFirstOrThrow>>) {
  return asset;
}

export async function listStudioTales(accountId: string) {
  const tales = await db.chronicle.findMany({
    where: { OR: [{ creatorAccountId: accountId }, { creatorId: accountId }] },
    orderBy: [{ archivedAt: "asc" }, { updatedAt: "desc" }],
    include: {
      drafts: { orderBy: { revisionNumber: "desc" }, take: 1 },
      versions: { orderBy: { versionNumber: "desc" }, take: 1 },
      _count: { select: { sessions: true, assets: true } },
    },
  });
  return tales.map((tale) => ({
    id: tale.id,
    slug: tale.slug,
    title: tale.title,
    subtitle: tale.subtitle,
    shortDescription: tale.shortDescription,
    coverAssetId: tale.coverAssetId,
    status: tale.archivedAt
      ? "ARCHIVED"
      : tale.latestPublishedVersionId
        ? tale.drafts[0]?.updatedAt > (tale.versions[0]?.publishedAt ?? new Date(0))
          ? "PUBLISHED_WITH_CHANGES"
          : "PUBLISHED"
        : "DRAFT",
    visibility: tale.visibility,
    updatedAt: tale.updatedAt.toISOString(),
    savedAt: tale.drafts[0]?.updatedAt.toISOString() ?? tale.updatedAt.toISOString(),
    validationState: tale.drafts[0]?.validationState ?? "NOT_VALIDATED",
    latestVersion: tale.versions[0]?.versionLabel ?? null,
    sessionCount: tale._count.sessions,
    assetCount: tale._count.assets,
  }));
}

export async function createStudioTale(
  input: {
    title: string;
    slug?: string;
    subtitle?: string;
    shortDescription?: string;
    longDescription?: string;
    theme?: string;
    playerCountMin?: number;
    playerCountMax?: number;
    estimatedDuration?: number;
    visibility?: "PRIVATE" | "UNLISTED" | "PUBLIC";
    initialChapterTitle?: string;
    creatorId: string;
  },
  transaction?: { client: Prisma.TransactionClient; creatorAccountId: string | null },
) {
  const slug = slugSchema.parse(input.slug?.trim() || slugify(input.title));
  const creatorAccountId = transaction
    ? transaction.creatorAccountId
    : await canonicalAccountForLegacyActor(input.creatorId);
  const create = async (tx: Prisma.TransactionClient) => {
    const tale = await tx.chronicle.create({
      data: {
        slug,
        title: input.title.trim(),
        subtitle: input.subtitle?.trim() || null,
        shortDescription: input.shortDescription?.trim() || null,
        longDescription: input.longDescription?.trim() || null,
        theme: input.theme ?? "CARTOGRAPHERS_TABLE",
        visibility: input.visibility ?? "PRIVATE",
        creatorId: input.creatorId,
        creatorAccountId,
        playerCountMin: input.playerCountMin ?? 1,
        playerCountMax: input.playerCountMax ?? 4,
        estimatedDuration: input.estimatedDuration ?? null,
      },
    });
    const draft = await tx.taleDraft.create({
      data: { taleId: tale.id, createdBy: input.creatorId, createdByAccountId: creatorAccountId },
    });
    await tx.taleChapter.create({
      data: { draftRevisionId: draft.id, title: input.initialChapterTitle?.trim() || "Chapter One", orderIndex: 0 },
    });
    await tx.chronicle.update({ where: { id: tale.id }, data: { currentDraftRevisionId: draft.id } });
    return { id: tale.id, slug: tale.slug, draftId: draft.id };
  };
  return transaction ? create(transaction.client) : db.$transaction(create);
}

export class StudioNoEditableDraftError extends Error {
  constructor(public readonly tale: { id: string; slug: string; title: string; subtitle: string | null }) {
    super("This Chronicle has no editable draft.");
    this.name = "StudioNoEditableDraftError";
  }
}

export async function getStudioTale(taleId: string) {
  const tale = await db.chronicle.findUniqueOrThrow({
    where: { id: taleId },
    include: {
      drafts: {
        orderBy: { revisionNumber: "desc" },
        take: 1,
        include: {
          chapters: {
            orderBy: { orderIndex: "asc" },
            include: {
              blocks: { orderBy: { orderIndex: "asc" }, include: { outgoing: { orderBy: { orderIndex: "asc" } } } },
            },
          },
        },
      },
      assets: {
        where: { deletedAt: null },
        orderBy: { updatedAt: "desc" },
        include: {
          variants: { orderBy: { createdAt: "desc" } },
          tags: { include: { tag: true } },
          roles: true,
          collectionItems: true,
        },
      },
      collections: { orderBy: { name: "asc" }, include: { items: { orderBy: { orderIndex: "asc" } } } },
      locations: { where: { archivedAt: null }, orderBy: { orderIndex: "asc" } },
      storyArtifacts: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } },
      versions: { orderBy: { versionNumber: "desc" }, include: { _count: { select: { sessions: true } } } },
    },
  });
  const draft = tale.drafts[0];
  if (!draft)
    throw new StudioNoEditableDraftError({
      id: tale.id,
      slug: tale.slug,
      title: tale.title,
      subtitle: tale.subtitle,
    });
  return {
    tale: {
      id: tale.id,
      slug: tale.slug,
      title: tale.title,
      subtitle: tale.subtitle,
      shortDescription: tale.shortDescription,
      longDescription: tale.longDescription,
      coverAssetId: tale.coverAssetId,
      theme: tale.theme,
      status: tale.status,
      visibility: tale.visibility,
      playerCountMin: tale.playerCountMin,
      playerCountMax: tale.playerCountMax,
      estimatedDuration: tale.estimatedDuration,
      contentWarnings: tale.contentWarnings,
      archivedAt: tale.archivedAt?.toISOString() ?? null,
      latestPublishedVersionId: tale.latestPublishedVersionId,
    },
    draft: {
      id: draft.id,
      landfall: parseStoredLandfallDefinition(draft.landfallDefinition),
      revisionNumber: draft.revisionNumber,
      autosaveVersion: draft.autosaveVersion,
      validationState: draft.validationState,
      validationSummary: parseJsonObject(draft.validationSummary),
      savedAt: draft.updatedAt.toISOString(),
      chapters: draft.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        subtitle: chapter.subtitle,
        description: chapter.description,
        coverAssetId: chapter.coverAssetId,
        estimatedDuration: chapter.estimatedDuration,
        isOptional: chapter.isOptional,
        metadata: parseJsonObject(chapter.metadata),
        blocks: chapter.blocks.map((block) => ({
          id: block.id,
          blockType: block.blockType,
          title: block.title,
          internalLabel: block.internalLabel,
          configuration: parseJsonObject(block.configuration),
          presentation: parseJsonObject(block.presentation),
          completion: parseJsonObject(block.completion),
          creatorNotes: block.creatorNotes,
          isEnabled: block.isEnabled,
          schemaVersion: block.schemaVersion,
          nextBlockId: block.nextBlockId,
          connections: block.outgoing.map((connection) => ({
            targetBlockId: connection.targetBlockId,
            connectionType: connection.connectionType,
            label: connection.label,
            conditionExpression: connection.conditionExpression,
            orderIndex: connection.orderIndex,
          })),
        })),
      })),
    },
    assets: tale.assets.map((asset) => ({
      ...publicAsset(asset),
      createdAt: asset.createdAt.toISOString(),
      updatedAt: asset.updatedAt.toISOString(),
      tags: asset.tags.map((link) => link.tag.name),
      roles: asset.roles.map((role) => role.role),
      variants: asset.variants.map((variant) => ({
        ...variant,
        createdAt: variant.createdAt.toISOString(),
        url: `/api/media/${asset.id}?variant=${variant.role}`,
      })),
    })),
    collections: tale.collections,
    locations: tale.locations.map((location) => ({
      ...location,
      verificationProfile: parseJsonObject(location.verificationProfile),
    })),
    artifacts: tale.storyArtifacts,
    versions: tale.versions.map((version) => ({
      id: version.id,
      versionNumber: version.versionNumber,
      versionLabel: version.versionLabel,
      publishedAt: version.publishedAt.toISOString(),
      publishedBy: version.publishedBy,
      releaseNotes: version.releaseNotes,
      isCurrent: version.isCurrent,
      activeSessions: version._count.sessions,
    })),
    registry: studioRegistryFromDrydock(),
  };
}

function json(value: unknown) {
  return JSON.stringify(value ?? {});
}

export async function saveStudioDraft(
  taleId: string,
  unchecked: StudioDraftInput,
  userId: string,
  transaction?: Prisma.TransactionClient,
) {
  const input = studioDraftSchema.parse(unchecked);
  const landfall = input.landfall == null ? input.landfall : validateLandfallDefinition(input.landfall);
  if (landfall && landfall.taleId !== taleId) throw new Error("LANDFALL_TALE_MISMATCH");
  const serializedLandfall = landfall ? JSON.stringify(landfall) : null;
  if (serializedLandfall && Buffer.byteLength(serializedLandfall, "utf8") > 1024 * 1024)
    throw new Error("LANDFALL_DEFINITION_TOO_LARGE");
  for (const chapter of input.chapters) {
    for (const block of chapter.blocks) {
      if (!getBlockDefinition(block.blockType))
        throw new Error("This Chronicle contains an unrecognized Passage type.");
    }
  }
  const save = async (tx: Prisma.TransactionClient) => {
    const tale = await tx.chronicle.findUniqueOrThrow({
      where: { id: taleId },
      include: { drafts: { orderBy: { revisionNumber: "desc" }, take: 1 } },
    });
    const draft = tale.drafts[0];
    if (!draft) throw new Error("This Chronicle has no editable draft.");
    if (
      input.tale.visibility &&
      input.tale.visibility !== "PRIVATE" &&
      tale.forkedFromVersionId &&
      (await isInstalledCommunityChronicle(taleId, tx))
    )
      throw new Error("Community Chronicle copies must remain private to preserve their published rights and credit.");
    if (
      (input.tale.visibility ?? tale.visibility) !== "PRIVATE" &&
      (await containsInstalledCommunityReuse(
        {
          taleId,
          blockIds: new Set(input.chapters.flatMap((chapter) => chapter.blocks.map((block) => block.id))),
          chapterIds: new Set(input.chapters.map((chapter) => chapter.id)),
          pendingItemId: input.reusableUsage?.itemId,
        },
        tx,
      ))
    )
      throw new Error(
        "Community content must remain private until its upstream rights and credit can be verified for publication.",
      );
    const reserved = await tx.chronicle.findFirst({
      where: { slug: input.tale.slug, id: { not: taleId } },
      select: { id: true },
    });
    if (reserved) throw new Error("That Chronicle address is already in use.");
    const claimed = await tx.taleDraft.updateMany({
      where: { id: draft.id, autosaveVersion: input.autosaveVersion },
      data: {
        autosaveVersion: { increment: 1 },
        ...(landfall !== undefined ? { landfallDefinition: serializedLandfall } : {}),
        validationState: "STALE",
        validationSummary: "{}",
        lastValidatedAt: null,
      },
    });
    if (!claimed.count) {
      const current = await tx.taleDraft.findUniqueOrThrow({
        where: { id: draft.id },
        select: { autosaveVersion: true },
      });
      throw new DraftConflictError(current.autosaveVersion);
    }
    await tx.chronicle.update({
      where: { id: taleId },
      data: {
        title: input.tale.title,
        slug: input.tale.slug,
        subtitle: input.tale.subtitle || null,
        shortDescription: input.tale.shortDescription || null,
        longDescription: input.tale.longDescription || null,
        coverAssetId: input.tale.coverAssetId || null,
        theme: input.tale.theme ?? tale.theme,
        visibility: input.tale.visibility ?? tale.visibility,
        playerCountMin: input.tale.playerCountMin ?? tale.playerCountMin,
        playerCountMax: input.tale.playerCountMax ?? tale.playerCountMax,
        estimatedDuration: input.tale.estimatedDuration ?? null,
        contentWarnings: input.tale.contentWarnings || null,
        creatorId: tale.creatorId || userId,
      },
    });
    await tx.taleChapter.deleteMany({ where: { draftRevisionId: draft.id } });
    const flattened: Array<{
      id: string;
      type: string;
      configuration: JsonObject;
      connections?: NonNullable<StudioDraftInput["chapters"]>[number]["blocks"][number]["connections"];
    }> = [];
    for (let chapterIndex = 0; chapterIndex < input.chapters.length; chapterIndex += 1) {
      const chapter = input.chapters[chapterIndex];
      const createdChapter = await tx.taleChapter.create({
        data: {
          id: chapter.id,
          draftRevisionId: draft.id,
          title: chapter.title,
          subtitle: chapter.subtitle || null,
          description: chapter.description || null,
          orderIndex: chapterIndex,
          coverAssetId: chapter.coverAssetId || null,
          estimatedDuration: chapter.estimatedDuration ?? null,
          entryBlockId: chapter.blocks[0]?.id ?? null,
          completionBlockId:
            [...chapter.blocks]
              .reverse()
              .find((block) => block.blockType === "chapterComplete" || block.blockType === "taleComplete")?.id ??
            chapter.blocks.at(-1)?.id ??
            null,
          isOptional: chapter.isOptional ?? false,
          metadata: json(chapter.metadata),
        },
      });
      for (let blockIndex = 0; blockIndex < chapter.blocks.length; blockIndex += 1) {
        const block = chapter.blocks[blockIndex];
        const canonicalConfiguration = structuredClone(block.configuration);
        if (
          block.connections &&
          ["choice", "locationChoice"].includes(block.blockType) &&
          Array.isArray(canonicalConfiguration.choices)
        ) {
          const choiceTargets = [...block.connections]
            .filter((connection) => connection.connectionType === "CHOICE")
            .sort((left, right) => (left.orderIndex ?? 0) - (right.orderIndex ?? 0));
          canonicalConfiguration.choices = canonicalConfiguration.choices.map((choice, choiceIndex) =>
            choice && typeof choice === "object"
              ? { ...(choice as JsonObject), targetBlockId: choiceTargets[choiceIndex]?.targetBlockId ?? "" }
              : choice,
          ) as JsonObject["choices"];
        }
        if (block.connections && block.blockType === "condition") {
          canonicalConfiguration.successTargetBlockId =
            block.connections.find((connection) => connection.connectionType === "SUCCESS")?.targetBlockId ?? "";
          canonicalConfiguration.failureTargetBlockId =
            block.connections.find((connection) => connection.connectionType === "FAILURE")?.targetBlockId ?? "";
        }
        await tx.storyBlock.create({
          data: {
            id: block.id,
            chapterId: createdChapter.id,
            blockType: block.blockType,
            title: block.title,
            internalLabel: block.internalLabel || null,
            orderIndex: blockIndex,
            configuration: json(canonicalConfiguration),
            presentation: json(block.presentation),
            completion: json(block.completion),
            creatorNotes: block.creatorNotes || null,
            isEnabled: block.isEnabled ?? true,
            schemaVersion: block.schemaVersion ?? 1,
          },
        });
        if (block.isEnabled !== false)
          flattened.push({
            id: block.id,
            type: block.blockType,
            configuration: canonicalConfiguration,
            connections: block.connections,
          });
      }
    }
    const allBlockIds = new Set(flattened.map((block) => block.id));
    if (input.reusableUsage) {
      const usage = input.reusableUsage;
      if (
        usage.insertedBlockIds.some((id) => !allBlockIds.has(id)) ||
        usage.insertedChapterIds.some((id) => !input.chapters.some((chapter) => chapter.id === id))
      )
        throw new Error("Reusable content provenance must refer only to Passages and Chapters in this saved draft.");
      const version = await tx.reusableAuthoringItemVersion.findFirst({
        where: { id: usage.versionId, itemId: usage.itemId, item: { ownerAccountId: userId, archivedAt: null } },
        select: { checksum: true, envelope: true, versionNumber: true, item: { select: { kind: true } } },
      });
      if (!version) throw new Error("The reusable source version is not available to this Creator.");
      const envelope: unknown = JSON.parse(version.envelope);
      let provenance: NonNullable<StudioDraftInput["reusableUsage"]>["provenance"];
      if (version.item.kind === spatialItemKind || usage.sourceKind === "SPATIAL_MOMENT") {
        const [blockId] = usage.insertedBlockIds;
        const attachment = input.chapters.flatMap((chapter) => chapter.blocks).find((passage) => passage.id === blockId)
          ?.presentation?.spatialMoment;
        if (
          version.item.kind !== spatialItemKind ||
          usage.sourceKind !== "SPATIAL_MOMENT" ||
          version.versionNumber < 1 ||
          usage.insertedBlockIds.length !== 1 ||
          usage.insertedChapterIds.length ||
          !attachment
        )
          throw new Error("The spatial source must pin one Passage attachment to an immutable version.");
        const source = validateSpatialMoment(envelope);
        const attached = validateSpatialMoment(attachment, blockId);
        if (
          source.definition.id !== usage.itemId ||
          source.definition.ownerPersonId !== userId ||
          source.version.id !== usage.versionId ||
          source.version.checksum !== version.checksum ||
          attached.definition.id !== source.definition.id ||
          attached.definition.ownerPersonId !== source.definition.ownerPersonId ||
          attached.version.id !== source.version.id ||
          attached.version.checksum !== source.version.checksum
        )
          throw new Error("The spatial source version could not be verified.");
        provenance = {
          sourceOwnerId: source.definition.ownerPersonId,
          sourceItemId: source.definition.id,
          sourceVersionId: source.version.id,
          modified: Boolean(attached.attachment.overrides.narrative),
        };
      } else {
        const source = parseReusableEnvelope(envelope);
        if (
          source.itemId !== usage.itemId ||
          source.versionId !== usage.versionId ||
          source.ownerId !== userId ||
          source.checksum !== version.checksum
        )
          throw new Error("The reusable source version could not be verified.");
        provenance = {
          ...source.attribution,
          sourceItemId: source.attribution.sourceItemId ?? source.itemId,
          sourceVersionId: source.attribution.sourceVersionId ?? source.versionId,
          modified: true,
        };
      }
      await tx.reusableAuthoringUsage.create({
        data: {
          draftId: draft.id,
          itemId: usage.itemId,
          versionId: usage.versionId,
          sourceKind: usage.sourceKind,
          insertedBlockIds: json(usage.insertedBlockIds),
          insertedChapterIds: json(usage.insertedChapterIds),
          provenance: json(provenance),
        },
      });
    }
    for (let index = 0; index < flattened.length; index += 1) {
      const block = flattened[index];
      const fallback = flattened[index + 1]?.id ?? null;
      const connections: Array<{ target: string; type: string; label?: string | null; condition?: string | null }> = [];
      if (block.type !== "taleComplete" && block.connections) {
        for (const connection of [...block.connections].sort(
          (left, right) => (left.orderIndex ?? 0) - (right.orderIndex ?? 0),
        )) {
          if (!allBlockIds.has(connection.targetBlockId))
            throw new Error("A canonical Passage connection targets a missing or disabled Passage.");
          connections.push({
            target: connection.targetBlockId,
            type: connection.connectionType,
            label: connection.label,
            condition: connection.conditionExpression,
          });
        }
      } else if (block.type === "choice" && Array.isArray(block.configuration.choices)) {
        for (const choice of block.configuration.choices as Array<Record<string, unknown>>) {
          const target = typeof choice.targetBlockId === "string" ? choice.targetBlockId : "";
          if (allBlockIds.has(target))
            connections.push({ target, type: "CHOICE", label: String(choice.label ?? "Choice") });
        }
      } else if (block.type === "condition") {
        const success = String(block.configuration.successTargetBlockId ?? "");
        const failure = String(block.configuration.failureTargetBlockId ?? "");
        if (allBlockIds.has(success))
          connections.push({ target: success, type: "SUCCESS", condition: json({ result: true }) });
        if (allBlockIds.has(failure))
          connections.push({ target: failure, type: "FAILURE", condition: json({ result: false }) });
      }
      // Terminal Passages can appear beside other endings in the same Chapter.
      // Their composition order must never become an implicit outgoing edge.
      if (!connections.length && fallback && block.type !== "sequencePuzzle" && block.type !== "taleComplete")
        connections.push({ target: fallback, type: "DEFAULT" });
      await tx.storyBlock.update({ where: { id: block.id }, data: { nextBlockId: connections[0]?.target ?? null } });
      for (let connectionIndex = 0; connectionIndex < connections.length; connectionIndex += 1) {
        const connection = connections[connectionIndex];
        await tx.blockConnection.create({
          data: {
            sourceBlockId: block.id,
            targetBlockId: connection.target,
            connectionType: connection.type,
            label: connection.label,
            conditionExpression: connection.condition,
            orderIndex: connectionIndex,
          },
        });
      }
    }
    const updated = await tx.taleDraft.findUniqueOrThrow({ where: { id: draft.id } });
    return {
      autosaveVersion: updated.autosaveVersion,
      savedAt: updated.updatedAt.toISOString(),
      validationState: updated.validationState,
    };
  };
  return transaction ? save(transaction) : db.$transaction(save);
}

export async function archiveStudioTale(taleId: string, archived: boolean) {
  return db.chronicle.update({
    where: { id: taleId },
    data: { archivedAt: archived ? new Date() : null, status: archived ? "ARCHIVED" : undefined },
  });
}

function remapPuzzleMoments(
  block: { blockType: string; configuration: JsonObject },
  passageIds: ReadonlyMap<string, string>,
): JsonObject {
  if (block.blockType !== "sequencePuzzle") return {};
  const composition = compositionDraftSchema.safeParse(block.configuration);
  const moments = puzzleMomentsSchema.safeParse(block.configuration.moments);
  if (!moments.success) return {};
  return {
    ...(composition.success
      ? {
          strategies: composition.data.strategies.map((rule) => ({
            ...rule,
            evidencePassageIds: rule.evidencePassageIds?.map((id) => passageIds.get(id) ?? id),
          })),
        }
      : {}),
    moments: moments.data.map((moment) => ({
      ...moment,
      passageId: passageIds.get(moment.passageId) ?? moment.passageId,
    })),
  };
}

export async function duplicateStudioTale(taleId: string, creatorId: string) {
  const source = await getStudioTale(taleId);
  const base = slugify(`${source.tale.slug}-copy`);
  let slug = base;
  let suffix = 2;
  while (await db.chronicle.findUnique({ where: { slug }, select: { id: true } })) slug = `${base}-${suffix++}`;
  const created = await createStudioTale({
    title: `${source.tale.title} Copy`,
    slug,
    subtitle: source.tale.subtitle ?? undefined,
    shortDescription: source.tale.shortDescription ?? undefined,
    longDescription: source.tale.longDescription ?? undefined,
    theme: source.tale.theme,
    playerCountMin: source.tale.playerCountMin,
    playerCountMax: source.tale.playerCountMax,
    estimatedDuration: source.tale.estimatedDuration ?? undefined,
    visibility: "PRIVATE",
    initialChapterTitle: source.draft.chapters[0]?.title ?? "Chapter One",
    creatorId,
  });
  const target = await getStudioTale(created.id);
  const chapterIds = new Map(source.draft.chapters.map((chapter) => [chapter.id, crypto.randomUUID()]));
  const blockIds = new Map(
    source.draft.chapters.flatMap((chapter) => chapter.blocks.map((block) => [block.id, crypto.randomUUID()] as const)),
  );
  const remapTarget = (value: unknown) =>
    typeof value === "string" && blockIds.has(value) ? blockIds.get(value) : value;
  await saveStudioDraft(
    created.id,
    {
      autosaveVersion: target.draft.autosaveVersion,
      tale: { ...source.tale, title: `${source.tale.title} Copy`, slug, visibility: "PRIVATE" },
      chapters: source.draft.chapters.map((chapter) => ({
        ...chapter,
        id: chapterIds.get(chapter.id)!,
        blocks: chapter.blocks.map((block) => ({
          ...block,
          id: blockIds.get(block.id)!,
          connections: block.connections?.map((connection) => ({
            ...connection,
            targetBlockId: blockIds.get(connection.targetBlockId) ?? connection.targetBlockId,
          })),
          configuration: {
            ...block.configuration,
            ...remapPuzzleMoments(block, blockIds),
            successTargetBlockId: remapTarget(block.configuration.successTargetBlockId),
            failureTargetBlockId: remapTarget(block.configuration.failureTargetBlockId),
            choices: Array.isArray(block.configuration.choices)
              ? block.configuration.choices.map((choice) =>
                  choice && typeof choice === "object" && !Array.isArray(choice)
                    ? { ...choice, targetBlockId: remapTarget(choice.targetBlockId) }
                    : choice,
                )
              : block.configuration.choices,
          },
        })),
      })),
    },
    creatorId,
  );
  return created;
}

export async function restorePublishedVersionToDraft(taleId: string, versionId: string, creatorId: string) {
  const [tale, version, latestDraft] = await Promise.all([
    db.chronicle.findUniqueOrThrow({ where: { id: taleId } }),
    db.publishedTaleVersion.findFirstOrThrow({ where: { id: versionId, taleId } }),
    db.taleDraft.findFirst({ where: { taleId }, orderBy: { revisionNumber: "desc" } }),
  ]);
  const snapshot = parsePublishedSnapshot(version.contentSnapshot);
  if (snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.chapters))
    throw new Error("This Chronicle version cannot be copied into the current draft.");

  if (await snapshotContainsInstalledCommunityReuse(taleId, snapshot, version.publishedAt))
    throw new Error(
      "Restoring this version as a new draft requires preserving its upstream Community rights and credit. Keep editing the existing private draft.",
    );

  const previousDraftId = tale.currentDraftRevisionId;
  const draft = await db.taleDraft.create({
    data: {
      taleId,
      revisionNumber: (latestDraft?.revisionNumber ?? 0) + 1,
      basedOnPublishedVersionId: version.id,
      landfallDefinition: snapshot.landfall ? JSON.stringify(snapshot.landfall) : null,
      createdBy: creatorId,
    },
  });
  await db.chronicle.update({ where: { id: taleId }, data: { currentDraftRevisionId: draft.id } });

  const chapterIds = new Map(snapshot.chapters.map((chapter) => [chapter.id, crypto.randomUUID()]));
  const blockIds = new Map(
    snapshot.chapters.flatMap((chapter) => chapter.blocks.map((block) => [block.id, crypto.randomUUID()] as const)),
  );
  const remapTarget = (value: unknown) =>
    typeof value === "string" && blockIds.has(value) ? blockIds.get(value) : value;
  try {
    await saveStudioDraft(
      taleId,
      {
        autosaveVersion: draft.autosaveVersion,
        tale: {
          ...snapshot.tale,
          slug: tale.slug,
          visibility: snapshot.tale.visibility as "PRIVATE" | "UNLISTED" | "PUBLIC",
        },
        chapters: snapshot.chapters.map((chapter) => ({
          ...chapter,
          id: chapterIds.get(chapter.id)!,
          blocks: chapter.blocks.map((block) => ({
            ...block,
            id: blockIds.get(block.id)!,
            connections: block.connections?.map((connection) => ({
              ...connection,
              targetBlockId: remapTarget(connection.targetBlockId) as string,
            })),
            configuration: {
              ...block.configuration,
              ...remapPuzzleMoments(block, blockIds),
              successTargetBlockId: remapTarget(block.configuration.successTargetBlockId),
              failureTargetBlockId: remapTarget(block.configuration.failureTargetBlockId),
              choices: Array.isArray(block.configuration.choices)
                ? block.configuration.choices.map((choice) =>
                    choice && typeof choice === "object" && !Array.isArray(choice)
                      ? { ...choice, targetBlockId: remapTarget(choice.targetBlockId) }
                      : choice,
                  )
                : block.configuration.choices,
            },
          })),
        })),
      },
      creatorId,
    );
  } catch (cause) {
    await db.taleDraft.delete({ where: { id: draft.id } }).catch(() => undefined);
    await db.chronicle
      .update({ where: { id: taleId }, data: { currentDraftRevisionId: previousDraftId } })
      .catch(() => undefined);
    throw cause;
  }
  return { draftId: draft.id, basedOnPublishedVersionId: version.id, revisionNumber: draft.revisionNumber };
}

export async function forkPublishedVersion(
  taleId: string,
  versionId: string,
  creatorId: string,
  transaction?: { client: Prisma.TransactionClient; creatorAccountId: string },
) {
  const creatorAccountId = transaction ? transaction.creatorAccountId : await canonicalAccountForLegacyActor(creatorId);
  const fork = async (tx: Prisma.TransactionClient) => {
    const version = await tx.publishedTaleVersion.findFirstOrThrow({ where: { id: versionId, taleId } });
    const snapshot = parsePublishedSnapshot(version.contentSnapshot);
    if (
      (await isInstalledCommunityChronicle(taleId, tx)) ||
      (await snapshotContainsInstalledCommunityReuse(taleId, snapshot, version.publishedAt, tx))
    )
      throw new Error(
        "Making another Chronicle copy requires preserving its upstream Community rights and credit. Keep editing the existing private draft.",
      );
    let slug = slugify(`${snapshot.tale.slug}-copy`);
    let suffix = 2;
    const base = slug;
    while (await tx.chronicle.findUnique({ where: { slug }, select: { id: true } })) slug = `${base}-${suffix++}`;
    const created = await createStudioTale(
      {
        title: `${snapshot.tale.title} Copy`,
        slug,
        subtitle: snapshot.tale.subtitle ?? undefined,
        shortDescription: snapshot.tale.shortDescription ?? undefined,
        longDescription: snapshot.tale.longDescription ?? undefined,
        theme: snapshot.tale.theme,
        visibility: "PRIVATE",
        playerCountMin: snapshot.tale.playerCountMin,
        playerCountMax: snapshot.tale.playerCountMax,
        estimatedDuration: snapshot.tale.estimatedDuration ?? undefined,
        initialChapterTitle: snapshot.chapters[0]?.title ?? "Chapter One",
        creatorId,
      },
      { client: tx, creatorAccountId },
    );
    await tx.chronicle.update({
      where: { id: created.id },
      data: { forkedFromTaleId: taleId, forkedFromVersionId: versionId },
    });
    const draft = await tx.taleDraft.findUniqueOrThrow({
      where: { id: created.draftId },
      select: { autosaveVersion: true },
    });
    const chapterIds = new Map(snapshot.chapters.map((chapter) => [chapter.id, crypto.randomUUID()]));
    const blockIds = new Map(
      snapshot.chapters.flatMap((chapter) => chapter.blocks.map((block) => [block.id, crypto.randomUUID()] as const)),
    );
    const remap = (value: unknown) => (typeof value === "string" && blockIds.has(value) ? blockIds.get(value) : value);
    await saveStudioDraft(
      created.id,
      {
        autosaveVersion: draft.autosaveVersion,
        tale: { ...snapshot.tale, title: `${snapshot.tale.title} Copy`, slug, visibility: "PRIVATE" },
        chapters: snapshot.chapters.map((chapter) => ({
          ...chapter,
          id: chapterIds.get(chapter.id)!,
          blocks: chapter.blocks.map((block) => ({
            ...block,
            id: blockIds.get(block.id)!,
            connections: block.connections?.map((connection) => ({
              ...connection,
              targetBlockId: blockIds.get(connection.targetBlockId) ?? connection.targetBlockId,
            })),
            configuration: {
              ...block.configuration,
              ...remapPuzzleMoments(block, blockIds),
              successTargetBlockId: remap(block.configuration.successTargetBlockId),
              failureTargetBlockId: remap(block.configuration.failureTargetBlockId),
              choices: Array.isArray(block.configuration.choices)
                ? block.configuration.choices.map((choice) =>
                    choice && typeof choice === "object" && !Array.isArray(choice)
                      ? { ...choice, targetBlockId: remap(choice.targetBlockId) }
                      : choice,
                  )
                : block.configuration.choices,
            },
          })),
        })),
      },
      creatorId,
      tx,
    );
    return { id: created.id, slug, forkedFromTaleId: taleId, forkedFromVersionId: versionId };
  };
  return transaction ? fork(transaction.client) : db.$transaction(fork);
}
