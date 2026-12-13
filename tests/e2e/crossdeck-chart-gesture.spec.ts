// @sounding-line-registration owner=project-crossdeck suite=browser.crossdeck contracts=crossdeck.phase2.continuity
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
  type Video,
} from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { db } from "../../src/lib/db";
import type { DeckState, SyncSnapshot } from "../../src/crossdeck/sync-contracts";
import { createCrossdeckPhase3Packs, crossdeckAirHandoffScenario } from "../../src/crossdeck/lab-phase3";
import { loadDeviceLabRegistry } from "../../src/device-lab/registry";
import { runDeviceLabScenario } from "../../src/device-lab/runner";
import { deviceLabSourceIdentity } from "../../scripts/device-lab/source";
import { createAccountSession } from "../../src/wayfarer/accounts";
import { createCrossdeckRefitFixture, removeCrossdeckRefitFixture } from "./fixtures/crossdeck-refit";
import { authenticateClosure, openClosureJournal, openClosureMap } from "./fixtures/landfall-closure";
import { onOwnedCrossdeckAndroid } from "./fixtures/crossdeck-android-lab";

type CameraPose = "open" | "fist" | "empty" | "two";

// Only the camera and model boundary is synthetic. Both pages use the app and the real Crossdeck service.
async function simulateCamera(context: BrowserContext | Page) {
  await context.addInitScript(() => {
    let pose: CameraPose = "empty";
    let inferenceDelayMs = 0;
    const captures: { at: number; age: number; pose: string; hands: number }[] = [];
    Object.defineProperty(window, "crossdeckReplayCaptures", { value: [captures] });
    const cameraTracks: MediaStreamTrack[] = [];
    Object.defineProperty(window, "crossdeckCameraTracks", { value: cameraTracks });
    window.addEventListener("synthetic-camera-pose", (event) => {
      pose = (event as CustomEvent<typeof pose>).detail;
    });
    window.addEventListener("synthetic-camera-latency", (event) => {
      inferenceDelayMs = (event as CustomEvent<number>).detail;
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const context = canvas.getContext("2d")!;
        const stream = canvas.captureStream(24);
        cameraTracks.push(...stream.getVideoTracks());
        let shade = 0;
        const paint = () => {
          if (stream.getVideoTracks()[0].readyState !== "live") {
            clearInterval(timer);
            return;
          }
          context.fillStyle = shade++ % 2 ? "black" : "white";
          context.fillRect(0, 0, canvas.width, canvas.height);
        };
        const timer = setInterval(paint, 42);
        paint();
        return stream;
      },
    });
    const NativeWorker = window.Worker;
    const point = (x: number, y: number) => ({ x, y, z: 0 });
    class SyntheticWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage(input: { type: string; generation: number; capture: number; bitmap: ImageBitmap }) {
        const { type, generation, capture, bitmap } = input;
        if (type === "INIT") {
          queueMicrotask(() => this.onmessage?.({ data: { type: "READY", generation } }));
          return;
        }
        const capturedPose = pose;
        const { width, height } = bitmap;
        bitmap.close();
        const hand = [
          point(0.5, 0.66),
          point(0.44, 0.57),
          point(0.39, 0.52),
          point(0.37, 0.47),
          point(0.24, 0.33),
          ...[0.4, 0.46, 0.53, 0.6].flatMap((x) => [
            point(x, 0.5),
            point(x, 0.43),
            point(x, 0.38),
            point(x, capturedPose === "fist" ? 0.49 : 0.33),
          ]),
        ];
        const deliver = () => {
          const landmarks =
            capturedPose === "empty"
              ? []
              : capturedPose === "two"
                ? [hand, hand.map((point) => ({ ...point, x: point.x + 0.2 }))]
                : [hand];
          if (captures.length < 400) {
            captures.push({
              at: capture,
              age: performance.now() - capture,
              pose: capturedPose,
              hands: landmarks.length,
            });
          }
          this.onmessage?.({
            data: {
              type: "RESULT",
              generation,
              width,
              height,
              capture,
              inferenceTime: performance.timeOrigin + performance.now(),
              result: { landmarks, handedness: [] },
            },
          });
        };
        if (inferenceDelayMs) setTimeout(deliver, inferenceDelayMs);
        else queueMicrotask(deliver);
      }
      terminate() {
        this.onmessage = null;
      }
    }
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        return args[0] === "/reach/hand-worker.js" ? new SyntheticWorker() : Reflect.construct(target, args);
      },
    });
  });
}
async function replayCamera(context: BrowserContext, fixtureRoot: string) {
  for (const [name, digest] of [
    ["right_hands.jpg", "4b5134daa4cb60465535239535f9f74c2842aba3aa5fd30bf04ef5678f93d87f"],
    ["fist.jpg", "43fa1cabf3f90d574accc9a56986e2ee48638ce59fc65af1846487f73bb2ef24"],
  ]) {
    const body = await readFile(resolve(fixtureRoot, name));
    expect(createHash("sha256").update(body).digest("hex")).toBe(digest);
    await context.route("**/__gesture-fixture/" + name, (route) => route.fulfill({ contentType: "image/jpeg", body }));
  }
  await context.addInitScript(() => {
    let pose = "empty";
    const cameraRuns: { at: number; age: number; pose: string; hands: number }[][] = [];
    Object.defineProperty(window, "crossdeckReplayCaptures", { value: cameraRuns });
    const NativeWorker = window.Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        const worker: Worker = Reflect.construct(target, args);
        if (args[0] === "/reach/hand-worker.js") {
          const captures: (typeof cameraRuns)[number] = [];
          cameraRuns.push(captures);
          worker.addEventListener("message", ({ data }) => {
            if (data.type === "RESULT" && captures.length < 400) {
              captures.push({
                at: data.capture,
                age: performance.now() - data.capture,
                pose,
                hands: data.result.landmarks.length,
              });
            }
          });
        }
        return worker;
      },
    });
    window.addEventListener("synthetic-camera-pose", (event) => {
      pose = (event as CustomEvent<string>).detail;
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const load = async (name: string) => {
          const photo = new Image();
          photo.src = "/__gesture-fixture/" + name + ".jpg";
          await photo.decode();
          return photo;
        };
        const [open, fist] = await Promise.all([load("right_hands"), load("fist")]);
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = 360;
        const drawing = canvas.getContext("2d")!;
        drawing.scale(0.75, 0.75);
        const stream = canvas.captureStream(24);
        const paint = () => {
          if (stream.getVideoTracks()[0].readyState !== "live") {
            clearInterval(timer);
            return;
          }
          drawing.fillStyle = "white";
          drawing.fillRect(0, 0, 640, 480);
          if (pose === "fist") drawing.drawImage(fist, 150, 80, 322, 319);
          if (pose === "open") drawing.drawImage(open, 360, 0, 360, 382, 150, 0, 324, 344);
          if (pose === "two") drawing.drawImage(open, 0, 40, 640, 340);
        };
        const timer = setInterval(paint, 42);
        paint();
        return stream;
      },
    });
  });
}

async function setPose(page: Page, pose: CameraPose) {
  return page.evaluate((value) => {
    const changedAt = performance.now();
    window.dispatchEvent(new CustomEvent("synthetic-camera-pose", { detail: value }));
    return changedAt;
  }, pose);
}

async function setInferenceDelay(page: Page, delayMs: number) {
  await page.evaluate(
    (delay) => window.dispatchEvent(new CustomEvent("synthetic-camera-latency", { detail: delay })),
    delayMs,
  );
}

async function observePose(page: Page, pose: CameraPose) {
  const changedAt = await setPose(page, pose);
  await page.waitForFunction(
    ({ pose, changedAt }) => {
      const runs: { at: number; age: number; pose: string; hands: number }[][] = Reflect.get(
        window,
        "crossdeckReplayCaptures",
      );
      const frames = runs
        .at(-1)
        ?.filter(
          ({ at, age, pose: seen, hands }) =>
            at >= changedAt && age <= 150 && seen === pose && hands === (pose === "empty" ? 0 : pose === "two" ? 2 : 1),
        );
      return frames && frames.length >= 4 && frames.at(-1)!.at - frames[0].at >= 260;
    },
    { pose, changedAt },
    { timeout: 3_000 },
  );
}

