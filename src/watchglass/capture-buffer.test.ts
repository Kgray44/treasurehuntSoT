import { describe, expect, it } from "vitest";
import { CaptureBuffer, type CaptureFrame } from "./capture-buffer";

const instance = "10281c8a-471b-4a84-bc31-a7c4ab4f08c5";
const limits = { maxFrames: 2, maxBytes: 32, maxAgeMs: 100 };
function frame(sequence: number, capturedAt: number, value = sequence): CaptureFrame {
  return {
    instance,
    sequence,
    capturedAt,
    source: "BROWSER_CAMERA",
    width: 2,
    height: 2,
    pixels: new Uint8Array(16).fill(value),
  };
}

describe("Watchglass bounded capture", () => {
  it("drops old observations by bytes, count and monotonic age", () => {
    const buffer = new CaptureBuffer(instance, "BROWSER_CAMERA", limits);
    for (let sequence = 1; sequence <= 3; sequence++) {
      expect(buffer.push(frame(sequence, 100 + sequence), 105)).toBe("accepted");
    }
    expect(buffer.metadata(105).map(({ sequence }) => sequence)).toEqual([2, 3]);
    expect(buffer.metadata(203)).toHaveLength(0);
  });

  it("rejects malformed, foreign, synthetic, stale and reordered observations", () => {
    const buffer = new CaptureBuffer(instance, "BROWSER_CAMERA", limits);
    expect(buffer.push(frame(1, 103), 102)).toBe("stale");
    expect(buffer.push(frame(1, 1), 102)).toBe("stale");
    expect(buffer.push({ ...frame(1, 100), source: "FIXTURE" }, 102)).toBe("wrong-source");
    expect(buffer.push({ ...frame(1, 100), instance: "foreign" }, 102)).toBe("wrong-source");
    expect(buffer.push({ ...frame(1, 100), width: 3 }, 102)).toBe("invalid");
    expect(buffer.push(frame(2, 100), 102)).toBe("accepted");
    expect(buffer.push(frame(3, 101, 2), 102)).toBe("duplicate");
    expect(buffer.push(frame(2, 101, 4), 102)).toBe("reordered");
    expect(buffer.push(frame(4, 100, 4), 102)).toBe("reordered");
  });

  it("never exposes owned pixels in metadata and rejects frames after cleanup", () => {
    const buffer = new CaptureBuffer(instance, "BROWSER_CAMERA", limits);
    const input = frame(1, 101);
    buffer.push(input, 102);
    expect(buffer.metadata(102)[0]).not.toHaveProperty("pixels");
    buffer.close();
    expect(buffer.metadata(102)).toEqual([]);
    expect(input.pixels[0]).toBe(1);
    expect(buffer.push(frame(2, 102), 102)).toBe("closed");
  });
});
