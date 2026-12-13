import { describe, expect, it } from "vitest";
import { blockTypeIds } from "@/chronicle/block-registry";
import { planCanonicalCompletion, type CanonicalRuntimeState } from "@/chronicle/runtime-semantics";
import type { PublishedBlock, PublishedTaleSnapshot } from "@/chronicle/types";
import { getDrydockBlockContract } from "@/drydock/contracts/registry";
import { parseDrydockBlock, runtimeCompatibilityProjection } from "@/drydock/contracts/parser";
import { runDrydockScenario } from "@/drydock/simulation/engine";
import { createDrydockCoverageReport, createDrydockScenarioSuggestions } from "@/drydock/simulation/coverage";
import type { DrydockScenario, DrydockScenarioInput } from "@/drydock/simulation/model";
import { drydockSimulationSourceChecksum } from "@/drydock/simulation/source";
import { puzzleView, puzzleDefinitionSchema } from "@/chronicle/sequence-puzzle";
import { puzzleVariantContextFor } from "@/chronicle/puzzle-variant-source";

const finish = (): PublishedBlock => ({
  id: "finish",
  chapterId: "chapter",
  blockType: "taleComplete",
  title: "Finish",
  configuration: {},
  presentation: {},
  completion: { mode: "playerConfirmation" },
  isEnabled: true,
  schemaVersion: 2,
  orderIndex: 1,
  nextBlockId: null,
  connections: [],
});

function sourceFor(blockType: string): PublishedTaleSnapshot {
  const contract = getDrydockBlockContract(blockType)!;
  const configuration = structuredClone(contract.defaultConfiguration);
  const block: PublishedBlock = {
    id: "start",
    chapterId: "chapter",
    blockType,
    title: blockType,
    configuration,
    presentation: {},
    completion: structuredClone(contract.defaultCompletion),
    isEnabled: true,
    schemaVersion: contract.currentVersion,
    orderIndex: 0,
    nextBlockId: blockType === "taleComplete" ? null : "finish",
    connections:
      blockType === "taleComplete"
        ? []
        : [
            {
              targetBlockId: "finish",
              connectionType: ["choice", "locationChoice"].includes(blockType) ? "CHOICE" : "DEFAULT",
              orderIndex: 0,
            },
          ],
  };
  if (["choice", "locationChoice"].includes(blockType)) {
    block.configuration.choices = [{ id: "choice", label: "Finish", targetBlockId: "finish" }];
    block.connections = [{ targetBlockId: "finish", connectionType: "CHOICE", orderIndex: 0 }];
  }
  if (blockType === "condition") {
    block.configuration.successTargetBlockId = "finish";
    block.configuration.failureTargetBlockId = "finish";
    block.connections = [
      { targetBlockId: "finish", connectionType: "SUCCESS", orderIndex: 0 },
      { targetBlockId: "finish", connectionType: "FAILURE", orderIndex: 1 },
    ];
  }
  if (blockType === "sequencePuzzle") {
    block.connections = [
      { targetBlockId: "finish", connectionType: "SUCCESS", orderIndex: 0 },
      { targetBlockId: "alternate", connectionType: "CHOICE", orderIndex: 1 },
      { targetBlockId: "fallback", connectionType: "FAILURE", orderIndex: 2 },
    ];
  }
  return {
    schemaVersion: 1,
    tale: {
      id: "synthetic",
      slug: "synthetic",
      title: "Synthetic",
      subtitle: null,
      shortDescription: null,
      longDescription: null,
      coverAssetId: null,
      theme: "default",
      visibility: "PRIVATE",
      playerCountMin: 1,
      playerCountMax: 1,
      estimatedDuration: null,
      contentWarnings: null,
    },
    chapters: [
      {
        id: "chapter",
        title: "Synthetic",
        orderIndex: 0,
        entryBlockId: "start",
        completionBlockId: "finish",
        blocks:
          blockType === "taleComplete"
            ? [block]
            : [
                block,
                finish(),
                ...(blockType === "sequencePuzzle"
                  ? [
                      { ...finish(), id: "alternate", orderIndex: 2 },
                      { ...finish(), id: "fallback", orderIndex: 3 },
                    ]
                  : []),
              ],
      },
    ],
    assets: [],
    locations: [],
    artifacts: [],
    publishedAt: "2026-08-12T00:00:00.000Z",
  };
}

function inputFor(blockType: string): DrydockScenarioInput {
  if (blockType === "sequencePuzzle") return { kind: "PUZZLE", intent: { kind: "submit", sequence: ["moon", "sun"] } };
  if (["choice", "locationChoice"].includes(blockType)) return { kind: "CHOICE", targetBlockId: "finish" };
  if (["waypointJourney", "routeJourney"].includes(blockType)) return { kind: "PROVIDER", outcome: "MATCH" };
  if (["riddle", "textAnswer"].includes(blockType)) return { kind: "TEXT_ANSWER", outcome: "MATCH" };
  if (["arrivalCheck", "captainApproval"].includes(blockType)) return { kind: "CAPTAIN", outcome: "APPROVE" };
  if (blockType === "wait") return { kind: "ADVANCE_TIME", milliseconds: 5_000 };
  return { kind: "CONTINUE" };
}

