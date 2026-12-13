import { beforeEach, describe, expect, it, vi } from "vitest";

type EventRow = {
  id: string;
  sequence: number;
  sessionId: string;
  blockId: string;
  eventType: string;
  sourceId: string;
  sourceType: string;
  idempotencyKey: string;
  correlationId: string;
  payload: string;
  createdAt: Date;
};

const harness = vi.hoisted(() => ({
  publish: vi.fn(),
  scenario: {
    session: {} as Record<string, unknown>,
    rows: [] as EventRow[],
    roster: [] as { id: string; playerProfileId: string }[],
  },
  lock: vi.fn(),
  txProof: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const queryEvents = ({ where = {} }: { where?: Record<string, unknown> }) => {
    return harness.scenario.rows.filter((row) =>
      Object.entries(where).every(([key, value]) => {
        const actual = row[key as keyof EventRow];
        if (typeof value !== "object" || !value) return actual === value;
        if ("in" in value && Array.isArray(value.in)) return value.in.includes(actual);
        if ("gt" in value && typeof value.gt === "number" && typeof actual === "number") return actual > value.gt;
        if ("startsWith" in value && typeof value.startsWith === "string" && typeof actual === "string")
          return actual.startsWith(value.startsWith);
        return false;
      }),
    );
  };
  const db = {
    taleSession: {
      findUniqueOrThrow: async () => ({ ...harness.scenario.session, events: [...harness.scenario.rows] }),
      updateMany: harness.lock,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        const session = harness.scenario.session;
        for (const [key, value] of Object.entries(data))
          session[key] = key === "currentSequence" ? Number(session[key]) + 1 : value;
        return { ...session };
      },
    },
    taleSessionEvent: {
      findFirst: async (query: { where: Record<string, unknown> }) => queryEvents(query).at(-1) ?? null,
      findMany: async (query: { where: Record<string, unknown> }) => queryEvents(query),
      findUnique: async (query: { where: Record<string, unknown> }) => queryEvents(query)[0] ?? null,
      create: async ({ data }: { data: EventRow }) => {
        const row = { ...data, id: "event-" + data.sequence, createdAt: new Date() };
        harness.scenario.rows.push(row);
        return row;
      },
    },
    playthroughMembership: { findMany: async () => [...harness.scenario.roster] },
    taleVerificationRequest: { findFirst: async () => null, create: async () => null },
    revealState: { upsert: async () => null, updateMany: async () => ({ count: 1 }) },
    $transaction: async (fn: (tx: unknown) => unknown, options: unknown) => {
      harness.txProof(options);
      return fn(db);
    },
  };
  return { db };
});
vi.mock("@/lib/events", () => ({ publishTaleSessionEvent: harness.publish }));
vi.mock("@/wayfarer/accounts", () => ({ canonicalAccountForLegacyActor: async (id: string) => id }));
vi.mock("@/wayfarer/http", () => ({}));
vi.mock("@/homeport/workspace-capabilities", () => ({}));
vi.mock("@/lib/logger", () => ({ logger: {} }));
vi.mock("@/chronicle/studio-service", () => ({}));
vi.mock("@/platform/libraries", () => ({ playerSafeAssetIds: () => new Set(), playerSafeObject: (x: unknown) => x }));
vi.mock("@/landfall/server-evidence", () => ({}));
vi.mock("@/chronicle/publishing", async () => ({
  parsePublishedSnapshot: (await import("@/chronicle/types")).parsePublishedSnapshot,
}));

import { interactWithTaleSession, getTaleSessionState } from "./progression";
import { parseDrydockBlock } from "@/drydock/contracts/parser";

const configuration = {
  version: 2,
  participation: "EACH_PLAYER",
  appearance: "brass",
  prompt: "Send a signal.",
  components: [{ id: "toggle", label: "Power", kind: "switch", x: 0, y: 0, width: 4, surface: "metal" }],
  objectives: [{ id: "send", label: "Send", match: "all", conditions: [{ componentId: "toggle", value: true }] }],
  outcomes: [{ id: "sent", label: "Sent" }],
  strategies: [{ id: "signal", label: "Signal", objectiveIds: ["send"], outcomeId: "sent" }],
  hints: ["Private hint"],
};
const puzzle = {
  id: "puzzle",
  title: "Signal",
  chapterId: "chapter",
  orderIndex: 0,
  blockType: "sequencePuzzle",
  isEnabled: true,
  configuration,
  connections: [{ connectionType: "PUZZLE:sent", targetBlockId: "next", orderIndex: 0 }],
  nextBlockId: "next",
};
const next = {
  ...puzzle,
  id: "next",
  title: "Next",
  blockType: "narrative",
  connections: [],
  nextBlockId: null,
  configuration: {},
};
const snapshot = {
  schemaVersion: 1,
  tale: { id: "tale" },
  chapters: [{ id: "chapter", blocks: [puzzle, next] }],
  assets: [],
};
const submit = (profile: string, options: { entryId?: string; value?: boolean; identity?: boolean } = {}) =>
  interactWithTaleSession(
    "voyage",
    undefined,
    {
      action: "puzzle",
      idempotencyKey: "attempt-" + profile,
      puzzleBlockId: "puzzle",
      puzzleCrewEntryId: options.entryId ?? "entry",
      puzzleIntent: { kind: "compose", inputs: [{ componentId: "toggle", value: options.value ?? true }] },
    },
    options.identity ?? true,
    profile,
  );

