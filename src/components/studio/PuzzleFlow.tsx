"use client";

import { useId, useState } from "react";
import {
  compositionConnectionType,
  compositionLimit,
  isInteractive,
  puzzleCompositionSchema,
  type MechanismInput,
  type PuzzleComposition,
  type PuzzleObjective,
} from "@/chronicle/puzzle-composition";
import { puzzleMomentRoles } from "@/chronicle/puzzle-moments";
import type { Block, Chapter } from "./studio-types";
import styles from "./PuzzleWorkshop.module.css";

export type PuzzlePassage = { block: Block; chapter: Chapter };
export type CompositionChange = (edit: (definition: PuzzleComposition, block: Block) => void) => void;

export function PassagePicker({
  label,
  value,
  candidates,
  choose,
}: {
  label: string;
  value?: string;
  candidates: PuzzlePassage[];
  choose: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  const current = candidates.find(({ block }) => block.id === value);
  const displayed = candidates.filter(({ block, chapter }) =>
    `${chapter.title} ${block.title}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className={styles.passagePicker}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        onClick={() => {
          setSearch("");
          setOpen(!open);
        }}
      >
        <span>{current?.block.title ?? "Choose a Passage"}</span>
        <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <div
          className={styles.pickerMenu}
          id={id}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              const trigger = event.currentTarget.previousElementSibling;
              setOpen(false);
              if (trigger instanceof HTMLElement) trigger.focus();
            }
          }}
        >
          <input
            autoFocus
            aria-label="Find a Passage"
            placeholder="Find a Passage"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                choose("");
                setOpen(false);
              }}
            >
              Clear destination
            </button>
          )}
          {displayed.map(({ block, chapter }) => (
            <button
              key={block.id}
              type="button"
              onClick={() => {
                choose(block.id);
                setOpen(false);
              }}
            >
              <span>{block.title}</span>
              <small>{chapter.title}</small>
            </button>
          ))}
          {!displayed.length && <small>No matching Passages.</small>}
        </div>
      )}
    </div>
  );
}

export function setPuzzleDestination(block: Block, outcomeId: string, targetId: string, label?: string) {
  const connectionType = compositionConnectionType(outcomeId);
  const remaining = (block.connections ?? []).filter((edge) => edge.connectionType !== connectionType);
  block.connections = targetId ? [...remaining, { connectionType, targetBlockId: targetId, label }] : remaining;
  block.connections.forEach((edge, orderIndex) => {
    edge.orderIndex = orderIndex;
  });
  block.nextBlockId = block.connections[0]?.targetBlockId ?? null;
}

export function PuzzleHints({ definition, change }: { definition: PuzzleComposition; change: CompositionChange }) {
  const hints = definition.hints ?? [];
  return (
    <div className={styles.hintsEditor}>
      {hints.map((value, index) => (
        <div className={styles.hintRow} key={index}>
          <textarea
            aria-label={`Hint ${index + 1}`}
            value={value}
            maxLength={500}
            rows={2}
            onChange={(event) =>
              change((draft) => {
                if (draft.hints) draft.hints[index] = event.target.value;
              })
            }
          />
          <div className={styles.iconRow}>
            <button
              type="button"
              disabled={index === 0}
              aria-label={`Move hint ${index + 1} earlier`}
              onClick={() =>
                change((draft) => {
                  const ladder = draft.hints!;
                  [ladder[index - 1], ladder[index]] = [ladder[index], ladder[index - 1]];
                })
              }
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`Remove hint ${index + 1}`}
              onClick={() =>
                change((draft) => {
                  draft.hints?.splice(index, 1);
                })
              }
            >
              ×
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        disabled={hints.length >= 5}
        onClick={() =>
          change((draft) => {
            (draft.hints ??= []).push("");
          })
        }
      >
        Add hint
      </button>
    </div>
  );
}

export function PuzzleFlow({
  definition,
  block,
  candidates,
  values,
  change,
  engineering,
}: {
  definition: PuzzleComposition;
  block: Block;
  candidates: PuzzlePassage[];
  values: MechanismInput[];
  change: CompositionChange;
  engineering: boolean;
}) {
  const [newRole, setNewRole] = useState<(typeof puzzleMomentRoles)[number]>("DISCOVER");
  const validation = puzzleCompositionSchema.safeParse(definition);
  const interactive = definition.components.filter(isInteractive);

  function changeObjective(id: string, edit: (goal: PuzzleObjective) => void) {
    change((draft) => {
      const goal = draft.objectives.find((item) => item.id === id);
      if (goal) edit(goal);
    });
  }

  return (
    <section className={styles.flow} aria-label="Challenge logic">
      <div className={styles.flowTop}>
        <div>
          <h4>Challenge flow</h4>
          <p>Connect mechanism states to objectives, solutions and story outcomes.</p>
        </div>
        <div className={styles.flowKey}>
          <span>Mechanisms</span>
          <span>Objectives</span>
          <span>Solutions</span>
          <span>Outcomes</span>
        </div>
      </div>
      <div
        className={styles.flowGraph}
        role="group"
        aria-label={engineering ? "Deterministic route graph" : "Challenge flow diagram"}
      >
        {engineering && (
          <p className={styles.graphDetail}>
            Each outcome resolves through a canonical Passage connection. If several solutions match, the first one in
            this order wins.
          </p>
        )}
        <div className={styles.flowRoutes} role="group" aria-label="Solution paths">
          {definition.strategies.map((rule) => {
            const goalLabels = rule.objectiveIds.flatMap((id) => {
              const goal = definition.objectives.find((candidate) => candidate.id === id);
              return goal ? [goal.label] : [];
            });
            const outcome = definition.outcomes.find(({ id }) => id === rule.outcomeId);
            const destination = candidates.find(
              (item) =>
                item.block.id ===
                block.connections?.find(
                  ({ connectionType }) => connectionType === compositionConnectionType(rule.outcomeId),
                )?.targetBlockId,
            );
            return (
              <div className={styles.flowRoute} key={rule.id}>
                <span>{goalLabels.join(" + ") || "Choose objectives"}</span>
                <i aria-hidden="true" />
                <strong>
                  {rule.label}
                  {rule.evidencePassageIds?.map((id) => (
                    <small key={id}>
                      {candidates.find(({ block }) => block.id === id)?.block.title ?? "Required discovery"}
                    </small>
                  ))}
                </strong>
                <i aria-hidden="true" />
                <span>
                  {outcome?.label ?? "Choose outcome"}
                  {destination && <small>{destination.block.title}</small>}
                </span>
              </div>
            );
          })}
        </div>
        <div className={styles.flowColumns}>
          <section aria-label="Mechanisms in flow">
            <h5>Mechanisms</h5>
            {interactive.length === 0 && <p>Add controls on the Design board.</p>}
            {interactive.map((part) => (
              <div className={styles.graphNode} key={part.id}>
                <strong>{part.label}</strong>
                <small>
                  {definition.objectives
                    .filter(({ conditions }) => conditions.some(({ componentId }) => componentId === part.id))
                    .map(({ label }) => label)
                    .join(" · ") || "No objective"}
                </small>
                {engineering && (
                  <output>
                    {JSON.stringify(values.find(({ componentId }) => componentId === part.id)?.value ?? null)}
                  </output>
                )}
              </div>
            ))}
          </section>
          <section aria-label="Objectives in flow">
            <h5>Objectives</h5>
            {definition.objectives.map((goal) => (
              <article className={styles.graphNode} key={goal.id}>
                <input
                  aria-label="Objective name"
                  key={goal.label}
                  defaultValue={goal.label}
                  maxLength={80}
                  onBlur={(event) => {
                    const name = event.currentTarget.value.trim();
                    if (name && name !== goal.label)
                      changeObjective(goal.id, (item) => {
                        item.label = name;
                      });
                  }}
                />
                <div className={styles.segment} role="group" aria-label={`${goal.label} rule`}>
                  {(["all", "any"] as const).map((match) => (
                    <button
                      type="button"
                      key={match}
                      aria-pressed={goal.match === match}
                      onClick={() =>
                        changeObjective(goal.id, (item) => {
                          item.match = match;
                        })
                      }
                    >
                      {match === "all" ? "All" : "Any"}
                    </button>
                  ))}
                </div>
                {interactive.map((part) => {
                  const condition = goal.conditions.find(({ componentId }) => componentId === part.id);
                  const state = values.find(({ componentId }) => componentId === part.id);
                  return (
                    <div className={styles.rule} key={part.id}>
                      <button
                        type="button"
                        aria-pressed={Boolean(condition)}
                        title="Capture or remove this board setting"
                        disabled={!condition && !state}
                        onClick={() =>
                          changeObjective(goal.id, (item) => {
                            if (condition)
                              item.conditions = item.conditions.filter(({ componentId }) => componentId !== part.id);
                            else if (state) item.conditions.push(state);
                          })
                        }
                      >
                        {part.label}
                      </button>
                      {condition && engineering && (
                        <div className={styles.ruleDetail}>
                          <code>{JSON.stringify(condition.value)}</code>
                          {state && (
                            <button
                              type="button"
                              onClick={() =>
                                changeObjective(goal.id, (item) => {
                                  const criterion = item.conditions.find(({ componentId }) => componentId === part.id);
                                  if (criterion) criterion.value = state.value;
                                })
                              }
                            >
                              Capture current
                            </button>
                          )}
                          <label>
                            <input
                              type="checkbox"
                              checked={Boolean(condition.optional)}
                              onChange={(event) =>
                                changeObjective(goal.id, (item) => {
                                  const criterion = item.conditions.find(({ componentId }) => componentId === part.id);
                                  if (criterion) criterion.optional = event.target.checked;
                                })
                              }
                            />{" "}
                            Optional
                          </label>
                          {part.kind === "slider" && (
                            <label>
                              Tolerance
                              <input
                                type="number"
                                min={0}
                                max={1000}
                                value={condition.tolerance ?? 0}
                                onChange={(event) =>
                                  changeObjective(goal.id, (item) => {
                                    const criterion = item.conditions.find(
                                      ({ componentId }) => componentId === part.id,
                                    );
                                    if (criterion) criterion.tolerance = Number(event.target.value) || undefined;
                                  })
                                }
                              />
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className={styles.quietButton}
                  onClick={() =>
                    change((draft) => {
                      draft.objectives = draft.objectives.filter(({ id }) => id !== goal.id);
                      for (const rule of draft.strategies)
                        rule.objectiveIds = rule.objectiveIds.filter((id) => id !== goal.id);
                    })
                  }
                >
                  Remove objective
                </button>
              </article>
            ))}
            <button
              type="button"
              disabled={definition.objectives.length >= 16}
              onClick={() =>
                change((draft) => {
                  draft.objectives.push({
                    id: crypto.randomUUID(),
                    label: `Objective ${draft.objectives.length + 1}`,
                    match: "all",
                    conditions: values.slice(0, compositionLimit),
                  });
                })
              }
            >
              Add objective
            </button>
          </section>
          <section aria-label="Solutions in flow">
            <h5>Solutions</h5>
            {definition.strategies.map((rule, index) => (
              <article className={styles.graphNode} key={rule.id}>
                <input
                  aria-label="Solution name"
                  key={rule.label}
                  defaultValue={rule.label}
                  maxLength={80}
                  onBlur={(event) => {
                    const text = event.currentTarget.value.trim();
                    if (text && text !== rule.label)
                      change((draft) => {
                        draft.strategies[index].label = text;
                      });
                  }}
                />
                <div className={styles.graphChecks}>
                  {definition.objectives.map((objective) => (
                    <label key={objective.id}>
                      <input
                        type="checkbox"
                        checked={rule.objectiveIds.includes(objective.id)}
                        onChange={(event) =>
                          change((draft) => {
                            const ids = draft.strategies[index].objectiveIds;
                            draft.strategies[index].objectiveIds = event.target.checked
                              ? [...ids, objective.id]
                              : ids.filter((id) => id !== objective.id);
                          })
                        }
                      />
                      {objective.label}
                    </label>
                  ))}
                </div>
                {(definition.moments ?? [])
                  .filter(({ role }) => role === "DISCOVER")
                  .map(({ passageId }) => {
                    const clue = candidates.find(({ block }) => block.id === passageId);
                    if (!clue) return null;
                    return (
                      <label className={styles.simulatedVisit} key={passageId}>
                        <input
                          type="checkbox"
                          checked={rule.evidencePassageIds?.includes(passageId) ?? false}
                          onChange={(event) =>
                            change((draft) => {
                              const strategy = draft.strategies[index];
                              const evidence = strategy.evidencePassageIds ?? [];
                              strategy.evidencePassageIds = event.target.checked
                                ? [...evidence, passageId].slice(0, 12)
                                : evidence.filter((id) => id !== passageId);
                            })
                          }
                        />
                        Require visit to {clue.block.title}
                      </label>
                    );
                  })}
                <label className={styles.field}>
                  Triggers
                  <select
                    value={rule.outcomeId}
                    onChange={(event) =>
                      change((draft) => {
                        draft.strategies[index].outcomeId = event.target.value;
                      })
                    }
                  >
                    {definition.outcomes.map(({ id, label }) => (
                      <option value={id} key={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={styles.iconRow}>
                  <button
                    type="button"
                    aria-label={`Move ${rule.label} earlier`}
                    disabled={!index}
                    onClick={() =>
                      change((draft) => {
                        const rules = draft.strategies;
                        [rules[index - 1], rules[index]] = [rules[index], rules[index - 1]];
                      })
                    }
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      change((draft) => {
                        draft.strategies.splice(index, 1);
                      })
                    }
                  >
                    Remove solution
                  </button>
                </div>
              </article>
            ))}
            <button
              type="button"
              disabled={
                !definition.outcomes.length || !definition.objectives.length || definition.strategies.length >= 16
              }
              onClick={() =>
                change((draft) => {
                  draft.strategies.push({
                    id: crypto.randomUUID(),
                    label: `Solution ${draft.strategies.length + 1}`,
                    objectiveIds: [],
                    outcomeId: draft.outcomes[0].id,
                  });
                })
              }
            >
              Add solution
            </button>
          </section>
          <section aria-label="Story outcomes in flow">
            <h5>Outcomes</h5>
            {definition.outcomes.map((outcome, index) => {
              const route = block.connections?.find(
                ({ connectionType }) => connectionType === compositionConnectionType(outcome.id),
              );
              return (
                <article className={styles.graphNode} key={outcome.id}>
                  <input
                    aria-label="Outcome name"
                    key={outcome.label}
                    defaultValue={outcome.label}
                    maxLength={80}
                    onBlur={(event) => {
                      const text = event.currentTarget.value.trim();
                      if (text && text !== outcome.label)
                        change((draft, record) => {
                          draft.outcomes[index].label = text;
                          if (route) setPuzzleDestination(record, outcome.id, route.targetBlockId, text);
                        });
                    }}
                  />
                  <PassagePicker
                    label={`${outcome.label} destination`}
                    value={route?.targetBlockId}
                    candidates={candidates}
                    choose={(id) => change((_, record) => setPuzzleDestination(record, outcome.id, id, outcome.label))}
                  />
                  {index > 0 && (
                    <button
                      type="button"
                      disabled={
                        definition.strategies.some(({ outcomeId }) => outcomeId === outcome.id) ||
                        definition.fallback?.outcomeId === outcome.id
                      }
                      onClick={() =>
                        change((draft, record) => {
                          draft.outcomes.splice(index, 1);
                          setPuzzleDestination(record, outcome.id, "");
                        })
                      }
                    >
                      Remove outcome
                    </button>
                  )}
                </article>
              );
            })}
            <button
              type="button"
              disabled={definition.outcomes.length >= 8}
              onClick={() =>
                change((draft) => {
                  draft.outcomes.push({ id: crypto.randomUUID(), label: `Outcome ${draft.outcomes.length + 1}` });
                })
              }
            >
              Add outcome
            </button>
          </section>
        </div>
      </div>
      <div className={styles.flowExtras}>
        <section aria-label="Story moments" className={styles.graphNode}>
          <h5>Story moments</h5>
          {(definition.moments ?? []).map(({ role, passageId }, index) => (
            <div className={styles.moment} key={`${role}:${passageId}`}>
              <span>{role[0] + role.slice(1).toLowerCase()}</span>
              <span>
                {candidates.find(({ block }) => block.id === passageId)?.block.title ?? "Unavailable Passage"}
              </span>
              <button
                type="button"
                aria-label="Remove story moment"
                onClick={() =>
                  change((draft) => {
                    draft.moments?.splice(index, 1);
                    if (role === "DISCOVER")
                      for (const rule of draft.strategies)
                        rule.evidencePassageIds = rule.evidencePassageIds?.filter((id) => id !== passageId);
                  })
                }
              >
                ×
              </button>
            </div>
          ))}
          {(definition.moments?.length ?? 0) < 24 && (
            <div className={styles.moment}>
              <select
                aria-label="Story moment role"
                value={newRole}
                onChange={(event) => setNewRole(event.target.value as typeof newRole)}
              >
                {puzzleMomentRoles.map((role) => (
                  <option key={role} value={role}>
                    {role[0] + role.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
              <PassagePicker
                label="Add story moment Passage"
                candidates={candidates}
                choose={(passageId) =>
                  change((draft) => {
                    const moments = (draft.moments ??= []);
                    if (passageId && !moments.some(({ role, passageId: id }) => role === newRole && id === passageId))
                      moments.push({ role: newRole, passageId });
                  })
                }
              />
            </div>
          )}
        </section>
        <section className={styles.graphNode} aria-label="Assistance">
          <h5>Assistance</h5>
          <PuzzleHints definition={definition} change={change} />
          <label className={styles.field}>
            Voluntary fallback
            <select
              value={definition.fallback?.outcomeId ?? ""}
              onChange={(event) =>
                change((draft) => {
                  const outcomeId = event.target.value;
                  draft.fallback = outcomeId
                    ? { outcomeId, label: draft.fallback?.label ?? "Take another path" }
                    : undefined;
                })
              }
            >
              <option value="">Retry only</option>
              {definition.outcomes.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {definition.fallback && (
            <label className={styles.field}>
              Fallback button label
              <input
                defaultValue={definition.fallback.label}
                maxLength={80}
                onBlur={(event) => {
                  const text = event.currentTarget.value.trim();
                  if (text)
                    change((draft) => {
                      if (draft.fallback) draft.fallback.label = text;
                    });
                }}
              />
            </label>
          )}
        </section>
      </div>
      {engineering && (
        <section className={styles.diagnostics} aria-label="Puzzle diagnostics">
          <h5>Diagnostics</h5>
          <p>
            Composition v2 · Voyage Player · {definition.components.length} components ·{" "}
            {block.connections?.length ?? 0} Passage connections
          </p>
          {validation.success ? (
            <p>Mechanism states and logic are valid.</p>
          ) : (
            <ul>
              {validation.error.issues.map((issue, index) => (
                <li key={index}>
                  <code>{issue.path.join(".")}</code> {issue.message}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
