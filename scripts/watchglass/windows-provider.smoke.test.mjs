import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";

const child = (filename, args = [], visible = false) =>
  spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-File", fileURLToPath(new URL(filename, import.meta.url)), ...args],
    { windowsHide: !visible, stdio: ["pipe", "pipe", "ignore"] },
  );

test(
  "native Windows provider captures only the selected controlled application window",
  {
    skip: process.platform !== "win32" || process.env.WATCHGLASS_WINDOWS_DESKTOP_SMOKE !== "true",
    timeout: 55000,
  },
  async (context) => {
    const title = "Watchglass test target " + randomUUID();
    const fixture = child("./windows-smoke-fixture.ps1", ["-Title", title], true);
    const provider = child("./windows-window-provider.ps1");
    context.after(() => {
      fixture.kill();
      provider.kill();
    });
    const fixtureLines = createInterface({ input: fixture.stdout });
    const lines = createInterface({ input: provider.stdout });
    const next = async (input) => (await once(input, "line", { signal: AbortSignal.timeout(12000) }))[0];
    const [fixtureReady, providerReady] = await Promise.all([next(fixtureLines), next(lines)]);
    assert.equal(fixtureReady, "READY");
    assert.deepEqual(JSON.parse(providerReady), { ready: true });
    const send = async (message) => {
      const result = next(lines);
      provider.stdin.write(JSON.stringify(message) + "\n");
      return JSON.parse(await result);
    };
    let available = await send({ action: "list" });
    for (let attempt = 0; attempt < 12 && !available.sources.some((item) => item.name === title); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      available = await send({ action: "list" });
    }
    const source = available.sources.find((item) => item.name === title);
    assert.ok(
      source,
      "The test window must appear in the application-window list. Count " +
        available.sources.length +
        ", own owner match " +
        available.sources.some((item) => item.process === fixture.pid) +
        ", malformed names " +
        available.sources.filter((item) => typeof item.name !== "string" || item.name.length < 2).length,
    );
    const command = { action: "frame", handle: source.handle, process: source.process, started: source.started };
    const durations = [];
    for (let index = 0; index < 8; index++) {
      const started = performance.now();
      const observed = await send(command);
      durations.push(performance.now() - started);
      assert.ok(observed.geometry?.[2] <= 480 && observed.geometry[3] <= 480);
      const jpeg = Buffer.from(observed.jpeg, "base64");
      assert.equal(jpeg.readUInt16BE(0), 0xffd8);
      assert.ok(jpeg.length > 1000 && jpeg.length <= 262144);
      jpeg.fill(0);
    }
    fixture.kill();
    await once(fixture, "exit");
    const stale = await send(command);
    assert.deepEqual(stale, { error: "SOURCE_REPLACED" });
    context.diagnostic(
      JSON.stringify({
        source: "CONTROLLED_WINDOWS_FIXTURE",
        frames: durations.length,
        roundTripMs: durations.map(Math.round),
        gameImpactMeasured: false,
      }),
    );
  },
);
