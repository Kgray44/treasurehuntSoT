import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const candidates = {
  sextant: {
    pr: 709,
    commit: "ae870028be607bc948ddd79b8b8fe16dba279950",
    tree: "7831a3f9be1dab2ae9a4adb5c025f82e9066eb79",
    D4: [
      "signed-device-build",
      "permission-lifecycle",
      "real-sensors",
      "hardware-haptics",
      "zero-progression",
      "cleanup",
    ],
  },
  reach: {
    pr: 910,
    commit: "3ff1dd37d9055fa3266d0d95cf553eed379c25d8",
    tree: "f7eda014734ceb34d1779eb52ac3a176be5e0660",
    D4: [
      "reference-matrix",
      "left-and-right-hand",
      "held-out-accuracy",
      "acquisition-and-selection",
      "camera-to-visible-latency",
      "unsnapped-jitter",
      "ambiguity-and-loss",
      "cleanup",
    ],
    D5: ["field-usability", "fatigue-and-confidence", "accessible-alternatives", "cleanup"],
  },
  crossdeck: {
    pr: 913,
    commit: "7084223862cb1892ce79f5f0e7d2662c935e449e",
    tree: "45a91130dfefa742d4cafaeed57f04d2fd9caf2f",
    D4: [
      "live-camera",
      "hardware-haptics",
      "intended-receiver-and-ack",
      "negative-and-recovery",
      "accessible-alternatives",
      "cleanup",
    ],
    D5: [
      "live-camera",
      "hardware-haptics",
      "multiple-eligible-screens",
      "authorization-and-rejoin",
      "one-transfer-and-receipt",
      "cleanup",
    ],
  },
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = /^[a-f0-9]{64}$/;
const alias = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const states = new Set(["PASS", "FAIL", "PENDING", "UNSUPPORTED"]);

function readBounded(file, maxBytes) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && stat.size <= maxBytes, "Expected a bounded regular file");
  return readFileSync(file);
}

function writeReceipt(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}

// One-sided 95% Clopper–Pearson bound. Opportunities must be independent for
// the binomial interpretation. The receipt preserves the operator's limits.
function upperBound(events, count) {
  if (events === count) return 1;
  if (events === 0) return 1 - Math.pow(0.05, 1 / count);
  let low = events / count;
  let high = 1;
  for (let i = 0; i < 48; i++) {
    const p = (low + high) / 2;
    let logMass = count * Math.log1p(-p);
    let cumulative = Math.exp(logMass);
    for (let j = 1; j <= events; j++) {
      logMass += Math.log((count - j + 1) / j) + Math.log(p) - Math.log1p(-p);
      cumulative += Math.exp(logMass);
    }
    if (cumulative > 0.05) low = p;
    else high = p;
  }
  return high;
}

function summarizeReach(rows) {
  assert.ok(Array.isArray(rows) && rows.length <= 10000, "Expected up to 10,000 recorded opportunities");
  const seen = new Set();
  const participants = new Map();
  const modes = new Map();
  let count = 0;
  let falseActivations = 0;
  let excluded = 0;
  for (const row of rows) {
    assert.ok(
      alias.test(row.id ?? "") && alias.test(row.participant ?? "") && !seen.has(row.id),
      "Invalid or duplicate opportunity",
    );
    assert.ok(["left", "right"].includes(row.hand), "Record the hand used");
    assert.ok(alias.test(row.condition ?? "") && alias.test(row.mode ?? ""), "Record the trial condition and mode");
    assert.ok(
      ["no-activation", "false-activation", "excluded"].includes(row.outcome),
      "Record the opportunity outcome",
    );
    seen.add(row.id);
    const key = `${row.participant}/${row.hand}`;
    const tally = participants.get(key) ?? { count: 0, falseActivations: 0, excluded: 0 };
    const modeTally = modes.get(row.mode) ?? { count: 0, falseActivations: 0, excluded: 0 };
    if (row.outcome === "excluded") {
      assert.ok(alias.test(row.reason ?? ""), "Record an exclusion reason code");
      excluded++;
      tally.excluded++;
      modeTally.excluded++;
    } else {
      count++;
      tally.count++;
      modeTally.count++;
      if (row.outcome === "false-activation") {
        falseActivations++;
        tally.falseActivations++;
        modeTally.falseActivations++;
      }
    }
    participants.set(key, tally);
    modes.set(row.mode, modeTally);
  }
  return {
    count,
    falseActivations,
    excluded,
    minimum: 600,
    countMet: count >= 600,
    upper95: count ? upperBound(falseActivations, count) : null,
    participants: Object.fromEntries(participants),
    modes: Object.fromEntries(modes),
  };
}

