import { createHash, randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  emitPreparationPhase,
  PREPARATION_CHANNEL,
  PREPARATION_PHASES,
  PREPARATION_PROFILE,
} from "./preparation-phases.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { withVerificationStage, observeVerificationFailure } from "./verification-diagnostics.mjs";
import { runBrowserAuthority, writeBrowserReceiptAndExit } from "./browser-authority.mjs";
import { browserSuiteProfiles } from "./browser-suite-profiles.mjs";
import { focusByNativeTraversal, previewReturnTraversal } from "./experience-sc04-preview-return.mjs";
import { revealWorkshopCatalogRow, validateWorkshopCatalogNavigation } from "./experience-sc04-workshop-catalog.mjs";
import {
  readSc07ReplayFixture,
  resolveSc07ReplayContext,
  SC07_CONTRACT,
  SC07_PROFILE,
} from "./experience-sc07-context.mjs";
import {
  BROWSER_DIAGNOSTIC_CONTEXT,
  writeBrowserDiagnosticReceipt,
  readBrowserDiagnosticReceipt,
  createBrowserDiagnosticSession,
  browserReceiptPaths,
} from "./browser-diagnostics.mjs";
import { producePairedEvidence, sealPairedRuntime, validatePairedEvidence } from "./experience-paired.mjs";
import {
  EXPERIENCE_RAW_OUTPUT,
  createRawOutputDirectory,
  copyDeclaredCaptureFile,
  rawCaptureBinding,
  createClosedContextJournal,
  closedContextShadowAllowed,
  closedContextIdentity,
  observeClosedContextShadow,
} from "./experience-raw-output.mjs";
import {
  assertExceptionExecution,
  claimExceptionPhase,
  CROSSDECK_R3,
  CROSSDECK_R6,
  CROSSDECK_R7,
  CROSSDECK_R8,
} from "./experience-exception.mjs";
import {
  experienceDigest,
  planProductExperience,
  REVIEW_DIMENSIONS,
  validateExperienceEvidence,
  validateRoomReloadJourney,
  validateRoomsSurfaceNavigation,
  validateRoomNativeDisclosures,
  validateSceneSavedConfirmation,
  validateExperienceArtifacts,
  artifactBytes,
  revisionJson,
} from "./product-experience.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fail = (code) => {
  throw new Error(`PRODUCT_EXPERIENCE_${code}`);
};
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");
export const EXPERIENCE_VIEWPORTS = { DESKTOP: { width: 1440, height: 900 }, MOBILE: { width: 390, height: 844 } };

export function shadowCaptureContextSchedule(plan) {
  if (
    !closedContextShadowAllowed(plan) ||
    !plan.applicable ||
    plan.pairedOnly ||
    plan.localProof ||
    !Array.isArray(plan.contracts) ||
    plan.contracts.length > 128
  )
    fail("SHADOW_CONTEXT_SCOPE_INVALID");
  const contexts = [],
    ids = new Set();
  for (const contract of plan.contracts) {
    if (contract.experience?.pairedEvidence) fail("SHADOW_CONTEXT_SCOPE_INVALID");
    for (const device of contract.experience.devices)
      for (const journey of contract.experience.journeys)
        for (const role of journey.roles)
          for (const motionMode of contract.experience.motion ? ["NORMAL", "REDUCED"] : ["REDUCED"]) {
            if (!EXPERIENCE_VIEWPORTS[device]) fail("SHADOW_CONTEXT_SCOPE_INVALID");
            const context = {
              contractId: contract.id,
              journeyId: journey.id,
              device,
              role,
              motionMode,
              viewport: { ...EXPERIENCE_VIEWPORTS[device] },
            };
            const contextId = closedContextIdentity(context);
            if (ids.has(contextId) || contexts.length >= 128) fail("SHADOW_CONTEXT_SCOPE_INVALID");
            ids.add(contextId);
            contexts.push(
              Object.freeze({
                ordinal: contexts.length + 1,
                contextId,
                context: Object.freeze({ ...context, viewport: Object.freeze(context.viewport) }),
              }),
            );
          }
  }
  if (!contexts.length) fail("SHADOW_CONTEXT_SCOPE_INVALID");
  return Object.freeze(contexts);
}
function shadowAuthenticationEntries(bytes) {
  if (bytes === undefined) return [];
  if (!Buffer.isBuffer(bytes) || bytes.length > 2 * 1024 * 1024) fail("SHADOW_CONTEXT_STATE_INVALID");
  let entries;
  try {
    entries = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    fail("SHADOW_CONTEXT_STATE_INVALID");
  }
  if (!Array.isArray(entries) || entries.length > 128) fail("SHADOW_CONTEXT_STATE_INVALID");
  const ids = new Set();
  for (const entry of entries) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string" ||
      !/^[a-f0-9]{64}$/u.test(entry[0]) ||
      ids.has(entry[0]) ||
      !entry[1] ||
      Object.keys(entry[1]).sort().join() !== "cookies,origins" ||
      !Array.isArray(entry[1].cookies) ||
      entry[1].cookies.length > 2048 ||
      !Array.isArray(entry[1].origins) ||
      entry[1].origins.length
    )
      fail("SHADOW_CONTEXT_STATE_INVALID");
    ids.add(entry[0]);
  }
  return entries;
}

export function experienceChangedPaths(root, baseSha, candidateSha) {
  // Large reconciliations exceed Node's 1 MiB default. Retain the complete diff
  // within the same finite 64 MiB bound used by the experience source readers.
  // Overflow still throws; a truncated path list must never reach the planner.
  return execFileSync("git", ["diff", "--name-only", "--no-renames", baseSha, candidateSha], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .trim()
    .split(/\r?\n/u);
}

// Only the canonical sign-in prefix is reusable. Everything after it belongs
// to each fresh browser context, including tab-scoped device registration.
export function roleSetupAuthenticationResume(setup) {
  const prefix = [
    { action: "fill", role: "textbox", name: "Email or Player name" },
    { action: "fill", role: "textbox", name: "Password" },
    { action: "click", role: "button", name: "Sign in" },
  ];
  if (
    !Array.isArray(setup?.steps) ||
    prefix.some((expected, index) =>
      Object.entries(expected).some(([key, value]) => setup.steps[index]?.[key] !== value),
    ) ||
    typeof setup.entryPoint !== "string" ||
    !setup.entryPoint.startsWith("/") ||
    setup.entryPoint.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/u.test(setup.entryPoint)
  )
    return null;
  const origin = "https://experience.invalid";
  const entry = new URL(setup.entryPoint, origin);
  if (!["/sign-in", "/player/sign-in"].includes(entry.pathname)) return null;
  const values = [...entry.searchParams.getAll("returnTo"), ...entry.searchParams.getAll("return")];
  if (!values.length) return null;
  const destination = values[0];
  if (
    values.length !== 1 ||
    destination.length > 2048 ||
    !destination.startsWith("/") ||
    destination.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]|%(?:00|0[1-9a-f]|1[0-9a-f]|25|2f|3a|5c)/iu.test(destination)
  )
    return null;
  const resolved = new URL(destination, origin);
  if (resolved.origin !== origin || ["/sign-in", "/player/sign-in"].includes(resolved.pathname)) return null;
  return { stepCount: prefix.length, entryPoint: `${resolved.pathname}${resolved.search}${resolved.hash}` };
}

function experienceDiagnostic(startedAt, event, context, { stepIndex, actionKind } = {}) {
  try {
    const safeId = (value) =>
      typeof value === "string" && value.length <= 160 && /^[A-Za-z0-9_.-]+$/u.test(value) ? value : null;
    const record = {
      namespace: "SOUNDING_LINE_DIAGNOSTIC",
      version: 1,
      component: "experience-browser",
      event,
      utc: new Date().toISOString(),
      elapsedMs: Number(Math.max(0, performance.now() - startedAt).toFixed(3)),
      contractId: safeId(context.contractId),
      journeyId: safeId(context.journeyId),
      device: safeId(context.device),
      role: safeId(context.role),
      motionMode: safeId(context.motionMode),
    };
    if (Number.isSafeInteger(stepIndex) && stepIndex >= 0) record.stepIndex = stepIndex;
    if (actionKind) record.actionKind = actionKind;
    // Never include setup values, labels, URLs, storage state or error text.
    console.error(JSON.stringify(record));
  } catch {
    // Diagnostics cannot replace or change capture/evidence behavior.
  }
}

