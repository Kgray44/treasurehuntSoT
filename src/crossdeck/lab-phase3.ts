import { loadDeviceLabRegistry } from "@/device-lab/registry";
import { DeviceLabScenarioPacks, type DeviceLabAdapter } from "@/device-lab/scenario-pack";

export const crossdeckAirHandoffScenario = "crossdeck.air-handoff";

export function createCrossdeckPhase3Packs(tier: "D0" | "D1" | "D2", adapter: DeviceLabAdapter) {
  const browser = tier !== "D0";
  const packs = new DeviceLabScenarioPacks(loadDeviceLabRegistry());
  packs.register({
    owner: "CROSSDECK",
    scenarios: [
      {
        definition: {
          scenarioId: crossdeckAirHandoffScenario,
          version: 1,
          owner: "CROSSDECK",
          description: browser
            ? "Paired browser Chart pickup, receiver choice and read-only delivery"
            : "Chart pickup, receiver release and acknowledgment with deterministic provider simulation",
          tiers: [tier],
          preferredProfiles: [{ D0: "synthetic", D1: "chromium-mobile", D2: "android-emulator" }[tier]],
          fixtures: ["crossdeck-air-handoff-owned-v1"],
          protectedContracts: ["crossdeck.phase2.continuity"],
          expectedArtifacts: tier === "D1" ? ["SCREENSHOT"] : [],
          timeoutMs: 120_000,
          soundingLineTests: ["src/crossdeck/sync-service.test.ts", "src/crossdeck/chart-transfer-gesture.test.ts"],
          requiredFutureGates: [
            ...(browser ? [] : ["D1_BROWSER_EMULATION"]),
            ...(tier === "D2" ? [] : ["D2_ANDROID_EMULATOR"]),
            "D3_APPLE_SIMULATOR",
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
