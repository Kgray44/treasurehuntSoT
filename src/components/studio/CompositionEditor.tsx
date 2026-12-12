"use client";

import { useRef, useState, type DragEvent, type PointerEvent } from "react";
import {
  compositionAppearances,
  compositionDraftSchema,
  compositionGridWidth,
  compositionLimit,
  compositionSurfaces,
  compositionConnectionType,
  isInteractive,
  validMechanismValue,
  type PuzzleComponent,
  type PuzzleComponentKind,
  type PuzzleComposition,
} from "@/chronicle/puzzle-composition";
import {
  currentPuzzleValue,
  PuzzleBoard,
  PuzzleStages,
  type PuzzleValues,
} from "@/components/player/journal/ComposedPuzzle";
import { CompositionPlaytest } from "./CompositionPlaytest";
import { PuzzleVariations } from "./PuzzleVariations";
import { findComponentPosition, makeComponent, mechanismPalette, positionComponent } from "./puzzle-workshop-model";
import {
  PassagePicker,
  PuzzleFlow,
  PuzzleHints,
  setPuzzleDestination,
  type CompositionChange,
  type PuzzlePassage,
} from "./PuzzleFlow";
import type { Block } from "./studio-types";
import styles from "./PuzzleWorkshop.module.css";

type Mode = "Guided" | "Detailed" | "Engineering";
type View = "design" | "logic" | "playtest" | "variations";
const appearanceLabels = { brass: "Brass", porcelain: "Porcelain", signal: "Signal", observatory: "Observatory" };
const paletteType = "application/x-voyagewright-puzzle-part";

