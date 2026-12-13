import assert from "node:assert/strict";
import test from "node:test";
import { createPreparationCapture } from "../../scripts/sounding-line/development-preparation-evidence.mjs";

const capture = () => createPreparationCapture({ candidateSha: "a".repeat(40) });

test("emits a trusted phase and fixed category for known host failures", () => {
  const session = capture();
  assert.equal(session.publicFailure(), null);
  session.phase("PRODUCTION_BUILD");
  session.recordFailure(new Error("DEVELOPMENT_SETUP_FAILED:next-build"));
  assert.deepEqual(session.publicFailure(), { phase: "PRODUCTION_BUILD", category: "PRODUCER_FAILED" });
});

test("retains the first failure through later cleanup trouble", () => {
  const session = capture();
  session.phase("DEPENDENCIES");
  session.recordFailure(Object.assign(new Error("private text"), { code: "ENOENT" }));
  session.phase("FINALIZATION");
  session.recordFailure(new Error("DEVELOPMENT_SETUP_TIMEOUT"));
  assert.deepEqual(session.publicFailure(), { phase: "DEPENDENCIES", category: "RESOURCE_MISSING" });
});

test("unknown, malformed or private exception values cannot escape the fixed enums", () => {
  const privateText = "https://private.example/D:/workspace TOKEN=private";
  for (const value of [
    null,
    privateText,
    new Error("DEVELOPMENT_SETUP_FAILED:" + privateText),
    { message: new String("DEVELOPMENT_SETUP_TIMEOUT"), code: ["ENOENT"] },
    Object.create({ message: "DEVELOPMENT_SETUP_TIMEOUT", code: "ENOENT" }),
    {
      get message() {
        throw Error(privateText);
      },
      get code() {
        throw Error(privateText);
      },
    },
    new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw Error(privateText);
        },
      },
    ),
  ]) {
    const session = capture();
    assert.throws(() => session.phase(privateText), /DEVELOPMENT_PREPARATION_EVIDENCE_INVALID/u);
    session.recordFailure(value);
    const summary = session.publicFailure();
    assert.deepEqual(summary, { phase: "PREFLIGHT", category: "UNCLASSIFIED" });
    assert.equal(JSON.stringify(summary).includes("private"), false);
  }
});
