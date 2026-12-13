import { describe, expect, it } from "vitest";
import { sequencePuzzleTarget, puzzleDefinitionSchema } from "@/chronicle/sequence-puzzle";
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
  configuration = definition,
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
