import { describe, expect, it, vi } from "vitest";
import EditorPage from "./page";

vi.mock("@/components/studio/TaleEditorSection", () => ({
  TaleEditorSection: () => null,
}));

const load = (searchParams: Awaited<Parameters<typeof EditorPage>[0]["searchParams"]>) =>
  EditorPage({ params: Promise.resolve({ taleId: "tale-1" }), searchParams: Promise.resolve(searchParams) });

describe("Creator Studio return routes", () => {
  it("restores the Scene's legacy Passage link", async () => {
    expect((await load({ block: "scene-passage" })).props).toMatchObject({
      taleId: "tale-1",
      initialPuzzleId: "scene-passage",
    });
  });

  it("prefers the current Passage link without accepting repeated IDs", async () => {
    expect((await load({ passage: "current", block: "legacy" })).props.initialPuzzleId).toBe("current");
    expect((await load({ passage: ["one", "two"], block: ["three", "four"] })).props.initialPuzzleId).toBeUndefined();
  });

  it("keeps the existing Puzzle Workshop route and selection", async () => {
    expect((await load({ tool: "puzzles", chapter: "chapter-1", puzzle: "puzzle-1", block: "legacy" })).props).toEqual({
      taleId: "tale-1",
      section: "puzzles",
      initialPuzzleId: "puzzle-1",
      initialPuzzleChapterId: "chapter-1",
    });
  });
});
