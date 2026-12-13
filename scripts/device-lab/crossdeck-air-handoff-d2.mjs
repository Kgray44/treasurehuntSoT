import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runBrowserAuthority } from "../sounding-line/browser-authority.mjs";
import { inspectAndroidChromeTrial } from "./android-chrome-lease.mjs";

const commit = "7084223862cb1892ce79f5f0e7d2662c935e449e";
const tree = "45a91130dfefa742d4cafaeed57f04d2fd9caf2f";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sidecars = ["-journal", "-wal", "-shm", ""];

export function assertCrossdeckD2Receipt(receipt) {
  assert.equal(receipt.version, 2);
  assert.equal(receipt.scenarioId, "crossdeck.air-handoff");
  assert.equal(receipt.source.sourceSha, commit);
  assert.equal(receipt.source.sourceTree, tree);
  assert.match(receipt.source.sourceFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(receipt.tier, "D2");
  assert.equal(receipt.profile, "android-emulator");
  assert.equal(receipt.physicalOrVirtual, "VIRTUAL");
  assert.equal(receipt.evidenceClass, "EMULATOR_PROVEN");
  assert.equal(receipt.passFailDisposition, "PASS");
  assert.equal(receipt.cleanupReceipt.result, "PASS");
  assert.deepEqual(receipt.cleanupReceipt.remainingResources, []);
  assert.deepEqual(receipt.unsupportedCapabilities, []);
  for (const id of [
    "crossdeck.phase2.continuity",
    "crossdeck.air-handoff.android-receiver",
    "crossdeck.air-handoff.browser-haptic-request",
  ]) {
    assert.ok(
      receipt.assertions.some((entry) => entry.id === id && entry.state === "PASS"),
      `Missing assertion ${id}`,
    );
  }
}

async function run([databaseInput, manifestInput, ...extra]) {
  assert.ok(
    databaseInput && manifestInput && !extra.length,
    "Usage: crossdeck-air-handoff-d2.mjs <prepared SQLite path> <sealed web manifest>",
  );
  assert.equal(process.platform, "linux", "Use the admitted Linux KVM emulator runner");
  assert.equal(process.env.CROSSDECK_ANDROID_OWNED, "1", "An exclusive AVD lease is required");
  assert.match(process.env.CROSSDECK_ANDROID_SERIAL ?? "", /^emulator-\d+$/);
  const root = realpathSync(process.cwd());
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", cwd: root }).trim();
  assert.equal(realpathSync(git("rev-parse", "--show-toplevel")), root);
  assert.equal(git("rev-parse", "HEAD"), commit);
  assert.equal(git("rev-parse", "HEAD^{tree}"), tree);
  assert.ok(
    ["", "?? .voyagewright-workspace.json"].includes(git("status", "--porcelain", "--untracked-files=all")),
    "Use the exact candidate checkout",
  );
  const dbRoot = path.join(root, "artifacts", "sounding-line", `generic-${commit.slice(0, 12)}`);
  assert.equal(realpathSync(dbRoot), dbRoot);
  const prepared = path.resolve(databaseInput);
  assert.equal(path.dirname(prepared), dbRoot);
  assert.match(path.basename(prepared), /^validation-isolated-\d{8}-\d{9}-[a-f0-9]{32}\.db$/);
  const stat = lstatSync(prepared);
  assert.ok(stat.isFile() && stat.size <= 128 * 1024 * 1024, "Use the bounded synthetic SQLite fixture");
  assert.ok(
    sidecars.slice(0, -1).every((suffix) => !existsSync(prepared + suffix)),
    "Close the fixture before use",
  );
  const supplied = JSON.parse(readFileSync(manifestInput, "utf8"));
  assert.equal(supplied.commit, commit);
  assert.equal(supplied.tree, tree);
  assert.equal(supplied.nodeVersion, process.version);
  assert.equal(supplied.overlay, null);
  const runDir = mkdtempSync(path.join(dbRoot, "crossdeck-d2-"));
  const seal = path.join(runDir, "build-identity.json");
  execFileSync(
    process.execPath,
    [fileURLToPath(new URL("./seal-sea-trial-web-build.mjs", import.meta.url)), root, commit, seal],
    {
      cwd: root,
      env: { ...process.env, NEXT_DIST_DIR: ".next" },
      stdio: "inherit",
      timeout: 120000,
    },
  );
  const manifest = JSON.parse(readFileSync(seal, "utf8"));
  assert.equal(manifest.buildSha256, supplied.buildSha256, "Sealed build changed");
  const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME;
  assert.ok(sdk && path.isAbsolute(sdk), "Configure the admitted Android SDK with an absolute path");
  const serial = process.env.CROSSDECK_ANDROID_SERIAL;
  const adb = (args) =>
    execFileSync(path.join(sdk, "platform-tools", "adb"), args, {
      cwd: root,
      encoding: "utf8",
      timeout: 30_000,
    });
  assert.deepEqual(await inspectAndroidChromeTrial(adb, serial), { forwards: false, reverses: false });
  const stamp = new Date().toISOString().replace(/\D/g, "");
  const database = path.join(
    dbRoot,
    `validation-isolated-${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomUUID().replaceAll("-", "")}.db`,
  );
  const fixtureSha256 = sha256(readFileSync(prepared));
  copyFileSync(prepared, database, constants.COPYFILE_EXCL);
  const results = path.join(runDir, "results");
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      [
        "PATH",
        "HOME",
        "TMPDIR",
        "LANG",
        "ANDROID_HOME",
        "ANDROID_SDK_ROOT",
        "ADB_SERVER_SOCKET",
        "ANDROID_ADB_SERVER_ADDRESS",
        "ANDROID_ADB_SERVER_PORT",
        "PLAYWRIGHT_BROWSERS_PATH",
        "GITHUB_ACTIONS",
        "CROSSDECK_ANDROID_OWNED",
        "CROSSDECK_ANDROID_SERIAL",
      ].includes(name),
    ),
  );
  let closed = false;
  let status = "FAIL";
  let nativeReceiptSha256;
  let hostCleanup;
  let failureCategory;
  const remainingResources = [];
  try {
    assert.equal(sha256(readFileSync(database)), fixtureSha256, "Synthetic fixture changed while copying");
    const result = await runBrowserAuthority({
      root,
      environment: {
        ...environment,
        DATABASE_URL: `file:${database}`,
        SOUNDING_LINE_SUITE_PROFILE: "generic",
        SOUNDING_LINE_TASK_OWNED_HTTP: "1",
        SOUNDING_LINE_INTERNAL_RUNTIME: "1",
        FOREVER_VALIDATION_ISOLATION: "1",
        FOREVER_VALIDATION_PRODUCTION_IDENTITY: "1",
        FOREVER_VALIDATION_NONCE_HASH: sha256(`sounding-line:${commit}:generic`),
        CROSSDECK_RUN_D2: "1",
      },
      browserScriptArguments: [
        "node_modules/@playwright/test/cli.js",
        "test",
        "tests/e2e/crossdeck-chart-gesture.spec.ts",
        "--grep",
        "runs the registered Air Handoff in Device Lab D2$",
        "--project",
        "chromium",
        "--workers",
        "1",
        "--reporter",
        "list",
        "--output",
        results,
      ],
      executionTimeoutMs: 8 * 60_000,
    });
    closed = result.lifecycle?.cleanup?.status === "PASS";
    hostCleanup = result.lifecycle?.cleanup;
    failureCategory = result.failureCategory;
    assert.ok(closed && !result.failureCategory, "Owned browser execution or cleanup failed");
    const records = readdirSync(results, { recursive: true }).filter(
      (name) => path.basename(name) === "crossdeck.air-handoff-D2.json",
    );
    assert.equal(records.length, 1, "The selected test did not produce one D2 receipt");
    const bytes = readFileSync(path.join(results, records[0]));
    const receipt = JSON.parse(bytes);
    nativeReceiptSha256 = sha256(bytes);
    assertCrossdeckD2Receipt(receipt);
    const screenshot = receipt.artifacts.find((item) => item.kind === "SCREENSHOT");
    assert.ok(
      screenshot && path.dirname(realpathSync(screenshot.path)) === path.dirname(path.join(results, records[0])),
    );
    assert.equal(sha256(readFileSync(screenshot.path)), screenshot.sha256, "D2 screenshot digest mismatch");
    status = "PASS";
  } finally {
    if (closed) {
      // The exact #913 test owns its mappings. Check them independently after
      // Playwright exits, and stop only Chrome on the explicitly leased AVD.
      try {
        const mappings = await inspectAndroidChromeTrial(adb, serial);
        if (mappings.forwards) remainingResources.push("android-forward-mapping");
        if (mappings.reverses) remainingResources.push("android-reverse-mapping");
        adb(["-s", serial, "shell", "am", "force-stop", "com.android.chrome"]);
      } catch {
        remainingResources.push("android-cleanup-unconfirmed");
      }
      for (const suffix of sidecars) {
        try {
          if (lstatSync(database + suffix, { throwIfNoEntry: false })) unlinkSync(database + suffix);
        } catch {
          remainingResources.push(suffix || "database");
        }
      }
    } else remainingResources.push("database-held-for-process-review", "android-cleanup-unconfirmed");
    writeFileSync(
      path.join(runDir, "d2-run-receipt.json"),
      JSON.stringify(
        {
          commit,
          tree,
          tier: "D2",
          buildSha256: manifest.buildSha256,
          fixtureSha256,
          nativeReceiptSha256,
          buildSealSha256: sha256(readFileSync(seal)),
          launcherSha256: sha256(readFileSync(new URL(import.meta.url))),
          status: remainingResources.length ? "FAIL" : status,
          ...(hostCleanup ? { hostCleanup } : {}),
          ...(failureCategory ? { failureCategory } : {}),
          remainingResources,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx", mode: 0o600 },
    );
  }
  assert.equal(remainingResources.length, 0, "D2 fixture cleanup is unresolved");
}

if (import.meta.main) await run(process.argv.slice(2));
