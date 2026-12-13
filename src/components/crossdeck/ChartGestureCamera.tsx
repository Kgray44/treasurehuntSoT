"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ReachBrowserRuntime } from "@/reach/browser-runtime";
import { ChartTransferGesture } from "@/reach/chart-transfer-gesture";
import styles from "./CrossdeckHandoff.module.css";

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

const visible = () => document.visibilityState === "visible";
const cameraTimestamp = (captureTime: number) => new Date(performance.timeOrigin + captureTime).toISOString();

type CameraInputs = {
  enabled: boolean;
  sourceKey: string | null;
  incomingId: string | null;
  holding: boolean;
  feedbackRoot?: HTMLElement | null;
  receiveFeedbackRoot?: HTMLElement | null;
  hold(cameraObservedAt: string): void;
  release(id: string, cameraObservedAt: string): void;
  suspend(): void;
};

export function ChartGestureCamera(inputs: CameraInputs) {
  const video = useRef<HTMLVideoElement>(null);
  const live = useRef(inputs);
  const binding = useRef("");
  const isVisible = useSyncExternalStore(subscribeVisibility, visible, () => false);
  const [status, setStatus] = useState("");
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [interruptedIncomingId, setInterruptedIncomingId] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (live.current.sourceKey !== inputs.sourceKey) {
      binding.current = "";
      setReadyFor(null);
    }
    live.current = inputs;
  }, [inputs]);
  useEffect(() => {
    if (!inputs.enabled || !isVisible || !video.current) return;
    binding.current = "";
    let recognizer = new ChartTransferGesture();
    let stopped = false;
    let released = "";
    let suspended = false;
    const suspendSession = () => {
      if (suspended) return;
      suspended = true;
      live.current.suspend();
    };
    const interruptRecognition = () => {
      binding.current = "";
      const { incomingId, sourceKey } = live.current;
      if (incomingId && released !== incomingId) setInterruptedIncomingId(incomingId);
      if (sourceKey && !incomingId) setReadyFor(null);
    };
    const runtime = new ReachBrowserRuntime(
      video.current,
      (observation) => {
        const { enabled, incomingId, sourceKey, holding, hold, release, suspend } = live.current;
        if (stopped || !enabled || !visible()) return;
        if (holding) {
          if (observation.hands.length > 1) {
            setStatus("More than one hand detected. Show one open hand to pick up the Chart again.");
            suspend();
          }
          binding.current = "";
          return;
        }
        const key = incomingId ?? sourceKey ?? "receiver";
        if (binding.current !== key) {
          // A receiver may already see the closed hand when the source's intent arrives.
          if (!(binding.current === "receiver" && incomingId))
            recognizer = new ChartTransferGesture(!sourceKey || !!incomingId);
          binding.current = key;
        }
        const phase = recognizer.observe(observation, !!incomingId || !!sourceKey);
        if (phase === "INTERRUPTED") interruptRecognition();
        if (phase === "READY" && sourceKey && !incomingId) {
          setStatus("");
          setReadyFor(sourceKey);
        }
        if (phase === "HELD" && sourceKey && !incomingId) {
          setReadyFor(null);
          recognizer = new ChartTransferGesture();
          hold(cameraTimestamp(observation.monotonicCaptureTime));
        }
        if (phase === "RELEASED") {
          recognizer = new ChartTransferGesture(!sourceKey || !!incomingId);
          if (incomingId && released !== incomingId) {
            released = incomingId;
            setInterruptedIncomingId(null);
            release(incomingId, cameraTimestamp(observation.monotonicCaptureTime));
          }
        }
      },
      (state) => {
        if (stopped) return;
        if (state === "READY") return;
        if (state === "PERMISSION_DENIED") {
          setStatus("Camera access is off. You can still send this view manually.");
          suspendSession();
        } else if (state === "SUSPENDED") {
          setStatus(visible() ? "Camera stopped. You can still send this Chart manually." : "");
          suspendSession();
        } else if (state === "REQUESTING") {
          setStatus("");
          setReadyFor(null);
        } else if (!["DISABLED", "MODEL_STARTING", "STALE_OR_INVALID_OBSERVATION"].includes(state)) {
          setStatus("Camera unavailable. You can still send this view manually.");
          suspendSession();
        } else if (state === "STALE_OR_INVALID_OBSERVATION") {
          interruptRecognition();
        }
      },
    );
    void runtime.start(true, false);
    return () => {
      stopped = true;
      runtime.stop();
      suspendSession();
    };
  }, [inputs.enabled, isVisible]);

  const pickupStatus = status || (readyFor === inputs.sourceKey ? "Ready to pick up this Chart." : "");
  const feedback =
    inputs.enabled && isVisible && inputs.sourceKey && !inputs.holding && pickupStatus ? (
      <small role="status">{pickupStatus}</small>
    ) : null;
  const receiveFeedback = inputs.enabled && isVisible && inputs.incomingId && (
    <div role="status">
      {inputs.incomingId === interruptedIncomingId && (
        <p className={styles.gestureRecovery}>
          Gesture interrupted. Make a fist, then open your hand to receive the Chart.
        </p>
      )}
    </div>
  );
  return (
    <>
      <video ref={video} hidden muted playsInline aria-hidden="true" />
      {inputs.feedbackRoot && feedback ? createPortal(feedback, inputs.feedbackRoot) : feedback}
      {inputs.receiveFeedbackRoot && receiveFeedback
        ? createPortal(receiveFeedback, inputs.receiveFeedbackRoot)
        : receiveFeedback}
    </>
  );
}
