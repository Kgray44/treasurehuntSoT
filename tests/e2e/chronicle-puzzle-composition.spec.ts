import AxeBuilder from "@axe-core/playwright";
import { writeFile } from "node:fs/promises";
import { devices, expect, test, type Page, type TestInfo } from "@playwright/test";

test.use({ actionTimeout: 12_000, video: "on", viewport: { width: 1440, height: 1000 } });

async function openWorkshop(page: Page) {
  const authorized = await page.request.post("/api/gm/login", {
    data: {
      username: process.env.GM_USERNAME ?? "kato",
      password: process.env.GM_PASSWORD ?? "development-captain-only",
    },
  });
  expect(authorized.ok(), await authorized.text()).toBe(true);
  await page.goto("/studio/library");
  await page.getByRole("link", { name: "Create Chronicle" }).click();
  await page.getByRole("button", { name: /Create Manually/ }).click();
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Puzzle Workshop" })).toBeVisible();
}

async function openPuzzle(page: Page, title: string) {
  const catalog = page.getByRole("navigation", { name: "Chronicle puzzles" });
  const toggle = page.getByRole("button", { name: "Chronicle puzzles", exact: true });
  await expect(catalog.or(toggle).first()).toBeVisible();
  if (!(await catalog.isVisible())) await toggle.click();
  await catalog.getByRole("button", { name: new RegExp(title) }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

async function createPuzzle(page: Page, title: string, starter?: string) {
  const create = page.getByRole("button", { name: "Create puzzle", exact: true });
  const newPuzzle = page.getByRole("button", { name: "New puzzle", exact: true });
  await expect(create.or(newPuzzle).first()).toBeVisible();
  if (!(await create.isVisible())) await newPuzzle.click();
  if (starter) await page.getByRole("radio", { name: new RegExp(starter) }).check();
  await page.getByRole("textbox", { name: "Puzzle title" }).fill(title);
  await create.click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: "disabled" });
}

async function addFinale(page: Page, title: string) {
  await page.getByRole("button", { name: "Add Voyage Complete to first chapter" }).click();
  await page.getByLabel("Passage title", { exact: true }).fill(title);
  await page.getByRole("textbox", { name: /^Finale heading/ }).fill(title);
}

async function chooseDestination(page: Page, label: string, title: string) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("textbox", { name: "Find a Passage" }).fill(title);
  await page.getByRole("button", { name: new RegExp(`^${title}`) }).click();
}

async function addHint(page: Page, value: string) {
  const hints = page.getByText("Hints", { exact: true });
  if (!(await page.getByRole("button", { name: "Add hint", exact: true }).isVisible())) await hints.click();
  await page.getByRole("button", { name: "Add hint", exact: true }).click();
  await page.getByRole("textbox", { name: "Hint 1", exact: true }).fill(value);
}

async function captureDefinition(page: Page, info: TestInfo, title: string, name: string) {
  const taleId = new URL(page.url()).pathname.split("/")[3];
  const response = await page.request.get(`/api/studio/tales/${taleId}`);
  expect(response.ok()).toBe(true);
  type SavedRecord = {
    id: string;
    title: string;
    configuration: unknown;
    connections: { targetBlockId: string; connectionType: string; label?: string }[];
  };
  const body = (await response.json()) as { draft: { chapters: { blocks: SavedRecord[] }[] } };
  const blocks = body.draft.chapters.flatMap(({ blocks }) => blocks);
  const puzzle = blocks.find((block) => block.title === title);
  if (!puzzle) throw new Error(`The saved Chronicle does not contain ${title}.`);
  const routes = puzzle.connections.map((edge) => ({
    ...edge,
    passageTitle: blocks.find((block) => block.id === edge.targetBlockId)?.title,
  }));
  await writeFile(
    info.outputPath(`${name}.json`),
    JSON.stringify({ title, configuration: puzzle.configuration, routes }, null, 2),
  );
}

async function saved(page: Page) {
  await expect(page.getByRole("status", { name: "Chronicle save status" })).toContainText("Saved at", {
    timeout: 20_000,
  });
}

