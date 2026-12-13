// Inert Git repositories and fixed clocks only; no provider, campaign or private key.
import assert from "node:assert/strict";
import test from "node:test";
import childProcess, { execFileSync, spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertExceptionExecution,
  bindExperienceException,
  exceptionSuitePlan,
  trustedExceptions,
} from "../../scripts/sounding-line/experience-exception.mjs";
const sourceRoot = fileURLToPath(new URL("../..", import.meta.url));
const installed = "408f37389e6dd358b1ab005d91f3f588405f61db";
const registryFile = "testing/product-experience-exceptions.json";
const registryBytes = execFileSync("git", ["show", installed + ":" + registryFile], {
  cwd: sourceRoot,
  maxBuffer: 16 * 1024 * 1024,
});
const fixed = Date.parse("2026-10-22T04:05:21Z");
const expired = /PRODUCT_EXPERIENCE_EXCEPTION_R26_RECORD_OR_EXPIRY_CHANGED/u;
function fixture(t, mutate = () => {}, addCandidate = () => {}, addBase = () => {}) {
  const temp = mkdtempSync(path.join(tmpdir(), "r26-unrelated-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = path.join(temp, "repo");
  mkdirSync(root);
  const git = (...args) =>
    execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    }).trim();
  git("init", "--quiet");
  git("config", "user.name", "Synthetic");
  git("config", "user.email", "synthetic@example.invalid");
  mkdirSync(path.join(root, "testing"));
  mkdirSync(path.join(root, "scripts/sounding-line"), { recursive: true });
  const registry = JSON.parse(registryBytes);
  mutate(registry);
  writeFileSync(path.join(root, registryFile), JSON.stringify(registry));
  writeFileSync(path.join(root, "testing/contracts.json"), '{"contracts":[]}\n');
  writeFileSync(path.join(root, "scripts/sounding-line/experience-current-r26.mjs"), "// inert installed sentinel\n");
  addBase(root, registry);
  git("add", ".");
  git("commit", "--quiet", "-m", "inert installed registry");
  const baseSha = git("rev-parse", "HEAD");
  writeFileSync(path.join(root, "unrelated.txt"), "synthetic unrelated maintenance\n");
  git("add", ".");
  addCandidate(root, registry);
  git("add", ".");
  git("commit", "--quiet", "-m", "unrelated change");
  const candidateSha = git("rev-parse", "HEAD");
  const clock = path.join(temp, "clock.mjs");
  writeFileSync(
    clock,
    `const OriginalDate=Date;globalThis.Date=class extends OriginalDate{constructor(...a){super(...(a.length?a:[${fixed}]));}static now(){return ${fixed};}};\n`,
  );
  const output = path.join(temp, "output.txt"),
    event = path.join(temp, "event.json");
  const snapshot = () => ({
    refs: git("for-each-ref", "--format=%(refname) %(objectname)"),
    head: git("rev-parse", "HEAD"),
    registry: readFileSync(path.join(root, registryFile)).toString("base64"),
  });
  const cli = (operation, prNumber, selectedCandidate = candidateSha) => {
    writeFileSync(
      event,
      JSON.stringify({ pull_request: { number: prNumber }, inputs: { experience_mode: "ordinary" } }),
    );
    writeFileSync(output, "SYNTHETIC_OUTPUT_PREFIX\n");
    const result = spawnSync(
      process.execPath,
      [
        "--max-old-space-size=512",
        "--import",
        pathToFileURL(clock).href,
        path.join(sourceRoot, "scripts/sounding-line/experience-exception.mjs"),
        "--operation",
        operation,
        "--workspace",
        root,
        "--base",
        baseSha,
        "--candidate",
        selectedCandidate,
      ],
      {
        cwd: root,
        windowsHide: true,
        encoding: "utf8",
        timeout: 15000,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, GITHUB_SHA: baseSha, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, GH_TOKEN: "" },
      },
    );
    assert.equal(result.error, undefined);
    return { ...result, output: readFileSync(output, "utf8") };
  };
  return { root, baseSha, candidateSha, git, snapshot, cli };
}

