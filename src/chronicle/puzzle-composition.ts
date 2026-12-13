import { z } from "zod";
import { puzzleMomentsSchema } from "@/chronicle/puzzle-moments";

export const puzzleId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/u);
const label = z.string().trim().min(1).max(80);
const hint = z.string().trim().min(1).max(500);
const symbols = z.array(label).min(2).max(12);
export const compositionAppearances = ["brass", "porcelain", "signal", "observatory"] as const;
export const compositionSurfaces = ["metal", "matte", "inset"] as const;
export const compositionGridWidth = 12;
export const compositionGridHeight = 16;
export const compositionLimit = 20;
const appearance = z.enum(compositionAppearances);

const component = {
  id: puzzleId,
  label,
  x: z
    .number()
    .int()
    .min(0)
    .max(compositionGridWidth - 1),
  y: z
    .number()
    .int()
    .min(0)
    .max(compositionGridHeight - 1),
  width: z.number().int().min(2).max(compositionGridWidth),
  surface: z.enum(compositionSurfaces),
  stageId: puzzleId.optional(),
};
const boundedValue = z.number().int().min(-1000).max(1000);
export const puzzleComponentSchema = z.discriminatedUnion("kind", [
  z.object({ ...component, kind: z.literal("dial"), options: symbols }).strict(),
  z.object({ ...component, kind: z.literal("switch"), options: z.tuple([label, label]).optional() }).strict(),
  z
    .object({
      ...component,
      kind: z.literal("slider"),
      min: boundedValue,
      max: boundedValue,
      step: z.number().int().min(1).max(200),
    })
    .strict(),
  z.object({ ...component, kind: z.literal("button"), options: z.tuple([label, label]).optional() }).strict(),
  z
    .object({ ...component, kind: z.literal("keypad"), options: symbols, capacity: z.number().int().min(1).max(12) })
    .strict(),
  z.object({ ...component, kind: z.literal("tiles"), options: symbols }).strict(),
  z.object({ ...component, kind: z.literal("match"), options: symbols, targets: symbols }).strict(),
  z.object({ ...component, kind: z.literal("lock"), options: symbols }).strict(),
  z.object({ ...component, kind: z.literal("note"), text: z.string().max(1000) }).strict(),
  z.object({ ...component, kind: z.literal("frame") }).strict(),
]);

export type PuzzleComponent = z.infer<typeof puzzleComponentSchema>;
export type InteractiveComponent = Exclude<PuzzleComponent, { kind: "note" | "frame" }>;
export type PuzzleComponentKind = PuzzleComponent["kind"];
export type CompositionAppearance = z.infer<typeof appearance>;

const mechanismValue = z.union([boundedValue, z.boolean(), z.array(z.number().int().min(-1).max(11)).max(12)]);
const input = z.object({ componentId: puzzleId, value: mechanismValue }).strict();
export type MechanismValue = z.infer<typeof mechanismValue>;
export type MechanismInput = z.infer<typeof input>;

const condition = input.extend({
  tolerance: z.number().int().min(1).max(1000).optional(),
  optional: z.boolean().optional(),
});
const named = z.object({ id: puzzleId, label }).strict();
const puzzleAlternative = named.extend({
  appearance,
  keypads: z
    .array(z.strictObject({ componentId: puzzleId, rotation: z.number().int().min(1).max(11) }))
    .max(compositionLimit),
});
const variationSetSchema = z.strictObject({
  version: z.literal(1),
  selection: z.discriminatedUnion("mode", [
    z.strictObject({ mode: z.literal("fixed"), id: puzzleId }),
    z.strictObject({ mode: z.literal("edition") }),
    z.strictObject({ mode: z.literal("voyage") }),
  ]),
  alternatives: z.array(puzzleAlternative).min(1).max(3),
});
const objective = named.extend({ match: z.enum(["all", "any"]), conditions: z.array(condition).max(compositionLimit) });
const strategy = named.extend({
  objectiveIds: z.array(puzzleId).max(16),
  outcomeId: puzzleId,
  evidencePassageIds: z.array(z.string().min(1).max(128)).max(12).optional(),
});
export type PuzzleObjective = z.infer<typeof objective>;

export const compositionDraftSchema = z
  .object({
    version: z.literal(2),
    participation: z.enum(["VOYAGE_PLAYER", "EACH_PLAYER"]),
    prompt: z.string().max(4000),
    appearance,
    components: z.array(puzzleComponentSchema).max(compositionLimit),
    stages: z.array(named).max(6).optional(),
    objectives: z.array(objective).max(16),
    outcomes: z.array(named).max(8),
    strategies: z.array(strategy).max(16),
    fallback: z.object({ outcomeId: puzzleId, label }).strict().optional(),
    hints: z.array(z.string().max(500)).max(5).optional(),
    moments: puzzleMomentsSchema.optional(),
    variationSet: variationSetSchema.optional(),
  })
  .strict();

