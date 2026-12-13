import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  readEachPlayerLedger,
  activePuzzleCrew,
  privatePuzzleLedgerTypes,
  isEachPlayerPuzzle,
} from "./puzzle-each-player-ledger";

const captain = { membershipId: "seat-1", profileId: "captain" };
const mate = { membershipId: "seat-2", profileId: "mate" };

const mockDb = () => ({
  taleSessionEvent: { findFirst: vi.fn(), findMany: vi.fn() },
  playthroughMembership: { findMany: vi.fn() },
});

describe("One Voyage Each Player ledger adapter", () => {
  it("loads only canonical active seats, never devices, removed members, invitations or another Voyage", async () => {
    const db = mockDb();
    db.playthroughMembership.findMany.mockResolvedValue([{ id: "seat-1", playerProfileId: "captain" }]);
    expect(await activePuzzleCrew(db as unknown as Prisma.TransactionClient, "voyage")).toEqual([captain]);
    expect(db.playthroughMembership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { playthroughId: "voyage", status: "ACTIVE_MEMBER", removedAt: null },
        select: { id: true, playerProfileId: true },
      }),
    );
  });

  it("rehydrates only the current exact Passage-entry facts; checks scope IDs and bounds event reads", async () => {
    const db = mockDb();
    db.taleSessionEvent.findFirst
      .mockResolvedValueOnce({ id: "entry", sequence: 6 })
      .mockResolvedValueOnce({ payload: JSON.stringify({ entryId: "entry", eligible: [captain, mate] }) });
    db.taleSessionEvent.findMany.mockResolvedValue([
      { payload: JSON.stringify({ entryId: "entry", ...captain, targetId: "next" }) },
    ]);
    const state = await readEachPlayerLedger(db as unknown as Prisma.TransactionClient, "voyage", "passage");
    expect(state.receipts).toHaveLength(1);
    expect(db.taleSessionEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sessionId: "voyage",
          blockId: "passage",
          eventType: "puzzleCrewParticipantSolved",
          correlationId: "entry",
          sequence: { gt: 6 },
        },
        take: 3,
      }),
    );
  });

  it("fails closed without entry-scoped roster custody or on malformed rows", async () => {
    const db = mockDb();
    db.taleSessionEvent.findFirst.mockResolvedValueOnce({ id: "entry", sequence: 6 }).mockResolvedValueOnce(null);
    await expect(readEachPlayerLedger(db as unknown as Prisma.TransactionClient, "voyage", "passage")).rejects.toThrow(
      /roster/i,
    );
    db.taleSessionEvent.findFirst
      .mockResolvedValueOnce({ id: "entry", sequence: 6 })
      .mockResolvedValueOnce({ payload: JSON.stringify({ entryId: "other", eligible: [captain] }) });
    await expect(readEachPlayerLedger(db as unknown as Prisma.TransactionClient, "voyage", "passage")).rejects.toThrow(
      /roster/i,
    );
    expect(db.taleSessionEvent.findMany.mock.calls).toHaveLength(0);
  });

  it("only selects the composed Each Player contract and enumerates both private event types", () => {
    expect(
      isEachPlayerPuzzle({ blockType: "sequencePuzzle", configuration: { version: 2, participation: "EACH_PLAYER" } }),
    ).toBe(true);
    expect(
      isEachPlayerPuzzle({ blockType: "sequencePuzzle", configuration: { version: 1, participation: "EACH_PLAYER" } }),
    ).toBe(false);
    expect(
      isEachPlayerPuzzle({ blockType: "landfall", configuration: { version: 2, participation: "EACH_PLAYER" } }),
    ).toBe(false);
    expect(privatePuzzleLedgerTypes).toEqual(["puzzleCrewRosterFrozen", "puzzleCrewParticipantSolved"]);
  });
});