function reachMetrics(metrics) {
  if (metrics === null) return { status: "PENDING" };
  const {
    pointingP95Percent,
    jitterP95Percent,
    latencyP95Ms,
    acquiredWithin1500Ms,
    acquiredTrials,
    selected,
    selectionTrials,
    unresolvedActivations,
    lossActivations,
  } = metrics;
  assert.ok(
    [pointingP95Percent, jitterP95Percent, latencyP95Ms].every((n) => Number.isFinite(n) && n >= 0),
    "Expected nonnegative measured p95 values",
  );
  assert.ok(
    [acquiredWithin1500Ms, acquiredTrials, selected, selectionTrials, unresolvedActivations, lossActivations].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ),
    "Expected measured trial counts",
  );
  assert.ok(
    acquiredTrials > 0 && selectionTrials > 0 && acquiredWithin1500Ms <= acquiredTrials && selected <= selectionTrials,
    "Expected valid acquisition and selection denominators",
  );
  const passed =
    pointingP95Percent <= 3 &&
    jitterP95Percent <= 1 &&
    latencyP95Ms <= 120 &&
    acquiredWithin1500Ms / acquiredTrials >= 0.95 &&
    selected / selectionTrials >= 0.95 &&
    unresolvedActivations === 0 &&
    lossActivations === 0;
  return {
    status: passed ? "PASS" : "FAIL",
    pointingP95Percent,
    jitterP95Percent,
    latencyP95Ms,
    acquiredWithin1500Ms,
    acquiredTrials,
    selected,
    selectionTrials,
    unresolvedActivations,
    lossActivations,
  };
}

