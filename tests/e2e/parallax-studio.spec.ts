import {
  currentStudioStatus,
  openCurrentScenePublication,
  saveCurrentWorkingDraft,
} from "./fixtures/parallax-current-library";
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { db } from "../../src/lib/db";
import { closureAccount, authenticateClosure } from "./fixtures/landfall-closure";
import { ensureGenericSoundingLineIsolation } from "./fixtures/sounding-line-isolation";
import { activateWorkspaceCapability } from "../../src/homeport/workspace-capabilities";
import { createStudioTale, getStudioTale, saveStudioDraft } from "../../src/chronicle/studio-service";
import { validateSpatialMoment } from "../../src/parallax/publication";
import { createSpatialDraft } from "../../src/parallax/authoring";
import { createRoomEnvironment } from "../../src/parallax/environment-authoring";
import { createEnvironmentDraft } from "../../src/parallax/library-lifecycle-contracts";
import { releaseEnvironmentVersion, saveEnvironmentDraft } from "../../src/parallax/library-lifecycle-service";
import {
  environmentReleaseReference,
  resolvePinnedEnvironment,
} from "../../src/parallax/environment-version-resolution";
import { saveSpatialDraftInTransaction } from "../../src/parallax/library-service";
import { updateSceneEnvironmentVersion } from "../../src/parallax/scene-environment-authoring";
import { simulationEnvironments } from "../../src/parallax/studio-validation";
import { getBlockDefinition } from "../../src/chronicle/block-registry";
test.describe.configure({ mode: "serial", timeout: 300000 });
test.use({ actionTimeout: 30000, video: "on" });
test.afterAll(() => db.$disconnect());
test("Creator builds, versions, attaches, publishes and reopens a spatial moment in Guided mode", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  if (process.env.SOUNDING_LINE_SUITE_PROFILE !== "generic") throw new Error("PARALLAX_OWNED_BROWSER_REQUIRED");
  ensureGenericSoundingLineIsolation();
  const account = await closureAccount("Synthetic Parallax Creator");
  await activateWorkspaceCapability(account.id, "CREATOR");
  const tale = await createStudioTale({
    title: "Synthetic Spatial Studio Chronicle",
    slug: `parallax-studio-${randomUUID()}`,
    creatorId: account.id,
  });
  const source = await getStudioTale(tale.id);
  const blockId = randomUUID(),
    finaleId = randomUUID();
  await saveStudioDraft(
    tale.id,
    {
      ...source.draft,
      tale: source.tale,
      chapters: [
        {
          ...source.draft.chapters[0],
          blocks: [
            {
              id: blockId,
              blockType: "narrative",
              title: "Spatial passage",
              configuration: {
                ...getBlockDefinition("narrative")!.defaultConfiguration,
                heading: "A clue between worlds",
                body: "Inspect the map, then continue.",
              },
              presentation: {},
              completion: { mode: "playerConfirmation" },
              nextBlockId: finaleId,
            },
            {
              id: finaleId,
              blockType: "taleComplete",
              title: "Voyage Complete",
              configuration: {
                ...getBlockDefinition("taleComplete")!.defaultConfiguration,
                finaleHeading: "You found the clue",
                finaleContent: "The voyage is complete.",
              },
              presentation: {},
              completion: { mode: "playerConfirmation" },
            },
          ],
        },
      ],
    },
    account.id,
  );
  const room = createRoomEnvironment(simulationEnvironments[0]);
  const environment = createEnvironmentDraft(randomUUID(), room);
  const revision = await saveEnvironmentDraft(account.id, environment, 0);
  const { versionId } = await releaseEnvironmentVersion(account.id, environment.id, revision);
  const environmentRow = await db.reusableAuthoringItemVersion.findUniqueOrThrow({ where: { id: versionId } });
  const sceneId = randomUUID();
  const reference = environmentReleaseReference(environmentRow);
  const pinnedEnvironment = await resolvePinnedEnvironment(account.id, reference);
  const draft = updateSceneEnvironmentVersion(createSpatialDraft(sceneId, "Desk Map", tale.id), {
    room: pinnedEnvironment.room,
    reference,
  });
  await db.$transaction((tx) => saveSpatialDraftInTransaction(account.id, draft, 0, tx));
  try {
    await authenticateClosure(context, account, baseURL!);
    await page.goto(`/studio/parallax?chronicle=${tale.id}&block=${blockId}&definition=${sceneId}`);
    await expect(page.getByRole("heading", { name: "Parallax", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Authoring mode")).toHaveValue("GUIDED");
    await openCurrentScenePublication(page);
    await page.getByLabel("Experience title").fill("Captain's reusable map");
    await page.getByRole("button", { name: "Open object properties", exact: true }).click();
    await page.getByLabel("Clue or message").fill("The northern harbor is your next bearing.");
    await openCurrentScenePublication(page);
    await page.getByRole("button", { name: "Save to Spatial Library", exact: true }).click();
    await saveCurrentWorkingDraft(page);
    await expect(currentStudioStatus(page)).toHaveText("Working draft saved");
    await page.getByRole("combobox", { name: "Preview", exact: true }).selectOption("FALLBACK");
    await expect(page.getByRole("region", { name: "Spatial canvas" })).toContainText(
      "The northern harbor is your next bearing.",
    );
    await page.getByText("Scene actions", { exact: true }).click();
    await page.getByRole("button", { name: "Validate in Drydock" }).click();
    await expect(currentStudioStatus(page)).toContainText("Drydock spatial checks complete");
    await page.getByText("Scene actions", { exact: true }).click();
    await page.getByRole("button", { name: "Create immutable version" }).click();
    await expect(currentStudioStatus(page)).toContainText("Immutable version created");
    const contextualNarrative = "Read the harbor clue before opening the next Passage.";
    await page.getByLabel("Contextual narrative override").fill(contextualNarrative);
    await page.getByRole("button", { name: "Attach exact version" }).click();
    await expect(currentStudioStatus(page)).toContainText("Pinned spatial version attached");
    await page.getByRole("button", { name: "Undo attachment", exact: true }).click();
    await expect(currentStudioStatus(page)).toHaveText("Spatial attachment undone");
    expect((await getStudioTale(tale.id)).draft.chapters[0].blocks[0].presentation.spatialMoment).toBeUndefined();
    await page.getByRole("button", { name: "Redo attachment", exact: true }).click();
    await expect(currentStudioStatus(page)).toHaveText("Spatial attachment redone");
    const saved = await getStudioTale(tale.id);
    const capsule = validateSpatialMoment(saved.draft.chapters[0].blocks[0].presentation.spatialMoment, blockId);
    expect(capsule.version.entities[0].content).toBe("The northern harbor is your next bearing.");
    expect(capsule.definition.libraryScope).toBe("MY_LIBRARY");
    expect(capsule.attachment.sceneBinding).toMatchObject({
      reference: { sceneVersionId: capsule.version.id, environment: { versionId }, transition: "CUT" },
      trigger: "OPEN_CHRONICLE_LENS",
      completion: "PASSAGE_RULE",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const a11y = await new AxeBuilder({ page }).analyze();
    expect(a11y.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: `artifacts/parallax-integration-browser/${process.env.PARALLAX_A1_SOURCE_SHA?.slice(0, 12) ?? "unbound"}/studio/parallax-studio-desktop.png`,
      fullPage: true,
    });
    await page.getByRole("link", { name: /Synthetic Spatial Studio Chronicle/ }).click();
    const attachment = page.getByRole("region", { name: "Spatial Moment attachment" });
    await expect(attachment).toContainText("Environment revision 1 pinned");
    await expect(attachment).toContainText("Guided alternative");
    await expect(page).toHaveURL(new RegExp(`[?]block=${blockId}$`));
    await page.screenshot({ path: testInfo.outputPath("passage-pinned-scene-desktop.png") });
    await attachment.screenshot({ path: testInfo.outputPath("passage-scene-details-desktop.png") });
    await expect(attachment.getByLabel("Contextual narrative override")).toHaveValue(contextualNarrative);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(attachment).toBeVisible();
    await attachment.screenshot({ path: testInfo.outputPath("passage-pinned-scene-mobile.png") });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await attachment.getByRole("link", { name: "Edit in Parallax" }).click();
    await openCurrentScenePublication(page);
    await expect(page.getByRole("button", { name: /v1.0.0/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Contextual narrative override")).toHaveValue(contextualNarrative);
    await page.getByLabel("Contextual narrative override").screenshot({
      path: testInfo.outputPath("scene-context-restored.png"),
    });
    await page.getByRole("link", { name: /Synthetic Spatial Studio Chronicle/ }).click();
    await expect(attachment).toContainText("Environment revision 1 pinned");
    const [validationResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/studio/tales/${tale.id}/validate`) && response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Validate Chronicle", exact: true }).click(),
    ]);
    const validationResult = await validationResponse.json();
    expect(validationResponse.ok(), JSON.stringify(validationResult)).toBe(true);
    expect(validationResult.valid).toBe(true);
    await expect(page.locator(".save-state")).toContainText("Draft validation passed");
    await page.goto(`/studio/tales/${tale.id}/trials`);
    await page.getByLabel("Scenario title").fill("Spatial Studio pinned publication path");
    await page.getByRole("checkbox", { name: /Baseline successful path/i }).check();
    await page.getByRole("button", { name: "Add Continue", exact: true }).click();
    await page.getByRole("button", { name: "Add Continue", exact: true }).click();
    await page.getByRole("button", { name: "Save and run Sea Trial" }).click();
    await expect(page.getByRole("region", { name: "Sea Trial receipt" })).toContainText("COMPLETED");
    await page.getByRole("button", { name: "Save current revisions as Suite" }).click();
    await page.getByRole("button", { name: "Run Suite", exact: true }).click();
    await page.reload();
    await expect(page.getByText("VERIFIED", { exact: true })).toBeVisible();
    await page.goto(`/studio/tales/${tale.id}/versions#publication-review`);
    await page.getByLabel("Creator release notes").fill("Synthetic local Spatial Studio qualification.");
    await page.getByRole("checkbox", { name: /publishing creates an immutable Version/i }).check();
    await page.getByRole("button", { name: "Publish immutable Version" }).click();
    await expect(page.getByRole("heading", { name: "Immutable publication committed" })).toBeVisible();
    const published = await db.publishedTaleVersion.findFirstOrThrow({
      where: { taleId: tale.id },
      orderBy: { versionNumber: "desc" },
    });
    const reopened = JSON.parse(published.contentSnapshot);
    const publishedAttachment = validateSpatialMoment(
      reopened.chapters[0].blocks[0].presentation.spatialMoment,
      blockId,
    );
    expect(publishedAttachment.version.checksum).toBe(capsule.version.checksum);
    expect(publishedAttachment.attachment.sceneBinding).toEqual(capsule.attachment.sceneBinding);
    expect(reopened.chapters[0].blocks[0].completion).toEqual(saved.draft.chapters[0].blocks[0].completion);
    await page.goto(
      `/studio/parallax?chronicle=${tale.id}&definition=${capsule.definition.id}&entity=${capsule.version.entities[0].id}&block=${blockId}`,
    );
    await page.getByRole("button", { name: "Open object properties", exact: true }).click();
    await expect(page.getByLabel("Clue or message")).toHaveValue("The northern harbor is your next bearing.");
    await page.getByLabel("Workspace layout", { exact: true }).selectOption("SPATIAL");
    await openCurrentScenePublication(page);
    await expect(page.getByRole("button", { name: /v1.0.0/ })).toHaveAttribute("aria-pressed", "true");
  } finally {
    // The guarded generic runner owns this disposable database. Keep immutable
    // publication and trial evidence together; its bound database is recreated
    // by the runner, rather than deleting a Chronicle with retained source pins.
    await db.$disconnect();
  }
});
