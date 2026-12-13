import { z } from "zod";
import type { PublishedBlock } from "@/chronicle/types";
import { puzzleMomentsSchema } from "@/chronicle/puzzle-moments";
import {
  compositionConnectionType,
  compositionIntentSchema,
  compositionView,
  hasCompositionRoutes,
  materializePuzzleVariant,
  puzzleCompositionSchema,
  resolveComposition,
  selectPuzzleVariant,
  type PuzzleVariantContext,
} from "@/chronicle/puzzle-composition";
export { puzzleMomentsSchema, puzzleMomentRoles } from "@/chronicle/puzzle-moments";
import { puzzleMomentRoles } from "@/chronicle/puzzle-moments";

export const sequencePuzzleOutcomeTypes = ["SUCCESS", "CHOICE", "FAILURE"] as const;
const tileId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u);
const tile = z.object({ id: tileId, label: z.string().trim().min(1).max(60) }).strict();
const sequence = z.array(tileId).min(2).max(8);
const outcome = z.enum(["SUCCESS", "CHOICE"]);

function settingsMechanism(label: z.ZodString) {
  return z
    .object({
      kind: z.literal("settings"),
      positions: z
        .array(z.object({ label, options: z.array(tileId).max(8) }).strict())
        .min(2)
        .max(8),
    })
    .strict();
}

function outcomeNames(label: z.ZodString) {
  return z.object({ SUCCESS: label, CHOICE: label, FAILURE: label }).strict();
}

const hint = z.string().trim().min(1).max(500);
const playerMechanism = settingsMechanism(z.string().trim().min(1).max(80));