test("a Creator rehearses a sibling and the Player keeps the selected board after reconnect", async ({
  page,
}, info) => {
  await openWorkshop(page);
  await createPuzzle(page, "Harbor signal code");
  await page
    .getByRole("complementary", { name: "Mechanism palette" })
    .getByRole("button", { name: "Keypad", exact: true })
    .click();
  await page.getByRole("textbox", { name: "Player objective" }).fill("Send the harbor signal with 2.");
  await page
    .getByRole("group", { name: "Keypad", exact: true })
    .getByRole("button", { name: "2", exact: true })
    .click();
  await page.getByRole("button", { name: "Use current setting as the solution" }).click();
  await addHint(page, "The second numeral is the harbor signal.");
  await page.getByRole("link", { name: "Passages", exact: true }).click();
  await addFinale(page, "Harbor answers");
  await saved(page);
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await openPuzzle(page, "Harbor signal code");
  await chooseDestination(page, "Solved destination", "Harbor answers");

  await page.getByRole("button", { name: "Variations", exact: true }).click();
  await page.getByRole("button", { name: "Add Alternative", exact: true }).click();
  const sibling = page.getByRole("article", { name: "Alternative 1" });
  await sibling.getByLabel("Keypad key order").selectOption("1");
  await page.getByLabel("Choose a board").selectOption("fixed");
  const fixedBoard = page.getByRole("combobox", { name: "Fixed board", exact: true });
  await expect(fixedBoard).toHaveValue("original");
  await fixedBoard.selectOption({ label: "Alternative 1" });
  await expect(fixedBoard.locator("option:checked")).toHaveText("Alternative 1");
  await screenshot(page, info, "variation-siblings");
  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  await page.getByLabel("Rehearse board").selectOption({ label: "Alternative 1" });
  const keys = (tab: Page) => tab.getByRole("group", { name: "Keypad", exact: true });
  await expect(keys(page).getByRole("button").first()).toHaveText("2");
  await keys(page).getByRole("button", { name: "2", exact: true }).click();
  await page.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect(page.getByRole("status", { name: "Puzzle preview outcome" })).toContainText("Harbor answers");
  await screenshot(page, info, "variation-rehearsal");
  await saved(page);

  const opening = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Play from this puzzle", exact: true }).click();
  const player = await opening;
  await player.waitForURL("**/session/**");
  const endpoint = `/api/play/sessions/${new URL(player.url()).pathname.split("/").at(-1)}`;
  async function expectPlayerBoard() {
    const open = player.getByRole("button", { name: "Open the journal" });
    await expect(open.or(keys(player)).first()).toBeVisible();
    if (await open.isVisible()) await open.click();
    await expect(keys(player).getByRole("button").first()).toHaveText("2");
    const response = await player.request.get(endpoint);
    expect(response.ok()).toBe(true);
    const configuration = (await response.json()).block.configuration;
    expect(configuration).toMatchObject({ releasedHints: [] });
    expect(configuration).not.toHaveProperty("variationSet");
    expect(configuration).not.toHaveProperty("objectives");
  }
  await expectPlayerBoard();
  await player.reload();
  await expectPlayerBoard();
  await screenshot(player, info, "variation-player-reconnected");
  await keys(player).getByRole("button", { name: "2", exact: true }).click();
  await player.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect
    .poll(async () => (await (await player.request.get(endpoint)).json()).block?.title)
    .toBe("Harbor answers");
});

