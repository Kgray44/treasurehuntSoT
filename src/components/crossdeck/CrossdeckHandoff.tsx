"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createCrossdeckId, storageKey } from "@/crossdeck/client";
import { createHttpSyncTransport, type SurfaceSyncTransport, SyncTransportError } from "@/crossdeck/transport";
import {
  modes,
  objectKey,
  type ObjectRef,
  type Continuity,
  type Presentation,
  type SyncSnapshot,
  type SyncCommand,
  type TransferMode,
} from "@/crossdeck/sync-contracts";
import type { SurfaceDto } from "@/crossdeck/service";
import { useCrossdeckContinuity } from "./CrossdeckContinuity";
import styles from "./CrossdeckDevices.module.css";
import layoutStyles from "./CrossdeckHandoff.module.css";
import { deviceMatchCode, roleNames } from "@/crossdeck/experiences";
import { webSextantRuntime } from "@/sextant/web-runtime";
import type { WebSensorTarget } from "@/sextant/web-provider";
import { ChartGestureCamera } from "./ChartGestureCamera";
import { useChartGestureEnabled } from "./ChartGesturePreference";
import gestureStyles from "./ChartTransferGesture.module.css";

const modeNames: Record<TransferMode, string> = {
  MOVE_FOCUS: "Continue there",
  MOVE_CUSTODY: "Control there",
  MIRROR: "Mirror view",
  OPEN_COMPANION: "Open companion",
  PIN_TO_SURFACE: "Keep on that device",
  SEND_VIEW: "Send read-only view",
};
export type CrossdeckSyncConnection = "connecting" | "live" | "reconnecting" | "offline" | "revoked";
type HandoffProps = {
  voyageId: string;
  csrfToken: string;
  object: ObjectRef | null;
  context: Continuity;
  captureContext?: () => Continuity;
  gestureSource?: boolean;
  gestureFeedbackRoot?: HTMLElement | null;
  deliveryFeedbackRoot?: HTMLElement | null;
  /** A companion purpose follows only its own background views; accepted arrivals still open explicitly. */
  followingFamily?: ObjectRef["family"] | null;
  /** Projects this transport's verified state without opening another synchronization channel. */
  onConnectionChange?: (connection: CrossdeckSyncConnection) => void;
  resume: (
    object: ObjectRef,
    context: Continuity,
    policy?: { mode: TransferMode; readOnly: boolean },
  ) => void | Promise<void>;
};
export function CrossdeckHandoff(props: HandoffProps) {
  return <CrossdeckHandoffSession key={`${props.voyageId}:${props.csrfToken}`} {...props} />;
}
const gestureRecoveryMessage = "The Chart stayed here. Pick it up again or use the Send button.";

