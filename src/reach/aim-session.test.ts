// @sounding-line-registration owner=reach suite=unit.reach contracts=reach.phase1.foundation
import { describe, expect, it } from "vitest";
import { AimSession, type AimFrame, type AimTarget } from "./aim-session";

const center = { x: 100, y: 90 };
const target: AimTarget = {
  id: "chart",
  registration: Symbol("chart"),
  version: 1,
  epoch: 1,
  rect: { left: 72, top: 62, right: 128, bottom: 118 },
  canSelect: () => true,
};

function sequence(initialTargets = [target]) {
  const aim = new AimSession();
  let index = 0;
  let targets = initialTargets;
  const frame = (partial: Partial<AimFrame> = {}) => {
    const at = ++index * 40;
    return aim.update(
      {
        sequence: index,
        at,
        now: at + 8,
        context: "camera:hand:calibration:plane",
        pointer: center,
        uncertainty: 5,
        pinch: 0.7,
        ...partial,
      },
      targets,
    );
  };
  const neutral = () => {
    for (let n = 0; n < 6; n++) frame();
  };
  const pinch = () => [frame({ pinch: 0.16 }), frame({ pinch: 0.16 }), frame({ pinch: 0.16 })];
  return {
    frame,
    neutral,
    pinch,
    aim,
    replace: (next: AimTarget[]) => {
      targets = next;
    },
  };
}

describe("Reach acquisition and selection", () => {
  it("requires a stable target and an observed closure, emitting one intent per cycle", () => {
    const run = sequence();
    expect(run.frame().highlightedId).toBeNull();
    run.neutral();
    expect(run.frame().highlightedId).toBe("chart");
    expect(run.pinch().map((value) => value.selection?.id)).toEqual([undefined, undefined, "chart"]);
    expect(run.pinch().every((value) => value.selection === null)).toBe(true);
    run.neutral();
    expect(run.pinch().at(-1)?.selection?.id).toBe("chart");
  });

  it("accepts a bounded continuous closing motion through the pinch deadband", () => {
    const run = sequence();
    run.neutral();
    expect(run.frame({ pinch: 0.38 }).selection).toBeNull();
    expect(run.frame({ pinch: 0.29, pointer: null }).selection).toBeNull();
    expect(run.pinch().at(-1)?.selection?.id).toBe("chart");
  });

  it("cancels a closing motion that stalls before reaching the pinch threshold", () => {
    const run = sequence();
    run.neutral();
    for (let index = 0; index < 9; index++) run.frame({ pinch: 0.38 });
    expect(run.pinch().at(-1)?.selection).toBeNull();
  });

  it.each([0.38, 0.16])("requires an unambiguous aim as closure begins (%s)", (pinch) => {
    const neighbor = { ...target, id: "map", rect: { left: 120, top: 62, right: 176, bottom: 118 } };
    const run = sequence([target, neighbor]);
    run.neutral();
    expect(run.frame({ pinch, pointer: { x: 124, y: 90 } })).toMatchObject({
      ambiguous: true,
      highlightedId: null,
      selection: null,
    });
    expect(run.pinch().every(({ selection }) => selection === null)).toBe(true);
  });

  it("keeps the selected target locked after a valid closure begins", () => {
    const neighbor = { ...target, id: "map", rect: { left: 160, top: 62, right: 216, bottom: 118 } };
    const run = sequence([target, neighbor]);
    run.neutral();
    expect(run.frame({ pinch: 0.16 }).selection).toBeNull();
    run.frame({ pinch: 0.16, pointer: { x: 188, y: 90 } });
    expect(run.frame({ pinch: 0.16, pointer: { x: 188, y: 90 } }).selection?.id).toBe("chart");
  });

  it("abstains on overlap and includes at most a small bounded snap region", () => {
    const run = sequence([target, { ...target, id: "map" }]);
    run.neutral();
    expect(run.frame()).toMatchObject({ ambiguous: true, highlightedId: null, selection: null });
    run.replace([target]);
    expect(run.frame({ pointer: { x: 132, y: 90 } }).candidateId).toBe("chart");
    expect(run.frame({ pointer: { x: 145, y: 90 } }).candidateId).toBeNull();
    expect(run.frame({ pointer: { x: 145, y: 90 }, uncertainty: 80 }).candidateId).toBeNull();
  });

  it.each([
    { pointer: null, pinch: null },
    { context: "different hand" },
    { sequence: 1 },
    { now: 9000 },
    { at: Number.NaN },
    { pinch: Number.NaN },
  ])("requires fresh neutral after an interrupted closure (%j)", (fault) => {
    const run = sequence();
    run.neutral();
    run.frame({ pinch: 0.16 });
    expect(run.frame({ pinch: 0.16, ...fault }).selection).toBeNull();
    expect(run.pinch().every((value) => value.selection === null)).toBe(true);
    run.neutral();
    expect(run.pinch().at(-1)?.selection?.id).toBe("chart");
  });

  it("requires neutral after a dropped-frame gap or conventional cancellation", () => {
    const run = sequence();
    run.neutral();
    run.frame({ pinch: 0.16 });
    expect(run.frame({ at: 500, now: 505, pinch: 0.16 }).selection).toBeNull();
    expect(run.pinch().every((value) => value.selection === null)).toBe(true);
    const cancelled = sequence();
    cancelled.neutral();
    cancelled.frame({ pinch: 0.16 });
    cancelled.aim.cancel();
    expect(cancelled.pinch().every((value) => value.selection === null)).toBe(true);
  });

  it.each([{ version: 2 }, { epoch: 2 }, { canSelect: () => false }])(
    "aborts when the locked target changes (%j)",
    (change) => {
      const run = sequence();
      run.neutral();
      run.frame({ pinch: 0.16 });
      run.replace([{ ...target, ...change }]);
      expect(run.pinch().every((value) => value.selection === null)).toBe(true);
    },
  );

  it("never treats a closed startup pose as an intentional gesture", () => {
    const run = sequence();
    for (let n = 0; n < 24; n++) expect(run.frame({ pinch: 0.16 }).selection).toBeNull();
  });
});
