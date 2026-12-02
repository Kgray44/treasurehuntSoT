"use client";

import { blockRegistry } from "@/chronicle/block-registry";
import {
  sequencePuzzleDraftSchema,
  sequencePuzzleOutcomeTypes,
  sequencePuzzleSchema,
  type SequencePuzzleDefinition,
} from "@/chronicle/sequence-puzzle";
import type { Block, Chapter } from "@/components/studio/studio-types";

const outcomeLabels = { SUCCESS: "Solved", CHOICE: "Alternate", FAILURE: "Fallback" };

export function SequencePuzzleEditor({
  block,
  candidates,
  onChange,
}: {
  block: Block;
  candidates: Array<{ block: Block; chapter: Chapter }>;
  onChange: (mutator: (current: Block) => void) => void;
}) {
  const parsed = sequencePuzzleDraftSchema.safeParse(block.configuration);
  if (!parsed.success) {
    return (
      <div className="purpose-built-editor">
        <p role="alert">This draft puzzle uses an invalid configuration.</p>
        <button
          type="button"
          onClick={() =>
            onChange((draft) => {
              draft.configuration = structuredClone(blockRegistry.sequencePuzzle.defaultConfiguration);
            })
          }
        >
          Reset puzzle configuration
        </button>
      </div>
    );
  }
  const current = parsed.data;
  const { slots, tiles, solutions } = current;
  const validation = sequencePuzzleSchema.safeParse(current);
  const update = (changes: Partial<SequencePuzzleDefinition>) => {
    onChange((draft) => {
      draft.configuration = { ...current, ...changes };
    });
  };
  const changeSlots = (length: number) =>
    update({
      slots: length,
      solutions: solutions.map((solution) => ({ ...solution, sequence: solution.sequence.slice(0, length) })),
    });

  return (
    <div className="purpose-built-editor" aria-label="Sequence puzzle editor">
      <label className="contract-field">
        <span>Player objective</span>
        <textarea
          maxLength={4000}
          value={current.prompt}
          onChange={(event) => update({ prompt: event.target.value })}
        />
      </label>
      <fieldset>
        <legend>Tiles</legend>
        {tiles.map((tile, index) => (
          <div key={tile.id}>
            <label className="contract-field">
              <span>Tile {index + 1} label</span>
              <input
                maxLength={60}
                value={tile.label}
                onChange={(event) =>
                  update({
                    tiles: tiles.map((item) => (item.id === tile.id ? { ...item, label: event.target.value } : item)),
                  })
                }
              />
            </label>
            <button
              type="button"
              disabled={tiles.length <= Math.max(2, slots)}
              onClick={() =>
                update({
                  tiles: tiles.filter((item) => item.id !== tile.id),
                  solutions: solutions.map((solution) => ({
                    ...solution,
                    sequence: solution.sequence.map((id) => (id === tile.id ? "" : id)),
                  })),
                })
              }
            >
              Remove tile {index + 1}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={tiles.length >= 8}
          onClick={() => {
            const id = Array.from({ length: 8 }, (_, index) => `tile-${index + 1}`).find((key) =>
              tiles.every((item) => item.id !== key),
            );
            if (id) update({ tiles: [...tiles, { id, label: "" }] });
          }}
        >
          Add tile
        </button>
      </fieldset>
      <label className="contract-field">
        <span>Slots to fill</span>
        <select value={slots} onChange={(event) => changeSlots(Number(event.target.value))}>
          {Array.from({ length: Math.max(1, tiles.length - 1) }, (_, index) => index + 2).map((length) => (
            <option key={length}>{length}</option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>Accepted orders</legend>
        <p>Author a solved order and an alternate order. Other orders let the Player try again.</p>
        {solutions.map((solution, index) => (
          <fieldset key={index}>
            <legend>
              {outcomeLabels[solution.outcome]} order {index + 1}
            </legend>
            {Array.from({ length: slots }, (_, slot) => (
              <label key={slot} className="contract-field">
                <span>Slot {slot + 1}</span>
                <select
                  value={solution.sequence[slot] ?? ""}
                  onChange={(event) =>
                    update({
                      solutions: solutions.map((item, order) =>
                        order === index
                          ? {
                              ...item,
                              sequence: Array.from({ length: slots }, (_, position) =>
                                position === slot ? event.target.value : (item.sequence[position] ?? ""),
                              ),
                            }
                          : item,
                      ),
                    })
                  }
                >
                  <option value="">Choose a tile</option>
                  {tiles.map((tile, tileIndex) => (
                    <option key={tile.id} value={tile.id}>
                      {tile.label || `Tile ${tileIndex + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
        ))}
      </fieldset>
      <label className="contract-field">
        <span>Fallback button label</span>
        <input
          maxLength={120}
          value={current.fallbackLabel}
          onChange={(event) => update({ fallbackLabel: event.target.value })}
        />
      </label>
      <fieldset>
        <legend>Story outcomes</legend>
        <p>Choose a different enabled Passage for each outcome.</p>
        <p>An authorized Player can resolve this puzzle for the current Voyage.</p>
        {sequencePuzzleOutcomeTypes.map((type, orderIndex) => (
          <label key={type} className="contract-field">
            <span>{outcomeLabels[type]} destination</span>
            <select
              value={block.connections?.find((edge) => edge.connectionType === type)?.targetBlockId ?? ""}
              onChange={(event) => {
                const targetBlockId = event.target.value;
                onChange((draft) => {
                  draft.connections = [
                    ...(draft.connections ?? []).filter(
                      (edge) =>
                        edge.connectionType !== type &&
                        sequencePuzzleOutcomeTypes.some((outcome) => outcome === edge.connectionType),
                    ),
                    ...(targetBlockId ? [{ targetBlockId, connectionType: type, orderIndex }] : []),
                  ].sort((left, right) => (left.orderIndex ?? 0) - (right.orderIndex ?? 0));
                  draft.nextBlockId = draft.connections[0]?.targetBlockId ?? null;
                });
              }}
            >
              <option value="">Choose a Passage</option>
              {candidates
                .filter(({ block: candidate }) => candidate.isEnabled)
                .map(({ block: candidate, chapter }) => (
                  <option
                    key={candidate.id}
                    value={candidate.id}
                    disabled={block.connections?.some(
                      (edge) =>
                        edge.connectionType !== type &&
                        sequencePuzzleOutcomeTypes.some((outcome) => outcome === edge.connectionType) &&
                        edge.targetBlockId === candidate.id,
                    )}
                  >
                    {chapter.title} · {candidate.title}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </fieldset>
      {!validation.success && (
        <ul aria-label="Puzzle validation">
          {[...new Set(validation.error.issues.map(({ message }) => message))].map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
