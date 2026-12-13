// Deterministic policy seam shared by One Voyage and Drydock. Callers must supply
// server-authenticated memberships and a target resolved by the puzzle evaluator.
// This reducer does not add a publishable participation mode by itself.

export type PuzzleCrewIdentity = Readonly<{ membershipId: string; profileId: string }>;

type PuzzleSolveReceipt = Readonly<{ member: PuzzleCrewIdentity; targetId: string }>;

export type EachPlayerPuzzleState = Readonly<{
  entryId: string;
  eligible: readonly PuzzleCrewIdentity[];
  receipts: readonly PuzzleSolveReceipt[];
}>;

/** Store this fact in the private, scoped One Voyage event ledger. */
export type EachPlayerSolveFact = Readonly<{
  entryId: string;
  membershipId: string;
  profileId: string;
  targetId: string;
}>;

type EachPlayerDecision =
  | Readonly<{ status: "ready"; state: EachPlayerPuzzleState; targetId: string; receipt: EachPlayerSolveFact }>
  | Readonly<{ status: "waiting"; state: EachPlayerPuzzleState; receipt: EachPlayerSolveFact }>
  | Readonly<{
      status: "duplicate" | "not_eligible" | "roster_blocked" | "stale_entry" | "route_conflict";
      state: EachPlayerPuzzleState;
    }>;

const maxParticipants = 64;

const validIdentityPart = (value: string) => typeof value === "string" && value.length > 0 && value.length <= 191;

const samePersonSeat = (left: PuzzleCrewIdentity, right: PuzzleCrewIdentity) =>
  left.membershipId === right.membershipId && left.profileId === right.profileId;

function assertCrew(crew: readonly PuzzleCrewIdentity[]) {
  if (crew.length > maxParticipants) throw new Error("Too many puzzle participants.");
  const profiles = new Set(crew.map((member) => member.profileId));
  const seats = new Set(crew.map((member) => member.membershipId));
  if (
    profiles.size !== crew.length ||
    seats.size !== crew.length ||
    crew.some((member) => !validIdentityPart(member.membershipId) || !validIdentityPart(member.profileId))
  )
    throw new Error("Ambiguous puzzle participant identity.");
}

/**
 * A Passage entry freezes active seats. Reconnect keeps the same seat; late
 * joiners are spectators for this entry. A removed seat blocks this entry rather
 * than silently removing a required Player. Branch agreement is mandatory.
 */
export function freezeEachPlayerRoster(
  entryId: string,
  activeCrew: readonly PuzzleCrewIdentity[],
): EachPlayerPuzzleState {
  if (!validIdentityPart(entryId)) throw new Error("Puzzle entry identity required.");
  if (!activeCrew.length) throw new Error("At least one eligible puzzle participant is required.");
  assertCrew(activeCrew);
  return {
    entryId,
    eligible: activeCrew
      .map(({ membershipId, profileId }) => ({ membershipId, profileId }))
      .sort((left, right) =>
        left.membershipId < right.membershipId ? -1 : left.membershipId > right.membershipId ? 1 : 0,
      ),
    receipts: [],
  };
}

export function eachPlayerProgress(state: EachPlayerPuzzleState) {
  return { solved: state.receipts.length, required: state.eligible.length };
}

export function recordEachPlayerSolve(
  state: EachPlayerPuzzleState,
  submission: Readonly<{
    entryId: string;
    member: PuzzleCrewIdentity;
    current: readonly PuzzleCrewIdentity[];
    resolvedTargetId: string;
  }>,
): EachPlayerDecision {
  if (submission.entryId !== state.entryId) return { status: "stale_entry", state };
  if (!validIdentityPart(submission.resolvedTargetId)) throw new Error("Puzzle outcome target identity required.");
  const member = state.eligible.find((entry) => samePersonSeat(entry, submission.member));
  if (!member) return { status: "not_eligible", state };

  assertCrew(submission.current);
  // This gate is evaluated against the live active roster under the same Voyage
  // lock as receipt append. It does not turn devices or presence into Players.
  if (state.eligible.some((entry) => !submission.current.some((current) => samePersonSeat(entry, current))))
    return { status: "roster_blocked", state };

  if (state.receipts.some((receipt) => samePersonSeat(receipt.member, member))) return { status: "duplicate", state };

  const targetId = submission.resolvedTargetId;
  if (state.receipts.some((receipt) => receipt.targetId !== targetId)) return { status: "route_conflict", state };

  const next = { ...state, receipts: [...state.receipts, { member, targetId }] };
  const receipt = { entryId: state.entryId, ...member, targetId };
  if (next.receipts.length === next.eligible.length) return { status: "ready", state: next, targetId, receipt };
  return { status: "waiting", state: next, receipt };
}

/**
 * Replay only receipt payloads selected by Passage entry ID in the trusted event
 * ledger. Turn each persisted fact back through the same acceptance rule; a
 * foreign, inconsistent or repeated fact is corruption, not partial progress.
 */
export function replayEachPlayerReceipts(
  entryId: string,
  eligibleAtEntry: readonly PuzzleCrewIdentity[],
  facts: readonly unknown[],
) {
  let state = freezeEachPlayerRoster(entryId, eligibleAtEntry);
  if (facts.length > state.eligible.length) throw new Error("Too many puzzle receipts.");
  const expectedKeys = new Set(["entryId", "membershipId", "profileId", "targetId"]);
  for (const fact of facts) {
    if (
      !fact ||
      typeof fact !== "object" ||
      Object.keys(fact).length !== expectedKeys.size ||
      Object.keys(fact).some((key) => !expectedKeys.has(key))
    )
      throw new Error("Invalid puzzle receipt.");
    const row = fact as Record<string, unknown>;
    if (row.entryId !== entryId) throw new Error("Puzzle receipt does not match the current entry.");
    const { membershipId, profileId, targetId } = row;
    if (typeof membershipId !== "string" || typeof profileId !== "string" || typeof targetId !== "string")
      throw new Error("Invalid puzzle receipt identities.");
    const result = recordEachPlayerSolve(state, {
      entryId,
      member: { membershipId, profileId },
      current: state.eligible,
      resolvedTargetId: targetId,
    });
    if (result.status !== "waiting" && result.status !== "ready") throw new Error("Conflicting puzzle receipt.");
    state = result.state;
  }
  return state;
}
