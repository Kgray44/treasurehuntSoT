import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { consumeRateLimit } from "@/lib/rate-limit";
import { requireStudioWorkspace } from "@/chronicle/studio-authorization";
import { requirePlayerIdentity } from "@/platform/auth";
import { safeEqual } from "@/lib/security";
import { captureReceiptSchema } from "@/watchglass/capture-contracts";
import { captureIsSynthetic, watchglassCaptureEnabled } from "@/watchglass/capture-policy";

const headers = { "Cache-Control": "private, no-store" };
const reply = (status: number) => new NextResponse(null, { status, headers });

export async function POST(request: Request) {
  if (!watchglassCaptureEnabled()) return reply(404);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply(415);
  const size = Number(request.headers.get("content-length"));
  if (!Number.isInteger(size) || size < 2 || size > 2048) return reply(413);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.creator !== "boolean") return reply(400);
  const { creator, ...input } = body;
  const session = creator ? await requireStudioWorkspace(request) : await requirePlayerIdentity();
  if (
    !session ||
    !("accountId" in session) ||
    !session.accountId ||
    (!creator && !safeEqual(session.csrfToken, request.headers.get("x-csrf-token") ?? ""))
  )
    return reply(403);
  const checked = captureReceiptSchema.safeParse(input);
  if (!checked.success) return reply(400);
  const document = {
    ...checked.data,
    schemaVersion: 1,
    provenance: captureIsSynthetic() ? "SYNTHETIC" : "SELF_REPORTED_CLIENT_OBSERVATION",
    authority: "CAPTURE_DIAGNOSTICS_ONLY",
    capability: {
      acquisition: checked.data.source === "GAME_WINDOW" ? "WINDOWS_COMPANION" : "BROWSER_MEDIA_DEVICES",
      qualification: "UNQUALIFIED",
      foregroundOnly: true,
      pixelRetention: "TRANSIENT",
      color: "SRGB_8_BIT",
      crop: "FULL_SOURCE_FRAME",
      rotation: "BROWSER_OR_COMPOSITOR_APPLIED",
      inputDynamicRange: "UNKNOWN",
      fieldOfView: "UNKNOWN",
    },
  };
  try {
    if (!consumeRateLimit("watchglass-capture:" + session.accountId, { limit: 20, windowMs: 60000 }).allowed)
      return reply(429);
    const row = await db.watchglassCaptureReceipt.upsert({
      where: { actorAccountId_captureId: { actorAccountId: session.accountId, captureId: document.id } },
      create: { actorAccountId: session.accountId, captureId: document.id, document },
      update: {},
      select: { document: true },
    });
    if (JSON.stringify(row.document) !== JSON.stringify(document)) {
      const recorded = captureReceiptSchema.safeParse(
        Object.fromEntries(
          Object.entries((row.document ?? {}) as Record<string, unknown>).filter(([name]) =>
            Object.hasOwn(checked.data, name),
          ),
        ),
      );
      if (!recorded.success || JSON.stringify(recorded.data) !== JSON.stringify(checked.data)) return reply(409);
    }
    return reply(204);
  } catch {
    return reply(503);
  }
}
