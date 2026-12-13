"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { CompositionPlaytest } from "./CompositionPlaytest";
import { compositionDraftSchema, type PuzzleComposition } from "@/chronicle/puzzle-composition";
import { SequencePuzzleEditor } from "@/components/studio/inspector/SequencePuzzleEditor";
import { CompositionEditor } from "./CompositionEditor";
import { compositionStarters, type WorkshopStarter } from "./puzzle-workshop-model";
import type { Block, Chapter } from "@/components/studio/studio-types";
import styles from "./PuzzleWorkshop.module.css";

type StarterItem = { id: string; name: string; currentVersionNumber: number; usageCount: number; updatedAt: string };

export function PuzzleWorkshop({
  taleId,
  chapters,
  chapterId,
  selected,
  onSelect,
  onCreate,
  onChange,
  onPreview,
  onPlay,
  onDuplicate,
  library,
}: {
  taleId: string;
  chapters: Chapter[];
  chapterId?: string;
  selected?: { block: Block; chapter: Chapter };
  onSelect: (id: string) => void;
  onCreate: (chapterIndex: number, starter: WorkshopStarter, title: string) => void;
  onChange: (mutator: (draft: Block) => void) => void;
  onPreview: () => void;
  onPlay: () => void;
  onDuplicate: () => void;
  library: {
    items: StarterItem[];
    loading: boolean;
    error: string;
    onOpen: () => Promise<void>;
    onSave: () => Promise<void>;
    onInsert: (itemId: string, chapterIndex: number) => Promise<void>;
    onInspect: (itemId: string) => Promise<PuzzleComposition>;
  };
}) {
  const [placement, setPlacement] = useState(chapterId ?? "");
  const [title, setTitle] = useState("");
  const [starter, setStarter] = useState<WorkshopStarter>("blank");
  const [showCreate, setShowCreate] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [showPuzzles, setShowPuzzles] = useState(false);
  const [showCompositionActions, setShowCompositionActions] = useState(false);
  const [showWorkshopMenu, setShowWorkshopMenu] = useState(false);
  const [sample, setSample] = useState<{ name: string; definition: PuzzleComposition } | null>(null);
  const [sampleError, setSampleError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const focusComposition = useRef(false);
  const selectedId = selected?.block.id;
  const composition = selected && compositionDraftSchema.safeParse(selected.block.configuration);
  useLayoutEffect(() => {
    if (focusComposition.current && selectedId) {
      heading.current?.focus();
      focusComposition.current = false;
    }
  }, [selectedId]);
  const placementIndex = chapters.findIndex(({ id }) => id === placement);
  const chapterIndex =
    placementIndex >= 0
      ? placementIndex
      : Math.max(
          0,
          chapters.findIndex(({ id }) => id === selected?.chapter.id),
        );
  const all = chapters.flatMap((chapter) => chapter.blocks.map((block) => ({ block, chapter })));
  const puzzles = all.filter(({ block }) => block.blockType === "sequencePuzzle");
  const candidates = all.filter(({ block }) => block.id !== selectedId && block.isEnabled);
  const story = `/studio/tales/${encodeURIComponent(taleId)}`;

  function selectPuzzle(id: string) {
    setShowWorkshopMenu(false);
    if (id === selectedId) heading.current?.focus();
    else {
      focusComposition.current = true;
      onSelect(id);
    }
    setShowPuzzles(false);
    setShowCreate(false);
    setShowLibrary(false);
  }

  function openLibrary() {
    setShowLibrary(!showLibrary);
    if (!showLibrary) void library.onOpen();
  }

  const chooseChapter = chapters.length > 1 && (
    <label className={styles.field}>
      Interaction chapter
      <select value={chapters[chapterIndex]?.id ?? ""} onChange={(event) => setPlacement(event.target.value)}>
        {chapters.map(({ id, title: name }) => (
          <option value={id} key={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className={styles.workshop} aria-labelledby="puzzle-workshop-title">
      <header className={styles.workshopHead} data-active-puzzle={Boolean(selected)}>
        <div>
          <h2 id="puzzle-workshop-title">Puzzle Workshop</h2>
          {selected && (
            <Link className={styles.chapterLink} href={`${story}?passage=${encodeURIComponent(selectedId ?? "")}`}>
              {selected.chapter.title} · Open Passage
            </Link>
          )}
        </div>
        {selected && (
          <button
            type="button"
            className={styles.mobileOptions}
            aria-expanded={showWorkshopMenu}
            onClick={() => setShowWorkshopMenu(!showWorkshopMenu)}
          >
            Browse puzzles
          </button>
        )}
        <div className={styles.workshopActions} data-open={showWorkshopMenu || undefined}>
          {selected && (
            <button type="button" aria-expanded={showCreate} onClick={() => setShowCreate(!showCreate)}>
              New puzzle
            </button>
          )}
          {selected && (
            <button type="button" aria-expanded={showPuzzles} onClick={() => setShowPuzzles(!showPuzzles)}>
              Chronicle puzzles
            </button>
          )}
          {selected && (
            <Link
              className={styles.mobileChapterLink}
              href={`${story}?passage=${encodeURIComponent(selectedId ?? "")}`}
            >
              Open Passage
            </Link>
          )}
          <button type="button" aria-expanded={showLibrary} onClick={openLibrary}>
            Puzzle Library
          </button>
        </div>
      </header>
      {showLibrary && (
        <section className={styles.library} aria-label="Private Puzzle Library">
          <div className={styles.libraryHead}>
            <div>
              <h3>Private Puzzle Library</h3>
              <p>Save a reusable starter. Each new copy gets its own design and story connections.</p>
            </div>
            {composition && composition.success && (
              <button type="button" disabled={library.loading} onClick={() => void library.onSave()}>
                Save as reusable starter
              </button>
            )}
          </div>
          {chooseChapter}
          {library.loading && <p role="status">Opening your saved puzzles…</p>}
          {library.error && <p role="alert">{library.error}</p>}
          {!library.items.length && !library.loading && <p>No saved starters yet.</p>}
          {library.items.map((item) => (
            <article className={styles.libraryItem} key={item.id}>
              <div>
                <strong>{item.name}</strong>
                <span>
                  Version {item.currentVersionNumber} · {item.usageCount} {item.usageCount === 1 ? "use" : "uses"}
                </span>
                {library.items.some((other) => other.id !== item.id && other.name === item.name) && (
                  <time dateTime={item.updatedAt}>Saved {new Date(item.updatedAt).toLocaleString()}</time>
                )}
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  aria-label={`Inspect ${item.name}`}
                  onClick={async () => {
                    setSampleError("");
                    try {
                      setSample({ name: item.name, definition: await library.onInspect(item.id) });
                    } catch (error) {
                      setSampleError(error instanceof Error ? error.message : "This starter could not be opened.");
                    }
                  }}
                >
                  Inspect
                </button>
                <button
                  type="button"
                  disabled={!chapters.length || library.loading}
                  onClick={async () => {
                    focusComposition.current = true;
                    await library.onInsert(item.id, chapterIndex);
                  }}
                  aria-label={`Create a copy of ${item.name}`}
                >
                  Create a copy
                </button>
              </div>
            </article>
          ))}
          {sampleError && <p role="alert">{sampleError}</p>}
          {sample && (
            <section aria-label="Private starter preview">
              <div className={styles.libraryHead}>
                <h4>{sample.name}</h4>
                <button type="button" onClick={() => setSample(null)}>
                  Close starter preview
                </button>
              </div>
              <CompositionPlaytest key={sample.name} definition={sample.definition} />
            </section>
          )}
        </section>
      )}
      {(!selected || showPuzzles) && puzzles.length > 0 && (
        <nav className={styles.catalog} aria-label="Chronicle puzzles">
          <h3>Chronicle puzzles</h3>
          {puzzles.map(({ block, chapter }) => (
            <button
              type="button"
              key={block.id}
              aria-current={selectedId === block.id ? "true" : undefined}
              onClick={() => selectPuzzle(block.id)}
            >
              <strong>{block.title}</strong>
              <span>
                {chapter.title}
                {block.isEnabled ? "" : " · Disabled"}
              </span>
            </button>
          ))}
        </nav>
      )}
      {(!selected || showCreate) && (
        <form
          className={styles.creator}
          onSubmit={(event) => {
            event.preventDefault();
            if (!chapters.length || !title.trim()) return;
            focusComposition.current = true;
            onCreate(chapterIndex, starter, title.trim());
            setTitle("");
            setShowCreate(false);
            setShowPuzzles(false);
          }}
        >
          <div className={styles.createIntro}>
            <h3>Build your next challenge</h3>
            <p>Start with a board, arrange the controls, then play it from the Player’s seat.</p>
          </div>
          <fieldset className={styles.starters}>
            <legend>Choose a starting point</legend>
            {compositionStarters.map((item) => (
              <label key={item.id} data-selected={starter === item.id}>
                <input
                  type="radio"
                  name="puzzle-starter"
                  value={item.id}
                  checked={starter === item.id}
                  onChange={() => setStarter(item.id)}
                />
                <span className={styles.starterArtwork} data-starter={item.id} aria-hidden="true">
                  <span className={styles.starterSymbol}>{item.symbol}</span>
                </span>
                <strong>{item.name}</strong>
                <small>{item.description}</small>
              </label>
            ))}
          </fieldset>
          <details className={styles.inspectorDetails} open={starter === "legacy" ? true : undefined}>
            <summary>Earlier puzzle format</summary>
            <label className={styles.field}>
              <span>
                <input
                  type="radio"
                  name="puzzle-starter"
                  value="legacy"
                  checked={starter === "legacy"}
                  onChange={() => setStarter("legacy")}
                />{" "}
                Legacy sequence
              </span>
            </label>
          </details>
          <div className={styles.createFields}>
            <label>
              Puzzle title
              <input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            {chooseChapter}
            <button className={styles.primary} type="submit" disabled={!chapters.length}>
              Create puzzle
            </button>
            {!chapters.length && <Link href={story}>Add a chapter in Passages</Link>}
          </div>
        </form>
      )}
      {selected && (
        <section className={styles.composition} aria-labelledby="puzzle-composition-title">
          <div className={styles.compositionHead}>
            <h3 id="puzzle-composition-title" ref={heading} tabIndex={-1}>
              {selected.block.title}
            </h3>
            <button
              type="button"
              className={styles.mobileOptions}
              aria-expanded={showCompositionActions}
              onClick={() => setShowCompositionActions(!showCompositionActions)}
            >
              Puzzle actions
            </button>
            <div className={styles.compositionActions} data-open={showCompositionActions || undefined}>
              {composition?.success && (
                <details className={styles.rename}>
                  <summary>Rename</summary>
                  <label className={styles.field}>
                    Passage title
                    <input
                      defaultValue={selected.block.title}
                      key={selected.block.title}
                      maxLength={120}
                      onBlur={(event) => {
                        const name = event.currentTarget.value.trim();
                        if (name && name !== selected.block.title)
                          onChange((draft) => {
                            draft.title = name;
                          });
                      }}
                    />
                  </label>
                </details>
              )}
              <button
                type="button"
                onClick={() => {
                  focusComposition.current = true;
                  onDuplicate();
                }}
              >
                Duplicate puzzle
              </button>
              {!composition?.success && (
                <button type="button" onClick={onPreview}>
                  Preview puzzle
                </button>
              )}
              <button type="button" onClick={onPlay} disabled={!selected.block.isEnabled}>
                Play from this puzzle
              </button>
            </div>
          </div>
          {composition && composition.success ? (
            <CompositionEditor
              key={selectedId}
              definition={composition.data}
              block={selected.block}
              candidates={candidates}
              onChange={onChange}
            />
          ) : (
            <div className={styles.legacy}>
              <label className={styles.field}>
                Passage title
                <input
                  maxLength={120}
                  value={selected.block.title}
                  onChange={(event) =>
                    onChange((draft) => {
                      draft.title = event.target.value;
                    })
                  }
                />
              </label>
              <SequencePuzzleEditor
                key={selectedId}
                block={selected.block}
                candidates={candidates}
                onChange={onChange}
                workshopChapterId={selected.chapter.id}
              />
            </div>
          )}
        </section>
      )}
    </section>
  );
}
