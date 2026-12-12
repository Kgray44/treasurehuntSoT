import { describe, expect, it } from "vitest";
import { puzzleView, sequencePuzzleTarget, puzzleDefinitionSchema } from "@/chronicle/sequence-puzzle";
import { materializePuzzleVariant, selectPuzzleVariant } from "@/chronicle/puzzle-composition";
import { recordedPuzzleVariants } from "@/chronicle/puzzle-variant-source";
import type { PublishedBlock } from "@/chronicle/types";

const wheel = {
  id: "wheel",
  label: "Signal wheel",
  kind: "dial",
  x: 0,
  y: 0,
  width: 4,
  surface: "metal",
  options: ["Moon", "Star"],
};
const toggle = { ...wheel, id: "switch", x: 4, label: "Power", kind: "switch", options: undefined };
const definition = {
  version: 2,
  participation: "VOYAGE_PLAYER",
  prompt: "Signal the station.",
  appearance: "brass",
  components: [wheel, toggle],
  objectives: [
    {
      id: "power-signal",
      label: "Signal sent",
      match: "all",
      conditions: [
        { componentId: "wheel", value: 1 },
        { componentId: "switch", value: true },
      ],
    },
  ],
  outcomes: [{ id: "station-replies", label: "The station replies" }],
  strategies: [
    { id: "signal", label: "Signal the station", objectiveIds: ["power-signal"], outcomeId: "station-replies" },
  ],
  hints: ["Power the radio.", "Use the star."],
  moments: [{ role: "DISCOVER", passageId: "radio-log" }],
};

function passage(
  configuration: PublishedBlock["configuration"] = definition,
  connections = [{ connectionType: "PUZZLE:station-replies", targetBlockId: "reply" }],
) {
  return {
    id: "workbench-puzzle",
    title: "Signal",
    chapterId: "workshop-chapter",
    orderIndex: 0,
    blockType: "sequencePuzzle",
    configuration,
    nextBlockId: connections[0]?.targetBlockId ?? null,
    connections: connections.map((edge, orderIndex) => ({ ...edge, orderIndex })),
  } satisfies PublishedBlock;
}

const submit = (wheelValue: number, switchValue: boolean) => ({
  kind: "compose",
  inputs: [
    { componentId: "wheel", value: wheelValue },
    { componentId: "switch", value: switchValue },
  ],
});

const keypadConfig = {
  ...definition,
  components: [{ ...wheel, kind: "keypad", options: ["Moon", "Star", "Tide"], capacity: 3 }],
  objectives: [{ ...definition.objectives[0], conditions: [{ componentId: "wheel", value: [0, 2, 0] }] }],
  variationSet: {
    version: 1,
    selection: { mode: "voyage" },
    alternatives: [
      { id: "night", label: "Night board", appearance: "signal", keypads: [{ componentId: "wheel", rotation: 1 }] },
    ],
  },
};