export type PuzzleComposition = z.infer<typeof compositionDraftSchema>;
export type PuzzleAlternative = z.infer<typeof puzzleAlternative>;
export const originalPuzzleVariant = "original";

export function isInteractive(part: PuzzleComponent): part is InteractiveComponent {
  return part.kind !== "note" && part.kind !== "frame";
}

export function initialMechanismValue(part: InteractiveComponent): MechanismValue {
  switch (part.kind) {
    case "switch":
    case "button":
      return false;
    case "slider":
      return part.min;
    case "lock":
      return -1;
    case "match":
      return part.targets.map(() => -1);
    case "keypad":
    case "tiles":
      return [];
    case "dial":
      return 0;
  }
}

export function validMechanismValue(part: InteractiveComponent, value: MechanismValue, complete = false) {
  switch (part.kind) {
    case "switch":
    case "button":
      return typeof value === "boolean";
    case "slider":
      return (
        typeof value === "number" && value >= part.min && value <= part.max && (value - part.min) % part.step === 0
      );
    case "dial":
    case "lock":
      return (
        typeof value === "number" &&
        value >= (part.kind === "lock" && !complete ? -1 : 0) &&
        value < part.options.length
      );
    case "keypad":
      return (
        Array.isArray(value) &&
        value.length <= part.capacity &&
        (!complete || value.length > 0) &&
        value.every((index) => index >= 0 && index < part.options.length)
      );
    case "tiles":
    case "match": {
      if (!Array.isArray(value)) return false;
      const isMatch = part.kind === "match";
      const placed = value.filter((index) => index !== -1);
      const size = isMatch ? part.targets.length : part.options.length;
      return (
        (isMatch || complete ? value.length === size : value.length <= size) &&
        (!complete || placed.length === size) &&
        (isMatch || placed.length === value.length) &&
        placed.every((index) => index >= 0 && index < part.options.length) &&
        new Set(placed).size === placed.length
      );
    }
  }
}

