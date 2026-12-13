import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ComposedPuzzle } from "@/components/player/journal/ComposedPuzzle";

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
