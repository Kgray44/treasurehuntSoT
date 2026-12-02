import { expect, test, type Page } from "@playwright/test";

async function addPassage(page: Page, type: string) {
  const add = page.getByRole("button", { name: `Add ${type} to first chapter` });
  await add.scrollIntoViewIfNeeded();
  await add.click();
}

test("a Creator saves a sequence puzzle and plays its three outcomes across desktop and phone", async ({
  page,
  browserName,
}) => {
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

  await page.getByRole("button", { name: "Preview Passage", exact: true }).click();
  await page.getByRole("button", { name: "Mobile", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Sequence Puzzle" });
  await preview.getByRole("button", { name: "Star", exact: true }).click();
  await preview.getByRole("button", { name: "Moon", exact: true }).click();
  await preview.getByRole("button", { name: "Try this order" }).click();
  await expect(preview.getByText("Alternate outcome")).toBeVisible();
  await page.getByRole("button", { name: "Close Passage preview" }).click();

  for (const [index, title] of ["The signal is returned", "A second ship answers", "The shore path opens"].entries()) {
    const opening = page.context().waitForEvent("page");
    await page.getByRole("button", { name: "Preview from here" }).click();
    const player = await opening;
    if (index > 0) await player.setViewportSize({ width: 390, height: 844 });
    await player.emulateMedia({ reducedMotion: "reduce" });
    await player.getByRole("button", { name: "Open the journal" }).click();
    const controls = player.getByRole("group", { name: "Available tiles" });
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
      await controls.getByRole("button", { name: "Moon", exact: true }).press("Enter");
      await tryOrder.press("Enter");
      await expect(player.getByText(/That order didn.t work/)).toBeVisible();
      await player.getByRole("button", { name: "Remove Sun from slot 1" }).press("Enter");
      await controls.getByRole("button", { name: "Sun", exact: true }).press("Enter");
      await tryOrder.press("Enter");
    } else if (index === 1) {
      await controls.getByRole("button", { name: "Star", exact: true }).click();
      await controls.getByRole("button", { name: "Moon", exact: true }).click();
      await tryOrder.click();
    } else {
      await player.getByRole("button", { name: "Take another route" }).click();
    }
    await expect
      .poll(async () => (await (await player.request.get(`/api/play/sessions/${sessionId}`)).json()).block?.title)
      .toBe(title);
    await player.close();
  }
});