function advanceProtectedMain(f) {
  const main = f.git("commit-tree", f.git("rev-parse", f.baseSha + "^{tree}"), "-p", f.baseSha, "-m", "advanced main");
  f.git("update-ref", "refs/remotes/origin/main", main);
}
function writeHistoryMarker(root, registry) {
  const file = path.join(root, registry.exceptions[0].immutableHistory[0].path);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "retained Crossdeck evidence");
}

test("ordinary replay can use its exact protected merge base after main advances", { timeout: 120000 }, async (t) => {
  const f = fixture(t, undefined, undefined, writeHistoryMarker);
  advanceProtectedMain(f);
  clock(t);
  const before = f.snapshot();
  const invoke = (environment) =>
    assertExceptionExecution({ root: f.root, plan: f, kind: "experience", environment, claim: true });
  assert.equal(await invoke({ SOUNDING_LINE_PR_NUMBER: "909" }), null);
  assert.equal(await exceptionSuitePlan({ ...f, environment: { SOUNDING_LINE_PR_NUMBER: "910" } }), null);
  for (const environment of [
    { SOUNDING_LINE_PR_NUMBER: "721" },
    { SOUNDING_LINE_PR_NUMBER: "909", SOUNDING_LINE_EXCEPTION_PHASE: "qualify" },
    { SOUNDING_LINE_PR_NUMBER: "909", SOUNDING_LINE_EXCEPTION_LEASE: "untrusted" },
  ]) {
    await assert.rejects(() => invoke(environment), expired);
  }
  assert.deepEqual(f.snapshot(), before);
});

