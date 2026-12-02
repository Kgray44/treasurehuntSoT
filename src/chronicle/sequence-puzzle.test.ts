import { describe, expect, it } from "vitest";
import { resolveSequencePuzzle, sequencePuzzleSchema, sequencePuzzleView } from "@/chronicle/sequence-puzzle";

const definition = {
  version: 1 as const,
  participation: "VOYAGE_PLAYER" as const,
  prompt: "Arrange two signals to call a ship.",
  tiles: [
    { id: "moon", label: "Moon" },
    { id: "sun", label: "Sun" },
    { id: "star", label: "Star" },
  ],
  slots: 2,
  solutions: [
    { sequence: ["moon", "sun"], outcome: "SUCCESS" as const },
    { sequence: ["star", "moon"], outcome: "CHOICE" as const },
  ],
  fallbackLabel: "Find another way",
};

describe("Chronicle sequence puzzle", () => {
  it("derives distinct canonical outcomes from submitted tile order or an explicit fallback", () => {
    expect(sequencePuzzleSchema.parse(definition)).toEqual(definition);
    expect(resolveSequencePuzzle(definition, { kind: "submit", sequence: ["moon", "sun"] })).toBe("SUCCESS");
    expect(resolveSequencePuzzle(definition, { kind: "submit", sequence: ["star", "moon"] })).toBe("CHOICE");
    expect(resolveSequencePuzzle(definition, { kind: "fallback" })).toBe("FAILURE");
    expect(resolveSequencePuzzle(definition, { kind: "submit", sequence: ["sun", "moon"] })).toBeNull();
  });

  it("rejects ambiguous, impossible and forged inputs", () => {
    expect(
      sequencePuzzleSchema.safeParse({ ...definition, solutions: [...definition.solutions, definition.solutions[0]] })
        .success,
    ).toBe(false);
    expect(sequencePuzzleSchema.safeParse({ ...definition, slots: 4 }).success).toBe(false);
    expect(resolveSequencePuzzle(definition, { kind: "submit", sequence: ["moon", "moon"] })).toBeNull();
    expect(resolveSequencePuzzle(definition, { kind: "fallback", targetBlockId: "forged" })).toBeNull();
    expect(resolveSequencePuzzle(definition, { kind: "submit", sequence: ["star"] })).toBeNull();
  });

  it("projects playable information without disclosing solutions or outcome wiring", () => {
    expect(sequencePuzzleView(definition)).toEqual({
      prompt: definition.prompt,
      tiles: definition.tiles,
      slots: definition.slots,
      fallbackLabel: definition.fallbackLabel,
    });
  });
});
