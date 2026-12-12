export type FrameGuidance =
  | "clear"
  | "too-dark"
  | "too-bright"
  | "reduce-glare"
  | "check-obstruction"
  | "adjust-framing"
  | "focus"
  | "hold-steady";
const gridSize = 24;

function estimateTargetOccupancy(sample: Uint8Array): "small" | "adequate" | "unknown" {
  const last = gridSize - 1;
  let borderMin = 255;
  let borderMax = 0;
  for (let i = 0; i < gridSize; i++) {
    const top = sample[i];
    const bottom = sample[last * gridSize + i];
    const left = sample[i * gridSize];
    const right = sample[i * gridSize + last];
    borderMin = Math.min(borderMin, top, bottom, left, right);
    borderMax = Math.max(borderMax, top, bottom, left, right);
  }
  if (borderMax - borderMin > 16) return "unknown";

  let count = 0;
  let minX = last;
  let maxX = 0;
  let minY = last;
  let maxY = 0;
  let darkest = 255;
  let lightest = 0;
  const background = (borderMin + borderMax) / 2;
  for (let y = 1; y < last; y++) {
    for (let x = 1; x < last; x++) {
      const value = sample[y * gridSize + x];
      if (Math.abs(value - background) < 32) continue;
      count++;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      darkest = Math.min(darkest, value);
      lightest = Math.max(lightest, value);
    }
  }

  // A textured, centered foreground on an even surround can support a framing hint.
  // A crop, busy boundary, or scattered foreground cannot establish target occupancy.
  const center = gridSize / 2;
  const bounds = (maxX - minX + 1) * (maxY - minY + 1);
  if (
    count < 9 ||
    count < bounds * 0.8 ||
    lightest - darkest < 20 ||
    maxX < center - 1 ||
    maxY < center - 1 ||
    minX > center ||
    minY > center
  )
    return "unknown";

  return count < sample.length * 0.06 ? "small" : "adequate";
}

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

  const targetOccupancy = estimateTargetOccupancy(sample);
  let guidance: FrameGuidance = "clear";
  if (average / sample.length < 28 || blacks / sample.length > 0.88) guidance = "too-dark";
  else if (average / sample.length > 229 || clipped / sample.length > 0.8) guidance = "too-bright";
  else if (clipped / sample.length > 0.18) guidance = "reduce-glare";
  else if (targetOccupancy === "small") guidance = "adjust-framing";
  else if (variation / sample.length < 4) guidance = "check-obstruction";
  else if (sharpness / sample.length < 3) guidance = "focus";
  else if (motion / sample.length > 34) guidance = "hold-steady";

  return { guidance, targetOccupancy, sample };
}