test("an advanced main cannot hide new campaign source or tampered history", { timeout: 120000 }, async (t) => {
  clock(t);
  for (const [f, error] of [
    [fixture(t, undefined, writeHistoryMarker), expired],
    [
      fixture(
        t,
        (registry) => {
          registry.exceptions[0].status = "RETIRED";
        },
        undefined,
        writeHistoryMarker,
      ),
      /PRODUCT_EXPERIENCE_EXCEPTION_R26_REGISTRY_PREFIX_CHANGED/u,
    ],
  ]) {
    advanceProtectedMain(f);
    const before = f.snapshot();
    await assert.rejects(
      () => assertExceptionExecution({ root: f.root, plan: f, kind: "experience", environment: {} }),
      error,
    );
    assert.deepEqual(f.snapshot(), before);
  }
});
test("ordinary replay at current trusted main uses bounded indexed recognition", { timeout: 120000 }, async (t) => {
  const good = fixture(t, undefined, undefined, writeHistoryMarker);
  const newHistory = fixture(t, undefined, writeHistoryMarker);
  const tampered = fixture(
    t,
    (registry) => {
      registry.exceptions[0].status = "RETIRED";
    },
    undefined,
    writeHistoryMarker,
  );
  for (const f of [good, newHistory, tampered]) f.git("update-ref", "refs/remotes/origin/main", f.baseSha);
  clock(t);
  let authority = good,
    count = false,
    reads = 0;
  const nativeExec = childProcess.execFileSync;
  // Simulate the fixture's protected install: real Git objects and refs are
  // read from the chosen synthetic authority, never from candidate claims.
  t.mock.method(childProcess, "execFileSync", function (command, args, options) {
    if (command === "git") {
      if (count && ++reads > 100) throw new Error("CURRENT_BASE_IMMUTABLE_READ_BUDGET_EXCEEDED");
      if (options?.cwd && path.resolve(options.cwd) === path.resolve(sourceRoot)) {
        if (args.join(" ") === "rev-parse HEAD") return authority.baseSha + "\n";
        return Reflect.apply(nativeExec, this, [command, args, { ...options, cwd: authority.root }]);
      }
    }
    return Reflect.apply(nativeExec, this, [command, args, options]);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const invoke = (f, environment = { SOUNDING_LINE_PR_NUMBER: "910" }) =>
    assertExceptionExecution({ root: f.root, plan: f, kind: "experience", environment, claim: true });
  const before = good.snapshot();
  count = true;
  assert.equal(await invoke(good), null);
  count = false;
  assert(reads <= 100, `current-base scope exceeded 100 immutable Git reads: ${reads}`);
  t.diagnostic(`current-base recognition: ${reads} Git reads`);
  assert.equal(await exceptionSuitePlan({ ...good, environment: { SOUNDING_LINE_PR_NUMBER: "910" } }), null);
  for (const environment of [
    { SOUNDING_LINE_PR_NUMBER: "721" },
    { SOUNDING_LINE_PR_NUMBER: "721", SOUNDING_LINE_EXCEPTION_PHASE: "qualify" },
    { SOUNDING_LINE_PR_NUMBER: "721", SOUNDING_LINE_EXCEPTION_LEASE: "untrusted" },
    { SOUNDING_LINE_PR_NUMBER: "721", SOUNDING_LINE_R26_LOCAL_LEASE: "untrusted" },
  ])
    await assert.rejects(() => invoke(good, environment), expired);
  // The historical R26 clock admits the registry, not this synthetic attempt.
  // An explicit campaign must still fail its normal exact source/execution gate.
  t.mock.timers.setTime(Date.parse("2026-10-22T03:59:59Z"));
  assert(trustedExceptions(good.root, good.baseSha).some((record) => record.version === 26));
  await assert.rejects(
    () => invoke(good, { SOUNDING_LINE_PR_NUMBER: "721" }),
    (error) => {
      // The inert repository intentionally does not contain the historical
      // trusted ancestor. Reaching the real exact-ancestor check proves the
      // active registry did not make this synthetic candidate ordinary.
      assert.equal(error.status, 128);
      assert.match(
        error.message,
        new RegExp(`^Command failed: git merge-base --is-ancestor [a-f0-9]{40} ${good.baseSha}\\b`, "u"),
      );
      assert.doesNotMatch(error.message, expired);
      return true;
    },
  );
  t.mock.timers.setTime(fixed);
  assert.deepEqual(good.snapshot(), before);
  authority = newHistory;
  // Local refs alone must not obtain the bounded path for a forged current tip.
  reads = 0;
  count = true;
  await assert.rejects(() => invoke(good), /CURRENT_BASE_IMMUTABLE_READ_BUDGET_EXCEEDED/u);
  count = false;
  assert.deepEqual(good.snapshot(), before);
  const campaignBefore = newHistory.snapshot();
  await assert.rejects(() => invoke(newHistory), expired);
  assert.deepEqual(newHistory.snapshot(), campaignBefore);
  authority = tampered;
  const tamperedBefore = tampered.snapshot();
  await assert.rejects(() => invoke(tampered), /PRODUCT_EXPERIENCE_EXCEPTION_R26_REGISTRY_PREFIX_CHANGED/u);
  assert.deepEqual(tampered.snapshot(), tamperedBefore);
});

function clock(t) {
  t.mock.timers.enable({ apis: ["Date"], now: fixed });
}
test(
  "unrelated changed-head and same-source lookup retain every history signal within bounded reads",
  { timeout: 30000 },
  (t) => {
    const f = fixture(t);
    clock(t);
    const before = f.snapshot();
    const nativeExec = childProcess.execFileSync,
      reads = [];
    t.mock.method(childProcess, "execFileSync", function (...args) {
      if (args[0] === "git") reads.push(args[1]);
      return Reflect.apply(nativeExec, this, args);
    });
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    for (const candidateSha of [f.candidateSha, f.baseSha]) {
      const start = reads.length;
      assert.equal(bindExperienceException({ ...f, candidateSha, plan: {}, prNumber: 788 }), null);
      const calls = reads.slice(start);
      assert(calls.length <= 100, `unrelated scope exceeded 100 immutable Git reads: ${calls.length}`);
      if (candidateSha !== f.baseSha) {
        assert.equal(calls.filter((a) => a[0] === "ls-tree" && a[1] === "-rz" && a.length === 3).length, 2);
        t.diagnostic(`changed-head comparison: ${calls.length} Git reads, two complete inventories`);
      }
      for (const operation of ["reserve", "seal"]) {
        const r = f.cli(operation, 788, candidateSha);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, "");
        assert.equal(r.stderr, "");
        assert.equal(r.output, "SYNTHETIC_OUTPUT_PREFIX\ncampaign=false\n");
      }
    }
    assert.deepEqual(f.snapshot(), before);
  },
);

test(
  "recognized R26 work retains live expiry rejection with no binding, slot or output write",
  { timeout: 30000 },
  (t) => {
    const f = fixture(t);
    clock(t);
    const before = f.snapshot();
    assert.throws(() => trustedExceptions(f.root, f.baseSha), expired);
    assert.throws(() => bindExperienceException({ ...f, plan: {}, prNumber: 721 }), expired);
    for (const operation of ["reserve", "seal"]) {
      const r = f.cli(operation, 721);
      assert.equal(r.status, 1);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, expired);
      assert.equal(r.output, "SYNTHETIC_OUTPUT_PREFIX\n");
    }
    assert.deepEqual(f.snapshot(), before);
  },
);
test(
  "unrelated scope cannot hide malformed R26 records or reactivate a changed predecessor",
  { timeout: 60000 },
  (t) => {
    clock(t);
    const mutations = [
      (r) => {
        r.exceptions[0].status = "RETIRED";
      },
      (r) => {
        r.exceptions[25].ownerApproval.executionDeadlineUtc = "2026-10-23T03:59:59Z";
      },
      (r) => {
        r.exceptions[25].status = "RETIRED";
      },
      (r) => {
        r.exceptions[25].expiresAt = "2026-10-23T23:59:59Z";
      },
      (r) => {
        r.exceptions.pop();
      },
    ];
    for (const mutate of mutations) {
      const f = fixture(t, mutate),
        before = f.snapshot();
      assert.throws(
        () => bindExperienceException({ ...f, plan: {}, prNumber: 788 }),
        /PRODUCT_EXPERIENCE_EXCEPTION_R26_/u,
      );
      for (const operation of ["reserve", "seal"]) {
        const r = f.cli(operation, 788);
        assert.equal(r.status, 1);
        assert.equal(r.stdout, "");
        assert.match(r.stderr, /PRODUCT_EXPERIENCE_EXCEPTION_R26_/u);
        assert.equal(r.output, "SYNTHETIC_OUTPUT_PREFIX\n");
      }
      assert.deepEqual(f.snapshot(), before);
    }
  },
);