describe("bounded puzzle variation siblings", () => {
  const context = { editionSeed: "published-definition", blockId: "workbench-puzzle", voyageSeed: "voyage" };
  const intent = (value: number[]) => ({ kind: "compose", inputs: [{ componentId: "wheel", value }] });

  it("holds a Voyage's board constant across reconnects and permits more than one seeded board", () => {
    const parsed = puzzleDefinitionSchema.parse(keypadConfig);
    if (parsed.version !== 2) throw new Error("Expected a composed puzzle.");
    const chosen = selectPuzzleVariant(parsed, context);
    expect(selectPuzzleVariant(structuredClone(parsed), { ...context })).toBe(chosen);
    const boards = new Set(
      Array.from({ length: 32 }, (_, index) =>
        selectPuzzleVariant(parsed, { ...context, voyageSeed: `voyage-${index}` }),
      ),
    );
    expect(boards).toEqual(new Set(["original", "night"]));
    expect(sequencePuzzleTarget(passage(keypadConfig), intent([0, 2, 0]))).toBeUndefined();
    expect(puzzleView(parsed)).toBeNull();
  });

  it("uses one edition board for separate Voyages and preserves the published fixed choice", () => {
    const parsed = puzzleDefinitionSchema.parse(keypadConfig);
    if (parsed.version !== 2 || !parsed.variationSet) throw new Error("Expected authored variations.");
    parsed.variationSet.selection = { mode: "edition" };
    expect(selectPuzzleVariant(parsed, { ...context, voyageSeed: "another-voyage" })).toBe(
      selectPuzzleVariant(parsed, context),
    );
    parsed.variationSet.selection = { mode: "fixed", id: "night" };
    expect(selectPuzzleVariant(parsed)).toBe("night");
    expect(materializePuzzleVariant(parsed, "missing")).toBeNull();
  });

  it("uses the entry receipt for replay and refuses a board absent from the pinned definition", () => {
    const parsed = puzzleDefinitionSchema.parse(keypadConfig);
    if (parsed.version !== 2) throw new Error("Expected a composed puzzle.");
    const block = passage(keypadConfig);
    const receipts = recordedPuzzleVariants([
      { blockId: block.id, eventType: "blockEntered", payload: '{"puzzleVariantId":"night"}' },
      { blockId: block.id, eventType: "blockEntered", payload: "{}" },
      { blockId: block.id, eventType: "hintReleased", payload: '{"puzzleVariantId":"original"}' },
    ]);
    const replay = { ...context, editionSeed: "different-checksum", recordedVariantId: receipts.get(block.id) };
    expect(puzzleView(parsed, 0, replay)).toMatchObject({ appearance: "signal" });
    expect(sequencePuzzleTarget(block, intent([2, 1, 2]), undefined, replay)).toBe("reply");
    expect(puzzleView(parsed, 0, { ...replay, recordedVariantId: "unknown-board" })).toBeNull();
  });

  it("rotates key positions and matches the same symbols with no unreleased hints or answer data", () => {
    const fixed = {
      ...keypadConfig,
      variationSet: { ...keypadConfig.variationSet, selection: { mode: "fixed", id: "night" } },
    };
    const view = puzzleView(puzzleDefinitionSchema.parse(fixed), 1);
    expect(view).toMatchObject({ appearance: "signal", releasedHints: ["Power the radio."] });
    expect(view).toHaveProperty("components.0.options", ["Star", "Tide", "Moon"]);
    expect(view).not.toHaveProperty("objectives");
    expect(view).not.toHaveProperty("strategies");
    expect(view).not.toHaveProperty("variationSet");
    expect(JSON.stringify(view)).not.toContain("Use the star.");
    expect(sequencePuzzleTarget(passage(fixed), intent([0, 2, 0]))).toBeNull();
    expect(sequencePuzzleTarget(passage(fixed), intent([2, 1, 2]))).toBe("reply");
    expect(sequencePuzzleTarget(passage(fixed), { ...intent([0, 2, 0]), variantId: "original" })).toBeNull();
  });

  it.each([
    { ...keypadConfig.variationSet, selection: { mode: "fixed", id: "missing" } },
    { ...keypadConfig.variationSet, selection: { mode: "player" } },
    { ...keypadConfig.variationSet, alternatives: [{ ...keypadConfig.variationSet.alternatives[0], id: "original" }] },
    {
      ...keypadConfig.variationSet,
      alternatives: [
        { ...keypadConfig.variationSet.alternatives[0], keypads: [{ componentId: "wheel", rotation: 3 }] },
      ],
    },
    {
      ...keypadConfig.variationSet,
      alternatives: [
        { ...keypadConfig.variationSet.alternatives[0], keypads: [{ componentId: "removed", rotation: 1 }] },
      ],
    },
    {
      ...keypadConfig.variationSet,
      alternatives: [{ ...keypadConfig.variationSet.alternatives[0], appearance: "brass", keypads: [] }],
    },
  ])("rejects unsupported selection and invalid variation arrangements", (variationSet) => {
    expect(puzzleDefinitionSchema.safeParse({ ...keypadConfig, variationSet }).success).toBe(false);
  });
});