test("a first-time Creator builds a combination lock and saves an isolated copy from the private Library", async ({
  page,
}, info) => {
  await openWorkshop(page);
  await screenshot(page, info, "01-empty-workshop");
  await createPuzzle(page, "The observatory lock");
  await expect(page.getByText("What will Players do?")).toBeVisible();
  const palette = page.getByRole("complementary", { name: "Mechanism palette" });
  const inspector = page.getByRole("complementary", { name: "Puzzle inspector" });
  for (const name of ["Left wheel", "Center wheel", "Right wheel"]) {
    await palette.getByRole("button", { name: "Rotary wheel", exact: true }).click();
    await inspector.getByRole("textbox", { name: "Label", exact: true }).fill(name);
    await inspector.getByRole("textbox", { name: "Symbols (one per line)", exact: true }).fill("Sun\nMoon\nStar\nTide");
    await inspector.getByRole("textbox", { name: "Symbols (one per line)", exact: true }).blur();
  }
  await page.getByRole("textbox", { name: "Player objective" }).fill("Align the observatory’s three wheels.");
  const handle = page.getByRole("button", { name: "Select or move Left wheel" });
  // The objective editor can scroll the board. Reveal the handle and let Playwright
  // confirm the actual hover target before starting the native pointer drag.
  await handle.evaluate((element) =>
    element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }),
  );
  await handle.hover({ position: { x: 12, y: 12 } });
  const box = await handle.boundingBox();
  if (!box) throw Error("The first wheel needs a visible move handle.");
  await page.mouse.down();
  await page.mouse.move(box.x + 12, box.y + 46, { steps: 6 });
  await page.mouse.up();
  await expect(inspector.getByRole("spinbutton", { name: "Down" })).toHaveValue("2");
  await page.getByRole("button", { name: "Undo last edit" }).click();
  await expect(inspector.getByRole("spinbutton", { name: "Down" })).toHaveValue("1");
  await page.getByRole("button", { name: "Redo edit" }).click();
  await expect(inspector.getByRole("spinbutton", { name: "Down" })).toHaveValue("2");
  await page.getByRole("slider", { name: "Left wheel" }).press("ArrowRight");
  await page.getByRole("slider", { name: "Center wheel" }).press("End");
  await page.getByRole("slider", { name: "Right wheel" }).press("ArrowRight");
  await page.getByRole("button", { name: "Use current setting as the solution" }).click();
  await addHint(page, "Moon, Tide, Moon.");
  await screenshot(page, info, "02-wheel-inspector");
  await page.getByRole("button", { name: "Playtest", exact: true }).click();
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await page.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect(page.getByText("That setting didn’t work.", { exact: false })).toBeVisible();
  await screenshot(page, info, "03-embedded-phone-retry");
  await page.getByRole("button", { name: "Request hint", exact: true }).click();
  await expect(page.getByRole("list", { name: "Revealed hints" })).toContainText("Moon, Tide, Moon.");
  await page.getByRole("button", { name: "Next Left wheel symbol" }).click();
  await page.getByRole("button", { name: "Previous Center wheel symbol" }).click();
  await page.getByRole("button", { name: "Next Right wheel symbol" }).click();
  await page.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect(page.getByRole("status", { name: "Puzzle preview outcome" })).toHaveText("Solved");

  await page.getByRole("link", { name: "Passages", exact: true }).click();
  await addFinale(page, "The observatory opens");
  await saved(page);
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await openPuzzle(page, "The observatory lock");
  await chooseDestination(page, "Solved destination", "The observatory opens");
  await saved(page);
  await page.reload();
  await openPuzzle(page, "The observatory lock");
  await expect(page.getByRole("slider", { name: "Left wheel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Solved destination", exact: true })).toHaveText(
    /The observatory opens/,
  );
  await page.getByRole("button", { name: "Puzzle Library", exact: true }).click();
  await page.getByRole("button", { name: "Save as reusable starter" }).click();
  await expect(
    page.getByRole("button", { name: "Create a copy of The observatory lock preset" }).first(),
  ).toBeVisible();
  const firstContext = page.url();
  await page.getByRole("link", { name: "← Studio", exact: true }).click();
  await page.getByRole("link", { name: "Create Chronicle" }).click();
  await page.getByRole("button", { name: /Create Manually/ }).click();
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await page.getByRole("button", { name: "Puzzle Library", exact: true }).click();
  await page.getByRole("button", { name: "Create a copy of The observatory lock preset" }).first().click();
  await expect(page.getByRole("heading", { name: "The observatory lock", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Porcelain", exact: true }).click();
  await page.getByRole("textbox", { name: "Player objective" }).fill("Tune the three porcelain wheels.");
  await saved(page);
  await expect(page.getByRole("button", { name: "Solved destination", exact: true })).toHaveText(/Choose a Passage/);
  await captureDefinition(page, info, "The observatory lock", "porcelain-starter-copy-authored");
  await screenshot(page, info, "04-library-copy");
  await page.goto(firstContext);
  await openPuzzle(page, "The observatory lock");
  await expect(page.getByRole("textbox", { name: "Player objective" })).toHaveValue(
    "Align the observatory’s three wheels.",
  );
  await expect(page.getByRole("button", { name: "Brass", exact: true })).toHaveAttribute("aria-pressed", "true");
  await captureDefinition(page, info, "The observatory lock", "combination-lock-authored");
});

test("one mixed challenge reaches the intended Chronicle continuation in the mobile Player", async ({
  page,
  browser,
}, info) => {
  await openWorkshop(page);
  await createPuzzle(page, "Signal station", "Signal station");
  await page.getByRole("slider", { name: "Tuner" }).press("ArrowRight");
  await page.getByRole("switch", { name: "Power" }).click();
  await page.getByRole("slider", { name: "Output lever" }).press("End");
  await page.getByRole("button", { name: "Use current setting as the solution" }).click();
  await page.getByRole("button", { name: "Signal", exact: true }).click();
  await addHint(page, "Power on, then set the output to full.");
  await page.getByRole("link", { name: "Passages", exact: true }).click();
  await addFinale(page, "The station answers");
  await saved(page);
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await openPuzzle(page, "Signal station");
  await chooseDestination(page, "Solved destination", "The station answers");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await page.getByRole("button", { name: "Challenge flow", exact: true }).click();
  await expect(page.getByRole("group", { name: "Challenge flow diagram" })).toContainText("Recorded board setting");
  await screenshot(page, info, "05-challenge-flow");
  await page.getByRole("button", { name: "Engineering", exact: true }).click();
  await expect(page.getByRole("group", { name: "Deterministic route graph" })).toContainText(
    "canonical Passage connection",
  );
  await screenshot(page, info, "06-engineering");
  await saved(page);
  await captureDefinition(page, info, "Signal station", "mixed-station-authored");
  const request = page.waitForResponse(
    (response) => response.url().endsWith("/preview") && response.request().method() === "POST",
  );
  const opening = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Play from this puzzle", exact: true }).click();
  const started = await request;
  expect(started.ok(), await started.text()).toBe(true);
  const popup = await opening;
  await popup.waitForURL("**/session/**");
  const phone = await browser.newContext({
    ...devices["iPhone 14"],
    storageState: await popup.context().storageState(),
    reducedMotion: "reduce",
    recordVideo: { dir: info.outputDir },
  });
  try {
    const mobileCreator = await phone.newPage();
    await mobileCreator.goto(page.url());
    await openPuzzle(mobileCreator, "Signal station");
    await expect(mobileCreator.getByRole("button", { name: "Puzzle settings" })).toBeVisible();
    await screenshot(mobileCreator, info, "07-mobile-authoring");
    await mobileCreator.close();

    const player = await phone.newPage();
    await player.goto(popup.url());
    await popup.close();
    const tuner = player.getByRole("slider", { name: "Tuner" });
    const openJournal = player.getByRole("button", { name: "Open the journal" });
    await expect(openJournal.or(tuner)).toBeVisible({ timeout: 30_000 });
    if (await openJournal.isVisible()) await openJournal.tap();
    await expect(tuner).toBeVisible();
    const endpoint = new URL(`/api/play/sessions/${new URL(player.url()).pathname.split("/").at(-1)}`, player.url())
      .href;
    const state = await (await player.request.get(endpoint)).json();
    expect(state.block.configuration).not.toHaveProperty("strategies");
    expect(state.block.configuration).not.toHaveProperty("objectives");
    expect(state.block.configuration).not.toHaveProperty("hints");
    expect(state.block.connections).toEqual([]);
    await player.getByRole("button", { name: "Try solution", exact: true }).tap();
    await expect(player.getByText("That setting didn’t work.", { exact: false })).toBeVisible();
    await player.getByRole("button", { name: "Request hint", exact: true }).tap();
    await expect(player.getByRole("list", { name: "Revealed hints" })).toContainText(
      "Power on, then set the output to full.",
    );
    await tuner.tap();
    await player.getByRole("switch", { name: "Power" }).tap();
    const lever = player.getByRole("slider", { name: "Output lever" });
    const leverBox = await lever.boundingBox();
    if (!leverBox) throw Error("The phone lever needs a visible track.");
    await lever.tap({ position: { x: leverBox.width - 4, y: leverBox.height / 2 } });
    await expect(lever).toHaveValue("100");
    expect(await player.locator("body").evaluate((node) => node.scrollWidth <= window.innerWidth)).toBe(true);
    await screenshot(player, info, "08-mobile-player");
    await player.getByRole("button", { name: "Try solution", exact: true }).tap();
    await expect
      .poll(async () => (await (await player.request.get(endpoint)).json()).block?.title)
      .toBe("The station answers");
    await screenshot(player, info, "09-mobile-player-resolved");
    await player.getByRole("button", { name: "Finish Voyage", exact: true }).tap();
    await expect.poll(async () => (await (await player.request.get(endpoint)).json()).session.status).toBe("COMPLETED");
    await player.close();
    await player.video()?.saveAs(info.outputPath("player-touch-reduced-motion.webm"));
  } finally {
    await phone.close();
  }
});

test("matching can be authored by dragging and rehearsed with keyboard and touch", async ({ page, browser }, info) => {
  await openWorkshop(page);
  await createPuzzle(page, "The celestial map", "Matching board");
  const pieces = page.getByRole("group", { name: "Matching board pieces" });
  await pieces
    .getByRole("button", { name: "☀ Sun", exact: true })
    .dragTo(page.getByRole("group", { name: "Matching board targets" }).getByRole("button").first());
  await expect(page.getByRole("button", { name: "Day: ☀ Sun", exact: true })).toBeVisible();
  await pieces.getByRole("button", { name: "☾ Moon", exact: true }).press("Enter");
  await page.getByRole("button", { name: /Night: empty, place/ }).press("Enter");
  await pieces.getByRole("button", { name: "✦ Star", exact: true }).click();
  await page.getByRole("button", { name: /Beacon: empty, place/ }).click();
  await page.getByRole("button", { name: "Use current setting as the solution" }).click();
  await expect(page.getByText("Solution recorded. Open Playtest to try it.")).toBeVisible();
  await saved(page);
  await captureDefinition(page, info, "The celestial map", "matching-board-authored");
  await screenshot(page, info, "10-matching-board");
  const context = await browser.newContext({
    ...devices["iPhone 14"],
    storageState: await page.context().storageState(),
    recordVideo: { dir: info.outputDir },
  });
  try {
    const mobile = await context.newPage();
    await mobile.goto(page.url());
    await openPuzzle(mobile, "The celestial map");
    await mobile.getByRole("button", { name: "Playtest", exact: true }).tap();
    const tokens = mobile.getByRole("group", { name: "Matching board pieces" });
    for (const [symbol, target] of [
      ["☀ Sun", "Day"],
      ["☾ Moon", "Night"],
      ["✦ Star", "Beacon"],
    ]) {
      await tokens.getByRole("button", { name: symbol, exact: true }).tap();
      await mobile.getByRole("button", { name: new RegExp(`^${target}: empty, place`) }).tap();
    }
    await mobile.getByRole("button", { name: "Try solution", exact: true }).tap();
    await expect(mobile.getByRole("status", { name: "Puzzle preview outcome" })).toHaveText("Solved");
    await screenshot(mobile, info, "11-matching-phone");
    await mobile.close();
    await mobile.video()?.saveAs(info.outputPath("matching-touch-normal-motion.webm"));
  } finally {
    await context.close();
  }
});

test("a published mixed puzzle honors two strategies and an earlier clue using One Voyage and Drydock", async ({
  page,
}, info) => {
  await openWorkshop(page);
  await page.getByRole("link", { name: "Passages", exact: true }).click();
  await page.getByRole("button", { name: "Add Narrative to first chapter" }).click();
  await page.getByLabel("Passage title", { exact: true }).fill("Wiring diagram");
  await page.getByRole("textbox", { name: /^Heading/ }).fill("Wiring diagram");
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await createPuzzle(page, "The relay cabinet");
  const palette = page.getByRole("complementary", { name: "Mechanism palette" });
  await palette.getByRole("button", { name: "Rotary wheel", exact: true }).click();
  await palette.getByRole("button", { name: "Toggle switch", exact: true }).click();
  const wheel = page.getByRole("slider", { name: "Rotary wheel", exact: true });
  const power = page.getByRole("switch", { name: "Toggle switch" });
  await page
    .getByRole("textbox", { name: "Player objective" })
    .fill("Close the relay or use the wiring diagram to bypass it.");
  await wheel.press("ArrowRight");
  await page.getByRole("button", { name: "Use current setting as the solution" }).click();
  await wheel.press("End");
  await power.click();
  await addHint(page, "The wiring diagram shows a bypass.");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await page.getByRole("button", { name: "Challenge flow", exact: true }).click();
  await page.getByRole("button", { name: "Add objective", exact: true }).click();
  const secondGoal = page.getByRole("textbox", { name: "Objective name", exact: true }).last();
  await secondGoal.fill("Bypass setting");
  await secondGoal.blur();
  await page.getByRole("button", { name: "Add outcome", exact: true }).click();
  const secondOutcome = page.getByRole("textbox", { name: "Outcome name", exact: true }).last();
  await secondOutcome.fill("Relay bypassed");
  await secondOutcome.blur();
  await page.getByRole("button", { name: "Add solution", exact: true }).click();
  const bypass = page.getByRole("region", { name: "Solutions in flow" }).getByRole("article").last();
  const secondSolution = bypass.getByRole("textbox", { name: "Solution name", exact: true });
  await secondSolution.fill("Use the diagram");
  await secondSolution.blur();
  await bypass.getByRole("checkbox", { name: "Bypass setting", exact: true }).check();
  await bypass.getByRole("combobox", { name: "Triggers" }).selectOption({ label: "Relay bypassed" });
  await chooseDestination(page, "Add story moment Passage", "Wiring diagram");
  await bypass.getByRole("checkbox", { name: "Require visit to Wiring diagram", exact: true }).check();

  await page.getByRole("link", { name: "Passages", exact: true }).click();
  await addFinale(page, "The relay closes");
  await addFinale(page, "The backup circuit lights");
  await saved(page);
  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await openPuzzle(page, "The relay cabinet");
  await chooseDestination(page, "Solved destination", "The relay closes");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  await page.getByRole("button", { name: "Challenge flow", exact: true }).click();
  await chooseDestination(page, "Relay bypassed destination", "The backup circuit lights");
  await saved(page);
  await screenshot(page, info, "12-branching-flow");
  const taleId = new URL(page.url()).pathname.split("/")[3];
  const endpoint = `/api/studio/tales/${taleId}`;
  const studio = await (await page.request.get(endpoint)).json();
  const blocks = studio.draft.chapters[0].blocks;
  const puzzle = blocks.find((block: { title: string }) => block.title === "The relay cabinet");
  const passageIds = blocks.filter((block: { blockType: string }) => block.blockType === "taleComplete");
  const [dial, toggle] = puzzle.configuration.components;
  const intent = (position: number, on: boolean) => ({
    kind: "compose",
    inputs: [
      { componentId: dial.id, value: position },
      { componentId: toggle.id, value: on },
    ],
  });
  await writeFile(
    info.outputPath("relay-cabinet-authored.json"),
    JSON.stringify({ configuration: puzzle.configuration, connections: puzzle.connections }, null, 2),
  );
  const headers = { "x-csrf-token": studio.csrfToken };
  const scenarios = await page.request.get(`${endpoint}/scenarios`, { headers });
  expect(scenarios.ok(), await scenarios.text()).toBe(true);
  const { sourceChecksum } = await scenarios.json();
  const members = [];
  for (const [index, [title, answer]] of [
    ["The relay closes", intent(1, false)],
    ["The backup circuit lights", intent(3, true)],
  ].entries()) {
    const id = `relay-proof-${index}`;
    const target = passageIds.find((candidate: { title: string }) => candidate.title === title);
    const proof = await page.request.post(`${endpoint}/scenarios`, {
      headers,
      data: {
        schemaVersion: 1,
        id,
        revision: 1,
        sourceChecksum,
        title,
        purpose: "Verify the authored relay continuation after discovery.",
        seed: "relay-cabinet-proof",
        initialState: { variables: {}, inventory: [], actorMode: "CREATOR" },
        environment: {
          virtualStart: "2026-08-12T00:00:00.000Z",
          locale: "en-US",
          viewport: "DESKTOP",
          reducedMotion: true,
          soundEnabled: false,
          keyboardOnly: true,
        },
        limits: { maxSteps: 10, maxStates: 20, maxTraceEntries: 20, maxVirtualMilliseconds: 10_000 },
        inputs: [{ kind: "CONTINUE" }, { kind: "PUZZLE", intent: answer }, { kind: "CONTINUE" }],
        faults: [],
        assertions: [
          { kind: "COVERED_BLOCK", blockId: target.id },
          { kind: "STATUS", status: "COMPLETED" },
        ],
        tags: [
          "required:MAJOR_BRANCH",
          "required:REQUIRED_ENDING",
          ...(index === 0 ? ["required:BASELINE_SUCCESS"] : []),
        ],
      },
    });
    expect(proof.ok(), await proof.text()).toBe(true);
    members.push({ scenarioId: id, revision: 1 });
  }
  const suite = await page.request.post(`${endpoint}/scenarios/suites`, {
    headers,
    data: { schemaVersion: 1, id: "relay-outcomes", title: "Relay outcomes", sourceChecksum, members },
  });
  expect(suite.ok(), await suite.text()).toBe(true);
  const proof = await page.request.post(`${endpoint}/scenarios/suites/relay-outcomes/runs`, { headers, data: {} });
  expect(proof.ok(), await proof.text()).toBe(true);
  expect((await proof.json()).result.proofStatus).toBe("COMPLETE");

  await page.getByRole("button", { name: "Publish Chronicle", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review and publish" })).toBeVisible();
  await page.getByRole("checkbox", { name: /publishing creates an immutable Version/ }).check();
  const response = page.waitForResponse(
    (result) => result.url().endsWith(`${endpoint}/publish`) && result.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Publish immutable Version" }).click();
  const published = await response;
  expect(published.ok(), await published.text()).toBe(true);
  const { id: versionId } = await published.json();

  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await openPuzzle(page, "The relay cabinet");
  await page.getByRole("textbox", { name: "Player objective" }).fill("A new draft of the relay.");
  await saved(page);

  const version = await page.request.post(`${endpoint}/versions/${versionId}`, {
    headers,
    data: { action: "preview" },
  });
  expect(version.ok(), await version.text()).toBe(true);
  const pinned = await version.json();
  const sessionEndpoint = `/api/play/sessions/${pinned.sessionId}`;
  const state = await (await page.request.get(sessionEndpoint)).json();
  expect(state.block.title).toBe("Wiring diagram");
  const playerHeaders = state.csrfToken ? { "x-csrf-token": String(state.csrfToken) } : undefined;
  const advanced = await page.request.post(sessionEndpoint, {
    headers: playerHeaders,
    data: { action: "continue", idempotencyKey: crypto.randomUUID() },
  });
  expect(advanced.ok(), await advanced.text()).toBe(true);
  const next = (await advanced.json()).state.block;
  expect(next.configuration.prompt).toBe("Close the relay or use the wiring diagram to bypass it.");
  expect(next.configuration).not.toHaveProperty("moments");
  expect(next.configuration).not.toHaveProperty("strategies");

  const player = await page.context().newPage();
  await player.goto(pinned.url);
  const tuner = player.getByRole("slider", { name: "Rotary wheel" });
  const open = player.getByRole("button", { name: "Open the journal" });
  await expect(open.or(tuner).first()).toBeVisible();
  if (await open.isVisible()) await open.click();
  await player.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect(player.getByText("That setting didn’t work.", { exact: false })).toBeVisible();
  await player.getByRole("button", { name: "Request hint", exact: true }).click();
  await expect(player.getByRole("list", { name: "Revealed hints" })).toContainText(
    "The wiring diagram shows a bypass.",
  );
  await tuner.press("End");
  await player.getByRole("switch", { name: "Toggle switch" }).click();
  await player.getByRole("button", { name: "Try solution", exact: true }).click();
  await expect
    .poll(async () => (await (await player.request.get(sessionEndpoint)).json()).block?.title)
    .toBe("The backup circuit lights");
  await screenshot(player, info, "13-published-alternate");
  await player.close();

  for (const action of ["fork", "restore"] as const) {
    const copied = await page.request.post(`${endpoint}/versions/${versionId}`, { headers, data: { action } });
    expect(copied.ok(), await copied.text()).toBe(true);
    const copiedTale = action === "fork" ? (await copied.json()).id : taleId;
    const after = await (await page.request.get(`/api/studio/tales/${copiedTale}`)).json();
    const copiedBlocks = after.draft.chapters[0].blocks;
    const clue = copiedBlocks.find((block: { title: string }) => block.title === "Wiring diagram");
    const cabin = copiedBlocks.find((block: { title: string }) => block.title === "The relay cabinet");
    expect(cabin.configuration.moments).toEqual([{ role: "DISCOVER", passageId: clue.id }]);
    expect(
      cabin.configuration.strategies.find((rule: { label: string }) => rule.label === "Use the diagram")
        .evidencePassageIds,
    ).toEqual([clue.id]);
  }
});

test("Engineering exposes named solution paths without prohibited ARIA on desktop and phone", async ({
  browser,
  browserName,
  baseURL,
}, info) => {
  test.skip(browserName !== "chromium", "One run covers both viewport sizes with reduced motion.");
  const failures: string[] = [];
  for (const [viewport, device] of [
    ["desktop", devices["Desktop Chrome"]],
    ["phone", devices["iPhone 14"]],
  ] as const) {
    const context = await browser.newContext({ ...device, baseURL, reducedMotion: "reduce" });
    try {
      const page = await context.newPage();
      await openWorkshop(page);
      for (const state of ["empty", "populated"] as const) {
        const title = `Route accessibility ${viewport} ${state}`;
        const browse = page.getByRole("button", { name: "Browse puzzles", exact: true });
        if ((await browse.isVisible()) && (await browse.getAttribute("aria-expanded")) === "false")
          await browse.click();
        const create = page.getByRole("button", { name: "Create puzzle", exact: true });
        if (!(await create.isVisible())) await page.getByRole("button", { name: "New puzzle", exact: true }).click();
        if (state === "populated") {
          await page.getByText("Signal station", { exact: true }).click();
          await expect(page.getByRole("radio", { name: /Signal station/ })).toBeChecked();
        }
        await page.getByRole("textbox", { name: "Puzzle title" }).fill(title);
        await create.click();
        await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
        if (state === "populated") {
          await page.getByRole("slider", { name: "Tuner" }).press("ArrowRight");
          await page.getByRole("button", { name: "Use current setting as the solution" }).click();
        }
        await page.getByRole("button", { name: "Engineering", exact: true }).click();
        const graph = page.getByRole("group", { name: "Deterministic route graph", exact: true });
        await expect(graph).toBeVisible();
        const audit = await new AxeBuilder({ page }).withRules(["aria-prohibited-attr"]).analyze();
        const routes = graph.getByRole("group", { name: "Solution paths", exact: true });
        const populated = state === "populated";
        const nodes = audit.violations.flatMap(({ nodes }) => nodes.map(({ html }) => html));
        const groupCount = await routes.count();
        const outcome = groupCount === 1 ? await routes.textContent() : null;
        await graph.screenshot({ path: info.outputPath(`${viewport}-${state}-routes.png`) });
        await info.attach(`${viewport}-${state}-audit`, {
          contentType: "application/json",
          body: JSON.stringify({ groupCount, routeText: outcome, violations: audit.violations }, null, 2),
        });
        if (
          nodes.length ||
          groupCount !== 1 ||
          (populated ? !outcome?.includes("Recorded board setting") : Boolean(outcome?.trim()))
        ) {
          failures.push(
            `${viewport}/${state}: ${groupCount} groups; text=${JSON.stringify(outcome)}; ${nodes.join("; ")}`,
          );
        }
      }
    } finally {
      await context.close();
    }
  }
  expect(failures).toEqual([]);
});
