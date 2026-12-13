import {
  compositionGridHeight,
  compositionGridWidth,
  type PuzzleComponent,
  type PuzzleComponentKind,
  type PuzzleComposition,
} from "@/chronicle/puzzle-composition";
import { puzzleComponentRows } from "@/components/player/journal/ComposedPuzzle";

export const mechanismPalette = [
  { kind: "dial", label: "Rotary wheel", symbol: "◉", group: "Controls" },
  { kind: "switch", label: "Toggle switch", symbol: "◒", group: "Controls" },
  { kind: "slider", label: "Lever", symbol: "⟷", group: "Controls" },
  { kind: "button", label: "Latch button", symbol: "⊙", group: "Controls" },
  { kind: "keypad", label: "Keypad", symbol: "⠿", group: "Inputs" },
  { kind: "tiles", label: "Tile arrangement", symbol: "▦", group: "Inputs" },
  { kind: "match", label: "Matching board", symbol: "⤢", group: "Inputs" },
  { kind: "lock", label: "Key and lock", symbol: "⚿", group: "Inputs" },
  { kind: "note", label: "Clue or label", symbol: "≡", group: "Scenery" },
  { kind: "frame", label: "Decorative frame", symbol: "▣", group: "Scenery" },
] as const;

export const compositionStarters = [
  { id: "blank", name: "Blank board", description: "Build a challenge from individual controls.", symbol: "⊞" },
  { id: "lock", name: "Combination lock", description: "Three rotary wheels on a brass faceplate.", symbol: "◉" },
  { id: "station", name: "Signal station", description: "A tuner, power switch and output lever.", symbol: "⌁" },
  { id: "matching", name: "Matching board", description: "Pair marked tiles with their targets.", symbol: "▦" },
] as const;
export type CompositionStarter = (typeof compositionStarters)[number]["id"];
export type WorkshopStarter = CompositionStarter | "legacy";

export function makeComponent(kind: PuzzleComponentKind, label?: string): PuzzleComponent {
  const name = label ?? mechanismPalette.find((entry) => entry.kind === kind)!.label;
  const base = { id: crypto.randomUUID(), label: name, x: 0, y: 0, width: 4, surface: "metal" as const };
  switch (kind) {
    case "dial":
      return { ...base, kind, options: ["I", "II", "III", "IV"] };
    case "switch":
    case "button":
      return { ...base, kind };
    case "slider":
      return { ...base, kind, min: 0, max: 100, step: 10 };
    case "keypad":
      return { ...base, kind, width: 6, capacity: 4, options: ["1", "2", "3", "4", "5", "6", "7", "8", "9"] };
    case "tiles":
      return { ...base, kind, width: 6, options: ["☀ Sun", "☾ Moon", "✦ Star"] };
    case "match":
      return { ...base, kind, width: 8, options: ["☀ Sun", "☾ Moon", "✦ Star"], targets: ["Day", "Night", "Beacon"] };
    case "lock":
      return { ...base, kind, width: 5, options: ["The brass key", "The iron key"] };
    case "note":
      return { ...base, kind, width: 6, text: "Read the inscription." };
    case "frame":
      return { ...base, kind, width: 12 };
  }
}

export function positionComponent(part: PuzzleComponent, x: number, y: number) {
  return {
    ...part,
    x: Math.max(0, Math.min(compositionGridWidth - part.width, Math.round(x))),
    y: Math.max(0, Math.min(compositionGridHeight - 1, Math.round(y))),
  };
}

export function findComponentPosition(part: PuzzleComponent, existing: PuzzleComponent[]) {
  const occupied = existing.filter((other) => other.stageId === part.stageId && other.kind !== "frame");
  for (let y = 0; y < compositionGridHeight; y += 1) {
    for (let x = 0; x <= compositionGridWidth - part.width; x += 1) {
      if (
        !occupied.some(
          (other) =>
            x < other.x + other.width &&
            x + part.width > other.x &&
            y < other.y + puzzleComponentRows(other) &&
            y + puzzleComponentRows(part) > other.y,
        )
      ) {
        return positionComponent(part, x, y);
      }
    }
  }
  return positionComponent(part, 0, compositionGridHeight - 1);
}

export function createPuzzleComposition(starter: CompositionStarter): PuzzleComposition {
  const definition: PuzzleComposition = {
    version: 2,
    participation: "VOYAGE_PLAYER",
    prompt: "",
    appearance: "brass",
    components: [],
    objectives: [],
    strategies: [],
    outcomes: [{ id: "solved", label: "Solved" }],
  };
  if (starter === "lock") {
    definition.components = ["Left wheel", "Center wheel", "Right wheel"].map((label, index) =>
      positionComponent(makeComponent("dial", label), index * 4, 0),
    );
    definition.prompt = "Set the wheels to open the lock.";
  }
  if (starter === "station") {
    definition.appearance = "observatory";
    definition.components = [
      makeComponent("dial", "Tuner"),
      positionComponent(makeComponent("switch", "Power"), 4, 0),
      positionComponent(makeComponent("slider", "Output lever"), 8, 0),
    ];
    definition.prompt = "Bring the signal station online.";
  }
  if (starter === "matching") {
    definition.appearance = "porcelain";
    definition.components = [{ ...makeComponent("match"), width: 12 }];
    definition.prompt = "Match the marked tiles to the right targets.";
  }
  return definition;
}
