"use client";

import { useState } from "react";
import { blockRegistry } from "@/chronicle/block-registry";
import {
  defaultPuzzleOutcomeLabels,
  hasSequencePuzzleRoutes,
  puzzleMomentRoles,
  sequencePuzzleDraftSchema,
  sequencePuzzleOutcomeTypes,
  sequencePuzzleSchema,
  type PuzzleMomentRole,
  type SequencePuzzleOutcome,
} from "@/chronicle/sequence-puzzle";
import type { Block, Chapter } from "@/components/studio/studio-types";

const modes = ["Guided", "Detailed", "Engineering"] as const;
type Mode = (typeof modes)[number];
type Draft = ReturnType<typeof sequencePuzzleDraftSchema.parse>;
const roleLabel = (role: PuzzleMomentRole) => role[0] + role.slice(1).toLowerCase();

export function SequencePuzzleEditor({
  block,
  candidates,
  onChange,
  workshopChapterId,
}: {
  block: Block;
  candidates: Array<{ block: Block; chapter: Chapter }>;
  onChange: (mutator: (current: Block) => void) => void;
  workshopChapterId?: string;
}) {
  const workshop = workshopChapterId !== undefined;
  const destinations = candidates.filter(
    ({ block: candidate, chapter }) => candidate.isEnabled && (!workshop || chapter.id === workshopChapterId),
  );
  const connections = block.connections ?? [];
  const routesComplete = hasSequencePuzzleRoutes(connections);
  const unavailableDestination = connections.some(
    (edge) => !destinations.some(({ block: candidate }) => candidate.id === edge.targetBlockId),
  );
  const [mode, setMode] = useState<Mode>("Guided");
  const [momentRole, setMomentRole] = useState<PuzzleMomentRole>("DISCOVER");
  const [momentPassage, setMomentPassage] = useState("");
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
  const { slots, tiles, solutions, mechanism } = current;
  const outcomeLabels = current.outcomeLabels ?? defaultPuzzleOutcomeLabels;
  function outcomeDestination(type: SequencePuzzleOutcome) {
    const target = connections.find((edge) => edge.connectionType === type);
    const destination = destinations.find(({ block: candidate }) => candidate.id === target?.targetBlockId);
    return destination ? `${destination.chapter.title} · ${destination.block.title}` : "Choose a destination";
  }
  const hints = current.hints ?? [];
  const moments = current.moments ?? [];
  const validation = sequencePuzzleSchema.safeParse(current);
  const update = (changes: Partial<Draft>) => {
    onChange((draft) => {
      const { mechanism: nextMechanism, ...configuration } = { ...current, ...changes };
      draft.configuration = nextMechanism ? { ...configuration, mechanism: nextMechanism } : configuration;
    });
  };
  const changeSlots = (length: number) =>
    update({
      slots: length,
      ...(mechanism
        ? {
            mechanism: {
              ...mechanism,
              positions: Array.from(
                { length },
                (_, index) =>
                  mechanism.positions[index] ?? { label: `Control ${index + 1}`, options: tiles.map(({ id }) => id) },
              ),
            },
          }
        : {}),
      solutions: solutions.map((solution) => ({ ...solution, sequence: solution.sequence.slice(0, length) })),
    });

  function startSettings() {
    update({
      mechanism: {
        kind: "settings",
        positions: Array.from({ length: slots }, (_, index) => ({
          label: `Control ${index + 1}`,
          options: tiles.map(({ id }) => id),
        })),
      },
    });
  }

  function removeChoice(id: string) {
    update({
      tiles: tiles.filter((item) => item.id !== id),
      ...(mechanism
        ? {
            mechanism: {
              ...mechanism,
              positions: mechanism.positions.map((position) => ({
                ...position,
                options: position.options.filter((option) => option !== id),
              })),
            },
          }
        : {}),
      solutions: solutions.map((solution) => ({
        ...solution,
        sequence: solution.sequence.map((selected) => (selected === id ? "" : selected)),
      })),
    });
  }

  return (
    <div className="purpose-built-editor" aria-label={workshop ? "Puzzle composition" : "Sequence puzzle editor"}>
      {workshop && (
        <fieldset>
          <legend>Authoring mode</legend>
          <div className="puzzle-workshop-modes">
            {modes.map((item) => (
              <button type="button" key={item} aria-pressed={mode === item} onClick={() => setMode(item)}>
                {item}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <label className="contract-field">
        <span>Player objective</span>
        <textarea
          maxLength={4000}
          value={current.prompt}
          onChange={(event) => update({ prompt: event.target.value })}
        />
      </label>
      {workshop && (
        <label className="contract-field">
          <span>Mechanism</span>
          <select
            value={mechanism?.kind ?? "tiles"}
            onChange={(event) => {
              if (event.target.value === "settings") startSettings();
              else
                update({
                  mechanism: undefined,
                  slots: Math.min(slots, tiles.length),
                  solutions: solutions.map((solution) => ({
                    ...solution,
                    sequence: solution.sequence.slice(0, tiles.length),
                  })),
                });
            }}
          >
            <option value="tiles">Tile arrangement</option>
            <option value="settings">Configure independent controls</option>
          </select>
        </label>
      )}
      <fieldset>
        <legend>{mechanism ? "Available settings" : "Tiles"}</legend>
        {tiles.map((tile, index) => (
          <div key={tile.id}>
            <label className="contract-field">
              <span>
                {mechanism ? "Setting" : "Tile"} {index + 1} label
              </span>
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
              disabled={tiles.length <= (mechanism ? 2 : Math.max(2, slots))}
              onClick={() => removeChoice(tile.id)}
            >
              Remove {mechanism ? "setting" : "tile"} {index + 1}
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
            if (!id) return;
            update({
              tiles: [...tiles, { id, label: "" }],
              ...(mechanism
                ? {
                    mechanism: {
                      ...mechanism,
                      positions: mechanism.positions.map((position) => ({
                        ...position,
                        options: [...position.options, id],
                      })),
                    },
                  }
                : {}),
            });
          }}
        >
          Add {mechanism ? "setting" : "tile"}
        </button>
      </fieldset>
      <label className="contract-field">
        <span>{mechanism ? "Number of controls" : "Slots to fill"}</span>
        <select value={slots} onChange={(event) => changeSlots(Number(event.target.value))}>
          {Array.from({ length: mechanism ? 7 : Math.max(1, tiles.length - 1) }, (_, index) => index + 2).map(
            (length) => (
              <option key={length}>{length}</option>
            ),
          )}
        </select>
      </label>
      {mechanism && (
        <fieldset>
          <legend>{mode === "Engineering" && workshop ? "Typed input mapping" : "Control settings"}</legend>
          {mechanism.positions.map((position, index) => (
            <fieldset key={index}>
              <legend>{position.label || `Control ${index + 1}`}</legend>
              <label className="contract-field">
                <span>Control {index + 1} label</span>
                <input
                  maxLength={80}
                  value={position.label}
                  onChange={(event) =>
                    update({
                      mechanism: {
                        ...mechanism,
                        positions: mechanism.positions.map((entry, i) =>
                          i === index ? { ...entry, label: event.target.value } : entry,
                        ),
                      },
                    })
                  }
                />
              </label>
              {(mode !== "Guided" || !workshop) && (
                <div className="puzzle-workshop-options" role="group" aria-label={`Settings for control ${index + 1}`}>
                  {tiles.map((tile) => (
                    <label key={tile.id} className="check-field">
                      <input
                        type="checkbox"
                        checked={position.options.includes(tile.id)}
                        onChange={(event) => {
                          const options = event.target.checked
                            ? [...position.options, tile.id]
                            : position.options.filter((id) => id !== tile.id);
                          update({
                            mechanism: {
                              ...mechanism,
                              positions: mechanism.positions.map((entry, i) =>
                                i === index ? { ...entry, options } : entry,
                              ),
                            },
                          });
                        }}
                      />
                      {tile.label || "Unnamed setting"}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>{mechanism ? "Accepted combinations" : "Accepted orders"}</legend>
        <p>
          {mechanism
            ? "Assign combinations to story outcomes. Other combinations let the Player try again."
            : "Author a solved order and an alternate order. Other orders let the Player try again."}
        </p>
        {solutions.map((solution, index) => (
          <fieldset key={index}>
            <legend>
              {outcomeLabels[solution.outcome]} {mechanism ? "combination" : "order"} {index + 1}
            </legend>
            {Array.from({ length: slots }, (_, slot) => (
              <label key={slot} className="contract-field">
                <span>{mechanism?.positions[slot]?.label || `Slot ${slot + 1}`}</span>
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
                  <option value="">{mechanism ? "Choose a setting" : "Choose a tile"}</option>
                  {tiles
                    .filter((tile) => !mechanism || mechanism.positions[slot]?.options.includes(tile.id))
                    .map((tile, tileIndex) => (
                      <option key={tile.id} value={tile.id}>
                        {tile.label || `Tile ${tileIndex + 1}`}
                      </option>
                    ))}
                </select>
              </label>
            ))}
            {workshop && mode !== "Guided" && (
              <>
                <label className="contract-field">
                  <span>Accepted route {index + 1} leads to</span>
                  <select
                    value={solution.outcome}
                    onChange={(event) => {
                      const outcome = event.target.value === "SUCCESS" ? "SUCCESS" : "CHOICE";
                      update({ solutions: solutions.map((entry, i) => (i === index ? { ...entry, outcome } : entry)) });
                    }}
                  >
                    <option value="SUCCESS">{outcomeLabels.SUCCESS}</option>
                    <option value="CHOICE">{outcomeLabels.CHOICE}</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={solutions.length <= 2}
                  onClick={() => update({ solutions: solutions.filter((_, i) => i !== index) })}
                >
                  Remove accepted route {index + 1}
                </button>
              </>
            )}
          </fieldset>
        ))}
        {workshop && mode !== "Guided" && (
          <button
            type="button"
            disabled={solutions.length >= 16}
            onClick={() => update({ solutions: [...solutions, { sequence: [], outcome: "SUCCESS" }] })}
          >
            Add accepted route
          </button>
        )}
      </fieldset>
      {workshop && (
        <fieldset>
          <legend>Hint ladder</legend>
          <p>Players can request these hints one at a time during this puzzle.</p>
          {hints.map((hint, index) => (
            <div key={index}>
              <label className="contract-field">
                <span>Hint {index + 1}</span>
                <textarea
                  maxLength={500}
                  value={hint}
                  onChange={(event) =>
                    update({ hints: hints.map((item, i) => (i === index ? event.target.value : item)) })
                  }
                />
              </label>
              <button type="button" onClick={() => update({ hints: hints.filter((_, i) => i !== index) })}>
                Remove hint {index + 1}
              </button>
            </div>
          ))}
          <button type="button" disabled={hints.length >= 5} onClick={() => update({ hints: [...hints, ""] })}>
            Add hint
          </button>
        </fieldset>
      )}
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
        {workshop && <p>Choose a Chapter Complete Passage in this chapter to lead Players into another chapter.</p>}
        <p>An authorized Player can resolve this puzzle for the current Voyage.</p>
        {sequencePuzzleOutcomeTypes.map((type, orderIndex) => (
          <div key={type}>
            {workshop && (
              <label className="contract-field">
                <span>{defaultPuzzleOutcomeLabels[type]} outcome name</span>
                <input
                  maxLength={80}
                  value={outcomeLabels[type]}
                  onChange={(event) => update({ outcomeLabels: { ...outcomeLabels, [type]: event.target.value } })}
                />
              </label>
            )}
            <label className="contract-field">
              <span>{outcomeLabels[type] || defaultPuzzleOutcomeLabels[type]} destination</span>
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
                {destinations.map(({ block: candidate, chapter }) => (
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
          </div>
        ))}
      </fieldset>
      {workshop && (
        <fieldset>
          <legend>Story moments</legend>
          <p>Connect existing Passages that introduce, support or resolve this puzzle.</p>
          {moments.length > 0 && (
            <ul>
              {moments.map((moment, index) => {
                const placement = candidates.find(({ block: candidate }) => candidate.id === moment.passageId);
                return (
                  <li key={index}>
                    {roleLabel(moment.role)} ·{" "}
                    {placement ? `${placement.chapter.title} · ${placement.block.title}` : "Passage unavailable"}{" "}
                    <button type="button" onClick={() => update({ moments: moments.filter((_, i) => i !== index) })}>
                      Remove {roleLabel(moment.role).toLowerCase()} moment
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {mode !== "Guided" && (
            <>
              <label className="contract-field">
                <span>Moment role</span>
                <select value={momentRole} onChange={(event) => setMomentRole(event.target.value as PuzzleMomentRole)}>
                  {puzzleMomentRoles.map((role) => (
                    <option key={role} value={role}>
                      {roleLabel(role)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="contract-field">
                <span>Moment Passage</span>
                <select value={momentPassage} onChange={(event) => setMomentPassage(event.target.value)}>
                  <option value="">Choose a Passage</option>
                  {candidates
                    .filter(({ block }) => block.isEnabled)
                    .map(({ block, chapter }) => (
                      <option key={block.id} value={block.id}>
                        {chapter.title} · {block.title}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                disabled={
                  !momentPassage ||
                  moments.length >= 24 ||
                  moments.some(({ role, passageId }) => role === momentRole && passageId === momentPassage)
                }
                onClick={() => {
                  if (!candidates.some(({ block }) => block.id === momentPassage && block.isEnabled)) return;
                  update({ moments: [...moments, { role: momentRole, passageId: momentPassage }] });
                  setMomentPassage("");
                }}
              >
                Connect story moment
              </button>
            </>
          )}
        </fieldset>
      )}
      {workshop && mode === "Engineering" && (
        <fieldset>
          <legend>Deterministic route graph</legend>
          <p>
            {mechanism ? "Control values" : "Tile IDs"} → ordered input → exact match → canonical Passage connection
          </p>
          <ol>
            {solutions.map((solution, index) => (
              <li key={index}>
                <code>{Array.from({ length: slots }, (_, i) => solution.sequence[i] || "unset").join(" → ")}</code>
                {" → "}
                {outcomeLabels[solution.outcome]} → {outcomeDestination(solution.outcome)}
              </li>
            ))}
            <li>
              {current.fallbackLabel || "Fallback action"} → {outcomeLabels.FAILURE} → {outcomeDestination("FAILURE")}
            </li>
          </ol>
          <p>Unmatched valid input lets the Player retry.</p>
        </fieldset>
      )}
      {(!validation.success || (workshop && (!routesComplete || unavailableDestination))) && (
        <ul aria-label="Puzzle validation">
          {!validation.success &&
            [...new Set(validation.error.issues.map(({ message }) => message))].map((message) => (
              <li key={message}>{message}</li>
            ))}
          {workshop && !routesComplete && <li>Connect each outcome to a different enabled Passage.</li>}
          {workshop && unavailableDestination && (
            <li>An outcome points to an unavailable Passage. Choose a new destination in this chapter.</li>
          )}
        </ul>
      )}
    </div>
  );
}
