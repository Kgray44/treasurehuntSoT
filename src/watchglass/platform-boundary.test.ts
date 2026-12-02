import { describe, expect, it } from "vitest";
import { watchglassCompletionPort, validateCompletionBinding } from "./completion";
import { waypointAccess, mayCreateFixture } from "./access";

describe("Watchglass platform boundary", () => {
  it.each(["VIEWER", "PLAYER", "CAPTAIN", "ADMINISTRATOR"])(
    "excludes a standalone %s role from the Creator corpus",
    (role) => {
      const actor = {
        accountId: "actor",
        creatorWorkspace: false,
        roles: [{ role, scopeType: "GLOBAL", scopeId: null }],
      };
      expect(waypointAccess(actor)).toEqual({ id: { in: [] } });
      expect(mayCreateFixture(actor, actor.accountId)).toBe(false);
    },
  );
  it("authorizes owners and active exact-scoped creators, excluding revoked and unrelated grants", () => {
    const actor = {
      accountId: "actor",
      creatorWorkspace: true,
      roles: [
        { role: "CREATOR", scopeType: "WATCHGLASS_WAYPOINT", scopeId: "shared" },
        { role: "CREATOR", scopeType: "WATCHGLASS_WAYPOINT", scopeId: "revoked", revokedAt: new Date() },
        { role: "CREATOR", scopeType: "CHRONICLE", scopeId: "story" },
      ],
    };
    expect(waypointAccess(actor)).toEqual({ OR: [{ ownerAccountId: "actor" }, { id: { in: ["shared"] } }] });
    expect(mayCreateFixture(actor, "foreign")).toBe(false);
  });
  it("rejects unpinned and forged evidence before the progression boundary", () => {
    expect(validateCompletionBinding({}, null, null, { chronicleId: "story", checkpointId: "checkpoint" })).toBe(
      "INVALID_PIN",
    );
    expect(watchglassCompletionPort.inspectReceipt({ outcome: "CONFIRMED", progressionEligibility: true })).toEqual({
      disposition: "UNAVAILABLE",
    });
  });
});
