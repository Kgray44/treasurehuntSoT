import { CaptureBuffer, maxCaptureDimension } from "./capture-buffer";
import { assessFrameQuality, type FrameGuidance } from "./frame-quality";

type Input = HTMLVideoElement | ImageBitmap;
type Source = "BROWSER_CAMERA" | "GAME_WINDOW";

export class WatchglassObservation {
  readonly instance = crypto.randomUUID();
  private started = performance.now();
  private sequence = 0;
  private buffer: CaptureBuffer;
  private shape: [number, number] | null = null;
  private previous: Uint8Array | undefined;
  private stableSince: number | null = null;
  private acceptedAt = performance.now();
  private frameCount = 0;
  private qualityFrameCount = 0;
  private dropped = 0;
  private lastQuality: FrameGuidance = "check-obstruction";
  private elapsedWorkMs = 0;

  constructor(
    private readonly source: Source,
    private readonly canvas: HTMLCanvasElement,
  ) {
    this.buffer = new CaptureBuffer(this.instance, source);
  }

  paint(input: Input) {
    const sourceWidth = input instanceof HTMLVideoElement ? input.videoWidth : input.width;
    const sourceHeight = input instanceof HTMLVideoElement ? input.videoHeight : input.height;
    if (!sourceWidth || !sourceHeight) throw new Error("SOURCE_UNAVAILABLE");
    if (this.shape && (this.shape[0] !== sourceWidth || this.shape[1] !== sourceHeight))
      throw new Error("SOURCE_CHANGED");
    this.shape ??= [sourceWidth, sourceHeight];
    const scale = Math.min(1, maxCaptureDimension / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    const context = this.canvas.getContext("2d", { alpha: false, willReadFrequently: true, colorSpace: "srgb" });
    if (!context) throw new Error("SOURCE_UNAVAILABLE");
    context.drawImage(input, 0, 0, width, height);
    return { context, width, height };
  }

  observe(input: Input): FrameGuidance | "frozen" {
    const capturedAt = performance.now();
    if (capturedAt - this.acceptedAt > 2400) throw new Error("SOURCE_STALE");
    const { context, width, height } = this.paint(input);
    const rgba = context.getImageData(0, 0, width, height);
    const pixels = new Uint8Array(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength);
    try {
      const result = this.buffer.push(
        { instance: this.instance, source: this.source, sequence: ++this.sequence, capturedAt, width, height, pixels },
        performance.now(),
      );
      if (result === "duplicate") {
        this.dropped++;
        this.stableSince ??= capturedAt;
        if (capturedAt - this.stableSince > 900) return "frozen";
        return this.lastQuality;
      }
      if (result !== "accepted") {
        this.dropped++;
        throw new Error("SOURCE_FRAME_INVALID");
      }
      this.stableSince = null;
      this.acceptedAt = capturedAt;
      this.frameCount++;
      const quality = assessFrameQuality(pixels, width, height, this.previous);
      this.previous?.fill(0);
      this.previous = quality.sample;
      this.lastQuality = quality.guidance;
      if (quality.guidance === "clear") this.qualityFrameCount++;
      return quality.guidance;
    } finally {
      pixels.fill(0);
      this.elapsedWorkMs += performance.now() - capturedAt;
    }
  }

  counts() {
    return { sampled: this.frameCount, usable: this.qualityFrameCount };
  }

  close() {
    this.buffer.close();
    this.previous?.fill(0);
    this.previous = undefined;
    this.canvas.width = 1;
    this.canvas.height = 1;
    return {
      id: this.instance,
      source: this.source,
      processingMs: Math.round(this.elapsedWorkMs),
      durationMs: Math.round(performance.now() - this.started),
      sampled: this.frameCount,
      usable: this.qualityFrameCount,
      dropped: this.dropped,
      width: this.shape?.[0] ?? 0,
      height: this.shape?.[1] ?? 0,
    };
  }
}

export async function decodeWindowFrame(jpeg: string) {
  if (!/^[A-Za-z0-9+/]+=*$/.test(jpeg) || jpeg.length > 350000) throw new Error("SOURCE_FRAME_INVALID");
  const bytes = Uint8Array.from(atob(jpeg), (character) => character.charCodeAt(0));
  try {
    return await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  } finally {
    bytes.fill(0);
  }
}
