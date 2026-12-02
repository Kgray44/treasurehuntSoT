import type { Prisma } from "@prisma/client";

export type WatchglassActor = Readonly<{
  accountId: string;
  roles: readonly { role: string; scopeType: string; scopeId: string | null; revokedAt?: Date | null }[];
  creatorWorkspace: boolean;
}>;

export function waypointAccess(actor: WatchglassActor): Prisma.WatchglassWaypointWhereInput {
  if (!actor.creatorWorkspace) return { id: { in: [] } };
  const grants = actor.roles.flatMap((role) =>
    !role.revokedAt && role.role === "CREATOR" && role.scopeType === "WATCHGLASS_WAYPOINT" && role.scopeId
      ? [role.scopeId]
      : [],
  );
  return { OR: [{ ownerAccountId: actor.accountId }, { id: { in: grants } }] };
}

export function mayCreateFixture(actor: WatchglassActor, ownerAccountId: string) {
  return actor.creatorWorkspace && actor.accountId === ownerAccountId;
}
