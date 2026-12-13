import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  revealWorkshopCatalogRow,
  validateWorkshopCatalogEvidence,
  validateWorkshopCatalogNavigation,
} from "../../scripts/sounding-line/experience-sc04-workshop-catalog.mjs";

const contract = JSON.parse(
  readFileSync(new URL("../../testing/contracts.json", import.meta.url), "utf8"),
).contracts.find(({ id }) => id === "chronicle.sc04.sequence-puzzle");
const journey = contract.experience.journeys.find(({ id }) => id === "creator-composes-and-rehearses-puzzle");
const step = 17;
const rowName = "The harbor signal Chapter One";
const clone = () => structuredClone(journey);

test("only existing SC-04 saved-puzzle selection can request catalog navigation", () => {
  assert.equal(validateWorkshopCatalogNavigation(contract, journey), step);
  assert.equal(validateWorkshopCatalogNavigation(contract, contract.experience.journeys[0]), null);
  for (const change of [
    (j) => (j.id = "generic"),
    (j) => (j.steps[step].action = "keyboard"),
    (j) => (j.steps[step].name = "Matching any puzzle"),
    (j) => (j.steps[step].devices = ["DESKTOP"]),
    (j) => (j.steps[step - 1].name = "Other Surface"),
    (j) => (j.steps[step + 1].text = "Saved"),
    (j) => (j.steps[step + 1].state = "OTHER_STATE"),
    (j) => (j.steps[0].workshopCatalog = "SC04_PERSISTED_PUZZLE"),
  ]) {
    const copy = clone();
    change(copy);
    assert.throws(() => validateWorkshopCatalogNavigation(contract, copy), /SC04_WORKSHOP_CATALOG_SCOPE_INVALID/u);
  }
  assert.throws(
    () => validateWorkshopCatalogNavigation({ ...contract, id: "other.contract" }, journey),
    /SC04_WORKSHOP_CATALOG_SCOPE_INVALID/u,
  );
});

function fixture({ mobile = false, alreadyVisible = false, persistedRows = 1, broken = false } = {}) {
  const browse = "Browse puzzles";
  const menu = "Chronicle puzzles";
  let mobileOpen = false;
  let open = false;
  let active;
  const actions = [];
  const visible = (name) =>
    name === browse ? mobile : name === menu ? !mobile || mobileOpen : (alreadyVisible || open) && persistedRows > 0;
  const page = {
    keyboard: {
      press(key) {
        assert.equal(key, "Tab");
        const options = [browse, menu, rowName].filter(visible);
        active = options[(options.indexOf(active) + 1) % options.length];
      },
    },
    getByRole(role, { name, exact }) {
      assert.equal(role, "button");
      assert.equal(exact, true);
      assert([browse, menu, rowName].includes(name));
      return locator([name]);
    },
  };
  function locator(names) {
    const [name] = names;
    return {
      names,
      or(other) {
        return locator([...names, ...other.names]);
      },
      first() {
        return locator(names);
      },
      async waitFor() {
        if (!names.some(visible)) throw new Error("EXACT_LOCATOR_NOT_VISIBLE");
      },
      async count() {
        return visible(name) ? (name === rowName ? persistedRows : 1) : 0;
      },
      async isVisible() {
        return visible(name);
      },
      async getAttribute(attribute) {
        assert.equal(attribute, "aria-expanded");
        return String(name === browse ? mobileOpen : open);
      },
      async evaluate() {
        return active === name;
      },
      async press(key) {
        assert.equal(key, "Enter");
        assert.equal(active, name);
        actions.push(name);
        if (name === browse) mobileOpen = !mobileOpen;
        if (name === menu && !broken) open = !open;
      },
    };
  }
  return { page, row: page.getByRole("button", { name: rowName, exact: true }), actions };
}

test("desktop keyboard disclosure precedes the exact saved row", async () => {
  const { page, row, actions } = fixture();
  assert.deepEqual(await revealWorkshopCatalogRow(page, row, "DESKTOP"), ["Chronicle puzzles"]);
  assert.deepEqual(actions, ["Chronicle puzzles"]);
});
test("phone opens the mobile control group before disclosing the exact saved row", async () => {
  const { page, row, actions } = fixture({ mobile: true });
  assert.deepEqual(await revealWorkshopCatalogRow(page, row, "MOBILE"), ["Browse puzzles", "Chronicle puzzles"]);
  assert.deepEqual(actions, ["Browse puzzles", "Chronicle puzzles"]);
});
test("already visible row remains untouched", async () => {
  const { page, row, actions } = fixture({ alreadyVisible: true });
  assert.deepEqual(await revealWorkshopCatalogRow(page, row, "DESKTOP"), []);
  assert.deepEqual(actions, []);
});
test("wrong viewport, missing/duplicate exact row and nonopening disclosure fail closed", async () => {
  for (const [setup, device, reason] of [
    [{ mobile: true }, "DESKTOP", /EXACT_LOCATOR_NOT_VISIBLE/u],
    [{}, "TABLET", /SC04_WORKSHOP_VIEWPORT_INVALID/u],
    [{ persistedRows: 0 }, "DESKTOP", /EXACT_LOCATOR_NOT_VISIBLE/u],
    [{ persistedRows: 2 }, "DESKTOP", /SC04_WORKSHOP_ROW_IDENTITY_INVALID/u],
    [{ broken: true }, "DESKTOP", /SC04_WORKSHOP_DISCLOSURE_DID_NOT_OPEN/u],
  ]) {
    const { page, row } = fixture(setup);
    await assert.rejects(revealWorkshopCatalogRow(page, row, device), reason);
  }
});
test("evidence accepts only the bounded control sequence for the exact viewport", () => {
  const run = (controls) => ({ workshopCatalogNavigation: { step, keyboard: "Enter", controls } });
  assert.doesNotThrow(() => validateWorkshopCatalogEvidence(contract, journey, run([]), "DESKTOP"));
  assert.doesNotThrow(() =>
    validateWorkshopCatalogEvidence(contract, journey, run(["Browse puzzles", "Chronicle puzzles"]), "MOBILE"),
  );
  for (const wrong of [
    {},
    run(["Browse puzzles", "Chronicle puzzles"]),
    run(["Other"]),
    run(["Chronicle puzzles", "Chronicle puzzles"]),
  ])
    assert.throws(
      () => validateWorkshopCatalogEvidence(contract, journey, wrong, "DESKTOP"),
      /SC04_WORKSHOP_CATALOG_EVIDENCE_INVALID/u,
    );
  assert.throws(
    () => validateWorkshopCatalogEvidence(contract, contract.experience.journeys[0], run([]), "DESKTOP"),
    /SC04_UNEXPECTED_WORKSHOP_CATALOG_EVIDENCE/u,
  );
});
