"use client";

import { useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  initialMechanismValue,
  isInteractive,
  validMechanismValue,
  type CompositionView,
  type InteractiveComponent,
  type MechanismValue,
  type PuzzleComponent,
  type CompositionIntent,
} from "@/chronicle/puzzle-composition";
import styles from "./ComposedPuzzle.module.css";

export type PuzzleValues = Record<string, MechanismValue>;

export function currentPuzzleValue(part: InteractiveComponent, values: PuzzleValues) {
  const value = values[part.id];
  return value !== undefined && validMechanismValue(part, value) ? value : initialMechanismValue(part);
}

function Dial({
  part,
  value,
  set,
}: {
  part: Extract<InteractiveComponent, { kind: "dial" }>;
  value: number;
  set: (value: number) => void;
}) {
  const drag = useRef<{ start: number; last: number; turn: number; changed: boolean } | null>(null);
  const count = part.options.length;
  const step = (delta: number) => set((value + delta + count) % count);
  const angle = (event: PointerEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.atan2(event.clientY - box.y - box.height / 2, event.clientX - box.x - box.width / 2);
  };
  return (
    <div className={styles.tuner}>
      <button
        type="button"
        className={styles.dial}
        style={{ "--angle": `${(value * 360) / count}deg` } as CSSProperties}
        role="slider"
        aria-label={part.label}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={value + 1}
        aria-valuetext={part.options[value]}
        onKeyDown={(event) => {
          const key = event.key;
          if (["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "Home", "End"].includes(key)) {
            event.preventDefault();
            if (key === "Home" || key === "End") set(key === "Home" ? 0 : count - 1);
            else step(key === "ArrowUp" || key === "ArrowRight" ? 1 : -1);
          }
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { start: value, last: angle(event), turn: 0, changed: false };
        }}
        onPointerMove={(event) => {
          const previous = drag.current;
          if (!previous || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const next = angle(event);
          let delta = next - previous.last;
          if (delta > Math.PI) delta -= 2 * Math.PI;
          if (delta < -Math.PI) delta += 2 * Math.PI;
          previous.last = next;
          previous.turn += delta;
          if (Math.abs(previous.turn) > 0.18) previous.changed = true;
          if (previous.changed) {
            const steps = Math.round((previous.turn * count) / (2 * Math.PI));
            set((((previous.start + steps) % count) + count) % count);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerUp={(event) => {
          if (drag.current && !drag.current.changed) step(1);
          drag.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onClick={(event) => {
          if (event.detail === 0) step(1);
        }}
      >
        <span aria-hidden="true" />
      </button>
      <div className={styles.dialTicks}>
        <button type="button" aria-label={`Previous ${part.label} symbol`} onClick={() => step(-1)}>
          ‹
        </button>
        <output>{part.options[value]}</output>
        <button type="button" aria-label={`Next ${part.label} symbol`} onClick={() => step(1)}>
          ›
        </button>
      </div>
    </div>
  );
}

function Placement({
  part,
  value,
  set,
}: {
  part: Extract<InteractiveComponent, { kind: "tiles" | "match" }>;
  value: number[];
  set: (value: number[]) => void;
}) {
  const [held, hold] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<number | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const dragging = useRef<{ index: number; x: number; y: number; moved: boolean } | null>(null);
  const ignoreClick = useRef(false);
  function targetAt(event: PointerEvent<HTMLButtonElement>) {
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-placement-target]");
    if (!target || !group.current?.contains(target)) return null;
    return Number(target.dataset.placementTarget);
  }
  const match = part.kind === "match";
  const targets = match ? part.targets : part.options.map((_, index) => `Slot ${index + 1}`);
  const picked = held !== null && held < part.options.length ? held : null;
  function place(at: number, piece: number) {
    if (!Number.isInteger(piece) || piece < 0 || piece >= part.options.length) return;
    const slots = targets.map((_, index) => value[index] ?? -1);
    const previous = slots.indexOf(piece);
    if (previous !== -1) slots[previous] = slots[at];
    slots[at] = piece;
    set(match ? slots : slots.filter((entry) => entry !== -1));
    hold(null);
  }
  return (
    <div className={styles.placement}>
      <div className={styles.pieces} role="group" aria-label={`${part.label} pieces`}>
        {part.options.map((entry, index) => (
          <button
            type="button"
            key={index}
            className={styles.piece}
            aria-pressed={picked === index}
            onClick={() => {
              if (!ignoreClick.current) hold(picked === index ? null : index);
              ignoreClick.current = false;
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              ignoreClick.current = false;
              dragging.current = { index, x: event.clientX, y: event.clientY, moved: false };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              const drag = dragging.current;
              if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
              if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) {
                drag.moved = true;
                hold(drag.index);
              }
              if (drag.moved) setDropTarget(targetAt(event));
            }}
            onPointerUp={(event) => {
              const drag = dragging.current;
              dragging.current = null;
              setDropTarget(null);
              if (!drag?.moved) return;
              ignoreClick.current = true;
              const target = targetAt(event);
              if (target !== null) place(target, drag.index);
            }}
            onLostPointerCapture={() => {
              dragging.current = null;
              setDropTarget(null);
            }}
          >
            {entry}
          </button>
        ))}
      </div>
      <div ref={group} className={styles.slots} role="group" aria-label={`${part.label} targets`}>
        {targets.map((target, index) => {
          const piece = part.options[value[index]];
          return (
            <button
              type="button"
              key={index}
              data-placement-target={index}
              data-drop-target={dropTarget === index || undefined}
              aria-label={`${target}: ${piece ?? "empty"}${picked !== null ? `, place ${part.options[picked]}` : ""}`}
              onClick={() => {
                if (picked !== null) place(index, picked);
                else if (piece)
                  set(
                    match
                      ? value.map((entry, slot) => (slot === index ? -1 : entry))
                      : value.filter((_, slot) => slot !== index),
                  );
              }}
            >
              <small>{target}</small>
              <strong>{piece ?? "—"}</strong>
            </button>
          );
        })}
      </div>
      <small role="status">
        {picked !== null ? `${part.options[picked]} selected. Choose a target.` : "Choose a piece, then a target."}
      </small>
    </div>
  );
}

function Mechanism({
  part,
  value,
  set,
}: {
  part: InteractiveComponent;
  value: MechanismValue;
  set: (value: MechanismValue) => void;
}) {
  const displayId = useId();
  if (part.kind === "dial") return <Dial part={part} value={Number(value)} set={set} />;
  if (part.kind === "switch" || part.kind === "button") {
    const isSwitch = part.kind === "switch";
    return (
      <button
        type="button"
        className={isSwitch ? styles.rocker : styles.push}
        role={isSwitch ? "switch" : undefined}
        aria-label={part.label}
        aria-checked={isSwitch ? Boolean(value) : undefined}
        aria-pressed={isSwitch ? undefined : Boolean(value)}
        data-on={Boolean(value)}
        onClick={() => set(!value)}
      >
        <span aria-hidden="true" />
        <strong>
          {part.options?.[value ? 1 : 0] ?? (isSwitch ? (value ? "On" : "Off") : value ? "Latched" : "Press")}
        </strong>
      </button>
    );
  }
  if (part.kind === "slider") {
    return (
      <div className={styles.lever}>
        <output htmlFor={displayId}>{String(value)}</output>
        <input
          id={displayId}
          type="range"
          aria-label={part.label}
          min={part.min}
          max={part.max}
          step={part.step}
          value={Number(value)}
          onChange={(event) => set(event.currentTarget.valueAsNumber)}
        />
        <small>
          <span>{part.min}</span>
          <span>{part.max}</span>
        </small>
      </div>
    );
  }
  if (part.kind === "lock") {
    return (
      <div className={styles.lock}>
        <div className={styles.keyhole} aria-hidden="true">
          ●
        </div>
        <div className={styles.pieces} role="group" aria-label={`${part.label} keys`}>
          {part.options.map((option, index) => (
            <button
              key={index}
              type="button"
              aria-pressed={value === index}
              onClick={() => set(value === index ? -1 : index)}
            >
              {option}
            </button>
          ))}
        </div>
        <small role="status">{Number(value) >= 0 ? `${part.options[Number(value)]} inserted` : "Choose a key."}</small>
      </div>
    );
  }
  const entries = Array.isArray(value) ? value : [];
  if (part.kind === "tiles" || part.kind === "match") return <Placement part={part} value={entries} set={set} />;
  if (part.kind === "keypad") {
    return (
      <div className={styles.keypad} role="group" aria-label={part.label}>
        <output aria-label="Entered symbols">{entries.map((index) => part.options[index]).join(" · ") || "—"}</output>
        <div className={styles.keys}>
          {part.options.map((option, index) => (
            <button
              key={index}
              type="button"
              disabled={entries.length >= part.capacity}
              onClick={() => set([...entries, index])}
            >
              {option}
            </button>
          ))}
        </div>
        <button type="button" disabled={!entries.length} onClick={() => set(entries.slice(0, -1))}>
          Erase last
        </button>
      </div>
    );
  }
  return null;
}

export function puzzleComponentRows(part: PuzzleComponent) {
  switch (part.kind) {
    case "dial":
      return 6;
    case "keypad":
      return 5 + Math.ceil(part.options.length / 3) * 2;
    case "match":
    case "tiles":
      return 8;
    case "note":
    case "frame":
      return 3;
    default:
      return 5;
  }
}

export function PuzzleBoard({
  parts,
  appearance,
  values,
  onValue,
  edit,
  compact,
}: {
  parts: PuzzleComponent[];
  appearance: CompositionView["appearance"];
  values: PuzzleValues;
  onValue: (id: string, value: MechanismValue) => void;
  compact?: boolean;
  edit?: {
    selected: string | null;
    control: (part: PuzzleComponent) => React.ReactNode;
    onSelect: (part: PuzzleComponent) => void;
  };
}) {
  return (
    <div className={styles.boardShell} data-appearance={appearance} data-compact={compact || undefined}>
      <div className={styles.board} data-edit={Boolean(edit)} role="group" aria-label="Puzzle board">
        {parts.map((part, index) => (
          <section
            key={part.id}
            className={styles.component}
            data-surface={part.surface}
            data-kind={part.kind}
            data-selected={edit?.selected === part.id || undefined}
            onFocus={() => edit?.onSelect(part)}
            style={
              {
                "--x": part.x + 1,
                "--y": part.y + 1,
                "--width": part.width,
                "--rows": puzzleComponentRows(part),
                "--layer": index + 1,
              } as CSSProperties
            }
          >
            {edit?.control(part) ?? <h4 className={styles.partTitle}>{part.label}</h4>}
            {part.kind === "note" && <p className={styles.note}>{part.text}</p>}
            {isInteractive(part) && (
              <Mechanism
                part={part}
                value={currentPuzzleValue(part, values)}
                set={(value) => onValue(part.id, value)}
              />
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

export function PuzzleStages({
  stages,
  stage,
  onStage,
}: {
  stages: NonNullable<CompositionView["stages"]>;
  stage: string;
  onStage: (id: string) => void;
}) {
  return (
    <div className={styles.stagePicker} role="group" aria-label="Puzzle stages">
      <button type="button" aria-pressed={!stage} onClick={() => onStage("")}>
        Main board
      </button>
      {stages.map(({ id, label }) => (
        <button key={id} type="button" aria-pressed={stage === id} onClick={() => onStage(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ComposedPuzzle({
  puzzle,
  busy,
  onAttempt,
  onHint,
  compact,
  crew,
}: {
  puzzle: CompositionView;
  busy: boolean;
  compact?: boolean;
  crew?: { solved: number; required: number; eligible: boolean; solvedByYou: boolean };
  onAttempt: (intent: CompositionIntent | { kind: "fallback" }) => Promise<boolean | undefined>;
  onHint?: (index: number) => void;
}) {
  const [values, setValues] = useState<PuzzleValues>({});
  const [stage, setStage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [rejected, setRejected] = useState(false);
  const [localFinished, setFinished] = useState(false);
  const finished = crew ? crew.solvedByYou || localFinished : localFinished;
  const unavailable = crew !== undefined && !crew.eligible;
  const latch = useRef(false);
  const parts = puzzle.components.filter((part) => (part.stageId ?? "") === stage);
  const hints = puzzle.releasedHints ?? [];
  async function attempt(intent: CompositionIntent | { kind: "fallback" }) {
    if (latch.current || busy || finished || unavailable) return;
    latch.current = true;
    setSubmitting(true);
    try {
      const accepted = await onAttempt(intent);
      setRejected(accepted === false);
      setFinished(accepted === true);
    } finally {
      latch.current = false;
      setSubmitting(false);
    }
  }
  return (
    <form
      className={styles.player}
      onSubmit={(event) => {
        event.preventDefault();
        void attempt({
          kind: "compose",
          inputs: puzzle.components
            .filter(isInteractive)
            .map((part) => ({ componentId: part.id, value: currentPuzzleValue(part, values) })),
        });
      }}
    >
      <p className={styles.objective}>{puzzle.prompt}</p>
      {(puzzle.stages?.length ?? 0) > 0 && (
        <PuzzleStages stages={puzzle.stages ?? []} stage={stage} onStage={setStage} />
      )}
      <fieldset className={styles.playerBoard} disabled={busy || submitting || finished || unavailable}>
        <legend className={styles.srOnly}>Mechanism controls</legend>
        <PuzzleBoard
          parts={parts}
          values={values}
          appearance={puzzle.appearance}
          compact={compact}
          onValue={(id, value) => {
            setValues((current) => ({ ...current, [id]: value }));
            setRejected(false);
          }}
        />
        <div className={styles.playerActions}>
          <button className={styles.tryButton} type="submit">
            Try solution
          </button>
          {onHint && hints.length < (puzzle.hintCount ?? 0) && (
            <button type="button" onClick={() => onHint(hints.length)}>
              Request hint
            </button>
          )}
          {puzzle.fallbackLabel && (
            <button type="button" onClick={() => void attempt({ kind: "fallback" })}>
              {puzzle.fallbackLabel}
            </button>
          )}
        </div>
      </fieldset>
      {hints.length > 0 && (
        <ol className={styles.hints} aria-label="Revealed hints">
          {hints.map((hint, index) => (
            <li key={index}>{hint}</li>
          ))}
        </ol>
      )}
      {crew ? (
        <p role="status" className={styles.playerStatus}>
          {crew.eligible ? "Each required Player solves the puzzle." : "You are not required for this puzzle entry."}{" "}
          {crew.solved} of {crew.required} required Players have solved it.
        </p>
      ) : null}
      <p role="status" className={styles.playerStatus} data-rejected={rejected || undefined}>
        {rejected
          ? "That setting didn’t work. Adjust the controls and try again."
          : finished
            ? crew
              ? "Your solution is recorded. Waiting for the crew."
              : "Challenge completed."
            : ""}
      </p>
    </form>
  );
}
