import { hash } from "bcryptjs";
import { db } from "../../src/lib/db";
import { seedVisionFixture } from "../../src/watchglass/fixtures";

export async function seedWatchglassExperience(credential: string) {
  const accountId = "watchglass-phase1-owner";
  const email = "watchglass-phase1-owner@example.test";
  const now = new Date();
  const owner = await db.userAccount.upsert({
    where: { id: accountId },
    update: {},
    create: {
      id: accountId,
      status: "ACTIVE",
      claimedAt: now,
      ordinaryWorkspaceEntryAt: now,
      emails: {
        create: { normalizedEmail: email, displayEmail: email, verificationState: "VERIFIED", verifiedAt: now },
      },
      credential: { create: { passwordHash: await hash(credential, 10) } },
      profile: { create: { displayName: "Synthetic Watchglass Owner" } },
      roles: { create: ["CREATOR", "ADMINISTRATOR"].map((role) => ({ role, scopeType: "GLOBAL" })) },
    },
    include: { roles: true },
  });
  const chronicleId = "watchglass-phase1-synthetic-chronicle";
  await db.chronicle.upsert({
    where: { id: chronicleId },
    update: {},
    create: {
      id: chronicleId,
      slug: chronicleId,
      title: "Synthetic Watchglass Chronicle",
      creatorId: owner.id,
      creatorAccountId: owner.id,
    },
  });
  const checkpointId = "watchglass-phase1-synthetic-checkpoint";
  const draftId = "watchglass-phase1-synthetic-draft";
  await db.taleDraft.upsert({
    where: { id: draftId },
    update: {},
    create: {
      id: draftId,
      taleId: chronicleId,
      createdBy: owner.id,
      createdByAccountId: owner.id,
      chapters: {
        create: {
          title: "Synthetic Chapter",
          orderIndex: 0,
          blocks: { create: { id: checkpointId, title: "Visual landmark", blockType: "arrivalCheck", orderIndex: 0 } },
        },
      },
    },
  });
  await seedVisionFixture(
    { accountId: owner.id, roles: owner.roles, creatorWorkspace: true },
    {
      waypointId: "watchglass-fixture-experience",
      chronicleId,
      checkpointId,
    },
    now,
  );
}

export async function seedWatchglassCapturePlayer(credential: string) {
  const playerId = "watchglass-phase2-player";
  const email = "watchglass-phase2-player@example.test";
  await db.userAccount.upsert({
    where: { id: playerId },
    update: {},
    create: {
      id: playerId,
      status: "ACTIVE",
      claimedAt: new Date(),
      ordinaryWorkspaceEntryAt: new Date(),
      emails: {
        create: { normalizedEmail: email, displayEmail: email, verificationState: "VERIFIED", verifiedAt: new Date() },
      },
      credential: { create: { passwordHash: await hash(credential, 10) } },
      profile: { create: { displayName: "Synthetic Watchglass Player" } },
      roles: { create: { role: "PLAYER", scopeType: "GLOBAL" } },
    },
  });
  return { playerId, email };
}