function scenarioFor(snapshot: PublishedTaleSnapshot, blockType: string): DrydockScenario {
  const input = inputFor(blockType);
  return {
    schemaVersion: 1,
    id: `all-types-${blockType}`,
    revision: 1,
    sourceChecksum: drydockSimulationSourceChecksum(snapshot),
    title: `Synthetic ${blockType}`,
    purpose: "Differentially compare the shared One Voyage transition plan.",
    seed: "all-current-block-types",
    initialState: { variables: {}, inventory: [], actorMode: "CREATOR" },
    environment: {
      virtualStart: "2026-08-12T00:00:00.000Z",
      locale: "en-US",
      viewport: "DESKTOP",
      reducedMotion: true,
      soundEnabled: false,
      keyboardOnly: true,
    },
    limits: { maxSteps: 2, maxStates: 10, maxTraceEntries: 10, maxVirtualMilliseconds: 10_000 },
    inputs: [input],
    faults: [],
    assertions: [],
    tags: ["synthetic", "differential"],
  };
}

describe("Drydock One Voyage transition differential", () => {
  it.each([
    [{ kind: "submit", sequence: ["moon", "sun"] }, "finish"],
    [{ kind: "submit", sequence: ["star", "moon"] }, "alternate"],
    [{ kind: "fallback" }, "fallback"],
    [{ kind: "submit", sequence: ["sun", "moon"] }, "start"],
  ] as const)("resolves a puzzle intent against the source-pinned canonical outcomes", (intent, expected) => {
    const snapshot = sourceFor("sequencePuzzle");
    const scenario = {
      ...scenarioFor(snapshot, "sequencePuzzle"),
      inputs: [
        {
          kind: "PUZZLE" as const,
          intent: intent.kind === "submit" ? { kind: "submit" as const, sequence: [...intent.sequence] } : intent,
        },
      ],
    };
    const trace = runDrydockScenario(snapshot, scenario).trace.at(-1);
    expect(trace?.blockId).toBe(expected);
    if (expected === "start") expect(trace?.intentTypes).toEqual(["inputRejected"]);
  });

  it.each([
    [["moon", "moon"], "finish"],
    [["sun", "star"], "alternate"],
    [["star", "sun"], "start"],
  ] as const)(
    "replays a Workshop setting combination through the source-pinned puzzle contract",
    (settings, destination) => {
      const snapshot = sourceFor("sequencePuzzle");
      const block = snapshot.chapters[0].blocks[0];
      block.configuration = {
        ...block.configuration,
        mechanism: {
          kind: "settings",
          positions: [
            { label: "Harbor dial", options: ["moon", "sun"] },
            { label: "Bridge dial", options: ["moon", "star"] },
          ],
        },
        hints: ["Read the log."],
        solutions: [
          { sequence: ["moon", "moon"], outcome: "SUCCESS" },
          { sequence: ["sun", "star"], outcome: "CHOICE" },
        ],
      };
      const scenario: DrydockScenario = {
        ...scenarioFor(snapshot, "sequencePuzzle"),
        inputs: [{ kind: "PUZZLE", intent: { kind: "submit", sequence: [...settings] } }],
      };
      const trace = runDrydockScenario(snapshot, scenario).trace.at(-1);
      expect(trace?.blockId).toBe(destination);
      if (destination === "start") expect(trace?.intentTypes).toEqual(["inputRejected"]);
    },
  );

  it("replays the same Voyage board and accepts only its matching keypad indices", () => {
    const snapshot = sourceFor("sequencePuzzle");
    snapshot.chapters[0].blocks = snapshot.chapters[0].blocks.slice(0, 2);
    const block = snapshot.chapters[0].blocks[0];
    block.connections = [{ targetBlockId: "finish", connectionType: "PUZZLE:solved", orderIndex: 0 }];
    block.configuration = {
      version: 2,
      participation: "VOYAGE_PLAYER",
      appearance: "brass",
      prompt: "Signal the harbor with Moon.",
      components: [
        {
          id: "signal",
          kind: "keypad",
          x: 0,
          y: 0,
          width: 4,
          surface: "metal",
          label: "Signal",
          options: ["Moon", "Tide"],
          capacity: 1,
        },
      ],
      objectives: [
        { id: "signal", label: "Send the signal", match: "all", conditions: [{ componentId: "signal", value: [0] }] },
      ],
      outcomes: [{ id: "solved", label: "Harbor answers" }],
      strategies: [{ id: "send", label: "Send", objectiveIds: ["signal"], outcomeId: "solved" }],
      variationSet: {
        version: 1,
        selection: { mode: "voyage" },
        alternatives: [
          { id: "night", label: "Night", appearance: "signal", keypads: [{ componentId: "signal", rotation: 1 }] },
          { id: "observatory", label: "Observatory", appearance: "observatory", keypads: [] },
          {
            id: "porcelain",
            label: "Porcelain",
            appearance: "porcelain",
            keypads: [{ componentId: "signal", rotation: 1 }],
          },
        ],
      },
    };
    const authored = { ...block, schemaVersion: 2 };
    const parsed = parseDrydockBlock(authored);
    expect(parsed.success).toBe(true);
    if (!parsed.success) throw new Error("Expected Drydock to validate the variant set.");
    const canonical = runtimeCompatibilityProjection(parsed.block);
    expect(canonical.configuration).toEqual(block.configuration);
    expect(
      parseDrydockBlock({
        ...authored,
        configuration: { ...block.configuration, participation: "EACH_PLAYER" },
      }).success,
    ).toBe(false);
    const definition = puzzleDefinitionSchema.parse(canonical.configuration);
    const base = scenarioFor(snapshot, "sequencePuzzle");
    const witnessed = new Set<string>();
    const results: ReturnType<typeof runDrydockScenario>[] = [];
    for (let index = 0; index < 16; index++) {
      const seed = `voyage-${index}`;
      const context = puzzleVariantContextFor(snapshot, seed)(block);
      const view = puzzleView(definition, 0, context);
      if (!view || !("version" in view)) throw new Error("Expected a selected keypad board.");
      const keypad = view.components[0];
      if (keypad.kind !== "keypad") throw new Error("Expected a keypad.");
      const moon = keypad.options.indexOf("Moon");
      witnessed.add(view.appearance);
      const attempt = (value: number): DrydockScenarioInput => ({
        kind: "PUZZLE",
        intent: { kind: "compose", inputs: [{ componentId: "signal", value: [value] }] },
      });
      const scenario = {
        ...base,
        id: `puzzle-variant-${index}`,
        seed,
        limits: { ...base.limits, maxSteps: 3 },
        inputs: [attempt(1 - moon), attempt(moon), { kind: "CONTINUE" as const }],
      };
      const result = runDrydockScenario(snapshot, scenario);
      results.push(result);
      expect(result.status).toBe("COMPLETED");
      expect(result.trace.slice(0, 2).map(({ blockId }) => blockId)).toEqual(["start", "finish"]);
      expect(result.trace[0]?.intentTypes).toEqual(["inputRejected"]);
      const variant = { brass: "original", signal: "night", porcelain: "porcelain", observatory: "observatory" };
      expect(result.trace.slice(0, 2).map(({ puzzleVariantId }) => puzzleVariantId)).toEqual(
        Array(2).fill(variant[view.appearance]),
      );
      expect(result.coverage.puzzleOutcomes).toEqual([["start", variant[view.appearance], "PUZZLE:solved"]]);
      expect(runDrydockScenario(snapshot, structuredClone(scenario)).traceDigest).toBe(result.traceDigest);
    }
    expect(witnessed).toEqual(new Set(["brass", "signal", "porcelain", "observatory"]));
    const partial = createDrydockCoverageReport(snapshot, results.slice(0, 1));
    expect(partial.uncoveredEdgeIds).toEqual([]);
    expect(partial.proofStatus).toBe("INCOMPLETE_PROOF");
    expect(partial.puzzleOutcomes?.uncovered).toHaveLength(3);
    expect(
      createDrydockScenarioSuggestions(partial).filter(({ kind }) => kind === "UNCOVERED_PUZZLE_OUTCOME"),
    ).toHaveLength(3);
    expect(createDrydockCoverageReport(snapshot, results).proofStatus).toBe("COMPLETE");
  });

  it("uses the canonical production planner for every current Passage type", () => {
    for (const blockType of blockTypeIds) {
      const snapshot = sourceFor(blockType);
      const scenario = scenarioFor(snapshot, blockType);
      const prior: CanonicalRuntimeState = { currentBlockId: "start", variables: {}, inventory: [], status: "ACTIVE" };
      const plan = planCanonicalCompletion(snapshot, prior, {
        selectedTargetId:
          scenario.inputs[0]?.kind === "CHOICE"
            ? scenario.inputs[0].targetBlockId
            : blockType === "sequencePuzzle"
              ? "finish"
              : undefined,
      });
      const result = runDrydockScenario(snapshot, scenario);
      const trace = result.trace.at(-1)!;

      expect(trace.blockId, blockType).toBe(plan.state.currentBlockId);
      expect(trace.intentTypes, blockType).toEqual(plan.intents.map((intent) => intent.eventType));
      expect(trace.status, blockType).toBe(plan.state.status);
    }
  });
});

