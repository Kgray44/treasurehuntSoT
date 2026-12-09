// @sounding-line-registration owner=project-sextant suite=browser.sextant contracts=sextant.phase4.native-context
import { test, expect } from "@playwright/test";
import { hash } from "bcryptjs";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "../../src/lib/db";
import { labTool } from "../../scripts/device-lab/host";
import { deviceLabSourceIdentity } from "../../scripts/device-lab/source";
import { closureAccount, closureVoyage } from "./fixtures/landfall-closure";
import { ensureGenericSoundingLineIsolation } from "./fixtures/sounding-line-isolation";
import { deviceLabAppleLifecycleTraceSchema } from "../../src/landfall/device-lab/startup-diagnostics";

test.describe.configure({ mode: "serial", timeout: 900000 });
test.use({ trace: "off", video: "off", screenshot: "off" });
test.skip(process.env.SEXTANT_NATIVE_APPLE_PRODUCT !== "1", "Requires the owned hosted Apple product runtime.");
test.afterAll(() => db.$disconnect());

test("actual iOS Devices: ordinary sign-in, native refusal, large text, rotation and background fallback", async ({
  baseURL,
}, info) => {
  if (
    process.platform !== "darwin" ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    process.env.SOUNDING_LINE_SUITE_PROFILE !== "generic"
  )
    throw new Error("SEXTANT_OWNED_HOSTED_APPLE_PRODUCT_REQUIRED");
  ensureGenericSoundingLineIsolation();
  const origin = new URL(baseURL!);
  if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port)
    throw new Error("SEXTANT_OWNED_PRODUCT_ORIGIN_REQUIRED");
  const root = process.cwd();
  const app = JSON.parse(await readFile("artifacts/landfall-device-lab/apple-app.json", "utf8")) as {
    app: string;
    runtime: string;
    deviceType: string;
    profile: string;
  };
  const appPath = await realpath(app.app);
  const buildRoot = await realpath(path.join(root, "artifacts", "landfall-device-lab", "apple-build"));
  if (
    !appPath.startsWith(buildRoot + path.sep) ||
    path.basename(appPath) !== "LandfallCompanion.app" ||
    app.profile !== "primary-phone" ||
    !/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-[0-9-]+$/.test(app.runtime) ||
    !/^com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-[A-Za-z0-9-]+$/.test(app.deviceType)
  )
    throw new Error("SEXTANT_OWNED_APPLE_BUILD_REQUIRED");
  const source = await deviceLabSourceIdentity([
    "scripts/landfall/device-lab/configured-browser.ts",
    "scripts/sounding-line/browser-authority.mjs",
    "scripts/sounding-line/owned-process-macos.py",
    "scripts/sounding-line/owned-process.mjs",
    "tests/e2e/fixtures/landfall-closure.ts",
    "tests/e2e/sextant-native-apple-devices.spec.ts",
  ]);
  const account = await closureAccount("Synthetic Apple navigator");
  const email = await db.accountEmail.findFirstOrThrow({ where: { accountId: account.id } });
  const password = `Owned-${randomUUID()}-Aa7!`;
  await db.accountCredential.create({ data: { accountId: account.id, passwordHash: await hash(password, 4) } });
  await db.accountRoleAssignment.create({ data: { accountId: account.id, role: "PLAYER" } });
  const voyage = await closureVoyage(account, account);
  const before = await db.taleSessionEvent.count();
  const evidence = info.outputPath("native-apple-product");
  await mkdir(evidence, { recursive: true });
  let device: string | null = null;
  let result = "FAIL";
  let stage = "CREATE_SIMULATOR";
  let exactVoyageAndAccountBound = false;
  let summary: { result: string; passedTests: number; failedTests: number; skippedTests: number } | null = null;
  let nativeFailureCodes: string[] = [];
  try {
    device = (
      await labTool("xcrun", ["simctl", "create", `sextant-product-${randomUUID()}`, app.deviceType, app.runtime])
    ).trim();
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(device)) {
      device = null;
      throw new Error("SEXTANT_OWNED_SIMULATOR_ID_REQUIRED");
    }
    stage = "BOOT_SIMULATOR";
    await labTool("xcrun", ["simctl", "boot", device]);
    await labTool("xcrun", ["simctl", "bootstatus", device, "-b"], 420000);
    stage = "INSTALL_SIMULATOR_APP";
    await labTool("xcrun", ["simctl", "install", device, appPath], 120000);
    await labTool("xcrun", ["simctl", "ui", device, "content_size", "accessibility-extra-extra-extra-large"]);
    const textSize = (await labTool("xcrun", ["simctl", "ui", device, "content_size"])).trim();
    expect(textSize.toLowerCase().replaceAll("-", "")).toBe("accessibilityextraextraextralarge");
    await writeFile(
      path.join(evidence, "environment.json"),
      JSON.stringify(
        {
          source,
          profile: app.profile,
          runtime: app.runtime,
          deviceType: app.deviceType,
          contentSize: textSize,
          xcode: (await labTool("xcodebuild", ["-version"])).trim(),
          fidelity: "ACTUAL_IOS_SIMULATOR_PRODUCT_WEBVIEW_NO_INJECTED_BRIDGE",
          physicalHardwareProven: false,
        },
        null,
        2,
      ),
    );
    const bundle = path.join(evidence, "ProductDevices.xcresult");
    stage = "XCTEST_PRODUCT_UI";
    let xctestFailed = false;
    try {
      await labTool(
        "xcodebuild",
        [
          "-quiet",
          "-project",
          path.join(root, "native", "ios", "LandfallCompanion.xcodeproj"),
          "-scheme",
          "LandfallCompanion",
          "-destination",
          `platform=iOS Simulator,id=${device}`,
          "-derivedDataPath",
          path.join(buildRoot, "DerivedData"),
          "-resultBundlePath",
          bundle,
          "-only-testing:LandfallCompanionUiTests/NativeLifecycleTests/testOwnedProductDevices",
          "CODE_SIGNING_ALLOWED=YES",
          "CODE_SIGN_IDENTITY=-",
          `SEXTANT_PRODUCT_ORIGIN=${origin.origin}`,
          `SEXTANT_PRODUCT_LOGIN=${email.normalizedEmail}`,
          `SEXTANT_PRODUCT_PASSWORD=${password}`,
          "test-without-building",
        ],
        600000,
      );
    } catch {
      // execFile errors include the synthetic login and password arguments.
      // The result bundle is the diagnostic source for the failed XCTest.
      xctestFailed = true;
    } finally {
      // Keep actual failures/screenshots too. No raw private account is used.
      const raw = await labTool("xcrun", ["xcresulttool", "get", "test-results", "summary", "--path", bundle]);
      await writeFile(path.join(evidence, "test-summary.json"), raw);
      summary = JSON.parse(raw);
      nativeFailureCodes = [...new Set(raw.match(/\bSEXTANT_[A-Z][A-Z0-9_]{2,80}\b/gu) ?? [])].slice(0, 16);
      await labTool("xcrun", [
        "xcresulttool",
        "export",
        "attachments",
        "--path",
        bundle,
        "--output-path",
        path.join(evidence, "attachments"),
      ]);
    }
    if (xctestFailed)
      throw new Error(`SEXTANT_PRODUCT_XCTEST_FAILED:${nativeFailureCodes.join(",") || "UNCLASSIFIED"}`);
    expect(summary).toMatchObject({ result: "Passed", passedTests: 1, failedTests: 0, skippedTests: 0 });
    stage = "VERIFY_EXACT_VOYAGE_DEVICE_BINDING";
    const registered = await db.crossdeckSurfaceSession.findMany({
      where: { accountSession: { accountId: account.id } },
      select: {
        revokedAt: true,
        membership: { select: { playthroughId: true, playerProfileId: true } },
      },
      take: 2,
    });
    expect(registered).toEqual([
      { revokedAt: null, membership: { playthroughId: voyage.id, playerProfileId: account.profileId } },
    ]);
    exactVoyageAndAccountBound = true;
    stage = "VERIFY_PROGRESSION";
    expect(await db.taleSessionEvent.count()).toBe(before);
    result = "PASS";
  } finally {
    const cleanup: { result: string; remainingResources: string[] } = { result: "PASS", remainingResources: [] };
    if (device) {
      // Collect before removing the owned guest, including failed ordinary navigation.
      let trace: ReturnType<typeof deviceLabAppleLifecycleTraceSchema.parse> | null = null;
      let unavailableReason: string | null = "APP_CONTAINER_LOOKUP_FAILED";
      let stage = "CONTAINER";
      try {
        const container = (
          await labTool("xcrun", ["simctl", "get_app_container", device, "com.voyagewright.landfall", "data"], 30000)
        ).trim();
        if (!path.isAbsolute(container) || container.includes("\n")) throw new Error("OWNED_APP_CONTAINER_REQUIRED");
        stage = "READ";
        const raw = await readFile(
          path.join(container, "Library", "Application Support", "landfall-lifecycle-trace.json"),
          "utf8",
        );
        stage = "VALIDATE";
        if (raw.length > 32768) throw new Error("OWNED_LIFECYCLE_TRACE_TOO_LARGE");
        trace = deviceLabAppleLifecycleTraceSchema.parse(JSON.parse(raw));
        unavailableReason = null;
      } catch (error) {
        unavailableReason =
          stage === "CONTAINER"
            ? "APP_CONTAINER_LOOKUP_FAILED"
            : stage === "VALIDATE"
              ? "INVALID_DIAGNOSTICS"
              : (error as { code?: unknown })?.code === "ENOENT"
                ? "FILE_ABSENT"
                : "FILE_READ_FAILED";
      }
      await writeFile(
        path.join(evidence, "native-apple-lifecycle-trace.json"),
        JSON.stringify({ version: 1, state: trace ? "OBSERVED" : "UNAVAILABLE", trace, unavailableReason }, null, 2),
      );
      await labTool("xcrun", ["simctl", "shutdown", device]).catch(() => undefined);
      await labTool("xcrun", ["simctl", "delete", device]).catch(() => cleanup.remainingResources.push(device!));
      const inventory = JSON.parse(await labTool("xcrun", ["simctl", "list", "devices", "--json"]));
      const remaining = Object.values(inventory.devices as Record<string, { udid: string }[]>)
        .flat()
        .some((entry) => entry.udid === device);
      if (remaining && !cleanup.remainingResources.includes(device)) cleanup.remainingResources.push(device);
    }
    const canonicalProgressionDelta = (await db.taleSessionEvent.count()) - before;
    // The host discards the entire owned SQLite fixture after Playwright has
    // closed its connections. Row deletion here would depend on application
    // cascades and can hide the original UI or simulator failure.
    let nativeTestSummary = null;
    if (summary)
      nativeTestSummary = {
        result: summary.result,
        passedTests: summary.passedTests,
        failedTests: summary.failedTests,
        skippedTests: summary.skippedTests,
      };
    const receipt = {
      version: 1,
      source,
      scenarioId: "sextant.native-apple-product-devices",
      tier: "D3",
      result,
      failedStage: result === "PASS" ? null : stage,
      nativeBridge: "ACTUAL_IOS_WKWEBVIEW",
      injectedBridge: false,
      nativeTestSummary,
      nativeFailureCodes,
      exactVoyageAndAccountBound,
      canonicalProgressionDelta,
      cleanup,
      limitations: [
        "Simulator sensor/radio/haptic hardware is not physical proof.",
        "The isolated debug loopback origin is not deployed HTTPS qualification.",
      ],
    };
    await writeFile(path.join(evidence, "receipt.json"), JSON.stringify(receipt, null, 2));
    await writeFile(
      path.join(root, "artifacts/landfall-device-lab/apple-devices-scenario.json"),
      JSON.stringify(receipt, null, 2),
    );
    if (result === "PASS") expect(cleanup.result).toBe("PASS");
  }
});
