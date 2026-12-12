import type { CaptureSourceAdapter } from "./provider-contracts";

export interface NativeMobileCaptureAdapter extends CaptureSourceAdapter {
  readonly source: "NATIVE_CAMERA";
  readonly lifecycle: "NATIVE_FOREGROUND_LEASE";
  closeForNativeLifecycle(
    signal: "BACKGROUND" | "PERMISSION_REVOKED" | "LENS_CHANGED" | "THERMAL_LIMIT",
  ): Promise<void>;
}

/** The installed native shells have no approved Watchglass camera implementation in this release. */
export const nativeMobileCaptureAvailability = "NOT_CONFIGURED" as const;