function sc02JourneyContext(contract, journey, device, motionMode) {
  const authoredAsset =
    contract.id === "parallax.authored-library-and-simulation.experience" &&
    journey.id === "creator-reusable-definition-and-scene-copy";
  if (authoredAsset && journey.steps.some((step) => ["devices", "when"].some((key) => Object.hasOwn(step, key))))
    fail("JOURNEY_NAVIGATION_CONDITION_INVALID");
  const optedIn = journey.steps.some((step) =>
    ["devices", "contextValue", "contextName"].some((key) => Object.hasOwn(step, key)),
  );
  if (!optedIn)
    return { steps: journey.steps.map((step, index) => ({ step, index, applicable: true })), evidence: null };
  const name = authoredAsset
    ? `Reusable review clue ${device} ${motionMode}`
    : `SC02 synthetic composition ${device} ${motionMode}`;
  const applicability = [];
  const substitutions = [];
  const steps = journey.steps.map((source, index) => {
    const step = { ...source };
    if (
      Object.hasOwn(step, "when") ||
      [
        step.name,
        step.value,
        step.role,
        step.path,
        step.text,
        step.key,
        step.absentRole?.name,
        step.expectFocus?.name,
      ].some((value) => typeof value === "string" && /\{\{|\}\}/u.test(value))
    )
      fail("JOURNEY_CONTEXT_FIELD_UNSUPPORTED");
    const contextual = ["devices", "contextValue", "contextName"].some((key) => Object.hasOwn(step, key));
    if (!contextual) return { step, index, applicable: true };
    if (
      (!authoredAsset &&
        (contract.id !== "spatial-pilot.experience" || journey.id !== "sc02-assets-and-reusable-composition")) ||
      !["DESKTOP", "MOBILE"].includes(device) ||
      !["NORMAL", "REDUCED"].includes(motionMode)
    )
      fail("JOURNEY_CONTEXT_INVALID");
    let applicable = true;
    if (Object.hasOwn(step, "devices")) {
      const navigationName =
        step.name === "Open object properties" ||
        /^Filters & view(?: Source, status, sort| [1-6] active)?$/u.test(step.name ?? "");
      if (
        step.action !== "click" ||
        step.role !== "button" ||
        !navigationName ||
        !Array.isArray(step.devices) ||
        step.devices.length < 1 ||
        step.devices.length > 2 ||
        new Set(step.devices).size !== step.devices.length ||
        step.devices.some((d) => !["DESKTOP", "MOBILE"].includes(d)) ||
        [
          "state",
          "feedbackBoundary",
          "returnPath",
          "meaning",
          "path",
          "text",
          "absentRole",
          "contextValue",
          "contextName",
        ].some((key) => Object.hasOwn(step, key)) ||
        (Object.hasOwn(step, "kind") && step.kind !== "navigation")
      )
        fail("JOURNEY_NAVIGATION_CONDITION_INVALID");
      applicable = step.devices.includes(device);
      applicability.push({ step: index, devices: [...step.devices], applicable });
    }
    if (Object.hasOwn(step, "contextValue")) {
      if (
        step.contextValue !== (authoredAsset ? "PARALLAX_REUSABLE_ASSET_NAME" : "SC02_COMPOSITION_NAME") ||
        step.action !== "fill" ||
        Object.hasOwn(step, "value") ||
        !(authoredAsset
          ? (step.role === "textbox" && step.name === "Asset name") ||
            (step.role === "searchbox" && step.name === "Search assets")
          : (step.role === "textbox" && step.name === "Object name") ||
            (step.role === "searchbox" && step.name === "Search compositions"))
      )
        fail("JOURNEY_SYNTHETIC_NAME_INVALID");
      step.value = name;
      substitutions.push({ step: index, field: "value", token: step.contextValue, value: name });
    }
    if (Object.hasOwn(step, "contextName")) {
      if (authoredAsset) {
        if (
          step.contextName === "PARALLAX_REUSABLE_ASSET_INSPECT_NAME" &&
          step.role === "button" &&
          step.action === "click" &&
          step.name === "Inspect PARALLAX_REUSABLE_ASSET_NAME"
        )
          step.name = "Inspect " + name;
        else if (
          step.contextName === "PARALLAX_REUSABLE_ASSET_DETAILS_NAME" &&
          step.role === "complementary" &&
          step.action === "assert" &&
          step.kind === "outcome" &&
          step.name === "PARALLAX_REUSABLE_ASSET_NAME details"
        )
          step.name = name + " details";
        else fail("JOURNEY_SYNTHETIC_NAME_INVALID");
      } else {
        if (
          step.contextName !== "SC02_COMPOSITION_INSPECT_NAME" ||
          step.role !== "button" ||
          step.action !== "click" ||
          step.name !== "Inspect SC02_COMPOSITION_NAME"
        )
          fail("JOURNEY_SYNTHETIC_NAME_INVALID");
        step.name = "Inspect " + name;
      }
      substitutions.push({ step: index, field: "name", token: step.contextName, value: step.name });
    }
    return { step, index, applicable };
  });
  return {
    steps,
    evidence:
      applicability.length || substitutions.length
        ? { version: 1, device, motionMode, applicability, substitutions }
        : null,
  };
}

function communityJourneyContext(contract, journey, device, motionMode, role) {
  if (
    contract.id !== "parallax.spatial-community-publishing.experience" ||
    journey.id !== "creator-saved-scene-community-package-review" ||
    role !== "CREATOR" ||
    !["DESKTOP", "MOBILE"].includes(device) ||
    motionMode !== "REDUCED"
  )
    fail("JOURNEY_CONTEXT_INVALID");
  const name = "Community review Scene " + device + " " + motionMode;
  const substitutions = [];
  const steps = journey.steps.map((source, index) => {
    const step = { ...source };
    if (
      Object.keys(step).some((key) => key.startsWith("context") && !["contextValue", "contextName"].includes(key)) ||
      Object.entries(step).some(
        ([key, value]) =>
          JSON.stringify(value)?.includes("PARALLAX_COMMUNITY_SCENE_") &&
          !(["contextValue", "contextName"].includes(key) || (key === "name" && Object.hasOwn(step, "contextName"))),
      )
    )
      fail("JOURNEY_CONTEXT_FIELD_UNSUPPORTED");
    if (["devices", "when"].some((key) => Object.hasOwn(step, key))) fail("JOURNEY_NAVIGATION_CONDITION_INVALID");
    if (
      [
        step.name,
        step.value,
        step.role,
        step.path,
        step.text,
        step.key,
        step.absentRole?.name,
        step.expectFocus?.name,
      ].some((value) => typeof value === "string" && /\{\{|\}\}/u.test(value))
    )
      fail("JOURNEY_CONTEXT_FIELD_UNSUPPORTED");
    if (Object.hasOwn(step, "contextValue")) {
      if (
        step.contextValue !== "PARALLAX_COMMUNITY_SCENE_NAME" ||
        step.action !== "fill" ||
        step.role !== "textbox" ||
        step.name !== "Experience title" ||
        Object.hasOwn(step, "value") ||
        Object.hasOwn(step, "contextName")
      )
        fail("JOURNEY_SYNTHETIC_NAME_INVALID");
      step.value = name;
      substitutions.push({ step: index, field: "value", token: step.contextValue, value: name });
    }
    if (Object.hasOwn(step, "contextName")) {
      if (
        step.contextName === "PARALLAX_COMMUNITY_SCENE_INSPECT_NAME" &&
        step.action === "click" &&
        step.role === "button" &&
        step.name === "Inspect PARALLAX_COMMUNITY_SCENE_NAME"
      )
        step.name = "Inspect " + name;
      else if (
        step.contextName === "PARALLAX_COMMUNITY_SCENE_DETAILS_NAME" &&
        step.action === "assert" &&
        step.role === "complementary" &&
        step.kind === "outcome" &&
        step.name === "PARALLAX_COMMUNITY_SCENE_NAME details"
      )
        step.name = name + " details";
      else fail("JOURNEY_SYNTHETIC_NAME_INVALID");
      substitutions.push({ step: index, field: "name", token: step.contextName, value: step.name });
    }
    return { step, index, applicable: true };
  });
  if (
    ![3, 4].includes(substitutions.length) ||
    substitutions.filter((row) => row.token === "PARALLAX_COMMUNITY_SCENE_NAME").length !== 1 ||
    ![1, 2].includes(substitutions.filter((row) => row.token === "PARALLAX_COMMUNITY_SCENE_INSPECT_NAME").length) ||
    substitutions.filter((row) => row.token === "PARALLAX_COMMUNITY_SCENE_DETAILS_NAME").length !== 1
  )
    fail("JOURNEY_SYNTHETIC_NAME_INVALID");
  return { steps, evidence: { version: 1, device, motionMode, applicability: [], substitutions } };
}