describe("One Voyage's authenticated Each Player transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const now = new Date();
    harness.lock.mockResolvedValue({ count: 1 });
    harness.scenario.session = {
      id: "voyage",
      publishedVersionId: "edition",
      version: { contentSnapshot: JSON.stringify(snapshot), publishedAt: now },
      captainAuthorityState: "ACTIVE",
      currentSequence: 2,
      currentBlockId: "puzzle",
      currentChapterId: "chapter",
      status: "ACTIVE",
      verificationRequests: [],
      revealStates: [],
      variables: "{}",
      inventory: "[]",
      updatedAt: now,
      startedAt: now,
    };
    harness.scenario.roster = [
      { id: "seat-1", playerProfileId: "first" },
      { id: "seat-2", playerProfileId: "second" },
    ];
    const entry = {
      id: "entry",
      sequence: 1,
      sessionId: "voyage",
      blockId: "puzzle",
      eventType: "blockEntered",
      idempotencyKey: "entered",
      correlationId: "session-start",
      sourceId: "captain",
      sourceType: "captain",
      payload: "{}",
      createdAt: now,
    };
    harness.scenario.rows = [
      entry,
      {
        ...entry,
        id: "roster-event",
        sequence: 2,
        eventType: "puzzleCrewRosterFrozen",
        correlationId: "entry",
        idempotencyKey: "roster",
        payload: JSON.stringify({
          entryId: "entry",
          eligible: harness.scenario.roster.map(({ id, playerProfileId }) => ({
            membershipId: id,
            profileId: playerProfileId,
          })),
        }),
      },
    ];
  });

  it("persists one private receipt per profile, holds until the second solve, then advances exactly once", async () => {
    const first = await submit("first");
    expect(first.accepted).toBe(true);
    expect(first.state.puzzleCrewProgress).toEqual({
      entryId: "entry",
      eligible: true,
      solvedByYou: true,
      solved: 1,
      required: 2,
    });
    expect(harness.scenario.session.currentBlockId).toBe("puzzle");
    expect(/seat-1|seat-2|Private hint|profileId|targetId/.test(JSON.stringify(first.state))).toBe(false);
    expect((await getTaleSessionState("voyage", undefined, false, true, "second")).puzzleCrewProgress).toMatchObject({
      solved: 1,
      solvedByYou: false,
    });
    const replay = await submit("first");
    expect(replay.state.puzzleCrewProgress?.solved).toBe(1);
    expect(harness.scenario.rows.filter((row) => row.eventType === "puzzleCrewParticipantSolved")).toHaveLength(1);
    const second = await submit("second");
    expect(second.state.puzzleCrewProgress).toBeUndefined();
    expect(harness.scenario.session.currentBlockId).toBe("next");
    expect(harness.scenario.rows.filter((row) => row.eventType === "blockCompleted")).toHaveLength(1);
    expect(harness.txProof).toHaveBeenCalledWith({ isolationLevel: "Serializable" });
  });

  it("does not consume a receipt for wrong input, a new member, a stale entry, or a removed player", async () => {
    await expect(submit("first", { value: false })).resolves.toMatchObject({ accepted: false });
    await expect(submit("first", { entryId: "prior-entry" })).rejects.toThrow(/entry changed/);
    harness.scenario.roster.push({ id: "late-seat", playerProfileId: "late" });
    await expect(submit("late")).rejects.toThrow(/not part of the roster/);
    harness.scenario.roster = harness.scenario.roster.filter((row) => row.playerProfileId !== "second");
    await expect(submit("first")).rejects.toThrow(/no longer in the Voyage roster/);
    expect(harness.scenario.rows).toHaveLength(2);
    expect(harness.publish.mock.calls).toHaveLength(0);
  });

  it("keeps publication closed until Drydock can prove the crew scenario", () => {
    const draft = parseDrydockBlock({
      ...puzzle,
      schemaVersion: 2,
      completion: { mode: "playerConfirmation" },
      presentation: {},
    });
    expect(draft.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "DRYDOCK_PUZZLE_EACH_PLAYER_EVIDENCE_REQUIRED",
          severity: "ERROR",
        }),
      ]),
    );
  });
});
