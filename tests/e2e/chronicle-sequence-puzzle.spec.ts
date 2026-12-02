import { devices, expect, test, type Locator, type Page } from "@playwright/test";

test.use({ actionTimeout: 15_000, contextOptions: { reducedMotion: "reduce" } });

async function addPassage(page: Page, type: string) {
  const add = page.getByRole("button", { name: `Add ${type} to first chapter` });
  await add.scrollIntoViewIfNeeded();
  await add.click();
}

async function activateByTab(page: Page, target: Locator) {
  for (let tabs = 0; tabs < 20; tabs += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      await page.keyboard.press("Enter");
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("The puzzle preview control was not reachable within the dialog.");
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