function savedRoomReloadURL(page, origin) {
  const value = page.url();
  let saved;
  try {
    saved = new URL(value);
  } catch {
    fail("JOURNEY_RELOAD_URL_INVALID");
  }
  const definitions = saved.searchParams.getAll("definition");
  if (
    saved.origin !== origin ||
    saved.pathname !== "/studio/parallax" ||
    definitions.length !== 1 ||
    !definitions[0].trim() ||
    ["library", "libraryKind", "libraryVersion"].some((key) => saved.searchParams.has(key))
  )
    fail("JOURNEY_RELOAD_URL_INVALID");
  return value;
}

// Use semantic visible controls. API setup may provision identities/data; it
// cannot replace entry, action, destination, or return-path proof.
export async function runExperienceJourney({
  page,
  contract,
  journey,
  device,
  artifactRoot,
  root,
  role = "ANONYMOUS",
  motionMode = "REDUCED",
  baseURL,
  accessibilityCheck,
}) {
  const roomsSurfaceNavigation = validateRoomsSurfaceNavigation(contract, journey);
  const workshopCatalogStep = validateWorkshopCatalogNavigation(contract, journey);
  const reverseReturn = previewReturnTraversal(contract, journey);
  if (
    roomsSurfaceNavigation &&
    (role !== "CREATOR" || !["DESKTOP", "MOBILE"].includes(device) || !["NORMAL", "REDUCED"].includes(motionMode))
  )
    fail("ROOMS_SURFACE_NAVIGATION_INVALID");
  const confirmation = validateSceneSavedConfirmation(contract, journey);
  if (
    confirmation &&
    (role !== "CREATOR" || !["DESKTOP", "MOBILE"].includes(device) || !["NORMAL", "REDUCED"].includes(motionMode))
  )
    fail("SCENE_SAVE_CONFIRMATION_SCOPE_INVALID");
  const reload = validateRoomReloadJourney(contract, journey);
  let reloadOrigin;
  if (reload) {
    if (role !== "CREATOR" || !["DESKTOP", "MOBILE"].includes(device) || !["NORMAL", "REDUCED"].includes(motionMode))
      fail("JOURNEY_RELOAD_SCOPE_INVALID");
    try {
      if (typeof baseURL !== "string") fail("JOURNEY_RELOAD_BASE_REQUIRED");
      const base = new URL(baseURL);
      if (!["http:", "https:"].includes(base.protocol) || new URL(page.url()).origin !== base.origin)
        fail("JOURNEY_RELOAD_BASE_REQUIRED");
      reloadOrigin = base.origin;
    } catch {
      fail("JOURNEY_RELOAD_BASE_REQUIRED");
    }
  }
  const savedSceneReloads = [];
  const nativeDisclosures = [];
  // Resolve once before any browser interaction. Both loops consume the same
  // applicability and literals while evidence retains original step indices.
  const contextual = journey.steps.some((step) => JSON.stringify(step).includes("PARALLAX_COMMUNITY_SCENE_"))
    ? communityJourneyContext(contract, journey, device, motionMode, role)
    : roomsSurfaceNavigation
      ? {
          steps: journey.steps.map((step, index) => ({
            step,
            index,
            applicable: index !== roomsSurfaceNavigation.index || device === "DESKTOP",
          })),
          evidence: {
            version: 1,
            device,
            motionMode,
            applicability: [
              { step: roomsSurfaceNavigation.index, devices: ["DESKTOP"], applicable: device === "DESKTOP" },
            ],
            substitutions: [],
          },
        }
      : reload?.mobileDisclosureIndices
        ? {
            steps: journey.steps.map((step, index) => ({
              step,
              index,
              applicable: !reload.mobileDisclosureIndices.includes(index) || device === "MOBILE",
            })),
            evidence: {
              version: 1,
              device,
              motionMode,
              applicability: reload.mobileDisclosureIndices.map((step) => ({
                step,
                devices: ["MOBILE"],
                applicable: device === "MOBILE",
              })),
              substitutions: [],
            },
          }
        : sc02JourneyContext(contract, journey, device, motionMode);
  const captures = [];
  const observations = [];
  const stateAccessibility = [];
  const outcomeContinuity = [];
  let visibleActions = 0;
  let maximumFeedbackMs = 0;
  let returnPathVerified = false;
  let observedDeparture = false;
  let actionPredicates = new Map();
  const sceneSavedStatus = () =>
    page.getByRole("dialog", { name: "Environments & Scenes", exact: true }).getByRole("status");
  const readNativeSummary = (target) =>
    target.evaluate((element) => ({
      tagName: element.tagName,
      parentTagName: element.parentElement?.tagName,
      firstChild: element.parentElement?.firstElementChild === element,
      text: element.textContent?.trim(),
      open: element.parentElement?.open,
    }));
  const predicateSatisfied = async (step) => {
    const target = page.getByRole(step.role, { name: step.name, exact: true });
    if (!(await target.isVisible()) || (step.path && new URL(page.url()).pathname !== step.path)) return false;
    if (step.text && !(await target.innerText()).toLowerCase().includes(step.text.toLowerCase())) return false;
    if (
      step.absentRole &&
      (await page.getByRole(step.absentRole.role, { name: step.absentRole.name, exact: true }).isVisible())
    )
      return false;
    if (step.confirmation) {
      const status = sceneSavedStatus();
      if (
        (await status.count()) !== 1 ||
        !(await status.isVisible()) ||
        (await status.innerText()).trim() !== step.confirmation
      )
        return false;
    }
    return true;
  };
  let actionStarted = null;
  const readContinuity = async (stage = "entry") =>
    Promise.all(
      (contract.experience.continuity?.checks ?? []).map(async (check) => {
        const selector = stage === "outcome" ? (check.destination ?? check) : check;
        const value = await page
          .getByRole(selector.role, { name: selector.name, exact: true })
          .getAttribute(selector.attribute);
        if (!value) fail("CONTINUITY_OBSERVATION_MISSING");
        return { id: check.id, digest: digest(Buffer.from(value)) };
      }),
    );
  const beforeContinuity = await readContinuity();
  const unobscuredActions = [];
  let workshopCatalogNavigation;
  let previewReturnNavigation;
  for (const { index, step, applicable } of contextual.steps) {
    if (!applicable) continue;
    if (step.feedbackBoundary && step.action !== "assert") fail("FEEDBACK_BOUNDARY_INVALID");
    if (step.action === "reload") {
      const savedURL = savedRoomReloadURL(page, reloadOrigin);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      if (page.url() !== savedURL) fail("JOURNEY_RELOAD_DESTINATION_CHANGED");
      actionPredicates = new Map();
      savedSceneReloads.push({
        step: index,
        urlSHA256: digest(Buffer.from(savedURL)),
        sameFullURL: true,
        timeoutMs: 30000,
      });
    } else if (step.action === "keyboard") {
      await page.keyboard.press(step.key);
      if (step.expectFocus) {
        const target = page.getByRole(step.expectFocus.role, { name: step.expectFocus.name, exact: true });
        if (!(await target.evaluate((element) => element === document.activeElement))) fail("KEYBOARD_FOCUS_FAILED");
      }
    } else {
      const nativeSummary = Object.hasOwn(step, "nativeSummary");
      const sc07Fixture = contract.id === SC07_CONTRACT && contract.experience.fixtureProfile === SC07_PROFILE;
      const sc07Summary = sc07Fixture && step.role === "summary" && step.name === "Inspect every included field";
      const target = nativeSummary
        ? page.locator("details > summary").filter({ hasText: /^View & audio$/u })
        : sc07Summary
          ? page.locator("details > summary").filter({ hasText: /^Inspect every included field$/u })
          : sc07Fixture && step.action === "fill" && step.role === "label"
            ? page.getByLabel(step.name, { exact: true })
            : page.getByRole(step.role, { name: step.name, exact: true });
      if (index === workshopCatalogStep)
        workshopCatalogNavigation = {
          step: index,
          keyboard: "Enter",
          controls: await revealWorkshopCatalogRow(page, target, device),
        };
      if (nativeSummary) {
        await page
          .locator("details:not([open]) > summary")
          .filter({ hasText: /^View & audio$/u })
          .waitFor({ state: "visible", timeout: 30000 });
        if ((await target.count()) !== 1) fail("NATIVE_DISCLOSURE_IDENTITY_INVALID");
        await target.click({ trial: true, timeout: 5000 });
      } else await target.waitFor({ state: "visible" });
      if (step.action === "click" || step.action === "fill") {
        // A navigation followed by typing is one declared action group. Keep
        // its pre-navigation predicates through consecutive fills, while a
        // fill without a preceding click records its own before-state.
        if (step.action === "click") actionPredicates = new Map();
        for (let following = index + 1; following < contextual.steps.length; following++) {
          const entry = contextual.steps[following];
          if (!entry.applicable) continue;
          const predicate = entry.step;
          if (predicate.action === "click" || predicate.action === "reload") break;
          if (predicate.action === "assert" && !actionPredicates.has(following))
            actionPredicates.set(following, await predicateSatisfied(predicate));
        }
      }
      if (step.action === "click") {
        const reverse = index === reverseReturn?.index;
        const presses = await focusByNativeTraversal(page, target, reverse ? reverseReturn.key : "Tab");
        // Keyboard activation proves the ordinary action is not pointer-only.
        let nativeBefore;
        if (nativeSummary) {
          nativeBefore = await readNativeSummary(target);
          if (
            nativeBefore.tagName !== "SUMMARY" ||
            nativeBefore.parentTagName !== "DETAILS" ||
            !nativeBefore.firstChild ||
            nativeBefore.text !== "View & audio"
          )
            fail("NATIVE_DISCLOSURE_IDENTITY_INVALID");
          if (nativeBefore.open !== false) fail("NATIVE_DISCLOSURE_NOT_CLOSED");
        }
        actionStarted = performance.now();
        await target.press(sc07Fixture && step.role === "checkbox" ? "Space" : "Enter");
        if (reverse) previewReturnNavigation = { ...reverseReturn, activation: "Enter", presses };
        if (sc07Summary && !(await readNativeSummary(target)).open) fail("SC07_PACKAGE_DISCLOSURE_NOT_OPEN");
        if (nativeSummary) {
          const after = await readNativeSummary(target);
          if (
            after.tagName !== "SUMMARY" ||
            after.parentTagName !== "DETAILS" ||
            !after.firstChild ||
            after.text !== "View & audio" ||
            after.open !== true
          )
            fail("NATIVE_DISCLOSURE_NOT_OPENED");
          nativeDisclosures.push({
            step: index,
            nativeSummary: "View & audio",
            before: nativeBefore,
            after,
            keyboard: "Enter",
          });
        }
        visibleActions++;
      } else if (sc07Fixture && step.action === "select") {
        await target.selectOption({ value: step.value });
      } else if (step.action === "fill") {
        await target.fill(step.value);
      } else if (step.action === "assert") {
        if (step.unobscured === true) {
          // Visibility and keyboard activation alone can pass beneath an overlay.
          // Check the settled viewport before any action scrolls or focuses it.
          const hit = await target.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const insetX = Math.min(box.width / 4, 12),
              insetY = Math.min(box.height / 4, 12);
            const points = [
              [box.left + box.width / 2, box.top + box.height / 2],
              [box.left + insetX, box.top + insetY],
              [box.right - insetX, box.top + insetY],
              [box.left + insetX, box.bottom - insetY],
              [box.right - insetX, box.bottom - insetY],
            ];
            return (
              box.width > 0 &&
              box.height > 0 &&
              box.top >= 0 &&
              box.left >= 0 &&
              box.bottom <= innerHeight &&
              box.right <= innerWidth &&
              points.every(([x, y]) => {
                const top = document.elementFromPoint(x, y);
                return Boolean(top && (element === top || element.contains(top)));
              })
            );
          });
          if (!hit) fail("PRIMARY_ACTION_OBSCURED");
          await target.click({ trial: true, timeout: 5000 });
          unobscuredActions.push({ role: step.role, name: step.name, viewportHitTest: true, trialClick: true });
        }
        if (step.path) {
          try {
            await page.waitForURL((url) => url.pathname === step.path, { timeout: 5000 });
          } catch {
            fail("JOURNEY_DESTINATION_FAILED");
          }
        }
        if (step.text) {
          try {
            if (step.confirmation) {
              await Promise.all([
                target.filter({ hasText: step.text }).waitFor({ state: "visible", timeout: 5000 }),
                sceneSavedStatus()
                  .filter({ hasText: /^Scene saved\.$/u })
                  .waitFor({ state: "visible", timeout: 5000 }),
              ]);
            } else {
              await target.filter({ hasText: step.text }).waitFor({ state: "visible", timeout: 5000 });
            }
          } catch {
            fail("USER_OUTCOME_FAILED");
          }
        }
        if (
          step.absentRole &&
          (await page.getByRole(step.absentRole.role, { name: step.absentRole.name, exact: true }).isVisible())
        )
          fail("ROLE_EXPERIENCE_MISSING");
        if (step.path && new URL(page.url()).pathname !== step.path) fail("JOURNEY_DESTINATION_FAILED");
        const changed = actionPredicates.has(index) && !actionPredicates.get(index) && (await predicateSatisfied(step));
        if (changed && step.kind === "outcome") observedDeparture = true;
        if (step.kind === "outcome" && !changed)
          fail(
            `ACTION_OUTCOME_NOT_OBSERVED:${journey.id}.${index}:before-${actionPredicates.get(index)}:after-${await predicateSatisfied(step)}`,
          );
        if (step.returnPath && step.path) {
          if (!observedDeparture || step.kind === "outcome" || !changed) fail("RETURN_WITHOUT_DEPARTURE");
          returnPathVerified = true;
        }
        if (step.feedbackBoundary) {
          if (actionStarted === null) fail("FEEDBACK_BOUNDARY_INVALID");
          // The visible outcome is verified. Measure feedback before reading continuity evidence.
          maximumFeedbackMs = Math.max(maximumFeedbackMs, performance.now() - actionStarted);
          actionStarted = null;
        }
        if (step.kind === "outcome") outcomeContinuity.push(await readContinuity("outcome"));
        if (step.kind === "outcome")
          observations.push({
            step: index,
            meaning: step.meaning,
            role: step.role,
            name: step.name,
            text: step.text ?? null,
          });
      }
    }
    if (step.state) {
      if (accessibilityCheck) stateAccessibility.push({ state: step.state, ...(await accessibilityCheck()) });
      const id = `${contract.id}-${journey.id}-${device}-${role}-${motionMode}-${step.state}-${index}`;
      const file = path.join(artifactRoot, `${id.replaceAll(/[^a-zA-Z0-9_.-]/gu, "-")}.png`);
      // Capture the view actually used by this journey. Chromium's beyond-viewport
      // capture temporarily resizes the page to 1x1 and can invalidate live context.
      // Recordings retain the journey's navigation and scrolling evidence.
      await page.screenshot({ path: file, fullPage: false, animations: "disabled" });
      captures.push({
        id,
        path: relative(root, file),
        sha256: digest(await readFile(file)),
        type: "screenshot",
        origin: "ACTUAL_APPLICATION",
        contractId: contract.id,
        state: step.state,
        device,
        role,
        motionMode,
      });
    }
  }
  validateRoomNativeDisclosures(contract, journey, { nativeDisclosures }, device);
  if (!observations.length || !returnPathVerified || !visibleActions) fail("SEMANTIC_JOURNEY_FAILED");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const afterContinuity = await readContinuity();
  const continuity = beforeContinuity.map((before, index) => ({
    id: before.id,
    before: before.digest,
    atOutcomes: outcomeContinuity.map((values) => values.find((value) => value.id === before.id)?.digest),
    after: afterContinuity[index]?.digest,
  }));
  if (
    continuity.some(
      (observation) =>
        observation.before !== observation.after ||
        observation.atOutcomes.some((value) => value !== observation.before),
    )
  )
    fail("CROSS_PROJECT_JOURNEY_FAILED");
  const reducedMotion = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  return {
    captures,
    result: {
      id: journey.id,
      contractId: contract.id,
      device,
      role,
      motionMode,
      entryPoint: journey.entryPoint ?? contract.experience.entryPoint,
      outcome: journey.outcome,
      observations,
      visibleActions,
      ...(savedSceneReloads.length ? { savedSceneReloads } : {}),
      ...(nativeDisclosures.length ? { nativeDisclosures } : {}),
      ...(workshopCatalogNavigation ? { workshopCatalogNavigation } : {}),
      ...(previewReturnNavigation ? { previewReturnTraversal: previewReturnNavigation } : {}),
      ...(contextual.evidence ? { stepContext: contextual.evidence } : {}),
      ...(unobscuredActions.length ? { unobscuredActions } : {}),
      returnPathVerified,
      status: "PASS",
      continuity,
      feedbackMs: maximumFeedbackMs,
      measurement: contract.experience.motion?.measurement ?? null,
      accessibility: {
        keyboard: visibleActions > 0,
        focus: visibleActions > 0,
        reducedMotion,
        motionPreferenceVerified: reducedMotion === (motionMode === "REDUCED"),
        overflow: overflow || stateAccessibility.some((state) => state.overflow),
        states: stateAccessibility,
      },
    },
  };
}

