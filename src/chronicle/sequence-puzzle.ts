import { z } from "zod";
import type { PublishedBlock } from "@/chronicle/types";

export const sequencePuzzleOutcomeTypes = ["SUCCESS", "CHOICE", "FAILURE"] as const;
const tileId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u);
const tile = z.object({ id: tileId, label: z.string().trim().min(1).max(60) }).strict();
const sequence = z.array(tileId).min(2).max(8);
const outcome = z.enum(["SUCCESS", "CHOICE"]);

export const sequencePuzzleDraftSchema = z
  .object({
    version: z.literal(1),
    participation: z.literal("VOYAGE_PLAYER"),
    prompt: z.string().max(4000),
    tiles: z
      .array(z.object({ id: tileId, label: z.string().max(60) }).strict())
      .min(2)
      .max(8),
    slots: z.number().int().min(2).max(8),
    solutions: z
      .array(z.object({ sequence: z.array(z.union([tileId, z.literal("")])).max(8), outcome }).strict())
      .min(2)
      .max(16),
    fallbackLabel: z.string().max(120),
  })
  .strict();

export const sequencePuzzleSchema = z
  .object({
    version: z.literal(1),
    participation: z.literal("VOYAGE_PLAYER"),
    prompt: z.string().trim().min(1).max(4000),
    tiles: z.array(tile).min(2).max(8),
    slots: z.number().int().min(2).max(8),
    solutions: z.array(z.object({ sequence, outcome }).strict()).min(2).max(16),
    fallbackLabel: z.string().trim().min(1).max(120),
  })
  .strict()
  .superRefine((definition, context) => {
    const ids = new Set(definition.tiles.map(({ id }) => id));
    const labels = new Set(definition.tiles.map(({ label }) => label.toLowerCase()));
    if (ids.size !== definition.tiles.length || labels.size !== definition.tiles.length) {
      context.addIssue({ code: "custom", path: ["tiles"], message: "Give every tile a distinct label and identity." });
    }
    if (definition.slots > ids.size) {
      context.addIssue({ code: "custom", path: ["slots"], message: "Use at least as many tiles as slots." });
    }
    const signatures = new Set<string>();
    const outcomes = new Set<string>();
    for (const [index, solution] of definition.solutions.entries()) {
      const signature = solution.sequence.join(",");
      if (
        solution.sequence.length !== definition.slots ||
        new Set(solution.sequence).size !== definition.slots ||
        solution.sequence.some((id) => !ids.has(id))
      ) {
        context.addIssue({
          code: "custom",
          path: ["solutions", index],
          message: "Fill each slot with a different available tile.",
        });
      }
      if (signatures.has(signature)) {
        context.addIssue({
          code: "custom",
          path: ["solutions", index],
          message: "Each accepted order must be distinct.",
        });
      }
      signatures.add(signature);
      outcomes.add(solution.outcome);
    }
    if (outcomes.size !== 2) {
      context.addIssue({
        code: "custom",
        path: ["solutions"],
        message: "Author a solved order and an alternate order.",
      });
    }
  });

export type SequencePuzzleDefinition = z.infer<typeof sequencePuzzleSchema>;
export type SequencePuzzleOutcome = (typeof sequencePuzzleOutcomeTypes)[number];

export const sequencePuzzleIntentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("submit"), sequence }).strict(),
  z.object({ kind: z.literal("fallback") }).strict(),
]);
export type SequencePuzzleIntent = z.infer<typeof sequencePuzzleIntentSchema>;

export function resolveSequencePuzzle(
  definition: SequencePuzzleDefinition,
  input: unknown,
): SequencePuzzleOutcome | null {
  const parsed = sequencePuzzleIntentSchema.safeParse(input);
  if (!parsed.success) return null;
  const intent = parsed.data;
  if (intent.kind === "fallback") return "FAILURE";
  if (intent.sequence.length !== definition.slots) return null;
  return (
    definition.solutions.find((solution) => solution.sequence.every((id, index) => id === intent.sequence[index]))
      ?.outcome ?? null
  );
}

export const sequencePuzzleViewSchema = z
  .object({
    prompt: z.string(),
    tiles: z.array(tile),
    slots: z.number().int().min(2).max(8),
    fallbackLabel: z.string(),
  })
  .strict();
export type SequencePuzzleView = z.infer<typeof sequencePuzzleViewSchema>;

export function sequencePuzzleView({
  prompt,
  tiles,
  slots,
  fallbackLabel,
}: SequencePuzzleDefinition): SequencePuzzleView {
  return { prompt, tiles, slots, fallbackLabel };
}

export function hasSequencePuzzleRoutes(edges: readonly { connectionType: string; targetBlockId: string }[]) {
  return (
    edges.length === sequencePuzzleOutcomeTypes.length &&
    sequencePuzzleOutcomeTypes.every((type) => edges.some((edge) => edge.connectionType === type)) &&
    new Set(edges.map((edge) => edge.targetBlockId)).size === edges.length
  );
}

/** Undefined means the puzzle can't run. Null means a playable puzzle rejected the submitted order. */
export function sequencePuzzleTarget(block: PublishedBlock, intent: unknown): string | null | undefined {
  if (block.blockType !== "sequencePuzzle" || !hasSequencePuzzleRoutes(block.connections)) return undefined;
  const parsed = sequencePuzzleSchema.safeParse(block.configuration);
  if (!parsed.success) return undefined;
  const outcome = resolveSequencePuzzle(parsed.data, intent);
  if (!outcome) return null;
  return block.connections.find((edge) => edge.connectionType === outcome)?.targetBlockId;
}