async function enableGestures(page: Page, baseURL: string) {
  await page.goto(baseURL + "/account/devices");
  const preference = page.getByRole("checkbox", { name: "Use hand gestures on this device" });
  await expect(preference).toBeEnabled();
  await preference.focus();
  await preference.press("Space");
  await expect(preference).toBeChecked();
  await page.reload();
  await expect(preference).toBeChecked();
  const box = await preference.boundingBox();
  const caption = await preference.locator("..").locator("span").boundingBox();
  expect(box).not.toBeNull();
  expect(caption).not.toBeNull();
  expect(caption!.x - box!.x - box!.width).toBeGreaterThan(0);
  expect(caption!.x - box!.x - box!.width).toBeLessThan(18);
  expect(Math.abs(box!.y + box!.height / 2 - caption!.y - caption!.height / 2)).toBeLessThan(2);
}

test.afterAll(() => db.$disconnect());

for (const { name, reducedMotion, interruption, lostAcknowledgments, trackingLoss, haptics } of [
  {
    name: "a palm-fist and fist-palm transfer opens the pinned Chart without a picker (reduce)",
    reducedMotion: "reduce",
    interruption: null,
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: "supported",
  },
  {
    name: "a palm-fist and fist-palm transfer opens the pinned Chart without a picker (no-preference)",
    reducedMotion: "no-preference",
    interruption: null,
    lostAcknowledgments: 1,
    trackingLoss: false,
    haptics: "supported",
  },
  {
    name: "a screen paired after pickup stays in the Journal during the current Chart release",
    reducedMotion: "reduce",
    interruption: "late-pairing",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "a returning receiver needs a fresh camera release",
    reducedMotion: "reduce",
    interruption: "reconnection",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "the receiver can confirm the open Chart after both acknowledgment replies are lost",
    reducedMotion: "reduce",
    interruption: null,
    lostAcknowledgments: 2,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "tracking loss on either screen requires fresh poses before a Chart can transfer",
    reducedMotion: "no-preference",
    interruption: null,
    lostAcknowledgments: 0,
    trackingLoss: true,
    haptics: "unsupported",
  },
  {
    name: "disconnecting a claiming phone leaves the Chart on the source",
    reducedMotion: "reduce",
    interruption: "revocation",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "an expired Chart ignores a stale release and accepts a new pickup",
    reducedMotion: "reduce",
    interruption: "expiry",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "camera loss during pickup leaves the Chart available for a manual send",
    reducedMotion: "reduce",
    interruption: "camera-ended",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "stale inference clears Chart readiness and cannot release an armed transfer",
    reducedMotion: "no-preference",
    interruption: "stale-observation",
    lostAcknowledgments: 0,
    trackingLoss: true,
    haptics: null,
  },
  {
    name: "turning away from the selected Chart retires the pickup and requires a fresh grab",
    reducedMotion: "reduce",
    interruption: "selection-change",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
  {
    name: "two hands cancel a held Chart before a stale release can send it",
    reducedMotion: "no-preference",
    interruption: "multiple-hands",
    lostAcknowledgments: 0,
    trackingLoss: false,
    haptics: null,
  },
] as const) {
  test(name, async ({ browser, baseURL }, testInfo) => {
    if (!baseURL) throw new Error("An isolated origin is required");
    const fixture = await createCrossdeckRefitFixture();
    const { account, voyage } = fixture;
    const secondSession = await createAccountSession(account.id, "Synthetic gesture receiver");
    const source = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      reducedMotion,
      ...(reducedMotion === "no-preference" ? { recordVideo: { dir: testInfo.outputPath("recordings") } } : {}),
    });
    let desktopVideo: Video | null = null;
    const staleObservation = interruption === "stale-observation";
    const replay =
      reducedMotion === "no-preference" && !staleObservation ? process.env.CROSSDECK_PHOTO_REPLAY_ROOT : undefined;
    const receiver = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const lateReceiver =
      interruption === "late-pairing"
        ? await browser.newContext({ viewport: { width: 414, height: 896 }, isMobile: true, hasTouch: true })
        : null;
    try {
      await Promise.all([
        replay ? replayCamera(source, replay) : simulateCamera(source),
        replay ? replayCamera(receiver, replay) : simulateCamera(receiver),
        authenticateClosure(source, account, baseURL),
      ]);
      await receiver.addCookies([
        { name: "wayfarer_account", value: secondSession.token, url: baseURL, sameSite: "Lax" },
      ]);
      if (haptics) {
        await source.addInitScript((support) => {
          const pulses: number[][] = [];
          Object.defineProperty(window, "crossdeckHapticPulses", { value: pulses });
          Object.defineProperty(navigator, "vibrate", {
            value:
              support === "supported"
                ? (pattern: number | number[]) => {
                    // Sextant sends zero to stop output. Only count semantic pulses.
                    if (pattern !== 0) pulses.push(typeof pattern === "number" ? [pattern] : pattern);
                    return true;
                  }
                : undefined,
          });
        }, haptics);
      }
      const desktop = await source.newPage();
      const pageCreatedAt = Date.now();
      desktopVideo = desktop.video();
      const hapticPulses = () => desktop.evaluate(() => Reflect.get(window, "crossdeckHapticPulses") as number[][]);
      const canPulse = haptics === "supported" && reducedMotion === "no-preference";
      const phone = await receiver.newPage();
      const releaseSignalIds: string[] = [];
      if (trackingLoss) {
        phone.on("request", (request) => {
          if (request.method() !== "POST" || !request.url().includes("/api/crossdeck/sync")) return;
          const message = request.postDataJSON();
          if (message?.payload?.action === "gesture-receive") releaseSignalIds.push(message.messageId);
        });
      }
      await Promise.all([enableGestures(desktop, baseURL), enableGestures(phone, baseURL)]);
      await testInfo.attach(`device-settings-${reducedMotion}`, {
        body: await desktop.screenshot(),
        contentType: "image/png",
      });
      await openClosureJournal(desktop, voyage.id, baseURL);
      await desktop.getByRole("button", { name: "Connect another device", exact: true }).click();
      const pair = desktop.getByRole("dialog", { name: "Bring your phone aboard" });
      await pair.getByText("Use a code instead", { exact: true }).click();
      const code = await pair.locator("code").innerText();
      await phone.goto(baseURL + "/devices/pair#code=" + code);
      await phone.getByRole("button", { name: "Join the Chronicle" }).click();
      await expect(phone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
      await expect(pair.getByRole("status")).toContainText("Phone connected");
      await pair.getByRole("button", { name: "Continue the Chronicle" }).click();

      const latePhone = lateReceiver && (await lateReceiver.newPage());
      if (lateReceiver && latePhone) {
        const session = await createAccountSession(account.id, "Synthetic late pairing receiver");
        await lateReceiver.addCookies([
          { name: "wayfarer_account", value: session.token, url: baseURL, sameSite: "Lax" },
        ]);
        await simulateCamera(lateReceiver);
        await enableGestures(latePhone, baseURL);
        await desktop.getByRole("button", { name: "Connect another device", exact: true }).click();
        await pair.getByText("Use a code instead", { exact: true }).click();
        const lateCode = await pair.locator("code").innerText();
        await latePhone.goto(baseURL + "/devices/pair#code=" + lateCode);
        await expect(latePhone.getByRole("button", { name: "Join the Chronicle" })).toBeEnabled();
        await pair.getByRole("button", { name: "Close connection" }).click();
      }

      const deck = async () => {
        const row = await db.crossdeckDeck.findFirst({ where: { membership: { playthroughId: voyage.id } } });
        return row ? (JSON.parse(row.state) as DeckState) : undefined;
      };
      const management = interruption === "revocation" ? await source.newPage() : null;
      const disconnect = management?.getByRole("button", { name: "Disconnect Phone", exact: true });
      if (management && disconnect) {
        await management.goto(baseURL + "/account/devices");
        const phoneOptions = management.getByRole("listitem").filter({
          has: management.getByRole("heading", { name: "Phone", exact: true }),
        });
        await phoneOptions.getByText("Device options", { exact: true }).click();
        await expect(disconnect).toBeVisible();
      }
      const activeReceiverTracks = () =>
        phone.evaluate(() => {
          const tracks: MediaStreamTrack[] = Reflect.get(window, "crossdeckCameraTracks");
          return tracks.filter((track) => track.readyState === "live").length;
        });
      const recordingStartMs = Date.now() - pageCreatedAt;
      await openClosureMap(desktop);
      await setPose(phone, "fist");
      await setPose(desktop, "open");
      const readyToGrab = desktop.getByText("Ready to pick up this Chart.", { exact: true });
      await expect(readyToGrab).toBeVisible();
      if (trackingLoss) {
        if (staleObservation) await setInferenceDelay(desktop, 190);
        else await observePose(desktop, "empty");
        await expect(readyToGrab).toBeHidden();
        if (staleObservation) {
          await setPose(desktop, "fist");
          await setInferenceDelay(desktop, 0);
        }
        await observePose(desktop, "fist");
        await expect(desktop.getByText("Chart in hand.", { exact: false })).toBeHidden();
        expect((await deck())?.gesture).toBeUndefined();
        expect((await deck())?.handoffs).toEqual([]);
        await setPose(desktop, "open");
        await expect(readyToGrab).toBeVisible();
      }
      // Leave acquisition visible for a paced grab while reserving time for Chromium polling and the fist dwell.
      if (replay && !trackingLoss && interruption !== "multiple-hands") await desktop.waitForTimeout(1750);
      await setPose(desktop, "fist");
      const held = desktop.getByText("Chart in hand.", { exact: false });
      await expect(held).toBeVisible();
      if (haptics) await expect.poll(hapticPulses).toEqual(canPulse ? [[15]] : []);
      await expect(held.locator("..").locator("[aria-hidden=true]")).toHaveCSS(
        "animation-name",
        reducedMotion === "reduce" ? "none" : /chart-lift/,
      );
      await expect(desktop.getByRole("dialog", { name: "Send this view" })).toHaveCount(0);
      expect((await deck())?.handoffs).toEqual([]);
      await testInfo.attach(`source-held-${reducedMotion}`, {
        body: await desktop.screenshot(),
        contentType: "image/png",
      });

      let lateSyncUrl: string | undefined;
      if (latePhone) {
        const armed = (await deck())?.gesture;
        expect(armed?.id).toBeTruthy();
        const firstSync = latePhone.waitForResponse(
          (response) =>
            response.url().includes("/api/crossdeck/sync?") && response.request().method() === "GET" && response.ok(),
        );
        await latePhone.getByRole("button", { name: "Join the Chronicle" }).click();
        await expect(latePhone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
        const response = await firstSync;
        lateSyncUrl = response.url();
        const projection = (await response.json()) as SyncSnapshot;
        expect((await deck())?.gesture?.id).toBe(armed!.id);
        expect(projection.gesture).toBeUndefined();
        expect(projection.handoffs).toEqual([]);
      }

      if (interruption === "camera-ended") {
        const initialGesture = (await deck())?.gesture;
        expect(initialGesture?.id).toBeTruthy();
        await desktop.evaluate(() => {
          const tracks: MediaStreamTrack[] = Reflect.get(window, "crossdeckCameraTracks");
          const live = tracks.find((track) => track.readyState === "live");
          if (!live) throw new Error("Expected a live desktop camera track during pickup");
          live.stop();
          // A real device ending its track raises ended. Calling stop in the fixture does not.
          live.dispatchEvent(new Event("ended"));
        });
        await expect(held).toBeHidden();
        await expect.poll(async () => (await deck())?.gesture).toBeUndefined();
        await observePose(phone, "open");
        expect((await deck())?.handoffs).toEqual([]);
        await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");

        const manualCue = desktop.getByText("Camera stopped. You can still send this Chart manually.", { exact: true });
        await expect(manualCue).toBeInViewport({ ratio: 1 });
        await testInfo.attach("camera-stopped-chart-remained-on-source", {
          body: await desktop.screenshot(),
          contentType: "image/png",
        });
        const sendTrigger = desktop.getByRole("button", { name: "Send to Phone", exact: true });
        await sendTrigger.press("Enter");
        const picker = desktop.getByRole("dialog", { name: "Send this view" });
        const destination = picker.getByRole("radio", { name: /^Phone/u });
        await expect(destination).toBeChecked();
        const destinationId = await destination.inputValue();
        await picker.getByText("More ways to open", { exact: true }).press("Enter");
        await picker.getByRole("combobox", { name: "Transfer mode" }).selectOption("SEND_VIEW");
        await picker.getByRole("button", { name: "Send view", exact: true }).press("Enter");
        await expect(picker).toBeHidden();
        await expect(sendTrigger).toBeFocused();

        const receive = phone.getByRole("button", { name: /^Receive /u });
        await expect(receive).toBeVisible();
        await receive.press("Enter");
        await expect(phone.getByText(/^Read-only companion view\./u)).toBeVisible();
        await expect
          .poll(async () => (await deck())?.handoffs)
          .toMatchObject([
            {
              sourceId: initialGesture!.sourceId,
              targetId: destinationId,
              mode: "SEND_VIEW",
              object: { objectId: voyage.activeId, version: voyage.versionId },
              state: "ACKNOWLEDGED",
            },
          ]);
        expect((await deck())?.handoffs[0]?.id).not.toBe(initialGesture!.id);
        await testInfo.attach("manual-chart-acknowledged-after-camera-loss", {
          body: await phone.screenshot(),
          contentType: "image/png",
        });
        return;
      }
      if (interruption === "selection-change") {
        const originalPickup = (await deck())?.gesture?.id;
        expect(originalPickup).toBeTruthy();
        await desktop.getByRole("button", { name: "Close journal tool drawer" }).press("Enter");
        await desktop.getByRole("button", { name: "Next journal page" }).press("Enter");
        await expect(held).toBeHidden();
        await expect.poll(async () => (await deck())?.gesture).toBeUndefined();
        await observePose(phone, "open");
        expect((await deck())?.handoffs).toEqual([]);
        await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        await testInfo.attach("journal-page-change-cancelled-chart-pickup", {
          body: await desktop.screenshot(),
          contentType: "image/png",
        });

        await desktop.getByRole("button", { name: "Previous journal page" }).press("Enter");
        await openClosureMap(desktop);
        await expect(readyToGrab).toBeHidden();
        await observePose(desktop, "fist");
        expect((await deck())?.gesture).toBeUndefined();

        await setPose(phone, "fist");
        await setPose(desktop, "open");
        await expect(readyToGrab).toBeVisible();
        await setPose(desktop, "fist");
        await expect(held).toBeVisible();
        const freshPickup = (await deck())?.gesture?.id;
        expect(freshPickup).toBeTruthy();
        expect(freshPickup).not.toBe(originalPickup);
      }
      if (interruption === "multiple-hands") {
        const originalPickup = (await deck())?.gesture?.id;
        expect(originalPickup).toBeTruthy();
        await observePose(desktop, "two");
        const ambiguityCue = desktop.getByText(
          "More than one hand detected. Show one open hand to pick up the Chart again.",
          { exact: true },
        );
        await expect(ambiguityCue).toBeInViewport({ ratio: 1 });
        await expect(held).toBeHidden();
        await expect.poll(async () => (await deck())?.gesture).toBeUndefined();
        await observePose(phone, "open");
        expect((await deck())?.handoffs).toEqual([]);
        await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        await testInfo.attach("two-hands-chart-stayed-on-source", {
          body: await desktop.screenshot(),
          contentType: "image/png",
        });

        await setPose(phone, "fist");
        await setPose(desktop, "open");
        await expect(readyToGrab).toBeVisible();
        await expect(ambiguityCue).toBeHidden();
        await setPose(desktop, "fist");
        await expect(held).toBeVisible();
        expect((await deck())?.gesture?.id).not.toBe(originalPickup);
      }
      // Wait for the actual receiver reconciliation, even if a live notification was missed.
      await phone.waitForResponse(
        (response) =>
          response.url().includes("/api/crossdeck/sync") && response.request().method() === "GET" && response.ok(),
      );
      let expiredId: string | undefined;
      if (interruption === "expiry") {
        expiredId = (await deck())?.gesture?.id;
        expect(expiredId).toBeTruthy();
        await expect(
          desktop.getByText("The Chart stayed here. Pick it up again or use the Send button.", { exact: true }),
        ).toBeVisible({ timeout: 15_000 });
        await expect(held).toBeHidden();
        await expect(readyToGrab).toBeHidden();
        await observePose(phone, "open");
        expect((await deck())?.gesture).toBeUndefined();
        expect((await deck())?.handoffs).toEqual([]);
        await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        await testInfo.attach("expired-chart-stayed-on-source", {
          body: await desktop.screenshot(),
          contentType: "image/png",
        });
        await setPose(phone, "fist");
        await setPose(desktop, "open");
        await expect(readyToGrab).toBeVisible();
        await setPose(desktop, "fist");
        await expect(held).toBeVisible();
        expect((await deck())?.gesture?.id).not.toBe(expiredId);
        await phone.waitForResponse(
          async (response) =>
            response.url().includes("/api/crossdeck/sync") &&
            response.request().method() === "GET" &&
            response.ok() &&
            Boolean((await response.json()).gesture?.id),
        );
      }
      const setReceiverLifecycle = async (lifecycle: "BACKGROUND" | "ACTIVE") => {
        await expect
          .poll(
            async () => {
              await phone.evaluate((next) => {
                if (next === "BACKGROUND")
                  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
                else Reflect.deleteProperty(document, "visibilityState");
                document.dispatchEvent(new Event("visibilitychange"));
              }, lifecycle);
              const surface = await db.crossdeckSurfaceSession.findFirst({
                where: { accountSessionId: secondSession.id },
              });
              return surface?.lifecycle;
            },
            { timeout: 3_000 },
          )
          .toBe(lifecycle);
      };
      const isGestureSend = (request: import("@playwright/test").Request) =>
        request.method() === "POST" && request.postDataJSON()?.payload?.action === "gesture-send";
      const attempts: string[] = [];
      await source.route("**/api/crossdeck/sync?**", async (route) => {
        const request = route.request();
        if (!isGestureSend(request)) return route.continue();
        if (interruption === "reconnection") {
          await setReceiverLifecycle("BACKGROUND");
          await setReceiverLifecycle("ACTIVE");
          return route.continue();
        }
        if (management && disconnect) {
          const claimingGesture = (await deck())?.gesture;
          expect(claimingGesture?.receivers).toHaveLength(1);
          await disconnect.click();
          await expect(
            management.getByText("Device disconnected. Its access has ended.", { exact: true }),
          ).toBeVisible();
          return route.continue();
        }
        attempts.push(request.postDataJSON().messageId);
        if (attempts.length === 1) {
          const upstream = await route.fetch();
          expect(upstream.ok()).toBe(true);
          return route.abort("connectionreset");
        }
        return route.continue();
      });
      const acknowledgmentIds: string[] = [];
      if (lostAcknowledgments) {
        let acknowledgingHandoff: string | undefined;
        let lastReadBeforeAcknowledgment: SyncSnapshot | undefined;
        await receiver.route("**/api/crossdeck/sync?**", async (route) => {
          const request = route.request();
          if (lostAcknowledgments === 2 && request.method() === "GET") {
            const upstream = await route.fetch();
            if (upstream.ok() && lastReadBeforeAcknowledgment && acknowledgmentIds.length <= lostAcknowledgments) {
              const snapshot = (await upstream.json()) as SyncSnapshot;
              if (
                snapshot.handoffs.some(
                  (handoff) => handoff.id === acknowledgingHandoff && handoff.state === "ACKNOWLEDGED",
                )
              ) {
                // Deliver the last real receiver snapshot while the receipt response is delayed.
                return route.fulfill({ response: upstream, json: lastReadBeforeAcknowledgment });
              }
            }
            return route.fulfill({ response: upstream });
          }
          const payload = request.method() === "POST" ? request.postDataJSON()?.payload : undefined;
          if (payload?.action !== "acknowledge") return route.continue();
          acknowledgingHandoff = payload.handoffId;
          acknowledgmentIds.push(request.postDataJSON().messageId);
          if (canPulse && acknowledgmentIds.length === 1) {
            const before = (await deck())?.handoffs.find((handoff) => handoff.id === acknowledgingHandoff);
            expect(before?.state).toBe("COMMITTED");
            await expect(desktop.getByText(/arrived\. Waiting for that device to open it\./u)).toBeVisible();
            expect(await hapticPulses()).toEqual([[15]]);
          }
          if (lostAcknowledgments === 2 && acknowledgmentIds.length === 1) {
            const before = await receiver.request.get(request.url());
            expect(before.ok()).toBe(true);
            lastReadBeforeAcknowledgment = (await before.json()) as SyncSnapshot;
            expect(lastReadBeforeAcknowledgment.handoffs).toContainEqual(
              expect.objectContaining({ id: acknowledgingHandoff, state: "COMMITTED" }),
            );
          }
          if (acknowledgmentIds.length <= lostAcknowledgments) {
            const upstream = await route.fetch();
            expect(upstream.ok()).toBe(true);
            return route.abort("connectionreset");
          }
          return route.continue();
        });
      }
      const releasedAt = Date.now();
      if (interruption === "revocation") await expect.poll(activeReceiverTracks).toBeGreaterThan(0);
      const interrupted =
        interruption === "reconnection" || interruption === "revocation"
          ? desktop.waitForResponse(
              (response) => response.url().includes("/api/crossdeck/sync") && isGestureSend(response.request()),
            )
          : undefined;
      const received = phone.locator("[data-companion-object]");
      const recoveryCue = phone.getByRole("status").filter({
        hasText: "Gesture interrupted. Make a fist, then open your hand to receive the Chart.",
      });
      if (trackingLoss) {
        const armed = (await deck())?.gesture;
        expect(armed?.id).toBeTruthy();
        if (staleObservation) {
          await setInferenceDelay(phone, 190);
          await setPose(phone, "open");
          await expect(recoveryCue).toBeInViewport({ ratio: 1 });
          await setInferenceDelay(phone, 0);
        } else await observePose(phone, "empty");
        await observePose(phone, "open");
        const afterBrokenRelease = await deck();
        expect(afterBrokenRelease?.gesture).toMatchObject({ id: armed!.id, receivers: [] });
        expect(afterBrokenRelease?.handoffs).toEqual([]);
        await expect(phone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
        await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        expect(releaseSignalIds).toEqual([]);
        await expect(recoveryCue).toBeInViewport({ ratio: 1 });
        await testInfo.attach("stale-release-kept-the-chart-on-the-source", {
          body: await phone.screenshot(),
          contentType: "image/png",
        });
        await observePose(phone, "fist");
      }
      await setPose(phone, "open");
      if (interrupted) {
        const response = await interrupted;
        expect(response.status()).toBe(409);
        await expect(
          desktop.getByText("The Chart stayed here. Pick it up again or use the Send button.", { exact: true }),
        ).toBeVisible();
        expect((await deck())?.handoffs).toEqual([]);
        if (interruption === "revocation") {
          await expect(phone.getByRole("heading", { name: "Reconnect this device", exact: true })).toBeVisible({
            timeout: 15_000,
          });
          await expect(phone.locator("[data-crossdeck-companion]")).toHaveCount(0);
          await expect.poll(activeReceiverTracks).toBe(0);
          await testInfo.attach("revoked-phone-camera-off", {
            body: await phone.screenshot(),
            contentType: "image/png",
          });
        } else {
          await expect(phone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
          await expect(phone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        }
        await testInfo.attach("chart-stayed-on-source-after-interruption", {
          body: await desktop.screenshot(),
          contentType: "image/png",
        });
        return;
      }
      await expect(received).toHaveAttribute("data-companion-object", voyage.activeId);
      await expect(received.getByLabel("Virtual Landfall chart", { exact: true })).toBeVisible();
      await expect(phone.getByRole("button", { name: /^Receive / })).toHaveCount(0);
      await expect.poll(async () => (await deck())?.handoffs.at(-1)?.state).toBe("ACKNOWLEDGED");
      const [handoff] = (await deck())!.handoffs;
      expect(handoff).toMatchObject({
        object: { objectId: voyage.activeId, version: voyage.versionId },
        mode: "SEND_VIEW",
        state: "ACKNOWLEDGED",
      });
      expect((await deck())!.handoffs).toHaveLength(1);
      if (latePhone) {
        await expect(latePhone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
        await expect(latePhone.locator("[data-crossdeck-companion]")).toHaveAttribute("data-companion-role", "JOURNAL");
        await expect(latePhone.getByText(/^Read-only companion view\./u)).toHaveCount(0);
        expect(lateSyncUrl).toBeTruthy();
        const response = await latePhone.request.get(lateSyncUrl!);
        expect(response.ok()).toBe(true);
        const projection = (await response.json()) as SyncSnapshot;
        expect(projection.handoffs).toEqual([]);
        await testInfo.attach("late-screen-stays-in-the-journal", {
          body: await latePhone.screenshot(),
          contentType: "image/png",
        });
      }
      if (expiredId) expect(handoff.id).not.toBe(expiredId);
      if (trackingLoss) {
        expect(releaseSignalIds).toHaveLength(1);
        await expect(recoveryCue).toHaveCount(0);
        await expect(phone.getByText(/^Read-only companion view\./u)).toBeVisible();
      }
      await expect(desktop.getByText("Releasing the Chart to your other device…", { exact: true })).toBeHidden();
      expect(attempts).toHaveLength(1);
      await expect(desktop.getByText(/is open on your other device/)).toBeVisible();
      const attribution = desktop.getByText(/^Requested for Phone/u);
      await expect(attribution.locator("time")).toHaveAttribute("datetime", handoff.requestedAt);
      expect(handoff.gestureTiming).toMatchObject({
        sourceGrabObservedAt: expect.any(String),
        releaseObservedAt: expect.any(String),
      });
      expect(Date.parse(handoff.gestureTiming!.receiverClaimedAt)).toBeGreaterThanOrEqual(
        Date.parse(handoff.gestureTiming!.intentOpenedAt),
      );
      expect(Date.parse(handoff.requestedAt)).toBeGreaterThanOrEqual(
        Date.parse(handoff.gestureTiming!.receiverClaimedAt),
      );
      if (lostAcknowledgments === 2) {
        await expect(
          phone.getByText("Your view is open. Delivery confirmation is pending.", { exact: true }),
        ).toBeVisible();
        const retry = phone.getByRole("button", { name: "Check and retry transfer" });
        expect(acknowledgmentIds).toHaveLength(2);
        await expect(retry).toBeEnabled();
        await expect(retry).toBeInViewport({ ratio: 1 });
        await expect(
          phone.getByText("Your view is open. Delivery confirmation is pending.", { exact: true }),
        ).toBeInViewport({ ratio: 1 });
        await testInfo.attach("receiver-open-confirmation-pending", {
          body: await phone.screenshot(),
          contentType: "image/png",
        });
        await retry.click();
        await expect.poll(() => acknowledgmentIds.length).toBe(3);
      }
      if (lostAcknowledgments) {
        expect(acknowledgmentIds.length).toBeGreaterThanOrEqual(1);
        expect(acknowledgmentIds.length).toBeLessThanOrEqual(lostAcknowledgments + 1);
        expect(new Set(acknowledgmentIds).size).toBe(1);
        await expect(phone.getByRole("button", { name: "Check and retry transfer" })).toHaveCount(0);
        await testInfo.attach("receiver-acknowledgment-recovery", {
          body: JSON.stringify({ observedAttempts: acknowledgmentIds.length, uniqueCommands: 1 }),
          contentType: "application/json",
        });
      }
      if (haptics) {
        const expectedPulses = canPulse ? [[15], [25, 40, 25]] : [];
        await expect.poll(hapticPulses).toEqual(expectedPulses);
        // Process one more authoritative refresh before checking that receipts do not pulse again.
        await desktop.waitForResponse(
          (response) =>
            response.url().includes("/api/crossdeck/sync") && response.request().method() === "GET" && response.ok(),
        );
        expect(await hapticPulses()).toEqual(expectedPulses);
        await testInfo.attach("haptic-requests-and-visible-fallback", {
          body: JSON.stringify({ haptics, reducedMotion, expectedPulses, pulses: await hapticPulses() }),
          contentType: "application/json",
        });
      }
      await testInfo.attach(`source-delivered-${reducedMotion}`, {
        body: await desktop.screenshot(),
        contentType: "image/png",
      });
      await testInfo.attach(`phone-pinned-chart-${reducedMotion}`, {
        body: await phone.screenshot(),
        contentType: "image/png",
      });
      await testInfo.attach(replay ? "photo-release-to-receipt" : "synthetic-release-to-receipt", {
        body: JSON.stringify({
          elapsedMs: Date.now() - releasedAt,
          recordingStartMs,
          camera: replay ? "paced-photographs-production-landmarker" : "synthetic-landmarks",
        }),
        contentType: "application/json",
      });
    } finally {
      if (replay) {
        const cameras = await Promise.allSettled(
          [source, receiver].map(async (context) => {
            const page = context.pages()[0];
            return page?.evaluate(() => ({
              cameraRuns: Reflect.get(window, "crossdeckReplayCaptures"),
              visibility: document.visibilityState,
            }));
          }),
        );
        await testInfo.attach("photo-replay-camera-cadence", {
          body: JSON.stringify(cameras.map((result) => (result.status === "fulfilled" ? result.value : null))),
          contentType: "application/json",
        });
      }
      await Promise.all([source.close(), receiver.close(), lateReceiver?.close()]);
      try {
        if (desktopVideo) await testInfo.attach("desktop-gesture-recording", { path: await desktopVideo.path() });
      } finally {
        await removeCrossdeckRefitFixture(fixture);
      }
    }
  });
}

async function exerciseAmbiguousChartRelease(
  browser: Browser,
  baseURL: string | undefined,
  testInfo: TestInfo,
  resolution: "choose" | "expire" | "disconnect" | "cancel",
  options: {
    networkFailure?: "response-lost" | "request-lost";
    lab?: { screenshot: string; cleanupConfirmed: () => void; android?: BrowserContext };
  } = {},
) {
  if (!baseURL) throw new Error("Isolated browser URL is required");
  const { networkFailure, lab } = options;
  const fixture = await createCrossdeckRefitFixture();
  const { account, voyage } = fixture;
  const contexts: BrowserContext[] = [];
  let androidPage: Page | undefined;
  try {
    const source = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      reducedMotion: lab ? "no-preference" : "reduce",
    });
    contexts.push(source);
    if (lab)
      await source.addInitScript(() => {
        const pulses: number[][] = [];
        Object.defineProperty(window, "crossdeckHapticPulses", { value: pulses });
        Object.defineProperty(navigator, "vibrate", {
          value: (pattern: number | number[]) => {
            if (pattern !== 0) pulses.push(typeof pattern === "number" ? [pattern] : pattern);
            return true;
          },
        });
      });
    const receivers: { page: Page; sessionId: string }[] = [];
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 414, height: 896 },
      { width: 430, height: 932 },
    ]) {
      const useAndroid = receivers.length === 1 ? lab?.android : undefined;
      const context =
        useAndroid ?? (await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: "reduce" }));
      if (!useAndroid) contexts.push(context);
      const session = await createAccountSession(account.id, "Synthetic gesture receiver");
      await context.addCookies([{ name: "wayfarer_account", value: session.token, url: baseURL, sameSite: "Lax" }]);
      const page = await context.newPage();
      if (useAndroid) {
        androidPage = page;
        expect(await page.evaluate(() => navigator.userAgent)).toMatch(/Android/u);
      }
      await simulateCamera(page);
      receivers.push({ page, sessionId: session.id });
    }
    await Promise.all([simulateCamera(source), authenticateClosure(source, account, baseURL)]);
    const desktop = await source.newPage();
    await Promise.all(
      [desktop, ...receivers.map((receiver) => receiver.page)].map((page) => enableGestures(page, baseURL)),
    );
    await openClosureJournal(desktop, voyage.id, baseURL);

    for (const { page } of receivers) {
      await desktop.getByRole("button", { name: "Connect another device", exact: true }).click();
      const pair = desktop.getByRole("dialog", { name: "Bring your phone aboard" });
      await pair.getByText("Use a code instead", { exact: true }).click();
      const code = await pair.locator("code").innerText();
      await page.goto(baseURL + "/devices/pair#code=" + code);
      await page.getByRole("button", { name: "Join the Chronicle" }).click();
      await expect(page.getByRole("heading", { name: "Journal companion" })).toBeVisible();
      await expect(pair.getByRole("status")).toContainText(/(Phone|Tablet) connected/);
      await pair.getByRole("button", { name: "Continue the Chronicle" }).click();
      await setPose(page, "fist");
    }

    const deck = async () => {
      const row = await db.crossdeckDeck.findFirst({ where: { membership: { playthroughId: voyage.id } } });
      return row ? (JSON.parse(row.state) as DeckState) : undefined;
    };
    await openClosureMap(desktop);
    await setPose(desktop, "open");
    await expect(desktop.getByText("Ready to pick up this Chart.", { exact: true })).toBeVisible();
    const claimants = receivers.slice(0, 2);
    const offers = receivers.map(({ page }) =>
      page.waitForResponse(
        async (response) =>
          response.url().includes("/api/crossdeck/sync") &&
          response.request().method() === "GET" &&
          response.ok() &&
          Boolean((await response.json()).gesture?.id),
      ),
    );
    await setPose(desktop, "fist");
    await Promise.all(offers);
    const held = (await deck())?.gesture;
    if (!held) throw new Error("The source did not hold the Chart");
    if (lab)
      await expect
        .poll(() => desktop.evaluate(() => Reflect.get(window, "crossdeckHapticPulses") as number[][]))
        .toEqual([[15]]);
    const gestureId = held.id;
    await Promise.all(claimants.map(({ page }) => setPose(page, "open")));

    const screens = await Promise.all(
      receivers.map(({ page }) =>
        page
          .locator("[data-crossdeck-companion] > header")
          .getByText(/^Screen code [A-Z0-9]+$/u)
          .innerText({ timeout: 5_000 }),
      ),
    );
    expect(new Set(screens).size).toBe(3);
    await Promise.all(
      claimants.map(async ({ page }, index) => {
        await expect(
          page.locator("[data-crossdeck-companion] > header").getByText(screens[index], { exact: true }),
        ).toBeInViewport({ ratio: 1 });
        await testInfo.attach(`receiving-phone-${index + 1}-screen-code`, {
          body: await page.screenshot(),
          contentType: "image/png",
        });
      }),
    );
    const picker = desktop.getByRole("dialog", { name: "Send this view" });
    await expect(picker).toHaveAccessibleDescription(/More than one device saw the release.*read-only copy/);
    await expect(picker.getByRole("button", { name: "Close send options" })).toBeFocused();
    await expect(picker.getByRole("radio")).toHaveCount(2);
    await expect(picker.getByRole("radio", { name: new RegExp(screens[2], "u") })).toHaveCount(0);
    expect((await deck())?.gesture?.id).toBe(gestureId);
    const send = picker.getByRole("button", { name: "Send view", exact: true });
    await expect(send).toBeDisabled();
    expect((await deck())?.handoffs).toEqual([]);
    await testInfo.attach("ambiguous-release-choose-screen", {
      body: await desktop.screenshot(),
      contentType: "image/png",
    });

    const first = picker.getByRole("radio").first();
    const selection = picker.getByRole("radio", { name: new RegExp(`Phone.*${screens[1]}`, "u") });
    await expect(picker.getByRole("radio", { name: new RegExp(`Phone.*${screens[0]}`, "u") })).toBeVisible();
    await desktop.keyboard.press("Tab");
    await expect(first).toBeFocused();
    if ((await first.inputValue()) !== (await selection.inputValue())) await desktop.keyboard.press("ArrowDown");
    else await desktop.keyboard.press("Space");
    await expect(selection).toBeFocused();
    await expect(selection).toBeChecked();
    const targetId = await selection.inputValue();
    const target = await db.crossdeckSurfaceSession.findUniqueOrThrow({ where: { surfaceId: targetId } });
    const receiver = receivers[1];
    expect(target.accountSessionId).toBe(receiver.sessionId);
    if (resolution !== "choose") {
      await expect(send).toBeEnabled();
      if (resolution === "disconnect") {
        // Leave the other claimant's real page. Its pagehide heartbeat retires the held Chart.
        await claimants[0].page.goto("about:blank");
        await expect
          .poll(
            async () =>
              (await db.crossdeckSurfaceSession.findFirst({ where: { accountSessionId: claimants[0].sessionId } }))
                ?.lifecycle,
          )
          .toBe("DISCONNECTED");
      } else if (resolution === "cancel") {
        await desktop.keyboard.press("Escape");
      }

      await expect(picker).toBeHidden({ timeout: 15_000 });
      const closedAt = Date.now();
      await expect(desktop.getByRole("heading", { name: "Charts and locations", exact: true })).toBeVisible();
      // The isolated browser and service share a host clock.
      if (resolution === "expire") expect(closedAt).toBeGreaterThanOrEqual(Date.parse(held.expiresAt));
      else expect(closedAt).toBeLessThan(Date.parse(held.expiresAt));
      await expect(desktop.getByRole("button", { name: "Send to another screen", exact: true })).toBeFocused();
      if (resolution !== "cancel") {
        await expect(
          desktop.getByText("The Chart stayed here. Pick it up again or use the Send button."),
        ).toBeVisible();
      }
      await expect.poll(async () => Boolean((await deck())?.gesture)).toBe(false);
      expect((await deck())?.handoffs).toEqual([]);
      await expect(receiver.page.getByRole("heading", { name: "Journal companion" })).toBeVisible();
      await expect(receiver.page.getByRole("button", { name: /^Receive / })).toHaveCount(0);
      await testInfo.attach(`ambiguous-release-${resolution}-focus-restored`, {
        body: await desktop.screenshot(),
        contentType: "image/png",
      });
      if (resolution === "cancel") {
        await desktop.keyboard.press("Escape");
        await expect(desktop.getByRole("heading", { name: "Charts and locations", exact: true })).toBeHidden();
      }
      return;
    }
    const attemptedIds: string[] = [];
    if (networkFailure) {
      await source.route("**/api/crossdeck/sync?**", async (route) => {
        const request = route.request();
        if (request.method() !== "POST" || request.postDataJSON()?.payload?.action !== "gesture-send")
          return route.continue();
        attemptedIds.push(request.postDataJSON().messageId);
        if (attemptedIds.length !== 1) return route.continue();
        if (networkFailure === "response-lost") {
          const saved = await route.fetch();
          expect(saved.ok()).toBe(true);
        }
        return route.abort("connectionreset");
      });
    }
    await desktop.keyboard.press("Tab");
    await expect(send).toBeFocused();
    await desktop.keyboard.press("Enter");
    await expect(picker).toBeHidden();
    await expect(desktop.getByRole("button", { name: "Send to another screen", exact: true })).toBeFocused();
    if (networkFailure) {
      await expect(desktop.getByText("Releasing the Chart to your other device…", { exact: true })).toBeHidden();
      expect(attemptedIds).toHaveLength(networkFailure === "response-lost" ? 1 : 2);
      expect(new Set(attemptedIds).size).toBe(1);
    }
    await receiver.page.getByRole("button", { name: /^Receive / }).click();
    await expect
      .poll(async () => (await deck())?.handoffs)
      .toMatchObject([
        {
          id: gestureId,
          targetId,
          mode: "SEND_VIEW",
          object: { objectId: voyage.activeId, version: voyage.versionId },
          state: "ACKNOWLEDGED",
        },
      ]);
    const [receipt] = (await deck())!.handoffs;
    const attribution = desktop.getByText(new RegExp(`^Requested for Phone.*${screens[1]}`, "u"));
    await expect(attribution).toBeInViewport({ ratio: 1 });
    await expect(attribution.locator("time")).toHaveAttribute("datetime", receipt.requestedAt);
    await testInfo.attach("pinned-chart-receipt-identifies-the-selected-phone", {
      body: await desktop.screenshot(lab && !androidPage ? { path: lab.screenshot } : {}),
      contentType: "image/png",
    });
    if (lab && androidPage) {
      await expect(androidPage.getByText(/^Read-only companion view\./u)).toBeVisible();
      await testInfo.attach("android-receiver-read-only-chart", {
        body: await androidPage.screenshot({ path: lab.screenshot }),
        contentType: "image/png",
      });
    }
  } finally {
    try {
      await Promise.all([...contexts.map((context) => context.close()), androidPage?.close()]);
      await lab?.android?.clearCookies({ name: "wayfarer_account", domain: "127.0.0.1" });
    } finally {
      await removeCrossdeckRefitFixture(fixture);
    }
    lab?.cleanupConfirmed();
  }
}

