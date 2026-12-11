// @sounding-line-registration owner=project-crossdeck suite=unit.crossdeck contracts=crossdeck.phase2.continuity
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import { crossdeckFixture } from "./test-fixture";
import { createCrossdeckSyncService } from "./sync-service";
import { committedChanges } from "./notifications";
import {
  commandSchema,
  GESTURE_DECISION_MS,
  GESTURE_TTL_MS,
  HANDOFF_TTL_MS,
  type ObjectRef,
  type SyncCommand,
} from "./sync-contracts";
import { STALE_MS } from "./contracts";
import { createCrossdeckPhase2Packs } from "./lab-phase2";
import { createCrossdeckPhase3Packs, crossdeckAirHandoffScenario } from "./lab-phase3";
import { createChartGestureFixture } from "./chart-gesture-test-fixture";
import { SextantHaptics } from "@/sextant/haptics";
import { runDeviceLabScenario } from "@/device-lab/runner";
import { loadDeviceLabRegistry } from "@/device-lab/registry";
import { deviceLabSourceIdentity } from "../../scripts/device-lab/source";

let f: Awaited<ReturnType<typeof crossdeckFixture>>;
let target: string;
let sync: ReturnType<typeof createCrossdeckSyncService>;
const ref = (family: ObjectRef["family"] = "ARTIFACT"): ObjectRef => ({
  family,
  objectId: family.toLowerCase(),
  version: "draft:unknown",
});
const snapshot = () => ({
  schemaVersion: 1,
  tale: { id: f.tale.id, title: "Synthetic", slug: "synthetic" },
  assets: [],
  chapters: [
    {
      id: "chapter",
      blocks: [
        {
          id: "artifact",
          blockType: "artifactReveal",
          title: "Chart relic",
          chapterId: "chapter",
          configuration: { text: "A released relic", crossdeck: { visibility: "CREW" } },
          connections: [],
        },
        {
          id: "note",
          blockType: "captainsNote",
          title: "Private note",
          chapterId: "chapter",
          configuration: { text: "Synthetic private note", creatorNotes: "must not escape" },
          connections: [],
        },
        {
          id: "map",
          blockType: "livingChart",
          title: "Released map",
          chapterId: "chapter",
          configuration: {},
          connections: [],
        },
        {
          id: "hidden",
          blockType: "artifactReveal",
          title: "Hidden relic",
          chapterId: "chapter",
          configuration: {},
          connections: [],
        },
      ],
    },
  ],
});
beforeAll(async () => {
  f = await crossdeckFixture();
  const result = await f.service.act(f.receiver, f.claim(await f.challenge()));
  if (!("surface" in result) || !result.surface) throw new Error("TARGET_MISSING");
  target = result.surface.surfaceId;
  await f.db.taleSession.update({
    where: { id: f.voyage.id },
    data: { previewSnapshot: JSON.stringify(snapshot()), currentBlockId: "artifact", currentChapterId: "chapter" },
  });
  for (const id of ["artifact", "note", "map"])
    await f.db.revealState.create({ data: { playthroughId: f.voyage.id, contentType: "BLOCK", contentKey: id } });
  sync = createCrossdeckSyncService(f.db, f.now);
}, 120_000);
beforeEach(async () => {
  await f.db.crossdeckDeck.deleteMany();
  await f.db.accountSession.updateMany({ data: { revokedAt: null } });
  await f.db.crossdeckSurfaceSession.updateMany({
    data: { lifecycle: "ACTIVE", lastSeenAt: f.now(), role: "PRIMARY_STORY", revokedAt: null },
  });
  await f.db.taleSession.update({
    where: { id: f.voyage.id },
    data: { publishedVersionId: null, previewSnapshot: JSON.stringify(snapshot()), currentBlockId: "artifact" },
  });
});
afterAll(async () => {
  await f?.cleanup();
});
async function command(side: "source" | "target", payload: SyncCommand["payload"], messageId = randomUUID()) {
  const actor = side === "source" ? f.actor : f.receiver;
  const surfaceId = side === "source" ? f.source : target;
  const read = await sync.read(actor, f.voyage.id, surfaceId);
  return sync.command(
    actor,
    commandSchema.parse({
      messageId,
      surfaceId,
      voyageId: f.voyage.id,
      sequence: read.nextSequence,
      payloadSchemaVersion: 1,
      payload,
    }),
  );
}
async function offer(
  mode: "MOVE_FOCUS" | "MOVE_CUSTODY" | "MIRROR" | "OPEN_COMPANION" | "SEND_VIEW" = "MOVE_FOCUS",
  family: ObjectRef["family"] = "ARTIFACT",
) {
  const next = await command("source", {
    action: "send",
    targetId: target,
    object: ref(family),
    context: { blockId: family.toLowerCase(), readingPosition: 0.6 },
    mode,
    privateConfirmed: true,
  });
  return next.handoffs.at(-1)!;
}
describe("camera-directed Chart handoff", () => {
  let editionId: string;
  const chart = () => ({ ...ref("MAP"), version: editionId });

  beforeAll(async () => {
    const contentSnapshot = JSON.stringify(snapshot());
    const edition = await f.db.publishedTaleVersion.create({
      data: {
        taleId: f.tale.id,
        versionNumber: 1,
        versionLabel: "Chart gesture fixture",
        publishedBy: f.tale.creatorId,
        contentSnapshot,
        checksum: createHash("sha256").update(contentSnapshot).digest("hex"),
      },
    });
    editionId = edition.id;
  });

  beforeEach(async () => {
    await f.db.taleSession.update({
      where: { id: f.voyage.id },
      data: { publishedVersionId: editionId, previewSnapshot: null },
    });
  });
  const arm = async () => {
    const next = await command("source", { action: "gesture-arm", object: chart(), context: { blockId: "map" } });
    expect(next.handoffs).toEqual([]);
    expect(next.gesture?.receiverCount).toBe(0);
    return next.gesture!.id;
  };
  it("requires a fresh pickup before a newly paired screen can claim the Chart", async () => {
    const gestureId = await arm();
    const extra = await f.service.act(f.receiver, f.claim(await f.challenge()));
    if (!("surface" in extra) || !extra.surface) throw new Error("New receiver missing");
    const surfaceId = extra.surface.surfaceId;
    const claim = (id: string) =>
      sync.command(f.receiver, {
        messageId: randomUUID(),
        surfaceId,
        voyageId: f.voyage.id,
        sequence: 1,
        payloadSchemaVersion: 1,
        payload: { action: "gesture-receive", gestureId: id },
      });

    expect((await sync.read(f.receiver, f.voyage.id, surfaceId)).gesture).toBeUndefined();
    await expect(claim(gestureId)).rejects.toMatchObject({ status: 409 });
    await command("target", { action: "gesture-receive", gestureId });
    expect((await sync.read(f.actor, f.voyage.id, f.source)).gesture?.receiverCount).toBe(1);

    await command("source", { action: "gesture-cancel", gestureId });
    const freshId = await arm();
    expect((await sync.read(f.receiver, f.voyage.id, surfaceId)).gesture?.id).toBe(freshId);
    await claim(freshId);
    expect((await sync.read(f.actor, f.voyage.id, f.source)).gesture?.receiverCount).toBe(1);
  });

  it("keeps the held Chart when a competing pickup refers to the wrong edition", async () => {
    const gestureId = await arm();
    await expect(
      command("target", {
        action: "gesture-arm",
        object: { ...chart(), version: "wrong-edition" },
        context: { blockId: "map" },
      }),
    ).rejects.toThrow();
    expect((await sync.read(f.actor, f.voyage.id, f.source)).gesture?.id).toBe(gestureId);
  });

  it("rejects a competing valid grab deterministically, including exact command replays", async () => {
    const gestureId = await arm();
    const before = await sync.read(f.receiver, f.voyage.id, target);
    const input = commandSchema.parse({
      messageId: randomUUID(),
      surfaceId: target,
      voyageId: f.voyage.id,
      sequence: before.nextSequence,
      payloadSchemaVersion: 1,
      payload: { action: "gesture-arm", object: chart(), context: { blockId: "map" } },
    });
    const rejection = {
      status: 409,
      message: "The Chart stayed put. Two screens tried to pick it up. Pick it up again on one screen or use Send.",
    };
    await expect(sync.command(f.receiver, input)).rejects.toMatchObject(rejection);
    const retired = await sync.read(f.actor, f.voyage.id, f.source);
    expect(retired.gesture).toBeUndefined();
    expect(retired.handoffs).toEqual([]);
    await expect(sync.command(f.receiver, input)).rejects.toMatchObject(rejection);
    expect((await sync.read(f.receiver, f.voyage.id, target)).nextSequence).toBe(before.nextSequence + 1);
    await expect(command("target", { action: "gesture-receive", gestureId })).rejects.toThrow();

    const freshId = await arm();
    expect(freshId).not.toBe(gestureId);
    await expect(sync.command(f.receiver, input)).rejects.toMatchObject(rejection);
    expect((await sync.read(f.actor, f.voyage.id, f.source)).gesture?.id).toBe(freshId);
  });

  it("uses an authorized receiver's release as acceptance and waits for its separate acknowledgement", async () => {
    const intentOpenedAt = f.now().toISOString();
    const sourceGrabObservedAt = new Date(f.now().getTime() - 72).toISOString();
    const started = await command("source", {
      action: "gesture-arm",
      object: chart(),
      context: { blockId: "map" },
      cameraObservedAt: sourceGrabObservedAt,
    });
    const gestureId = started.gesture!.id;
    const visible = (await sync.read(f.receiver, f.voyage.id, target)).gesture;
    expect(visible?.id).toBe(gestureId);
    expect(visible).not.toHaveProperty("object");
    expect(visible).not.toHaveProperty("receiverCount");
    await expect(command("source", { action: "gesture-receive", gestureId })).rejects.toThrow();
    f.advance(300);
    const receiverClaimedAt = f.now().toISOString();
    // The receiving camera clock is independent of the source and the server.
    const releaseObservedAt = new Date(f.now().getTime() - 978).toISOString();
    await command("target", { action: "gesture-receive", gestureId, cameraObservedAt: releaseObservedAt });
    f.advance(100);
    await command("target", { action: "gesture-receive", gestureId, cameraObservedAt: f.now().toISOString() });
    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow();
    f.advance(GESTURE_DECISION_MS);
    const sent = await command("source", { action: "gesture-send", gestureId });
    expect(sent.gesture).toBeUndefined();
    expect(sent.handoffs).toMatchObject([
      {
        id: gestureId,
        targetId: target,
        state: "COMMITTED",
        mode: "SEND_VIEW",
        requestedAt: f.now().toISOString(),
        gestureTiming: { intentOpenedAt, receiverClaimedAt, sourceGrabObservedAt, releaseObservedAt },
      },
    ]);
    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow();
    const received = await command("target", { action: "acknowledge", handoffId: gestureId });
    expect(received.handoffs[0].state).toBe("ACKNOWLEDGED");
    expect(received.presentations[0]).toMatchObject({ object: chart(), custody: f.source });
  });

  it("runs the registered Air Handoff in Device Lab D0", async () => {
    const pulses: number[][] = [];
    let outputActive = false;
    const haptics = new SextantHaptics(
      {
        tier: "BASIC",
        execute(pattern) {
          outputActive = true;
          pulses.push([...pattern]);
          return true;
        },
        cancel() {
          outputActive = false;
        },
      },
      () => f.now().getTime(),
    );
    const consumerId = "crossdeck-device-lab";
    const deck = { membershipId: f.member.id };
    const packs = createCrossdeckPhase3Packs("D0", {
      async execute({ signal }) {
        signal.throwIfAborted();
        const before = await f.counts();
        const source = createChartGestureFixture();
        for (const at of [10, 80, 150]) expect(source(at, "open")).toBe("ACQUIRING");
        expect(source(220, "open")).toBe("READY");
        for (const at of [290, 360]) expect(source(at, "fist")).toBe("GRASP_ARMED");
        expect(source(430, "fist")).toBe("HELD");
        const gestureId = await arm();
        expect(
          haptics.request({ consumerId, cue: "TICK", purpose: "Chart picked up", fallback: "Chart in hand" }).state,
        ).toBe("REQUESTED");
        haptics.cancelConsumer(consumerId);

        const receiver = createChartGestureFixture(true);
        for (const at of [10, 80, 150]) expect(receiver(at, "fist")).toBe("ACQUIRING");
        expect(receiver(220, "fist")).toBe("HELD");
        for (const at of [290, 360]) expect(receiver(at, "open")).toBe("HELD");
        expect(receiver(430, "open")).toBe("RELEASED");
        expect(receiver(500, "open")).toBeNull();
        const claimed = await command("target", { action: "gesture-receive", gestureId });
        expect(claimed.handoffs).toEqual([]);

        signal.throwIfAborted();
        f.advance(GESTURE_DECISION_MS);
        const sent = await command("source", { action: "gesture-send", gestureId });
        expect(sent.handoffs).toMatchObject([
          { id: gestureId, targetId: target, state: "COMMITTED", mode: "SEND_VIEW" },
        ]);
        expect(pulses).toEqual([[15]]);
        const received = await command("target", { action: "acknowledge", handoffId: gestureId });
        expect(received.handoffs).toMatchObject([{ id: gestureId, state: "ACKNOWLEDGED" }]);
        expect(received.presentations).toMatchObject([{ object: chart(), custody: f.source }]);
        expect(
          haptics.request({ consumerId, cue: "CONFIRM", purpose: "Chart delivery confirmed", fallback: "Chart open" })
            .state,
        ).toBe("REQUESTED");
        expect(pulses).toEqual([[15], [25, 40, 25]]);
        expect(await f.counts()).toEqual(before);
        return {
          assertions: [
            { id: "crossdeck.phase2.continuity", state: "PASS" },
            { id: "crossdeck.air-handoff.pinned-chart-acknowledged", state: "PASS" },
            { id: "crossdeck.air-handoff.synthetic-haptic-feedback", state: "PASS" },
          ],
          unsupportedCapabilities: [],
          artifacts: [],
        };
      },
      async cleanup() {
        haptics.dispose();
        await f.db.crossdeckDeck.deleteMany({ where: deck });
        const remainingResources = outputActive ? ["synthetic-haptic-output"] : [];
        if (await f.db.crossdeckDeck.count({ where: deck })) remainingResources.push("owned-deck-fixture");
        return {
          result: remainingResources.length ? "FAIL" : "PASS",
          ownedResources: ["synthetic-haptic-output", "owned-deck-fixture"],
          remainingResources,
        };
      },
    });
    const registry = loadDeviceLabRegistry();
    const receipt = await runDeviceLabScenario(packs, crossdeckAirHandoffScenario, {
      source: await deviceLabSourceIdentity(),
      baseSha: registry.repositoryBaseline,
      tier: "D0",
      profile: "synthetic",
      hostOs: process.platform,
      runtimeVersion: process.version,
      capabilitySnapshot: ["surface.handoff", "perception.visual-evidence", "device.haptics"],
    });
    await mkdir("artifacts/crossdeck", { recursive: true });
    await writeFile("artifacts/crossdeck/crossdeck.air-handoff-D0.json", JSON.stringify(receipt, null, 2));
    expect(receipt.passFailDisposition, JSON.stringify(receipt)).toBe("PASS");
    expect(receipt.evidenceClass).toBe("PROVIDER_SIMULATION_PROVEN");
  }, 120_000);

  it("ends a held Chart when the source backgrounds, even if the camera cancellation never arrives", async () => {
    const gestureId = await arm();
    const claim = await command("target", { action: "gesture-receive", gestureId });
    await f.db.crossdeckSurfaceSession.update({
      where: { surfaceId: f.source },
      data: { lifecycle: "BACKGROUND" },
    });

    await expect(
      sync.command(f.receiver, {
        messageId: randomUUID(),
        surfaceId: target,
        voyageId: f.voyage.id,
        sequence: claim.nextSequence,
        payloadSchemaVersion: 1,
        payload: { action: "gesture-receive", gestureId },
      }),
    ).rejects.toThrow("There is no Chart waiting for this device.");
    await f.db.crossdeckSurfaceSession.update({
      where: { surfaceId: f.source },
      data: { lifecycle: "ACTIVE" },
    });
    f.advance(GESTURE_DECISION_MS);
    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow("The Chart gesture ended.");
    expect((await sync.read(f.actor, f.voyage.id, f.source)).handoffs).toEqual([]);
    expect(await arm()).not.toBe(gestureId);
  });

  it("retires the old arm through a background heartbeat even if the source returns before the next sync", async () => {
    const gestureId = await arm();
    await command("target", { action: "gesture-receive", gestureId });

    await f.service.act(f.actor, { action: "heartbeat", surfaceId: f.source, lifecycle: "BACKGROUND" });
    await f.service.act(f.actor, { action: "heartbeat", surfaceId: f.source, lifecycle: "ACTIVE" });
    f.advance(GESTURE_DECISION_MS);

    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow("The Chart gesture ended.");
    expect((await sync.read(f.receiver, f.voyage.id, target)).gesture).toBeUndefined();
    expect((await sync.read(f.actor, f.voyage.id, f.source)).handoffs).toEqual([]);
    expect(await arm()).not.toBe(gestureId);
  });

  it("withdraws a released claim from the receiver when the source account session is revoked", async () => {
    const gestureId = await arm();
    await command("target", { action: "gesture-receive", gestureId });
    await f.db.accountSession.update({ where: { id: f.desktop.id }, data: { revokedAt: f.now() } });

    const receiver = await sync.read(f.receiver, f.voyage.id, target);
    expect(receiver.gesture).toBeUndefined();
    expect(receiver.handoffs).toEqual([]);
  });

  it("requires a published Chart even when the draft is available for manual send", async () => {
    await f.db.taleSession.update({
      where: { id: f.voyage.id },
      data: { publishedVersionId: null, previewSnapshot: JSON.stringify(snapshot()) },
    });
    const object = ref("MAP");
    await expect(command("source", { action: "gesture-arm", object, context: { blockId: "map" } })).rejects.toThrow(
      "Open a released Chart on your personal screen.",
    );
    expect((await sync.read(f.receiver, f.voyage.id, target)).gesture).toBeUndefined();
    expect((await offer("SEND_VIEW", "MAP")).state).toBe("OFFERED");
  });

  it("signals a fresh authoritative state when a claiming receiver backgrounds and returns between syncs", async () => {
    const gestureId = await arm();
    const claim = await command("target", { action: "gesture-receive", gestureId });

    const revisions: number[] = [];
    const unsubscribe = committedChanges.subscribe(f.actor.accountId, f.voyage.id, (revision) => {
      revisions.push(revision);
    });
    try {
      await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "BACKGROUND" });
      await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "ACTIVE" });
      expect(revisions).toEqual([claim.revision + 1]);
      const persisted = await f.db.crossdeckDeck.findFirstOrThrow();
      expect(persisted.revision).toBe(revisions[0]);
      expect(JSON.parse(persisted.state).gesture).toBeUndefined();
    } finally {
      unsubscribe();
    }
    f.advance(GESTURE_DECISION_MS);

    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow("The Chart gesture ended.");
    expect((await sync.read(f.actor, f.voyage.id, f.source)).handoffs).toEqual([]);
    expect(await arm()).not.toBe(gestureId);
  });

  it("ends the gesture instead of selecting the remaining claimant after a receiver session is revoked", async () => {
    const extra = await f.service.act(f.actor, f.claim(await f.challenge()));
    if (!("surface" in extra) || !extra.surface) throw new Error("Second receiver missing");
    const gestureId = await arm();
    await command("target", { action: "gesture-receive", gestureId });
    await sync.command(f.actor, {
      messageId: randomUUID(),
      surfaceId: extra.surface.surfaceId,
      voyageId: f.voyage.id,
      sequence: 1,
      payloadSchemaVersion: 1,
      payload: { action: "gesture-receive", gestureId },
    });

    await f.db.accountSession.update({ where: { id: f.phone.id }, data: { revokedAt: f.now() } });
    f.advance(GESTURE_DECISION_MS);
    await expect(
      command("source", { action: "gesture-send", gestureId, targetId: extra.surface.surfaceId }),
    ).rejects.toMatchObject({ status: 409, message: "The Chart gesture ended." });
    const source = await sync.read(f.actor, f.voyage.id, f.source);
    expect(source.gesture).toBeUndefined();
    expect(source.handoffs).toEqual([]);
  });

  it("keeps a valid release when a device that did not claim it goes away", async () => {
    const extra = await f.service.act(f.actor, f.claim(await f.challenge()));
    if (!("surface" in extra) || !extra.surface) throw new Error("Other device missing");
    const gestureId = await arm();
    await command("target", { action: "gesture-receive", gestureId });

    await f.service.act(f.actor, { action: "heartbeat", surfaceId: extra.surface.surfaceId, lifecycle: "BACKGROUND" });
    f.advance(GESTURE_DECISION_MS);
    const sent = await command("source", { action: "gesture-send", gestureId });

    expect(sent.handoffs).toMatchObject([{ id: gestureId, targetId: target, state: "COMMITTED", mode: "SEND_VIEW" }]);
  });

  it("refuses ambiguous releases even if one receiver advertises nearby ranging", async () => {
    const claim = f.claim(await f.challenge());
    const extra = await f.service.act(f.receiver, {
      ...claim,
      capabilities: {
        ...claim.capabilities,
        sextant: {
          "sextant.nearby.uwb.range": {
            support: "SUPPORTED",
            availability: "AVAILABLE",
            permission: "GRANTED",
            calibration: "GOOD",
            quality: "HIGH",
            freshness: "FRESH",
            lifecycle: "FOREGROUND_ONLY",
          },
        },
      },
    });
    if (!("surface" in extra) || !extra.surface) throw new Error("Second receiver missing");
    const observer = await f.service.act(f.actor, f.claim(await f.challenge()));
    if (!("surface" in observer) || !observer.surface) throw new Error("Third receiver missing");
    const gestureId = await arm();
    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow();
    await command("target", { action: "gesture-receive", gestureId });
    expect((await sync.read(f.actor, f.voyage.id, f.source)).gesture?.receiverCount).toBe(1);
    await sync.command(f.receiver, {
      messageId: randomUUID(),
      surfaceId: extra.surface.surfaceId,
      voyageId: f.voyage.id,
      sequence: 1,
      payloadSchemaVersion: 1,
      payload: { action: "gesture-receive", gestureId },
    });
    f.advance(GESTURE_DECISION_MS);
    const next = await sync.read(f.actor, f.voyage.id, f.source);
    expect(next.gesture?.receiverCount).toBe(2);
    expect(next.gesture?.claimingReceiverIds).toEqual([target, extra.surface.surfaceId]);
    expect((await sync.read(f.receiver, f.voyage.id, target)).gesture).not.toHaveProperty("claimingReceiverIds");
    await expect(command("source", { action: "gesture-send", gestureId })).rejects.toThrow();
    await expect(
      command("source", { action: "gesture-send", gestureId, targetId: observer.surface.surfaceId }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await sync.read(f.actor, f.voyage.id, f.source)).handoffs).toEqual([]);

    const chosen = await command("source", { action: "gesture-send", gestureId, targetId: target });
    expect(chosen.gesture).toBeUndefined();
    expect(chosen.handoffs).toMatchObject([
      { id: gestureId, targetId: target, state: "OFFERED", mode: "SEND_VIEW", object: chart() },
    ]);
    const accepted = await command("target", { action: "accept", handoffId: gestureId });
    expect(accepted.handoffs[0].state).toBe("COMMITTED");
  });

  it("rejects private content, revoked targets, cancellations and expired arms", async () => {
    await expect(command("source", { action: "gesture-arm", object: ref("NOTE"), context: {} })).rejects.toThrow();
    const cancelled = await arm();
    await command("source", { action: "gesture-cancel", gestureId: cancelled });
    await expect(command("target", { action: "gesture-receive", gestureId: cancelled })).rejects.toThrow();
    const expired = await arm();
    f.advance(GESTURE_TTL_MS);
    await expect(command("target", { action: "gesture-receive", gestureId: expired })).rejects.toThrow();
    const revoked = await arm();
    await command("target", { action: "gesture-receive", gestureId: revoked });
    await f.db.accountSession.update({ where: { id: f.phone.id }, data: { revokedAt: f.now() } });
    f.advance(GESTURE_DECISION_MS);
    await expect(command("source", { action: "gesture-send", gestureId: revoked })).rejects.toThrow();
  });
});

