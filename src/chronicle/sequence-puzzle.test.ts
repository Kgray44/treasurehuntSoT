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

describe("Workshop settings and hint ladder", () => {
  const authored = {
    ...definition,
    mechanism: {
      kind: "settings" as const,
      positions: [
        { label: "Harbor dial", options: ["moon", "sun"] },
        { label: "Bridge dial", options: ["moon", "star"] },
      ],
    },
    solutions: [
      { sequence: ["moon", "moon"], outcome: "SUCCESS" as const },
      { sequence: ["sun", "star"], outcome: "CHOICE" as const },
    ],
    hints: ["Read the harbor log.", "The moon marks high tide."],
    outcomeLabels: { SUCCESS: "The gates open", CHOICE: "A safe detour", FAILURE: "Return to port" },
    moments: [{ role: "DISCOVER", passageId: "harbor-log" }],
  };

  it("uses the canonical resolver for custom mechanisms with independent settings", () => {
    const parsed = sequencePuzzleSchema.safeParse(authored);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(resolveSequencePuzzle(parsed.data, { kind: "submit", sequence: ["moon", "moon"] })).toBe("SUCCESS");
    expect(resolveSequencePuzzle(parsed.data, { kind: "submit", sequence: ["sun", "star"] })).toBe("CHOICE");
    expect(resolveSequencePuzzle(parsed.data, { kind: "submit", sequence: ["star", "sun"] })).toBeNull();
  });

  it("rejects an unreachable accepted setting and duplicate moment bindings", () => {
    expect(
      sequencePuzzleSchema.safeParse({
        ...authored,
        solutions: [{ sequence: ["star", "sun"], outcome: "SUCCESS" }, authored.solutions[1]],
      }).success,
    ).toBe(false);
    expect(
      sequencePuzzleSchema.safeParse({ ...authored, moments: [...authored.moments, ...authored.moments] }).success,
    ).toBe(false);
  });

  it("projects settings and released hints without serializing private Workshop fields", () => {
    const parsed = sequencePuzzleSchema.safeParse(authored);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const player = sequencePuzzleView(parsed.data, 1);
    expect(player).toMatchObject({ mechanism: authored.mechanism, hintCount: 2, releasedHints: [authored.hints[0]] });
    expect(player).not.toHaveProperty("solutions");
    expect(player).not.toHaveProperty("hints");
    expect(player).not.toHaveProperty("outcomeLabels");
    expect(player).not.toHaveProperty("moments");
    expect(JSON.stringify(player)).not.toContain(authored.hints[1]);
  });
});
