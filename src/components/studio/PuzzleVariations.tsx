"use client";

import {
  compositionAppearances,
  originalPuzzleVariant,
  puzzleCompositionSchema,
  type CompositionAppearance,
  type PuzzleAlternative,
  type PuzzleComponent,
  type PuzzleComposition,
} from "@/chronicle/puzzle-composition";
import styles from "./PuzzleWorkshop.module.css";

type VariationSet = NonNullable<PuzzleComposition["variationSet"]>;

export function PuzzleVariations({
  definition,
  onChange,
}: {
  definition: PuzzleComposition;
  onChange: (set: VariationSet | undefined) => void;
}) {
  const set = definition.variationSet;
  const alternatives = set?.alternatives ?? [];
  const keypads = definition.components.filter(
    (part): part is Extract<PuzzleComponent, { kind: "keypad" }> =>
      part.kind === "keypad" && new Set(part.options).size === part.options.length,
  );
  const proof = set && puzzleCompositionSchema.safeParse(definition);
  const issues = proof && !proof.success ? proof.error.issues.filter(({ path }) => path[0] === "variationSet") : [];
  const availableAppearance = compositionAppearances.find(
    (appearance) =>
      appearance !== definition.appearance && !alternatives.some((board) => board.appearance === appearance),
  );

  function addAlternative() {
    if (alternatives.length >= 3) return;
    onChange({
      version: 1,
      selection: set?.selection ?? { mode: "voyage" },
      alternatives: [
        ...alternatives,
        {
          id: crypto.randomUUID(),
          label: `Alternative ${alternatives.length + 1}`,
          appearance: availableAppearance ?? definition.appearance,
          keypads: [],
        },
      ],
    });
  }

  function update(alternative: PuzzleAlternative) {
    if (!set) return;
    onChange({ ...set, alternatives: alternatives.map((item) => (item.id === alternative.id ? alternative : item)) });
  }

  function remove(id: string) {
    if (!set) return;
    const remaining = alternatives.filter((item) => item.id !== id);
    const selection =
      set.selection.mode === "fixed" && set.selection.id === id
        ? ({ mode: "fixed", id: originalPuzzleVariant } as const)
        : set.selection;
    onChange(remaining.length ? { ...set, selection, alternatives: remaining } : undefined);
  }

  return (
    <section className={styles.variations} aria-label="Variation siblings">
      <div className={styles.variationHeader}>
        <div>
          <h4>Variation siblings</h4>
          <p>One board runs in each Voyage. Every board uses the same clues, answer symbols, and story outcomes.</p>
        </div>
        <button type="button" disabled={alternatives.length >= 3} onClick={addAlternative}>
          Add Alternative
        </button>
      </div>
      {set && (
        <div className={styles.variationHeader}>
          <label className={styles.field}>
            Choose a board
            <select
              value={set.selection.mode}
              onChange={(event) => {
                const mode = event.target.value;
                if (mode === "edition" || mode === "voyage") onChange({ ...set, selection: { mode } });
                if (mode === "fixed") onChange({ ...set, selection: { mode, id: originalPuzzleVariant } });
              }}
            >
              <option value="voyage">Seeded per Voyage</option>
              <option value="edition">Seeded per edition</option>
              <option value="fixed">Fixed board</option>
            </select>
          </label>
          {set.selection.mode === "fixed" && (
            <label className={styles.field}>
              Fixed board
              <select
                value={set.selection.id}
                onChange={(event) => onChange({ ...set, selection: { mode: "fixed", id: event.target.value } })}
              >
                <option value={originalPuzzleVariant}>Original</option>
                {alternatives.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {issues.length > 0 && (
        <ul aria-label="Variation issues">
          {issues.map(({ path, message }) => (
            <li key={path.join(".")}>{message}</li>
          ))}
        </ul>
      )}
      <div className={styles.variationBoards}>
        <article className={styles.variationBoard}>
          <h5>Original</h5>
          <div className={styles.variationSwatch} data-appearance={definition.appearance}>
            {definition.appearance}
          </div>
          {keypads.map((part) => (
            <p key={part.id}>
              {part.label} · {part.options.join(" / ")}
            </p>
          ))}
        </article>
        {alternatives.map((alternative) => (
          <article className={styles.variationBoard} key={alternative.id} aria-label={alternative.label}>
            <label className={styles.field}>
              Board name
              <input
                key={alternative.label}
                defaultValue={alternative.label}
                maxLength={80}
                onBlur={(event) => {
                  const label = event.target.value.trim();
                  if (label) update({ ...alternative, label });
                  else event.target.value = alternative.label;
                }}
              />
            </label>
            <label className={styles.field}>
              Appearance
              <select
                value={alternative.appearance}
                onChange={(event) =>
                  update({ ...alternative, appearance: event.target.value as CompositionAppearance })
                }
              >
                {compositionAppearances.map((appearance) => (
                  <option key={appearance}>{appearance}</option>
                ))}
              </select>
            </label>
            <div className={styles.variationSwatch} data-appearance={alternative.appearance} aria-hidden="true" />
            {keypads.map((part) => (
              <label className={styles.field} key={part.id}>
                {part.label} key order
                <select
                  value={alternative.keypads.find(({ componentId }) => componentId === part.id)?.rotation ?? 0}
                  onChange={(event) => {
                    const rotation = Number(event.target.value);
                    const arrangements = alternative.keypads.filter(({ componentId }) => componentId !== part.id);
                    if (rotation) arrangements.push({ componentId: part.id, rotation });
                    update({ ...alternative, keypads: arrangements });
                  }}
                >
                  {part.options.map((_, index) => (
                    <option key={index} value={index}>
                      {[...part.options.slice(index), ...part.options.slice(0, index)].join(" / ")}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {alternative.keypads.some(
              ({ componentId, rotation }) =>
                !keypads.some((part) => part.id === componentId && rotation < part.options.length),
            ) && (
              <button
                type="button"
                onClick={() =>
                  update({
                    ...alternative,
                    keypads: alternative.keypads.filter(({ componentId, rotation }) =>
                      keypads.some((part) => part.id === componentId && rotation < part.options.length),
                    ),
                  })
                }
              >
                Clear unavailable arrangements
              </button>
            )}
            <button type="button" onClick={() => remove(alternative.id)}>
              Remove {alternative.label}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
