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
  const moveFocusAfterEdit = useRef(false);

  useLayoutEffect(() => {
    if (busy) return;
    if (rejected) {
      placedTiles.current?.querySelector("button")?.focus();
    } else if (moveFocusAfterEdit.current) {
      const next =
        selected.length === puzzle.slots
          ? submitButton.current
          : availableTiles.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
      next?.focus();
      moveFocusAfterEdit.current = false;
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
                      moveFocusAfterEdit.current = true;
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
                moveFocusAfterEdit.current = true;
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