describe("durable manual handoff and convergence", { timeout: 30_000 }, () => {
  it("separates offer, server commit, destination acknowledgment and source departure without story mutation", async () => {
    const before = await f.counts();
    const h = await offer();
    expect(h.state).toBe("OFFERED");
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations).toHaveLength(1);
    const committed = await command("target", { action: "accept", handoffId: h.id });
    expect(committed.handoffs[0].state).toBe("COMMITTED");
    expect(committed.presentations[0].custody).toBe(target);
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations).toHaveLength(1);
    const done = await command("target", { action: "acknowledge", handoffId: h.id });
    expect(done.handoffs[0].state).toBe("ACKNOWLEDGED");
    expect(done.handoffs[0].requestedAt).toBeDefined();
    expect(done.handoffs[0].committedAt).toBeDefined();
    expect(done.handoffs[0].acknowledgedAt).toBeDefined();
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations).toEqual([]);
    expect(await f.counts()).toEqual(before);
  });
  it("reuses a durable exact message receipt across service instances and rejects sequence gaps or altered replays", async () => {
    await sync.read(f.actor, f.voyage.id, f.source);
    const input = commandSchema.parse({
      messageId: randomUUID(),
      surfaceId: f.source,
      voyageId: f.voyage.id,
      sequence: 1,
      payloadSchemaVersion: 1,
      payload: { action: "send", targetId: target, object: ref(), context: {}, mode: "MIRROR" },
    });
    const sent = await sync.command(f.actor, input);
    const other = createCrossdeckSyncService(f.db, f.now);
    expect((await other.command(f.actor, input)).handoffs).toEqual(sent.handoffs);
    await expect(
      other.command(f.actor, {
        ...input,
        payload: {
          ...input.payload,
          action: "send",
          targetId: target,
          object: ref(),
          context: {},
          mode: "MOVE_FOCUS",
          privateConfirmed: false,
        },
      }),
    ).rejects.toThrow(/already/);
    await expect(other.command(f.actor, { ...input, messageId: randomUUID(), sequence: 3 })).rejects.toThrow(
      /reconnect/,
    );
  });
  it("keeps mirror/companion read-only and permits only the current custodian to update versioned context", async () => {
    const h = await offer("MIRROR");
    await command("target", { action: "accept", handoffId: h.id });
    await command("target", { action: "acknowledge", handoffId: h.id });
    await expect(
      command("target", { action: "update", object: ref(), context: { readingPosition: 0.9 }, expectedRevision: 1 }),
    ).rejects.toThrow(/Another/);
    await command("source", {
      action: "update",
      object: ref(),
      context: { readingPosition: 0.9 },
      expectedRevision: 1,
    });
    const remote = await createCrossdeckSyncService(f.db, f.now).read(f.receiver, f.voyage.id, target);
    expect(remote.presentations[0].context.readingPosition).toBe(0.9);
    expect(remote.presentations[0].custody).toBe(f.source);
  });
  it("preserves note/artifact/map identities and semantic view state, private confirmation, and companion mode", async () => {
    await expect(
      command("source", {
        action: "send",
        targetId: target,
        object: ref("NOTE"),
        context: {},
        mode: "MOVE_CUSTODY",
        privateConfirmed: false,
      }),
    ).rejects.toThrow(/Confirm/);
    for (const family of ["NOTE", "MAP", "ARTIFACT"] as const) {
      const h = await offer("OPEN_COMPANION", family);
      await command("target", { action: "accept", handoffId: h.id });
      await command("target", { action: "acknowledge", handoffId: h.id });
      const p = (await sync.read(f.receiver, f.voyage.id, target)).presentations.find(
        (p) => p.object.family === family,
      )!;
      expect(p.object).toEqual(ref(family));
      expect(p.context.readingPosition).toBe(0.6);
      expect(p.views[target]).toBe("OPEN_COMPANION");
      expect(p.custody).toBe(f.source);
    }
  });
  it("freezes sent views while pinned companions follow the controlling revision", async () => {
    for (const mode of ["SEND_VIEW", "PIN_TO_SURFACE"] as const) {
      await f.db.crossdeckDeck.deleteMany();
      const sent = await command("source", {
        action: "send",
        targetId: target,
        object: ref(),
        context: { readingPosition: 0.6 },
        mode,
        privateConfirmed: false,
      });
      await command("target", { action: "accept", handoffId: sent.handoffs[0].id });
      await command("target", { action: "acknowledge", handoffId: sent.handoffs[0].id });
      await command("source", {
        action: "update",
        object: ref(),
        context: { readingPosition: 0.9 },
        expectedRevision: 1,
      });
      const remote = await sync.read(f.receiver, f.voyage.id, target);
      expect(remote.presentations[0].context.readingPosition).toBe(mode === "SEND_VIEW" ? 0.6 : 0.9);
      expect(remote.presentations[0].custody).toBe(f.source);
    }
  });
  it("keeps per-family focus preferences separate from custody and clears a closed representation", async () => {
    const next = await command("source", { action: "focus", family: "MAP", targetId: target });
    expect(next.focus.MAP).toBe(target);
    expect(next.presentations).toEqual([]);
    const h = await offer("MIRROR");
    await command("target", { action: "accept", handoffId: h.id });
    await command("target", { action: "acknowledge", handoffId: h.id });
    await command("target", { action: "close", object: ref() });
    expect((await sync.read(f.receiver, f.voyage.id, target)).presentations).toEqual([]);
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations[0].custody).toBe(f.source);
  });
  it("expires precommit source/target loss and stale targets, but retains committed custody through reconnect", async () => {
    const h = await offer("MOVE_CUSTODY");
    await command("target", { action: "accept", handoffId: h.id });
    await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "DISCONNECTED" });
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations[0].custody).toBe(target);
    await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "ACTIVE" });
    await command("target", { action: "acknowledge", handoffId: h.id });
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations[0].views[f.source]).toBe("MIRROR");
  });
  it("recovers exclusively from an unavailable custodian, then rejects a late destination acknowledgment", async () => {
    const h = await offer("MOVE_CUSTODY");
    await command("target", { action: "accept", handoffId: h.id });
    await expect(command("source", { action: "recover", object: ref() })).rejects.toThrow(/still controls/);
    await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "LOCKED" });
    const recovered = await command("source", { action: "recover", object: ref() });
    expect(recovered.presentations[0].custody).toBe(f.source);
    await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "ACTIVE" });
    await expect(command("target", { action: "acknowledge", handoffId: h.id })).rejects.toThrow(/Receive/);
  });
  it("blocks lost, expired, revoked, wrong-session and wrong-Voyage targets without granting custody", async () => {
    const h = await offer();
    f.advance(HANDOFF_TTL_MS + 1);
    await f.service.act(f.actor, { action: "heartbeat", surfaceId: f.source, lifecycle: "ACTIVE" });
    await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "ACTIVE" });
    await expect(command("target", { action: "accept", handoffId: h.id })).rejects.toThrow(/expired/);
    expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations[0].custody).toBe(f.source);
    await expect(sync.read(f.receiver, f.voyage.id, f.source)).rejects.toThrow(/no longer/);
    await expect(sync.read(f.actor, "wrong-voyage", f.source)).rejects.toThrow(/Voyage/);
    await f.db.accountSession.update({ where: { id: f.phone.id }, data: { revokedAt: f.now() } });
    await expect(
      command("source", {
        action: "send",
        targetId: target,
        object: ref(),
        context: {},
        mode: "MIRROR",
        privateConfirmed: false,
      }),
    ).rejects.toThrow(/no longer/);
    await expect(sync.read(f.receiver, f.voyage.id, target)).rejects.toThrow(/no longer/);
  });
  it("rejects stale versions and unreleased content, and strips stale presentation on reconnect", async () => {
    await expect(
      command("source", {
        action: "send",
        targetId: target,
        object: { ...ref(), version: "old" },
        context: {},
        mode: "MIRROR",
        privateConfirmed: false,
      }),
    ).rejects.toThrow(/changed/);
    await expect(
      command("source", {
        action: "send",
        targetId: target,
        object: { ...ref(), objectId: "hidden" },
        context: {},
        mode: "MIRROR",
        privateConfirmed: false,
      }),
    ).rejects.toThrow(/available/);
    const h = await offer("MIRROR");
    await command("target", { action: "accept", handoffId: h.id });
    await f.db.taleSession.update({ where: { id: f.voyage.id }, data: { draftRevisionId: "new" } });
    expect((await sync.read(f.receiver, f.voyage.id, target)).presentations).toEqual([]);
    await f.db.taleSession.update({ where: { id: f.voyage.id }, data: { draftRevisionId: null } });
  });
  it("retires obsolete committed intent so a newly pinned version can be sent", async () => {
    const h = await offer("MOVE_CUSTODY");
    await command("target", { action: "accept", handoffId: h.id });
    await f.db.taleSession.update({ where: { id: f.voyage.id }, data: { draftRevisionId: "new" } });
    const fresh = await command("source", {
      action: "send",
      targetId: target,
      object: { ...ref(), version: "draft:new" },
      context: {},
      mode: "MOVE_CUSTODY",
      privateConfirmed: false,
    });
    expect(fresh.handoffs).toHaveLength(1);
    expect(fresh.handoffs[0].state).toBe("OFFERED");
    expect(fresh.presentations[0].object.version).toBe("draft:new");
    await f.db.taleSession.update({ where: { id: f.voyage.id }, data: { draftRevisionId: null } });
  });
  it("fails closed for private/shared routes, permits explicitly crew read-only projection, and rechecks role changes", async () => {
    await f.service.act(f.receiver, { action: "role", surfaceId: target, role: "SHARED_CREW_DISPLAY" });
    await expect(
      command("source", {
        action: "send",
        targetId: target,
        object: ref("NOTE"),
        context: {},
        mode: "MIRROR",
        privateConfirmed: true,
      }),
    ).rejects.toThrow(/personal/);
    await expect(offer()).rejects.toThrow(/read-only/);
    const h = await offer("SEND_VIEW");
    const ready = await command("target", { action: "accept", handoffId: h.id });
    expect(ready.presentations[0].visibility).toBe("CREW");
    await expect(command("target", { action: "recover", object: ref() })).rejects.toThrow(/personal/);
    expect(JSON.stringify(ready)).not.toMatch(/creatorNotes|csrfToken|tokenHash|Synthetic private note/);
  });
  it("uses first durable reservation to resolve competing exclusive sends and never fans out exclusive custody", async () => {
    const base = {
      surfaceId: f.source,
      voyageId: f.voyage.id,
      sequence: 1,
      payloadSchemaVersion: 1 as const,
      payload: {
        action: "send" as const,
        targetId: target,
        object: ref(),
        context: {},
        mode: "MOVE_CUSTODY" as const,
        privateConfirmed: false,
      },
    };
    const results = await Promise.allSettled([
      sync.command(f.actor, { ...base, messageId: randomUUID() }),
      createCrossdeckSyncService(f.db, f.now).command(f.actor, { ...base, messageId: randomUUID() }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (await sync.read(f.actor, f.voyage.id, f.source)).handoffs.filter((h) => h.state === "OFFERED"),
    ).toHaveLength(1);
  });
  it("stale before-commit destination restores source, and pending commit acknowledgment remains explicit", async () => {
    const h = await offer();
    f.advance(STALE_MS);
    await f.service.act(f.actor, { action: "heartbeat", surfaceId: f.source, lifecycle: "ACTIVE" });
    const refreshed = await sync.read(f.actor, f.voyage.id, f.source);
    expect(refreshed.handoffs.find((item) => item.id === h.id)?.state).toBe("EXPIRED");
    expect(refreshed.presentations[0].custody).toBe(f.source);
  });
});

