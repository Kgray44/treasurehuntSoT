export const watchglassScenes = {
  capture: { id: "watchglass.capture", meaning: "Collecting visual evidence" },
  guidance: { id: "watchglass.guidance", meaning: "More visual evidence is needed" },
  result: { id: "watchglass.result", meaning: "Visual verification result" },
  confirmation: { id: "watchglass.confirmation", meaning: "Completion is confirmed by the Chronicle" },
} as const;

export const watchglassPresentationPolicy = {
  version: 1,
  owner: "lanternwake",
  reducedMotion: "static-readable",
  successBoundary: "canonical-chronicle-event",
  reachability: "contract-only",
} as const;
