import { describe, expect, it } from "vitest";
import {
  freezeEachPlayerRoster,
  recordEachPlayerSolve,
  eachPlayerProgress,
  replayEachPlayerReceipts,
} from "./puzzle-each-player";

const captain = { membershipId: "seat-1", profileId: "captain" };
const mate = { membershipId: "seat-2", profileId: "mate" };
const late = { membershipId: "seat-3", profileId: "late" };
const bystander = { membershipId: "other-seat", profileId: "mate" };
const crew = [captain, mate];
const state = () => freezeEachPlayerRoster("entry-1", crew);

function solve(entry: ReturnType<typeof state>, member = captain, current = crew, route = "next") {
  return recordEachPlayerSolve(entry, {
    entryId: "entry-1",
    member,
    current,
    resolvedTargetId: route,
  });
}

describe("SC-04 Each Player completion policy", () => {
  it("freezes deterministic eligible profile identities at entry; refuses ambiguous or empty rosters", () => {
    expect(freezeEachPlayerRoster("entry-1", [mate, captain])).toEqual(state());
    expect(() => freezeEachPlayerRoster("entry-1", [mate, bystander])).toThrow(/identity/i);
    expect(() => freezeEachPlayerRoster("entry-1", [mate, { ...captain, membershipId: mate.membershipId }])).toThrow(
      /identity/i,
    );
    expect(() => freezeEachPlayerRoster("entry-1", [])).toThrow(/eligible/i);
  });

  it("records separate solves and advances only when every required person agrees on the route", () => {
    const initial = state();
    const first = solve(initial);
    expect(first.status).toBe("waiting");
    expect(eachPlayerProgress(first.state)).toEqual({ solved: 1, required: 2 });
    expect(eachPlayerProgress(initial)).toEqual({ solved: 0, required: 2 });
    const second = solve(first.state, mate, [mate, captain]);
    expect(second.status).toBe("ready");
    expect(eachPlayerProgress(second.state)).toEqual({ solved: 2, required: 2 });
    if (second.status !== "ready") throw new Error("Expected the crew to be ready");
    expect(second.targetId).toBe("next");
  });

  it("does not count a second surface or replay as an additional completion", () => {
    const first = solve(state());
    const replay = solve(first.state, { ...captain });
    expect(replay).toEqual({ status: "duplicate", state: first.state });
    const complete = solve(first.state, mate);
    expect(solve(complete.state, mate)).toEqual({ status: "duplicate", state: complete.state });
  });

  it("holds a stale submission and refuses alternate route conflicts without consuming a receipt", () => {
    const first = solve(state());
    const conflict = solve(first.state, mate, crew, "wrong-next");
    expect(conflict).toEqual({ status: "route_conflict", state: first.state });
    expect(
      recordEachPlayerSolve(first.state, {
        entryId: "old-entry",
        member: mate,
        current: crew,
        resolvedTargetId: "next",
      }),
    ).toEqual({ status: "stale_entry", state: first.state });
    expect(solve(conflict.state, mate).status).toBe("ready");
  });

  it("does not require a late join or let a replacement membership submit for the old seat", () => {
    const first = solve(state());
    expect(solve(first.state, late, [...crew, late]).status).toBe("not_eligible");
    expect(solve(first.state, bystander, [captain, bystander]).status).toBe("not_eligible");
    expect(solve(first.state, mate, [captain, bystander]).status).toBe("roster_blocked");
    expect(solve(first.state, mate, [...crew, late]).status).toBe("ready");
  });

  it("preserves a required member’s receipt through dropout, but cannot advance until the same seat returns", () => {
    const first = solve(state());
    const dropped = solve(first.state, mate, [mate]);
    expect(dropped).toEqual({ status: "roster_blocked", state: first.state });
    const resumed = solve(dropped.state, mate, [mate, captain]);
    expect(resumed.status).toBe("ready");
  });
});

describe("SC-04 Each Player event replay", () => {
  it("rehydrates scoped durable facts without considering current presence or device count", () => {
    const first = solve(state());
    if (first.status !== "waiting") throw new Error("Expected a committed wait");
    const restored = replayEachPlayerReceipts("entry-1", [mate, captain], [first.receipt]);
    expect(restored).toEqual(first.state);
    expect(solve(restored, mate).status).toBe("ready");
    expect(/seat-1|captain|next/.test(JSON.stringify(eachPlayerProgress(restored)))).toBe(false);
  });

  it("fails closed on foreign entries, identity drift, duplicate facts and mixed targets", () => {
    const fact = { entryId: "entry-1", membershipId: "seat-1", profileId: "captain", targetId: "next" };
    expect(() => replayEachPlayerReceipts("entry-1", crew, [{ ...fact, entryId: "other" }])).toThrow(/entry/i);
    expect(() => replayEachPlayerReceipts("entry-1", crew, [{ ...fact, profileId: "mate" }])).toThrow(/receipt/i);
    expect(() => replayEachPlayerReceipts("entry-1", crew, [fact, fact])).toThrow(/receipt/i);
    expect(() =>
      replayEachPlayerReceipts("entry-1", crew, [
        fact,
        { ...fact, membershipId: mate.membershipId, profileId: mate.profileId, targetId: "other-route" },
      ]),
    ).toThrow(/receipt/i);
    expect(() => replayEachPlayerReceipts("entry-1", crew, [{ ...fact, answer: "leak" }])).toThrow(/receipt/i);
  });
});
