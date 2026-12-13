import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { inspectAndroidChromeTrial, withAndroidChrome } from "../../scripts/device-lab/android-chrome-lease.mjs";
import { assertCrossdeckD2Receipt } from "../../scripts/device-lab/crossdeck-air-handoff-d2.mjs";
import { runSeaTrialReceipt } from "../../scripts/device-lab/sea-trial-receipt.mjs";

const lease = { serial: "emulator-5554", appPort: "3172", owned: true };

test("Air Handoff preflight identifies only mappings belonging to the leased emulator", async () => {
  const calls = [];
  const adb = (args) => {
    calls.push(args);
    if (args.includes("ro.kernel.qemu")) return "1\n";
    if (args.includes("pm")) return "package:/data/app/chrome\n";
    if (args.includes("forward")) return "emulator-5556 tcp:3210 localabstract:chrome_devtools_remote\n";
    return "host tcp:3172 tcp:3172\n";
  };
  assert.deepEqual(await inspectAndroidChromeTrial(adb, lease.serial), { forwards: false, reverses: true });
  assert.ok(calls.every(([option, serial]) => option === "-s" && serial === lease.serial));
  await assert.rejects(
    inspectAndroidChromeTrial(() => "0", lease.serial),
    /PHYSICAL_ANDROID_FORBIDDEN_FOR_D2/,
  );
});

test("Air Handoff launcher rejects unsupported, mislabeled and unclean D2 receipts", () => {
  const receipt = {
    version: 2,
    scenarioId: "crossdeck.air-handoff",
    source: {
      sourceSha: "7084223862cb1892ce79f5f0e7d2662c935e449e",
      sourceTree: "45a91130dfefa742d4cafaeed57f04d2fd9caf2f",
      sourceFingerprint: "c".repeat(64),
    },
    tier: "D2",
    profile: "android-emulator",
    physicalOrVirtual: "VIRTUAL",
    evidenceClass: "EMULATOR_PROVEN",
    passFailDisposition: "PASS",
    cleanupReceipt: { result: "PASS", remainingResources: [] },
    unsupportedCapabilities: [],
    assertions: [
      "crossdeck.phase2.continuity",
      "crossdeck.air-handoff.android-receiver",
      "crossdeck.air-handoff.browser-haptic-request",
    ].map((id) => ({ id, state: "PASS" })),
  };
  assert.doesNotThrow(() => assertCrossdeckD2Receipt(receipt));
  assert.throws(() => assertCrossdeckD2Receipt({ ...receipt, tier: "D1" }));
  assert.throws(() => assertCrossdeckD2Receipt({ ...receipt, passFailDisposition: "UNSUPPORTED" }));
  assert.throws(() =>
    assertCrossdeckD2Receipt({ ...receipt, cleanupReceipt: { result: "PASS", remainingResources: ["reverse"] } }),
  );
  assert.throws(() => assertCrossdeckD2Receipt({ ...receipt, assertions: [] }));
});

test("D2 does not act on an unowned or physical device", async () => {
  const calls = [];
  const adb = async (args) => {
    calls.push(args);
    return "0\n";
  };
  await assert.rejects(withAndroidChrome(adb, { ...lease, owned: false }, assert.fail), /OWNED_EMULATOR_REQUIRED/);
  await assert.rejects(withAndroidChrome(adb, lease, assert.fail), /PHYSICAL_ANDROID_FORBIDDEN/);
  assert.deepEqual(calls, [["-s", lease.serial, "shell", "getprop", "ro.kernel.qemu"]]);
});

test("D2 rejects a pre-existing reverse mapping and leaves it alone", async () => {
  const calls = [];
  const adb = async (args) => {
    calls.push(args.slice(2));
    if (args.includes("--no-rebind")) throw new Error("occupied");
    return "1\n";
  };
  await assert.rejects(withAndroidChrome(adb, lease, assert.fail), /occupied/);
  assert.deepEqual(calls, [
    ["shell", "getprop", "ro.kernel.qemu"],
    ["reverse", "--no-rebind", "tcp:3172", "tcp:3172"],
  ]);
});

test("D2 releases the reverse tunnel after a partial Chrome launch", async () => {
  const calls = [];
  const adb = async (args) => {
    calls.push(args.slice(2));
    if (args.includes("start")) return "Status: timeout\n";
    return "1\n";
  };
  await assert.rejects(withAndroidChrome(adb, lease, assert.fail), /CHROME_UNAVAILABLE/);
  assert.deepEqual(calls.slice(-2), [
    ["shell", "am", "force-stop", "com.android.chrome"],
    ["reverse", "--remove", "tcp:3172"],
  ]);
});

