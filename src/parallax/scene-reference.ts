import { canonicalChecksum } from "@/drydock/canonical";
import {
  chronicleSceneBindingSchema,
  referenceForRelease,
  sceneReferenceSchema,
  type SceneReference,
} from "./scene-reference-contract";
import { validateSpatialMoment } from "./publication";
import type { SpatialMoment } from "./contracts";

export { sceneReferenceSchema, type SceneReference } from "./scene-reference-contract";

export function sceneReference(
  moment: SpatialMoment,
  transition: SceneReference["transition"] = "CUT",
): SceneReference {
  return referenceForRelease(validateSpatialMoment(moment), transition);
}

export function bindChronicleScene(moment: SpatialMoment) {
  return chronicleSceneBindingSchema.parse({
    reference: sceneReference(moment),
    trigger: "OPEN_CHRONICLE_LENS",
    completion: "PASSAGE_RULE",
  });
}

export function validateSceneReference(raw: unknown, moment: SpatialMoment) {
  const reference = sceneReferenceSchema.parse(raw);
  const expected = sceneReference(moment, reference.transition);
  if (canonicalChecksum(reference) !== canonicalChecksum(expected))
    throw new Error("Scene reference does not match its immutable release.");
  return reference;
}
