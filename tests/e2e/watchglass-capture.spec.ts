import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { db } from "../../src/lib/db";
import {
  seedWatchglassExperience,
  seedWatchglassCapturePlayer,
} from "../../.agents/scripts/watchglass-experience-fixture";
import { ensureGenericSoundingLineIsolation } from "./fixtures/sounding-line-isolation";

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

async function installSyntheticCamera(page: Page, view: "ordinary" | "denied" | "small-subject" = "ordinary") {
  await page.addInitScript((fixtureView) => {
    let requested = 0;
    let source: MediaStream | undefined;
    Object.defineProperty(window, "watchglassCameraProbe", {
      get: () => ({
        requested,
        active: source?.getTracks().filter((track) => track.readyState === "live").length ?? 0,
      }),
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      async value() {
        requested++;
        if (fixtureView === "denied") throw new DOMException("Fixture permission denied", "NotAllowedError");
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = 270;
        const context = canvas.getContext("2d")!;
        let position = 0;
        const paint = () => {
          if (fixtureView === "small-subject") {
            context.fillStyle = "#696969";
            context.fillRect(0, 0, canvas.width, canvas.height);
            const left = 208 + (position++ % 5);
            context.fillStyle = "#a5a5a5";
            context.fillRect(left, 113, 32, 44);
            context.fillStyle = "#cdcdcd";
            context.fillRect(left + 32, 113, 32, 44);
            return;
          }
          for (let x = 0; x < canvas.width; x += 12) {
            context.fillStyle = x % 24 ? "#567a9c" : "#c8a76b";
            context.fillRect(x, 0, 12, canvas.height);
          }
          position = (position + 4) % 420;
          context.fillStyle = "#a66065";
          context.fillRect(position, 90, 42, 80);
        };
        paint();
        source = canvas.captureStream(15);
        const interval = setInterval(() => {
          if (!source?.active) clearInterval(interval);
          else paint();
        }, 65);
        return source;
      },
    });
  }, view);
}