test("D2 attempts every cleanup after a browser and forward cleanup failure", async () => {
  const calls = [];
  const adb = async (args) => {
    calls.push(args.slice(2));
    if (args.includes("start")) return "Status: ok\n";
    if (args.includes("tcp:0")) return "49152\n";
    if (args.includes("--remove") && args.includes("forward")) throw new Error("forward cleanup");
    return "1\n";
  };
  await assert.rejects(
    withAndroidChrome(adb, lease, async (url) => {
      assert.equal(url, "http://127.0.0.1:49152");
      throw new Error("browser failed");
    }),
    (error) => {
      assert.deepEqual(
        error.errors.map((failure) => failure.message),
        ["browser failed", "forward cleanup"],
      );
      return true;
    },
  );
  assert.deepEqual(calls.slice(-3), [
    ["forward", "--remove", "tcp:49152"],
    ["shell", "am", "force-stop", "com.android.chrome"],
    ["reverse", "--remove", "tcp:3172"],
  ]);
});

test("Reach receipt counts unique eligible opportunities and preserves synthetic provenance", (t) => {
  const dir = mkdtempSync(path.join(process.cwd(), ".sea-trial-test-"));
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(path.join(dir, name));
    rmdirSync(dir);
  });
  const observationsFile = path.join(dir, "observations.json");
  const manifest = path.join(dir, "manifest.json");
  const resolveTree = (commit) => {
    assert.equal(commit, "3ff1dd37d9055fa3266d0d95cf553eed379c25d8");
    return "f7eda014734ceb34d1779eb52ac3a176be5e0660";
  };
  const run = (command, ...args) => runSeaTrialReceipt([command, "reach", "D4", ...args], resolveTree);
  assert.throws(
    () => runSeaTrialReceipt(["plan", "reach", "D4", observationsFile], () => "wrong"),
    /Candidate tree mismatch/,
  );
  assert.equal(run("plan", observationsFile), 0);
  const observations = JSON.parse(readFileSync(observationsFile));
  observations.mode = "synthetic";
  observations.session = "synthetic-cohort";
  observations.samplingLimitations = "Constructed inputs for receipt rehearsal.";
  observations.reachMetrics = {
    pointingP95Percent: 3,
    jitterP95Percent: 1,
    latencyP95Ms: 120,
    acquiredWithin1500Ms: 19,
    acquiredTrials: 20,
    selected: 19,
    selectionTrials: 20,
    unresolvedActivations: 0,
    lossActivations: 0,
  };
  for (const gate of Object.values(observations.gates)) Object.assign(gate, { state: "PASS", evidence: "fixture.txt" });
  writeFileSync(path.join(dir, "fixture.txt"), "Synthetic fixture\n");
  const build = { ...observations.source, buildSha256: "a".repeat(64), fixtureSha256: "b".repeat(64) };
  writeFileSync(manifest, JSON.stringify(build));
  observations.noActionOpportunities = Array.from({ length: 599 }, (_, i) => ({
    id: `opp-${i}`,
    participant: "synthetic",
    hand: i % 2 ? "left" : "right",
    condition: "ambient-motion",
    mode: "absolute",
    outcome: "no-activation",
  }));
  observations.noActionOpportunities.push({
    id: "excluded",
    participant: "synthetic",
    hand: "right",
    condition: "interruption",
    mode: "absolute",
    outcome: "excluded",
    reason: "operator-interruption",
  });
  const record = (name) => {
    writeFileSync(observationsFile, JSON.stringify(observations));
    return run("receipt", manifest, observationsFile, dir, path.join(dir, name));
  };
  assert.equal(record("short.json"), 2);
  observations.noActionOpportunities.push({ ...observations.noActionOpportunities[0], id: "opp-599" });
  assert.equal(record("complete.json"), 0);
  const receipt = JSON.parse(readFileSync(path.join(dir, "complete.json")));
  assert.equal(receipt.classification, "SYNTHETIC_RECEIPT_REHEARSAL");
  assert.equal(receipt.qualification, "PENDING_OWNER_REVIEW");
  assert.equal(receipt.reach.count, 600);
  assert.equal(receipt.reach.excluded, 1);
  assert.deepEqual(receipt.reach.modes.absolute, { count: 600, falseActivations: 0, excluded: 1 });
  assert.ok(receipt.reach.upper95 > 0.0049 && receipt.reach.upper95 < 0.005);
  observations.reachMetrics.latencyP95Ms++;
  assert.equal(record("slow.json"), 2);
  observations.reachMetrics.latencyP95Ms--;
  observations.remainingResources.push("camera-track");
  assert.equal(record("remaining.json"), 2);
  observations.noActionOpportunities.push(observations.noActionOpportunities[0]);
  assert.throws(() => record("duplicate.json"), /duplicate opportunity/);
  writeFileSync(manifest, JSON.stringify({ ...build, tree: "f".repeat(40) }));
  assert.throws(() => record("wrong-tree.json"), /Build manifest tree mismatch/);
});
