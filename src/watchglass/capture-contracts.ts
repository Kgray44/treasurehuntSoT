import { z } from "zod";

export const capturePartition = z.enum(["POSITIVE", "NEGATIVE", "BORDERLINE", "COMPATIBILITY"]);
export const maxClipBytes = 5 * 1024 * 1024;
export const maxClipSeconds = 20;
const context = z.string().trim().max(100);
export const recordingContextSchema = z.strictObject({
  id: z.uuid(),
  partition: capturePartition,
  source: z.enum(["BROWSER_CAMERA", "GAME_WINDOW"]),
  mediaType: z.enum(["video/webm", "video/mp4"]),
  environment: context.min(1),
  build: context,
  device: context,
  resolution: z.string().regex(/^\d{1,5} × \d{1,5}$/u),
  fieldOfView: context,
  displayMode: context,
  conditions: context,
  settings: context,
  consent: z.literal(true),
});
export type RecordingContext = z.infer<typeof recordingContextSchema>;

export const captureReceiptSchema = z
  .strictObject({
    id: z.uuid(),
    source: z.enum(["BROWSER_CAMERA", "GAME_WINDOW"]),
    termination: z.enum(["FINISHED", "CANCELLED", "SOURCE_LOST"]),
    processingMs: z.number().int().min(0).max(120000),
    durationMs: z.number().int().min(0).max(120000),
    sampled: z.number().int().min(0).max(1500),
    usable: z.number().int().min(0).max(1500),
    dropped: z.number().int().min(0).max(1500),
    width: z.number().int().min(0).max(7680),
    height: z.number().int().min(0).max(4320),
  })
  .refine(({ sampled, usable, durationMs, processingMs }) => usable <= sampled && processingMs <= durationMs);

export type CaptureReceiptInput = z.infer<typeof captureReceiptSchema>;
