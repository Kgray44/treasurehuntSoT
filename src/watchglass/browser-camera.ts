import { webSextantRuntime } from "@/sextant/web-runtime";
import type { WebSensorTarget } from "@/sextant/web-provider";

const cameraLeaseMs = 59_000;

export async function openBrowserCamera(
  designation: "environment" | "user",
  signal: AbortSignal,
  onSourceLost: (reason: string) => void,
) {
  const broker = webSextantRuntime(window as unknown as WebSensorTarget, navigator).advanced.media;
  const mediaDevices = navigator.mediaDevices;
  if (signal.aborted) throw new Error("CAPTURE_CANCELLED");
  if (broker.snapshot("CAMERA").support !== "SUPPORTED" || document.visibilityState !== "visible" || !mediaDevices)
    throw new Error("CAMERA_UNAVAILABLE");
  const consumerId = crypto.randomUUID();
  let stream: MediaStream | undefined;
  let ready = false;
  const cancel = () => broker.cancelConsumer(consumerId);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const lease = await broker.acquire(
      "CAMERA",
      {
        consumerId,
        surfaceId: "watchglass-capture",
        purpose: "Foreground Watchglass preview",
        consent: true,
        userInitiated: true,
        retry: true,
        visible: true,
        expiresAt: performance.now() + cameraLeaseMs,
      },
      async () => {
        const acquired = await mediaDevices.getUserMedia({
          audio: false,
          video: {
            width: { ideal: 960, max: 1920 },
            height: { ideal: 540, max: 1080 },
            facingMode: { ideal: designation },
            frameRate: { ideal: 15, max: 30 },
          },
        });
        const track = acquired.getVideoTracks()[0];
        if (!track || track.readyState !== "live") {
          acquired.getTracks().forEach((item) => item.stop());
          throw new Error("CAMERA_TRACK_UNAVAILABLE");
        }
        stream = acquired;
        return {
          resource: {
            stop: () => acquired.getTracks().forEach((item) => item.stop()),
            onEnded: (ended: () => void) => {
              track.addEventListener("ended", ended);
              track.addEventListener("mute", ended);
              mediaDevices.addEventListener("devicechange", ended);
              window.screen.orientation?.addEventListener("change", ended);
              return () => {
                track.removeEventListener("ended", ended);
                track.removeEventListener("mute", ended);
                mediaDevices.removeEventListener("devicechange", ended);
                window.screen.orientation?.removeEventListener("change", ended);
              };
            },
          },
        };
      },
      (reason) => {
        signal.removeEventListener("abort", cancel);
        if (ready && !signal.aborted) onSourceLost(reason);
      },
    );
    if (!stream || signal.aborted) {
      lease.release();
      throw new Error("CAPTURE_CANCELLED");
    }
    const track = stream.getVideoTracks()[0];
    ready = true;
    return {
      stream,
      sourceName: !track.label || /^[A-Za-z0-9+/=]{40,}$/u.test(track.label) ? "Camera" : track.label,
      close: () => {
        signal.removeEventListener("abort", cancel);
        lease.release();
      },
    };
  } catch {
    signal.removeEventListener("abort", cancel);
    if (signal.aborted) throw new Error("CAPTURE_CANCELLED");
    const state = broker.snapshot("CAMERA");
    throw new Error(
      state.permission === "DENIED" || state.permission === "RESTRICTED" ? "CAMERA_PERMISSION" : "CAMERA_UNAVAILABLE",
    );
  }
}
