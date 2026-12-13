import { watchglassFoundationEnabled } from "./foundation";

export function captureIsSynthetic() {
  return (
    process.env.SOUNDING_LINE_TASK_OWNED_HTTP === "1" &&
    (process.env.WATCHGLASS_CAPTURE_FIXTURE === "true" ||
      (process.env.SOUNDING_LINE_SUITE_PROFILE === "generic" && process.env.FOREVER_VALIDATION_ISOLATION === "1"))
  );
}

export function watchglassCaptureEnabled() {
  return watchglassFoundationEnabled() && (process.env.WATCHGLASS_CAPTURE_ENABLED === "true" || captureIsSynthetic());
}