describe("shared Device Lab Phase 2 D0", () => {
  for (const scenarioId of ["crossdeck.surface-handoff", "crossdeck.phone-disconnect"] as const)
    it(
      scenarioId,
      async () => {
        const before = await f.counts();
        const packs = createCrossdeckPhase2Packs("D0", () => ({
          async execute() {
            const h = await offer("MOVE_CUSTODY");
            await command("target", { action: "accept", handoffId: h.id });
            if (scenarioId === "crossdeck.phone-disconnect") {
              await f.service.act(f.receiver, { action: "heartbeat", surfaceId: target, lifecycle: "DISCONNECTED" });
              await command("source", { action: "recover", object: ref() });
              expect((await sync.read(f.actor, f.voyage.id, f.source)).presentations[0].custody).toBe(f.source);
            } else {
              await command("target", { action: "acknowledge", handoffId: h.id });
              expect((await sync.read(f.receiver, f.voyage.id, target)).presentations[0].context.readingPosition).toBe(
                0.6,
              );
            }
            expect(await f.counts()).toEqual(before);
            return {
              assertions: [{ id: "crossdeck.phase2.continuity", state: "PASS" }],
              unsupportedCapabilities: [],
              artifacts: [],
            };
          },
          async cleanup() {
            await f.db.crossdeckDeck.deleteMany();
            return { result: "PASS", ownedResources: ["owned-deck-fixture"], remainingResources: [] };
          },
        }));
        const source = await deviceLabSourceIdentity(["src/crossdeck"]);
        const receipt = await runDeviceLabScenario(packs, scenarioId, {
          source,
          baseSha: "7284b0dfaa31037d074d27df0f27b968f3977000",
          tier: "D0",
          profile: "synthetic",
          hostOs: process.platform,
          runtimeVersion: process.version,
          capabilitySnapshot: loadDeviceLabRegistry().scenarios.find((s) => s.scenarioId === scenarioId)!
            .requiredCapabilities,
        });
        await mkdir("artifacts/crossdeck-phase2", { recursive: true });
        await writeFile(`artifacts/crossdeck-phase2/${scenarioId}-D0.json`, JSON.stringify(receipt, null, 2));
        expect(receipt.passFailDisposition, JSON.stringify(receipt)).toBe("PASS");
        expect(receipt.evidenceClass).toBe("PROVIDER_SIMULATION_PROVEN");
      },
      120_000,
    );
});
