import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { seedWatchglassExperience } from "../../.agents/scripts/watchglass-experience-fixture";
const password = "Synthetic-Watchglass-2026!";
const email = "watchglass-phase1-owner@example.test";
async function enterStudio(page: Page) {
  const providers = page.waitForResponse((response) => response.url().endsWith("/api/auth/providers"));
  await page.goto("/sign-in?returnTo=%2Fstudio%2Flibrary");
  await providers;
  await page.getByRole("textbox", { name: "Email or Player name" }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "Vision Waypoints", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Record visual evidence" })).toBeVisible({ timeout: 60000 });
}

test.use({ trace: "off", video: "off", screenshot: "off" });

test.describe("Windows selected-window journey", () => {
  test("pairs a local Companion and releases the selected window", async ({ page }, info) => {
    test.skip(
      process.platform !== "win32" || process.env.WATCHGLASS_WINDOWS_DESKTOP_SMOKE !== "true",
      "Requires the owned Windows desktop fixture and loopback port.",
    );
    const url = process.env.DATABASE_URL ?? "";
    if (
      process.env.SOUNDING_LINE_TASK_OWNED_HTTP !== "1" ||
      process.env.WATCHGLASS_CAPTURE_FIXTURE !== "true" ||
      !url.startsWith("file:") ||
      path.resolve(url.slice(5)) !== path.resolve(".task-runtime/watchglass-capture.sqlite")
    )
      throw new Error("WATCHGLASS_OWNED_CAPTURE_DATABASE_REQUIRED");
    await seedWatchglassExperience(password);
    const { spawn } = await import("node:child_process");
    const { randomUUID } = await import("node:crypto");
    const { createInterface } = await import("node:readline");
    const title = "Watchglass test target " + randomUUID();
    const origin = new URL(info.project.use.baseURL ?? "").origin;
    const fixture = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.resolve("scripts/watchglass/windows-smoke-fixture.ps1"),
        "-Title",
        title,
      ],
      { windowsHide: false, stdio: ["ignore", "pipe", "ignore"] },
    );
    const companion = spawn(process.execPath, [path.resolve("scripts/watchglass/windows-companion.mjs"), origin], {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    const lines = createInterface({ input: companion.stderr });
    const sourceReady = new Promise<void>((resolve, reject) => {
      fixture.stdout.once("data", () => resolve());
      fixture.once("error", reject);
    });
    const codeReady = new Promise<string>((resolve, reject) => {
      lines.on("line", (line) => {
        if (/^[a-f0-9]{64}$/.test(line)) resolve(line);
      });
      companion.once("error", reject);
      companion.once("exit", () => reject(new Error("The owned Companion could not start.")));
    });
    try {
      await enterStudio(page);
      const [code] = await Promise.all([codeReady, sourceReady]);
      await page.getByRole("radio", { name: "Game window" }).check();
      await page.getByLabel("Companion code").fill(code);
      await page.getByRole("button", { name: "Connect Companion" }).click();
      await page.getByRole("combobox", { name: "Game window" }).selectOption({ label: title }, { timeout: 12000 });
      await page.getByRole("button", { name: "Preview window" }).click();
      await expect(page.getByText("Preview active", { exact: false })).toBeVisible();
      await page.getByRole("button", { name: "Start capture" }).click();
      await expect(page.getByText("Capture active", { exact: false })).toBeVisible();
      await expect(page.getByRole("img", { name: "Selected window preview" })).toBeVisible();
      await page.getByRole("button", { name: "Cancel capture" }).press("Enter");
      await expect(page.getByText("Capture cancelled. The source was released.", { exact: true })).toBeVisible();
    } finally {
      lines.close();
      companion.kill();
      fixture.kill();
    }
  });
});
