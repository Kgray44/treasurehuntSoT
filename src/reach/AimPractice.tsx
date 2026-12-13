"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AimSession, aimPolicy, type AimFrame, type AimTarget } from "./aim-session";
import { InteractionTargetRegistry } from "./interaction-targets";
import type { Point } from "./coordinates";
import type { HandObservation } from "./observation";
import styles from "./ReachLaboratory.module.css";

const practiceTargets = [
  { id: "compass", label: "Compass" },
  { id: "chart", label: "Chart" },
] as const;
type PracticeTarget = (typeof practiceTargets)[number];
const playgroundSurface = "reach.pointing-playground";
export const aimPracticeLayouts = {
  STANDARD: { label: "Standard", compass: "29%", chart: "71%" },
  EDGE: { label: "Near edges", compass: "13%", chart: "87%" },
  OVERLAP: { label: "Overlapping", compass: "calc(50% - 30px)", chart: "calc(50% + 30px)" },
} as const;
export type AimPracticeLayout = keyof typeof aimPracticeLayouts;

type Sample = {
  observation: HandObservation;
  hand: HandObservation["hands"][number] | null;
  context: string;
  pointer: Point | null;
  uncertainty: number;
  now: number;
};
export type AimPracticeInput = {
  observe: (sample: Sample) => void;
  targetPoint: (id: PracticeTarget["id"]) => Point | null;
  cancel: () => void;
};

export function pinchDistance(observation: HandObservation, hand: Sample["hand"]): number | null {
  if (
    !hand ||
    hand.occluded ||
    hand.continuity === "AMBIGUOUS" ||
    observation.quality === "LOW" ||
    !["NONE", "MULTIPLE_HANDS"].includes(observation.reason)
  )
    return null;
  const points = [4, 8, 5, 17].map((index) => hand.landmarks[index]);
  if (
    points.some(
      (point) => !point?.valid || point.x <= 0.015 || point.x >= 0.985 || point.y <= 0.015 || point.y >= 0.985,
    )
  )
    return null;
  const [thumb, index, base, palm] = points;
  const distance = (a: typeof thumb, b: typeof thumb) =>
    Math.hypot(((a.x - b.x) * observation.frameWidth) / observation.frameHeight, a.y - b.y);
  const size = distance(base, palm);
  if (size < 0.035 || size > 0.65) return null;
  return distance(thumb, index) / size;
}

