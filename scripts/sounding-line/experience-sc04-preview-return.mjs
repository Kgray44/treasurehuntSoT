const FIELD = "keyboardTraversal";
const CONTRACT = "chronicle.sc04.sequence-puzzle";
const JOURNEY = "creator-puzzle-preview";
const REVERSE = "Shift+Tab";
const LIMIT = 128;
const fail = (code) => {
  throw new Error("PRODUCT_EXPERIENCE_" + code);
};

export function previewReturnTraversal(contract, journey) {
  const marked = journey.steps.flatMap((step, index) => (Object.hasOwn(step, FIELD) ? [index] : []));
  if (!marked.length) return null;
  const [index] = marked;
  const previous = journey.steps[index - 1];
  const current = journey.steps[index];
  const next = journey.steps[index + 1];
  if (
    marked.length !== 1 ||
    contract.id !== CONTRACT ||
    journey.id !== JOURNEY ||
    Object.keys(current).sort().join(",") !== "action,keyboardTraversal,name,role" ||
    current.action !== "click" ||
    current.role !== "link" ||
    current.name !== "← Studio" ||
    current[FIELD] !== REVERSE ||
    previous?.action !== "click" ||
    previous?.role !== "button" ||
    previous?.name !== "Close Passage preview" ||
    next?.action !== "assert" ||
    next?.role !== "heading" ||
    next?.state !== "LIBRARY_RETURNED" ||
    next?.name !== "Voyagewright Studio" ||
    next?.text !== "Voyagewright Studio" ||
    next?.path !== "/studio/library" ||
    next?.returnPath !== true
  )
    fail("PREVIEW_RETURN_TRAVERSAL_SCOPE_INVALID");
  return { index, key: REVERSE };
}

// Browser-native sequential focus only. Never call locator.focus() or synthesize DOM focus.
export async function focusByNativeTraversal(page, target, key = "Tab") {
  if (key !== "Tab" && key !== REVERSE) fail("KEYBOARD_TRAVERSAL_KEY_INVALID");
  let focused = await target.evaluate((element) => element === document.activeElement);
  let presses = 0;
  while (!focused && presses < LIMIT) {
    await page.keyboard.press(key);
    presses++;
    focused = await target.evaluate((element) => element === document.activeElement);
  }
  if (!focused) fail("KEYBOARD_REACHABILITY_FAILED");
  return presses;
}

export function validatePreviewReturnTraversalEvidence(contract, journey, run) {
  const expected = previewReturnTraversal(contract, journey);
  if (!expected) {
    if (Object.hasOwn(run, "previewReturnTraversal")) fail("UNEXPECTED_PREVIEW_RETURN_TRAVERSAL_EVIDENCE");
    return;
  }
  const evidence = run.previewReturnTraversal;
  if (
    !evidence ||
    Object.keys(evidence).sort().join(",") !== "activation,index,key,presses" ||
    evidence.index !== expected.index ||
    evidence.key !== expected.key ||
    evidence.activation !== "Enter" ||
    !Number.isInteger(evidence.presses) ||
    evidence.presses < 0 ||
    evidence.presses > LIMIT
  )
    fail("PREVIEW_RETURN_TRAVERSAL_EVIDENCE_INVALID");
}