export const puzzleCompositionSchema = compositionDraftSchema.superRefine((definition, ctx) => {
  const reject = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const stageIds = new Set(definition.stages?.map((stage) => stage.id));
  const parts = new Map(definition.components.map((part) => [part.id, part]));
  const objectives = new Set(definition.objectives.map(({ id }) => id));
  const outcomes = new Set(definition.outcomes.map(({ id }) => id));
  const usedOutcomes = new Set(definition.strategies.map(({ outcomeId }) => outcomeId));
  if (definition.fallback) usedOutcomes.add(definition.fallback.outcomeId);
  if (!definition.prompt.trim()) reject(["prompt"], "Write an objective Players can see.");
  if (!definition.strategies.length) reject(["strategies"], "Record a solution to the puzzle.");
  if (!definition.components.some(isInteractive)) reject(["components"], "Add an interactive mechanism.");
  for (const key of ["components", "stages", "objectives", "outcomes", "strategies"] as const) {
    const items = definition[key] ?? [];
    if (new Set(items.map(({ id }) => id)).size !== items.length) reject([key], "Each item needs a unique identity.");
  }
  if (new Set(definition.outcomes.map(({ label: name }) => name.toLowerCase())).size !== outcomes.size) {
    reject(["outcomes"], "Give each outcome a distinct name.");
  }
  for (const [index, part] of definition.components.entries()) {
    if (part.x + part.width > compositionGridWidth || (part.stageId && !stageIds.has(part.stageId))) {
      reject(["components", index], "Keep the component inside its design board and on an existing stage.");
    }
    if (part.kind === "slider" && (part.max <= part.min || (part.max - part.min) % part.step !== 0)) {
      reject(["components", index], "Use an increasing range with whole steps between both endpoints.");
    }
    if (part.kind === "match" && part.targets.length > part.options.length) {
      reject(["components", index], "Provide at least one item for each matching target.");
    }
  }
  for (const [index, goal] of definition.objectives.entries()) {
    const required = goal.conditions.filter(({ optional }) => !optional);
    if (
      !required.length ||
      new Set(goal.conditions.map(({ componentId }) => componentId)).size !== goal.conditions.length
    ) {
      reject(["objectives", index], "Each objective needs a required condition and distinct mechanisms.");
    }
    for (const [conditionIndex, criterion] of goal.conditions.entries()) {
      const part = parts.get(criterion.componentId);
      if (
        !part ||
        !isInteractive(part) ||
        !validMechanismValue(part, criterion.value, true) ||
        (criterion.tolerance !== undefined && part.kind !== "slider")
      ) {
        reject(
          ["objectives", index, "conditions", conditionIndex],
          "Choose a state the specified mechanism can reach.",
        );
      }
    }
  }
  const discoveries = new Set(
    definition.moments?.filter(({ role }) => role === "DISCOVER").map(({ passageId }) => passageId),
  );
  for (const [index, rule] of definition.strategies.entries()) {
    const evidence = rule.evidencePassageIds ?? [];
    if (new Set(evidence).size !== evidence.length || evidence.some((id) => !discoveries.has(id))) {
      reject(
        ["strategies", index, "evidencePassageIds"],
        "Require distinct Passages from this puzzle’s discovery moments.",
      );
    }
    if (
      !rule.objectiveIds.length ||
      new Set(rule.objectiveIds).size !== rule.objectiveIds.length ||
      rule.objectiveIds.some((id) => !objectives.has(id)) ||
      !outcomes.has(rule.outcomeId)
    ) {
      reject(["strategies", index], "Connect this solution to distinct objectives and one available outcome.");
    }
  }
  if (outcomes.size !== usedOutcomes.size || [...usedOutcomes].some((id) => !outcomes.has(id))) {
    reject(["outcomes"], "Connect every outcome to a solution or the voluntary fallback.");
  }
  if (definition.hints?.some((text) => !text.trim())) reject(["hints"], "Fill or remove blank hints.");
  const moments = definition.moments ?? [];
  if (new Set(moments.map(({ passageId, role }) => JSON.stringify([passageId, role]))).size !== moments.length) {
    reject(["moments"], "Each puzzle moment needs a distinct role and Passage.");
  }
  const variations = definition.variationSet;
  if (variations) {
    const ids = new Set([originalPuzzleVariant]);
    const boards = new Set([JSON.stringify([definition.appearance, []])]);
    for (const [index, alternative] of variations.alternatives.entries()) {
      const path = ["variationSet", "alternatives", index];
      if (ids.has(alternative.id)) reject([...path, "id"], "Each board needs a distinct identity.");
      ids.add(alternative.id);
      const keypads = new Map<string, number>();
      for (const [keypadIndex, { componentId, rotation }] of alternative.keypads.entries()) {
        const part = parts.get(componentId);
        if (
          part?.kind !== "keypad" ||
          rotation >= part.options.length ||
          new Set(part.options).size !== part.options.length ||
          keypads.has(componentId)
        ) {
          reject(
            [...path, "keypads", keypadIndex],
            "Choose one arrangement for an existing keypad with distinct symbols.",
          );
        }
        keypads.set(componentId, rotation);
      }
      const board = JSON.stringify([alternative.appearance, [...keypads].sort()]);
      if (boards.has(board)) reject(path, "Change this board's appearance or keypad arrangement.");
      boards.add(board);
    }
    if (variations.selection.mode === "fixed" && !ids.has(variations.selection.id)) {
      reject(["variationSet", "selection"], "Choose an existing board for fixed selection.");
    }
  }
});

export type PuzzleVariantContext = Readonly<{
  editionSeed: string;
  voyageSeed: string;
  blockId: string;
  recordedVariantId?: string;
}>;

/** This selection algorithm is pinned by variation-set version 1. */
export function selectPuzzleVariant(definition: PuzzleComposition, context?: PuzzleVariantContext): string | null {
  const set = definition.variationSet;
  if (!set) return originalPuzzleVariant;
  const recorded = context?.recordedVariantId;
  if (recorded !== undefined) {
    return recorded === originalPuzzleVariant || set.alternatives.some(({ id }) => id === recorded) ? recorded : null;
  }
  if (set.selection.mode === "fixed") return set.selection.id;
  if (!context) return null;
  const seed = JSON.stringify([
    "puzzle-variation-v1",
    set.selection.mode,
    context.editionSeed,
    context.blockId,
    set.selection.mode === "voyage" ? context.voyageSeed : null,
  ]);
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(seed)) hash = Math.imul(hash ^ byte, 0x01000193);
  const index = (hash >>> 0) % (set.alternatives.length + 1);
  return index === 0 ? originalPuzzleVariant : set.alternatives[index - 1].id;
}

