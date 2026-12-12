"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { SequencePuzzleIntent, SequencePuzzleView } from "@/chronicle/sequence-puzzle";
import styles from "./SequencePuzzle.module.css";

export function SequencePuzzle({
  puzzle,
  busy,
  onAttempt,
  onHint,
}: {
  puzzle: SequencePuzzleView;
  busy: boolean;
  onAttempt: (intent: SequencePuzzleIntent) => Promise<boolean | undefined>;
  onHint?: (index: number) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [rejected, setRejected] = useState(false);
  const availableTiles = useRef<HTMLDivElement>(null);
  const placedTiles = useRef<HTMLOListElement>(null);
  const settings = useRef<HTMLDivElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<"place" | number | null>(null);

  useLayoutEffect(() => {
    if (busy) return;
    if (rejected) {
      (puzzle.mechanism
        ? settings.current?.querySelector("select")
        : placedTiles.current?.querySelector("button")
      )?.focus();
    } else if (focusAfterEdit.current !== null) {
      const requested = focusAfterEdit.current;
      const available = availableTiles.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
      const next =
        typeof requested === "number"
          ? (placedTiles.current?.querySelectorAll("button")[Math.min(requested, selected.length - 1)] ?? available)
          : selected.length === puzzle.slots
            ? submitButton.current
            : available;
      next?.focus();
      focusAfterEdit.current = null;
    }
  }, [busy, puzzle.mechanism, puzzle.slots, rejected, selected]);

  async function submit(intent: SequencePuzzleIntent) {
    setRejected((await onAttempt(intent)) === false);
  }

  const hints = puzzle.releasedHints ?? [];
  const hintCount = puzzle.hintCount ?? 0;
  const canSubmit = Array.from({ length: puzzle.slots }, (_, index) => Boolean(selected[index])).every(Boolean);
  const mechanism = puzzle.mechanism;

  return (
    <form
      className={styles.puzzle}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) void submit({ kind: "submit", sequence: selected });
      }}
    >
      <fieldset disabled={busy}>
        <legend>{mechanism ? "Set the controls" : "Set the tile order"}</legend>
        {mechanism ? (
          <div ref={settings} className={styles.settings}>
            {mechanism.positions.map((position, index) => (
              <label key={index}>
                <span>{position.label}</span>
                <select
                  value={selected[index] ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelected((current) =>
                      Array.from({ length: puzzle.slots }, (_, slot) =>
                        slot === index ? value : (current[slot] ?? ""),
                      ),
                    );
                    setRejected(false);
                  }}
                >
                  <option value="">Choose a setting</option>
                  {position.options.map((id) => (
                    <option value={id} key={id}>
                      {puzzle.tiles.find((tile) => tile.id === id)?.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        ) : (
          <>
            <p>Choose {puzzle.slots} tiles in order. Select a placed tile to remove it.</p>
            <ol ref={placedTiles} className={styles.tiles} aria-label="Your tile order">
              {Array.from({ length: puzzle.slots }, (_, index) => {
                const tile = puzzle.tiles.find(({ id }) => id === selected[index]);
                return (
                  <li key={index}>
                    {tile ? (
                      <button
                        type="button"
                        className={styles.placed}
                        aria-label={`Remove ${tile.label} from slot ${index + 1}`}
                        onClick={() => {
                          focusAfterEdit.current = index;
                          setSelected((current) => current.filter((id) => id !== tile.id));
                          setRejected(false);
                        }}
                      >
                        {tile.label}
                      </button>
                    ) : (
                      <span className={styles.empty}>Slot {index + 1}</span>
                    )}
                  </li>
                );
              })}
            </ol>
            <div ref={availableTiles} className={styles.tiles} role="group" aria-label="Available tiles">
              {puzzle.tiles.map((tile) => (
                <button
                  key={tile.id}
                  type="button"
                  disabled={selected.length >= puzzle.slots || selected.includes(tile.id)}
                  onClick={() => {
                    focusAfterEdit.current = "place";
                    setSelected((current) => [...current, tile.id]);
                    setRejected(false);
                  }}
                >
                  {tile.label}
                </button>
              ))}
            </div>
          </>
        )}
        <p className={styles.status} role="status" aria-label={mechanism ? "Settings feedback" : "Tile order feedback"}>
          {rejected
            ? mechanism
              ? "Those settings didn’t work. Adjust the controls and try again."
              : "That order didn’t work. Rearrange the tiles and try again."
            : mechanism
              ? `${selected.filter(Boolean).length} of ${puzzle.slots} controls set`
              : `${selected.length} of ${puzzle.slots} tiles placed`}
        </p>
        <div className={styles.actions}>
          <button ref={submitButton} className="brass-button" type="submit" disabled={!canSubmit}>
            {mechanism ? "Try these settings" : "Try this order"}
          </button>
          <button type="button" onClick={() => void submit({ kind: "fallback" })}>
            {puzzle.fallbackLabel}
          </button>
        </div>
      </fieldset>
      {onHint && hintCount > 0 ? (
        <div className={styles.hints}>
          <button
            type="button"
            aria-disabled={busy || hints.length >= hintCount}
            onClick={() => {
              if (!busy && hints.length < hintCount) onHint(hints.length);
            }}
          >
            {hints.length === 0 ? "Ask for a hint" : hints.length < hintCount ? "Show next hint" : "All hints revealed"}
          </button>
          <div aria-live="polite">
            {hints.length > 0 && (
              <ol aria-label="Revealed hints">
                {hints.map((hint, index) => (
                  <li key={index}>{hint}</li>
                ))}
              </ol>
            )}
          </div>
        </div>
      ) : null}
    </form>
  );
}