export async function captureProductExperience({
  root,
  plan,
  baseURL,
  outputDirectory,
  storageState,
  rawOutputDirectory = process.env[EXPERIENCE_RAW_OUTPUT],
  shadowContext,
  shadowAuthenticationCache,
}) {
  let shadowTarget = null;
  if (shadowContext !== undefined) {
    if (
      !shadowContext ||
      Object.keys(shadowContext).sort().join() !== "contextId,mode" ||
      shadowContext.mode !== "SHADOW_SINGLE_CONTEXT" ||
      !rawOutputDirectory
    )
      fail("SHADOW_CONTEXT_SCOPE_INVALID");
    shadowTarget = shadowCaptureContextSchedule(plan).find((value) => value.contextId === shadowContext.contextId);
    if (!shadowTarget) fail("SHADOW_CONTEXT_SCOPE_INVALID");
  } else if (shadowAuthenticationCache !== undefined) fail("SHADOW_CONTEXT_STATE_INVALID");
  const authenticationEntries = shadowTarget ? shadowAuthenticationEntries(shadowAuthenticationCache) : [];
  const exceptionLease = await assertExceptionExecution({ root, plan, kind: "experience" });
  if (exceptionLease)
    claimExceptionPhase({
      root,
      phase:
        plan.localProof === CROSSDECK_R3.id
          ? `r3-local-render-${plan.localProofMotionMode}`
          : plan.localProof === CROSSDECK_R8.id
            ? "r8-local-render"
            : plan.localProof === CROSSDECK_R7.id
              ? "r7-local-render"
              : plan.localProof === CROSSDECK_R6.id
                ? "r6-local-render"
                : "render",
      plan,
      runId: Number(process.env.GITHUB_RUN_ID),
    });
  if (!plan.applicable) return { status: "NOT_APPLICABLE" };
  const diagnosticStartedAt = performance.now();
  const url = new URL(baseURL);
  if (!new Set(["127.0.0.1", "localhost", "[::1]"]).has(url.hostname)) fail("TASK_OWNED_LOOPBACK_REQUIRED");
  const require = createRequire(path.join(root, "package.json"));
  const { chromium } = require("playwright");
  const AxeBuilder = require("@axe-core/playwright").default;
  const artifactRoot = path.resolve(root, outputDirectory);
  if (!artifactRoot.startsWith(path.resolve(root) + path.sep)) fail("ARTIFACT_PATH_INVALID");
  await mkdir(artifactRoot, { recursive: true });
  const rawRecordings =
    rawOutputDirectory && !plan.pairedOnly
      ? await createRawOutputDirectory({
          root,
          directory: `${rawOutputDirectory}/recordings${shadowTarget ? "/" + shadowTarget.contextId : ""}`,
        })
      : null;
  let closedContexts = null;
  if (rawRecordings && closedContextShadowAllowed(plan, plan.prNumber ?? process.env.SOUNDING_LINE_PR_NUMBER)) {
    const observed = await observeClosedContextShadow(() =>
      createClosedContextJournal({
        root,
        rawDirectory: rawOutputDirectory,
        binding: rawCaptureBinding(plan),
        ...(shadowTarget ? { namespace: shadowTarget.contextId } : {}),
      }),
    );
    if (observed.status === "OBSERVED") closedContexts = observed.value;
  }
  const browser = plan.pairedOnly ? null : await chromium.launch({ headless: true });
  const evidence = {
    version: 1,
    baseSha: plan.baseSha,
    sourceDigest: plan.sourceDigest,
    contractDigest: plan.contractDigest,
    ...(plan.exception
      ? { exception: plan.exception, exceptionPreparationReservation: exceptionLease.preparationReservation }
      : {}),
    ownerAcceptance: "NOT_CLAIMED",
    artifacts: [],
    journeys: [],
    reviews: [],
    ...(shadowTarget
      ? {
          partialContext: {
            mode: "SHADOW_SINGLE_CONTEXT",
            contextId: shadowTarget.contextId,
            ordinal: shadowTarget.ordinal,
            qualification: false,
            reuseAuthorized: false,
          },
        }
      : {}),
  };
  const authenticatedStates = new Map(authenticationEntries);
  try {
    const sc07Fixtures = plan.contracts.some(
      ({ id, experience }) => id === SC07_CONTRACT && experience.fixtureProfile === SC07_PROFILE,
    )
      ? await readSc07ReplayFixture(root, plan.candidateSha)
      : null;
    for (const contract of plan.pairedOnly ? [] : plan.contracts) {
      for (const device of contract.experience.devices) {
        if (!EXPERIENCE_VIEWPORTS[device]) fail("VIEWPORT_UNSUPPORTED");
        for (const journey of contract.experience.journeys) {
          for (const role of journey.roles)
            for (const motionMode of plan.localProof === CROSSDECK_R3.id
              ? [plan.localProofMotionMode]
              : contract.experience.motion
                ? ["NORMAL", "REDUCED"]
                : ["REDUCED"]) {
              const diagnosticContext = { contractId: contract.id, journeyId: journey.id, device, role, motionMode };
              if (
                shadowTarget &&
                closedContextIdentity({ ...diagnosticContext, viewport: EXPERIENCE_VIEWPORTS[device] }) !==
                  shadowTarget.contextId
              )
                continue;
              const progress = (event, operation) =>
                experienceDiagnostic(diagnosticStartedAt, event, diagnosticContext, operation);
              progress("context.start");
              const roleSetup = role === "ANONYMOUS" ? null : contract.experience.roleSetup?.[role];
              const sc07 =
                sc07Fixtures && contract.id === SC07_CONTRACT
                  ? resolveSc07ReplayContext(
                      journey,
                      roleSetup,
                      sc07Fixtures[device],
                      process.env.SC07_EXPERIENCE_PASSWORD,
                    )
                  : null;
              const setup = sc07?.setup ?? roleSetup;
              const authenticationResume = roleSetupAuthenticationResume(setup);
              const authenticationKey = authenticationResume
                ? digest(Buffer.from(JSON.stringify({ role, entryPoint: setup.entryPoint, steps: setup.steps })))
                : null;
              const authenticatedState = authenticationKey ? authenticatedStates.get(authenticationKey) : null;
              let authenticatedEntryVerified = Boolean(authenticatedState);
              const context = await browser.newContext({
                baseURL,
                viewport: EXPERIENCE_VIEWPORTS[device],
                reducedMotion: motionMode === "REDUCED" ? "reduce" : "no-preference",
                recordVideo: { dir: rawRecordings ?? artifactRoot },
                ...((authenticatedState ?? storageState) ? { storageState: authenticatedState ?? storageState } : {}),
              });
              await context.tracing.start({ screenshots: true, snapshots: true });
              const page = await context.newPage();
              const contextArtifactStart = evidence.artifacts.length;
              try {
                if (role === "ANONYMOUS" && storageState) fail("ANONYMOUS_ROLE_STATE_MISMATCH");
                if (role !== "ANONYMOUS") {
                  if (!setup?.witness || (!storageState && !authenticatedState && !setup.steps?.length))
                    fail("ISOLATED_ROLE_FIXTURE_REQUIRED");
                  if (authenticatedState) {
                    progress("operation.start", { actionKind: "navigate-authenticated-entry" });
                    await page.goto(authenticationResume.entryPoint);
                    progress("operation.result", { actionKind: "navigate-authenticated-entry" });
                  } else {
                    progress("operation.start", { actionKind: "navigate-setup-entry" });
                    await page.goto(setup.entryPoint ?? contract.experience.entryPoint);
                    progress("operation.result", { actionKind: "navigate-setup-entry" });
                  }
                  const setupSteps = setup.steps ?? [];
                  for (
                    let stepIndex = authenticatedState ? authenticationResume.stepCount : 0;
                    stepIndex < setupSteps.length;
                    stepIndex++
                  ) {
                    const step = setupSteps[stepIndex];
                    const target = page.getByRole(step.role, { name: step.name, exact: true });
                    if (step.action === "fill") {
                      progress("operation.start", { stepIndex, actionKind: "fill" });
                      await target.fill(step.valueFrom ? process.env[step.valueFrom] : step.value);
                      progress("operation.result", { stepIndex, actionKind: "fill" });
                    } else if (step.action === "click") {
                      progress("operation.start", { stepIndex, actionKind: "click" });
                      await target.click();
                      progress("operation.result", { stepIndex, actionKind: "click" });
                    } else {
                      progress("operation.start", { stepIndex, actionKind: "wait" });
                      await target.waitFor({ state: "visible" });
                      progress("operation.result", { stepIndex, actionKind: "wait" });
                    }
                    if (
                      authenticationResume &&
                      !authenticatedState &&
                      stepIndex === authenticationResume.stepCount - 1
                    ) {
                      progress("operation.start", { stepIndex, actionKind: "wait-authenticated-destination" });
                      await page.waitForURL(
                        (destination) =>
                          destination.origin === url.origin &&
                          !["/sign-in", "/player/sign-in"].includes(destination.pathname),
                        { waitUntil: "domcontentloaded" },
                      );
                      const destination = new URL(page.url());
                      authenticatedEntryVerified =
                        `${destination.pathname}${destination.search}${destination.hash}` ===
                        authenticationResume.entryPoint;
                      progress("operation.result", { stepIndex, actionKind: "wait-authenticated-destination" });
                    }
                  }
                  progress("operation.start", { actionKind: "witness" });
                  await page
                    .getByRole(setup.witness.role, { name: setup.witness.name, exact: true })
                    .filter({ hasText: setup.witness.text })
                    .waitFor({ state: "visible" });
                  progress("operation.result", { actionKind: "witness" });
                  if (authenticationKey && !authenticatedState && authenticatedEntryVerified) {
                    const state = await context.storageState();
                    // Reuse only the authenticated cookies; each journey starts with fresh UI layout state.
                    authenticatedStates.set(authenticationKey, { cookies: state.cookies, origins: [] });
                  }
                }
                progress("operation.start", { actionKind: "navigate-journey-entry" });
                await page.goto(journey.entryPoint ?? contract.experience.entryPoint);
                progress("operation.result", { actionKind: "navigate-journey-entry" });
                const observed = await runExperienceJourney({
                  page,
                  baseURL,
                  contract,
                  journey: sc07?.journey ?? journey,
                  device,
                  artifactRoot,
                  root,
                  role,
                  motionMode,
                  accessibilityCheck: async () => {
                    const a11y = await new AxeBuilder({ page }).analyze();
                    return {
                      axeSerious: a11y.violations
                        .filter((violation) => ["critical", "serious"].includes(violation.impact))
                        .map((violation) => violation.id),
                      overflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
                    };
                  },
                });
                const a11y = await new AxeBuilder({ page }).analyze();
                observed.result.roleVerified = true;
                observed.result.accessibility.axeSerious = [
                  ...new Set([
                    ...observed.result.accessibility.states.flatMap((state) => state.axeSerious),
                    ...a11y.violations
                      .filter((violation) => ["critical", "serious"].includes(violation.impact))
                      .map((violation) => violation.id),
                  ]),
                ];
                evidence.artifacts.push(...observed.captures);
                evidence.journeys.push(observed.result);
                const tracePath = path.join(
                  artifactRoot,
                  `${contract.id}-${journey.id}-${device}-${role}-${motionMode}.trace.zip`,
                );
                await context.tracing.stop({ path: tracePath });
                evidence.artifacts.push({
                  id: `${contract.id}-${journey.id}-${device}-${role}-${motionMode}-trace`,
                  path: relative(root, tracePath),
                  sha256: digest(await readFile(tracePath)),
                  type: "trace",
                  origin: "ACTUAL_APPLICATION",
                  contractId: contract.id,
                  device,
                  role,
                  motionMode,
                });
                const video = page.video();
                await context.close();
                let videoPath = await video.path();
                const recordingSource = rawRecordings ? relative(root, videoPath) : undefined;
                if (rawRecordings) {
                  const selected = await copyDeclaredCaptureFile({
                    root,
                    rawDirectory: rawRecordings,
                    source: videoPath,
                    destination: path.join(artifactRoot, path.basename(videoPath)),
                    kind: "recording",
                    binding: rawCaptureBinding(plan),
                  });
                  videoPath = path.join(root, selected.path);
                }
                evidence.artifacts.push({
                  id: `${contract.id}-${journey.id}-${device}-${role}-${motionMode}-recording`,
                  path: relative(root, videoPath),
                  sha256: digest(await readFile(videoPath)),
                  type: "recording",
                  origin: "ACTUAL_APPLICATION",
                  contractId: contract.id,
                  device,
                  role,
                  motionMode,
                });
                if (closedContexts) {
                  const observation = await observeClosedContextShadow(() =>
                    closedContexts.append({
                      context: { ...diagnosticContext, viewport: EXPERIENCE_VIEWPORTS[device] },
                      artifacts: evidence.artifacts.slice(contextArtifactStart),
                      journey: observed.result,
                      recordingSource,
                    }),
                  );
                  if (observation.status !== "OBSERVED") closedContexts = null;
                }
              } finally {
                await context.close();
              }
              progress("context.result");
            }
        }
      }
    }
  } finally {
    await browser?.close();
  }
  const paired = await producePairedEvidence({ root, plan, baseURL, outputDirectory, rawOutputDirectory });
  if (paired) {
    evidence.artifacts.push(...paired.artifacts);
    evidence.pairedEvidence = paired.pairedEvidence;
  }
  await writeFile(path.join(artifactRoot, "capture.json"), JSON.stringify(evidence, null, 2) + "\n");
  await writeExperienceReviewPackets({ plan, evidence, artifactRoot });
  if (shadowTarget) {
    const bytes = Buffer.from(JSON.stringify([...authenticatedStates]));
    if (bytes.length > 2 * 1024 * 1024) fail("SHADOW_CONTEXT_STATE_INVALID");
    const directory = await createRawOutputDirectory({
      root,
      directory: path.resolve(root, rawOutputDirectory, `private-context-state-${shadowTarget.contextId}`),
    });
    const file = path.join(directory, "authentication-cache.json");
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    // State coordinates are available only to the shadow parent, never serialized
    // into capture.json/review packets or published as media/evidence artifacts.
    Object.defineProperty(evidence, "shadowPrivateState", {
      value: Object.freeze({
        path: file,
        bytes: bytes.length,
        sha256: digest(bytes),
        qualification: false,
        reuseAuthorized: false,
      }),
    });
  }
  return evidence;
}
export async function writeExperienceReviewPackets({ plan, evidence, artifactRoot }) {
  for (const contract of plan.contracts) {
    const artifacts = evidence.artifacts.filter((artifact) => artifact.contractId === contract.id);
    const packet = {
      objective: contract.experience.objective,
      contract,
      sourceDigest: plan.sourceDigest,
      artifacts,
      ...(contract.experience.pairedEvidence ? { pairedEvidence: evidence.pairedEvidence } : {}),
      packetDigest: experienceDigest({
        sourceDigest: plan.sourceDigest,
        contract,
        artifacts: artifacts.map(({ id, sha256 }) => ({ id, sha256 })),
        ...(contract.experience.pairedEvidence ? { pairedEvidence: evidence.pairedEvidence } : {}),
      }),
      instructions:
        "Inspect rendered images and recordings before source. Record concrete evidence for every dimension. Builder rationale is intentionally excluded. Return review JSON; do not infer owner acceptance.",
      reviewDimensions: REVIEW_DIMENSIONS,
      builderRationaleIncluded: false,
    };
    await writeFile(
      path.join(artifactRoot, `${contract.id}-review-packet.json`),
      JSON.stringify(packet, null, 2) + "\n",
    );
  }
}

