"use client";
import { createBrowserUuid } from "@/lib/browser-uuid";
import { sequencePuzzleViewSchema } from "@/chronicle/sequence-puzzle";
import { compositionViewSchema } from "@/chronicle/puzzle-composition";
import { ComposedPuzzle } from "@/components/player/journal/ComposedPuzzle";
import { SequencePuzzle } from "./SequencePuzzle";

import Link from "next/link";
import styles from "./ChronicleJournalSession.module.css";
import { ParallaxJournalProvider, ChronicleLensEntry } from "@/components/player/parallax/ChronicleLens";
import { CrossdeckDevices } from "@/components/crossdeck/CrossdeckDevices";
import { CrossdeckHandoff } from "@/components/crossdeck/CrossdeckHandoff";
import { CrossdeckContinuityProvider } from "@/components/crossdeck/CrossdeckContinuity";
import { CrossdeckCompanion } from "@/components/crossdeck/CrossdeckCompanion";
import type { CrossdeckConnection } from "@/components/crossdeck/useCrossdeckSession";
import { VoyageContext, type VoyageContextData } from "@/components/crossdeck/VoyageContext";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { JournalPhaseOutcome, MotionMode } from "@/animation/core/animation-types";
import { useMotionMode } from "@/animation/motion/useMotionMode";
import {
  createJournalReadyReceipt,
  isJournalInteractive,
  resolveJournalOpeningPolicy,
  waitForJournalReadiness,
  waitForJournalPhase,
  type JournalOpeningPhase,
  type JournalOpeningPolicy,
  type JournalReadyReceipt,
  type JournalReadyReason,
} from "@/animation/journal/opening-machine";
import type {
  FlipBookPage,
  PageFlipBookHandle,
  PageFlipReadinessSnapshot,
  PageTurnLifecycleEvent,
} from "@/components/animation/PageFlipBook";
import { resolveStoryMotion } from "@/animation/presentation/story-motion";
import { PhysicalJournalBook } from "@/components/player/journal/PhysicalJournalBook";
import { ChronicleJournalPageContent, type JournalAsset } from "@/components/player/journal/ChronicleJournalPage";
import { LandfallJournalChart, LandfallJournalProvider } from "@/components/player/journal/LandfallJournalChart";
import { TechnicalDetails } from "@/components/ui/TechnicalDetails";
import {
  emptyJournalReadingState,
  type PlayerJournalBlock,
  type PlayerJournalProjection,
  type PlayerJournalReadingState,
  type PlayerJournalReadingStateInput,
} from "@/chronicle/journal-contract";
import {
  buildChronicleJournalPages,
  pageIndexForJournalBlock,
  pageIndexForJournalChapter,
  pageIndexForReadingState,
} from "@/chronicle/journal-page-model";
import type { JsonObject } from "@/chronicle/types";
import { platformCopy } from "@/language/platform-copy";
import { playerCopy } from "@/language/player-copy";
import { membershipPresenceDeviceId } from "@/platform/presence-client";

export type SessionState = {
  csrfToken?: string;
  puzzleCrewProgress?: { entryId: string; solved: number; required: number; eligible: boolean; solvedByYou: boolean };
  session: {
    id: string;
    status: string;
    previewMode: boolean;
    versionId: string;
    versionLabel: string;
    versionPublishedAt: string | null;
    versionChecksum: string | null;
    currentSequence: number;
    startedAt: string;
    updatedAt: string;
    completedAt: string | null;
  };
  tale: { title: string; slug: string; subtitle: string | null; shortDescription: string | null };
  chapter: { id: string; title: string; subtitle: string | null; orderIndex: number } | null;
  block: {
    id: string;
    blockType: string;
    title: string;
    configuration: JsonObject;
    connections: Array<{ targetBlockId: string; connectionType: string; label?: string | null }>;
  } | null;
  pendingVerification: { id: string; providerType: string; expiresAt: string | null } | null;
  assets: JournalAsset[];
  journal: PlayerJournalProjection;
};

type ProgressionEvent = { id: string; eventType: string; sequence: number; createdAt: string };
export type ConnectionState = "connecting" | "live" | "reconnecting" | "offline" | "revoked" | "archived";

type JournalTeardown = () => void;

function onceJournalTeardown(teardown: JournalTeardown): JournalTeardown {
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    teardown();
  };
}

export type JournalTeardownRegistry = {
  register: (teardown: JournalTeardown) => () => void;
  dispose: () => void;
  isDisposed: () => boolean;
  activeCount: () => number;
};