describe("synthetic Drydock Each Player acceptance", () => {
  const fixture = () => {
    const snapshot = sourceFor("sequencePuzzle");
    const block = snapshot.chapters[0]!.blocks[0]!;
    block.configuration = {
      version: 2,
      participation: "EACH_PLAYER",
      appearance: "brass",
      prompt: "Send a signal.",
      components: [{ id: "switch", label: "Power", kind: "switch", x: 0, y: 0, width: 4, surface: "metal" }],
      objectives: [{ id: "send", label: "Send", match: "all", conditions: [{ componentId: "switch", value: true }] }],
      outcomes: [{ id: "sent", label: "Sent" }],
      strategies: [{ id: "signal", label: "Signal", objectiveIds: ["send"], outcomeId: "sent" }],
    };
    block.connections = [{ connectionType: "PUZZLE:sent", targetBlockId: "finish", orderIndex: 0 }];
    const base = scenarioFor(snapshot, "sequencePuzzle");
    return {
      snapshot,
      scenario: {
        ...base,
        limits: { ...base.limits, maxSteps: 16, maxTraceEntries: 16 },
        initialState: { ...base.initialState },
      },
    };
  };
  const attempt = (crewSeatId: string) => ({
    kind: "PUZZLE_PLAYER",
    crewSeatId,
    intent: { kind: "compose", inputs: [{ componentId: "switch", value: true }] },
  });
  const membership = (crewSeatId: string, state: "ACTIVE" | "REMOVED") => ({
    kind: "CREW_MEMBERSHIP",
    crewSeatId,
    state,
  });

  it("proves a held first receipt, replay, dropout, late join and a distinct second solve", () => {
    const { snapshot, scenario } = fixture();
    const crewScenario = {
      ...scenario,
      initialState: { ...scenario.initialState, crewSeatIds: ["seat-1", "seat-2"] },
      inputs: [
        attempt("seat-1"),
        { kind: "ADVANCE_TIME", milliseconds: 5000 },
        attempt("seat-1"),
        membership("seat-2", "REMOVED"),
        membership("seat-3", "ACTIVE"),
        attempt("seat-3"),
        attempt("seat-1"),
        membership("seat-2", "ACTIVE"),
        attempt("seat-2"),
        { kind: "CONTINUE" },
      ],
      assertions: [
        { kind: "RUN_COMPLETES" },
        { kind: "EVENT_COUNT", eventType: "puzzleCrewParticipantSolved", count: 2 },
        { kind: "EVENT_COUNT", eventType: "puzzleCrewDuplicate", count: 1 },
        { kind: "EVENT_COUNT", eventType: "puzzleCrewNotEligible", count: 1 },
        { kind: "EVENT_COUNT", eventType: "puzzleCrewRosterBlocked", count: 1 },
      ],
    };
    const result = runDrydockScenario(snapshot, crewScenario);
    expect(result.assertions.every(({ passed }) => passed)).toBe(true);
    expect(result.trace[0]).toMatchObject({ blockId: "start", puzzleCrewProgress: { solved: 1, required: 2 } });
    expect(result.trace[1]).toMatchObject({
      blockId: "start",
      intentTypes: ["virtualTimeAdvanced"],
      puzzleCrewProgress: { solved: 1, required: 2 },
    });
    expect(result.trace[8]).toMatchObject({ blockId: "finish", puzzleCrewProgress: { solved: 2, required: 2 } });
    expect(/seat-[123]|membershipId|profileId/.test(JSON.stringify(result))).toBe(false);
    expect(runDrydockScenario(snapshot, crewScenario).traceDigest).toBe(result.traceDigest);
  });

  it("never treats the ordinary single-player input or missing fixture roster as multiplayer proof", () => {
    const { snapshot, scenario } = fixture();
    const ordinary = { kind: "PUZZLE", intent: attempt("seat-1").intent };
    expect(runDrydockScenario(snapshot, { ...scenario, inputs: [ordinary] }).status).toBe("INCOMPLETE_PROOF");
    const declared = {
      ...scenario,
      initialState: { ...scenario.initialState, crewSeatIds: ["seat-1", "seat-2"] },
      inputs: [ordinary],
    };
    expect(runDrydockScenario(snapshot, declared).trace[0]).toMatchObject({
      blockId: "start",
      intentTypes: ["inputRejected"],
      puzzleCrewProgress: { solved: 0, required: 2 },
    });
    expect(() =>
      runDrydockScenario(snapshot, {
        ...declared,
        initialState: { ...scenario.initialState, crewSeatIds: ["personal-account", "seat-2"] },
      }),
    ).toThrow();
  });
});
