import { parseJsonObject, type PublishedBlock, type PublishedTaleSnapshot } from "@/chronicle/types";
import { drydockSimulationSourceChecksum } from "@/drydock/simulation/source";

export function puzzleVariantContextFor(snapshot: PublishedTaleSnapshot, voyageSeed: string) {
  let editionSeed: string | undefined;
  return (block: PublishedBlock, recordedVariantId?: string) => {
    if (block.blockType !== "sequencePuzzle" || !block.configuration.variationSet) return undefined;
    editionSeed ??= drydockSimulationSourceChecksum(snapshot);
    return { blockId: block.id, editionSeed, voyageSeed, recordedVariantId };
  };
}

export function recordedPuzzleVariant(payload: string | null | undefined): string | undefined {
  const { puzzleVariantId } = parseJsonObject(payload);
  return typeof puzzleVariantId === "string" ? puzzleVariantId : undefined;
}

export function recordedPuzzleVariants(
  events: readonly { blockId: string | null; eventType: string; payload: string }[],
): ReadonlyMap<string, string> {
  const variants = new Map<string, string>();
  for (const event of events) {
    if (!event.blockId || event.eventType !== "blockEntered") continue;
    const variant = recordedPuzzleVariant(event.payload);
    if (variant !== undefined) variants.set(event.blockId, variant);
  }
  return variants;
}
