import { beforeEach, describe, expect, it, vi } from "vitest";

const persistence = vi.hoisted(() => ({
  session: vi.fn(),
  lock: vi.fn(),
  update: vi.fn(),
  existing: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const db = {
    userAccount: { findUnique: async () => ({ legacyGameMasterId: null }) },
    taleSession: { findUniqueOrThrow: persistence.session, updateMany: persistence.lock, update: persistence.update },
    taleSessionEvent: { findUnique: persistence.existing, count: persistence.count, create: persistence.create },
    $transaction: (callback: (tx: unknown) => unknown) => callback(db),
  };
  return { db };
});
vi.mock("@/wayfarer/accounts", () => ({ canonicalAccountForLegacyActor: async (id: string) => id }));
vi.mock("@/wayfarer/http", () => ({}));
vi.mock("@/homeport/workspace-capabilities", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: {} }));
vi.mock("@/chronicle/studio-service", () => ({}));
vi.mock("@/platform/libraries", () => ({}));
vi.mock("@/landfall/server-evidence", () => ({}));
vi.mock("@/chronicle/publishing", async () => ({
  parsePublishedSnapshot: (await import("@/chronicle/types")).parsePublishedSnapshot,
}));

import { captainSessionAction } from "@/chronicle/progression";

const snapshot = {
  schemaVersion: 1,
  tale: { id: "tale" },
  chapters: [
    {
      id: "chapter",
      blocks: [
        {
          id: "puzzle",
          blockType: "sequencePuzzle",
          isEnabled: true,
          configuration: {
            version: 2,
            participation: "VOYAGE_PLAYER",
            appearance: "brass",
            prompt: "Send a signal.",
            components: [{ id: "switch", label: "Power", kind: "switch", x: 0, y: 0, width: 4, surface: "metal" }],
            objectives: [
              { id: "send", label: "Send", match: "all", conditions: [{ componentId: "switch", value: true }] },
            ],
            outcomes: [{ id: "sent", label: "Sent" }],
            strategies: [{ id: "signal", label: "Signal", objectiveIds: ["send"], outcomeId: "sent" }],
            hints: ["Look for a power symbol."],
          },
        },
      ],
    },
  ],
};
const session = {
  id: "voyage",
  publishedVersionId: "edition",
  version: { contentSnapshot: JSON.stringify(snapshot) },
  captainId: null,
  captainAccountId: "captain",
  captainAuthorityState: "ACTIVE",
  currentSequence: 7,
  currentBlockId: "puzzle",
  status: "ACTIVE",
  verificationRequests: [],
};
const release = (actor = "captain", expectedSequence = 7) =>
  captainSessionAction("voyage", actor, {
    action: "releaseHint",
    expectedSequence,
    idempotencyKey: "captain-release-1",
  });

describe("Captain puzzle hint ladder", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    persistence.session.mockResolvedValue(session);
    persistence.lock.mockResolvedValue({ count: 1 });
    persistence.update.mockResolvedValue({ currentSequence: 8 });
    persistence.existing.mockResolvedValue(null);
    persistence.count.mockResolvedValue(0);
    persistence.create.mockImplementation(async ({ data }) => ({ ...data, id: "event", createdAt: new Date() }));
  });

  it("locks the current Passage and records assistance without placing hint text in the event", async () => {
    await expect(release()).resolves.toEqual({ accepted: true });
    expect(persistence.lock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "voyage",
          currentBlockId: "puzzle",
          currentSequence: 7,
          status: "ACTIVE",
          captainAccountId: "captain",
        }),
      }),
    );
    expect(persistence.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "hintReleased",
          sourceType: "captain",
          sourceId: "captain",
          blockId: "puzzle",
          payload: JSON.stringify({ privateReason: null, assistance: "captainHint", index: 0 }),
        }),
      }),
    );
  });

  it("rejects unauthorized, exhausted, stale, and lost-race requests without writing a hint event", async () => {
    await expect(release("other")).rejects.toThrow(/another Captain/);
    await expect(release("captain", 6)).rejects.toThrow();
    persistence.count.mockResolvedValue(1);
    await expect(release()).rejects.toThrow(/no further authored hints/);
    persistence.lock.mockResolvedValue({ count: 0 });
    await expect(release()).rejects.toThrow();
    expect(persistence.create).not.toHaveBeenCalled();
  });

  it("cannot release a puzzle hint against a different Passage through the compatibility route", async () => {
    persistence.session.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, currentBlockId: null });
    await expect(
      captainSessionAction("voyage", "captain", { action: "releaseHint", idempotencyKey: "captain-release-1" }),
    ).rejects.toThrow(/Voyage changed/);
    expect(persistence.create).not.toHaveBeenCalled();
  });
});
