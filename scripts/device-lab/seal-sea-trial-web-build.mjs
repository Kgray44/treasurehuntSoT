import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [checkout, expectedCommit, output, overlayManifest] = process.argv.slice(2);
if (!checkout || !/^[a-f0-9]{40}$/.test(expectedCommit ?? "") || !output) {
  throw Error("Usage: node seal-sea-trial-web-build.mjs <checkout> <commit> <new manifest> [overlay manifest]");
}
const root = path.resolve(checkout);
const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), expectedCommit);
const tree = git("rev-parse", "HEAD^{tree}");
const sourceChanges = git("diff", "--name-only", "HEAD");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const relativeDist = process.env.NEXT_DIST_DIR ?? ".next";
assert.ok(
  relativeDist === ".next" || /^artifacts\/device-sea-trials\/[a-z0-9-]+$/.test(relativeDist),
  "Seal the ordinary output or a registered task-owned trial output.",
);
let overlay = null;
if (overlayManifest) {
  const bytes = readFileSync(overlayManifest);
  const info = JSON.parse(bytes);
  const file = "src/reach/AimPractice.tsx";
  assert.equal(info.source.file, file);
  assert.equal(info.source.commit, expectedCommit);
  assert.equal(info.source.tree, tree);
  assert.ok(sourceChanges === file || sourceChanges === file + "\ntsconfig.json");
  assert.equal(sha256(readFileSync(path.join(root, file))), info.instrumentedFileSha256);
  overlay = { manifestSha256: sha256(bytes), instrumentedFileSha256: info.instrumentedFileSha256 };
  if (sourceChanges.includes("tsconfig.json")) {
    assert.notEqual(relativeDist, ".next");
    const original = JSON.parse(git("show", "HEAD:tsconfig.json"));
    const current = readFileSync(path.join(root, "tsconfig.json"));
    assert.deepEqual(JSON.parse(current), {
      ...original,
      include: [...original.include, relativeDist + "/types/**/*.ts", relativeDist + "/dev/types/**/*.ts"],
    });
    overlay.generatedTsconfigSha256 = sha256(current);
  }
} else {
  assert.equal(sourceChanges, "", "An uninstrumented build requires the exact tracked candidate.");
}

const dist = path.join(root, relativeDist);
const files = [];
async function digestFile(relative) {
  if (relative === "server/route-cache") return;
  const fullPath = path.join(dist, relative);
  const stat = lstatSync(fullPath);
  assert.ok(!stat.isSymbolicLink(), "The build cannot contain a linked path.");
  if (stat.isDirectory()) {
    for (const name of readdirSync(fullPath).sort()) await digestFile(path.posix.join(relative, name));
  } else {
    assert.ok(stat.isFile() && stat.size <= 512 * 1024 * 1024, "Unexpected build artifact shape.");
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(fullPath)) hash.update(chunk);
    const after = lstatSync(fullPath);
    assert.ok(
      stat.size === after.size && stat.mtimeMs === after.mtimeMs && stat.ino === after.ino,
      "Build changed while the receipt was being sealed.",
    );
    files.push({ path: relative, bytes: stat.size, sha256: hash.digest("hex") });
  }
}
const buildId = readFileSync(path.join(dist, "BUILD_ID"), "utf8").trim();
assert.match(buildId, /^[A-Za-z0-9_-]{1,100}$/);
assert.ok(!lstatSync(dist).isSymbolicLink());
for (const entry of [
  "BUILD_ID",
  "server",
  "static",
  ...readdirSync(dist)
    .filter((file) => file.endsWith(".json"))
    .sort(),
]) {
  await digestFile(entry);
}
assert.ok(
  files.length > 3 &&
    files.some((entry) => entry.path.startsWith("server/")) &&
    files.some((entry) => entry.path.startsWith("static/")),
);
assert.equal(git("rev-parse", "HEAD"), expectedCommit);
assert.equal(git("diff", "--name-only", "HEAD"), sourceChanges);
const receipt = {
  commit: expectedCommit,
  tree,
  buildId,
  buildSha256: sha256(JSON.stringify(files)),
  scope: "Next runtime server excluding the mutable route cache, static output, BUILD_ID and JSON manifests",
  lockfileSha256: sha256(readFileSync(path.join(root, "package-lock.json"))),
  nodeVersion: process.version,
  overlay,
  files,
};
writeFileSync(output, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
const { files: entries, ...summary } = receipt;
console.log(JSON.stringify({ ...summary, fileCount: entries.length }));
