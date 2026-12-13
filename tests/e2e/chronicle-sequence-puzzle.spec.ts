import { devices, expect, test, type Locator, type Page } from "@playwright/test";

test.use({ actionTimeout: 15_000, contextOptions: { reducedMotion: "reduce" } });

async function addPassage(page: Page, type: string) {
  const add = page.getByRole("button", { name: `Add ${type} to first chapter` });
  await add.scrollIntoViewIfNeeded();
  await add.click();
}

async function activateByTab(page: Page, target: Locator, direction: "Tab" | "Shift+Tab" = "Tab") {
  const budget = direction === "Shift+Tab" ? 40 : 20;
  for (let tabs = 0; tabs < budget; tabs += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      await page.keyboard.press("Enter");
      return;
    }
    await page.keyboard.press(direction);
  }
  throw new Error("The control was not reachable within the keyboard navigation budget.");
}

test("a Creator saves a sequence puzzle and plays its three outcomes across desktop and phone", async ({
  page,
  browser,
  browserName,
}, testInfo) => {
  test.skip(browserName !== "chromium", "The isolated fixture exercises desktop and phone viewports in one run.");
  const login = await page.request.post("/api/gm/login", {
    data: {
      username: process.env.GM_USERNAME ?? "kato",
      password: process.env.GM_PASSWORD ?? "development-captain-only",
    },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/studio/tales/new");
  await page.getByRole("button", { name: /Create Manually/ }).click();
  await expect(page.getByRole("button", { name: /Rename Chronicle: Untitled Chronicle/ })).toBeVisible();
  await addPassage(page, "Sequence Puzzle");
  const puzzle = page.locator(".timeline-block").filter({ hasText: "Sequence Puzzle" });

  for (const title of ["The signal is returned", "A second ship answers", "The shore path opens"]) {
    await addPassage(page, "Narrative");
    await page.getByLabel("Passage title").fill(title);
    await page.getByRole("textbox", { name: /^Heading/ }).fill(title);
  }

  await puzzle.click();
  const objective = "Send the harbor signal with the moon followed by the sun.";
  await page.getByLabel("Player objective").fill(objective);
  for (const [label, title] of [
    ["Solved", "The signal is returned"],
    ["Alternate", "A second ship answers"],
    ["Fallback", "The shore path opens"],
  ]) {
    const destination = page.getByLabel(`${label} destination`);
    const option = destination.getByRole("option", { name: new RegExp(title) });
    await destination.selectOption((await option.getAttribute("value")) ?? "");
  }
  await expect(page.locator(".save-state")).toContainText("Saved at", { timeout: 20_000 });
  await page.reload();
  await puzzle.click();
  await expect(page.getByLabel("Player objective")).toHaveValue(objective);
  await page.screenshot({ path: testInfo.outputPath("creator-saved-puzzle.png") });

  const previewOpener = page.getByRole("button", { name: "Preview Passage", exact: true });
  await previewOpener.press("Enter");
  await expect(page.getByRole("button", { name: "Close Passage preview" })).toBeFocused();
  await activateByTab(page, page.getByRole("button", { name: "Mobile", exact: true }));
  const preview = page.getByRole("dialog", { name: "Sequence Puzzle" });
  for (const name of ["Sun", "Moon", "Try this order"]) {
    await activateByTab(page, preview.getByRole("button", { name, exact: true }));
  }
  await expect(preview.getByRole("status", { name: "Tile order feedback" })).toContainText("Rearrange");
  for (const name of ["Remove Sun from slot 1", "Remove Moon from slot 1", "Star", "Moon", "Try this order"]) {
    await activateByTab(page, preview.getByRole("button", { name, exact: true }));
  }
  await expect(preview.getByText("Alternate outcome")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("creator-mobile-preview.png") });
  await page.keyboard.press("Escape");
  await expect(previewOpener).toBeFocused();
  await activateByTab(page, page.getByRole("link", { name: "← Studio", exact: true }), "Shift+Tab");
  await expect(page.getByRole("heading", { name: "Voyagewright Studio" })).toBeVisible();
  await page.goBack();
  await puzzle.click();

  for (const [index, title] of ["The signal is returned", "A second ship answers", "The shore path opens"].entries()) {
    const opening = page.context().waitForEvent("page");
    await page.getByRole("button", { name: "Preview from here" }).click();
    const popup = await opening;
    await popup.waitForURL("**/session/**");
    const mobile =
      index > 0
        ? await browser.newContext({
            ...devices["iPhone 14"],
            baseURL: new URL(popup.url()).origin,
            reducedMotion: "reduce",
            storageState: await popup.context().storageState(),
          })
        : null;
    const player = mobile ? await mobile.newPage() : popup;
    if (mobile) {
      await player.goto(popup.url());
      await popup.close();
    }
    const controls = player.getByRole("group", { name: "Available tiles" });
    const opener = player.getByRole("button", { name: "Open the journal" });
    await expect(opener.or(controls)).toBeVisible({ timeout: 30_000 });
    if (await opener.isVisible()) await Promise.any([opener.click(), controls.waitFor({ state: "visible" })]);
    await expect(controls).toBeVisible({ timeout: 30_000 });
    const sessionId = new URL(player.url()).pathname.split("/").at(-1);
    const state = await player.request.get(`/api/play/sessions/${sessionId}`);
    expect(state.ok()).toBe(true);
    const body = await state.json();
    expect(body.block.configuration).not.toHaveProperty("solutions");
    expect(body.block.connections).toHaveLength(0);
    const tryOrder = player.getByRole("button", { name: "Try this order" });
    if (index === 0) {
      const forged = await player.request.post(`/api/play/sessions/${sessionId}`, {
        headers: body.csrfToken ? { "x-csrf-token": body.csrfToken } : {},
        data: { action: "continue", idempotencyKey: crypto.randomUUID() },
      });
      expect(forged.ok()).toBe(false);
      await controls.getByRole("button", { name: "Sun", exact: true }).press("Enter");
      await expect(controls.getByRole("button", { name: "Moon", exact: true })).toBeFocused();
      await player.keyboard.press("Enter");
      await expect(tryOrder).toBeFocused();
      await player.keyboard.press("Enter");
      await expect(player.getByText(/That order didn.t work/)).toBeVisible();
      await player.screenshot({ path: testInfo.outputPath("player-desktop-retry.png") });
      await expect(player.getByRole("button", { name: "Remove Sun from slot 1" })).toBeFocused();
      await player.keyboard.press("Enter");
      await expect(player.getByRole("button", { name: "Remove Moon from slot 1" })).toBeFocused();
      await player.keyboard.press("Tab");
      await expect(controls.getByRole("button", { name: "Sun", exact: true })).toBeFocused();
      await player.keyboard.press("Enter");
      await expect(tryOrder).toBeFocused();
      await player.keyboard.press("Enter");
    } else if (index === 1) {
      await controls.getByRole("button", { name: "Star", exact: true }).tap();
      await controls.getByRole("button", { name: "Moon", exact: true }).tap();
      await expect(tryOrder).toBeInViewport({ ratio: 0.95 });
      await expect(player.getByRole("button", { name: "Take another route" })).toBeInViewport({ ratio: 0.95 });
      await player.screenshot({ path: testInfo.outputPath("player-phone-order.png") });
      await tryOrder.tap();
    } else {
      await player.getByRole("button", { name: "Take another route" }).tap();
    }
    await expect
      .poll(async () => (await (await player.request.get(`/api/play/sessions/${sessionId}`)).json()).block?.title)
      .toBe(title);
    await expect(player.getByRole("complementary", { name: "Current objective" })).toContainText(title);
    if (index === 1) await player.screenshot({ path: testInfo.outputPath("player-phone-alternate.png") });
    await player.close();
    await mobile?.close();
  }
});

test("Puzzle Workshop preserves custom controls, story wiring and a private hint ladder across Creator and Player", async ({
  page,
  browser,
  browserName,
}, testInfo) => {
  test.skip(browserName !== "chromium", "This journey runs the Creator on desktop and the Player at phone width.");
  expect(
    (
      await page.request.post("/api/gm/login", {
        data: {
          username: process.env.GM_USERNAME ?? "kato",
          password: process.env.GM_PASSWORD ?? "development-captain-only",
        },
      })
    ).ok(),
  ).toBe(true);
  await page.goto("/studio/tales/new");
  await page.getByRole("button", { name: /Create Manually/ }).click();
  await addPassage(page, "Narrative");
  await page.getByLabel("Passage title").fill("The keeper’s log");
  await page.getByLabel(/^Heading/).fill("The keeper’s log");
  await addPassage(page, "Chapter Complete");
  await page.getByRole("button", { name: "+ Add Chapter", exact: true }).click();
  const interactionChapter = page.locator(".chapter-timeline").nth(1);
  await interactionChapter.getByRole("link", { name: "Add Puzzle", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Puzzle Workshop" })).toBeVisible();
  await expect(page).toHaveURL(
    (url) =>
      /^\/studio\/tales\/[^/]+$/u.test(url.pathname) &&
      url.searchParams.get("tool") === "puzzles" &&
      url.searchParams.has("chapter"),
  );
  await expect(page.getByLabel("Interaction chapter").locator("option:checked")).toHaveText("Chapter 2");
  await page.getByText("Earlier puzzle format", { exact: true }).click();
  await page.getByRole("radio", { name: "Legacy sequence" }).check();
  await page.getByLabel("Puzzle title").fill("Open the tide gate");
  await page.getByRole("button", { name: "Create puzzle" }).click();
  await page.getByLabel("Player objective").fill("Set the two tide controls using the keeper’s log.");
  await page.getByRole("combobox", { name: "Mechanism", exact: true }).selectOption("settings");
  await page.getByLabel("Setting 1 label").fill("Low tide");
  await page.getByLabel("Setting 2 label").fill("High tide");
  await page.getByLabel("Control 1 label").fill("Harbor dial");
  await page.getByLabel("Control 2 label").fill("Bridge dial");
  const solved = page.getByRole("group", { name: "Solved combination 1" });
  await solved.getByRole("combobox", { name: "Harbor dial", exact: true }).selectOption("tile-2");
  await solved.getByRole("combobox", { name: "Bridge dial", exact: true }).selectOption("tile-2");
  const alternate = page.getByRole("group", { name: "Alternate combination 2" });
  await alternate.getByRole("combobox", { name: "Harbor dial", exact: true }).selectOption("tile-1");
  await alternate.getByRole("combobox", { name: "Bridge dial", exact: true }).selectOption("tile-1");
  await page.getByLabel("Fallback button label").fill("Take the sea wall");
  await page.getByLabel("Alternate outcome name").fill("Safe detour");
  await page.getByRole("button", { name: "Add hint" }).click();
  await page.getByLabel("Hint 1", { exact: true }).fill("Read the keeper’s log.");
  await page.getByRole("button", { name: "Add hint" }).click();
  await page.getByLabel("Hint 2", { exact: true }).fill("The same tide can apply to both controls.");
  await page.getByRole("button", { name: "Detailed", exact: true }).click();
  const logOption = page.getByLabel("Moment Passage").getByRole("option", { name: /The keeper’s log/ });
  await page.getByLabel("Moment Passage").selectOption((await logOption.getAttribute("value")) ?? "");
  await page.getByRole("button", { name: "Connect story moment" }).click();
  await page.getByRole("button", { name: "Engineering", exact: true }).click();
  await expect(page.getByRole("group", { name: "Deterministic route graph" })).toContainText("tile-2 → tile-2");
  await expect(page.locator(".save-state")).toContainText("Saved at", { timeout: 20_000 });
  await page.reload();
  await page.getByRole("button", { name: /Open the tide gate/ }).click();
  await expect(page.getByLabel("Player objective")).toHaveValue("Set the two tide controls using the keeper’s log.");
  await expect(page.getByText(/Discover · .*The keeper’s log/)).toBeVisible();

  await page.getByRole("link", { name: "Passages", exact: true }).click();
  const endings = ["The tide gate opens", "The detour is safe", "The sea wall holds"];
  for (const title of endings) {
    await addPassage(page, "Voyage Complete");
    await page.getByLabel("Passage title").fill(title);
    await page.getByRole("textbox", { name: /^Finale heading/ }).fill(title);
  }
  for (const title of endings.slice(0, -1)) {
    await page.getByRole("button", { name: `Select ${title}`, exact: true }).click();
  }
  await page.getByRole("button", { name: "Move selection to next chapter" }).click();
  for (const title of endings) await expect(interactionChapter.getByText(title, { exact: true })).toBeVisible();
  await page.locator(".timeline-block").filter({ hasText: "Open the tide gate" }).click();
  await page.getByRole("link", { name: "Open in Puzzle Workshop" }).click();
  await expect(page.getByRole("heading", { name: "Puzzle Workshop" })).toBeVisible();
  for (const [name, target] of [
    ["Solved", "The tide gate opens"],
    ["Safe detour", "The detour is safe"],
    ["Fallback", "The sea wall holds"],
  ]) {
    const select = page.getByLabel(`${name} destination`);
    await select.selectOption(
      (await select.getByRole("option", { name: new RegExp(target) }).getAttribute("value")) ?? "",
    );
  }
  await expect(page.locator(".save-state")).toContainText("Saved at", { timeout: 20_000 });
  await page.getByRole("button", { name: "Engineering", exact: true }).click();
  const routeGraph = page.getByRole("group", { name: "Deterministic route graph" });
  await expect(routeGraph).toContainText("Safe detour → Chapter 2 · The detour is safe");
  await expect(routeGraph).toContainText("Take the sea wall → Fallback → Chapter 2 · The sea wall holds");
  await routeGraph.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("workshop-engineering.png") });
  await page.getByRole("heading", { name: "Puzzle Workshop" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("workshop-creator.png") });
  const opener = page.getByRole("button", { name: "Preview puzzle", exact: true });
  await opener.press("Enter");
  const preview = page.getByRole("dialog", { name: "Open the tide gate" });
  await expect(preview.getByRole("button", { name: "Close Passage preview" })).toBeFocused();
  await preview.getByRole("combobox", { name: "Harbor dial", exact: true }).selectOption("tile-2");
  await preview.getByRole("combobox", { name: "Bridge dial", exact: true }).selectOption("tile-1");
  await preview.getByRole("button", { name: "Try these settings" }).press("Enter");
  await expect(preview.getByRole("status", { name: "Settings feedback" })).toContainText("Adjust the controls");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();

  const taleId = new URL(page.url()).pathname.split("/")[3];
  const studioPath = `/api/studio/tales/${taleId}`;
  const studio = await (await page.request.get(studioPath)).json();
  for (const ending of studio.draft.chapters[1].blocks.filter(
    (block: { blockType: string }) => block.blockType === "taleComplete",
  ))
    expect(ending.connections).toEqual([]);
  const opening = page.context().waitForEvent("page");
  const previewResponse = page.waitForResponse((response) => response.url().endsWith(`${studioPath}/preview`));
  await page.getByRole("button", { name: "Play from this puzzle" }).click();
  const previewResult = await previewResponse;
  expect(previewResult.ok(), await previewResult.text()).toBe(true);
  const popup = await opening;
  await popup.waitForURL("**/session/**");
  const phone = await browser.newContext({
    ...devices["iPhone 14"],
    reducedMotion: "reduce",
    storageState: await popup.context().storageState(),
  });
  const player = await phone.newPage();
  await player.goto(popup.url());
  await popup.close();
  const control = player.getByRole("combobox", { name: "Harbor dial", exact: true });
  const journal = player.getByRole("button", { name: "Open the journal" });
  await expect(journal.or(control)).toBeVisible({ timeout: 30_000 });
  if (await journal.isVisible()) await journal.click();
  const endpoint = new URL(`/api/play/sessions/${new URL(player.url()).pathname.split("/").at(-1)}`, player.url()).href;
  const before = await (await player.request.get(endpoint)).json();
  expect(before.block.configuration).not.toHaveProperty("solutions");
  expect(before.block.configuration).not.toHaveProperty("hints");
  expect(before.block.configuration.releasedHints).toEqual([]);
  const headers = before.csrfToken ? { "x-csrf-token": String(before.csrfToken) } : undefined;
  const hint = (index: number) =>
    player.request.post(endpoint, {
      headers,
      data: {
        action: "puzzleHint",
        puzzleBlockId: before.block.id,
        hintIndex: index,
        idempotencyKey: crypto.randomUUID(),
      },
    });
  expect((await hint(1)).ok()).toBe(false);
  await player.getByRole("button", { name: "Ask for a hint" }).tap();
  const revealed = player.getByRole("list", { name: "Revealed hints" });
  await expect(revealed).toContainText("Read the keeper’s log.");
  await expect(revealed.getByRole("listitem")).toHaveCSS("color", "rgb(51, 40, 31)");
  await expect(control).toHaveCSS("color", "rgb(51, 40, 31)");
  expect((await hint(0)).ok()).toBe(true);
  const after = await (await player.request.get(endpoint)).json();
  expect(after.block.configuration.releasedHints).toEqual(["Read the keeper’s log."]);
  expect(after.block.id).toBe(before.block.id);
  await control.selectOption("tile-1");
  await player.getByRole("combobox", { name: "Bridge dial", exact: true }).selectOption("tile-1");
  await player.screenshot({ path: testInfo.outputPath("workshop-player-phone.png") });
  await player.getByRole("button", { name: "Try these settings" }).tap();
  await expect
    .poll(async () => (await (await player.request.get(endpoint)).json()).block?.title)
    .toBe("The detour is safe");
  await phone.close();

  const authorized = { "x-csrf-token": studio.csrfToken };
  const scenarios = await page.request.get(`${studioPath}/scenarios`, { headers: authorized });
  expect(scenarios.ok(), await scenarios.text()).toBe(true);
  const { sourceChecksum } = await scenarios.json();
  const members = [];
  for (const [index, intent] of [
    { kind: "submit", sequence: ["tile-2", "tile-2"] },
    { kind: "submit", sequence: ["tile-1", "tile-1"] },
    { kind: "fallback" },
  ].entries()) {
    const target = studio.draft.chapters[1].blocks.find((block: { title: string }) => block.title === endings[index]);
    const scenarioId = `tide-gate-${index}`;
    const saved = await page.request.post(`${studioPath}/scenarios`, {
      headers: authorized,
      data: {
        schemaVersion: 1,
        id: scenarioId,
        revision: 1,
        sourceChecksum,
        title: endings[index],
        purpose: "Verify a distinct authored tide-gate ending.",
        seed: "workshop-tide-gate",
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
        inputs: [{ kind: "CONTINUE" }, { kind: "CONTINUE" }, { kind: "PUZZLE", intent }, { kind: "CONTINUE" }],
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
    expect(saved.ok(), await saved.text()).toBe(true);
    members.push({ scenarioId, revision: 1 });
  }
  const suite = await page.request.post(`${studioPath}/scenarios/suites`, {
    headers: authorized,
    data: { schemaVersion: 1, id: "tide-gate-outcomes", title: "Tide gate outcomes", sourceChecksum, members },
  });
  expect(suite.ok(), await suite.text()).toBe(true);
  const proof = await page.request.post(`${studioPath}/scenarios/suites/tide-gate-outcomes/runs`, {
    headers: authorized,
    data: {},
  });
  expect(proof.ok(), await proof.text()).toBe(true);
  expect((await proof.json()).result.proofStatus).toBe("COMPLETE");
  const readiness = await page.request.get(`${studioPath}/readiness`, { headers: authorized });
  expect(readiness.ok(), await readiness.text()).toBe(true);
  const gate = await readiness.json();
  expect(gate.readiness.status).toBe("VERIFIED");

  await page.getByRole("button", { name: "Publish Chronicle" }).click();
  await expect(page.getByRole("heading", { name: "Review and publish" })).toBeVisible();
  await page.getByRole("checkbox", { name: /publishing creates an immutable Version/ }).check();
  const publication = page.waitForResponse(
    (response) => response.url().endsWith(`${studioPath}/publish`) && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Publish immutable Version" }).click();
  const published = await publication;
  expect(published.ok(), await published.text()).toBe(true);
  const version = await published.json();

  await page.getByRole("link", { name: "Puzzle Workshop", exact: true }).click();
  await page.getByRole("button", { name: /Open the tide gate/ }).click();
  await page.getByLabel("Player objective").fill("A different objective for the next edition.");
  await expect(page.locator(".save-state")).toContainText("Saved at", { timeout: 20_000 });
  const versionPreview = await page.request.post(`${studioPath}/versions/${version.id}`, {
    headers: authorized,
    data: { action: "preview" },
  });
  expect(versionPreview.ok(), await versionPreview.text()).toBe(true);
  const pinned = await versionPreview.json();
  const pinnedEndpoint = `/api/play/sessions/${pinned.sessionId}`;
  const entry = await (await page.request.get(pinnedEndpoint)).json();
  let pinnedPuzzle = entry.block;
  for (let i = 0; i < 2; i += 1) {
    const advanced = await page.request.post(pinnedEndpoint, {
      headers: entry.csrfToken ? { "x-csrf-token": entry.csrfToken } : undefined,
      data: { action: "continue", idempotencyKey: crypto.randomUUID() },
    });
    expect(advanced.ok(), await advanced.text()).toBe(true);
    pinnedPuzzle = (await advanced.json()).state.block;
  }
  expect(pinnedPuzzle.configuration.prompt).toBe("Set the two tide controls using the keeper’s log.");
  expect(pinnedPuzzle.configuration).not.toHaveProperty("solutions");

  for (const action of ["fork", "restore"] as const) {
    const copied = await page.request.post(`${studioPath}/versions/${version.id}`, {
      headers: authorized,
      data: { action },
    });
    expect(copied.ok(), await copied.text()).toBe(true);
    const copiedTale = action === "fork" ? (await copied.json()).id : taleId;
    const copy = await (await page.request.get(`/api/studio/tales/${copiedTale}`)).json();
    const discovery = copy.draft.chapters[0].blocks.find(
      (block: { title: string }) => block.title === "The keeper’s log",
    );
    const puzzle = copy.draft.chapters[1].blocks.find(
      (block: { title: string }) => block.title === "Open the tide gate",
    );
    expect(puzzle.configuration.moments).toEqual([{ role: "DISCOVER", passageId: discovery.id }]);
  }
});
