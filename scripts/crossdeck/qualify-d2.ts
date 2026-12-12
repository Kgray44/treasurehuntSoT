import { mkdir, writeFile } from "node:fs/promises";
import { discoverDeviceLabHost, labTool } from "../device-lab/host";
import { deviceLabSourceIdentity } from "../device-lab/source";
import { withAndroidChrome } from "../device-lab/android-chrome-lease.mjs";
import { bounded, processExit, spawnOwnedProcess, stopOwnedProcess } from "../sounding-line/owned-process.mjs";
import { createCrossdeckPhase2Packs } from "../../src/crossdeck/lab-phase2";
import { runDeviceLabScenario } from "../../src/device-lab/runner";
import { loadDeviceLabRegistry } from "../../src/device-lab/registry";

async function main() {
  const host = await discoverDeviceLabHost();
  const serial = process.env.CROSSDECK_ANDROID_SERIAL;
  const owned = process.env.CROSSDECK_ANDROID_OWNED === "1";
  const configured = Boolean(
    ["linux", "win32"].includes(host.hostPlatform) &&
      host.android.adb &&
      host.android.emulator &&
      serial &&
      /^emulator-\d+$/.test(serial) &&
      owned,
  );
  await mkdir("artifacts/crossdeck-phase2", { recursive: true });
  await writeFile("artifacts/crossdeck-phase2/d2-host.json", JSON.stringify(host, null, 2));
  if (!configured) {
    const source = await deviceLabSourceIdentity(["scripts/crossdeck/qualify-d2.ts"]);
    for (const id of ["crossdeck.surface-handoff", "crossdeck.phone-disconnect"] as const) {
      const packs = createCrossdeckPhase2Packs("D2", () => ({
        async execute() {
          return {
            assertions: [
              {
                id: "crossdeck.phase2.continuity",
                state: "UNSUPPORTED",
                reason: "No configured task-owned Android virtual device and Chrome CDP path",
              },
            ],
            unsupportedCapabilities: ["android-emulator"],
            artifacts: [],
          };
        },
        async cleanup() {
          return { result: "PASS", ownedResources: [], remainingResources: [] };
        },
      }));
      const receipt = await runDeviceLabScenario(packs, id, {
        source,
        baseSha: "7284b0dfaa31037d074d27df0f27b968f3977000",
        tier: "D2",
        profile: "android-emulator",
        hostOs: process.platform,
        runtimeVersion: process.version,
        capabilitySnapshot: loadDeviceLabRegistry().scenarios.find((s) => s.scenarioId === id)!.requiredCapabilities,
      });
      await writeFile(`artifacts/crossdeck-phase2/${id}-D2.json`, JSON.stringify(receipt, null, 2));
    }
    process.stdout.write("D2 UNSUPPORTED: task-owned Android emulator/ADB/Chrome not configured. D1 is not D2.\n");
    process.exitCode = 2;
  } else {
    const adb = host.android.adb!;
    await withAndroidChrome(
      (args: string[]) => labTool(adb, args),
      { serial, owned, appPort: process.env.CROSSDECK_TEST_PORT ?? "3172" },
      async (cdpUrl: string) => {
        const child = spawnOwnedProcess(process.execPath, ["scripts/crossdeck/run-phase2-browser.mjs"], {
          root: process.cwd(),
          env: { ...process.env, CROSSDECK_ANDROID_CDP: cdpUrl, CROSSDECK_ANDROID_VIRTUAL_VERIFIED: "1" },
          inheritExecutionPolicy: true,
        });
        try {
          const exit = await bounded(() => processExit(child), 600000, "CROSSDECK_D2_BROWSER_TIMEOUT");
          if (exit.code !== 0 || ("supervisionFailure" in exit && exit.supervisionFailure))
            throw new Error("CROSSDECK_D2_BROWSER_FAILED");
        } finally {
          const cleanup = await stopOwnedProcess(child);
          if (cleanup.status !== "PASS") throw new Error("CROSSDECK_D2_BROWSER_CLEANUP_FAILED");
        }
      },
    );
  }
}
void main().catch((cause) => {
  process.stderr.write(`${cause instanceof Error ? cause.message : "D2 execution failed"}\n`);
  process.exitCode = 1;
});