export function createJournalTeardownRegistry(): JournalTeardownRegistry {
  const teardowns = new Set<JournalTeardown>();
  let disposed = false;

  return {
    register(teardown) {
      if (disposed) {
        teardown();
        return () => undefined;
      }
      teardowns.add(teardown);
      return () => {
        teardowns.delete(teardown);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const pending = [...teardowns].reverse();
      teardowns.clear();
      for (const teardown of pending) {
        try {
          teardown();
        } catch {
          // A failed resource cleanup must not strand the remaining resources.
        }
      }
    },
    isDisposed: () => disposed,
    activeCount: () => teardowns.size,
  };
}

export type JournalOpeningConsumerStatus =
  | "idle"
  | "running"
  | "completed"
  | "completed-fallback"
  | "aborted"
  | "failure"
  | "skipped";

type JournalPhaseFailureOutcome = Exclude<
  JournalPhaseOutcome,
  { status: "completed" | "completed-fallback" | "aborted" }
>;

export type JournalOpeningRunResult =
  | { status: "completed" }
  | { status: "completed-fallback"; reasons: string[] }
  | { status: "aborted"; phase: JournalOpeningPhase }
  | { status: "failure"; outcome: JournalPhaseFailureOutcome };

type JournalPhaseWaiter = typeof waitForJournalPhase;

export function journalOpeningAllowsPersistence(status: JournalOpeningConsumerStatus) {
  return status === "completed" || status === "completed-fallback" || status === "skipped";
}

function phaseFailureReason(outcome: JournalPhaseFailureOutcome): JournalReadyReason {
  return outcome.status === "timed-out" ? "phase-timeout" : "runtime-failure";
}

function usableFocusTarget(element: HTMLElement | null): element is HTMLElement {
  return Boolean(
    element?.isConnected && !element.hidden && !element.closest("[inert]") && !element.closest('[aria-hidden="true"]'),
  );
}

function waitForReadableReducedFrame(phase: JournalOpeningPhase, signal: AbortSignal): Promise<JournalPhaseOutcome> {
  if (signal.aborted) return Promise.resolve({ status: "aborted", phase });
  const startedAt = performance.now();
  return new Promise((resolve) => {
    const finish = (status: "completed" | "aborted") => {
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
      signal.removeEventListener("abort", abort);
      if (status === "aborted") resolve({ status, phase });
      else resolve({ status, phase, finiteAnimationCount: 0, durationMs: Math.round(performance.now() - startedAt) });
    };
    const abort = () => finish("aborted");
    const frame = requestAnimationFrame(() => finish("completed"));
    const deadline = setTimeout(() => finish("completed"), 100);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function runJournalOpeningPhases({
  root,
  phases,
  mode,
  signal,
  onPhase,
  waitForPhase = waitForJournalPhase,
}: {
  root: HTMLElement;
  phases: readonly JournalOpeningPhase[];
  mode: MotionMode;
  signal: AbortSignal;
  onPhase: (phase: JournalOpeningPhase) => void;
  waitForPhase?: JournalPhaseWaiter;
}): Promise<JournalOpeningRunResult> {
  const fallbackReasons: string[] = [];
  for (const phase of phases) {
    if (signal.aborted) return { status: "aborted", phase };
    let outcome: JournalPhaseOutcome;
    try {
      onPhase(phase);
      outcome = await waitForPhase(root, phase, mode, signal);
    } catch {
      return {
        status: "failure",
        outcome: { status: "runtime-failed", phase, errorCode: "journal-phase-wait-rejected" },
      };
    }
    if (outcome.status === "completed") continue;
    if (outcome.status === "completed-fallback") {
      fallbackReasons.push(outcome.reason);
      continue;
    }
    if (outcome.status === "aborted") return { status: "aborted", phase: outcome.phase };
    return { status: "failure", outcome };
  }
  return fallbackReasons.length
    ? { status: "completed-fallback", reasons: [...new Set(fallbackReasons)] }
    : { status: "completed" };
}

type ChronicleJournalSessionProps = Readonly<{
  sessionId: string;
  identitySession?: boolean;
  instruments?: React.ReactNode;
  companion?: CrossdeckConnection;
}>;

export function ChronicleJournalSession({
  sessionId,
  identitySession = false,
  instruments,
  companion,
}: ChronicleJournalSessionProps) {
  const identityKey = `${companion ? "companion" : identitySession ? "identity" : "compatibility"}:${sessionId}`;
  return (
    <CrossdeckContinuityProvider key={identityKey}>
      <ChronicleJournalSessionIdentity
        key={identityKey}
        sessionId={sessionId}
        identitySession={identitySession}
        instruments={instruments}
        companion={companion}
      />
    </CrossdeckContinuityProvider>
  );
}

function ChronicleJournalSessionIdentity({
  sessionId,
  identitySession = false,
  instruments,
  companion,
}: ChronicleJournalSessionProps) {
  const companionMode = Boolean(companion);
  const root = useRef<HTMLElement>(null);
  const measureReadingDock = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const shell = node.closest<HTMLElement>(".chronicle-journal-shell");
    const measure = () => {
      shell?.style.setProperty("--journal-reading-dock-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node, { box: "border-box" });
    return () => {
      observer.disconnect();
      shell?.style.removeProperty("--journal-reading-dock-height");
    };
  }, []);
  const book = useRef<PageFlipBookHandle>(null);
  const journalHeading = useRef<HTMLHeadingElement>(null);
  const openingStatus = useRef<HTMLDivElement>(null);
  const openingFocusOrigin = useRef<HTMLElement | null>(null);
  const pendingOpeningFocus = useRef<{ origin: HTMLElement | null; generation: number } | null>(null);
  const activeOpeningPolicy = useRef<JournalOpeningPolicy | null>(null);
  const chapterDrawer = useRef<HTMLElement>(null);
  const objectDrawer = useRef<HTMLElement>(null);
  const [gestureFeedbackRoot, setGestureFeedbackRoot] = useState<HTMLDivElement | null>(null);
  const drawerFocusOrigin = useRef<HTMLElement | null>(null);
  const previousDrawer = useRef<PlayerJournalReadingState["openDrawer"]>(null);
  const openingRun = useRef<AbortController | null>(null);
  const openingRelease = useRef<(() => void) | null>(null);
  const openingGeneration = useRef(0);
  const openingBusy = useRef(false);
  const initializedOpening = useRef(false);
  const initializedPage = useRef(false);
  const processedSequence = useRef(0);
  const followingCurrent = useRef(true);
  const pageTurnCue = useRef<HTMLAudioElement | null>(null);
  const readingRef = useRef<PlayerJournalReadingState>(emptyJournalReadingState);
  const stateRef = useRef<SessionState | null>(null);
  const [state, setState] = useState<SessionState | null>(null);
  const [reading, setReading] = useState<PlayerJournalReadingState>(emptyJournalReadingState);
  const [readingReady, setReadingReady] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [openingPhase, setOpeningPhase] = useState<JournalOpeningPhase>("ENTRY_IDLE");
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [currentPage, setCurrentPage] = useState(0);
  const [turnExitMotion, setTurnExitMotion] = useState("minimize");
  const [pendingEvent, setPendingEvent] = useState<ProgressionEvent | null>(null);
  const [newContent, setNewContent] = useState(false);
  const [liveNotice, setLiveNotice] = useState("");
  const [lensPresented, setLensPresented] = useState(false);
  const [connectionPresented, setConnectionPresented] = useState(false);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [openingOutcome, setOpeningOutcome] = useState<JournalOpeningConsumerStatus>("idle");
  const [openingNotice, setOpeningNotice] = useState("");
  const [readyReceipt, setReadyReceipt] = useState<JournalReadyReceipt | null>(null);
  const [pagePresentation, setPagePresentation] = useState<PageFlipReadinessSnapshot["status"] | "awaiting report">(
    "awaiting report",
  );
  const [replayControlsMounted, setReplayControlsMounted] = useState(false);
  const { mode, policy: motionPolicy, cycle: cycleMotion, ready: motionPolicyReady = true } = useMotionMode();
  const openingMode = useRef(mode);
  const teardownRegistry = useRef<JournalTeardownRegistry>(createJournalTeardownRegistry());
  const archiveMode = Boolean(state && (state.journal.mode === "historical" || state.session.status === "COMPLETED"));

  useEffect(() => {
    if (localStorage.getItem("forever-muted") === "true") return;
    const cue = new Audio("/sounds/journal-page-turn.wav");
    cue.preload = "auto";
    pageTurnCue.current = cue;
    return () => {
      pageTurnCue.current = null;
      cue.pause();
    };
  }, []);

  const trackedRequest = useCallback(() => {
    const registry = teardownRegistry.current;
    const controller = new AbortController();
    const release = registry.register(() => controller.abort());
    return { controller, registry, release };
  }, []);

  const recordPageFlipReadiness = useCallback((snapshot: PageFlipReadinessSnapshot) => {
    if (root.current) root.current.dataset.pageFlipReadiness = snapshot.status;
    setPagePresentation(snapshot.status);
  }, []);

  const forcePageFlipReadableFallback = useCallback((reason: string) => {
    const handle = book.current;
    if (!handle) return false;
    try {
      handle.forceReadableFallback(reason);
      return handle.readiness().ready;
    } catch {
      return false;
    }
  }, []);

  const stopOpeningRun = useCallback(() => {
    const controller = openingRun.current;
    openingRun.current = null;
    openingRelease.current?.();
    openingRelease.current = null;
    openingGeneration.current += 1;
    openingBusy.current = false;
    controller?.abort();
  }, []);

  useLayoutEffect(() => {
    const registry = createJournalTeardownRegistry();
    teardownRegistry.current = registry;
    return () => {
      stopOpeningRun();
      registry.dispose();
    };
  }, [sessionId, stopOpeningRun]);

  const load = useCallback(
    async (event?: ProgressionEvent) => {
      const request = trackedRequest();
      try {
        const response = await fetch(`/api/play/sessions/${sessionId}`, {
          cache: "no-store",
          signal: request.controller.signal,
        });
        const body = (await response.json()) as SessionState & { error?: string };
        if (request.registry.isDisposed()) return null;
        if (!response.ok) {
          setError(body.error ?? "This Voyage Journal could not be opened. Your progress has not changed. Try again.");
          if (companionMode && [401, 403, 404].includes(response.status)) {
            stateRef.current = null;
            setState(null);
            setConnection("revoked");
          }
          return null;
        }
        stateRef.current = body;
        setState(body);
        setError("");
        if (event)
          setPendingEvent({
            ...event,
            sequence: Math.max(event.sequence, body.session.currentSequence),
          });
        return body;
      } catch (cause) {
        if (request.controller.signal.aborted) return null;
        if (companionMode) {
          setConnection(navigator.onLine === false ? "offline" : "reconnecting");
          setError("Your connection was interrupted. Reconnect to check the current Voyage.");
          return null;
        }
        throw cause;
      } finally {
        request.release();
      }
    },
    [companionMode, sessionId, trackedRequest],
  );

  useEffect(() => {
    const registry = teardownRegistry.current;
    queueMicrotask(() => {
      if (registry.isDisposed()) return;
      setNow(Date.now());
      void load();
    });
    const timer = setInterval(() => setNow(Date.now()), 500);
    const clearTimer = onceJournalTeardown(() => clearInterval(timer));
    const release = registry.register(clearTimer);
    return () => {
      clearTimer();
      release();
    };
  }, [load]);

  useEffect(() => {
    if (!identitySession || !state?.csrfToken || ["COMPLETED", "CANCELLED", "ABANDONED"].includes(state.session.status))
      return;
    let active = true;
    let membershipId: string | null = null;
    const deviceInstanceId = membershipPresenceDeviceId();
    const report = (disconnected = false) => {
      const current = stateRef.current;
      if (!active || !membershipId || !current?.csrfToken) return;
      void fetch(`/api/player/playthroughs/${sessionId}/presence`, {
        method: "POST",
        keepalive: disconnected,
        headers: { "Content-Type": "application/json", "x-csrf-token": current.csrfToken },
        body: JSON.stringify({
          membershipId,
          deviceInstanceId,
          acknowledgedSequence: current.session.currentSequence,
          safeActivity: disconnected ? "RECONNECTING" : "JOURNAL",
          disconnected,
        }),
      }).catch(() => undefined);
    };
    void fetch(`/api/player/playthroughs/${sessionId}`, { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as { playthrough?: { membershipId?: string } };
        if (active && response.ok && body.playthrough?.membershipId) {
          membershipId = body.playthrough.membershipId;
          report();
        }
      })
      .catch(() => undefined);
    const timer = window.setInterval(() => {
      if (!document.hidden && navigator.onLine) report();
    }, 20_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      // A best-effort clean close is intentionally non-authoritative; timeout
      // classification remains the source of truth if it cannot be delivered.
      if (membershipId) {
        active = true;
        report(true);
        active = false;
      }
    };
  }, [identitySession, sessionId, state?.csrfToken, state?.session.status]);

  useEffect(() => {
    const registry = teardownRegistry.current;
    if (companionMode) {
      queueMicrotask(() => {
        if (!registry.isDisposed()) setReadingReady(true);
      });
      return;
    }
    let cancelled = false;
    let cancelRequest: (() => void) | null = null;
    void (async () => {
      if (identitySession) {
        const request = trackedRequest();
        cancelRequest = onceJournalTeardown(() => {
          request.controller.abort();
          request.release();
        });
        try {
          const response = await fetch(`/api/player/playthroughs/${sessionId}/journal-state`, {
            cache: "no-store",
            signal: request.controller.signal,
          });
          const body = (await response.json()) as { readingState?: PlayerJournalReadingState };
          if (!cancelled && !request.registry.isDisposed() && response.ok && body.readingState) {
            readingRef.current = body.readingState;
            setReading(body.readingState);
          }
        } catch (cause) {
          if (!request.controller.signal.aborted) throw cause;
        } finally {
          request.release();
          cancelRequest = null;
        }
      } else {
        const stored = localStorage.getItem(`chronicle-journal:${sessionId}`);
        if (stored) {
          try {
            const value = { ...emptyJournalReadingState, ...JSON.parse(stored) } as PlayerJournalReadingState;
            readingRef.current = value;
            setReading(value);
          } catch {
            localStorage.removeItem(`chronicle-journal:${sessionId}`);
          }
        }
      }
      if (!cancelled && !registry.isDisposed()) setReadingReady(true);
    })();
    return () => {
      cancelled = true;
      cancelRequest?.();
      cancelRequest = null;
    };
  }, [companionMode, identitySession, sessionId, trackedRequest]);

  const saveReading = useCallback(
    (patch: PlayerJournalReadingStateInput) => {
      if (companionMode) return;
      const next: PlayerJournalReadingState = {
        ...readingRef.current,
        ...patch,
        lastEventSequence: Math.max(
          readingRef.current.lastEventSequence,
          patch.lastEventSequence ?? readingRef.current.lastEventSequence,
        ),
        updatedAt: new Date().toISOString(),
      };
      readingRef.current = next;
      setReading(next);
      if (identitySession) {
        const csrfToken = stateRef.current?.csrfToken;
        if (!csrfToken) return;
        const request = trackedRequest();
        void fetch(`/api/player/playthroughs/${sessionId}/journal-state`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
          body: JSON.stringify(patch),
          signal: request.controller.signal,
        })
          .catch(() => undefined)
          .finally(request.release);
      } else localStorage.setItem(`chronicle-journal:${sessionId}`, JSON.stringify(next));
    },
    [companionMode, identitySession, sessionId, trackedRequest],
  );

  const settleJournalReady = useCallback(
    (
      policy: JournalOpeningPolicy,
      reason: JournalReadyReason,
      outcome: JournalOpeningConsumerStatus,
      notice: string,
    ) => {
      const receipt = createJournalReadyReceipt(policy, reason);
      const focusOrigin = openingFocusOrigin.current;
      const focusGeneration = openingGeneration.current;
      openingFocusOrigin.current = null;
      pendingOpeningFocus.current = { origin: focusOrigin, generation: focusGeneration };
      activeOpeningPolicy.current = null;
      setOpeningPhase(receipt.finalPhase);
      setOpeningOutcome(outcome);
      setOpeningNotice(notice);
      setReadyReceipt(receipt);
      setReplayControlsMounted(true);
      if (receipt.persistHasOpened) saveReading({ hasOpened: true });
    },
    [saveReading],
  );

  useLayoutEffect(() => {
    if (openingPhase !== "JOURNAL_READY") return;
    const pending = pendingOpeningFocus.current;
    pendingOpeningFocus.current = null;
    if (!pending || teardownRegistry.current.isDisposed() || openingGeneration.current !== pending.generation) {
      return;
    }
    const target = usableFocusTarget(pending.origin) ? pending.origin : journalHeading.current;
    target?.focus({ preventScroll: true });
  }, [openingPhase]);

  const startOpening = useCallback(
    async (policy: JournalOpeningPolicy, focusOrigin?: HTMLElement | null) => {
      const rootElement = root.current;
      if (openingBusy.current || !rootElement) return;
      const hasReadableReducedBook =
        policy.composition === "reduced" &&
        rootElement.dataset.journalPhase === "JOURNAL_READY" &&
        rootElement.dataset.pageFlipReadiness === "reduced";
      openingBusy.current = true;
      activeOpeningPolicy.current = policy;
      openingFocusOrigin.current =
        focusOrigin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      const generation = ++openingGeneration.current;
      const controller = new AbortController();
      openingRun.current = controller;
      openingRelease.current = teardownRegistry.current.register(() => controller.abort());
      setOpeningOutcome("running");
      setOpeningNotice("");
      setReadyReceipt(null);
      queueMicrotask(() => openingStatus.current?.focus({ preventScroll: true }));

      const result = await runJournalOpeningPhases({
        root: rootElement,
        phases: policy.phases,
        mode,
        signal: controller.signal,
        waitForPhase: hasReadableReducedBook
          ? (_root, phase, _mode, signal) => waitForReadableReducedFrame(phase, signal)
          : waitForJournalPhase,
        // JOURNAL_READY is committed only after the public PageFlip readiness handoff below.
        onPhase: (phase) => flushSync(() => setOpeningPhase(phase === "JOURNAL_READY" ? "BOOK_SETTLING" : phase)),
      });

      const readiness =
        result.status === "completed" || result.status === "completed-fallback"
          ? await waitForJournalReadiness(() => book.current?.readiness() ?? null, controller.signal)
          : null;

      if (openingGeneration.current !== generation || openingRun.current !== controller) return;
      openingRun.current = null;
      openingRelease.current?.();
      openingRelease.current = null;
      openingBusy.current = false;

      if (result.status === "completed" || result.status === "completed-fallback") {
        if (readiness?.status === "aborted") {
          if (!forcePageFlipReadableFallback("Journal opening readiness was interrupted")) {
            setOpeningOutcome("failure");
            setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
            return;
          }
          settleJournalReady(
            policy,
            "recoverable-interruption",
            "aborted",
            "Page preparation was interrupted. The Voyage Journal is ready in its readable final state.",
          );
          return;
        }
        if (readiness?.status !== "ready") {
          const fallbackReason =
            readiness?.status === "timed-out" ? "PageFlip readiness timed out" : "PageFlip readiness probe failed";
          if (!forcePageFlipReadableFallback(fallbackReason)) {
            setOpeningOutcome("failure");
            setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
            return;
          }
          settleJournalReady(
            policy,
            "pageflip-readiness-failure",
            "failure",
            "Page turning could not report ready in time. The Voyage Journal is available in a readable fallback state.",
          );
          return;
        }
        const readinessFallback = ["fallback", "reduced"].includes(readiness.readinessStatus);
        const settledOutcome =
          result.status === "completed-fallback" || readinessFallback ? "completed-fallback" : result.status;
        const publishReady = () =>
          settleJournalReady(
            policy,
            settledOutcome,
            settledOutcome,
            readinessFallback
              ? "Page turning is using its readable fallback. The Voyage Journal is ready."
              : result.status === "completed-fallback"
                ? "Motion was reduced. The Voyage Journal is open in its readable final state."
                : "",
          );
        // Publish within the first available frame when the static book is already readable.
        if (hasReadableReducedBook && readiness.readinessStatus === "reduced") flushSync(publishReady);
        else publishReady();
        return;
      }

      if (result.status === "aborted") {
        if (!forcePageFlipReadableFallback("Journal opening was interrupted")) {
          setOpeningOutcome("failure");
          setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
          return;
        }
        settleJournalReady(
          policy,
          "recoverable-interruption",
          "aborted",
          "The opening was interrupted. The journal is ready in its readable final state.",
        );
        return;
      }

      const phaseFailureReadiness = book.current?.readiness() ?? null;
      if (phaseFailureReadiness?.ready) {
        const runtimeStillAvailable = phaseFailureReadiness.status === "ready";
        settleJournalReady(
          policy,
          phaseFailureReason(result.outcome),
          "failure",
          runtimeStillAvailable
            ? "The animated opening could not finish. The journal and page turning are ready."
            : "The animated opening could not finish. The journal is ready in a readable fallback state.",
        );
        return;
      }

      if (!forcePageFlipReadableFallback(`Journal opening phase failed: ${result.outcome.status}`)) {
        setOpeningOutcome("failure");
        setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
        return;
      }
      settleJournalReady(
        policy,
        phaseFailureReason(result.outcome),
        "failure",
        "The animated opening could not finish. The journal is ready in a readable fallback state.",
      );
    },
    [forcePageFlipReadableFallback, mode, settleJournalReady],
  );

  const abortOpeningForMotionChange = useCallback(() => {
    if (!openingRun.current) return;
    const policy = activeOpeningPolicy.current;
    stopOpeningRun();
    if (!policy) return;
    if (forcePageFlipReadableFallback("Motion changed during the journal opening")) {
      settleJournalReady(
        policy,
        "motion-changed",
        "aborted",
        "Motion changed during the opening. The journal is ready without replaying the ceremony.",
      );
      return;
    }
    setOpeningOutcome("failure");
    setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
  }, [forcePageFlipReadableFallback, settleJournalReady, stopOpeningRun]);

  const changeMotionMode = useCallback(() => {
    abortOpeningForMotionChange();
    cycleMotion();
  }, [abortOpeningForMotionChange, cycleMotion]);

  useEffect(() => {
    if (!state || !readingReady || liveReady) return;
    const registry = teardownRegistry.current;
    processedSequence.current = state.session.currentSequence;
    queueMicrotask(() => {
      if (registry.isDisposed()) return;
      if (reading.lastEventSequence < state.session.currentSequence)
        saveReading({ lastEventSequence: state.session.currentSequence });
      if (archiveMode) setConnection("archived");
      setLiveReady(true);
    });
  }, [archiveMode, liveReady, reading.lastEventSequence, readingReady, saveReading, state]);

  useEffect(() => {
    if (!liveReady || archiveMode) return;
    const registry = teardownRegistry.current;
    const source = new EventSource(`/api/play/sessions/${sessionId}/events?after=${processedSequence.current}`);
    source.onopen = () => {
      if (!registry.isDisposed()) setConnection("live");
    };
    source.onerror = () => {
      if (!registry.isDisposed()) setConnection(navigator.onLine === false ? "offline" : "reconnecting");
    };
    function accessRevoked() {
      if (registry.isDisposed()) return;
      setConnection("revoked");
      setError("");
      if (companionMode) {
        stateRef.current = null;
        setState(null);
      }
      closeSource();
    }
    function progression(message: Event) {
      if (registry.isDisposed()) return;
      try {
        const event = JSON.parse((message as MessageEvent<string>).data) as ProgressionEvent;
        if (event.sequence <= processedSequence.current) return;
        void load(event);
      } catch {
        setConnection("reconnecting");
      }
    }
    source.addEventListener("access-revoked", accessRevoked);
    source.addEventListener("progression", progression);
    const closeSource = onceJournalTeardown(() => {
      source.onopen = null;
      source.onerror = null;
      source.removeEventListener("access-revoked", accessRevoked);
      source.removeEventListener("progression", progression);
      source.close();
    });
    const release = registry.register(closeSource);
    return () => {
      closeSource();
      release();
    };
  }, [archiveMode, companionMode, liveReady, load, sessionId]);

  useEffect(() => {
    if (connection === "live" || connection === "revoked" || !liveReady || archiveMode) return;
    const registry = teardownRegistry.current;
    const timer = setInterval(() => void load(), 5000);
    const clearTimer = onceJournalTeardown(() => clearInterval(timer));
    const release = registry.register(clearTimer);
    return () => {
      clearTimer();
      release();
    };
  }, [archiveMode, connection, liveReady, load]);

  const pages = useMemo(
    () =>
      state
        ? buildChronicleJournalPages(state.journal, {
            title: state.tale.title,
            subtitle: state.tale.subtitle,
            versionLabel: state.session.versionLabel,
            publishedAt: state.session.versionPublishedAt,
            completedAt: state.session.completedAt,
          })
        : [],
    [state],
  );
  const flipPages = useMemo<FlipBookPage[]>(
    () =>
      pages.map((page, index) => ({
        id: page.id,
        density: page.density,
        label: page.label,
        content: (
          <ChronicleJournalPageContent
            page={page}
            assets={state?.assets ?? []}
            chart={
              index === currentPage && reading.openDrawer !== "map" && page.block?.blockType === "livingChart" ? (
                <LandfallJournalChart
                  readOnly={page.block.progress !== "active" || state?.session.status === "COMPLETED"}
                  blockId={page.block.id}
                  worldspaceId={String(page.block.configuration.worldspaceId ?? "")}
                />
              ) : undefined
            }
          />
        ),
      })),
    [pages, state?.assets, state?.session, currentPage, reading.openDrawer],
  );
  const contextBlocks = useMemo(
    () => state?.journal.chapters.flatMap((chapter) => chapter.blocks) ?? [],
    [state?.journal],
  );
  const initialPage = useMemo(
    () => pageIndexForReadingState(pages, reading.pageId, state?.journal.currentBlockId ?? null),
    [pages, reading.pageId, state?.journal.currentBlockId],
  );

  useEffect(() => {
    if (companionMode || !pages.length || initializedPage.current) return;
    initializedPage.current = true;
    setCurrentPage(initialPage);
    followingCurrent.current = pages[initialPage]?.blockId === state?.journal.currentBlockId;
  }, [companionMode, initialPage, pages, state?.journal.currentBlockId]);

  useEffect(() => {
    if (companionMode) return;
    if (!motionPolicyReady || !state || !readingReady || !root.current || initializedOpening.current) return;
    const registry = teardownRegistry.current;
    initializedOpening.current = true;
    const request = archiveMode
      ? "completed-archive"
      : reading.hasOpened || state.session.previewMode
        ? "returning"
        : "first";
    const policy = resolveJournalOpeningPolicy({ request, mode });
    if (policy.autoStart) {
      queueMicrotask(() => {
        if (!registry.isDisposed()) void startOpening(policy);
      });
    }
  }, [archiveMode, companionMode, mode, motionPolicyReady, reading.hasOpened, readingReady, startOpening, state]);

  useEffect(() => {
    if (openingMode.current === mode) return;
    openingMode.current = mode;
    abortOpeningForMotionChange();
  }, [abortOpeningForMotionChange, mode]);

  useEffect(() => {
    if (!pendingEvent || !state || !pages.length) return;
    if (pendingEvent.sequence <= processedSequence.current) {
      setPendingEvent(null);
      return;
    }
    processedSequence.current = pendingEvent.sequence;
    if (companionMode) {
      const label = eventLabel(pendingEvent.eventType, state);
      const registry = teardownRegistry.current;
      queueMicrotask(() => {
        if (registry.isDisposed()) return;
        setLiveNotice(label);
        setPendingEvent((current) => (current?.sequence === pendingEvent.sequence ? null : current));
      });
      return;
    }
    const target = pageIndexForJournalBlock(pages, state.journal.currentBlockId);
    const currentBlockId = pages[currentPage]?.blockId ?? null;
    const targetBlockId = pages[target]?.blockId ?? null;
    const label = eventLabel(pendingEvent.eventType, state);
    const registry = teardownRegistry.current;
    queueMicrotask(() => {
      if (!registry.isDisposed()) flushSync(() => setLiveNotice(""));
    });
    queueMicrotask(() => {
      if (registry.isDisposed()) return;
      setLiveNotice(label);
      setPendingEvent((current) => (current?.sequence === pendingEvent.sequence ? null : current));
    });
    if (followingCurrent.current || currentBlockId === targetBlockId) {
      if (target !== currentPage) book.current?.flipTo(target);
      setNewContent(false);
    } else setNewContent(true);
    saveReading({ lastEventSequence: pendingEvent.sequence });
  }, [companionMode, currentPage, pages, pendingEvent, saveReading, state]);

  useEffect(() => {
    const journalRoot = root.current;
    if (!readingReady || !journalRoot) return;
    const registry = teardownRegistry.current;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && readingRef.current.openDrawer) saveReading({ openDrawer: null });
    };
    journalRoot.addEventListener("keydown", close);
    const remove = onceJournalTeardown(() => journalRoot.removeEventListener("keydown", close));
    const release = registry.register(remove);
    return () => {
      remove();
      release();
    };
  }, [readingReady, saveReading, state?.session.id]);

  useEffect(() => {
    const prior = previousDrawer.current;
    previousDrawer.current = reading.openDrawer;
    const registry = teardownRegistry.current;
    queueMicrotask(() => {
      if (registry.isDisposed()) return;
      if (reading.openDrawer) {
        const panel = reading.openDrawer === "chapters" ? chapterDrawer.current : objectDrawer.current;
        panel?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
      } else if (prior) {
        const origin = drawerFocusOrigin.current;
        drawerFocusOrigin.current = null;
        const target = usableFocusTarget(origin) ? origin : journalHeading.current;
        target?.focus({ preventScroll: true });
      }
    });
  }, [reading.openDrawer]);

  async function openJournal(focusOrigin: HTMLElement) {
    await startOpening(resolveJournalOpeningPolicy({ request: "first", mode }), focusOrigin);
  }

  async function replayOpening(request: "manual-full-replay" | "manual-abbreviated-replay", focusOrigin: HTMLElement) {
    await startOpening(resolveJournalOpeningPolicy({ request, mode }), focusOrigin);
  }

  function skipOpening() {
    const policy = activeOpeningPolicy.current;
    stopOpeningRun();
    if (!policy) return;
    // Skipping the ceremony settles the presentation, not the book runtime.
    // Preserve an already-ready PageFlip so its responsive lifecycle remains
    // available; the static current-page fallback is only for an unavailable
    // runtime.
    if (book.current?.readiness().ready) {
      settleJournalReady(policy, "skipped", "skipped", "Opening skipped. The journal is ready.");
      return;
    }
    if (forcePageFlipReadableFallback("Journal opening skipped")) {
      settleJournalReady(policy, "skipped", "skipped", "Opening skipped. The journal is ready.");
      return;
    }
    setOpeningOutcome("failure");
    setOpeningNotice("The Voyage Journal could not prepare a readable page. Try Skip opening again.");
  }

  function toggleDrawer(drawer: NonNullable<PlayerJournalReadingState["openDrawer"]>, trigger: HTMLElement) {
    if (reading.openDrawer === drawer) {
      saveReading({ openDrawer: null });
      return;
    }
    drawerFocusOrigin.current = trigger;
    saveReading({ openDrawer: drawer });
  }

  function turnTo(page: number) {
    book.current?.flipTo(page);
    saveReading({ openDrawer: null });
  }

  function returnToCurrent() {
    if (!state) return;
    const page = pageIndexForJournalBlock(pages, state.journal.currentBlockId);
    followingCurrent.current = true;
    setNewContent(false);
    book.current?.flipTo(page);
  }

  async function act(
    action: "continue" | "confirm" | "answer" | "choice" | "timer" | "puzzle" | "puzzleHint",
    extra: JsonObject = {},
  ) {
    if (!state || state.journal.mode === "historical") return;
    const idempotencyKey = createBrowserUuid();
    setBusy(true);
    setError("");
    const request = trackedRequest();
    try {
      const response = await fetch(`/api/play/sessions/${sessionId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(state.csrfToken ? { "x-csrf-token": state.csrfToken } : {}),
        },
        body: JSON.stringify({ action, idempotencyKey, answer, ...extra }),
        signal: request.controller.signal,
      });
      const body = (await response.json()) as { state?: SessionState; accepted?: boolean; error?: string };
      if (request.registry.isDisposed()) return;
      if (!response.ok)
        setError(body.error ?? "The Voyage could not advance. Your progress has not changed. Try again.");
      else if (body.state) {
        const next = { ...body.state, csrfToken: body.state.csrfToken ?? state.csrfToken };
        stateRef.current = next;
        setState(next);
        setPendingEvent({
          id: `player:${idempotencyKey}`,
          eventType: "playerProgress",
          sequence: next.session.currentSequence,
          createdAt: new Date().toISOString(),
        });
        if (body.accepted) setAnswer("");
        return body.accepted;
      }
    } catch {
      if (!request.controller.signal.aborted && !request.registry.isDisposed()) {
        setError("The Voyage could not advance. Your progress has not changed. Try again.");
      }
    } finally {
      request.release();
      if (!request.registry.isDisposed()) setBusy(false);
    }
  }

  if (!state || !readingReady)
    return (
      <JournalStatus
        title={
          companionMode
            ? connection === "revoked"
              ? "Voyage access ended"
              : "Opening your companion"
            : "Opening Voyage Journal"
        }
        message={
          companionMode && connection === "revoked"
            ? "Return to your Chronicle Library to choose an available Voyage."
            : error || "Loading the current Passage..."
        }
        error={Boolean(error) || connection === "revoked"}
        motionMode={mode}
        motionLevel={motionPolicy.level}
      />
    );

  const journalReady = isJournalInteractive(openingPhase);
  const openingActive = !journalReady;
  const resetOpeningPresentation = openingPhase === "ENTRY_ACTIVATED" || readyReceipt?.reason === "skipped";
  const openingFeedback =
    openingNotice && (journalReady || openingOutcome === "aborted") ? (
      <p
        className="journal-opening-status journal-degradation-note"
        role={openingOutcome === "failure" ? "alert" : "status"}
      >
        {openingNotice}
      </p>
    ) : null;
  const voyageContext: VoyageContextData = {
    voyageId: state.session.id,
    versionId: state.session.versionId,
    title: state.tale.title,
  };
  const currentBlock = findCurrentBlock(state.journal);
  if (companion)
    return (
      <CrossdeckCompanion
        state={state}
        blocks={contextBlocks}
        assets={state.assets}
        mode={mode}
        connection={companion}
        liveConnection={connection}
        liveNotice={liveNotice}
        error={error}
        onRefresh={() => void load()}
      />
    );
  const choices =
    currentBlock &&
    ["choice", "locationChoice"].includes(currentBlock.blockType) &&
    Array.isArray(currentBlock.configuration.choices)
      ? (currentBlock.configuration.choices as Array<Record<string, unknown>>)
      : [];
  const waitRemaining = Math.max(0, Date.parse(state.pendingVerification?.expiresAt ?? "") - now);
  const currentObjective = objectiveOf(currentBlock);
  const historical = state.journal.mode === "historical";
  const composedPuzzle =
    !historical && currentBlock?.blockType === "sequencePuzzle" && currentBlock.configuration.version === 2;
  const composedVoyage =
    composedPuzzle ||
    contextBlocks.some((block) => block.blockType === "sequencePuzzle" && block.configuration.version === 2);
  const finaleFromComposition = composedVoyage && currentBlock?.blockType === "taleComplete";
  const showComposedObjective = !historical && (composedPuzzle || finaleFromComposition);
  // Runtime pages are imperative clones. Lens controls/modal stay on the live React surface.
  const spatialBlocks =
    connection === "revoked"
      ? []
      : [
          ...new Map(
            [
              currentBlock,
              ...pages.slice(currentPage, currentPage + 2).map((page) => page.block),
              ...[...contextBlocks].reverse(),
            ]
              .filter((block): block is PlayerJournalBlock => Boolean(block?.presentation.spatialMoment))
              .map((block) => [block.id, block]),
          ).values(),
        ];

  return (
    <LandfallJournalProvider
      revision={state.session.currentSequence}
      sessionId={sessionId}
      publishedVersionId={state.session.versionId}
      mode={mode}
      passages={contextBlocks}
      historical={state.session.status === "COMPLETED"}
      csrfToken={state.csrfToken ?? ""}
      loadEnabled={
        journalReady && (reading.openDrawer === "map" || pages[currentPage]?.block?.blockType === "livingChart")
      }
      enabled={
        journalReady &&
        (reading.openDrawer === "map" ||
          (pages[currentPage]?.block?.blockType === "livingChart" && pages[currentPage]?.block?.progress === "active"))
      }
      onProgress={() => {
        void load();
      }}
    >
      <ParallaxJournalProvider
        sessionId={sessionId}
        csrfToken={state.csrfToken ?? ""}
        voyageContext={voyageContext}
        onLensPresentationChange={setLensPresented}
      >
        <main
          ref={root}
          data-experience-voyage={state.session.id}
          data-experience-version={state.session.versionId}
          className={`voyage-shell chronicle-journal-shell ${styles.journalShell} mode-${state.journal.mode}${resetOpeningPresentation ? " journal-resetting" : ""}`}
          data-journal-phase={openingPhase}
          data-composed-voyage={composedVoyage || undefined}
          data-journal-opening-outcome={openingOutcome}
          data-journal-ready-reason={readyReceipt?.reason}
          data-live-event={liveNotice ? "revealed" : "idle"}
          data-motion-mode={mode}
          data-motion-level={motionPolicy.level}
          style={
            {
              "--player-text-scale": reading.textScale,
              "--texture-opacity": 1,
            } as React.CSSProperties
          }
        >
          <div className="ocean-depth" aria-hidden="true">
            <div data-scene-part="sky" />
            <div data-scene-part="horizon" />
            <div data-scene-part="ocean" />
            <div data-scene-part="fog-near" />
          </div>
          {instruments}
          <header
            className="chronicle-session-header persistent-interface"
            data-opening-actor="persistent-interface"
            aria-hidden={openingActive}
            inert={openingActive ? true : undefined}
          >
            <div className="journal-session-heading">
              <div
                className="journal-session-identity"
                aria-hidden={lensPresented || connectionPresented}
                inert={lensPresented || connectionPresented ? true : undefined}
              >
                <Link href="/player/library">← {platformCopy.chronicleLibrary.value}</Link>
                <p className="eyebrow">{historical ? "Voyage Record" : (state.chapter?.title ?? "Active Voyage")}</p>
                <VoyageContext voyage={voyageContext} heading />
              </div>
              {journalReady && spatialBlocks[0] && (
                <div className="journal-spatial-access">
                  <ChronicleLensEntry
                    key={`${spatialBlocks[0].id}:${spatialBlocks[0].presentation.spatialMoment!.version.checksum}`}
                    compact
                    moment={spatialBlocks[0].presentation.spatialMoment!}
                    blockId={spatialBlocks[0].id}
                    replayOnly={
                      historical || spatialBlocks[0].progress !== "active" || state.session.status !== "ACTIVE"
                    }
                  />
                </div>
              )}
            </div>
            <div className="journal-session-tools">
              {state.csrfToken && (
                <CrossdeckDevices
                  initialVoyage={sessionId}
                  compact
                  voyageContext={voyageContext}
                  onPresentationChange={setConnectionPresented}
                />
              )}
              {state.csrfToken && (
                <CrossdeckHandoff
                  voyageId={sessionId}
                  csrfToken={state.csrfToken}
                  gestureSource={reading.openDrawer === "map" || pages[currentPage]?.block?.journalKind === "map"}
                  gestureFeedbackRoot={gestureFeedbackRoot}
                  object={(() => {
                    const selected = pages[currentPage]?.block ?? currentBlock;
                    const family =
                      selected?.journalKind === "map"
                        ? "MAP"
                        : selected?.journalKind === "artifact"
                          ? "ARTIFACT"
                          : selected?.journalKind === "message" || selected?.journalKind === "story"
                            ? "NOTE"
                            : null;
                    return selected && family
                      ? { family, objectId: selected.id, version: state.session.versionId }
                      : null;
                  })()}
                  context={{
                    blockId: (pages[currentPage]?.block ?? currentBlock)?.id,
                    readingPosition: 0,
                    toolMode: reading.openDrawer === "map" ? "CHART" : "READ",
                  }}
                  captureContext={() => {
                    const content = root.current?.querySelector<HTMLElement>(
                      ".stf__item.--active .journal-leaf, .journal-page-content, .journal-leaf",
                    );
                    return {
                      readingPosition:
                        content && content.scrollHeight > content.clientHeight
                          ? content.scrollTop / (content.scrollHeight - content.clientHeight)
                          : 0,
                    };
                  }}
                  resume={async (ref, context) => {
                    const block = stateRef.current?.journal.chapters
                      .flatMap((chapter) => chapter.blocks)
                      .find((item) => item.id === ref.objectId);
                    if (!block || stateRef.current?.session.versionId !== ref.version)
                      throw new Error("Refresh the Voyage before opening this view.");
                    const page = pageIndexForJournalBlock(pages, ref.objectId);
                    followingCurrent.current = false;
                    book.current?.flipTo(page);
                    saveReading({
                      pageId: pages[page]?.id ?? null,
                      openDrawer: ref.family === "MAP" ? "map" : ref.family === "ARTIFACT" ? "artifacts" : null,
                    });
                    const displayed = () => {
                      const view = book.current;
                      if (!view?.readiness().ready) return false;
                      const current = view.currentPage();
                      return current === page || (view.orientation() === "landscape" && current + 1 === page);
                    };
                    const started = Date.now();
                    while (!displayed() && Date.now() - started < 5000)
                      await new Promise((resolve) => setTimeout(resolve, 50));
                    if (!displayed()) throw new Error("The Journal view is not ready to receive this item.");
                    if (ref.family === "NOTE")
                      requestAnimationFrame(() => {
                        const content = root.current?.querySelector<HTMLElement>(
                          ".stf__item.--active .journal-leaf, .journal-page-content, .journal-leaf",
                        );
                        if (content)
                          content.scrollTop =
                            (content.scrollHeight - content.clientHeight) * (context.readingPosition ?? 0);
                      });
                  }}
                />
              )}
              <span className={`runtime-connection ${connection}`} role="status">
                <i />
                {connection === "live"
                  ? "Captain channel connected"
                  : connection === "archived"
                    ? "Completed archive"
                    : connection === "revoked"
                      ? "Access revoked"
                      : connection === "offline"
                        ? "Offline"
                        : "Reconnecting"}
              </span>
              <button onClick={changeMotionMode}>Motion: {mode}</button>
              {replayControlsMounted && (
                <div role="group" aria-label="Journal opening replay">
                  <button onClick={(event) => void replayOpening("manual-full-replay", event.currentTarget)}>
                    Replay full opening
                  </button>
                  <button onClick={(event) => void replayOpening("manual-abbreviated-replay", event.currentTarget)}>
                    Replay short opening
                  </button>
                </div>
              )}
              <label>
                <span>Text size</span>
                <input
                  aria-label="Journal text size"
                  type="range"
                  min="0.85"
                  max="1.5"
                  step="0.05"
                  value={reading.textScale}
                  onChange={(event) => saveReading({ textScale: Number(event.target.value) })}
                />
              </label>
            </div>
          </header>

          {showComposedObjective && currentBlock && journalReady && !openingActive && (
            <aside
              className={styles.composedPage}
              data-ending={finaleFromComposition || undefined}
              aria-label="Current objective"
            >
              <div>
                {finaleFromComposition && <p className={styles.finaleCaption}>Final Passage</p>}
                <h2>{currentBlock.title}</h2>
              </div>
              <JournalActions
                state={state}
                currentBlock={currentBlock}
                choices={choices}
                answer={answer}
                setAnswer={setAnswer}
                waitRemaining={waitRemaining}
                busy={busy}
                finaleFromComposition={finaleFromComposition}
                act={act}
              />
              {error && <p role="alert">{error}</p>}
            </aside>
          )}

          <section
            className="physical-section journal-workspace chronicle-journal-workspace"
            aria-labelledby="chronicle-journal-heading"
            aria-hidden={openingActive}
            inert={openingActive ? true : undefined}
          >
            <header className="section-masthead">
              <div>
                <p className="eyebrow">{historical ? "Preserved Voyage Record" : "Active Voyage"}</p>
                <h2 ref={journalHeading} id="chronicle-journal-heading" tabIndex={-1}>
                  {state.session.versionLabel} Voyage Journal
                </h2>
              </div>
              <p>
                {historical
                  ? "Read-only pages from the exact edition this crew experienced."
                  : "The Captain releases each Passage for this Voyage."}
              </p>
            </header>
            {journalReady && openingFeedback}
            <PhysicalJournalBook
              ref={book}
              pages={flipPages}
              revision={state.session.currentSequence}
              mode={mode}
              openingPhase={openingPhase}
              interactive={journalReady}
              initialPage={initialPage}
              coverTitle={state.tale.title}
              coverSubtitle={historical ? "Preserved Voyage Record" : "Voyage Journal"}
              sealedMessage={
                historical
                  ? "This completed voyage remains sealed to its original edition."
                  : "The first released leaf waits beneath the Captain's seal."
              }
              tabs={state.journal.chapters.map((chapter) => ({
                id: chapter.id,
                ordinal: chapter.orderIndex + 1,
                label: chapter.title,
                state: chapter.blocks.every((block) => block.progress === "completed") ? "complete" : "released",
                pageIndex: pageIndexForJournalChapter(pages, chapter.id),
              }))}
              onReadinessChange={recordPageFlipReadiness}
              onSelectTab={turnTo}
              turnExitMotion={turnExitMotion}
              onPageChange={(page) => {
                setCurrentPage(page);
                const currentPageBlock = pages[page]?.blockId ?? null;
                followingCurrent.current = currentPageBlock === state.journal.currentBlockId;
                if (followingCurrent.current) setNewContent(false);
                saveReading({ pageId: pages[page]?.id ?? null });
              }}
              onPageTurn={() => {
                const cue = pageTurnCue.current;
                if (!cue || !motionPolicy.allowMotionCues) return;
                cue.currentTime = 0;
                void cue.play().catch(() => {
                  // Audio remains optional when the browser blocks playback.
                });
              }}
              onTurnLifecycle={(event: PageTurnLifecycleEvent) => {
                if (event.phase !== "turn-start") return;
                setTurnExitMotion(
                  resolveStoryMotion(pages[event.fromPage]?.block?.presentation.transitionOut, "minimize"),
                );
              }}
            />
          </section>

          {journalReady && spatialBlocks.length > 0 && (
            <section className="journal-spatial-details" aria-label="Spatial moments in your released passages">
              <strong>{spatialBlocks[0].presentation.spatialMoment!.version.title}</strong>
              <p>
                {historical || spatialBlocks[0].progress !== "active" || state.session.status !== "ACTIVE"
                  ? "Revisit this released scene in view-only mode."
                  : "Open this passage’s scene in your room."}
              </p>
              {spatialBlocks.slice(1).map((block) => (
                <details key={block.id}>
                  <summary>{block.title || "Earlier spatial scene"}</summary>
                  <ChronicleLensEntry
                    moment={block.presentation.spatialMoment!}
                    blockId={block.id}
                    replayOnly={historical || block.progress !== "active" || state.session.status !== "ACTIVE"}
                  />
                </details>
              ))}
            </section>
          )}

          {historical ? (
            <aside className="journal-historical-volume" aria-label="Historical volume information">
              <span>Historical volume</span>
              <strong>Preserved Voyage record</strong>
              <p>This completed Voyage is read-only and remains bound to the exact edition this Crew experienced.</p>
            </aside>
          ) : null}

          {(openingPhase === "ENTRY_IDLE" || openingPhase === "ENTRY_ACTIVATED") && (
            <div
              ref={openingStatus}
              className="journal-opening chronicle-opening"
              role="dialog"
              aria-modal="true"
              aria-labelledby="journal-opening-heading"
              tabIndex={-1}
            >
              <h2 id="journal-opening-heading" className="sr-only">
                Open the voyage journal
              </h2>
              {openingPhase === "ENTRY_IDLE" && <VoyageContext voyage={voyageContext} />}
              <button
                className="wax-open"
                aria-label="Open the journal"
                onClick={(event) => void openJournal(event.currentTarget)}
              >
                <span>✦</span>
                <strong>Open the journal</strong>
                <small>{reading.hasOpened ? "Return to your place" : platformCopy.beginVoyage.value}</small>
              </button>
              <Link href="/player/library">Return to {platformCopy.chronicleLibrary.value}</Link>
            </div>
          )}
          {openingPhase !== "ENTRY_IDLE" && !journalReady && (
            <div
              ref={openingStatus}
              className="journal-opening-status"
              role="dialog"
              aria-modal="true"
              aria-label="Journal opening in progress"
              tabIndex={-1}
            >
              <VoyageContext voyage={voyageContext} />
              <span>{openingLabel(openingPhase)}</span>
              {openingNotice && openingOutcome === "failure" && <p role="alert">{openingNotice}</p>}
              <button onClick={skipOpening}>Skip ceremony</button>
              <button onClick={changeMotionMode}>Motion: {mode}</button>
              <Link href="/player/library">Return to {platformCopy.chronicleLibrary.value}</Link>
            </div>
          )}
          {!journalReady && openingFeedback}

          {readyReceipt && readyReceipt.reason !== "completed" ? (
            <aside className="journal-technical-details" aria-label="Journal presentation details">
              <TechnicalDetails
                summary="Show journal presentation details"
                description="The readable Journal remains available. These details explain the presentation state for support or diagnosis."
              >
                <dl>
                  <div>
                    <dt>Opening result</dt>
                    <dd>{openingOutcome.replaceAll("-", " ")}</dd>
                  </div>
                  <div>
                    <dt>Readable presentation</dt>
                    <dd>{readyReceipt.reason.replaceAll("-", " ")}</dd>
                  </div>
                  <div>
                    <dt>Page presentation</dt>
                    <dd>{pagePresentation}</dd>
                  </div>
                </dl>
              </TechnicalDetails>
            </aside>
          ) : null}

          <aside
            ref={chapterDrawer}
            className={`journal-context-drawer journal-chapters-drawer ${reading.openDrawer === "chapters" ? "open" : ""}`}
            aria-hidden={reading.openDrawer !== "chapters"}
            inert={openingActive || reading.openDrawer !== "chapters" ? true : undefined}
          >
            <button
              className="drawer-close"
              onClick={() => saveReading({ openDrawer: null })}
              aria-label="Close chapter drawer"
            >
              ×
            </button>
            <h2>Released chapters</h2>
            {state.journal.chapters.map((chapter) => (
              <button key={chapter.id} onClick={() => turnTo(pageIndexForJournalChapter(pages, chapter.id))}>
                <strong>{chapter.title}</strong>
                <span>{chapter.blocks.length} released leaves</span>
              </button>
            ))}
          </aside>
          <aside
            ref={objectDrawer}
            className={`journal-context-drawer journal-objects-drawer ${reading.openDrawer && reading.openDrawer !== "chapters" ? "open" : ""}`}
            aria-hidden={!reading.openDrawer || reading.openDrawer === "chapters"}
            inert={openingActive || !reading.openDrawer || reading.openDrawer === "chapters" ? true : undefined}
          >
            <button
              className="drawer-close"
              onClick={() => saveReading({ openDrawer: null })}
              aria-label="Close journal tool drawer"
            >
              ×
            </button>
            <h2>{drawerTitle(reading.openDrawer)}</h2>
            {reading.openDrawer === "map" && <div ref={setGestureFeedbackRoot} />}
            {identitySession &&
              reading.openDrawer === "map" &&
              (state?.session.status === "ACTIVE" || state?.session.status === "COMPLETED") && <LandfallJournalChart />}
            {contextBlocks
              .filter((block) => drawerIncludes(reading.openDrawer, block))
              .map((block) => (
                <button key={block.id} onClick={() => turnTo(pageIndexForJournalBlock(pages, block.id))}>
                  <strong>{block.title}</strong>
                  <span>{block.progress}</span>
                </button>
              ))}
            {!contextBlocks.some((block) => drawerIncludes(reading.openDrawer, block)) && (
              <p>No released pages of this kind yet.</p>
            )}
          </aside>

          <div className="journal-reading-dock" ref={measureReadingDock}>
            <nav
              className="journal-context-tabs persistent-interface"
              aria-label="Journal tools"
              aria-hidden={openingActive}
              inert={openingActive ? true : undefined}
            >
              {(["chapters", "map", "artifacts", "messages"] as const).map((drawer) => (
                <button
                  key={drawer}
                  aria-expanded={reading.openDrawer === drawer}
                  onClick={(event) => toggleDrawer(drawer, event.currentTarget)}
                >
                  {drawer}
                </button>
              ))}
            </nav>

            {!historical && !showComposedObjective ? (
              <aside
                className={`chronicle-objective-tray persistent-objective ${styles.objectiveTray}${currentBlock?.blockType === "sequencePuzzle" ? ` ${styles.puzzleObjectiveTray}` : ""}`}
                data-opening-actor="objective"
                aria-label="Current objective"
                aria-hidden={openingActive}
                inert={openingActive ? true : undefined}
                tabIndex={openingActive ? undefined : 0}
              >
                <div>
                  <p>Current objective</p>
                  <strong>{currentObjective}</strong>
                  <span>{state.session.status.replaceAll("_", " ").toLocaleLowerCase()}</span>
                </div>
                {newContent && (
                  <button className="return-current" onClick={returnToCurrent}>
                    Return to Current Objective
                  </button>
                )}
                <JournalActions
                  state={state}
                  currentBlock={currentBlock}
                  choices={choices}
                  answer={answer}
                  setAnswer={setAnswer}
                  waitRemaining={waitRemaining}
                  busy={busy}
                  act={act}
                />
              </aside>
            ) : null}
          </div>

          {error && !showComposedObjective && (
            <p className="journal-degradation-note" role="alert">
              {error}
            </p>
          )}

          {connection === "revoked" && journalReady && (
            <div className="journal-connection-note" role="alert">
              <strong>Your access to this Voyage was revoked.</strong>
              <span>
                The released Passages remain readable, but this Journal will not reconnect or request new progress.
              </span>
            </div>
          )}
          {connection !== "live" && connection !== "archived" && connection !== "revoked" && journalReady && (
            <div className="journal-connection-note" role="status">
              <strong>{connection === "offline" ? "You appear to be offline." : "Reconnecting to the Captain."}</strong>
              <span>Your released Passages remain available while Voyage updates reconnect.</span>
              <button onClick={() => void load()}>Retry now</button>
            </div>
          )}
          <p className="sr-only" aria-live="assertive">
            {liveNotice}
          </p>
        </main>
      </ParallaxJournalProvider>
    </LandfallJournalProvider>
  );
}

function JournalActions({
  state,
  currentBlock,
  choices,
  answer,
  setAnswer,
  waitRemaining,
  busy,
  finaleFromComposition = false,
  act,
}: {
  state: SessionState;
  currentBlock: PlayerJournalBlock | null;
  choices: Array<Record<string, unknown>>;
  answer: string;
  setAnswer: (value: string) => void;
  waitRemaining: number;
  busy: boolean;
  finaleFromComposition?: boolean;
  act: (
    action: "continue" | "confirm" | "answer" | "choice" | "timer" | "puzzle" | "puzzleHint",
    extra?: JsonObject,
  ) => Promise<boolean | undefined>;
}) {
  if (state.session.status === "PAUSED")
    return (
      <div className="awaiting-captain">
        <strong>The Captain has paused this Voyage.</strong>
        <p>Your current Passage and progress are preserved.</p>
      </div>
    );
  if (currentBlock?.blockType === "sequencePuzzle") {
    const composition = compositionViewSchema.safeParse(currentBlock.configuration);
    if (composition.success)
      return (
        <ComposedPuzzle
          key={state.puzzleCrewProgress?.entryId ?? currentBlock.id}
          puzzle={composition.data}
          busy={busy}
          crew={state.puzzleCrewProgress}
          onAttempt={(puzzleIntent) =>
            act("puzzle", {
              puzzleBlockId: currentBlock.id,
              ...(state.puzzleCrewProgress ? { puzzleCrewEntryId: state.puzzleCrewProgress.entryId } : {}),
              puzzleIntent,
            })
          }
          onHint={(hintIndex) =>
            void act("puzzleHint", {
              puzzleBlockId: currentBlock.id,
              ...(state.puzzleCrewProgress ? { puzzleCrewEntryId: state.puzzleCrewProgress.entryId } : {}),
              hintIndex,
            })
          }
        />
      );
    const puzzle = sequencePuzzleViewSchema.safeParse(currentBlock.configuration);
    if (!puzzle.success) return <p role="status">This puzzle is unavailable. Contact your Captain.</p>;
    return (
      <SequencePuzzle
        key={currentBlock.id}
        puzzle={puzzle.data}
        busy={busy}
        onAttempt={(puzzleIntent) => act("puzzle", { puzzleBlockId: currentBlock.id, puzzleIntent })}
        onHint={(hintIndex) => void act("puzzleHint", { puzzleBlockId: currentBlock.id, hintIndex })}
      />
    );
  }
  if (currentBlock?.blockType === "locationObservation" && !currentBlock.locationContextReached)
    return (
      <p role="status">Travel to the observation location. The response unlocks after your arrival is recorded.</p>
    );
  if (
    currentBlock?.blockType === "locationObservation" &&
    (!state.pendingVerification || state.pendingVerification.providerType === "playerConfirmation") &&
    !choices.length
  )
    return (
      <button className="brass-button" disabled={busy} onClick={() => void act("confirm")}>
        Confirm my observation
      </button>
    );
  if (state.pendingVerification?.providerType === "captainManual")
    return (
      <div className="awaiting-captain">
        <strong>{String(currentBlock?.configuration.waitingText ?? playerCopy.awaitingCaptain.value)}</strong>
        <p>{playerCopy.awaitingCaptainDetail.value}</p>
      </div>
    );
  if (state.pendingVerification?.providerType === "textAnswer")
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void act("answer");
        }}
      >
        <label>
          <span>Your answer</span>
          <input value={answer} onChange={(event) => setAnswer(event.target.value)} autoComplete="off" required />
        </label>
        <button className="brass-button" disabled={busy}>
          {busy ? "Testing the answer…" : "Write answer"}
        </button>
      </form>
    );
  if (state.pendingVerification?.providerType === "timer")
    return (
      <button className="brass-button" disabled={busy || waitRemaining > 0} onClick={() => void act("timer")}>
        {waitRemaining > 0 ? `Continue in ${Math.ceil(waitRemaining / 1000)}s` : "Continue"}
      </button>
    );
  if (choices.length)
    return (
      <div className="journal-live-choices">
        {choices.map((choice) => (
          <button
            key={String(choice.id ?? choice.targetBlockId ?? choice.label)}
            disabled={busy || !choice.targetBlockId}
            onClick={() => void act("choice", { targetBlockId: choice.targetBlockId })}
          >
            <strong>{String(choice.label ?? "Choice")}</strong>
            {choice.description ? <span>{String(choice.description)}</span> : null}
          </button>
        ))}
      </div>
    );
  return (
    <button className="brass-button" disabled={busy || !currentBlock} onClick={() => void act("continue")}>
      {busy
        ? "Writing progress…"
        : String(
            currentBlock?.configuration.buttonLabel ??
              currentBlock?.configuration.primaryLabel ??
              (finaleFromComposition ? "Finish Voyage" : platformCopy.continueVoyage.value),
          )}
    </button>
  );
}

function findCurrentBlock(journal: PlayerJournalProjection) {
  return (
    journal.chapters.flatMap((chapter) => chapter.blocks).find((block) => block.id === journal.currentBlockId) ?? null
  );
}

function objectiveOf(block: PlayerJournalBlock | null) {
  if (!block) return playerCopy.awaitingCaptain.value;
  const config = block.configuration;
  for (const key of [
    "objective",
    "prompt",
    "directionText",
    "playerDescription",
    "waitingText",
    "heading",
    "riddleText",
  ])
    if (typeof config[key] === "string" && config[key]) return String(config[key]);
  return block.title;
}

function drawerIncludes(drawer: PlayerJournalReadingState["openDrawer"], block: PlayerJournalBlock) {
  if (drawer === "map") return ["map", "locationVerification"].includes(block.journalKind);
  if (drawer === "artifacts") return block.journalKind === "artifact";
  if (drawer === "messages") return block.journalKind === "message";
  return false;
}

function drawerTitle(drawer: PlayerJournalReadingState["openDrawer"]) {
  return drawer === "map"
    ? "Charts and locations"
    : drawer === "artifacts"
      ? "Recovered artifacts"
      : "Letters and messages";
}

function openingLabel(phase: JournalOpeningPhase) {
  return (
    {
      ENTRY_IDLE: "The journal waits.",
      ENTRY_ACTIVATED: "The library recedes.",
      CLOSED_BOOK_REVEAL: "The journal settles on the table.",
      LATCH_RELEASING: "The latch releases.",
      COVER_OPENING: "The cover opens.",
      SEALED_PAGE_REVEAL: "A sealed leaf appears.",
      SEAL_BREAKING: "The wax yields.",
      BOOK_SETTLING: "The pages settle at your place.",
      JOURNAL_READY: "The journal is ready.",
    } as const
  )[phase];
}

function eventLabel(eventType: string, state: SessionState) {
  if (eventType === "hintReleased") return "A new hint was revealed.";
  if (eventType === "artifactGranted") return "A recovered artifact has settled into the journal.";
  if (eventType === "sessionPaused") return "The Captain paused this Voyage. Your progress is preserved.";
  if (eventType === "sessionResumed") return "The Captain resumed this Voyage.";
  if (eventType === "sessionCompleted") return "The final page is now preserved as a completed journal.";
  return `A new page was released: ${state.block?.title ?? "the current objective"}.`;
}

function JournalStatus({
  title,
  message,
  error,
  motionMode,
  motionLevel,
}: {
  title: string;
  message: string;
  error: boolean;
  motionMode: MotionMode;
  motionLevel: MotionMode;
}) {
  return (
    <main
      className="voyage-shell chronicle-journal-shell journal-status-shell"
      data-motion-mode={motionMode}
      data-motion-level={motionLevel}
      style={{ "--player-text-scale": 1, "--texture-opacity": 1 } as React.CSSProperties}
    >
      <div className="ocean-depth" aria-hidden="true">
        <div data-scene-part="sky" />
        <div data-scene-part="ocean" />
      </div>
      <section className="closed-status-journal">
        <div aria-hidden="true">F</div>
        <p className="eyebrow">Voyage Journal</p>
        <h1>{title}</h1>
        <p role={error ? "alert" : "status"}>{message}</p>
        {error && <Link href="/player/library">Return to {platformCopy.chronicleLibrary.value}</Link>}
      </section>
    </main>
  );
}
