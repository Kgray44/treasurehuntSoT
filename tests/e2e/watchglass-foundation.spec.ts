import { randomUUID } from "node:crypto";
import path from "node:path";
import { hash } from "bcryptjs";
import { expect, test } from "@playwright/test";
import { db } from "../../src/lib/db";
import { seedVisionFixture } from "../../src/watchglass/fixtures";
import { appendFixtureCorrection, appendWatchglassVersion, recordFixtureAttempt } from "../../src/watchglass/service";
import { ensureGenericSoundingLineIsolation } from "./fixtures/sounding-line-isolation";

const password = "Synthetic-Watchglass-2026!";
function requireTaskDatabase() {
  if (process.env.SOUNDING_LINE_SUITE_PROFILE === "generic") return ensureGenericSoundingLineIsolation();
  const url = process.env.DATABASE_URL ?? "";
  const file = url.startsWith("file:") ? url.slice("file:".length) : "";
  if (
    process.env.WATCHGLASS_FOUNDATION_ENABLED !== "true" ||
    path.resolve(file) !== path.resolve(".task-runtime/watchglass.sqlite")
  )
    throw new Error("WATCHGLASS_OWNED_DATABASE_REQUIRED");
}

async function createPersona(label: string, roles: string[]) {
  const suffix = randomUUID().slice(0, 8);
  const email = `watchglass-${label}-${suffix}@example.test`;
  const now = new Date();
  const account = await db.userAccount.create({
    data: {
      status: "ACTIVE",
      claimedAt: now,
      ordinaryWorkspaceEntryAt: now,
      emails: {
        create: { normalizedEmail: email, displayEmail: email, verificationState: "VERIFIED", verifiedAt: now },
      },
      credential: { create: { passwordHash: await hash(password, 10) } },
      profile: { create: { displayName: `Watchglass synthetic ${label} ${suffix}` } },
      roles: { create: roles.map((role) => ({ role, scopeType: "GLOBAL" })) },
    },
    include: { roles: true },
  });
  return { email, accountId: account.id, roles: account.roles, creatorWorkspace: roles.includes("CREATOR") };
}

