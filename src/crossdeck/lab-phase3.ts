import { loadDeviceLabRegistry } from "@/device-lab/registry";
import { DeviceLabScenarioPacks, type DeviceLabAdapter } from "@/device-lab/scenario-pack";

export const crossdeckAirHandoffScenario = "crossdeck.air-handoff";

export function createCrossdeckPhase3Packs(adapter: DeviceLabAdapter) {
  const packs = new DeviceLabScenarioPacks(loadDeviceLabRegistry());
  packs.register({
    owner: "CROSSDECK",
    scenarios: [
      {
        definition: {
          scenarioId: crossdeckAirHandoffScenario,
          version: 1,
          owner: "CROSSDECK",
          description: "Chart pickup, receiver release and acknowledgment with deterministic provider simulation",
          tiers: ["D0"],
          preferredProfiles: ["synthetic"],
          fixtures: ["crossdeck-air-handoff-owned-v1"],
          protectedContracts: ["crossdeck.phase2.continuity"],
          expectedArtifacts: [],
          timeoutMs: 120_000,
          soundingLineTests: ["src/crossdeck/sync-service.test.ts", "src/crossdeck/chart-transfer-gesture.test.ts"],
          requiredFutureGates: [
            "D1_BROWSER_EMULATION",
            "D2_D3_NATIVE_DEVICE_PROFILES",
            "REACH_QUALIFIED_SELECTION_AND_GRIP",
            "SEXTANT_QUALIFIED_CAMERA_HAPTICS_AND_PROXIMITY",
            "D4_REAL_HARDWARE",
            "D5_COLOCATED_FIELD",
            "OWNER_WALKTHROUGH",
          ],
        },
        createAdapter: () => adapter,
      },
    ],
  });
  return packs;
}