/** A rotation is a bijection on keypad indices, including indices in every answer. */
export function materializePuzzleVariant(definition: PuzzleComposition, id: string): PuzzleComposition | null {
  if (id === originalPuzzleVariant) return definition;
  const alternative = definition.variationSet?.alternatives.find((candidate) => candidate.id === id);
  if (!alternative) return null;
  const rotations = new Map(alternative.keypads.map(({ componentId, rotation }) => [componentId, rotation]));
  const keypads = new Map<string, { size: number; rotation: number }>();
  const components = definition.components.map((part) => {
    const rotation = rotations.get(part.id);
    if (part.kind !== "keypad" || rotation === undefined || rotation >= part.options.length) return part;
    keypads.set(part.id, { size: part.options.length, rotation });
    return { ...part, options: [...part.options.slice(rotation), ...part.options.slice(0, rotation)] };
  });
  if (keypads.size !== rotations.size) return null;
  const objectives = definition.objectives.map((goal) => ({
    ...goal,
    conditions: goal.conditions.map((criterion) => {
      const keypad = keypads.get(criterion.componentId);
      if (!keypad || !Array.isArray(criterion.value)) return criterion;
      const { size, rotation } = keypad;
      return { ...criterion, value: criterion.value.map((index) => (index + size - rotation) % size) };
    }),
  }));
  return { ...definition, appearance: alternative.appearance, components, objectives };
}

export const compositionIntentSchema = z
  .object({
    kind: z.literal("compose"),
    inputs: z.array(input).max(compositionLimit),
  })
  .strict();
export type CompositionIntent = z.infer<typeof compositionIntentSchema>;

function matches(actual: MechanismValue | undefined, criterion: z.infer<typeof condition>) {
  if (typeof actual === "number" && typeof criterion.value === "number") {
    return Math.abs(actual - criterion.value) <= (criterion.tolerance ?? 0);
  }
  if (Array.isArray(actual) && Array.isArray(criterion.value)) {
    const expected = criterion.value;
    return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
  }
  return actual === criterion.value;
}

/** Strategies are tried in authored order. The response never carries an outcome or Passage identity. */
export function resolveComposition(
  definition: PuzzleComposition,
  intent: unknown,
  visited?: ReadonlySet<string>,
): string | null {
  if (
    z
      .object({ kind: z.literal("fallback") })
      .strict()
      .safeParse(intent).success
  ) {
    return definition.fallback?.outcomeId ?? null;
  }
  const parsed = compositionIntentSchema.safeParse(intent);
  if (!parsed.success) return null;
  const parts = new Map(definition.components.filter(isInteractive).map((part) => [part.id, part]));
  const values = new Map<string, MechanismValue>();
  for (const { componentId, value } of parsed.data.inputs) {
    const part = parts.get(componentId);
    if (!part || values.has(componentId) || !validMechanismValue(part, value)) return null;
    values.set(componentId, value);
  }
  if (values.size !== parts.size) return null;
  const achieved = new Set(
    definition.objectives
      .filter(({ match, conditions }) => {
        const required = conditions.filter(({ optional }) => !optional);
        const satisfied = (criterion: z.infer<typeof condition>) =>
          matches(values.get(criterion.componentId), criterion);
        return required.length > 0 && (match === "all" ? required.every(satisfied) : required.some(satisfied));
      })
      .map(({ id }) => id),
  );
  return (
    definition.strategies.find(
      ({ objectiveIds, evidencePassageIds }) =>
        objectiveIds.length > 0 &&
        objectiveIds.every((id) => achieved.has(id)) &&
        (evidencePassageIds ?? []).every((id) => visited?.has(id)),
    )?.outcomeId ?? null
  );
}

export const compositionViewSchema = z
  .object({
    version: z.literal(2),
    prompt: z.string(),
    appearance,
    components: z.array(puzzleComponentSchema).max(compositionLimit),
    stages: z.array(named).max(6).optional(),
    fallbackLabel: label.optional(),
    hintCount: z.number().int().min(1).max(5).optional(),
    releasedHints: z.array(hint).max(5).optional(),
  })
  .strict();
export type CompositionView = z.infer<typeof compositionViewSchema>;

export function compositionView(definition: PuzzleComposition, releasedHintCount = 0): CompositionView {
  const { prompt, appearance, components, stages, fallback, hints } = definition;
  const availableHints = (hints ?? []).map((text) => text.trim()).filter(Boolean);
  return {
    version: 2,
    prompt,
    appearance,
    components,
    ...(stages?.length ? { stages } : {}),
    ...(fallback ? { fallbackLabel: fallback.label } : {}),
    ...(availableHints.length
      ? { hintCount: availableHints.length, releasedHints: availableHints.slice(0, Math.max(0, releasedHintCount)) }
      : {}),
  };
}

export const compositionConnectionType = (outcomeId: string) => `PUZZLE:${outcomeId}`;

export function hasCompositionRoutes(
  definition: PuzzleComposition,
  edges: readonly {
    connectionType: string;
    targetBlockId: string;
    conditionExpression?: string | null;
  }[],
) {
  const expected = new Set(definition.outcomes.map(({ id }) => compositionConnectionType(id)));
  return (
    edges.length === expected.size &&
    edges.every(
      ({ connectionType, targetBlockId, conditionExpression }) =>
        Boolean(targetBlockId) && !conditionExpression?.trim() && expected.delete(connectionType),
    )
  );
}
