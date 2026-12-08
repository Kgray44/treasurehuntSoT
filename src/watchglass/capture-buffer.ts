import type { captureSource } from "./contracts";

type Source = (typeof captureSource.options)[number];
export type CaptureFrame = {
  instance: string;
  source: Source;
  sequence: number;
  capturedAt: number;
  width: number;
  height: number;
  pixels: Uint8Array;
};
type FrameMetadata = Omit<CaptureFrame, "pixels">;
type Limits = { maxFrames: number; maxBytes: number; maxAgeMs: number };

export const foregroundCaptureLimits = { maxFrames: 8, maxBytes: 4 * 1024 * 1024, maxAgeMs: 2_000 };
export const maxCaptureDimension = 480;

export class CaptureBuffer {
  private frames: CaptureFrame[] = [];
  private size = 0;
  private sequence = -1;
  private capturedAt = -1;
  private last?: CaptureFrame;
  private closed = false;
  private readonly limits: Limits;

  constructor(
    private readonly instance: string,
    private readonly source: Source,
    limits = foregroundCaptureLimits,
  ) {
    for (const key of ["maxFrames", "maxBytes", "maxAgeMs"] as const) {
      if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > foregroundCaptureLimits[key])
        throw new RangeError("Invalid Watchglass capture bounds");
    }
    this.limits = { ...limits };
  }

  push(frame: CaptureFrame, now: number) {
    if (this.closed) return "closed";
    if (frame.instance !== this.instance || frame.source !== this.source) return "wrong-source";
    if (
      !Number.isSafeInteger(frame.sequence) ||
      frame.sequence < 0 ||
      !Number.isFinite(frame.capturedAt) ||
      frame.capturedAt < 0 ||
      !Number.isFinite(now) ||
      !(frame.pixels instanceof Uint8Array) ||
      ![frame.width, frame.height].every((n) => Number.isInteger(n) && n > 0 && n <= maxCaptureDimension) ||
      frame.pixels.byteLength !== frame.width * frame.height * 4 ||
      frame.pixels.byteLength > this.limits.maxBytes
    )
      return "invalid";
    this.expire(now);
    if (frame.capturedAt > now || now - frame.capturedAt >= this.limits.maxAgeMs) return "stale";
    if (frame.sequence <= this.sequence || frame.capturedAt <= this.capturedAt) return "reordered";
    this.sequence = frame.sequence;
    this.capturedAt = frame.capturedAt;
    const previous = this.last;
    if (
      previous &&
      previous.width === frame.width &&
      previous.height === frame.height &&
      frame.pixels.every((pixel, i) => pixel === previous.pixels[i])
    )
      return "duplicate";
    while (this.frames.length >= this.limits.maxFrames || this.size + frame.pixels.byteLength > this.limits.maxBytes)
      this.dropOldest();
    const owned = { ...frame, pixels: new Uint8Array(frame.pixels) };
    this.frames.push(owned);
    this.last = owned;
    this.size += owned.pixels.byteLength;
    return "accepted";
  }

  metadata(now: number): FrameMetadata[] {
    this.expire(now);
    return this.frames.map(({ pixels: _pixels, ...metadata }) => metadata);
  }

  close() {
    this.closed = true;
    while (this.frames.length) this.dropOldest();
  }

  private expire(now: number) {
    while (this.frames.length && now - this.frames[0].capturedAt >= this.limits.maxAgeMs) this.dropOldest();
  }

  private dropOldest() {
    const frame = this.frames.shift();
    if (!frame) return;
    if (this.last === frame) this.last = undefined;
    frame.pixels.fill(0);
    this.size -= frame.pixels.byteLength;
  }
}
