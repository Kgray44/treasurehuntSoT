import { AimSession, type AimFrame, type AimTarget } from "./aim-session";

export const phase2ScenarioIds = [
  "dense-target-acquisition",
  "false-activation-and-rearm",
  "target-version-and-authorization",
  "modality-and-accessibility",
] as const;

export function runPhase2Oracle(scenario: (typeof phase2ScenarioIds)[number]) {
  let sequence = 0;
  const aim = new AimSession();
  const target = {
    id: "chart",
    registration: Symbol("chart"),
    version: 1,
    epoch: 1,
    rect: { left: 72, top: 62, right: 128, bottom: 118 },
    canSelect: () => true,
  };
  const sample = (pinch: number, targets: AimTarget[] = [target], change?: Partial<AimFrame>) => {
    sequence += 1;
    return aim.update(
      {
        sequence,
        at: sequence * 40,
        now: sequence * 40 + 5,
        context: "synthetic:camera:hand:calibration",
        pointer: { x: 100, y: 90 },
        uncertainty: 5,
        pinch,
        ...change,
      },
      targets,
    );
  };
  function require(condition: boolean) {
    if (!condition) throw new Error("REACH_D0_AIM_ASSERTION_FAILED");
  }
  function prepare() {
    for (let n = 0; n < 6; n += 1) require(sample(0.7).selection === null);
  }
  function close(targets = [target]) {
    return [sample(0.18, targets), sample(0.18, targets), sample(0.18, targets)];
  }
  switch (scenario) {
    case "dense-target-acquisition": {
      const other = { ...target, id: "compass", rect: { left: 113, right: 169, top: 62, bottom: 118 } };
      for (let n = 0; n < 8; n += 1) {
        const state = sample(0.7, [target, other], { pointer: { x: 120, y: 90 } });
        require(state.ambiguous && state.highlightedId === null);
      }
      require(close([target, other]).every(({ selection }) => selection === null));
      require(sample(0.7, [target], { pointer: { x: 136, y: 90 } }).candidateId === target.id);
      require(sample(0.7, [target], { pointer: { x: 137, y: 90 } }).candidateId === null);
      break;
    }
    case "false-activation-and-rearm": {
      require(close().every(({ selection }) => selection === null));
      prepare();
      require(
        close()
          .map(({ selection }) => selection?.id ?? "")
          .join(",") === ",,chart",
      );
      require(close().every(({ selection }) => selection === null));
      prepare();
      sample(0.18);
      require(sample(0.18, [target], { sequence: 1 }).selection === null);
      require(close().every(({ selection }) => selection === null));
      prepare();
      require(close().at(-1)?.selection?.id === target.id);
      break;
    }
    case "target-version-and-authorization": {
      for (const change of [{ version: 2 }, { epoch: 2 }, { canSelect: () => false }]) {
        prepare();
        sample(0.18);
        require(close([{ ...target, ...change }]).every(({ selection }) => selection === null));
      }
      break;
    }
    case "modality-and-accessibility": {
      prepare();
      sample(0.18);
      aim.cancel();
      require(close().every(({ selection }) => selection === null));
      prepare();
      require(close().at(-1)?.selection?.id === target.id);
      break;
    }
  }
}