function useChartHandoffHaptics(enabled: boolean, pickupId?: string, acknowledgedId?: string) {
  const consumerId = useId();
  const last = useRef<{ pickup?: string; acknowledged?: string }>({});
  const runtime = useRef<ReturnType<typeof webSextantRuntime> | null>(null);

  useEffect(() => {
    if (!enabled) return;
    return () => runtime.current?.haptics.cancelConsumer(consumerId);
  }, [enabled, consumerId]);

  useEffect(() => {
    if (!enabled || document.visibilityState !== "visible") return;
    const acknowledged = acknowledgedId && acknowledgedId !== last.current.acknowledged;
    const pickedUp = pickupId && pickupId !== last.current.pickup;
    if (!acknowledged && !pickedUp) return;
    if (acknowledged) last.current.acknowledged = acknowledgedId;
    if (pickedUp) last.current.pickup = pickupId;

    if (
      document.documentElement.dataset.motionPreference === "reduced" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const sextant = (runtime.current ??= webSextantRuntime(window as unknown as WebSensorTarget, navigator));
    if (sextant.status("sextant.haptics.basic").availability !== "AVAILABLE") return;
    sextant.haptics.request({
      consumerId,
      cue: acknowledged ? "CONFIRM" : "TICK",
      purpose: acknowledged ? "Chart acknowledged by the receiving device" : "Chart picked up",
      fallback: acknowledged ? "Show the delivery receipt" : "Show the Chart in hand",
    });
  }, [enabled, pickupId, acknowledgedId, consumerId]);
}
function CrossdeckHandoffSession({
  voyageId,
  csrfToken,
  object,
  context,
  captureContext,
  gestureSource,
  gestureFeedbackRoot,
  deliveryFeedbackRoot,
  followingFamily,
  onConnectionChange,
  resume,
}: HandoffProps) {
  const [snapshot, setSnapshot] = useState<SyncSnapshot | null>(null);
  const [surfaces, setSurfaces] = useState<SurfaceDto[]>([]);
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<TransferMode>("OPEN_COMPANION");
  const [ownId, setOwnId] = useState<string | null>(null);
  const picker = useRef<HTMLDialogElement>(null);
  const pickerTitle = useId();
  const pickerDescription = useId();
  const [ambiguousRelease, setAmbiguousRelease] = useState(false);
  const sendTrigger = useRef<HTMLButtonElement>(null);
  const connectedViewOptions = useRef<HTMLDetailsElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [online, setOnline] = useState(false);
  const gestureEnabled = useChartGestureEnabled();
  const gestureAttempt = useRef<{ key: string; id?: string } | null>(null);
  const sourceKeyRef = useRef<string | null>(null);
  const [heldId, setHeldId] = useState("");
  const [gestureReceipt, setGestureReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [retryPayload, setRetryPayload] = useState<SyncCommand["payload"] | null>(null);
  const transport = useRef<SurfaceSyncTransport | null>(null);
  const commandController = useRef<AbortController | null>(null);
  const current = useRef<SyncSnapshot | null>(null);
  const pending = useRef<SyncCommand | null>(null);
  const lock = useRef(false);
  const receiving = useRef(new Map<string, { working: boolean; attemptedRevision?: number }>());
  const lastApplied = useRef(new Map<string, number>());
  const bridge = useCrossdeckContinuity();
  const resumeRef = useRef(resume);
  const followingFamilyRef = useRef(followingFamily);
  const connectionRef = useRef(onConnectionChange);
  const synchronize = useRef<() => void>(() => {});
  useEffect(() => {
    resumeRef.current = resume;
  }, [resume]);
  useEffect(() => {
    followingFamilyRef.current = followingFamily;
  }, [followingFamily]);
  useEffect(() => {
    connectionRef.current = onConnectionChange;
  }, [onConnectionChange]);
  useEffect(() => {
    const changed = () => setOwnId(sessionStorage.getItem(storageKey(voyageId)));
    changed();
    window.addEventListener("crossdeck-surface-changed", changed);
    return () => window.removeEventListener("crossdeck-surface-changed", changed);
  }, [voyageId]);
  useEffect(() => {
    connectionRef.current?.("connecting");
    const id = ownId;
    if (!id) return;
    const sync = createHttpSyncTransport(voyageId, id, csrfToken, fetch, gestureEnabled ? 1_250 : undefined);
    transport.current = sync;
    const controller = new AbortController();
    commandController.current = controller;
    const applied = receiving.current;
    const versions = lastApplied.current;
    let stopped = false;
    let hadFailure = false;
    const unsubscribe = sync.subscribe(
      (next) => {
        if (stopped || (current.current && next.revision < current.current.revision)) return;
        const unchanged =
          !hadFailure &&
          current.current &&
          JSON.stringify({ ...current.current, observedAt: "" }) === JSON.stringify({ ...next, observedAt: "" });
        const restored = hadFailure;
        current.current = next;
        hadFailure = false;
        if (!unchanged) setSnapshot(next);
        const pendingAck = pending.current?.payload;
        if (pendingAck?.action === "acknowledge") {
          const receipt = next.handoffs.find((handoff) => handoff.id === pendingAck.handoffId);
          if (receipt?.state !== "COMMITTED") {
            pending.current = null;
            setRetryPayload(null);
            if (receipt?.state === "ACKNOWLEDGED") setMessage("Delivery confirmed.");
          }
        }
        const connectedNow = navigator.onLine !== false;
        setOnline(connectedNow);
        connectionRef.current?.(connectedNow ? "live" : "offline");
        if (restored) setMessage("Connection restored. Check your current view status above.");
      },
      (error) => {
        if (stopped) return;
        hadFailure = true;
        setOnline(false);
        connectionRef.current?.(
          error instanceof SyncTransportError && [401, 403].includes(error.status)
            ? "revoked"
            : navigator.onLine === false
              ? "offline"
              : "reconnecting",
        );
        setMessage(
          error instanceof SyncTransportError && [401, 403].includes(error.status)
            ? "This device’s access ended. Connect it again to continue."
            : "Connection interrupted. Your item stays recoverable. Reconnect to check its receipt.",
        );
        // Clear private presentation and offers on every failed authority/network refresh.
        setSnapshot(null);
        if (error instanceof SyncTransportError && [401, 403].includes(error.status)) {
          controller.abort();
          current.current = null;
          pending.current = null;
          transport.current = null;
          lock.current = false;
          setBusy(false);
          setRetryPayload(null);
          applied.clear();
          versions.clear();
          setSurfaces([]);
        }
      },
    );
    const devices = async () => {
      try {
        const r = await fetch(`/api/crossdeck?voyage=${encodeURIComponent(voyageId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!r.ok) throw new Error("Devices unavailable");
        const data = await r.json();
        if (!stopped) setSurfaces(data.surfaces);
      } catch {
        if (!stopped) setSurfaces([]);
      }
    };
    void devices();
    const timer = setInterval(() => void devices(), 10000);
    return () => {
      stopped = true;
      controller.abort();
      unsubscribe();
      clearInterval(timer);
      transport.current = null;
      commandController.current = null;
      current.current = null;
      pending.current = null;
      lock.current = false;
      applied.clear();
      versions.clear();
    };
  }, [voyageId, csrfToken, ownId, gestureEnabled]);

  const command = useCallback(
    async (payload: SyncCommand["payload"], retry = false) => {
      if (lock.current || !transport.current || !current.current) return;
      if (retry && !pending.current) return;
      const signalOnly = ["gesture-arm", "gesture-receive", "gesture-cancel"].includes(payload.action);
      if ((payload.action.startsWith("gesture-") || payload.action === "acknowledge") && pending.current && !retry)
        return;
      const recoverOrigin = payload.action === "recover" ? document.activeElement : null;
      lock.current = true;
      setBusy(true);
      if (!signalOnly)
        setMessage(
          payload.action === "send"
            ? "Preparing the view for your other screen…"
            : payload.action === "gesture-send"
              ? "Releasing the Chart to your other device…"
              : payload.action === "accept"
                ? "Opening your view…"
                : "Updating your connected screens…",
        );
      const input =
        retry && pending.current
          ? pending.current
          : {
              messageId: createCrossdeckId(),
              surfaceId: current.current.surfaceId,
              voyageId,
              sequence: current.current.nextSequence,
              payloadSchemaVersion: 1 as const,
              payload,
            };
      pending.current = input;
      const isGesture = payload.action.startsWith("gesture-");
      const isAcknowledgment = payload.action === "acknowledge";
      if (!isGesture) setRetryPayload(payload);
      const sessionTransport = transport.current;
      const signal = commandController.current?.signal;
      const stillCurrent = () => !signal?.aborted && transport.current === sessionTransport;
      try {
        const sendExact = () => sessionTransport.send(input, signal);
        const next = await sendExact().catch(async (error: unknown) => {
          if ((!isGesture && !isAcknowledgment) || (error instanceof SyncTransportError && error.status < 500))
            throw error;
          // An interrupted response can follow a successful write. Retry the same command, never a fresh offer.
          await new Promise((resolve) => setTimeout(resolve, 180));
          if (
            !stillCurrent() ||
            document.visibilityState !== "visible" ||
            (payload.action === "gesture-arm" && !sourceKeyRef.current)
          )
            throw error;
          if (payload.action === "gesture-send") {
            const { gestureId, targetId } = payload;
            const hasReceipt = (snapshot: SyncSnapshot | null | undefined) =>
              snapshot?.handoffs.some(
                (handoff) =>
                  handoff.id === gestureId &&
                  handoff.sourceId === snapshot.surfaceId &&
                  (!targetId || handoff.targetId === targetId),
              );
            const read = async () => {
              const latest = current.current;
              if (latest && hasReceipt(latest)) return latest;
              return sessionTransport.read(signal).catch((cause: unknown) => {
                if (cause instanceof SyncTransportError && cause.status < 500) throw cause;
              });
            };

            const checked = await read();
            if (!stillCurrent() || document.visibilityState !== "visible") throw error;
            if (checked && hasReceipt(checked)) return checked;
            if (checked && checked.gesture?.id !== gestureId)
              throw new SyncTransportError("The Chart gesture ended.", 409);
            if (gestureAttempt.current?.id !== gestureId) throw error;

            return sendExact().catch(async (retryError: unknown) => {
              if (!stillCurrent() || (retryError instanceof SyncTransportError && retryError.status < 500))
                throw retryError;
              const recovered = await read();
              if (recovered && hasReceipt(recovered)) return recovered;
              throw retryError;
            });
          }
          if (payload.action === "acknowledge") {
            const latest = current.current;
            const receipt = latest?.handoffs.find(
              (handoff) => handoff.id === payload.handoffId && handoff.targetId === latest.surfaceId,
            );
            if (latest && receipt?.state === "ACKNOWLEDGED") return latest;
            if (receipt?.state !== "COMMITTED") throw error;
          }
          return sendExact();
        });
        if (!stillCurrent()) return;
        pending.current = null;
        setRetryPayload(null);
        if (current.current && next.revision < current.current.revision) return current.current;
        current.current = next;
        setSnapshot(next);
        const options = connectedViewOptions.current;
        if (
          options?.open &&
          payload.action === "recover" &&
          payload.object.family === "MAP" &&
          next.presentations.some(
            (item) => objectKey(item.object) === objectKey(payload.object) && item.custody === next.surfaceId,
          )
        ) {
          const active = document.activeElement;
          options.open = false;
          if (active === recoverOrigin || active === document.body || options.contains(active)) {
            options.querySelector("summary")?.focus({ preventScroll: true });
          }
        }
        const connectedNow = navigator.onLine !== false;
        setOnline(connectedNow);
        connectionRef.current?.(connectedNow ? "live" : "offline");
        if (!signalOnly)
          setMessage(
            payload.action === "send"
              ? "Ready to receive on your other screen."
              : payload.action === "gesture-send"
                ? ""
                : "Your devices are up to date.",
          );
        return next;
      } catch (error) {
        if (!stillCurrent()) return;
        const latest = current.current;
        if (
          payload.action === "acknowledge" &&
          latest?.handoffs.some(
            (handoff) =>
              handoff.id === payload.handoffId &&
              handoff.targetId === latest.surfaceId &&
              handoff.state === "ACKNOWLEDGED",
          )
        ) {
          pending.current = null;
          setRetryPayload(null);
          setMessage("Delivery confirmed.");
          return latest;
        }
        if (isGesture || (error instanceof SyncTransportError && error.status < 500)) {
          pending.current = null;
          setRetryPayload(null);
        }
        if (!signalOnly || payload.action === "gesture-arm") {
          const endedGesture =
            payload.action === "gesture-send" &&
            error instanceof SyncTransportError &&
            error.status === 409 &&
            error.message === "The Chart gesture ended.";
          setMessage(
            isAcknowledgment && pending.current === input
              ? "Your view is open. Delivery confirmation is pending."
              : endedGesture
                ? gestureRecoveryMessage
                : error instanceof Error
                  ? error.message
                  : "Check the transfer before trying again.",
          );
        }
      } finally {
        if (stillCurrent()) {
          lock.current = false;
          setBusy(false);
        }
      }
    },
    [voyageId],
  );

  // Apply destination view first. A rendered frame, rather than an animation timer, precedes acknowledgment.
  useEffect(() => {
    if (!snapshot || !online || busy) return;
    let cancelled = false;
    const open = async (object: ObjectRef, context: Continuity, mode: TransferMode, readOnly: boolean) => {
      await resumeRef.current(object, context, { mode, readOnly });
      if (object.family === "MAP" && bridge) {
        const started = Date.now();
        while (!bridge.current && !cancelled && Date.now() - started < 8000)
          await new Promise((r) => setTimeout(r, 50));
        if (!bridge.current) throw new Error("Chart not ready");
        await bridge.current.resume(context);
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    const apply = async () => {
      const receipts = receiving.current;
      const committedHandoffs = snapshot.handoffs.filter(
        (h) => h.targetId === snapshot.surfaceId && h.state === "COMMITTED",
      );
      const committedIds = new Set(committedHandoffs.map((h) => h.id));
      const committedObjects = new Set(committedHandoffs.map((h) => objectKey(h.object)));
      for (const id of receipts.keys()) {
        if (!committedIds.has(id)) receipts.delete(id);
      }
      for (const h of committedHandoffs) {
        if (cancelled) return;
        if (pending.current) continue;
        const progress = receipts.get(h.id) ?? { working: false };
        if (progress.working || progress.attemptedRevision === snapshot.revision) continue;
        progress.working = true;
        receipts.set(h.id, progress);
        try {
          if (progress.attemptedRevision === undefined) {
            const key = objectKey(h.object);
            const committed = snapshot.presentations.find((p) => objectKey(p.object) === key);
            await open(h.object, h.context, h.mode, committed?.custody !== snapshot.surfaceId);
            if (cancelled) return;
            if (committed) lastApplied.current.set(key, committed.revision);
          }
          progress.attemptedRevision = snapshot.revision;
          await command({ action: "acknowledge", handoffId: h.id });
        } catch {
          if (!cancelled) setMessage("This view could not open. The transfer remains recoverable.");
        } finally {
          progress.working = false;
        }
      }
      for (const p of snapshot.presentations) {
        if (cancelled) return;
        if (committedObjects.has(objectKey(p.object))) continue;
        if (followingFamilyRef.current !== undefined && followingFamilyRef.current !== p.object.family) continue;
        const previous = lastApplied.current.get(objectKey(p.object));
        if ((p.custody === snapshot.surfaceId && previous !== undefined) || previous === p.revision) continue;
        try {
          await open(p.object, p.context, p.views[snapshot.surfaceId] ?? "SEND_VIEW", p.custody !== snapshot.surfaceId);
          if (!cancelled) lastApplied.current.set(objectKey(p.object), p.revision);
        } catch {
          setMessage("This view could not open. Refresh the Voyage to recover it.");
        }
      }
    };
    void apply();
    return () => {
      cancelled = true;
    };
  }, [snapshot, online, busy, bridge, command]);

  const destinations = surfaces
    .filter((surface) => surface.surfaceId !== snapshot?.surfaceId && surface.presence === "ACTIVE")
    .map((surface) => {
      const { code, duplicateName } = deviceMatchCode(surface, surfaces);
      return { ...surface, screenCode: duplicateName ? code : null };
    });
  const singleDestinationLabel = destinations.length === 1 ? destinations[0].label : null;
  const preferred = object ? snapshot?.focus[object.family] : undefined;
  const pickerDestinations = ambiguousRelease
    ? destinations.filter((surface) => snapshot?.gesture?.claimingReceiverIds?.includes(surface.surfaceId))
    : destinations;
  const selectedTarget =
    (pickerDestinations.some((s) => s.surfaceId === target) ? target : "") ||
    (!ambiguousRelease && destinations.some((s) => s.surfaceId === preferred) ? preferred : "") ||
    (!ambiguousRelease && destinations.length === 1 ? destinations[0].surfaceId : "");
  const confirmationKey = object ? `${objectKey(object)}:${object.version}:${selectedTarget}` : "";
  const confirmed = Boolean(confirmationKey && confirmation === confirmationKey);
  const presentation = object && snapshot?.presentations.find((p) => objectKey(p.object) === objectKey(object));
  const incoming = snapshot?.handoffs.filter((h) => h.targetId === snapshot.surfaceId && h.state === "OFFERED") ?? [];
  const outgoing = snapshot?.handoffs.filter((h) => h.sourceId === snapshot.surfaceId) ?? [];
  const captured = (): Continuity => ({
    ...context,
    ...captureContext?.(),
    ...(object?.family === "MAP" ? (bridge?.current?.capture() ?? {}) : {}),
  });
  const gestureConnected = gestureEnabled && online && !!snapshot && snapshot.surfaceId === ownId;
  const sourceKey =
    gestureConnected &&
    gestureSource &&
    object?.family === "MAP" &&
    !object.version.startsWith("draft:") &&
    (!presentation || presentation.custody === ownId)
      ? `${objectKey(object)}:${object.version}:${ownId}`
      : null;
  const gesture = gestureConnected ? snapshot?.gesture : undefined;
  const holding = !!sourceKey && !!gesture && gesture.sourceId === ownId && heldId === gesture.id;
  const cancelGesture = useCallback(() => {
    const attempt = gestureAttempt.current;
    gestureAttempt.current = null;
    setHeldId("");
    if (attempt?.id) void command({ action: "gesture-cancel", gestureId: attempt.id });
  }, [command]);

  useLayoutEffect(() => {
    sourceKeyRef.current = sourceKey;
  }, [sourceKey]);
  useEffect(() => {
    if (gestureAttempt.current && gestureAttempt.current.key !== sourceKey) cancelGesture();
  }, [sourceKey, cancelGesture]);

  const holdChart = (cameraObservedAt: string) => {
    if (
      !object ||
      !sourceKey ||
      gesture ||
      gestureAttempt.current ||
      picker.current?.open ||
      lock.current ||
      pending.current
    )
      return;
    const attempt: { key: string; id?: string } = { key: sourceKey };
    gestureAttempt.current = attempt;
    void command({ action: "gesture-arm", object, context: captured(), cameraObservedAt }).then((next) => {
      const armed = next?.gesture?.sourceId === ownId ? next?.gesture : undefined;
      if (gestureAttempt.current !== attempt || sourceKeyRef.current !== attempt.key) {
        if (armed) void command({ action: "gesture-cancel", gestureId: armed.id });
        return;
      }
      if (armed) {
        attempt.id = armed.id;
        setHeldId(armed.id);
      } else {
        gestureAttempt.current = null;
        if (next) setMessage(gestureRecoveryMessage);
      }
    });
  };
  const ownGesture = holding ? gesture : undefined;
  const gestureId = ownGesture?.id;
  const acknowledgedGestureId = snapshot?.handoffs.some((h) => h.id === gestureReceipt && h.state === "ACKNOWLEDGED")
    ? gestureReceipt
    : undefined;
  useChartHandoffHaptics(gestureConnected, gestureId, acknowledgedGestureId);
  const decisionAt = ownGesture?.decisionAt;
  const expiresAt = ownGesture?.expiresAt;
  const receiverCount = ownGesture?.receiverCount;
  const observedAt = snapshot?.observedAt;
  useEffect(() => {
    if (ambiguousRelease || !gestureId || !decisionAt || !observedAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      const latest = current.current?.gesture;
      const attempt = gestureAttempt.current;
      if (
        !sourceKeyRef.current ||
        document.visibilityState !== "visible" ||
        attempt?.id !== gestureId ||
        attempt.key !== sourceKeyRef.current ||
        latest?.id !== gestureId
      )
        return;
      if (latest.receiverCount !== 1) {
        const dialog = picker.current;
        if (latest.receiverCount && latest.receiverCount > 1 && dialog && !dialog.open) {
          setTarget("");
          setAmbiguousRelease(true);
          dialog.showModal();
        } else {
          cancelGesture();
        }
        setMessage("The Chart stayed here.");
        return;
      }
      if (lock.current) {
        timer = setTimeout(finish, 100);
        return;
      }
      setGestureReceipt(gestureId);
      void command({ action: "gesture-send", gestureId });
    };
    timer = setTimeout(finish, Math.max(0, Date.parse(decisionAt) - Date.parse(observedAt)) + 75);
    return () => clearTimeout(timer);
  }, [ambiguousRelease, gestureId, decisionAt, receiverCount, observedAt, cancelGesture, command]);

  useEffect(() => {
    if (!ambiguousRelease) return;
    const closeChoice = () => {
      picker.current?.close();
      sendTrigger.current?.focus();
    };
    if (!gestureId) {
      closeChoice();
      return;
    }
    if (!expiresAt || !observedAt) return;
    const remainingMs = Math.max(0, Date.parse(expiresAt) - Date.parse(observedAt));
    const timer = setTimeout(() => {
      if (current.current?.gesture?.id !== gestureId || lock.current) return;
      cancelGesture();
      closeChoice();
      setMessage(gestureRecoveryMessage);
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [ambiguousRelease, gestureId, expiresAt, observedAt, cancelGesture]);

  const projectedGestureId = gesture?.id;
  useEffect(() => {
    const attempt = gestureAttempt.current;
    if (!attempt?.id || projectedGestureId === attempt.id) return;
    gestureAttempt.current = null;
    if (current.current?.handoffs.every((h) => h.id !== attempt.id)) setMessage(gestureRecoveryMessage);
  }, [projectedGestureId]);

  const send = () => {
    if (ambiguousRelease) {
      if (!gestureId || !selectedTarget) return;
      void command({ action: "gesture-send", gestureId, targetId: selectedTarget }).then((next) => {
        if (next?.handoffs.some((handoff) => handoff.id === gestureId)) {
          gestureAttempt.current = null;
          setHeldId("");
        }
        picker.current?.close();
        sendTrigger.current?.focus();
      });
      return;
    }
    if (object && selectedTarget) {
      gestureAttempt.current = null;
      setHeldId("");
      picker.current?.close();
      sendTrigger.current?.focus();
      void command({
        action: "send",
        targetId: selectedTarget,
        object,
        context: captured(),
        mode,
        privateConfirmed: confirmed,
      });
    }
  };
  const syncView = (p: Presentation) =>
    void command({ action: "update", object: p.object, context: captured(), expectedRevision: p.revision });
  useEffect(() => {
    synchronize.current = () => {
      const latest = object && current.current?.presentations.find((p) => objectKey(p.object) === objectKey(object));
      const captured = {
        ...context,
        ...captureContext?.(),
        ...(object?.family === "MAP" ? (bridge?.current?.capture() ?? {}) : {}),
      };
      if (
        latest &&
        latest.custody === current.current?.surfaceId &&
        Object.keys(latest.views).length > 1 &&
        !lock.current &&
        !pending.current &&
        JSON.stringify(latest.context) !== JSON.stringify(captured)
      )
        void command({ action: "update", object: latest.object, context: captured, expectedRevision: latest.revision });
    };
  }, [object, context, captureContext, bridge, command]);
  useEffect(() => {
    if (!bridge) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => synchronize.current(), 250);
    };
    bridge.changes.addEventListener("change", changed);
    return () => {
      bridge.changes.removeEventListener("change", changed);
      if (timer) clearTimeout(timer);
    };
  }, [bridge]);
  const retryControl = retryPayload && !busy && (
    <button type="button" disabled={!online} onClick={() => void command(retryPayload, true)}>
      Check and retry transfer
    </button>
  );
  const deliveryRoot = retryPayload?.action === "acknowledge" ? deliveryFeedbackRoot : null;
  const heldFeedback = holding && (
    <div className={gestureStyles.held} role="status">
      <span className={gestureStyles.chart} aria-hidden="true" />
      <span>
        {decisionAt
          ? "Release detected. Checking the receiving device…"
          : "Chart in hand. Open your palm toward a connected device."}
      </span>
    </div>
  );
  return (
    <section className={`${styles.handoff} ${layoutStyles.handoff}`} aria-label="Send to your devices">
      {gestureEnabled && (
        <ChartGestureCamera
          key={ownId}
          enabled={gestureConnected}
          sourceKey={sourceKey}
          incomingId={gesture && gesture.sourceId !== ownId ? gesture.id : null}
          holding={holding}
          feedbackRoot={gestureFeedbackRoot}
          receiveFeedbackRoot={deliveryFeedbackRoot}
          hold={holdChart}
          release={(id, cameraObservedAt) =>
            void command({ action: "gesture-receive", gestureId: id, cameraObservedAt })
          }
          suspend={cancelGesture}
        />
      )}
      {gestureFeedbackRoot && heldFeedback ? createPortal(heldFeedback, gestureFeedbackRoot) : heldFeedback}
      <button
        ref={sendTrigger}
        className={`${styles.sendTrigger} ${layoutStyles.sendTrigger}`}
        type="button"
        onClick={() => picker.current?.showModal()}
      >
        {singleDestinationLabel && singleDestinationLabel !== "This computer"
          ? `Send to ${singleDestinationLabel}`
          : "Send to another screen"}
      </button>
      <dialog
        ref={picker}
        className={styles.sendDialog}
        aria-labelledby={pickerTitle}
        aria-describedby={ambiguousRelease ? pickerDescription : undefined}
        onClose={() => {
          if (ambiguousRelease) {
            setTarget("");
            setAmbiguousRelease(false);
            if (gestureAttempt.current?.id) cancelGesture();
          }
          sendTrigger.current?.focus();
        }}
      >
        <div className={styles.dialogHeading}>
          <div>
            <p className={styles.eyebrow}>Continue together</p>
            <h2 id={pickerTitle}>Send this view</h2>
          </div>
          <button
            className={styles.close}
            type="button"
            aria-label="Close send options"
            onClick={() => {
              picker.current?.close();
              sendTrigger.current?.focus();
            }}
          >
            ×
          </button>
        </div>
        {!snapshot ? (
          <p>Connect this screen using “Connect another device” in your Chronicle to send and receive views.</p>
        ) : !object ? (
          <p>Open a Chart, released Journal passage, note or artifact to send it.</p>
        ) : (
          <>
            <p id={pickerDescription}>
              {ambiguousRelease
                ? "More than one device saw the release. Choose a screen for a read-only copy. The Chart stays here."
                : "Choose where to open it. Your current place stays here."}
            </p>
            {pickerDestinations.length === 0 ? (
              <p>No other screen is available. Reopen your companion to reconnect.</p>
            ) : (
              <fieldset className={styles.destinations}>
                <legend>{ambiguousRelease ? "Screens that saw the release" : "Your connected screens"}</legend>
                {pickerDestinations.some((surface) => surface.screenCode) && (
                  <p>Match the screen code shown on the receiving device.</p>
                )}
                {pickerDestinations.map((surface) => (
                  <label
                    key={surface.surfaceId}
                    className={selectedTarget === surface.surfaceId ? styles.selectedDevice : styles.destination}
                  >
                    <input
                      type="radio"
                      name="sendDestination"
                      value={surface.surfaceId}
                      checked={selectedTarget === surface.surfaceId}
                      onChange={() => setTarget(surface.surfaceId)}
                      disabled={busy || !online}
                    />
                    <span>
                      <strong>{surface.label === "This computer" ? "Other computer" : surface.label}</strong>
                      <small>{roleNames[surface.role as keyof typeof roleNames]}</small>
                      {surface.screenCode && <small>Screen code {surface.screenCode}</small>}
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {object.family === "NOTE" && (
              <label className={styles.privateConfirmation}>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmation(event.target.checked ? confirmationKey : "")}
                />
                Send this private note to my selected device
              </label>
            )}
            {!ambiguousRelease && (
              <details className={styles.advanced}>
                <summary>More ways to open</summary>
                <label>
                  How this screen participates
                  <select
                    aria-label="Transfer mode"
                    value={mode}
                    onChange={(event) => setMode(event.target.value as TransferMode)}
                    disabled={busy}
                  >
                    {modes.map((value) => (
                      <option key={value} value={value}>
                        {modeNames[value]}
                      </option>
                    ))}
                  </select>
                </label>
                <p className={styles.muted}>
                  {mode === "MOVE_CUSTODY"
                    ? "Your other screen controls this view. You can recover it here."
                    : mode === "MIRROR"
                      ? "Follow the controlling screen’s view as it changes."
                      : mode === "SEND_VIEW"
                        ? "Share a read-only view of this moment."
                        : mode === "PIN_TO_SURFACE"
                          ? "Keep this moment on your selected screen."
                          : "Open alongside your Chronicle without moving its story."}
                </p>
                {presentation && presentation.custody === snapshot.surfaceId && (
                  <button type="button" disabled={busy || !online} onClick={() => syncView(presentation)}>
                    Update companion views
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || !online || !selectedTarget}
                  onClick={() => void command({ action: "focus", family: object.family, targetId: selectedTarget })}
                >
                  Use this screen next time
                </button>
              </details>
            )}
            <button
              className={styles.primary}
              type="button"
              disabled={busy || !online || !selectedTarget || (object.family === "NOTE" && !confirmed)}
              onClick={send}
            >
              Send view
            </button>
          </>
        )}
      </dialog>
      {incoming.map((handoff) => (
        <div className={styles.arrival} key={handoff.id}>
          <div>
            <small>From your other screen</small>
            <p>{handoff.title} is ready to open.</p>
          </div>
          <button
            type="button"
            disabled={busy || !online}
            onClick={() => void command({ action: "accept", handoffId: handoff.id })}
          >
            Receive {handoff.title}
          </button>
          <button
            type="button"
            disabled={busy || !online}
            onClick={() => void command({ action: "cancel", handoffId: handoff.id })}
          >
            Decline
          </button>
        </div>
      ))}
      {outgoing.slice(-1).map((handoff) => {
        const target =
          handoff.object.family === "MAP" && ["OFFERED", "COMMITTED", "ACKNOWLEDGED"].includes(handoff.state)
            ? surfaces.find((surface) => surface.surfaceId === handoff.targetId && surface.presence !== "REVOKED")
            : undefined;
        const match = target ? deviceMatchCode(target, surfaces) : undefined;
        const receipt = (
          <div
            className={`${styles.receipt} ${layoutStyles.receipt}`}
            key={handoff.id}
            role={gestureReceipt === handoff.id ? "status" : undefined}
          >
            {gestureReceipt === handoff.id && handoff.state === "COMMITTED" && (
              <span className={gestureStyles.release} aria-hidden="true" />
            )}
            <p>
              {handoff.state === "ACKNOWLEDGED"
                ? `${handoff.title} is open on your other device.`
                : handoff.state === "COMMITTED"
                  ? `${handoff.title} arrived. Waiting for that device to open it.`
                  : handoff.state === "OFFERED"
                    ? `${handoff.title} is ready to receive. It stays here until opened there.`
                    : handoff.state === "EXPIRED"
                      ? "The invitation expired. Your view remains recoverable."
                      : "That transfer ended. Your view remains recoverable."}
            </p>
            {target && (
              <p className={layoutStyles.receiptAttribution}>
                Requested for {target.label === "This computer" ? "Other computer" : target.label}
                {match?.duplicateName && ` · Screen code ${match.code}`}
                {" · "}
                <time dateTime={handoff.requestedAt}>
                  {new Date(handoff.requestedAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "medium",
                  })}
                </time>
              </p>
            )}
            {handoff.state === "OFFERED" && (
              <button
                type="button"
                disabled={busy || !online}
                onClick={() => void command({ action: "cancel", handoffId: handoff.id })}
              >
                Cancel send
              </button>
            )}
            {["COMMITTED", "ACKNOWLEDGED"].includes(handoff.state) &&
              !snapshot?.presentations.some((p) => objectKey(p.object) === objectKey(handoff.object)) && (
                <button
                  type="button"
                  disabled={busy || !online}
                  onClick={() => void command({ action: "recover", object: handoff.object })}
                >
                  Recover {handoff.title} here
                </button>
              )}
          </div>
        );
        return gestureFeedbackRoot && gestureReceipt === handoff.id
          ? createPortal(receipt, gestureFeedbackRoot, handoff.id)
          : receipt;
      })}
      {snapshot?.presentations.length ? (
        <details className={`${styles.viewOptions} ${layoutStyles.viewOptions}`} ref={connectedViewOptions}>
          <summary>Connected view options</summary>
          {snapshot.presentations.map((p) => (
            <div key={objectKey(p.object)}>
              <p>
                {p.title} · {p.custody === snapshot.surfaceId ? "Controlled here" : "Read-only companion view"}
              </p>
              {p.custody !== snapshot.surfaceId && (
                <button
                  type="button"
                  disabled={busy || !online}
                  onClick={() => void command({ action: "recover", object: p.object })}
                >
                  Recover view here
                </button>
              )}
              <button
                type="button"
                disabled={busy || !online}
                onClick={() => void command({ action: "close", object: p.object })}
              >
                Close companion view
              </button>
            </div>
          ))}
        </details>
      ) : null}
      {deliveryRoot
        ? createPortal(
            <div className={layoutStyles.deliveryRecovery}>
              <p role="status">{message}</p>
              {retryControl}
            </div>,
            deliveryRoot,
          )
        : retryControl}
      <p className={styles.status} role="status" aria-live="polite">
        {!deliveryRoot && message}
      </p>
    </section>
  );
}
