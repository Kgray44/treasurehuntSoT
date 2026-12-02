// @sounding-line-registration owner=reach suite=unit.reach contracts=reach.phase1.foundation
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AimPractice, type AimPracticeInput } from "./AimPractice";
import { syntheticObservation } from "./synthetic";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mountPractice(layout?: "STANDARD" | "EDGE" | "OVERLAP") {
  const viewport = { offsetLeft: 0, offsetTop: 0, width: 600, height: 400, scale: 1 };
  vi.stubGlobal("visualViewport", viewport);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    switch (this.dataset.aimTarget) {
      case "chart":
        return new DOMRect(390, 170, 72, 60);
      case "compass":
        return new DOMRect(138, 170, 72, 60);
      default:
        return new DOMRect(0, 0, 600, 400);
    }
  });

  let input: AimPracticeInput | null = null;
  const plane = { current: null as HTMLDivElement | null };
  render(
    <div ref={plane}>
      <AimPractice plane={plane} layout={layout} ready registerInput={(next) => (input = next)} />
    </div>,
  );
  const chart = screen.getByRole("button", { name: "Chart" });
  let sequence = 0;
  function send(closed: boolean, count: number) {
    act(() => {
      for (let n = 0; n < count; n++) {
        const at = ++sequence * 50;
        const observation = syntheticObservation({ x: 0.71, y: 0.5 }, sequence, at);
        const hand = observation.hands[0];
        if (closed) hand.landmarks[4] = hand.landmarks[8];
        input!.observe({
          observation,
          hand,
          context: "camera:hand:calibration",
          pointer: { x: 0.71, y: 0.5 },
          uncertainty: 0,
          now: at,
        });
      }
    });
  }
  return { chart, send, viewport };
}

it.each([220, 240])("cannot highlight or select a target clipped to an unusable height (%s)", (height) => {
  const { chart, send, viewport } = mountPractice();
  viewport.offsetTop = height;
  viewport.height = 400 - height;
  send(false, 6);
  expect(chart).toHaveAttribute("data-highlighted", "false");
  send(true, 3);
  expect(chart).toHaveAttribute("aria-pressed", "false");
});

it("drops a pending pinch when visual zoom changes and rearms after neutral", () => {
  const { chart, send, viewport } = mountPractice();
  send(false, 6);
  expect(chart).toHaveAttribute("data-highlighted", "true");
  send(true, 1);
  viewport.scale = 1.25;
  viewport.height = 320;
  viewport.width = 480;
  send(true, 3);
  expect(chart).toHaveAttribute("aria-pressed", "false");
  send(false, 6);
  send(true, 3);
  expect(chart).toHaveAttribute("aria-pressed", "true");
});

it.each([
  ["EDGE", "87%"],
  ["OVERLAP", "calc(50% + 30px)"],
] as const)("positions the Chart for the selected %s layout", (layout, left) => {
  const { chart } = mountPractice(layout);
  expect(chart.style.left).toBe(left);
});

it("staggers the overlap so both target labels can remain visible", () => {
  mountPractice("OVERLAP");
  expect(screen.getByRole("button", { name: "Compass" }).style.top).toBe("calc(50% - 36px)");
  expect(screen.getByRole("button", { name: "Chart" }).style.top).toBe("50%");
});
