/** Inspect the transport of an explicitly selected virtual device. */
export async function inspectAndroidChromeTrial(adb, serial) {
  if (!/^emulator-\d+$/.test(serial ?? "")) throw new Error("CROSSDECK_OWNED_EMULATOR_REQUIRED");
  const onDevice = (...args) => adb(["-s", serial, ...args]);
  if ((await onDevice("shell", "getprop", "ro.kernel.qemu")).trim() !== "1") {
    throw new Error("PHYSICAL_ANDROID_FORBIDDEN_FOR_D2");
  }
  if (!(await onDevice("shell", "pm", "path", "com.android.chrome")).startsWith("package:")) {
    throw new Error("CROSSDECK_ANDROID_CHROME_UNAVAILABLE");
  }

  const forwards = (await onDevice("forward", "--list"))
    .split(/\r?\n/)
    .some((line) => line.trim().split(/\s+/)[0] === serial);
  const reverses = Boolean((await onDevice("reverse", "--list")).trim());
  return { forwards, reverses };
}

/** Lease Chrome transport on an already admitted, dedicated Android emulator. */
export async function withAndroidChrome(adb, { serial, owned, appPort }, run) {
  if (!owned || !/^emulator-\d+$/.test(serial ?? "")) throw new Error("CROSSDECK_OWNED_EMULATOR_REQUIRED");
  if (!/^[1-9]\d{3,4}$/.test(appPort) || Number(appPort) > 65535) throw new Error("CROSSDECK_APP_PORT_INVALID");
  const onDevice = (...args) => adb(["-s", serial, ...args]);
  if ((await onDevice("shell", "getprop", "ro.kernel.qemu")).trim() !== "1") {
    throw new Error("PHYSICAL_ANDROID_FORBIDDEN_FOR_D2");
  }

  const port = `tcp:${appPort}`;
  let reversed = false;
  let chromeStarted = false;
  let forwarded;
  let executionError;
  try {
    await onDevice("reverse", "--no-rebind", port, port);
    reversed = true;
    chromeStarted = true;
    const result = await onDevice(
      "shell",
      "am",
      "start",
      "-W",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      `http://127.0.0.1:${appPort}`,
      "com.android.chrome",
    );
    if (!/^Status: ok\s*$/m.test(result)) throw new Error("CROSSDECK_ANDROID_CHROME_UNAVAILABLE");
    const localPort = (await onDevice("forward", "tcp:0", "localabstract:chrome_devtools_remote")).trim();
    if (!/^[1-9]\d{3,4}$/.test(localPort) || Number(localPort) > 65535) {
      throw new Error("CROSSDECK_ANDROID_CDP_PORT_INVALID");
    }
    forwarded = `tcp:${localPort}`;
    return await run(`http://127.0.0.1:${localPort}`);
  } catch (error) {
    executionError = error;
    throw error;
  } finally {
    const failures = [];
    const cleanup = [
      ...(forwarded ? [["forward", "--remove", forwarded]] : []),
      ...(chromeStarted ? [["shell", "am", "force-stop", "com.android.chrome"]] : []),
      ...(reversed ? [["reverse", "--remove", port]] : []),
    ];
    for (const args of cleanup) {
      try {
        await onDevice(...args);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      throw new AggregateError(
        executionError ? [executionError, ...failures] : failures,
        "CROSSDECK_D2_CLEANUP_FAILED",
      );
    }
  }
}
