import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { PrivateContentError } from "@/private-content/core";
import { ProtectedMediaError } from "@/private-content/media/contracts";
import { requireStudioWorkspace } from "@/chronicle/studio-authorization";
import { consumeRateLimit } from "@/lib/rate-limit";
import { captureIsSynthetic, watchglassCaptureEnabled } from "@/watchglass/capture-policy";
import { maxClipBytes, recordingContextSchema } from "@/watchglass/capture-contracts";
import { parsePrivateContentConfiguration } from "@/private-content/config";
import { createPrivateProviderRuntime } from "@/private-content/providers";
import { retainWatchglassClip } from "@/private-content/media/watchglass-clip";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!watchglassCaptureEnabled()) return new NextResponse(null, { status: 404, headers });
  const actor = await requireStudioWorkspace(request);
  if (!actor) return new NextResponse(null, { status: 403, headers });
  if (!consumeRateLimit("watchglass-recording:" + actor.accountId, { limit: 10, windowMs: 60000 }).allowed)
    return new NextResponse(null, { status: 429, headers });
  const length = Number(request.headers.get("content-length"));
  if (!Number.isInteger(length) || length < 1 || length > maxClipBytes + 8192)
    return new NextResponse(null, { status: 413, headers });
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;"))
    return new NextResponse(null, { status: 415, headers });
  const form = await request.formData().catch(() => null);
  const manifest = form?.get("metadata");
  const clip = form?.get("clip");
  if (
    typeof manifest !== "string" ||
    manifest.length > 2400 ||
    !(clip instanceof File) ||
    clip.size < 12 ||
    clip.size > maxClipBytes ||
    form?.getAll("clip").length !== 1 ||
    form?.getAll("metadata").length !== 1
  )
    return new NextResponse(null, { status: 400, headers });
  const bytes = Buffer.from(await clip.arrayBuffer());
  try {
    const metadata = recordingContextSchema.parse(JSON.parse(manifest));
    if (metadata.mediaType !== clip.type) return new NextResponse(null, { status: 400, headers });
    const result = await retainWatchglassClip({
      accountId: actor.accountId,
      metadata,
      bytes,
      signal: request.signal,
      runtime: createPrivateProviderRuntime(parsePrivateContentConfiguration()),
      synthetic: captureIsSynthetic(),
    });
    return NextResponse.json(result, { status: result.reused ? 200 : 201, headers });
  } catch (error) {
    if (error instanceof ZodError || error instanceof SyntaxError)
      return new NextResponse(null, { status: 400, headers });
    const code =
      error instanceof PrivateContentError || error instanceof ProtectedMediaError
        ? error.code
        : "RECORDING_UNAVAILABLE";
    const status =
      code === "PRIVATE_CONTENT_CONFIGURATION_INVALID" || code === "PROTECTED_MEDIA_IMPORT_UNAVAILABLE" ? 503 : 409;
    return NextResponse.json({ code }, { status, headers });
  } finally {
    bytes.fill(0);
  }
}