test("two release claims require one explicit read-only destination", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "choose"));

test("two release claims recover a saved offer after its response is lost", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "choose", { networkFailure: "response-lost" }));

test("two release claims retry the same offer if the request never arrives", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "choose", { networkFailure: "request-lost" }));

test("two release claims expire with no offer and restore keyboard focus", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "expire"));

test("two release claims end when either claimant disconnects", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "disconnect"));

test("two release claims can be cancelled from the keyboard", ({ browser, baseURL }, testInfo) =>
  exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "cancel"));

async function runRegisteredAirHandoff(
  tier: "D1" | "D2",
  browser: Browser,
  baseURL: string | undefined,
  testInfo: TestInfo,
) {
  const screenshot = testInfo.outputPath("chart-receipt.png");
  let browserCleanupConfirmed = false;
  let androidCleanupConfirmed = tier === "D1";
  let unavailable: string | null = null;
  let executionError: unknown;
  const packs = createCrossdeckPhase3Packs(tier, {
    async execute({ signal }) {
      signal.throwIfAborted();
      try {
        const execute = async (android?: BrowserContext) =>
          exerciseAmbiguousChartRelease(browser, baseURL, testInfo, "choose", {
            lab: {
              screenshot,
              android,
              cleanupConfirmed: () => {
                browserCleanupConfirmed = true;
              },
            },
          });
        if (tier === "D2") {
          unavailable = await onOwnedCrossdeckAndroid(baseURL, execute);
          androidCleanupConfirmed = true;
          if (unavailable) {
            browserCleanupConfirmed = true;
            return {
              assertions: [{ id: "crossdeck.phase2.continuity", state: "UNSUPPORTED", reason: unavailable }],
              unsupportedCapabilities: ["android-emulator"],
              artifacts: [],
            };
          }
        } else await execute();
        signal.throwIfAborted();
        return {
          assertions: [
            { id: "crossdeck.phase2.continuity", state: "PASS" },
            {
              id:
                tier === "D2"
                  ? "crossdeck.air-handoff.android-receiver"
                  : "crossdeck.air-handoff.explicit-browser-receiver",
              state: "PASS",
            },
            { id: "crossdeck.air-handoff.browser-haptic-request", state: "PASS" },
          ],
          unsupportedCapabilities: [],
          artifacts: [
            {
              path: screenshot,
              sha256: createHash("sha256")
                .update(await readFile(screenshot))
                .digest("hex"),
              kind: "SCREENSHOT",
            },
          ],
        };
      } catch (cause) {
        executionError = cause;
        throw cause;
      }
    },
    async cleanup() {
      const ownedResources = unavailable
        ? []
        : [
            "paired-browser-contexts",
            "synthetic-account-and-voyage",
            ...(tier === "D2" ? ["android-cdp-and-app-tunnel"] : []),
          ];
      const cleanupConfirmed = browserCleanupConfirmed && androidCleanupConfirmed;
      return {
        result: cleanupConfirmed ? "PASS" : "FAIL",
        ownedResources,
        remainingResources: cleanupConfirmed ? [] : ownedResources,
      };
    },
  });
  const receipt = await runDeviceLabScenario(packs, crossdeckAirHandoffScenario, {
    source: await deviceLabSourceIdentity([
      "tests/e2e/crossdeck-chart-gesture.spec.ts",
      "tests/e2e/fixtures/crossdeck-refit.ts",
      "tests/e2e/fixtures/landfall-closure.ts",
      "tests/e2e/fixtures/crossdeck-android-lab.ts",
    ]),
    baseSha: loadDeviceLabRegistry().repositoryBaseline,
    tier,
    profile: tier === "D2" ? "android-emulator" : "chromium-mobile",
    hostOs: process.platform,
    runtimeVersion: process.version,
    capabilitySnapshot: ["surface.handoff", "perception.visual-evidence", "device.haptics"],
  });
  const path = testInfo.outputPath(`crossdeck.air-handoff-${tier}.json`);
  await writeFile(path, JSON.stringify(receipt, null, 2));
  await testInfo.attach(`Crossdeck Air Handoff ${tier} receipt`, { path, contentType: "application/json" });
  if (receipt.passFailDisposition === "UNSUPPORTED") {
    expect(tier).toBe("D2");
    expect(receipt.evidenceClass).toBe("UNSUPPORTED_IN_CURRENT_LAB");
    test.skip(true, unavailable ?? "The Android emulator is unavailable.");
  }
  expect(
    receipt.passFailDisposition,
    executionError instanceof Error ? executionError.stack : JSON.stringify(receipt),
  ).toBe("PASS");
  expect(receipt.evidenceClass).toBe(tier === "D2" ? "EMULATOR_PROVEN" : "BROWSER_EMULATION_PROVEN");
}

