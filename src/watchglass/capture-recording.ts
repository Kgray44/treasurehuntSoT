import { maxClipBytes, maxClipSeconds } from "./capture-contracts";

const mimeTypes = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
export type LocalClip = { blob: Blob; durationMs: number };

function recorderFor(source: HTMLCanvasElement | MediaStream) {
  const mimeType = mimeTypes.find((candidate) => window.MediaRecorder?.isTypeSupported(candidate));
  if (!mimeType) throw new Error("RECORDING_UNSUPPORTED");
  if (source instanceof HTMLCanvasElement && typeof source.captureStream !== "function")
    throw new Error("RECORDING_UNSUPPORTED");
  const stream =
    source instanceof MediaStream
      ? new MediaStream(source.getVideoTracks().map((track) => track.clone()))
      : source.captureStream(8);
  try {
    return { stream, recorder: new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1200000 }) };
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
}

export function recordCapture(
  source: HTMLCanvasElement | MediaStream,
  signal: AbortSignal,
  maxMs = maxClipSeconds * 1000,
) {
  signal.throwIfAborted();
  const { recorder, stream } = recorderFor(source);
  const parts: Blob[] = [];
  let bytes = 0,
    elapsed = 0;
  let resumedAt = performance.now();
  let cancelled = false;

  const finalizeDuration = () => {
    if (recorder.state === "recording") elapsed += performance.now() - resumedAt;
  };
  const stop = () => {
    if (recorder.state === "inactive") return;
    finalizeDuration();
    recorder.stop();
  };
  const cancel = () => {
    cancelled = true;
    parts.length = 0;
    stop();
    stream.getTracks().forEach((track) => track.stop());
  };
  const timer = setTimeout(stop, maxMs);
  const result = new Promise<LocalClip | null>((resolve) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      stream.getTracks().forEach((track) => track.stop());
    };
    recorder.ondataavailable = ({ data }) => {
      if (cancelled || !data.size) return;
      bytes += data.size;
      if (bytes > maxClipBytes) cancel();
      else parts.push(data);
    };
    recorder.onstop = () => {
      cleanup();
      const blob = cancelled || !parts.length ? null : new Blob(parts, { type: recorder.mimeType.split(";")[0] });
      parts.length = 0;
      resolve(blob ? { blob, durationMs: Math.round(elapsed) } : null);
    };
    recorder.onerror = () => {
      cancel();
      cleanup();
      resolve(null);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      recorder.start(250);
    } catch {
      cleanup();
      resolve(null);
    }
  });
  return {
    result,
    stop,
    cancel,
    pause() {
      if (recorder.state === "recording") {
        finalizeDuration();
        recorder.pause();
      }
    },
    resume() {
      if (recorder.state === "paused") {
        resumedAt = performance.now();
        recorder.resume();
      }
    },
  };
}

export async function trimClip(clip: LocalClip, from: number, to: number, signal: AbortSignal) {
  const duration = clip.durationMs / 1000;
  if (from === 0 && to >= duration) return clip.blob;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to - from < 1 || to > duration)
    throw new Error("INVALID_TRIM");
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(maxClipSeconds * 1000 + 6000)]);
  const url = URL.createObjectURL(clip.blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  const canvas = document.createElement("canvas");
  const event = (name: string) =>
    new Promise<void>((resolve, reject) => {
      if (active.aborted) {
        reject(active.reason);
        return;
      }
      const cleanup = () => {
        active.removeEventListener("abort", abort);
        video.removeEventListener(name, success);
        video.removeEventListener("error", abort);
      };
      const abort = () => {
        cleanup();
        reject(new Error("TRIM_UNAVAILABLE"));
      };
      const success = () => {
        cleanup();
        resolve();
      };
      active.addEventListener("abort", abort, { once: true });
      video.addEventListener("error", abort, { once: true });
      video.addEventListener(name, success, { once: true });
    });
  try {
    const loaded = event("loadeddata");
    video.src = url;
    await loaded;
    if (from > 0) {
      const seeking = event("seeked");
      video.currentTime = from;
      await seeking;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("TRIM_UNAVAILABLE");
    context.drawImage(video, 0, 0);
    const recording = recordCapture(canvas, active, Math.ceil((to - from) * 1000) + 250);
    await video.play();
    let callback = 0;
    const draw = () => {
      if (active.aborted || video.ended || video.currentTime >= to) {
        recording.stop();
        return;
      }
      context.drawImage(video, 0, 0);
      callback = requestAnimationFrame(draw);
    };
    draw();
    const trimmed = await recording.result;
    cancelAnimationFrame(callback);
    if (!trimmed) throw new Error("TRIM_UNAVAILABLE");
    return trimmed.blob;
  } finally {
    controller.abort();
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 1;
  }
}