export function runSeaTrialReceipt(
  argv,
  resolveTree = (commit) => execFileSync("git", ["rev-parse", `${commit}^{tree}`], { encoding: "utf8" }).trim(),
) {
  const [command, project, tier, ...args] = argv;
  const candidate = Object.hasOwn(candidates, project) ? candidates[project] : undefined;
  assert.ok(
    candidate && ["D4", "D5"].includes(tier) && candidate[tier],
    "Select a registered project and physical tier",
  );
  const gates = candidate[tier];
  const source = { pr: candidate.pr, commit: candidate.commit, tree: candidate.tree };
  assert.equal(resolveTree(source.commit), source.tree, "Candidate tree mismatch");
  const reachD4 = project === "reach" && tier === "D4";

  if (command === "plan" && args.length === 1) {
    writeReceipt(args[0], {
      source,
      project,
      tier,
      mode: "assisted",
      session: "",
      devices: [],
      consentRef: "",
      authorizationRef: "",
      gates: Object.fromEntries(gates.map((id) => [id, { state: "PENDING", evidence: "" }])),
      remainingResources: [],
      ...(reachD4 ? { noActionOpportunities: [], samplingLimitations: "", reachMetrics: null } : {}),
    });
  } else if (command === "receipt" && args.length === 4) {
    const [manifestFile, observationsFile, evidenceDirectory, output] = args;
    const manifestBytes = readBounded(manifestFile, 8 * 1024 * 1024);
    const observationsBytes = readBounded(observationsFile, 4 * 1024 * 1024);
    const manifest = JSON.parse(manifestBytes);
    const observations = JSON.parse(observationsBytes);
    assert.equal(manifest.commit, source.commit, "Build manifest commit mismatch");
    assert.equal(manifest.tree, source.tree, "Build manifest tree mismatch");
    assert.match(manifest.buildSha256 ?? "", digest, "Build digest missing");
    assert.match(manifest.fixtureSha256 ?? "", digest, "Fixture digest missing");
    assert.deepEqual(observations.source, source, "Observation source mismatch");
    assert.equal(observations.project, project);
    assert.equal(observations.tier, tier);
    assert.ok(["assisted", "synthetic"].includes(observations.mode));
    assert.match(observations.session ?? "", alias, "Use a pseudonymous session alias");
    assert.ok(
      Array.isArray(observations.remainingResources) &&
        observations.remainingResources.every((id) => typeof id === "string" && alias.test(id)),
      "Record remaining resource aliases",
    );
    if (observations.mode === "assisted") {
      assert.match(observations.consentRef ?? "", alias, "Consent record alias required");
      assert.match(observations.authorizationRef ?? "", alias, "Authorization record alias required");
      assert.ok(Array.isArray(observations.devices) && observations.devices.length > 0, "Device inventory required");
      for (const device of observations.devices) {
        for (const field of ["alias", "model", "os", "runtime", "role"])
          assert.match(device[field] ?? "", alias, `Device ${field} required`);
      }
    }
    assert.deepEqual(
      Object.keys(observations.gates).sort(),
      [...gates].sort(),
      "Checklist does not match the selected project and tier",
    );
    const results = Object.fromEntries(
      gates.map((id) => {
        const { state, evidence } = observations.gates[id];
        assert.ok(states.has(state), "Invalid observation state");
        if (["PASS", "FAIL"].includes(state)) assert.ok(evidence, "Observed results need sanitized evidence");
        if (!evidence) return [id, { state }];
        assert.match(
          evidence,
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,75}\.(?:json|jsonl|txt)$/,
          "Use a local sanitized evidence filename",
        );
        const bytes = readBounded(path.join(evidenceDirectory, evidence), 8 * 1024 * 1024);
        assert.ok(bytes.length, "Observation evidence is empty");
        return [id, { state, evidence, sha256: sha256(bytes) }];
      }),
    );
    const reach = reachD4 ? summarizeReach(observations.noActionOpportunities) : undefined;
    const metrics = reach ? reachMetrics(observations.reachMetrics) : undefined;
    const samplingLimitations = observations.samplingLimitations;
    if (reach?.count)
      assert.ok(
        typeof samplingLimitations === "string" &&
          samplingLimitations.trim().length > 0 &&
          samplingLimitations.length <= 1000,
        "Describe independence and sampling limits",
      );
    const complete =
      Object.values(results).every(({ state }) => state === "PASS") &&
      observations.remainingResources.length === 0 &&
      (!reach || (reach.countMet && metrics?.status === "PASS"));
    writeReceipt(output, {
      source,
      project,
      requestedTier: tier,
      session: observations.session,
      classification:
        observations.mode === "synthetic" ? "SYNTHETIC_RECEIPT_REHEARSAL" : "ASSISTED_OBSERVATIONS_PENDING_REVIEW",
      checklistComplete: complete,
      qualification: "PENDING_OWNER_REVIEW",
      buildSha256: manifest.buildSha256,
      fixtureSha256: manifest.fixtureSha256,
      receiptToolSha256: sha256(readFileSync(new URL(import.meta.url))),
      manifestSha256: sha256(manifestBytes),
      observationsSha256: sha256(observationsBytes),
      ...(observations.mode === "assisted"
        ? {
            consentRef: observations.consentRef,
            authorizationRef: observations.authorizationRef,
            devices: observations.devices.map(({ alias, model, os, runtime, role }) => ({
              alias,
              model,
              os,
              runtime,
              role,
            })),
          }
        : {}),
      results,
      remainingResources: observations.remainingResources,
      ...(reach ? { reach: { ...reach, samplingLimitations, metrics } } : {}),
    });
    return complete ? 0 : 2;
  } else {
    throw new Error(
      "Usage: sea-trial-receipt.mjs plan <project> <tier> <new JSON> | receipt <project> <tier> <manifest JSON> <observations JSON> <evidence dir> <new JSON>",
    );
  }
  return 0;
}

if (import.meta.main) process.exitCode = runSeaTrialReceipt(process.argv.slice(2));
