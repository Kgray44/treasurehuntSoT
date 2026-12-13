const CONTRACT_ID = "chronicle.sc04.sequence-puzzle";
const JOURNEY_ID = "creator-composes-and-rehearses-puzzle";
const ROW = "The harbor signal Chapter One";
const FIELD = "workshopCatalog";
const TAG = "SC04_PERSISTED_PUZZLE";
const fail = (code) => {
  throw new Error(code);
};

export function validateWorkshopCatalogNavigation(contract, journey) {
  const marked = journey.steps.flatMap((step, index) => (Object.hasOwn(step, FIELD) ? [index] : []));
  if (!marked.length) return null;
  const [index] = marked;
  const current = journey.steps[index];
  const previous = journey.steps[index - 1];
  const next = journey.steps[index + 1];
  if (
    marked.length !== 1 ||
    contract.id !== CONTRACT_ID ||
    journey.id !== JOURNEY_ID ||
    Object.keys(current).sort().join(",") !== "action,name,role,workshopCatalog" ||
    current[FIELD] !== TAG ||
    current.action !== "click" ||
    current.role !== "button" ||
    current.name !== ROW ||
    previous?.action !== "click" ||
    previous?.role !== "link" ||
    previous?.name !== "Puzzle Workshop" ||
    next?.action !== "assert" ||
    next?.role !== "heading" ||
    next?.name !== "The harbor signal" ||
    next?.text !== "The harbor signal" ||
    next?.state !== "WORKSHOP_REOPENED"
  )
    fail("SC04_WORKSHOP_CATALOG_SCOPE_INVALID");
  return index;
}

async function keyboardEnter(page, target) {
  if ((await target.count()) !== 1 || !(await target.isVisible())) fail("SC04_WORKSHOP_DISCLOSURE_MISSING");
  let focused = await target.evaluate((element) => element === document.activeElement);
  for (let attempt = 0; attempt < 128 && !focused; attempt++) {
    await page.keyboard.press("Tab");
    focused = await target.evaluate((element) => element === document.activeElement);
  }
  if (!focused) fail("KEYBOARD_REACHABILITY_FAILED");
  await target.press("Enter");
}

export async function revealWorkshopCatalogRow(page, row, device) {
  if (device !== "DESKTOP" && device !== "MOBILE") fail("SC04_WORKSHOP_VIEWPORT_INVALID");
  const open = page.getByRole("button", { name: "Chronicle puzzles", exact: true });
  const mobile = page.getByRole("button", { name: "Browse puzzles", exact: true });
  const entry = row.or(open);
  await (device === "MOBILE" ? entry.or(mobile) : entry).first().waitFor({ state: "visible" });
  if (await row.isVisible()) {
    if ((await row.count()) !== 1) fail("SC04_WORKSHOP_ROW_IDENTITY_INVALID");
    return [];
  }
  const navigation = [];
  if (!(await open.isVisible())) {
    if (device !== "MOBILE" || (await mobile.getAttribute("aria-expanded", { timeout: 5000 })) !== "false")
      fail("SC04_WORKSHOP_NAVIGATION_INVALID");
    await keyboardEnter(page, mobile);
    if ((await mobile.getAttribute("aria-expanded")) !== "true") fail("SC04_WORKSHOP_DISCLOSURE_DID_NOT_OPEN");
    await open.waitFor({ state: "visible" });
    navigation.push("Browse puzzles");
  }
  if ((await open.getAttribute("aria-expanded")) !== "false") fail("SC04_WORKSHOP_NAVIGATION_INVALID");
  await keyboardEnter(page, open);
  if ((await open.getAttribute("aria-expanded")) !== "true") fail("SC04_WORKSHOP_DISCLOSURE_DID_NOT_OPEN");
  navigation.push("Chronicle puzzles");
  await row.waitFor({ state: "visible" });
  if ((await row.count()) !== 1) fail("SC04_WORKSHOP_ROW_IDENTITY_INVALID");
  return navigation;
}

export function validateWorkshopCatalogEvidence(contract, journey, run, device) {
  const step = validateWorkshopCatalogNavigation(contract, journey);
  const row = run.workshopCatalogNavigation;
  if (step === null) {
    if (Object.hasOwn(run, "workshopCatalogNavigation")) fail("SC04_UNEXPECTED_WORKSHOP_CATALOG_EVIDENCE");
    return;
  }
  const choices = [[], ["Chronicle puzzles"]];
  if (device === "MOBILE") choices.push(["Browse puzzles", "Chronicle puzzles"]);
  if (
    (device !== "DESKTOP" && device !== "MOBILE") ||
    !row ||
    Object.keys(row).sort().join(",") !== "controls,keyboard,step" ||
    row.step !== step ||
    row.keyboard !== "Enter" ||
    !Array.isArray(row.controls) ||
    !choices.some(
      (choice) => choice.length === row.controls.length && choice.every((name, index) => name === row.controls[index]),
    )
  )
    fail("SC04_WORKSHOP_CATALOG_EVIDENCE_INVALID");
}