describe("composed Chronicle puzzles", () => {
  it("validates and resolves a mixed challenge with a single continuation", () => {
    expect(puzzleDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(sequencePuzzleTarget(passage(), submit(0, true))).toBeNull();
    expect(sequencePuzzleTarget(passage(), submit(1, true))).toBe("reply");
    expect(sequencePuzzleTarget(passage(), { kind: "fallback" })).toBeNull();
  });

  it("uses stable outcome identities even when two differently named outcomes share a destination", () => {
    const alternate = {
      ...definition,
      objectives: [
        ...definition.objectives,
        {
          id: "silent-signal",
          label: "Silent signal",
          match: "all",
          conditions: [{ componentId: "switch", value: false }],
        },
      ],
      outcomes: [...definition.outcomes, { id: "silent-reply", label: "A quiet response" }],
      strategies: [
        ...definition.strategies,
        { id: "silent", label: "Signal in silence", objectiveIds: ["silent-signal"], outcomeId: "silent-reply" },
      ],
    };
    expect(
      sequencePuzzleTarget(
        passage(alternate, [
          { connectionType: "PUZZLE:station-replies", targetBlockId: "reply" },
          { connectionType: "PUZZLE:silent-reply", targetBlockId: "reply" },
        ]),
        submit(1, false),
      ),
    ).toBe("reply");
  });

  it("requires a visit recorded by One Voyage before accepting an evidence-gated solution", () => {
    const gated = {
      ...definition,
      strategies: definition.strategies.map((rule) => ({ ...rule, evidencePassageIds: ["radio-log"] })),
    };
    const puzzle = passage(gated);
    expect(puzzleDefinitionSchema.safeParse(gated).success).toBe(true);
    expect(sequencePuzzleTarget(puzzle, submit(1, true))).toBeNull();
    expect(sequencePuzzleTarget(puzzle, submit(1, true), new Set(["unrelated"]))).toBeNull();
    expect(sequencePuzzleTarget(puzzle, submit(1, true), new Set(["radio-log"]))).toBe("reply");
    expect(sequencePuzzleTarget(puzzle, { ...submit(1, true), evidencePassageIds: ["radio-log"] })).toBeNull();
  });

  it("rejects malformed inputs, unsupported outcome requests and mismatched routes", () => {
    const correct = submit(1, true);
    expect(sequencePuzzleTarget(passage(), { ...correct, outcomeId: "station-replies" })).toBeNull();
    expect(sequencePuzzleTarget(passage(), { ...correct, inputs: [...correct.inputs, correct.inputs[0]] })).toBeNull();
    expect(sequencePuzzleTarget(passage(), submit(2, true))).toBeNull();
    expect(sequencePuzzleTarget(passage(definition, []), correct)).toBeUndefined();
    expect(
      sequencePuzzleTarget(passage(definition, [{ connectionType: "PUZZLE:wrong", targetBlockId: "reply" }]), correct),
    ).toBeUndefined();
  });

  it("rejects unreachable rule values and stale mechanism references at publication", () => {
    for (const conditions of [
      [{ componentId: "wheel", value: 8 }],
      [{ componentId: "obsoleted-switch", value: true }],
    ]) {
      const objectives = [{ ...definition.objectives[0], conditions }];
      expect(puzzleDefinitionSchema.safeParse({ ...definition, objectives }).success).toBe(false);
    }
  });

  it("projects only the playable composition and released hints", async () => {
    const parsed = puzzleDefinitionSchema.parse(definition);
    if (parsed.version !== 2) throw new Error("Expected a composed definition");
    const { compositionView, compositionViewSchema } = await import("@/chronicle/puzzle-composition");
    const view = compositionView(parsed, 1);
    expect(compositionViewSchema.parse(view)).toEqual(view);
    expect(view.releasedHints).toEqual(["Power the radio."]);
    expect(view).not.toHaveProperty("objectives");
    expect(view).not.toHaveProperty("outcomes");
    expect(view).not.toHaveProperty("strategies");
    expect(view).not.toHaveProperty("moments");
    expect(JSON.stringify(view)).not.toContain("Use the star.");
  });
});
