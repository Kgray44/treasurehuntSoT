import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  bounded,
  processExit,
  spawnOwnedProcess,
  stopOwnedProcess,
} from "../../scripts/sounding-line/owned-process.mjs";

const macOS = { skip: process.platform !== "darwin" };
const launch = (script, args = []) =>
  spawnOwnedProcess(process.execPath, ["-e", script, ...args], {
    root: process.cwd(),
    env: process.env,
    macNativeProcessGroup: true,
    cleanupOptions: { gracefulMs: 100, forceMs: 3000 },
  });

test("macOS guardian preserves a natural exit and closes a group with an orphaned worker", macOS, async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "owned-macos-test-"));
  const ready = path.join(directory, "worker");
  const worker =
    'process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)';
  const leader =
    'const { spawn } = require("node:child_process"); const fs = require("node:fs"); spawn(process.execPath, ["-e", process.argv[1], process.argv[2]]).unref(); const timer = setInterval(() => { if (fs.existsSync(process.argv[2])) { clearInterval(timer); process.exit(7); } }, 20);';
  const child = launch(leader, [worker, ready]);
  t.after(async () => {
    await stopOwnedProcess(child);
    await rm(directory, { recursive: true, force: true });
  });
  assert.equal((await bounded(() => processExit(child), 10000, "MACOS_GUARDIAN_TIMEOUT")).code, 7);
  const pid = Number(await readFile(ready, "utf8"));
  const cleanup = await stopOwnedProcess(child);
  assert.equal(cleanup.ownership, "MACOS_NATIVE_UI_PROCESS_GROUP");
  assert.equal(cleanup.status, "PASS");
  assert.equal(cleanup.treeReaped && cleanup.streamsClosed && cleanup.escalated, true);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("macOS guardian records a clean natural exit without residual workers", macOS, async (t) => {
  const child = launch("process.exit(0)");
  t.after(() => stopOwnedProcess(child));
  assert.deepEqual(await bounded(() => processExit(child), 10000, "MACOS_GUARDIAN_TIMEOUT"), {
    code: 0,
    signal: null,
    guardianExitCode: 0,
  });
  const cleanup = await stopOwnedProcess(child);
  assert.equal(cleanup.status, "PASS");
  assert.equal(cleanup.treeReaped && cleanup.streamsClosed, true);
  assert.equal(cleanup.escalated, false);
});

test("macOS guardian stops a running payload when the supervisor closes its lease", macOS, async (t) => {
  const child = launch("setInterval(() => {}, 1000)");
  t.after(() => stopOwnedProcess(child));
  const cleanup = await stopOwnedProcess(child);
  assert.equal(cleanup.ownership, "MACOS_NATIVE_UI_PROCESS_GROUP");
  assert.equal(cleanup.status, "PASS");
  assert.equal(cleanup.treeReaped && cleanup.streamsClosed, true);
});
