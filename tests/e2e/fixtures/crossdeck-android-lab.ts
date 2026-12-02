import { chromium, type Browser, type BrowserContext } from "@playwright/test";
import { discoverDeviceLabHost, labTool } from "../../../scripts/device-lab/host";

/** Use the caller's task-owned AVD and clean up the connections made by this test. */
export async function onOwnedCrossdeckAndroid(
  baseURL: string | undefined,
  run: (context: BrowserContext) => Promise<void>,
) {
  const serial = process.env.CROSSDECK_ANDROID_SERIAL;
  if (process.env.CROSSDECK_ANDROID_OWNED !== "1" || !serial || !/^emulator-\d+$/.test(serial))
    return "No task-owned Android emulator was supplied.";

  const host = await discoverDeviceLabHost();
  const { adb, emulator } = host.android;
  if (!adb || !emulator) return "Android SDK emulator and ADB are unavailable on this host.";
  if ((await labTool(adb, ["-s", serial, "shell", "getprop", "ro.kernel.qemu"])).trim() !== "1")
    throw new Error("Crossdeck D2 requires a verified Android emulator.");

  const origin = new URL(baseURL ?? "");
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port)
    throw new Error("Crossdeck D2 requires a task-owned loopback browser server.");
  const appPort = `tcp:${origin.port}`;
  let reversed = false;
  let forwarded: string | undefined;
  let connected: Browser | undefined;
  const adbOnDevice = (arguments_: string[]) => labTool(adb, ["-s", serial, ...arguments_]);
  try {
    await adbOnDevice(["reverse", appPort, appPort]);
    reversed = true;
    await adbOnDevice([
      "shell",
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      origin.origin,
      "com.android.chrome",
    ]);
    const port = (await adbOnDevice(["forward", "tcp:0", "localabstract:chrome_devtools_remote"])).trim();
    if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535)
      throw new Error("Android Chrome did not allocate a valid debugging port.");
    forwarded = `tcp:${port}`;
    connected = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 15_000 });
    const context = connected.contexts()[0];
    if (!context) throw new Error("Android Chrome is unavailable.");
    await run(context);
    return null;
  } finally {
    const results = await Promise.allSettled([
      connected?.close(),
      forwarded && adbOnDevice(["forward", "--remove", forwarded]),
      reversed && adbOnDevice(["reverse", "--remove", appPort]),
    ]);
    const failures = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    if (failures.length) throw new AggregateError(failures, "Crossdeck D2 connections could not be released.");
  }
}