test("owned synthetic evidence appears through Studio and operators see only readiness", async ({
  page,
  browser,
}, testInfo) => {
  requireTaskDatabase();
  const owner = await createPersona("owner", ["CREATOR", "ADMINISTRATOR"]);
  const foreign = await createPersona("foreign", ["CREATOR"]);
  const chronicle = await db.chronicle.create({
    data: {
      slug: `watchglass-synthetic-${randomUUID()}`,
      title: "Synthetic Watchglass Chronicle",
      creatorId: owner.accountId,
      creatorAccountId: owner.accountId,
    },
  });
  const draft = await db.taleDraft.create({
    data: {
      taleId: chronicle.id,
      createdBy: owner.accountId,
      createdByAccountId: owner.accountId,
      chapters: {
        create: {
          title: "Synthetic Chapter",
          orderIndex: 0,
          blocks: { create: { title: "Visual landmark", blockType: "arrivalCheck", orderIndex: 0 } },
        },
      },
    },
    include: { chapters: { include: { blocks: true } } },
  });
  const binding = await seedVisionFixture(
    owner,
    {
      waypointId: `watchglass-fixture-${randomUUID()}`,
      chronicleId: chronicle.id,
      checkpointId: draft.chapters[0].blocks[0].id,
    },
    new Date(),
  );
  const fixtureRow = await db.watchglassBinding.findUniqueOrThrow({
    where: { id: binding },
    select: { package: { select: { version: { select: { waypointId: true, definition: true } } } } },
  });
  const { waypointId, definition } = fixtureRow.package.version;
  await expect(appendWatchglassVersion(foreign, waypointId, 1, definition)).rejects.toThrow(
    "WATCHGLASS_WAYPOINT_UNAVAILABLE",
  );
  const v2 = await appendWatchglassVersion(owner, waypointId, 1, definition);
  expect(v2.version).toBe(2);
  await expect(appendWatchglassVersion(owner, waypointId, 1, definition)).resolves.toEqual(v2);
  const events = await db.taleSessionEvent.count({ where: { session: { taleId: chronicle.id } } });
  const receipt = await recordFixtureAttempt(
    owner,
    binding,
    {
      schemaVersion: 1,
      outcome: "CONFIRMED",
      gates: [{ id: "fixture", kind: "REQUIRED", state: "PASS" }],
    },
    new Date(),
  );
  expect(receipt).toMatchObject({ progressionEligibility: false, source: "FIXTURE", outcome: "CONFIRMED" });
  const correction = await appendFixtureCorrection(
    owner,
    receipt.id,
    { schemaVersion: 1, outcome: "AMBIGUOUS", gates: [] },
    new Date(),
  );
  const original = await db.watchglassReceipt.findUniqueOrThrow({ where: { id: receipt.id } });
  const appended = await db.watchglassReceipt.findUniqueOrThrow({ where: { id: correction.id } });
  expect(original.outcome).toBe("CONFIRMED");
  expect(appended).toMatchObject({ correctionOfReceiptId: receipt.id, sequence: 2, outcome: "AMBIGUOUS" });
  expect(await db.taleSessionEvent.count({ where: { session: { taleId: chronicle.id } } })).toBe(events);
  await expect(recordFixtureAttempt(foreign, binding, {}, new Date())).rejects.toThrow(
    "WATCHGLASS_BINDING_NOT_AVAILABLE",
  );

  const signIn = async (target: typeof page, email: string) => {
    const hydrated = target.waitForResponse((response) => response.url().endsWith("/api/auth/providers"), {
      timeout: 60_000,
    });
    await target.goto("/sign-in?returnTo=/studio/library");
    await hydrated;
    const identifier = target.getByRole("textbox", { name: "Email or Player name" });
    await identifier.fill(email);
    await expect(identifier).toHaveValue(email);
    await target.getByLabel("Password", { exact: true }).fill(password);
    await expect(identifier).toHaveValue(email);
    await target.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(target.getByRole("link", { name: "Vision Waypoints", exact: true })).toBeVisible({ timeout: 60_000 });
  };
  await signIn(page, owner.email);
  await page.getByRole("link", { name: "Vision Waypoints", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Synthetic harbor approach" })).toBeVisible();
  await page.getByRole("link", { name: /Synthetic Watchglass Chronicle/ }).click();
  await expect(page.getByText("Package identity", { exact: true })).toBeVisible();
  await expect(page.getByText("Captain review", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("studio-populated.png"), fullPage: true });
  await page.getByRole("link", { name: "Back to Studio Library" }).click();
  await expect(page.getByRole("link", { name: "Vision Waypoints", exact: true })).toBeVisible();

  await page.goto("/admin/providers");
  await page.getByRole("link", { name: "Watchglass registry", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Watchglass registry" })).toBeVisible();
  await expect(page.getByText("Foundation ready", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic harbor approach", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("admiralty-registry.png"), fullPage: true });
  await page.getByRole("link", { name: "Back to Providers" }).click();
  await expect(page.getByRole("link", { name: "Watchglass registry", exact: true })).toBeVisible();

  const foreignContext = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    viewport: page.viewportSize() ?? undefined,
  });
  try {
    const visitor = await foreignContext.newPage();
    await signIn(visitor, foreign.email);
    await visitor.getByRole("link", { name: "Vision Waypoints", exact: true }).click();
    await expect(visitor.getByText("No Vision Waypoints are available in your workspace.")).toBeVisible();
    await visitor.goto(`/studio/vision-waypoints?binding=${binding}&chronicle=${chronicle.id}`);
    await expect(visitor.getByText("This binding is unavailable.", { exact: true })).toBeVisible();
    await expect(visitor.getByText("Package identity", { exact: true })).toHaveCount(0);
    await visitor.screenshot({ path: testInfo.outputPath("studio-foreign.png"), fullPage: true });
    await visitor.goto("/admin/providers/watchglass");
    await expect(visitor.getByRole("heading", { name: "Watchglass registry" })).toHaveCount(0);
  } finally {
    await foreignContext.close();
  }
});