test(
  "history files and directories remain campaign signals while shared review requires its exact blob",
  { timeout: 60000 },
  (t) => {
    clock(t);
    const original = JSON.parse(registryBytes).exceptions[25];
    const shared = "Development_Docs/Testing/Product_Experience/candidate-review.json";
    const ordinaryPath = original.immutableHistory.find(
      (p) => p.path !== shared && p.path.startsWith("Development_Docs/"),
    ).path;
    const sharedPin = original.immutableHistory.find((p) => p.path === shared);
    assert(sharedPin);
    function add(root, file, bytes, directory = false) {
      const target = path.resolve(root, file);
      assert(target.startsWith(root + path.sep));
      mkdirSync(path.dirname(target), { recursive: true });
      if (directory) {
        mkdirSync(target);
        writeFileSync(path.join(target, "synthetic.txt"), "owned inert directory marker");
      } else writeFileSync(target, bytes);
    }
    const exact = execFileSync("git", ["cat-file", "blob", sharedPin.blob], {
      cwd: sourceRoot,
      maxBuffer: 16 * 1024 * 1024,
      timeout: 5000,
    });
    for (const [file, bytes, directory, related] of [
      [ordinaryPath, "synthetic history file", false, true],
      [ordinaryPath, "", true, true],
      [shared, exact, false, true],
      [shared, "synthetic unrelated review", false, false],
    ]) {
      const f = fixture(
          t,
          () => {},
          (root) => add(root, file, bytes, directory),
        ),
        before = f.snapshot();
      const bind = () => bindExperienceException({ ...f, plan: {}, prNumber: 788 });
      if (related) assert.throws(bind, expired);
      else assert.equal(bind(), null);
      for (const operation of ["reserve", "seal"]) {
        const r = f.cli(operation, 788);
        assert.equal(r.status, related ? 1 : 0, r.stderr);
        assert.equal(r.stdout, "");
        if (related) assert.match(r.stderr, expired);
        else assert.equal(r.stderr, "");
        assert.equal(r.output, related ? "SYNTHETIC_OUTPUT_PREFIX\n" : "SYNTHETIC_OUTPUT_PREFIX\ncampaign=false\n");
      }
      assert.deepEqual(f.snapshot(), before);
    }
  },
);
