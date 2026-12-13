import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  focusByNativeTraversal,
  previewReturnTraversal,
  validatePreviewReturnTraversalEvidence,
} from "../scripts/sounding-line/experience-sc04-preview-return.mjs";

const contract = JSON.parse(readFileSync(new URL("../testing/contracts.json", import.meta.url), "utf8")).contracts.find(
  ({ id }) => id === "chronicle.sc04.sequence-puzzle",
);
const journey = contract.experience.journeys.find(({ id }) => id === "creator-puzzle-preview");
const change = (edit) => {
  const copy = structuredClone(journey);
  edit(copy);
  return copy;
};
const index = 18;

test("only the exact SC-04 preview return may request reverse native traversal", () => {
  assert.deepEqual(previewReturnTraversal(contract, journey), { index, key: "Shift+Tab" });
  assert.equal(previewReturnTraversal(contract, contract.experience.journeys[0]), null);
  for (const edit of [
    (j) => (j.id = "creator-puzzle-workshop"),
    (j) => (j.steps[index].keyboardTraversal = "Tab"),
    (j) => (j.steps[index].keyboardTraversal = "Home"),
    (j) => (j.steps[index].name = "Studio"),
    (j) => (j.steps[index].role = "button"),
    (j) => (j.steps[index].action = "keyboard"),
    (j) => (j.steps[index - 1].name = "Close another preview"),
    (j) => (j.steps[index + 1].returnPath = false),
    (j) => (j.steps[index + 1].path = "/studio"),
    (j) => (j.steps[0].keyboardTraversal = "Shift+Tab"),
  ]) {
    assert.throws(() => previewReturnTraversal(contract, change(edit)), /PREVIEW_RETURN_TRAVERSAL_SCOPE_INVALID/u);
  }
  assert.throws(
    () => previewReturnTraversal({ ...contract, id: "other.contract" }, journey),
    /PREVIEW_RETURN_TRAVERSAL_SCOPE_INVALID/u,
  );
});

function browser(reachableAt) {
  const keys = [];
  const page = { keyboard: { press: async (key) => keys.push(key) } };
  const target = { evaluate: async () => keys.length === reachableAt };
  return { page, target, keys };
}

test("forward default and scoped reverse preserve native keys and measured counts", async () => {
  const forward = browser(2);
  assert.equal(await focusByNativeTraversal(forward.page, forward.target), 2);
  assert.deepEqual(forward.keys, ["Tab", "Tab"]);
  const reverse = browser(19);
  assert.equal(await focusByNativeTraversal(reverse.page, reverse.target, "Shift+Tab"), 19);
  assert(reverse.keys.every((key) => key === "Shift+Tab"));
  const already = browser(0);
  assert.equal(await focusByNativeTraversal(already.page, already.target, "Shift+Tab"), 0);
  assert.deepEqual(already.keys, []);
});

test("both directions still refuse unreachable links at 128; no alternate key", async () => {
  for (const key of ["Tab", "Shift+Tab"]) {
    const edge = browser(128);
    assert.equal(await focusByNativeTraversal(edge.page, edge.target, key), 128);
    for (const inaccessible of [129, -1]) {
      const absent = browser(inaccessible);
      await assert.rejects(focusByNativeTraversal(absent.page, absent.target, key), /KEYBOARD_REACHABILITY_FAILED/u);
      assert.equal(absent.keys.length, 128);
    }
  }
  const wrong = browser(0);
  await assert.rejects(focusByNativeTraversal(wrong.page, wrong.target, "Home"), /KEYBOARD_TRAVERSAL_KEY_INVALID/u);
  assert.deepEqual(wrong.keys, []);
});

test("evidence requires the declared native direction and ordinary Enter at the exact step", () => {
  const observed = { index, key: "Shift+Tab", activation: "Enter", presses: 19 };
  const run = (value) => ({ previewReturnTraversal: value });
  assert.doesNotThrow(() => validatePreviewReturnTraversalEvidence(contract, journey, run(observed)));
  for (const forged of [
    undefined,
    { ...observed, key: "Tab" },
    { ...observed, presses: 129 },
    { ...observed, presses: 1.5 },
    { ...observed, activation: "click" },
    { ...observed, index: index + 1 },
  ]) {
    assert.throws(
      () => validatePreviewReturnTraversalEvidence(contract, journey, run(forged)),
      /PREVIEW_RETURN_TRAVERSAL_EVIDENCE_INVALID/u,
    );
  }
  assert.throws(
    () => validatePreviewReturnTraversalEvidence(contract, contract.experience.journeys[0], run(observed)),
    /UNEXPECTED_PREVIEW_RETURN_TRAVERSAL_EVIDENCE/u,
  );
});
