/** Reserved account inputs after the canonical owned database and synthetic-mail guards. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import { db } from "../../src/lib/db";
import { seedSextantResourceExperiences } from "./sextant-resource-fixtures";

const cases = [
  "account-recovery-default",
  "account-recovery-1280-no-preference",
  "account-recovery-1280-reduce",
  "account-recovery-390-no-preference",
  "account-recovery-390-reduce",
] as const;
export type SextantAccountRecoveryCase = (typeof cases)[number];

export function sextantOwnedSyntheticOutbox() {
  const candidate = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
  const profileRoot = path.resolve("artifacts/sounding-line", `generic-${candidate.slice(0, 12)}`);
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const databasePath = databaseUrl.startsWith("file:") ? databaseUrl.slice(5) : "";
  const databaseName = path.basename(databasePath);
  const nonceHash = process.env.FOREVER_VALIDATION_NONCE_HASH ?? "";
  const allocation = /^validation-isolated-19700101-000000000-([a-f0-9]{32})\.db$/u.exec(databaseName);
  const v3Task = allocation ? path.join(profileRoot, allocation[1]) : null;
  const v3Profile = ["0", "1"].includes(process.env.SOUNDING_LINE_V3_FULL_BROWSER ?? "");
  const taskRoot = v3Profile ? v3Task : path.resolve(`.sounding-line-${candidate.slice(0, 12)}.outbox`);
  if (!taskRoot) throw new Error("SEXTANT_ACCOUNT_OWNED_SYNTHETIC_EMAIL_REQUIRED");
  const outboxPath = path.join(taskRoot, "outbox", "messages.jsonl");
  const ownedNonce = v3Profile
    ? /^[a-f0-9]{64}$/u.test(nonceHash) && path.resolve(process.env.VALIDATION_ARTIFACTS ?? ".") === taskRoot
    : nonceHash === createHash("sha256").update(`sounding-line:${candidate}:generic`).digest("hex");
  if (
    !/^[a-f0-9]{40}$/u.test(candidate) ||
    process.env.FOREVER_VALIDATION_ISOLATION !== "1" ||
    process.env.SOUNDING_LINE_SUITE_PROFILE !== "generic" ||
    !ownedNonce ||
    !path.isAbsolute(databasePath) ||
    path.resolve(path.dirname(databasePath)) !== profileRoot ||
    !/^validation-isolated-\d{8}-\d{9}-[a-f0-9]{32}\.db$/u.test(databaseName) ||
    process.env.SOUNDING_LINE_TASK_OWNED_HTTP !== "1" ||
    process.env.HOMEPORT_TRANSACTIONAL_EMAIL_PROVIDER !== "SYNTHETIC_OUTBOX" ||
    process.env.HOMEPORT_SYNTHETIC_EMAIL_ADAPTER !== "TASK_OWNED_TEST" ||
    process.env.HOMEPORT_SYNTHETIC_EMAIL_FAILURE ||
    path.resolve(process.env.HOMEPORT_PHASE7_TASK_ROOT ?? ".") !== taskRoot ||
    path.resolve(process.env.HOMEPORT_SYNTHETIC_OUTBOX_PATH ?? ".") !== outboxPath
  )
    throw new Error("SEXTANT_ACCOUNT_OWNED_SYNTHETIC_EMAIL_REQUIRED");
  const artifactRoot = path.dirname(profileRoot);
  for (const entry of [
    path.dirname(artifactRoot),
    artifactRoot,
    profileRoot,
    databasePath,
    taskRoot,
    path.dirname(outboxPath),
    outboxPath,
  ]) {
    if (!existsSync(entry)) continue;
    const stat = lstatSync(entry);
    if (stat.isSymbolicLink() || ([databasePath, outboxPath].includes(entry) ? !stat.isFile() : !stat.isDirectory()))
      throw new Error("SEXTANT_ACCOUNT_OUTBOX_IDENTITY_REFUSED");
  }
  return outboxPath;
}

export async function seedSextantAccountRecoveryExperience(
  key: SextantAccountRecoveryCase = "account-recovery-default",
) {
  if (!cases.includes(key)) throw new Error("SEXTANT_ACCOUNT_RECOVERY_CASE_INVALID");
  const outboxPath = sextantOwnedSyntheticOutbox();
  const fixture = await seedSextantResourceExperiences(key);
  const email = `sextant.${key}@example.test`;
  const nextEmail = `sextant.changed.${key}@example.test`;
  const displayName = `Synthetic Recovery Navigator ${key}`;
  if (await db.accountEmail.count({ where: { normalizedEmail: { in: [email, nextEmail] } } }))
    throw new Error("SEXTANT_ACCOUNT_RECOVERY_ALREADY_EXISTS");
  if (await db.playerProfile.count({ where: { displayName } }))
    throw new Error("SEXTANT_ACCOUNT_RECOVERY_PROFILE_ALREADY_EXISTS");
  // No account, challenge, lifecycle transition or email is pre-created here.
  return { ...fixture, registration: { email, nextEmail, displayName }, outboxPath };
}
