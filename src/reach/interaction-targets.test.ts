// @sounding-line-registration owner=reach suite=unit.reach contracts=reach.phase1.foundation
import { expect, it, vi } from "vitest";
import { AimSession, type AimFrame } from "./aim-session";
import { InteractionTargetRegistry, type InteractionTarget } from "./interaction-targets";

function fixture() {
  let allowed = true;
  let visible = true;
  let epoch = 1;
  const ownerSelect = vi.fn();
  const conventionalSelect = vi.fn();
  const target: InteractionTarget = {
    targetId: "chart",
    targetVersion: 1,
    owner: "REACH",
    surfaceId: "playground",
    semanticObject: { ref: "practice:chart", version: 1 },
    visibilityScope: () => visible,
    geometryProvider: () => ({ rect: { left: 0, top: 0, right: 80, bottom: 64 }, epoch }),
    supportedOperations: ["HIGHLIGHT", "SELECT"],
    constraints: { minVisibleSize: 48, confirmation: "PINCH_EDGE", interruption: "CANCEL" },
    feedbackPolicy: "VISIBLE_HIGHLIGHT_AND_RESULT",
    permissionEvaluator: () => allowed,
    onSelect: ownerSelect,
    fallbackActions: { select: conventionalSelect },
  };
  return {
    target,
    ownerSelect,
    conventionalSelect,
    hide: () => {
      visible = false;
    },
    revoke: () => {
      allowed = false;
    },
    resize: () => {
      epoch += 1;
    },
  };
}

function confirm(registry: InteractionTargetRegistry) {
  const session = new AimSession();
  let sequence = 0;
  const sample = (pinch: number) => {
    const at = ++sequence * 50;
    const frame: AimFrame = {
      at,
      sequence,
      context: "session:calibration:hand",
      now: at + 1,
      pinch,
      pointer: { x: 40, y: 32 },
      uncertainty: 2,
    };
    return { frame, selection: session.update(frame, registry.snapshot()).selection };
  };
  for (let n = 0; n < 6; n++) sample(0.7);
  sample(0.15);
  sample(0.15);
  const outcome = sample(0.15);
  if (!outcome.selection) throw new Error("Fixture did not confirm a selection");
  return { frame: outcome.frame, selection: outcome.selection };
}

it("binds a gesture selection to the owner's object and accepts a receipt once", () => {
  const registry = new InteractionTargetRegistry("REACH", "playground");
  const f = fixture();
  registry.register(f.target);
  const aim = registry.snapshot()[0];
  expect(aim.canSelect()).toBe(true);
  const { selection, frame } = confirm(registry);
  expect(registry.applySelection({ ...selection }, frame)).toBe(false);
  expect(registry.applySelection(selection, frame)).toBe(true);
  expect(registry.applySelection(selection, frame)).toBe(false);
  expect(f.ownerSelect).toHaveBeenCalledExactlyOnceWith(f.target.semanticObject);
});

it.each(["hide", "revoke", "resize"] as const)("rejects a locked selection after %s", (change) => {
  const registry = new InteractionTargetRegistry("REACH", "playground");
  const f = fixture();
  registry.register(f.target);
  const aim = registry.snapshot()[0];
  const { selection, frame } = confirm(registry);
  f[change]();
  expect(aim.canSelect()).toBe(false);
  expect(registry.applySelection(selection, frame)).toBe(false);
  expect(f.ownerSelect).not.toHaveBeenCalled();
});

it("rejects foreign ownership, duplicate registration, and a receipt for a removed target", () => {
  const registry = new InteractionTargetRegistry("REACH", "playground");
  const f = fixture();
  expect(() => registry.register({ ...f.target, surfaceId: "other" })).toThrow();
  const dispose = registry.register(f.target);
  expect(() => registry.register(f.target)).toThrow();
  const old = confirm(registry);
  dispose();
  expect(registry.snapshot()).toHaveLength(0);
  registry.register(f.target);
  dispose();
  expect(registry.snapshot()).toHaveLength(1);
  expect(registry.applySelection(old.selection, old.frame)).toBe(false);
});

it("keeps conventional selection authorized independently of gesture geometry", () => {
  const registry = new InteractionTargetRegistry("REACH", "playground");
  const f = fixture();
  registry.register({ ...f.target, geometryProvider: () => null });
  expect(registry.snapshot()).toHaveLength(0);
  expect(registry.selectConventionally("chart")).toBe(true);
  f.revoke();
  expect(registry.selectConventionally("chart")).toBe(false);
  expect(f.conventionalSelect).toHaveBeenCalledExactlyOnceWith(f.target.semanticObject);
  expect(f.ownerSelect).not.toHaveBeenCalled();
});

it("does not apply a confirmed selection to a later hand or observation", () => {
  const registry = new InteractionTargetRegistry("REACH", "playground");
  const f = fixture();
  registry.register(f.target);
  const { selection, frame } = confirm(registry);
  expect(registry.applySelection(selection, { ...frame, context: "new:session" })).toBe(false);
  expect(registry.applySelection(selection, frame)).toBe(false);
  expect(f.ownerSelect).not.toHaveBeenCalled();
});
