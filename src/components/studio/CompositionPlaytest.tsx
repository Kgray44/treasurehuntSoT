"use client";

import { useState } from "react";
import {
  compositionView,
  materializePuzzleVariant,
  originalPuzzleVariant,
  puzzleCompositionSchema,
  resolveComposition,
  type PuzzleComposition,
} from "@/chronicle/puzzle-composition";
import { ComposedPuzzle } from "@/components/player/journal/ComposedPuzzle";
import styles from "./PuzzleWorkshop.module.css";

export function CompositionPlaytest({
  definition,
  destination,
  discoveryLabel,
}: {
  definition: PuzzleComposition;
  destination?: (outcome: string) => string | undefined;
  discoveryLabel?: (passageId: string) => string | undefined;
}) {
  const [size, setSize] = useState("desktop");
  const [run, setRun] = useState(0);
  const [outcome, setOutcome] = useState("");
  const [hints, setHints] = useState(0);
  const [variant, setVariant] = useState(originalPuzzleVariant);
  const evidence = Array.from(
    new Set(definition.strategies.flatMap(({ evidencePassageIds }) => evidencePassageIds ?? [])),
  );
  const [missing, setMissing] = useState<string[]>([]);
  const working = {
    ...definition,
    prompt: definition.prompt.trim() || "Test the controls.",
    hints: definition.hints?.filter((hint) => hint.trim()),
  };
  const playable = puzzleCompositionSchema.safeParse(working);
  const preview = materializePuzzleVariant(working, variant) ?? working;
  function reset() {
    setOutcome("");
    setHints(0);
    setRun((value) => value + 1);
  }

  return (
    <div className={styles.playtest}>
      <div className={styles.previewToolbar}>
        <div className={styles.segment} role="group" aria-label="Player preview viewport">
          <button type="button" aria-pressed={size === "desktop"} onClick={() => setSize("desktop")}>
            Desktop
          </button>
          <button type="button" aria-pressed={size === "phone"} onClick={() => setSize("phone")}>
            Phone
          </button>
        </div>
        {definition.variationSet && (
          <label className={styles.field}>
            Rehearse board
            <select
              value={variant}
              onChange={(event) => {
                setVariant(event.target.value);
                reset();
              }}
            >
              <option value={originalPuzzleVariant}>Original</option>
              {definition.variationSet.alternatives.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" onClick={reset}>
          Reset playtest
        </button>
      </div>
      {evidence.length > 0 && (
        <fieldset className={styles.propertyGroup}>
          <legend>Earlier discoveries in this rehearsal</legend>
          {evidence.map((id) => (
            <label className={styles.simulatedVisit} key={id}>
              <input
                type="checkbox"
                checked={!missing.includes(id)}
                onChange={(event) =>
                  setMissing((current) =>
                    event.target.checked ? current.filter((value) => value !== id) : [...current, id],
                  )
                }
              />
              {discoveryLabel?.(id) ?? "Required discovery"}
            </label>
          ))}
        </fieldset>
      )}
      {!definition.strategies.length && (
        <p className={styles.muted}>Record a solution on the Design board to test the result.</p>
      )}
      <div className={styles.previewFrame} data-device={size}>
        <ComposedPuzzle
          key={run}
          puzzle={compositionView(preview, hints)}
          busy={false}
          compact={size === "phone"}
          onHint={(index) => setHints(index + 1)}
          onAttempt={async (intent) => {
            const id =
              playable.success &&
              resolveComposition(preview, intent, new Set(evidence.filter((value) => !missing.includes(value))));
            const name = id && definition.outcomes.find((candidate) => candidate.id === id)?.label;
            const next = id && destination?.(id);
            setOutcome(name ? (next ? `${name} → ${next}` : name) : "");
            return Boolean(id);
          }}
        />
        <p role="status" aria-label="Puzzle preview outcome">
          {outcome}
        </p>
      </div>
    </div>
  );
}