export function AimPractice({
  registerInput,
  layout = "STANDARD",
  plane,
  ready,
}: {
  registerInput: (input: AimPracticeInput | null) => void;
  layout?: AimPracticeLayout;
  plane: RefObject<HTMLDivElement | null>;
  ready: boolean;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const session = useRef(new AimSession());
  const registeredTargets = useRef(new InteractionTargetRegistry("REACH", playgroundSurface));
  const geometry = useRef({ epoch: 0, signature: "" });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [ambiguous, setAmbiguous] = useState(false);
  const [selected, setSelected] = useState<{ target: PracticeTarget; releaseHint: boolean } | null>(null);

  const cancel = useCallback(() => {
    session.current.cancel();
    setHighlight(null);
    setAmbiguous(false);
  }, []);

  useLayoutEffect(() => {
    const aimSession = session.current;
    const registry = registeredTargets.current;
    const visibleRects = new Map<string, AimTarget["rect"]>();
    const disposers = practiceTargets.map((target) =>
      registry.register({
        targetId: target.id,
        targetVersion: 1,
        owner: "REACH",
        surfaceId: playgroundSurface,
        semanticObject: { ref: target.id, version: 1 },
        visibilityScope: () => {
          const button = buttons.current.get(target.id);
          return Boolean(
            button?.isConnected &&
              !button.closest("[hidden], [inert], [aria-hidden=true]") &&
              getComputedStyle(button).visibility === "visible",
          );
        },
        geometryProvider: () => {
          const rect = visibleRects.get(target.id);
          return rect ? { rect, epoch: geometry.current.epoch } : null;
        },
        supportedOperations: ["HIGHLIGHT", "SELECT"],
        constraints: { minVisibleSize: aimPolicy.minTargetSize, confirmation: "PINCH_EDGE", interruption: "CANCEL" },
        feedbackPolicy: "VISIBLE_HIGHLIGHT_AND_RESULT",
        permissionEvaluator: () => buttons.current.get(target.id)?.disabled === false,
        onSelect: () => setSelected({ target, releaseHint: true }),
        fallbackActions: { select: () => setSelected({ target, releaseHint: false }) },
      }),
    );

    function snapshot() {
      visibleRects.clear();
      const surface = plane.current;
      if (!surface || !surface.offsetWidth) return null;
      const area = surface.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth);
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
      const scale = viewport?.scale ?? 1;
      if (![left, top, right, bottom, scale].every(Number.isFinite) || right <= left || bottom <= top || scale <= 0)
        return null;
      const nodes = practiceTargets.map(({ id }) => {
        const element = buttons.current.get(id);
        const box = element?.getBoundingClientRect();
        return { id, element, box };
      });
      const fingerprint = JSON.stringify([
        area.left,
        area.top,
        area.width,
        area.height,
        left,
        top,
        right,
        bottom,
        scale,
        ...nodes.map(({ box }) => box?.toJSON() ?? null),
      ]);
      if (geometry.current.signature !== fingerprint) {
        geometry.current = { signature: fingerprint, epoch: geometry.current.epoch + 1 };
        cancel();
      }
      for (const { id, element, box } of nodes) {
        if (
          !element ||
          !box ||
          box.left < area.left ||
          box.right > area.right ||
          box.top < area.top ||
          box.bottom > area.bottom
        )
          continue;
        visibleRects.set(id, {
          left: Math.max(box.left, left),
          top: Math.max(box.top, top),
          right: Math.min(box.right, right),
          bottom: Math.min(box.bottom, bottom),
        });
      }
      return { area, targets: registry.snapshot() };
    }

    const api: AimPracticeInput = {
      cancel,
      targetPoint: (id) => {
        const area = plane.current?.getBoundingClientRect();
        const target = buttons.current.get(id)?.getBoundingClientRect();
        if (!area || !target || area.width <= 0 || area.height <= 0) return null;
        return {
          x: (target.left + target.width / 2 - area.left) / area.width,
          y: (target.top + target.height / 2 - area.top) / area.height,
        };
      },
      observe: ({ observation, hand, context, pointer, uncertainty, now }) => {
        const focused = document.activeElement;
        if (
          !ready ||
          document.hidden ||
          document.querySelector("dialog[open], [aria-modal='true']") ||
          focused?.matches("input, textarea, select, [contenteditable=true], [data-aim-target]")
        ) {
          cancel();
          return;
        }
        const current = snapshot();
        if (!current) {
          cancel();
          return;
        }
        const { area, targets } = current;
        const frame: AimFrame = {
          at: observation.monotonicCaptureTime,
          sequence: observation.sequence,
          now,
          context: context + ":" + geometry.current.epoch,
          pointer: pointer ? { x: area.left + pointer.x * area.width, y: area.top + pointer.y * area.height } : null,
          uncertainty: uncertainty * Math.hypot(area.width, area.height),
          pinch: pinchDistance(observation, hand),
        };
        const result = session.current.update(frame, targets);
        setHighlight(result.highlightedId);
        setAmbiguous(result.ambiguous);
        if (result.selection) registry.applySelection(result.selection, frame);
      },
    };
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    registerInput(api);
    window.addEventListener("keydown", escape);
    return () => {
      registerInput(null);
      aimSession.cancel();
      for (const dispose of disposers) dispose();
      window.removeEventListener("keydown", escape);
    };
  }, [cancel, plane, ready, registerInput]);

  return (
    <>
      {practiceTargets.map((target) => (
        <button
          key={target.id}
          type="button"
          data-aim-target={target.id}
          aria-pressed={selected?.target.id === target.id}
          className={styles.aimTarget}
          data-highlighted={highlight === target.id}
          ref={(element) => {
            if (element) buttons.current.set(target.id, element);
            else buttons.current.delete(target.id);
          }}
          style={{
            left: aimPracticeLayouts[layout][target.id],
            top: layout === "OVERLAP" && target.id === "compass" ? "calc(50% - 36px)" : "50%",
          }}
          onFocus={cancel}
          onClick={() => {
            cancel();
            registeredTargets.current.selectConventionally(target.id);
          }}
        >
          {target.label}
        </button>
      ))}
      <p className={styles.aimFeedback} role="status" aria-label="Target selection feedback">
        {ambiguous
          ? "Two targets are close. Aim at one or use its button."
          : highlight
            ? `${practiceTargets.find(({ id }) => id === highlight)?.label} ready. Pinch thumb and index finger.`
            : selected
              ? `${selected.target.label} selected.${selected.releaseHint ? " Open your fingers before selecting again." : ""}`
              : "Aim until a target is outlined, then pinch. You can also use either button."}
      </p>
    </>
  );
}