function PartInspector({
  part,
  stages,
  replace,
  duplicate,
  remove,
  changeLayer,
}: {
  part: PuzzleComponent;
  stages: PuzzleComposition["stages"];
  replace: (part: PuzzleComponent) => void;
  duplicate: () => void;
  remove: () => void;
  changeLayer: (direction: -1 | 1) => void;
}) {
  return (
    <section className={styles.inspectorContent} aria-label="Selected mechanism properties">
      <h4>{mechanismPalette.find(({ kind }) => kind === part.kind)?.label}</h4>
      <label className={styles.field}>
        Label
        <input
          defaultValue={part.label}
          key={part.label}
          maxLength={80}
          onBlur={(event) => {
            const label = event.currentTarget.value.trim();
            if (label && label !== part.label) replace({ ...part, label });
          }}
        />
      </label>
      {"options" in part && part.kind !== "switch" && part.kind !== "button" && (
        <label className={styles.field}>
          {part.kind === "lock" ? "Keys" : "Symbols"} (one per line)
          <textarea
            key={part.options.join("\n")}
            defaultValue={part.options.join("\n")}
            rows={4}
            onBlur={(event) => {
              const options = event.currentTarget.value
                .split("\n")
                .map((value) => value.trim().slice(0, 80))
                .filter(Boolean)
                .slice(0, 12);
              if (options.length >= 2 && options.join("\n") !== part.options.join("\n")) replace({ ...part, options });
              else event.currentTarget.value = part.options.join("\n");
            }}
          />
        </label>
      )}
      {(part.kind === "switch" || part.kind === "button") && (
        <div className={styles.numberFields}>
          {(["Resting label", "Active label"] as const).map((label, index) => (
            <label className={styles.field} key={label}>
              {label}
              <input
                maxLength={80}
                defaultValue={part.options?.[index] ?? (index ? "On" : "Off")}
                onBlur={(event) => {
                  const value = event.currentTarget.value.trim();
                  if (!value) return;
                  const options: [string, string] = part.options ? [...part.options] : ["Off", "On"];
                  if (options[index] !== value) {
                    options[index] = value;
                    replace({ ...part, options });
                  }
                }}
              />
            </label>
          ))}
        </div>
      )}
      {part.kind === "match" && (
        <label className={styles.field}>
          Targets (one per line)
          <textarea
            key={part.targets.join("\n")}
            defaultValue={part.targets.join("\n")}
            rows={4}
            onBlur={(event) => {
              const targets = event.currentTarget.value
                .split("\n")
                .map((value) => value.trim().slice(0, 80))
                .filter(Boolean)
                .slice(0, 12);
              if (targets.length >= 2 && targets.join("\n") !== part.targets.join("\n")) replace({ ...part, targets });
              else event.currentTarget.value = part.targets.join("\n");
            }}
          />
        </label>
      )}
      {part.kind === "slider" && (
        <div className={styles.numberFields}>
          {(["min", "max", "step"] as const).map((key) => (
            <label key={key} className={styles.field}>
              {key === "min" ? "Minimum" : key === "max" ? "Maximum" : "Step"}
              <input
                type="number"
                min={key === "step" ? 1 : -1000}
                max={key === "step" ? 200 : 1000}
                value={part[key]}
                onChange={(event) => {
                  const value = event.target.valueAsNumber;
                  if (Number.isInteger(value))
                    replace({
                      ...part,
                      [key]:
                        key === "step" ? Math.min(200, Math.max(1, value)) : Math.min(1000, Math.max(-1000, value)),
                    });
                }}
              />
            </label>
          ))}
        </div>
      )}
      {part.kind === "keypad" && (
        <label className={styles.field}>
          Code length limit
          <input
            type="number"
            min={1}
            max={12}
            value={part.capacity}
            onChange={(event) => replace({ ...part, capacity: Math.max(1, Math.min(12, Number(event.target.value))) })}
          />
        </label>
      )}
      {part.kind === "note" && (
        <label className={styles.field}>
          Player text
          <textarea
            rows={4}
            maxLength={1000}
            value={part.text}
            onChange={(event) => replace({ ...part, text: event.target.value })}
          />
        </label>
      )}
      <fieldset className={styles.propertyGroup}>
        <legend>Placement</legend>
        <div className={styles.numberFields}>
          <label className={styles.field}>
            Across
            <input
              type="number"
              min={1}
              max={13 - part.width}
              value={part.x + 1}
              onChange={(event) => replace(positionComponent(part, Number(event.target.value) - 1, part.y))}
            />
          </label>
          <label className={styles.field}>
            Down
            <input
              type="number"
              min={1}
              max={16}
              value={part.y + 1}
              onChange={(event) => replace(positionComponent(part, part.x, Number(event.target.value) - 1))}
            />
          </label>
          <label className={styles.field}>
            Width
            <input
              type="number"
              min={2}
              max={12}
              value={part.width}
              onChange={(event) =>
                replace(
                  positionComponent(
                    { ...part, width: Math.min(12, Math.max(2, Number(event.target.value))) },
                    part.x,
                    part.y,
                  ),
                )
              }
            />
          </label>
        </div>
        {Boolean(stages?.length) && (
          <label className={styles.field}>
            Board
            <select
              value={part.stageId ?? ""}
              onChange={(event) => replace({ ...part, stageId: event.target.value || undefined })}
            >
              <option value="">Main board</option>
              {stages?.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={styles.iconRow}>
          <button type="button" onClick={() => changeLayer(-1)}>
            Send back
          </button>
          <button type="button" onClick={() => changeLayer(1)}>
            Bring forward
          </button>
        </div>
      </fieldset>
      <fieldset className={styles.propertyGroup}>
        <legend>Finish</legend>
        <div className={styles.segment}>
          {compositionSurfaces.map((surface) => (
            <button
              type="button"
              key={surface}
              aria-pressed={part.surface === surface}
              onClick={() => replace({ ...part, surface })}
            >
              {surface}
            </button>
          ))}
        </div>
      </fieldset>
      <div className={styles.iconRow}>
        <button type="button" onClick={duplicate}>
          Duplicate
        </button>
        <button type="button" onClick={remove}>
          Remove
        </button>
      </div>
    </section>
  );
}

export function CompositionEditor({
  definition,
  block,
  candidates,
  onChange,
}: {
  definition: PuzzleComposition;
  block: Block;
  candidates: PuzzlePassage[];
  onChange: (mutator: (draft: Block) => void) => void;
}) {
  const [mode, setMode] = useState<Mode>("Guided");
  const [view, setView] = useState<View>("design");
  const [stage, setStage] = useState("");
  const [values, setValues] = useState<PuzzleValues>({});
  const [selection, select] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [mobilePanel, setMobilePanel] = useState<"palette" | "inspector" | null>(null);
  const [selectionMessage, setSelectionMessage] = useState("");
  const [zoom, setZoom] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; gridStep: number; element: HTMLElement; part: PuzzleComponent } | null>(
    null,
  );
  const activeStage = definition.stages?.some(({ id }) => id === stage) ? stage : "";
  const currentParts = definition.components.filter((item) => (item.stageId ?? "") === activeStage);
  const part = currentParts.find(({ id }) => id === selection);
  const firstOutcome = definition.outcomes[0];
  const activeView = view === "logic" && mode === "Guided" ? "design" : view;
  const inputState = definition.components.filter(isInteractive).map((item) => ({
    componentId: item.id,
    value: currentPuzzleValue(item, values),
  }));
  const reachableState = inputState.filter(({ componentId, value }) =>
    definition.components.some(
      (item) => item.id === componentId && isInteractive(item) && validMechanismValue(item, value, true),
    ),
  );
  const candidateLabel = (outcomeId: string) => {
    const target = block.connections?.find(
      ({ connectionType }) => connectionType === compositionConnectionType(outcomeId),
    )?.targetBlockId;
    return candidates.find(({ block: candidate }) => candidate.id === target)?.block.title;
  };

  const change: CompositionChange = (edit) =>
    onChange((record) => {
      const next = compositionDraftSchema.safeParse(record.configuration);
      if (!next.success) return;
      edit(next.data, record);
      record.configuration = next.data;
    });

  function add(kind: PuzzleComponentKind, where?: { x: number; y: number }) {
    if (definition.components.length >= compositionLimit) return;
    const fresh = { ...makeComponent(kind), stageId: activeStage || undefined };
    const placed = where
      ? positionComponent(fresh, where.x, where.y)
      : findComponentPosition(fresh, definition.components);
    change((draft) => {
      draft.components.push(placed);
    });
    select(placed.id);
    setMobilePanel(null);
    setSelectionMessage(`${placed.label} added to the board.`);
  }

  function replace(next: PuzzleComponent) {
    change((draft) => {
      draft.components = draft.components.map((item) => (item.id === next.id ? next : item));
    });
  }

  function duplicate() {
    if (!part || definition.components.length >= compositionLimit) return;
    const fresh = findComponentPosition(
      { ...part, id: crypto.randomUUID(), label: `${part.label.slice(0, 74)} copy` },
      definition.components,
    );
    change((draft) => {
      draft.components.push(fresh);
    });
    select(fresh.id);
    setSelectionMessage(`${fresh.label} added to the board.`);
  }

  function remove() {
    if (!part) return;
    const affected = definition.objectives.filter(({ conditions }) =>
      conditions.some(({ componentId }) => componentId === part.id),
    );
    change((draft) => {
      draft.components = draft.components.filter(({ id }) => id !== part.id);
      for (const objective of draft.objectives)
        objective.conditions = objective.conditions.filter(({ componentId }) => componentId !== part.id);
    });
    select(null);
    setSelectionMessage(
      affected.length
        ? `${part.label} removed from ${affected.length} objective(s). Review the Challenge flow or undo.`
        : `${part.label} removed.`,
    );
  }

  function changeLayer(direction: -1 | 1) {
    if (!part) return;
    change((draft) => {
      const index = draft.components.findIndex(({ id }) => id === part.id);
      const other = index + direction;
      if (other >= 0 && other < draft.components.length)
        [draft.components[index], draft.components[other]] = [draft.components[other], draft.components[index]];
    });
  }

  function recordSolution() {
    if (!firstOutcome) return;
    if (!inputState.length || reachableState.length !== inputState.length) {
      const incomplete = inputState.find(
        (entry) => !reachableState.some(({ componentId }) => componentId === entry.componentId),
      );
      const mechanism = definition.components.find((item) => item.id === incomplete?.componentId);
      if (mechanism?.kind === "match" && Array.isArray(incomplete?.value)) {
        const unfilled = mechanism.targets[incomplete.value.findIndex((index) => index === -1)];
        setSelectionMessage(
          unfilled
            ? `Place a piece on “${unfilled}” before recording the solution.`
            : "Finish matching the pieces before recording the solution.",
        );
      } else {
        setSelectionMessage(
          mechanism
            ? `Finish setting ${mechanism.label} before recording the solution.`
            : "Add an interactive control before recording the solution.",
        );
      }
      return;
    }
    if (
      !definition.strategies.some(({ id }) => id === "guided-solution") &&
      (definition.objectives.length >= 16 || definition.strategies.length >= 16)
    ) {
      setSelectionMessage("The puzzle has reached its solution limit. Edit an existing solution in Challenge flow.");
      return;
    }
    change((draft) => {
      const objective = {
        id: "guided-objective",
        label: "Correct board setting",
        match: "all" as const,
        conditions: reachableState,
      };
      const strategy = {
        id: "guided-solution",
        label: "Recorded board setting",
        objectiveIds: [objective.id],
        outcomeId: firstOutcome.id,
      };
      draft.objectives = [...draft.objectives.filter(({ id }) => id !== objective.id), objective];
      draft.strategies = [...draft.strategies.filter(({ id }) => id !== strategy.id), strategy];
    });
    setSelectionMessage("Solution recorded. Open Playtest to try it.");
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    const kind = event.dataTransfer.getData(paletteType);
    const entry = mechanismPalette.find((item) => item.kind === kind);
    if (!entry) return;
    event.preventDefault();
    const area = event.currentTarget.querySelector<HTMLElement>('[aria-label="Puzzle board"]')?.getBoundingClientRect();
    if (!area) return;
    add(entry.kind, {
      x: Math.floor(((event.clientX - area.left) * compositionGridWidth) / area.width),
      y: Math.floor((event.clientY - area.top) / 31),
    });
  }

  function startMove(event: PointerEvent<HTMLButtonElement>, item: PuzzleComponent) {
    const area = board.current?.querySelector('[aria-label="Puzzle board"]')?.getBoundingClientRect();
    const element = event.currentTarget.closest("section");
    if (event.button !== 0 || !area || !element) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      gridStep: area.width / compositionGridWidth,
      element,
      part: item,
    };
    select(item.id);
  }

  function endMove(event?: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    active.element.style.removeProperty("transform");
    active.element.style.removeProperty("z-index");
    if (event) {
      const { part: item } = active;
      const moved = positionComponent(
        item,
        item.x + (event.clientX - active.x) / active.gridStep,
        item.y + (event.clientY - active.y) / 31,
      );
      if (moved.x !== item.x || moved.y !== item.y) replace(moved);
    }
  }

  function selectionControl(item: PuzzleComponent) {
    return (
      <button
        type="button"
        className={styles.partHandle}
        aria-label={`Select or move ${item.label}`}
        aria-pressed={selection === item.id}
        onClick={() => select(item.id)}
        onKeyDown={(event) => {
          const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
          if (!delta) return;
          event.preventDefault();
          replace(positionComponent(item, item.x + delta[0], item.y + delta[1]));
        }}
        onPointerDown={(event) => startMove(event, item)}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current) return;
          current.element.style.transform = `translate(${event.clientX - current.x}px, ${event.clientY - current.y}px)`;
          current.element.style.zIndex = "50";
        }}
        onPointerUp={endMove}
        onPointerCancel={() => endMove()}
        onLostPointerCapture={() => endMove()}
      >
        <span aria-hidden="true">⠿</span>
        <strong>{item.label}</strong>
      </button>
    );
  }

  return (
    <div className={styles.composer} data-workspace-view={activeView}>
      <div className={styles.workbar}>
        <div className={styles.segment} role="group" aria-label="Puzzle workspace">
          <button type="button" aria-pressed={activeView === "design"} onClick={() => setView("design")}>
            Design
          </button>
          {mode !== "Guided" && (
            <button type="button" aria-pressed={activeView === "logic"} onClick={() => setView("logic")}>
              Challenge flow
            </button>
          )}
          <button type="button" aria-pressed={activeView === "playtest"} onClick={() => setView("playtest")}>
            Playtest
          </button>
          <button type="button" aria-pressed={activeView === "variations"} onClick={() => setView("variations")}>
            Variations
          </button>
        </div>
        <div className={`${styles.segment} ${styles.authorModes}`} role="group" aria-label="Authoring mode">
          {(["Guided", "Detailed", "Engineering"] as const).map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={mode === item}
              onClick={() => {
                setMode(item);
                if (item === "Engineering") setView("logic");
                if (item === "Guided") setView("design");
              }}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      {activeView === "playtest" && (
        <CompositionPlaytest
          definition={definition}
          destination={candidateLabel}
          discoveryLabel={(id) => candidates.find(({ block }) => block.id === id)?.block.title}
        />
      )}
      {activeView === "variations" && (
        <PuzzleVariations
          definition={definition}
          onChange={(set) =>
            change((draft) => {
              if (set) draft.variationSet = set;
              else delete draft.variationSet;
            })
          }
        />
      )}
      {activeView === "logic" && (
        <PuzzleFlow
          definition={definition}
          block={block}
          candidates={candidates}
          values={reachableState}
          change={change}
          engineering={mode === "Engineering"}
        />
      )}
      {activeView === "design" && (
        <div
          className={styles.design}
          data-mobile-panel={mobilePanel ?? undefined}
          data-empty-board={definition.components.length === 0 || undefined}
        >
          <div className={styles.mobileTools}>
            <button
              type="button"
              aria-expanded={mobilePanel === "palette"}
              onClick={() => setMobilePanel(mobilePanel === "palette" ? null : "palette")}
            >
              Add a component
            </button>
            <button
              type="button"
              aria-expanded={mobilePanel === "inspector"}
              onClick={() => setMobilePanel(mobilePanel === "inspector" ? null : "inspector")}
            >
              {part ? "Edit selection" : "Puzzle settings"}
            </button>
            <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
              {zoom ? "Fit" : "Zoom"}
            </button>
          </div>
          <aside className={styles.palette} aria-label="Mechanism palette">
            <h4>Components</h4>
            <input
              aria-label="Search components"
              placeholder="Find a component"
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            {(["Controls", "Inputs", "Scenery"] as const).map((group) => {
              const options = mechanismPalette.filter(
                (entry) => entry.group === group && entry.label.toLowerCase().includes(filter.trim().toLowerCase()),
              );
              if (!options.length) return null;
              return (
                <section key={group}>
                  <h5>{group}</h5>
                  <div className={styles.paletteItems}>
                    {options.map((entry) => (
                      <button
                        type="button"
                        draggable
                        key={entry.kind}
                        onClick={() => add(entry.kind)}
                        disabled={definition.components.length >= compositionLimit}
                        onDragStart={(event) => {
                          event.dataTransfer.setData(paletteType, entry.kind);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                      >
                        <span aria-hidden="true">{entry.symbol}</span>
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </aside>
          <section className={styles.canvas} aria-label="Mechanism design">
            <div className={styles.canvasBar}>
              <strong>Design board</strong>
              <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
                {zoom ? "Fit board" : "Zoom in"}
              </button>
            </div>
            {(definition.stages?.length ?? 0) > 0 && (
              <PuzzleStages
                stages={definition.stages ?? []}
                stage={activeStage}
                onStage={(id) => {
                  setStage(id);
                  select(null);
                }}
              />
            )}
            <div className={styles.boardScroll} data-zoom={zoom}>
              <div
                ref={board}
                className={styles.authorBoard}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes(paletteType)) event.preventDefault();
                }}
                onDrop={onDrop}
              >
                <PuzzleBoard
                  parts={currentParts}
                  appearance={definition.appearance}
                  values={values}
                  onValue={(id, value) => setValues((previous) => ({ ...previous, [id]: value }))}
                  edit={{ selected: selection, control: selectionControl, onSelect: (item) => select(item.id) }}
                />
                {!currentParts.length && (
                  <div className={styles.boardEmpty}>
                    <strong>What will Players do?</strong>
                    <p>Start with a control they can turn, press, or arrange.</p>
                    {!definition.components.length && (
                      <label className={`${styles.field} ${styles.emptyObjective}`}>
                        Player objective
                        <textarea
                          rows={2}
                          maxLength={4000}
                          value={definition.prompt}
                          onChange={(event) =>
                            change((draft) => {
                              draft.prompt = event.target.value;
                            })
                          }
                        />
                      </label>
                    )}
                    <button type="button" onClick={() => add("dial")}>
                      Add a rotary wheel
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className={styles.captureBar}>
              <button type="button" className={styles.primary} onClick={recordSolution}>
                Use current setting as the solution
              </button>
              {definition.strategies.some(({ id }) => id === "guided-solution") ? (
                <button type="button" className={styles.nextAction} onClick={() => setView("playtest")}>
                  Open playtest →
                </button>
              ) : (
                <span>Operate the board, then capture its setting.</span>
              )}
            </div>
            <p className={styles.editorFeedback} role="status">
              {selectionMessage}
            </p>
          </section>
          <aside className={styles.inspector} aria-label="Puzzle inspector">
            <h4>Puzzle settings</h4>
            <label className={`${styles.field} ${styles.inspectorObjective}`}>
              Player objective
              <textarea
                rows={3}
                maxLength={4000}
                value={definition.prompt}
                placeholder="What should the Player accomplish?"
                onChange={(event) =>
                  change((draft) => {
                    draft.prompt = event.target.value;
                  })
                }
              />
            </label>
            <div className={styles.appearances} role="group" aria-label="Puzzle appearance">
              {compositionAppearances.map((appearance) => (
                <button
                  type="button"
                  key={appearance}
                  data-appearance={appearance}
                  aria-pressed={definition.appearance === appearance}
                  onClick={() =>
                    change((draft) => {
                      draft.appearance = appearance;
                    })
                  }
                >
                  <span aria-hidden="true" />
                  {appearanceLabels[appearance]}
                </button>
              ))}
            </div>
            {part && (
              <PartInspector
                key={part.id}
                part={part}
                stages={definition.stages}
                replace={replace}
                duplicate={duplicate}
                remove={remove}
                changeLayer={changeLayer}
              />
            )}
            {mode !== "Guided" && (
              <details className={styles.inspectorDetails}>
                <summary>Stages</summary>
                {(definition.stages ?? []).map((item) => (
                  <label className={styles.field} key={item.id}>
                    Stage name
                    <input
                      defaultValue={item.label}
                      maxLength={80}
                      onBlur={(event) => {
                        const name = event.currentTarget.value.trim();
                        if (name && name !== item.label)
                          change((draft) => {
                            const current = draft.stages?.find(({ id }) => id === item.id);
                            if (current) current.label = name;
                          });
                      }}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  disabled={(definition.stages?.length ?? 0) >= 6}
                  onClick={() => {
                    const id = crypto.randomUUID();
                    change((draft) => {
                      const stages = (draft.stages ??= []);
                      stages.push({ id, label: `Stage ${stages.length + 1}` });
                    });
                    setStage(id);
                    select(null);
                  }}
                >
                  Add stage
                </button>
              </details>
            )}
            {firstOutcome && (
              <div className={styles.outcomeField}>
                <h5>When solved</h5>
                <PassagePicker
                  label={`${firstOutcome.label} destination`}
                  value={
                    block.connections?.find(
                      ({ connectionType }) => connectionType === compositionConnectionType(firstOutcome.id),
                    )?.targetBlockId
                  }
                  candidates={candidates}
                  choose={(id) =>
                    change((_, record) => setPuzzleDestination(record, firstOutcome.id, id, firstOutcome.label))
                  }
                />
              </div>
            )}
            <details className={styles.inspectorDetails}>
              <summary>Hints{definition.hints?.length ? ` (${definition.hints.length})` : ""}</summary>
              <PuzzleHints definition={definition} change={change} />
            </details>
          </aside>
        </div>
      )}
    </div>
  );
}