async function main() {
  const options = Object.fromEntries(
    process.argv.slice(2).reduce((pairs, value, index, values) => {
      if (value.startsWith("--")) pairs.push([value.slice(2), values[index + 1]]);
      return pairs;
    }, []),
  );
  const root = path.resolve(options.workspace ?? process.cwd());
  if (options["run-server"]) {
    const plan = JSON.parse(await readFile(options["run-server"], "utf8"));
    await assertExceptionExecution({ root, plan, kind: "experience" });
    const profile = browserSuiteProfiles[plan.fixtureProfile ?? "generic"];
    if (!profile || profile.dedicatedRunner) fail("PROFILE_ADAPTER_REQUIRED");
    const receipt = await runBrowserAuthority({
      root,
      executionTimeoutMs: PREPARATION_PHASES.CAPTURE,
      browserArguments: [],
      browserScriptArguments: [fileURLToPath(import.meta.url), "--workspace", root, "--replay", options["run-server"]],
      fixtureArguments: profile.fixtureArguments ?? [],
      fixtureProject: profile.fixtureProject ?? "chromium",
      environment: process.env,
    });
    await writeBrowserDiagnosticReceipt(root, "browser-runtime.json", receipt);
    await writeBrowserReceiptAndExit(receipt);
    return;
  }
  if (options.replay) {
    const plan = JSON.parse(await readFile(options.replay, "utf8"));
    await captureProductExperience({
      root,
      plan,
      baseURL: process.env.PLAYWRIGHT_BASE_URL,
      outputDirectory: plan.outputDirectory ?? "artifacts/sounding-line/product-experience-replay",
    });
    return;
  }
  const baseSha = options.base;
  const candidateSha = options.candidate;
  if (!baseSha || !candidateSha) fail("EXACT_SOURCE_REQUIRED");
  const changedPaths = experienceChangedPaths(root, baseSha, candidateSha);
  const plan = planProductExperience({ root, baseSha, candidateSha, changedPaths });
  if (options.plan) {
    process.stdout.write(JSON.stringify(plan, null, 2) + "\n");
    return;
  }
  const evidence = await captureProductExperience({
    root,
    plan,
    baseURL: options.url,
    outputDirectory: options.output ?? "Development_Docs/Testing/Product_Experience/evidence",
    storageState: options["storage-state"],
  });
  process.stdout.write(
    JSON.stringify({ status: "CAPTURED_REVIEW_REQUIRED", captures: evidence.artifacts?.length ?? 0 }) + "\n",
  );
}
export async function runTrustedExperienceReplay({
  root,
  plan,
  environment,
  validateReplay = true,
  diagnostics,
  onDiagnosticScope,
}) {
  const applicability = plan && Object.getOwnPropertyDescriptor(plan, "applicable");
  if (!applicability || !Object.hasOwn(applicability, "value") || !applicability.enumerable)
    fail("REPLAY_PLAN_INVALID");
  if (applicability.value !== true) {
    const descriptors = Object.getOwnPropertyDescriptors(plan);
    const keys = Reflect.ownKeys(descriptors);
    const graph = keys.length === 6;
    const allowed = new Set([
      "applicable",
      "classification",
      "contractIds",
      "affectedSurfaces",
      "transitivePaths",
      "uncertainty",
    ]);
    const canonicalArray = (value, empty) => {
      if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
      const entries = Object.getOwnPropertyDescriptors(value);
      const length = entries.length.value;
      if ((empty && length !== 0) || Reflect.ownKeys(entries).length !== length + 1) return false;
      for (let index = 0; index < length; index++) {
        const entry = entries[index];
        if (!entry || !entry.enumerable || !Object.hasOwn(entry, "value") || typeof entry.value !== "string")
          return false;
      }
      return true;
    };
    if (
      Array.isArray(plan) ||
      Object.getPrototypeOf(plan) !== Object.prototype ||
      applicability.value !== false ||
      ![3, 6].includes(keys.length) ||
      keys.some(
        (key) => !allowed.has(key) || !descriptors[key].enumerable || !Object.hasOwn(descriptors[key], "value"),
      ) ||
      !["BACKEND_ONLY", "DOCUMENTATION_ONLY", "INTERNAL_TOOLING", "TRUSTED_POLICY_NOT_YET_ACTIVATED"].includes(
        descriptors.classification?.value,
      ) ||
      !canonicalArray(descriptors.contractIds?.value, true) ||
      (graph &&
        (descriptors.classification.value === "TRUSTED_POLICY_NOT_YET_ACTIVATED" ||
          !canonicalArray(descriptors.affectedSurfaces?.value, true) ||
          !canonicalArray(descriptors.uncertainty?.value, true) ||
          !canonicalArray(descriptors.transitivePaths?.value, false)))
    )
      fail("REPLAY_PLAN_INVALID");
    return { status: "NOT_APPLICABLE" };
  }
  const exceptionLease = await withVerificationStage("REPLAY_ADMISSION", () =>
    assertExceptionExecution({
      root,
      plan,
      kind: "experience",
      environment: { ...process.env, ...environment },
      claim: true,
    }),
  );
  if (plan.paired)
    diagnostics ??= createBrowserDiagnosticSession(root, {
      baseSha: plan.baseSha,
      candidateSha: plan.candidateSha,
      planDigest: experienceDigest(plan),
    });
  diagnostics?.clearScope();
  const replayPath = path.join(root, "artifacts/sounding-line/product-experience-plan.json");
  await withVerificationStage("REPLAY_PLAN_DIRECTORY", () => mkdir(path.dirname(replayPath), { recursive: true }));
  await withVerificationStage("REPLAY_PLAN_WRITE", () => writeFile(replayPath, JSON.stringify(plan)));
  const profiles = plan.pairedOnly
    ? ["generic"]
    : [...new Set(plan.contracts.map((contract) => contract.experience.fixtureProfile ?? "generic"))];
  const isolatedEnvironment = { ...process.env, ...environment };
  if (exceptionLease) isolatedEnvironment.SOUNDING_LINE_EXCEPTION_LEASE = exceptionLease.lease;
  delete isolatedEnvironment[BROWSER_DIAGNOSTIC_CONTEXT];
  delete isolatedEnvironment.GH_TOKEN;
  delete isolatedEnvironment.GITHUB_TOKEN;
  const combined = {
    version: 1,
    baseSha: plan.baseSha,
    sourceDigest: plan.sourceDigest,
    contractDigest: plan.contractDigest,
    ...(plan.exception
      ? { exception: plan.exception, exceptionPreparationReservation: exceptionLease.preparationReservation }
      : {}),
    ownerAcceptance: "NOT_CLAIMED",
    artifacts: [],
    journeys: [],
    reviews: [],
  };
  const isolatedFixtures = [];
  for (const [profileIndex, profile] of profiles.entries()) {
    const diagnosticEnvironment = diagnostics?.beginScope();
    if (diagnosticEnvironment && onDiagnosticScope)
      await onDiagnosticScope(browserReceiptPaths(root, diagnosticEnvironment));
    if (!browserSuiteProfiles[profile] || browserSuiteProfiles[profile].dedicatedRunner)
      fail("PROFILE_ADAPTER_REQUIRED");
    const outputDirectory = `${plan.outputDirectory ?? "artifacts/sounding-line/product-experience-replay"}/${profile}`;
    const scopedPlan = {
      ...plan,
      fixtureProfile: profile,
      outputDirectory,
      contracts: plan.contracts.filter((contract) => (contract.experience.fixtureProfile ?? "generic") === profile),
    };
    await withVerificationStage("REPLAY_PROFILE_PLAN_WRITE", () => writeFile(replayPath, JSON.stringify(scopedPlan)));
    const databaseUrl = experienceDatabaseUrl(root, plan.candidateSha, profile);
    isolatedFixtures.push({ profile, databaseSha256: digest(databaseUrl) });
    const result = await withVerificationStage("REPLAY_PROFILE_PROCESS", () =>
      spawnSync(
        process.execPath,
        [
          path.join(path.dirname(fileURLToPath(import.meta.url)), "run-browser-suite.mjs"),
          "--profile",
          profile,
          "--candidate",
          plan.candidateSha,
          "--database-url",
          databaseUrl,
          "--experience-plan",
          replayPath,
          "--experience-runner",
          fileURLToPath(import.meta.url),
        ],
        {
          cwd: root,
          env: {
            ...isolatedEnvironment,
            ...(isolatedEnvironment[PREPARATION_CHANNEL] ? { [PREPARATION_PROFILE]: String(profileIndex + 1) } : {}),
            ...diagnosticEnvironment,
            ...(isolatedEnvironment[EXPERIENCE_RAW_OUTPUT]
              ? { [EXPERIENCE_RAW_OUTPUT]: `${isolatedEnvironment[EXPERIENCE_RAW_OUTPUT]}/${profile}` }
              : {}),
          },
          stdio: "inherit",
        },
      ),
    );
    if (result.status !== 0)
      throw observeVerificationFailure(
        "REPLAY_PROFILE_PROCESS",
        new Error("PRODUCT_EXPERIENCE_TRUSTED_REPLAY_FAILED"),
        { cause: result.error ?? result },
      );
    const captured = await withVerificationStage("REPLAY_CAPTURE_READ", async () =>
      JSON.parse(await readFile(path.join(root, outputDirectory, "capture.json"), "utf8")),
    );
    if (captured.pairedEvidence) {
      if (combined.pairedEvidence) fail("PAIRED_DUPLICATE_EXECUTION");
      const receiptEnvironment = { ...process.env, ...diagnosticEnvironment };
      await withVerificationStage("REPLAY_PAIRED_SEAL", async () =>
        sealPairedRuntime({
          root,
          evidence: captured,
          outputDirectory,
          runtime: await readBrowserDiagnosticReceipt(root, "browser-runtime.json", receiptEnvironment),
          profile: await readBrowserDiagnosticReceipt(root, "browser-suite-profile.json", receiptEnvironment),
        }),
      );
      combined.pairedEvidence = captured.pairedEvidence;
      await withVerificationStage("REPLAY_CAPTURE_WRITE", () =>
        writeFile(path.join(root, outputDirectory, "capture.json"), JSON.stringify(captured, null, 2) + "\n"),
      );
      await withVerificationStage("REPLAY_PAIRED_PACKETS", () =>
        writeExperienceReviewPackets({
          plan: scopedPlan,
          evidence: captured,
          artifactRoot: path.join(root, outputDirectory),
        }),
      );
    }
    combined.artifacts.push(...captured.artifacts);
    combined.journeys.push(...captured.journeys);
  }
  const capturePath = path.join(
    root,
    plan.outputDirectory ?? "artifacts/sounding-line/product-experience-replay",
    "capture.json",
  );
  // Capture preparation deliberately omits human review validation. Paired case
  // completeness and terminal cleanup are still mandatory before publication.
  emitPreparationPhase("VALIDATION");
  if (plan.paired) {
    await withVerificationStage("REPLAY_PAIRED_VALIDATE", () => {
      validateExperienceArtifacts({ root, plan, evidence: combined });
      validatePairedEvidence({ root, plan, evidence: combined, read: (file) => artifactBytes({ root, file }) });
    });
  }
  await withVerificationStage("REPLAY_CAPTURE_WRITE", () =>
    writeFile(capturePath, JSON.stringify(combined, null, 2) + "\n"),
  );
  await withVerificationStage("REPLAY_REVIEW_PACKETS", () =>
    writeExperienceReviewPackets({ plan, evidence: combined, artifactRoot: path.dirname(capturePath) }),
  );
  if (validateReplay) {
    combined.reviews = plan.evidencePath
      ? (revisionJson(root, plan.candidateSha, plan.evidencePath, true)?.reviews ?? [])
      : [];
    await withVerificationStage("REPLAY_EVIDENCE_VALIDATE", () =>
      validateExperienceEvidence({ root, plan, evidence: combined, automatedOnly: true }),
    );
  }
  return {
    status: "PASS",
    sourceDigest: plan.sourceDigest,
    profiles,
    capturePath,
    ...(plan.localProof === CROSSDECK_R3.id ? { isolatedFixtures } : {}),
  };
}
export function experienceDatabaseUrl(root, candidateSha, profile, now = new Date()) {
  const stamp = now.toISOString().replaceAll(/[-:TZ.]/gu, "");
  const filename = `validation-isolated-${stamp.slice(0, 8)}-${stamp.slice(8)}-${randomBytes(16).toString("hex")}.db`;
  return `file:${path.join(root, "artifacts/sounding-line", `${profile}-${candidateSha.slice(0, 12)}`, filename).replaceAll("\\", "/")}`;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
