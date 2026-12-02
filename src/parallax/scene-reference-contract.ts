import { z } from "zod";
import { environmentReferenceSchema } from "./environment-reference";
import type { SpatialMoment } from "./contracts";

const id = z.string().min(1).max(128);
export const sceneReferenceSchema = z.strictObject({
  schemaVersion: z.literal(1),
  sceneDefinitionId: id,
  sceneVersionId: id,
  sceneChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  environment: environmentReferenceSchema,
  behaviorIds: z.array(id).max(64),
  transition: z.enum(["CUT", "PRESERVE_ENVIRONMENT"]),
});
export type SceneReference = z.infer<typeof sceneReferenceSchema>;

export const chronicleSceneBindingSchema = z.strictObject({
  reference: sceneReferenceSchema.extend({ transition: z.literal("CUT") }),
  trigger: z.literal("OPEN_CHRONICLE_LENS"),
  completion: z.literal("PASSAGE_RULE"),
});
export type ChronicleSceneBinding = z.infer<typeof chronicleSceneBindingSchema>;

export function referenceForRelease(
  checked: Pick<SpatialMoment, "definition" | "version">,
  transition: SceneReference["transition"],
): SceneReference {
  if (!checked.version.environment)
    throw new Error("Associate and release an Environment-bound Scene before creating a Chronicle reference.");
  return sceneReferenceSchema.parse({
    schemaVersion: 1,
    sceneDefinitionId: checked.definition.id,
    sceneVersionId: checked.version.id,
    sceneChecksum: checked.version.checksum,
    environment: checked.version.environment,
    behaviorIds: checked.version.studio?.behaviors.map((b) => b.id) ?? [],
    transition,
  });
}