test("runs the registered Air Handoff in Device Lab D1", async ({ browser, browserName, baseURL }, testInfo) => {
  test.skip(browserName !== "chromium", "Device Lab D1 uses the Chromium mobile browser profile");
  await runRegisteredAirHandoff("D1", browser, baseURL, testInfo);
});

test("runs the registered Air Handoff in Device Lab D2", async ({ browser, browserName, baseURL }, testInfo) => {
  test.skip(
    browserName !== "chromium" || process.env.CROSSDECK_RUN_D2 !== "1",
    "Requires an opt-in Android emulator check",
  );
  await runRegisteredAirHandoff("D2", browser, baseURL, testInfo);
});

test("two simultaneous Chart pickups retire both attempts and explain the conflict", async ({
  browser,
  baseURL,
}, testInfo) => {
  if (!baseURL) throw new Error("An isolated origin is required");
  const fixture = await createCrossdeckRefitFixture();
  const { account, voyage } = fixture;
  const secondSession = await createAccountSession(account.id, "Synthetic second Chart sender");
  const source = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  const other = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  try {
    await Promise.all([simulateCamera(source), simulateCamera(other), authenticateClosure(source, account, baseURL)]);
    await other.addCookies([{ name: "wayfarer_account", value: secondSession.token, url: baseURL, sameSite: "Lax" }]);
    const first = await source.newPage();
    const second = await other.newPage();
    await Promise.all([enableGestures(first, baseURL), enableGestures(second, baseURL)]);
    await openClosureJournal(first, voyage.id, baseURL);
    await first.getByRole("button", { name: "Connect another device", exact: true }).click();
    const pair = first.getByRole("dialog", { name: "Bring your phone aboard" });
    await pair.getByText("Use a code instead", { exact: true }).click();
    await second.goto(baseURL + "/devices/pair#code=" + (await pair.locator("code").innerText()));
    await second.getByRole("button", { name: "Join the Chronicle" }).click();
    await expect(second.getByRole("heading", { name: "Journal companion" })).toBeVisible();
    await pair.getByRole("button", { name: "Continue the Chronicle" }).click();
    await openClosureJournal(second, voyage.id, baseURL);
    await Promise.all([openClosureMap(first), openClosureMap(second)]);

    const secondPickedUp = Promise.withResolvers<void>();
    const firstArmed = Promise.withResolvers<SyncSnapshot>();
    const isPickup = (request: import("@playwright/test").Request) =>
      request.method() === "POST" && request.postDataJSON()?.payload?.action === "gesture-arm";
    await source.route("**/api/crossdeck/sync?**", async (route) => {
      if (!isPickup(route.request())) return route.continue();
      await secondPickedUp.promise;
      const result = await route.fetch();
      expect(result.ok()).toBe(true);
      const armed: SyncSnapshot = await result.json();
      expect(armed.gesture?.id).toBeTruthy();
      // Let the sender observe cancellation before delivering its older success response.
      const retired = first.waitForResponse(async (response) => {
        if (!response.url().includes("/api/crossdeck/sync") || response.request().method() !== "GET" || !response.ok())
          return false;
        const next: SyncSnapshot = await response.json();
        return next.revision > armed.revision && !next.gesture;
      });
      firstArmed.resolve(armed);
      await retired;
      await route.fulfill({ response: result });
    });
    await other.route("**/api/crossdeck/sync?**", async (route) => {
      if (!isPickup(route.request())) return route.continue();
      secondPickedUp.resolve();
      await firstArmed.promise;
      await route.continue();
    });

    await Promise.all([setPose(first, "open"), setPose(second, "open")]);
    for (const page of [first, second])
      await expect(page.getByText("Ready to pick up this Chart.", { exact: true })).toBeVisible();
    const rejected = second.waitForResponse(
      (response) => response.url().includes("/api/crossdeck/sync") && isPickup(response.request()),
    );
    await Promise.all([setPose(first, "fist"), setPose(second, "fist")]);
    expect((await rejected).status()).toBe(409);
    const firstCue = first.getByText("The Chart stayed here. Pick it up again or use the Send button.", {
      exact: true,
    });
    const secondCue = second.getByText(
      "The Chart stayed put. Two screens tried to pick it up. Pick it up again on one screen or use Send.",
      { exact: true },
    );
    await Promise.all([expect(firstCue).toBeInViewport({ ratio: 1 }), expect(secondCue).toBeInViewport({ ratio: 1 })]);

    const row = await db.crossdeckDeck.findFirstOrThrow({ where: { membership: { playthroughId: voyage.id } } });
    const deck: DeckState = JSON.parse(row.state);
    expect(deck.gesture).toBeUndefined();
    expect(deck.handoffs).toEqual([]);
    for (const [index, page] of [first, second].entries()) {
      await expect(page.getByText(/Chart in hand\./u)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Send to another screen", exact: true })).toBeVisible();
      await testInfo.attach(`competing-pickup-screen-${index + 1}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
    await second.getByRole("button", { name: "Send to another screen", exact: true }).click();
    const picker = second.getByRole("dialog", { name: "Send this view" });
    const destination = picker.getByRole("radio", { name: /^Other computer/u });
    await expect(destination).toBeChecked();
    expect(await destination.inputValue()).toBe((await firstArmed.promise).surfaceId);
    await testInfo.attach("competing-pickup-send-fallback", {
      body: await second.screenshot(),
      contentType: "image/png",
    });
  } finally {
    await Promise.all([source.close(), other.close()]);
    await removeCrossdeckRefitFixture(fixture);
  }
});

test("manual Chart delivery keeps its receipt with gestures off", async ({ browser, baseURL }, testInfo) => {
  if (!baseURL) throw new Error("An isolated origin is required");
  const fixture = await createCrossdeckRefitFixture();
  const { account, voyage } = fixture;
  const secondSession = await createAccountSession(account.id, "Synthetic manual Chart receiver");
  const source = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  const receiver = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await authenticateClosure(source, account, baseURL);
    await receiver.addCookies([
      { name: "wayfarer_account", value: secondSession.token, url: baseURL, sameSite: "Lax" },
    ]);
    const desktop = await source.newPage();
    const phone = await receiver.newPage();
    await openClosureJournal(desktop, voyage.id, baseURL);
    await desktop.getByRole("button", { name: "Connect another device", exact: true }).press("Enter");
    const pair = desktop.getByRole("dialog", { name: "Bring your phone aboard" });
    await pair.getByText("Use a code instead", { exact: true }).click();
    await phone.goto(baseURL + "/devices/pair#code=" + (await pair.locator("code").innerText()));
    await phone.getByRole("button", { name: "Join the Chronicle", exact: true }).tap();
    await expect(phone.getByRole("heading", { name: "Journal companion" })).toBeVisible();
    await expect(pair.getByRole("status")).toContainText("Phone connected");
    await pair.getByRole("button", { name: "Continue the Chronicle" }).press("Enter");

    await openClosureMap(desktop);
    await desktop.getByRole("button", { name: "Close journal tool drawer" }).press("Enter");
    const sendTrigger = desktop.getByRole("button", { name: "Send to Phone", exact: true });
    await sendTrigger.press("Enter");
    const picker = desktop.getByRole("dialog", { name: "Send this view", exact: true });
    const destination = picker.getByRole("radio", { name: /^Phone/u });
    await expect(destination).toBeChecked();
    const targetId = await destination.inputValue();
    await picker.getByText("More ways to open", { exact: true }).press("Enter");
    await picker.getByRole("combobox", { name: "Transfer mode" }).selectOption("SEND_VIEW");
    await picker.getByRole("button", { name: "Send view", exact: true }).press("Enter");
    await expect(picker).toBeHidden();
    await expect(sendTrigger).toBeFocused();

    const receive = phone.getByRole("button", { name: /^Receive /u });
    await expect(receive).toBeVisible();
    await receive.tap();
    await expect(phone.getByText(/^Read-only companion view\./u)).toBeVisible();
    const deck = async () => {
      const row = await db.crossdeckDeck.findFirstOrThrow({ where: { membership: { playthroughId: voyage.id } } });
      return JSON.parse(row.state) as DeckState;
    };
    await expect
      .poll(async () => (await deck()).handoffs)
      .toMatchObject([
        {
          targetId,
          object: { objectId: voyage.activeId, version: voyage.versionId },
          mode: "SEND_VIEW",
          state: "ACKNOWLEDGED",
        },
      ]);
    const [handoff] = (await deck()).handoffs;
    const receiverSurface = await db.crossdeckSurfaceSession.findUniqueOrThrow({ where: { surfaceId: targetId } });
    expect(receiverSurface.accountSessionId).toBe(secondSession.id);
    await expect(desktop.getByText(/is open on your other device/u)).toBeVisible();
    await expect(desktop.getByText(/^Requested for Phone/u).locator("time")).toHaveAttribute(
      "datetime",
      handoff.requestedAt,
    );
    await testInfo.attach("manual-chart-delivery-receipt", {
      body: await desktop.screenshot(),
      contentType: "image/png",
    });
    await testInfo.attach("manual-chart-read-only-phone", { body: await phone.screenshot(), contentType: "image/png" });
  } finally {
    await Promise.all([source.close(), receiver.close()]);
    await removeCrossdeckRefitFixture(fixture);
  }
});
