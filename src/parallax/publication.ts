import { canonicalChecksum } from "@/drydock/canonical";
import { spatialMomentSchema, versionContentSchema, type SpatialMoment } from "./contracts";
import { validateSpatialAuthoring } from "./studio-validation";
import { referenceForRelease } from "./scene-reference-contract";

export function materializeSpatialVersion(input: unknown) {
  const content = versionContentSchema.parse(input);
  return { ...content, checksum: canonicalChecksum(content) };
}
/** Embedded published capsule: immutable via the existing Chronicle snapshot, no library lookup at runtime. */
export function validateSpatialMoment(input: unknown, blockId?: string): SpatialMoment {
  const moment = spatialMomentSchema.parse(input);
  const { checksum, ...content } = moment.version;
  if (canonicalChecksum(content) !== checksum) throw new Error("PARALLAX_VERSION_CHECKSUM_INVALID");
  if (blockId && moment.attachment.storyMomentId !== blockId) throw new Error("PARALLAX_ATTACHMENT_BLOCK_MISMATCH");
  if (moment.version.studio && validateSpatialAuthoring(moment.version).some((i) => i.severity === "ERROR"))
    throw new Error("PARALLAX_AUTHORING_VALIDATION_FAILED");
  const binding = moment.attachment.sceneBinding;
  if (
    binding &&
    canonicalChecksum(binding.reference) !==
      canonicalChecksum(referenceForRelease(moment, binding.reference.transition))
  )
    throw new Error("Scene reference does not match its immutable release.");
  return moment;
}
export function validatePublishedSpatialMoments(snapshot: {
  chapters: { blocks: { id: string; presentation?: Record<string, unknown> }[] }[];
}) {
  for (const chapter of snapshot.chapters)
    for (const block of chapter.blocks) {
      const moment = block.presentation?.spatialMoment;
      if (moment !== undefined) validateSpatialMoment(moment, block.id);
    }
}