test.describe("Watchglass Open the Glass", () => {
  test.beforeAll(async () => {
    if (process.env.SOUNDING_LINE_SUITE_PROFILE === "generic") ensureGenericSoundingLineIsolation();
    else {
      const url = process.env.DATABASE_URL ?? "";
      if (
        process.env.SOUNDING_LINE_TASK_OWNED_HTTP !== "1" ||
        process.env.WATCHGLASS_CAPTURE_FIXTURE !== "true" ||
        !url.startsWith("file:") ||
        path.resolve(url.slice(5)) !== path.resolve(".task-runtime/watchglass-capture.sqlite")
      )
        throw new Error("WATCHGLASS_OWNED_CAPTURE_DATABASE_REQUIRED");
    }
    await seedWatchglassExperience(password);
    await seedWatchglassCapturePlayer(password);
  });

  test("foreground preview and keyboard capture release every camera track", async ({ page }, info) => {
    await installSyntheticCamera(page);
    await enterStudio(page);
    const probe = () =>
      page.evaluate(
        () =>
          (window as unknown as { watchglassCameraProbe: { requested: number; active: number } }).watchglassCameraProbe,
      );
    expect(await probe()).toEqual({ requested: 0, active: 0 });
    const preview = page.getByRole("button", { name: "Preview camera" });
    await preview.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Preview active", { exact: false })).toBeVisible();
    expect((await probe()).active).toBe(1);
    await page.getByRole("button", { name: "Start capture" }).click();
    await expect(page.getByText("The frame is clear.", { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("creator-camera-active.png") });
    const receiptsBefore = await db.watchglassCaptureReceipt.count();
    const eventsBefore = await db.taleSessionEvent.count();
    const response = page.waitForResponse((result) => result.url().endsWith("/api/watchglass/capture"));
    await page.getByRole("button", { name: "Cancel capture" }).press("Enter");
    await expect(page.getByText("Capture cancelled. The source was released.", { exact: true })).toBeVisible();
    expect((await probe()).active).toBe(0);
    expect((await response).status()).toBe(204);
    expect(await db.watchglassCaptureReceipt.count()).toBe(receiptsBefore + 1);
    expect(await db.taleSessionEvent.count()).toBe(eventsBefore);
  });

  test("small-subject guidance remains visible with a keyboard exit", async ({ page }, info) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await installSyntheticCamera(page, "small-subject");
    await enterStudio(page);
    await page.getByRole("button", { name: "Preview camera" }).press("Enter");
    await page.getByRole("button", { name: "Start capture" }).press("Enter");
    await expect(page.getByText("If the subject looks small, move closer or adjust the framing.")).toBeVisible();
    await page.screenshot({ path: info.outputPath("creator-camera-framing.png") });
    await page.getByRole("button", { name: "Cancel capture" }).press("Enter");
    await expect(page.getByText("Capture cancelled. The source was released.")).toBeVisible();
  });

  test("permission denied leaves a keyboard-operable retry and the Library intact", async ({ page }, info) => {
    await installSyntheticCamera(page, "denied");
    await enterStudio(page);
    await page.getByRole("button", { name: "Preview camera" }).click();
    await expect(page.getByText("Camera permission was denied.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Preview camera" })).toBeEnabled();
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("creator-camera-denied.png") });
    await page.getByRole("link", { name: "Back to Studio Library" }).click();
    await expect(page.getByRole("link", { name: "Vision Waypoints", exact: true })).toBeVisible();
  });

  test("Creator reviews, trims and retains a synthetic clip through Sealed Hold", async ({ page }, info) => {
    test.skip(process.env.PRIVATE_CONTENT_SCANNER_PROVIDER !== "synthetic", "Use the task-owned synthetic scanner.");
    await installSyntheticCamera(page);
    await enterStudio(page);
    await page.getByRole("button", { name: "Preview camera" }).click();
    await page.getByRole("button", { name: "Start capture" }).click();
    await page.getByRole("button", { name: "Record clip" }).click({ timeout: 12000 });
    await page.getByRole("button", { name: "Pause recording" }).press("Enter", { timeout: 12000 });
    await expect(page.getByText("Recording paused.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Resume recording" }).press("Enter");
    await expect(page.getByText("Recording clip.", { exact: false })).toBeVisible();
    // Exercise a timed recording without acquiring device media.
    const resumed = Date.now();
    await expect.poll(() => Date.now() - resumed, { timeout: 6000 }).toBeGreaterThan(2300);
    await page.getByRole("button", { name: "Review clip" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Review recording" })).toBeFocused();
    await page.getByLabel("Trim start (seconds)").fill("0.2");
    await page.getByLabel("Evidence partition").selectOption("BORDERLINE");
    await page.getByLabel("Source environment").fill("Synthetic harbor test");
    await page.getByLabel("I agree to keep this recording in protected storage.").check();
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath("creator-clip-review.png"), fullPage: true });
    await page.route("**/api/watchglass/recordings", (route) => route.fulfill({ status: 503 }));
    await page.getByRole("button", { name: "Save private clip" }).click();
    await expect(page.getByText("The clip could not be saved.", { exact: false })).toBeVisible({ timeout: 20000 });
    await page.unroute("**/api/watchglass/recordings");
    const before = await db.watchglassRecording.count();
    await page.getByRole("button", { name: "Save private clip" }).click();
    await expect(page.getByText("The clip is saved in protected storage.", { exact: true })).toBeVisible({
      timeout: 20000,
    });
    expect(await db.watchglassRecording.count()).toBe(before + 1);
    const row = await db.watchglassRecording.findFirstOrThrow({
      orderBy: { createdAt: "desc" },
      include: { protectedMedia: true },
    });
    expect(row.document).toMatchObject({ partition: "BORDERLINE", source: "BROWSER_CAMERA", provenance: "SYNTHETIC" });
    expect(row.protectedMedia.scanState).toBe("CLEAN");
  });

  test("Player can check a source or return to the Voyage without recording", async ({ page }, info) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await installSyntheticCamera(page);
    const providers = page.waitForResponse((response) => response.url().endsWith("/api/auth/providers"));
    await page.goto("/sign-in?returnTo=%2Fplayer%2Flibrary");
    await providers;
    await page.getByRole("textbox", { name: "Email or Player name" }).fill("watchglass-phase2-player@example.test");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "My Chronicle Library" })).toBeVisible({ timeout: 60000 });
    await expect(page.getByRole("heading", { name: "Check a capture source" })).toBeVisible();
    await page.getByRole("button", { name: "Preview camera" }).click();
    await page.getByRole("button", { name: "Start capture" }).click();
    await expect(page.getByText("The frame is clear.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Record clip" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("player-camera-mobile.png") });
    const eventsBefore = await db.taleSessionEvent.count();
    const response = page.waitForResponse((result) => result.url().endsWith("/api/watchglass/capture"));
    await page.getByRole("button", { name: "Finish capture" }).press("Enter");
    expect((await response).status()).toBe(204);
    await expect(page.getByRole("heading", { name: "My Chronicle Library" })).toBeVisible();
    expect(await db.taleSessionEvent.count()).toBe(eventsBefore);
  });
});
