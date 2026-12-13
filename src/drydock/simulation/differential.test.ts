import { describe, expect, it } from "vitest";
import { blockTypeIds } from "@/chronicle/block-registry";
import { planCanonicalCompletion, type CanonicalRuntimeState } from "@/chronicle/runtime-semantics";
import type { PublishedBlock, PublishedTaleSnapshot } from "@/chronicle/types";
import { getDrydockBlockContract } from "@/drydock/contracts/registry";
import { runDrydockScenario } from "@/drydock/simulation/engine";
import type { DrydockScenario, DrydockScenarioInput } from "@/drydock/simulation/model";
import { drydockSimulationSourceChecksum } from "@/drydock/simulation/source";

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
