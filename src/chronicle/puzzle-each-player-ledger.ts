import type { Prisma } from "@prisma/client";
import { freezeEachPlayerRoster, replayEachPlayerReceipts, type PuzzleCrewIdentity } from "./puzzle-each-player";

type PuzzleLedgerReader = Pick<Prisma.TransactionClient, "taleSessionEvent">;
type PuzzleCrewReader = Pick<Prisma.TransactionClient, "playthroughMembership">;

export const privatePuzzleLedgerTypes = ["puzzleCrewRosterFrozen", "puzzleCrewParticipantSolved"] as const;

export function isPrivatePuzzleLedgerEvent(eventType: string) {
  return privatePuzzleLedgerTypes.some((type) => type === eventType);
}

export function isEachPlayerPuzzle(block: { blockType: string; configuration: Record<string, unknown> } | null) {
  return (
    block?.blockType === "sequencePuzzle" &&
    block.configuration.version === 2 &&
    block.configuration.participation === "EACH_PLAYER"
  );
}

export async function activePuzzleCrew(tx: PuzzleCrewReader, sessionId: string): Promise<PuzzleCrewIdentity[]> {
  const members = await tx.playthroughMembership.findMany({
    where: { playthroughId: sessionId, status: "ACTIVE_MEMBER", removedAt: null },
    select: { id: true, playerProfileId: true },
    orderBy: { id: "asc" },
    take: 65,
  });
  return members.map(({ id, playerProfileId }) => ({ membershipId: id, profileId: playerProfileId }));
}

function readRosterIdentity(row: unknown): PuzzleCrewIdentity {
  if (row && typeof row === "object" && !Array.isArray(row)) {
    const { membershipId, profileId } = row as Record<string, unknown>;
    if (typeof membershipId === "string" && typeof profileId === "string" && Object.keys(row).length === 2)
      return { membershipId, profileId };
  }
  throw new Error("The puzzle roster identity is unavailable.");
}

/** Load from the current entry, not the last same-block receipt or current presence. */
export async function readEachPlayerLedger(tx: PuzzleLedgerReader, sessionId: string, blockId: string) {
  const entry = await tx.taleSessionEvent.findFirst({
    where: { sessionId, blockId, eventType: "blockEntered" },
    orderBy: { sequence: "desc" },
    select: { id: true, sequence: true },
  });
  if (!entry) throw new Error("The puzzle entry is unavailable.");
  const scoped = { sessionId, blockId, correlationId: entry.id, sequence: { gt: entry.sequence } };
  const frozen = await tx.taleSessionEvent.findFirst({
    where: { ...scoped, eventType: privatePuzzleLedgerTypes[0] },
    select: { payload: true },
  });
  if (!frozen) throw new Error("The puzzle roster is unavailable.");
  const roster = JSON.parse(frozen.payload);
  if (roster?.entryId !== entry.id || !Array.isArray(roster.eligible) || roster.eligible.length > 64)
    throw new Error("The puzzle roster does not match this entry.");
  const state = freezeEachPlayerRoster(entry.id, roster.eligible.map(readRosterIdentity));
  const facts = await tx.taleSessionEvent.findMany({
    where: { ...scoped, eventType: privatePuzzleLedgerTypes[1] },
    orderBy: { sequence: "asc" },
    take: state.eligible.length + 1,
    select: { payload: true },
  });
  return replayEachPlayerReceipts(
    entry.id,
    state.eligible,
    facts.map(({ payload }) => JSON.parse(payload)),
  );
}
