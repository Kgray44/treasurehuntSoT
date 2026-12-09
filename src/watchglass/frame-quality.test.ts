import { describe, expect, it } from "vitest";
import { assessFrameQuality } from "./frame-quality";

const width = 32;
const height = 32;
const rgba = (sample: (x: number, y: number) => number) => {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const pixel = i / 4;
    pixels.fill(sample(pixel % width, Math.floor(pixel / width)), i, i + 3);
    pixels[i + 3] = 255;
  }
  return pixels;
};

describe("Watchglass frame quality", () => {
  it("distinguishes unusable lighting from clear, textured frames", () => {
    expect(
      assessFrameQuality(
        rgba(() => 0),
        width,
        height,
      ).guidance,
    ).toBe("too-dark");
    expect(
      assessFrameQuality(
        rgba(() => 255),
        width,
        height,
      ).guidance,
    ).toBe("too-bright");
    const image = rgba((x, y) => ((x + y) % 2 ? 70 : 190));
    expect(assessFrameQuality(image, width, height).guidance).toBe("clear");
    expect(assessFrameQuality(image, width, height).targetOccupancy).toBe("unknown");
  });

  it("recognizes a scene change and uses an independent metric history", () => {
    const first = assessFrameQuality(
      rgba((x, y) => ((x + y) % 2 ? 40 : 230)),
      width,
      height,
    );
    const second = assessFrameQuality(
      rgba((x, y) => ((x + y) % 2 ? 230 : 40)),
      width,
      height,
      first.sample,
    );
    expect(second.guidance).toBe("hold-steady");
    expect(first.guidance).toBe("clear");
  });

  it("guides framing for a small isolated subject and abstains on ambiguous scenes", () => {
    const subject = (halfWidth: number, secondSubject = false) =>
      rgba((x, y) =>
        (Math.abs(x - 16) < halfWidth && Math.abs(y - 16) < halfWidth) ||
        (secondSubject && x >= 4 && x < 9 && y >= 4 && y < 9)
          ? (x + y) % 2
            ? 165
            : 205
          : 105,
      );
    expect(assessFrameQuality(subject(3), width, height)).toMatchObject({
      targetOccupancy: "small",
      guidance: "adjust-framing",
    });
    expect(assessFrameQuality(subject(9), width, height).targetOccupancy).toBe("adequate");
    expect(assessFrameQuality(subject(3, true), width, height).targetOccupancy).toBe("unknown");
  });
});
