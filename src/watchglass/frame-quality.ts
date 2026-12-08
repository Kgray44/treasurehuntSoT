export type FrameGuidance =
  | "clear"
  | "too-dark"
  | "too-bright"
  | "reduce-glare"
  | "check-obstruction"
  | "focus"
  | "hold-steady";
const gridSize = 24;

export function assessFrameQuality(pixels: Uint8Array, width: number, height: number, previous?: Uint8Array) {
  const sample = new Uint8Array(gridSize * gridSize);
  const luminance = (offset: number) =>
    0.2126 * pixels[offset] + 0.7152 * pixels[offset + 1] + 0.0722 * pixels[offset + 2];
  let average = 0;
  let clipped = 0;
  let blacks = 0;
  let variation = 0;
  let sharpness = 0;
  let motion = 0;

  for (let y = 0; y < gridSize; y++) {
    const sy = Math.floor(((y + 0.5) * height) / gridSize);
    for (let x = 0; x < gridSize; x++) {
      const sx = Math.floor(((x + 0.5) * width) / gridSize);
      const offset = (sy * width + sx) * 4;
      const i = y * gridSize + x;
      const luma = luminance(offset);
      sample[i] = luma;
      average += luma;
      if (luma >= 248) clipped++;
      if (luma <= 12) blacks++;
      if (x) variation += Math.abs(luma - sample[i - 1]);
      if (y) variation += Math.abs(luma - sample[i - gridSize]);
      if (sx > 1 && sx + 2 < width)
        sharpness += Math.max(
          Math.abs(2 * luma - luminance(offset - 4) - luminance(offset + 4)),
          Math.abs(2 * luma - luminance(offset - 8) - luminance(offset + 8)),
        );
      if (previous?.length === sample.length) motion += Math.abs(luma - previous[i]);
    }
  }

  let guidance: FrameGuidance = "clear";
  if (average / sample.length < 28 || blacks / sample.length > 0.88) guidance = "too-dark";
  else if (average / sample.length > 229 || clipped / sample.length > 0.8) guidance = "too-bright";
  else if (clipped / sample.length > 0.18) guidance = "reduce-glare";
  else if (variation / sample.length < 4) guidance = "check-obstruction";
  else if (sharpness / sample.length < 3) guidance = "focus";
  else if (motion / sample.length > 34) guidance = "hold-steady";

  // No authored target mask or recognition provider is active in this phase.
  return { guidance, targetOccupancy: "unknown" as const, sample };
}