export const defaultPuzzleOutcomeLabels = { SUCCESS: "Solved", CHOICE: "Alternate", FAILURE: "Fallback" };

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
    mechanism: settingsMechanism(z.string().max(80)).optional(),
    hints: z.array(z.string().max(500)).max(5).optional(),
    moments: puzzleMomentsSchema.optional(),
    outcomeLabels: outcomeNames(z.string().max(80)).optional(),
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
    mechanism: playerMechanism.optional(),
    hints: z.array(hint).max(5).optional(),
    moments: puzzleMomentsSchema.optional(),
    outcomeLabels: outcomeNames(z.string().trim().min(1).max(80)).optional(),
  })
  .strict()
  .superRefine((definition, context) => {
    const ids = new Set(definition.tiles.map(({ id }) => id));
    const labels = new Set(definition.tiles.map(({ label }) => label.toLowerCase()));
    if (ids.size !== definition.tiles.length || labels.size !== definition.tiles.length) {
      context.addIssue({ code: "custom", path: ["tiles"], message: "Give every tile a distinct label and identity." });
    }
    const positions = definition.mechanism?.positions;
    if (positions) {
      if (positions.length !== definition.slots) {
        context.addIssue({
          code: "custom",
          path: ["mechanism"],
          message: "Give each input position its own settings.",
        });
      }
      for (const [index, position] of positions.entries()) {
        if (
          position.options.length < 2 ||
          new Set(position.options).size !== position.options.length ||
          position.options.some((id) => !ids.has(id))
        ) {
          context.addIssue({
            code: "custom",
            path: ["mechanism", "positions", index],
            message: "Choose at least two distinct settings from the mechanism’s options.",
          });
        }
      }
    }
    const refs = definition.moments ?? [];
    if (new Set(refs.map(({ passageId, role }) => JSON.stringify([passageId, role]))).size !== refs.length) {
      context.addIssue({
        code: "custom",
        path: ["moments"],
        message: "Each puzzle moment needs a distinct role and Passage.",
      });
    }
    if (
      definition.outcomeLabels &&
      new Set(Object.values(definition.outcomeLabels).map((label) => label.toLowerCase())).size !== 3
    ) {
      context.addIssue({
        code: "custom",
        path: ["outcomeLabels"],
        message: "Give each story outcome a distinct name.",
      });
    }
    if (!positions && definition.slots > ids.size) {
      context.addIssue({ code: "custom", path: ["slots"], message: "Use at least as many tiles as slots." });
    }
    const signatures = new Set<string>();
    const outcomes = new Set<string>();
    for (const [index, solution] of definition.solutions.entries()) {
      const signature = solution.sequence.join(",");
      if (
        solution.sequence.length !== definition.slots ||
        (positions
          ? solution.sequence.some((id, position) => !positions[position]?.options.includes(id))
          : new Set(solution.sequence).size !== definition.slots || solution.sequence.some((id) => !ids.has(id)))
      ) {
        context.addIssue({
          code: "custom",
          path: ["solutions", index],
          message: positions
            ? "Use a setting available at each position."
            : "Fill each slot with a different available tile.",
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

export const puzzleDefinitionSchema = z.discriminatedUnion("version", [sequencePuzzleSchema, puzzleCompositionSchema]);
export type PuzzleDefinition = z.infer<typeof puzzleDefinitionSchema>;

export type SequencePuzzleDefinition = z.infer<typeof sequencePuzzleSchema>;
export type PuzzleMomentRole = (typeof puzzleMomentRoles)[number];
export type SequencePuzzleOutcome = (typeof sequencePuzzleOutcomeTypes)[number];

export const sequencePuzzleIntentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("submit"), sequence }).strict(),
  z.object({ kind: z.literal("fallback") }).strict(),
]);
export type SequencePuzzleIntent = z.infer<typeof sequencePuzzleIntentSchema>;
export const puzzleIntentSchema = z.union([sequencePuzzleIntentSchema, compositionIntentSchema]);
export type PuzzleIntent = z.infer<typeof puzzleIntentSchema>;

export function resolveSequencePuzzle(
  definition: SequencePuzzleDefinition,
  input: unknown,
): SequencePuzzleOutcome | null {
  const parsed = sequencePuzzleIntentSchema.safeParse(input);
  if (!parsed.success) return null;
  const intent = parsed.data;
  if (intent.kind === "fallback") return "FAILURE";
  if (intent.sequence.length !== definition.slots) return null;
  const positions = definition.mechanism?.positions;
  if (positions && intent.sequence.some((id, index) => !positions[index]?.options.includes(id))) return null;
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
    mechanism: playerMechanism.optional(),
    hintCount: z.number().int().min(1).max(5).optional(),
    releasedHints: z.array(hint).max(5).optional(),
  })
  .strict();
export type SequencePuzzleView = z.infer<typeof sequencePuzzleViewSchema>;

export function sequencePuzzleView(
  { prompt, tiles, slots, fallbackLabel, mechanism, hints }: SequencePuzzleDefinition,
  releasedHintCount = 0,
): SequencePuzzleView {
  return {
    prompt,
    tiles,
    slots,
    fallbackLabel,
    ...(mechanism ? { mechanism } : {}),
    ...(hints?.length
      ? { hintCount: hints.length, releasedHints: hints.slice(0, Math.max(0, releasedHintCount)) }
      : {}),
  };
}

export function hasSequencePuzzleRoutes(edges: readonly { connectionType: string; targetBlockId: string }[]) {
  return (
    edges.length === sequencePuzzleOutcomeTypes.length &&
    sequencePuzzleOutcomeTypes.every((type) => edges.some((edge) => edge.connectionType === type)) &&
    new Set(edges.map((edge) => edge.targetBlockId)).size === edges.length
  );
}

export function hasPuzzleRoutes(definition: PuzzleDefinition, edges: Parameters<typeof hasCompositionRoutes>[1]) {
  return definition.version === 2 ? hasCompositionRoutes(definition, edges) : hasSequencePuzzleRoutes(edges);
}

export function puzzleView(definition: PuzzleDefinition, releasedHintCount?: number, context?: PuzzleVariantContext) {
  if (definition.version === 1) return sequencePuzzleView(definition, releasedHintCount);
  const id = selectPuzzleVariant(definition, context);
  const selected = id && materializePuzzleVariant(definition, id);
  return selected ? compositionView(selected, releasedHintCount) : null;
}

/** Undefined means the puzzle can't run. Null means a playable puzzle rejected the submitted order. */
export function sequencePuzzleRoute(
  block: PublishedBlock,
  intent: unknown,
  visited?: ReadonlySet<string>,
  context?: PuzzleVariantContext,
) {
  if (block.blockType !== "sequencePuzzle") return undefined;
  const parsed = puzzleDefinitionSchema.safeParse(block.configuration);
  if (!parsed.success || !hasPuzzleRoutes(parsed.data, block.connections)) return undefined;
  const definition = parsed.data;
  if (definition.version === 2) {
    if (block.connections.some(({ targetBlockId }) => targetBlockId === block.id)) return undefined;
    const id = selectPuzzleVariant(definition, context);
    const selected = id && materializePuzzleVariant(definition, id);
    if (!selected) return undefined;
    const outcome = resolveComposition(selected, intent, visited);
    if (!outcome) return null;
    return block.connections.find((edge) => edge.connectionType === compositionConnectionType(outcome));
  }
  const outcome = resolveSequencePuzzle(definition, intent);
  if (!outcome) return null;
  return block.connections.find((edge) => edge.connectionType === outcome);
}

export function sequencePuzzleTarget(
  block: PublishedBlock,
  intent: unknown,
  visited?: ReadonlySet<string>,
  context?: PuzzleVariantContext,
): string | null | undefined {
  const route = sequencePuzzleRoute(block, intent, visited, context);
  return route ? route.targetBlockId : route;
}
