import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComposedPuzzle } from "@/components/player/journal/ComposedPuzzle";

// Repository Vitest does not install test globals for auto-cleanup.
afterEach(cleanup);

it("submits one keyboard-operated dial and switch response and makes retry feedback visible", async () => {
  const attempt = vi.fn().mockResolvedValue(false);
  render(
    <ComposedPuzzle
      busy={false}
      onAttempt={attempt}
      puzzle={{
        version: 2,
        prompt: "Restore power",
        appearance: "porcelain",
        components: [
          {
            id: "dial",
            label: "Tuner",
            kind: "dial",
            x: 0,
            y: 0,
            width: 4,
            surface: "metal",
            options: ["Sun", "Moon"],
          },
          { id: "rocker", label: "Power", kind: "switch", x: 4, y: 0, width: 4, surface: "matte" },
        ],
      }}
    />,
  );
  fireEvent.keyDown(screen.getByRole("slider", { name: "Tuner" }), { key: "ArrowRight" });
  fireEvent.click(screen.getByRole("switch", { name: "Power" }));
  fireEvent.click(screen.getByRole("button", { name: "Try solution" }));
  expect(await screen.findByText("That setting didn’t work. Adjust the controls and try again.")).toBeVisible();
  expect(attempt).toHaveBeenCalledWith({
    kind: "compose",
    inputs: [
      { componentId: "dial", value: 1 },
      { componentId: "rocker", value: true },
    ],
  });
});

it("restores a personal crew receipt and shows the aggregate without asking the Player to solve again", () => {
  const attempt = vi.fn().mockResolvedValue(true);
  const puzzle = {
    version: 2 as const,
    prompt: "Send the signal",
    appearance: "brass" as const,
    components: [
      { id: "rocker", label: "Power", kind: "switch" as const, x: 0, y: 0, width: 4, surface: "matte" as const },
    ],
  };
  const { rerender } = render(
    <ComposedPuzzle
      busy={false}
      onAttempt={attempt}
      puzzle={puzzle}
      crew={{ solved: 1, required: 2, eligible: true, solvedByYou: true }}
    />,
  );
  expect(screen.getByText(/1 of 2 required Players/)).toBeVisible();
  expect(screen.getByText(/Your solution is recorded/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Try solution" })).toBeDisabled();
  rerender(
    <ComposedPuzzle
      busy={false}
      onAttempt={attempt}
      puzzle={puzzle}
      crew={{ solved: 1, required: 2, eligible: false, solvedByYou: false }}
    />,
  );
  expect(screen.getByText(/You are not required for this puzzle entry/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Try solution" })).toBeDisabled();
  expect(attempt.mock.calls).toHaveLength(0);
});
