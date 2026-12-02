"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { SequencePuzzleIntent, SequencePuzzleView } from "@/chronicle/sequence-puzzle";
import styles from "./SequencePuzzle.module.css";

export function SequencePuzzle({
  puzzle,
  busy,
  onAttempt,
}: {
  puzzle: SequencePuzzleView;
  busy: boolean;
  onAttempt: (intent: SequencePuzzleIntent) => Promise<boolean | undefined>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [rejected, setRejected] = useState(false);
  const availableTiles = useRef<HTMLDivElement>(null);
  const placedTiles = useRef<HTMLOListElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<"place" | number | null>(null);

  useLayoutEffect(() => {
    if (busy) return;
    if (rejected) {
      placedTiles.current?.querySelector("button")?.focus();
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
  }, [busy, puzzle.slots, rejected, selected]);

  async function submit(intent: SequencePuzzleIntent) {
    setRejected((await onAttempt(intent)) === false);
  }

  return (
    <form
      className={styles.puzzle}
      onSubmit={(event) => {
        event.preventDefault();
        if (selected.length === puzzle.slots) void submit({ kind: "submit", sequence: selected });
      }}
    >
      <fieldset disabled={busy}>
        <legend>Set the tile order</legend>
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
        <p className={styles.status} role="status" aria-label="Tile order feedback">
          {rejected
            ? "That order didn’t work. Rearrange the tiles and try again."
            : `${selected.length} of ${puzzle.slots} tiles placed`}
        </p>
        <div className={styles.actions}>
          <button ref={submitButton} className="brass-button" type="submit" disabled={selected.length !== puzzle.slots}>
            Try this order
          </button>
          <button type="button" onClick={() => void submit({ kind: "fallback" })}>
            {puzzle.fallbackLabel}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
