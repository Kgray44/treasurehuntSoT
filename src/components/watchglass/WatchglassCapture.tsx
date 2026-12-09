"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { openBrowserCamera } from "@/watchglass/browser-camera";
import { connectWindowsCompanion, type WindowChoice } from "@/watchglass/windows-companion-client";
import { decodeWindowFrame, WatchglassObservation } from "@/watchglass/capture-observation";
import { recordCapture, trimClip, type LocalClip } from "@/watchglass/capture-recording";
import { recordingContextSchema, type CaptureReceiptInput } from "@/watchglass/capture-contracts";
import type { FrameGuidance } from "@/watchglass/frame-quality";
import styles from "./WatchglassCapture.module.css";

type Mode = "camera" | "window";
type Stage = "idle" | "opening" | "choose" | "preview" | "capturing";
type End = CaptureReceiptInput["termination"];
type Companion = Awaited<ReturnType<typeof connectWindowsCompanion>>;
type Resource = {
  controller: AbortController;
  close?: () => void;
  cameraStream?: MediaStream;
  companion?: Companion;
  observation?: WatchglassObservation;
  timer?: ReturnType<typeof setTimeout>;
  startedAt?: number;
  recording?: ReturnType<typeof recordCapture>;
};

const guidance: Record<FrameGuidance | "frozen", string> = {
  clear: "The frame is clear.",
  "too-dark": "Add light or point toward a brighter area.",
  "too-bright": "Move away from direct light.",
  "reduce-glare": "Change your angle to reduce glare.",
  "check-obstruction": "Check that the camera or window has an unobstructed view.",
  "adjust-framing": "If the subject looks small, move closer or adjust the framing.",
  focus: "Hold still and give the image time to focus.",
  "hold-steady": "Hold the view steady for a moment.",
  frozen: "The image has stopped changing. Move the camera or check the selected window.",
};

function release(resource: Resource) {
  resource.controller.abort();
  clearTimeout(resource.timer);
  resource.close?.();
  void resource.companion?.close();
}

