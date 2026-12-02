import { db } from "@/lib/db";
import { getBlockDefinition } from "@/chronicle/block-registry";
import { getStudioTale, slugSchema } from "@/chronicle/studio-service";
import type { DraftValidationResult, ValidationIssue } from "@/chronicle/types";
import { drydockDraftInputFromStudio, validateDrydockDraftContracts } from "@/drydock/incremental";
import { createDrydockValidationReport } from "@/drydock/reports";
import { publishedSourceIdentity, snapshotFromStudio } from "@/chronicle/snapshot";
import { landfallAuthoringFindings } from "@/landfall/authoring";
import { validateLandfallBlockContracts } from "@/landfall/block-validation";
import { validateLandfallReferenceAssets } from "@/landfall/context-assets";
import { landfallDeploymentProviderPreflight } from "@/landfall/remote-data-deployment-server";

const futureProviders = new Set(["visionLocation", "visionObject", "watchglass", "externalWebhook"]);

export async function validateTaleDraft(taleId: string): Promise<DraftValidationResult & { autosaveVersion: number }> {
  const studio = await getStudioTale(taleId);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const error = (issue: Omit<ValidationIssue, "severity">) => errors.push({ ...issue, severity: "error" });
  const warn = (issue: Omit<ValidationIssue, "severity">) => warnings.push({ ...issue, severity: "warning" });

  if (!studio.tale.title.trim())
    error({ code: "TALE_TITLE", message: "This Chronicle needs a title.", field: "title" });
  const slug = slugSchema.safeParse(studio.tale.slug);
  if (!slug.success)
    error({
      code: "TALE_SLUG",
      message: "The Chronicle address must use lowercase letters, numbers, and hyphens.",
      field: "slug",
    });
  if (!studio.draft.chapters.length) error({ code: "NO_CHAPTERS", message: "Add at least one Chapter." });
  if (!studio.tale.coverAssetId)
    warn({ code: "NO_COVER", message: "Add cover artwork before featuring this Chronicle.", field: "coverAssetId" });
  if (!studio.tale.estimatedDuration)
    warn({
      code: "NO_DURATION",
      message: "Add an estimated duration for the Chronicle Library.",
      field: "estimatedDuration",
    });

  const assets = new Map(studio.assets.map((asset) => [asset.id, asset]));
  const allBlocks = studio.draft.chapters.flatMap((chapter) =>
    chapter.blocks.map((block) => ({ ...block, chapterId: chapter.id })),
  );
  if (studio.draft.landfall) {
    try {
      validateLandfallReferenceAssets(studio.draft.landfall, studio.assets);
    } catch {
      error({
        code: "LANDFALL_LANDMARK_REFERENCE_UNAVAILABLE",
        message: "Choose available image references from this Chronicle's library for each natural landmark.",
        field: "landfall",
      });
    }
    for (const finding of landfallAuthoringFindings(
      studio.draft.landfall,
      studio.tale.visibility,
      studio.assets,
      landfallDeploymentProviderPreflight(studio.draft.landfall),
    )) {
      const report = finding.severity === "blocker" ? error : warn;
      report({ code: finding.code, message: finding.message, field: "landfall" });
    }
    for (const map of studio.draft.landfall.maps) {
      const assetId =
        map.source.type === "ASSET_IMAGE" || map.source.type === "ASSET_VECTOR" ? map.source.assetId : null;
      if (assetId && !studio.assets.some((asset) => asset.id === assetId))
        error({
          code: "LANDFALL_MAP_ASSET_MISSING",
          message: `${map.name} uses an unavailable map asset.`,
          field: "landfall",
        });
      for (const overlay of map.overlays ?? [])
        if (!studio.assets.some((asset) => asset.id === overlay.assetId && asset.mimeType.startsWith("image/")))
          error({
            code: "LANDFALL_OVERLAY_ASSET_MISSING",
            message: `${map.name} uses an unavailable image overlay.`,
            field: "landfall",
          });
    }
  }
  for (const finding of validateLandfallBlockContracts(studio.draft.landfall, allBlocks))
    error({ code: finding.code, message: finding.message, blockId: finding.blockId, field: "landfall" });
  const blockIds = new Set(allBlocks.map((block) => block.id));
  const outgoing = new Map<string, string[]>();
  const referencedAssetIds = new Set<string>();
  let taleCompleteCount = 0;
  const drydockInput = drydockDraftInputFromStudio(
    { ...studio.draft, assets: studio.assets },
    { analysisMode: "FULL" },
  );
  const drydock = validateDrydockDraftContracts(drydockInput);
  const drydockIssuesByBlock = new Map<string, typeof drydock.issues>();
  for (const issue of drydock.issues) {
    if (!issue.location.blockId) continue;
    drydockIssuesByBlock.set(issue.location.blockId, [
      ...(drydockIssuesByBlock.get(issue.location.blockId) ?? []),
      issue,
    ]);
  }

  for (const chapter of studio.draft.chapters) {
    if (!chapter.blocks.length) {
      error({ code: "EMPTY_CHAPTER", message: `“${chapter.title}” needs an opening Passage.`, chapterId: chapter.id });
      continue;
    }
    if (!chapter.estimatedDuration)
      warn({
        code: "CHAPTER_DURATION",
        message: `“${chapter.title}” has no estimated duration.`,
        chapterId: chapter.id,
      });
    for (const block of chapter.blocks) {
      const definition = getBlockDefinition(block.blockType);
      if (!definition) {
        error({
          code: "UNKNOWN_BLOCK",
          message: `“${block.title}” uses an unrecognized Passage type.`,
          chapterId: chapter.id,
          blockId: block.id,
        });
        continue;
      }
      for (const issue of drydockIssuesByBlock.get(block.id) ?? []) {
        const add = issue.severity === "ERROR" ? error : warn;
        add({
          code: issue.code,
          message: `${block.title}: ${issue.message}`,
          category: issue.category,
          remediation: issue.remediation,
          chapterId: chapter.id,
          blockId: block.id,
          field: issue.location.fieldPath,
          ...(typeof issue.metadata?.spatialStudioHref === "string"
            ? {
                spatialStudioHref: `${issue.metadata.spatialStudioHref}&chronicle=${encodeURIComponent(taleId)}&block=${encodeURIComponent(block.id)}`,
              }
            : {}),
        });
      }
      if (block.blockType === "taleComplete") taleCompleteCount += 1;
      const provider = String(block.configuration.verificationProvider ?? block.configuration.completionMode ?? "");
      if (futureProviders.has(provider))
        error({
          code: "FUTURE_PROVIDER_ACTIVE",
          message: `${block.title} uses a verification provider that is not available yet. Choose an available provider before publishing.`,
          chapterId: chapter.id,
          blockId: block.id,
          field: "verificationProvider",
        });
      if (["riddle", "textAnswer"].includes(block.blockType)) {
        const answers = block.configuration.acceptedAnswers;
        if (!Array.isArray(answers) || !answers.some((answer) => typeof answer === "string" && answer.trim()))
          error({
            code: "NO_ANSWERS",
            message: `${block.title} needs at least one accepted answer.`,
            chapterId: chapter.id,
            blockId: block.id,
            field: "acceptedAnswers",
          });
      }
      for (const [field, mediaTypes] of Object.entries(definition.assetFields)) {
        const assetId = block.configuration[field];
        if (!assetId || typeof assetId !== "string") continue;
        const selected = assets.get(assetId);
        if (!selected) {
          error({
            code: "MISSING_ASSET",
            message: `${block.title} references an unavailable asset.`,
            chapterId: chapter.id,
            blockId: block.id,
            assetId,
            field,
          });
          continue;
        }
        referencedAssetIds.add(assetId);
        if (mediaTypes.length && !mediaTypes.includes(selected.mediaType))
          error({
            code: "ASSET_TYPE",
            message: `${selected.displayName} is not compatible with ${definition.fields.find((item) => item.key === field)?.label ?? field}.`,
            chapterId: chapter.id,
            blockId: block.id,
            assetId,
            field,
          });
        if (selected.roles.includes("CAPTAIN_ONLY_REFERENCE"))
          error({
            code: "PRIVATE_ASSET",
            message: `${selected.displayName} is Captain-only and cannot be assigned to player content.`,
            chapterId: chapter.id,
            blockId: block.id,
            assetId,
            field,
          });
        if (!selected.variants.some((variant) => variant.processingState === "READY"))
          error({
            code: "ASSET_PROCESSING",
            message: `${selected.displayName} has no ready Voyagewright Player version.`,
            chapterId: chapter.id,
            blockId: block.id,
            assetId,
            field,
          });
        if (selected.fileSize > 20 * 1024 * 1024)
          warn({
            code: "LARGE_ASSET",
            message: `${selected.displayName} is larger than 20 MB and may load slowly on mobile connections.`,
            chapterId: chapter.id,
            blockId: block.id,
            assetId,
            field,
          });
      }
      if (block.blockType === "image" && !String(block.configuration.altText ?? "").trim())
        warn({
          code: "MISSING_ALT",
          message: `${block.title} needs useful alternative text.`,
          chapterId: chapter.id,
          blockId: block.id,
          field: "altText",
        });
      if (block.blockType === "imageTransformation") {
        const alignment = block.configuration.alignment;
        if (!alignment || typeof alignment !== "object")
          warn({
            code: "NO_ALIGNMENT",
            message: `${block.title} has no saved mobile alignment setting.`,
            chapterId: chapter.id,
            blockId: block.id,
            field: "alignment",
          });
      }
      const targets = block.connections.map((connection) => connection.targetBlockId);
      outgoing.set(block.id, targets);
      for (const target of targets)
        if (!blockIds.has(target))
          error({
            code: "BROKEN_CONNECTION",
            message: `${block.title} points to a Passage that no longer exists.`,
            chapterId: chapter.id,
            blockId: block.id,
          });
      if (
        block.isEnabled &&
        !targets.length &&
        !["chapterComplete", "taleComplete"].includes(block.blockType) &&
        block !== chapter.blocks.at(-1)
      )
        error({
          code: "MISSING_DEFAULT_CONNECTION",
          message: `${block.title} has no default continuation.`,
          chapterId: chapter.id,
          blockId: block.id,
        });
      if (["choice", "locationChoice"].includes(block.blockType)) {
        const choices = block.configuration.choices;
        if (!Array.isArray(choices) || choices.length < 2)
          error({
            code: "CHOICE_COUNT",
            message: `${block.title} needs at least two choices.`,
            chapterId: chapter.id,
            blockId: block.id,
            field: "choices",
          });
        for (const choice of Array.isArray(choices) ? choices : []) {
          const target =
            choice && typeof choice === "object" ? String((choice as Record<string, unknown>).targetBlockId ?? "") : "";
          if (!blockIds.has(target))
            error({
              code: "CHOICE_TARGET",
              message: `${block.title} has a missing choice target.`,
              chapterId: chapter.id,
              blockId: block.id,
              field: "choices",
            });
        }
      }
      if (block.blockType === "condition") {
        for (const field of ["successTargetBlockId", "failureTargetBlockId"] as const)
          if (!blockIds.has(String(block.configuration[field] ?? "")))
            error({
              code: "CONDITION_TARGET",
              message: `${block.title} has a missing ${field === "successTargetBlockId" ? "success" : "failure"} target.`,
              chapterId: chapter.id,
              blockId: block.id,
              field,
            });
      }
    }
  }
  if (!taleCompleteCount)
    error({ code: "NO_TALE_COMPLETE", message: "Add a Voyage Complete Passage so the Voyage has a clear ending." });
  if (taleCompleteCount > 1)
    warn({
      code: "MULTIPLE_TALE_COMPLETE",
      message: "This Chronicle has multiple completion endpoints. Confirm that each branch is intentional.",
    });

  const entry = allBlocks[0]?.id;
  if (entry) {
    const visited = new Set<string>();
    const queue = [entry];
    while (queue.length) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const target of outgoing.get(current) ?? []) if (!visited.has(target)) queue.push(target);
    }
    for (const block of allBlocks)
      if (block.isEnabled && !visited.has(block.id)) {
        const chapter = studio.draft.chapters.find((item) => item.id === block.chapterId);
        const issue = {
          code: "UNREACHABLE_BLOCK",
          message: `${block.title} cannot be reached through the saved Chronicle flow.`,
          chapterId: block.chapterId,
          blockId: block.id,
        };
        if (chapter?.isOptional) warn(issue);
        else error(issue);
      }

    const completionIds = new Set(
      allBlocks.filter((block) => block.blockType === "taleComplete").map((block) => block.id),
    );
    const canComplete = new Set(completionIds);
    let changed = true;
    while (changed) {
      changed = false;
      for (const block of allBlocks) {
        if (canComplete.has(block.id)) continue;
        if ((outgoing.get(block.id) ?? []).some((target) => canComplete.has(target))) {
          canComplete.add(block.id);
          changed = true;
        }
      }
    }
    for (const block of allBlocks)
      if (block.isEnabled && visited.has(block.id) && !canComplete.has(block.id))
        error({
          code: "NO_COMPLETION_PATH",
          message: `${block.title} enters a branch or loop with no path to Voyage Complete.`,
          chapterId: block.chapterId,
          blockId: block.id,
        });
  }

  for (const asset of studio.assets)
    if (!referencedAssetIds.has(asset.id) && asset.id !== studio.tale.coverAssetId)
      warn({
        code: "UNUSED_ASSET",
        message: `${asset.displayName} is not used by the current Chronicle draft.`,
        assetId: asset.id,
      });

  const checkedAt = new Date();
  const staticProofComplete =
    drydock.stateAnalysis.status === "PROVEN" && drydock.graphAnalysis.proofCompleteness === "COMPLETE";
  if (!staticProofComplete)
    errors.push({
      severity: "error",
      code: "DRYDOCK_STATIC_PROOF_INCOMPLETE",
      message:
        "This Chronicle has incomplete required static proof and cannot be published until the uncertainty is resolved.",
    });
  const drydockReport = createDrydockValidationReport({
    // Phase 4 binds the static receipt to exactly the same canonical snapshot that
    // One Voyage will persist. Analysis still consumes its purpose-built input above.
    source: publishedSourceIdentity(snapshotFromStudio(studio)),
    issues: drydock.issues,
    sourceRevision: studio.draft.autosaveVersion,
    proofCompleteness: staticProofComplete ? "COMPLETE" : "INCOMPLETE_PROOF",
    analysisLimits: [
      ...(drydock.stateAnalysis.status === "PROVEN" ? [] : [`state-iterations:${drydock.stateAnalysis.iterations}`]),
      ...(drydock.graphAnalysis.proofCompleteness === "COMPLETE" ? [] : ["legacy-edge-condition-adapter-unavailable"]),
    ],
    generatedAt: checkedAt.toISOString(),
  });
  const result: DraftValidationResult = {
    valid: errors.length === 0,
    errors,
    warnings,
    checkedAt: checkedAt.toISOString(),
    drydockReport,
  };
  await db.$transaction([
    db.taleDraft.update({
      where: { id: studio.draft.id },
      data: {
        validationState: result.valid ? "VALID" : "INVALID",
        validationSummary: JSON.stringify(result),
        lastValidatedAt: checkedAt,
      },
    }),
    db.drydockValidationRun.upsert({
      where: { runId: drydockReport.runId },
      create: {
        draftId: studio.draft.id,
        runId: drydockReport.runId,
        sourceChecksum: drydockReport.sourceChecksum,
        sourceRevision: studio.draft.autosaveVersion,
        reportSchemaVersion: drydockReport.schemaVersion,
        ruleCatalogVersion: drydockReport.ruleCatalogVersion,
        status: drydockReport.status,
        proofCompleteness: drydockReport.proof.completeness,
        issueCount: drydockReport.summary.total,
        issueDigest: drydockReport.issueDigest,
        reportDigest: drydockReport.digest,
        report: JSON.stringify(drydockReport),
      },
      update: {},
    }),
  ]);
  return { ...result, autosaveVersion: studio.draft.autosaveVersion };
}
