"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AimSession, type AimTarget } from "./aim-session";
import type { Point } from "./coordinates";
import type { HandObservation } from "./observation";
import styles from "./ReachLaboratory.module.css";

export const practiceTargets = [
  { id: "compass", label: "Compass", point: { x: 0.29, y: 0.5 } },
  { id: "chart", label: "Chart", point: { x: 0.71, y: 0.5 } },
] as const;
type PracticeTarget = (typeof practiceTargets)[number];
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
  plane,
  ready,
}: {
  registerInput: (input: AimPracticeInput | null) => void;
  plane: RefObject<HTMLDivElement | null>;
  ready: boolean;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const session = useRef(new AimSession());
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
    function snapshot() {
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
      const targets: AimTarget[] = nodes.flatMap(({ id, element, box }) => {
        if (
          !element ||
          !box ||
          box.left < area.left ||
          box.right > area.right ||
          box.top < area.top ||
          box.bottom > area.bottom
        )
          return [];
        return [
          {
            id,
            version: 1,
            epoch: geometry.current.epoch,
            rect: {
              left: Math.max(box.left, left),
              top: Math.max(box.top, top),
              right: Math.min(box.right, right),
              bottom: Math.min(box.bottom, bottom),
            },
            canSelect: () =>
              element.isConnected &&
              !element.disabled &&
              !element.closest("[hidden], [inert]") &&
              getComputedStyle(element).visibility === "visible",
          },
        ];
      });
      return { area, targets };
    }

    const api: AimPracticeInput = {
      cancel,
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
        const result = session.current.update(
          {
            at: observation.monotonicCaptureTime,
            sequence: observation.sequence,
            now,
            context: context + ":" + geometry.current.epoch,
            pointer: pointer ? { x: area.left + pointer.x * area.width, y: area.top + pointer.y * area.height } : null,
            uncertainty: uncertainty * Math.hypot(area.width, area.height),
            pinch: pinchDistance(observation, hand),
          },
          targets,
        );
        setHighlight(result.highlightedId);
        setAmbiguous(result.ambiguous);
        const selection = result.selection;
        if (
          selection &&
          targets.some(
            (target) =>
              target.id === selection.id &&
              target.version === selection.version &&
              target.epoch === selection.epoch &&
              target.canSelect(),
          )
        ) {
          const target = practiceTargets.find(({ id }) => id === selection.id);
          if (target) setSelected({ target, releaseHint: true });
        }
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
          style={{ left: `${target.point.x * 100}%`, top: `${target.point.y * 100}%` }}
          onFocus={cancel}
          onClick={() => {
            cancel();
            setSelected({ target, releaseHint: false });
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