export function WatchglassCapture({ creator, csrf }: { creator?: boolean; csrf?: string }) {
  const resource = useRef<Resource | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const focus = useRef<HTMLButtonElement>(null);
  const nextAction = useRef<HTMLButtonElement>(null);
  const pauseAction = useRef<HTMLButtonElement>(null);
  const clipHeading = useRef<HTMLHeadingElement>(null);
  const saveOperation = useRef<AbortController | null>(null);
  const clipRef = useRef<LocalClip | null>(null);
  const receipt = useRef<Omit<CaptureReceiptInput, "termination"> | null>(null);
  const preparedUpload = useRef<{ key: string; id: string; blob: Blob } | null>(null);
  const [clip, setClip] = useState<LocalClip | null>(null);
  const [clipUrl, setClipUrl] = useState("");
  const [recording, setRecording] = useState<"off" | "recording" | "paused">("off");
  const [mode, setMode] = useState<Mode>("camera");
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [stage, setStage] = useState<Stage>("idle");
  const [message, setMessage] = useState("");
  const [quality, setQuality] = useState("");
  const [canRecord, setCanRecord] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [selection, setSelection] = useState("");
  const [windows, setWindows] = useState<WindowChoice[]>([]);
  const [pendingSave, setPendingSave] = useState(false);
  const [trim, setTrim] = useState({ from: 0, to: 0 });

  function clearClip() {
    saveOperation.current?.abort();
    saveOperation.current = null;
    clipRef.current = null;
    preparedUpload.current = null;
    setClip(null);
    setPendingSave(false);
  }

  function end(termination: End, nextStatus: string) {
    const active = resource.current;
    resource.current = null;
    const summary = active?.observation?.close();
    if (active) release(active);
    if (video.current) video.current.srcObject = null;
    if (canvas.current) canvas.current.width = canvas.current.height = 1;
    setRecording("off");
    setStage("idle");
    setQuality("");
    setCanRecord(false);
    setWindows([]);
    setSelection("");
    setSourceName("");
    setMessage(nextStatus);
    requestAnimationFrame(() => focus.current?.focus());
    if (summary && active?.startedAt !== undefined) {
      receipt.current = summary;
      void fetch("/api/watchglass/capture", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) },
        body: JSON.stringify({ ...summary, termination, creator: creator === true }),
        keepalive: true,
      })
        .then((response) => {
          if (!response.ok)
            setMessage((current) => (current === nextStatus ? current + " The receipt could not be saved." : current));
        })
        .catch(() => undefined);
    }
  }

  useEffect(() => {
    const discard = () => {
      clearClip();
      if (resource.current) end("CANCELLED", "Capture stopped when you left this view.");
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") discard();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", discard);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", discard);
      const active = resource.current;
      resource.current = null;
      active?.observation?.close();
      if (active) release(active);
      saveOperation.current?.abort();
    };
    // The cleanup reads live resources through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!clip) {
      setClipUrl("");
      return;
    }
    const url = URL.createObjectURL(clip.blob);
    setClipUrl(url);
    clipHeading.current?.focus();
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  useEffect(() => {
    if (stage === "preview" || stage === "capturing") nextAction.current?.focus({ preventScroll: true });
  }, [stage]);

  useEffect(() => {
    if (recording !== "off") pauseAction.current?.focus({ preventScroll: true });
  }, [recording]);

  function begin() {
    if (resource.current) return null;
    clearClip();
    receipt.current = null;
    const next: Resource = { controller: new AbortController() };
    resource.current = next;
    setMessage("");
    setStage("opening");
    return next;
  }

  function lost(active: Resource, status = "The source is unavailable. Select it again or continue without capture.") {
    if (resource.current === active) end("SOURCE_LOST", status);
  }

  async function previewCamera() {
    const active = begin();
    if (!active) return;
    try {
      const camera = await openBrowserCamera(cameraFacing, active.controller.signal, () => lost(active));
      if (resource.current !== active || !video.current) {
        camera.close();
        return;
      }
      active.close = camera.close;
      active.cameraStream = camera.stream;
      video.current.srcObject = camera.stream;
      await video.current.play();
      if (resource.current !== active) return;
      setSourceName(camera.sourceName);
      setStage("preview");
    } catch (error) {
      lost(
        active,
        error instanceof Error && error.message === "CAMERA_PERMISSION"
          ? "Camera permission was denied. Allow it in your browser settings to try again."
          : "This camera could not be opened. Try another device or continue without capture.",
      );
    }
  }

  async function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code") ?? "");
    form.reset();
    const active = begin();
    if (!active) return;
    try {
      const companion = await connectWindowsCompanion(code, active.controller.signal);
      if (resource.current !== active) {
        void companion.close();
        return;
      }
      active.companion = companion;
      const available = await companion.windows();
      if (resource.current !== active) return;
      if (!available.length) {
        lost(active, "Open the game window before pairing again.");
        return;
      }
      setWindows(available);
      setStage("choose");
    } catch {
      lost(
        active,
        "The Companion could not connect. Check that it is open, allow local-network access if prompted, and use its new code.",
      );
    }
  }

  async function previewWindow() {
    const active = resource.current;
    const windowChoice = windows.find((item) => item.id === selection);
    if (!active?.companion || !windowChoice || !canvas.current) return;
    setStage("opening");
    try {
      const frame = await active.companion.preview(windowChoice.id);
      const picture = await decodeWindowFrame(frame.jpeg);
      try {
        if (resource.current !== active || !canvas.current) return;
        active.observation = new WatchglassObservation("GAME_WINDOW", canvas.current);
        active.observation.paint(picture);
      } finally {
        picture.close();
      }
      setSourceName(windowChoice.name);
      setStage("preview");
    } catch {
      lost(active);
    }
  }

  async function start() {
    const active = resource.current;
    if (!active || !canvas.current) return;
    setStage("opening");
    try {
      if (active.companion) await active.companion.start(selection);
      if (resource.current !== active || !canvas.current) return;
      active.observation?.close();
      const observation = new WatchglassObservation(
        mode === "camera" ? "BROWSER_CAMERA" : "GAME_WINDOW",
        canvas.current,
      );
      active.observation = observation;
      active.startedAt = performance.now();
      setStage("capturing");
      setQuality("Checking the view…");
      const frame = async () => {
        if (resource.current !== active) return;
        if (performance.now() - active.startedAt! > 45000) {
          end("FINISHED", "Capture ended and the source was released.");
          return;
        }
        try {
          let feedback: keyof typeof guidance;
          if (active.companion) {
            const data = await active.companion.frame();
            const picture = await decodeWindowFrame(data.jpeg);
            try {
              if (resource.current !== active) return;
              feedback = observation.observe(picture);
            } finally {
              picture.close();
            }
          } else {
            if (!video.current || video.current.readyState < 2) throw new Error("SOURCE_UNAVAILABLE");
            feedback = observation.observe(video.current);
          }
          setQuality(guidance[feedback]);
          if (feedback === "clear") setCanRecord(true);
          active.timer = setTimeout(frame, 180);
        } catch {
          lost(active);
        }
      };
      void frame();
    } catch {
      lost(active);
    }
  }

  async function startRecording() {
    const active = resource.current;
    if (!active?.observation || !canvas.current || active.recording || !canRecord) return;
    clearClip();
    try {
      const before = active.observation.counts();
      const writer = recordCapture(active.cameraStream ?? canvas.current, active.controller.signal);
      active.recording = writer;
      setRecording("recording");
      const result = await writer.result;
      active.recording = undefined;
      if (resource.current !== active) return;
      setRecording("off");
      const after = active.observation.counts();
      const samples = after.sampled - before.sampled;
      if (!result || result.durationMs < 2000 || samples < 3 || (after.usable - before.usable) * 2 < samples) {
        setMessage("A usable clip needs at least two seconds of clear video.");
        return;
      }
      preparedUpload.current = null;
      clipRef.current = result;
      setClip(result);
      setTrim({ from: 0, to: Math.floor(result.durationMs / 100) / 10 });
      end("FINISHED", "Recording stopped. Review the clip before choosing whether to keep it.");
    } catch {
      setMessage("Recording is unavailable in this browser. You can still check capture quality.");
    }
  }

  async function saveClip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const local = clipRef.current;
    const summary = receipt.current;
    if (!local || !summary || saveOperation.current || !creator) return;
    const data = new FormData(event.currentTarget);
    const operation = new AbortController();
    saveOperation.current = operation;
    setPendingSave(true);
    setMessage("Preparing the private clip…");
    try {
      const endTime = Math.floor(local.durationMs / 100) / 10;
      const fields = Object.fromEntries(data);
      const key = JSON.stringify([fields, trim]);
      if (preparedUpload.current?.key !== key) {
        const blob = await trimClip(
          local,
          trim.from,
          trim.to === endTime ? local.durationMs / 1000 : trim.to,
          operation.signal,
        );
        operation.signal.throwIfAborted();
        preparedUpload.current = { key, id: crypto.randomUUID(), blob };
      }
      const { id, blob } = preparedUpload.current;
      const metadata = recordingContextSchema.parse({
        ...Object.fromEntries(
          ["partition", "environment", "build", "device", "fieldOfView", "displayMode", "conditions", "settings"].map(
            (name) => [name, data.get(name)],
          ),
        ),
        id,
        source: summary.source,
        resolution: summary.width + " × " + summary.height,
        mediaType: blob.type,
        consent: data.get("consent") === "on",
      });
      const form = new FormData();
      form.set("metadata", JSON.stringify(metadata));
      form.set("clip", blob, "watchglass-capture");
      setMessage("Sending the clip for private storage and scanning…");
      const response = await fetch("/api/watchglass/recordings", {
        method: "POST",
        body: form,
        headers: csrf ? { "x-csrf-token": csrf } : {},
        signal: operation.signal,
      });
      if (!response.ok) throw new Error("UPLOAD_FAILED");
      clearClip();
      setMessage("The clip is saved in protected storage.");
    } catch {
      if (!operation.signal.aborted)
        setMessage("The clip could not be saved. Review the fields or retry while this page is open.");
    } finally {
      if (saveOperation.current === operation) saveOperation.current = null;
      setPendingSave(false);
    }
  }

  const screenVisible = stage === "preview" || stage === "capturing";
  return (
    <section className={styles.panel} aria-labelledby="watchglass-capture">
      <h2 id="watchglass-capture">{creator ? "Record visual evidence" : "Check a capture source"}</h2>
      <p>
        {creator
          ? "Preview a camera or game window and collect a private evidence clip."
          : "Check what your camera or game window can show. You can continue your Voyage without capture."}
      </p>
      {stage === "idle" && !clip && (
        <fieldset className={styles.source}>
          <legend>Capture source</legend>
          <label>
            <input
              type="radio"
              name="watchglass-source"
              checked={mode === "camera"}
              onChange={() => setMode("camera")}
            />{" "}
            Camera
          </label>
          <label>
            <input
              type="radio"
              name="watchglass-source"
              checked={mode === "window"}
              onChange={() => setMode("window")}
            />{" "}
            Game window
          </label>
        </fieldset>
      )}
      {stage === "idle" &&
        !clip &&
        (mode === "camera" ? (
          <>
            <p>Your browser asks for camera access. The preview stays on this device.</p>
            <label className={styles.cameraChoice}>
              Camera direction{" "}
              <select
                value={cameraFacing}
                onChange={(event) => setCameraFacing(event.target.value === "user" ? "user" : "environment")}
              >
                <option value="environment">Prefer rear camera</option>
                <option value="user">Prefer front camera</option>
              </select>
            </label>
            <button ref={focus} type="button" className="button-primary" onClick={previewCamera}>
              Preview camera
            </button>
          </>
        ) : (
          <form onSubmit={pair} className={styles.form}>
            <p>
              Download and extract Watchglass Companion on Windows. Run it from the extracted folder, then copy its
              pairing code.
            </p>
            <a href="/api/watchglass/companion" download>
              Download Windows Companion
            </a>
            <code>
              node windows-companion.mjs "
              {typeof window === "undefined" ? "your Voyagewright origin" : window.location.origin}"
            </code>
            <label>
              Companion code <input name="code" required autoComplete="off" maxLength={64} pattern="[0-9A-Fa-f]{64}" />
            </label>
            <button ref={focus} type="submit" className="button-primary">
              Connect Companion
            </button>
          </form>
        ))}
      {stage === "choose" && (
        <div className={styles.form}>
          <label>
            Game window{" "}
            <select value={selection} onChange={(event) => setSelection(event.target.value)}>
              <option value="">Choose an application window</option>
              {windows.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button-primary" disabled={!selection} onClick={previewWindow}>
            Preview window
          </button>
        </div>
      )}
      {stage !== "idle" && (
        <div className={styles.actions}>
          <button
            type="button"
            className="button-secondary"
            onClick={() => end("CANCELLED", "Capture cancelled. The source was released.")}
          >
            Cancel capture
          </button>
          {stage === "preview" && (
            <button ref={nextAction} type="button" className="button-primary" onClick={start}>
              Start capture
            </button>
          )}
          {stage === "capturing" && recording === "off" && (
            <button
              ref={nextAction}
              type="button"
              className="button-secondary"
              onClick={() => end("FINISHED", "Capture stopped and the source was released.")}
            >
              Finish capture
            </button>
          )}
        </div>
      )}
      {creator && stage === "capturing" && (
        <div className={styles.actions}>
          {recording === "off" ? (
            <button type="button" className="button-primary" disabled={!canRecord} onClick={startRecording}>
              Record clip
            </button>
          ) : (
            <>
              <button
                ref={pauseAction}
                type="button"
                className="button-secondary"
                onClick={() => {
                  const writer = resource.current?.recording;
                  if (recording === "paused") {
                    writer?.resume();
                    setRecording("recording");
                  } else {
                    writer?.pause();
                    setRecording("paused");
                  }
                }}
              >
                {recording === "paused" ? "Resume recording" : "Pause recording"}
              </button>
              <button type="button" className="button-primary" onClick={() => resource.current?.recording?.stop()}>
                Review clip
              </button>
            </>
          )}
        </div>
      )}
      <p className={styles.feedback} role="status">
        {recording !== "off" ? (recording === "paused" ? "Recording paused. " : "Recording clip. ") : ""}
        {stage === "opening" ? "Opening the selected source…" : message || quality}
      </p>
      <div className={styles.preview} hidden={!screenVisible}>
        <p className={styles.indicator} aria-live="polite">
          {stage === "capturing" ? "Capture active" : "Preview active"}
          {sourceName ? " · " + sourceName : ""}
        </p>
        <video
          ref={video}
          muted
          playsInline
          role="img"
          aria-label="Selected camera preview"
          hidden={mode !== "camera"}
        />
        <canvas ref={canvas} aria-label="Selected window preview" role="img" hidden={mode !== "window"} />
      </div>
      {clip && (
        <form className={styles.form} onSubmit={saveClip}>
          <h3 ref={clipHeading} tabIndex={-1}>
            Review recording
          </h3>
          {clipUrl && <video controls playsInline src={clipUrl} aria-label="Private clip preview" />}
          <div className={styles.fields}>
            <label>
              Trim start (seconds){" "}
              <input
                type="number"
                step=".1"
                min="0"
                max={trim.to - 1}
                value={trim.from}
                onChange={(event) => setTrim({ ...trim, from: Number(event.target.value) })}
              />
            </label>
            <label>
              Trim end (seconds){" "}
              <input
                type="number"
                step=".1"
                min={trim.from + 1}
                max={Math.floor(clip.durationMs / 100) / 10}
                value={trim.to}
                onChange={(event) => setTrim({ ...trim, to: Number(event.target.value) })}
              />
            </label>
            <label>
              Evidence partition{" "}
              <select name="partition" required defaultValue="">
                <option value="">Choose a partition</option>
                <option value="POSITIVE">Positive example</option>
                <option value="NEGATIVE">Negative example</option>
                <option value="BORDERLINE">Borderline example</option>
                <option value="COMPATIBILITY">Compatibility example</option>
              </select>
            </label>
            <label>
              Source environment <input name="environment" required maxLength={100} />
            </label>
            <label>
              Game or app build <input name="build" maxLength={100} />
            </label>
            <label>
              Device class <input name="device" maxLength={100} />
            </label>
            <label>
              Field of view <input name="fieldOfView" maxLength={100} />
            </label>
            <label>
              Display mode <input name="displayMode" maxLength={100} />
            </label>
            <label>
              Lighting and weather <input name="conditions" maxLength={100} />
            </label>
            <label>
              Capture settings <input name="settings" maxLength={100} />
            </label>
          </div>
          <label className={styles.consent}>
            <input type="checkbox" name="consent" required /> I agree to keep this recording in protected storage.
          </label>
          <div className={styles.actions}>
            <button type="submit" className="button-primary" disabled={pendingSave}>
              Save private clip
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                clearClip();
                setMessage("The local clip was discarded.");
              }}
            >
              Discard clip
            </button>
          </div>
        </form>
      )}
      <p className={styles.alternate}>
        {creator
          ? "You can return to the Vision Waypoint Library with no recording."
          : "If capture is unavailable, return to your Voyage using the library below."}
      </p>
    </section>
  );
}
