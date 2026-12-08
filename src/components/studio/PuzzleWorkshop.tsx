"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { SequencePuzzleEditor } from "@/components/studio/inspector/SequencePuzzleEditor";
import type { Block, Chapter } from "@/components/studio/studio-types";
import styles from "./PuzzleWorkshop.module.css";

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
}: {
  taleId: string;
  chapters: Chapter[];
  chapterId?: string;
  selected?: { block: Block; chapter: Chapter };
  onSelect: (id: string) => void;
  onCreate: (chapterIndex: number, startBlank: boolean, title: string) => void;
  onChange: (mutator: (draft: Block) => void) => void;
  onPreview: () => void;
  onPlay: () => void;
}) {
  const [placement, setPlacement] = useState(chapterId ?? "");
  const [title, setTitle] = useState("");
  const [starter, setStarter] = useState("blank");
  const compositionHeading = useRef<HTMLHeadingElement>(null);
  const focusComposition = useRef(false);
  const selectedId = selected?.block.id;
  useLayoutEffect(() => {
    if (focusComposition.current && selectedId) {
      compositionHeading.current?.focus();
      focusComposition.current = false;
    }
  }, [selectedId]);
  const chapterIndex = Math.max(
    0,
    chapters.findIndex(({ id }) => id === placement),
  );
  const all = chapters.flatMap((chapter) => chapter.blocks.map((block) => ({ block, chapter })));
  const puzzles = all.filter(({ block }) => block.blockType === "sequencePuzzle");
  const story = `/studio/tales/${encodeURIComponent(taleId)}`;

  return (
    <section className={styles.workshop} aria-labelledby="puzzle-workshop-title">
      <header className={styles.heading}>
        <h2 id="puzzle-workshop-title">Puzzle Workshop</h2>
        <p>Compose a playable challenge and connect its outcomes to your Chronicle.</p>
      </header>
      <div className={styles.workspace}>
        <div className={styles.catalog}>
          <form
            className={styles.panel}
            onSubmit={(event) => {
              event.preventDefault();
              if (!chapters.length || !title.trim()) return;
              focusComposition.current = true;
              onCreate(chapterIndex, starter === "blank", title.trim());
              setTitle("");
            }}
          >
            <h3>Create a puzzle</h3>
            <label className="contract-field">
              <span>Puzzle title</span>
              <input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="contract-field">
              <span>Interaction chapter</span>
              <select
                required
                value={chapters[chapterIndex]?.id ?? ""}
                onChange={(event) => setPlacement(event.target.value)}
              >
                {!chapters.length && <option value="">No chapters</option>}
                {chapters.map((chapter) => (
                  <option key={chapter.id} value={chapter.id}>
                    {chapter.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="contract-field">
              <span>Starting point</span>
              <select value={starter} onChange={(event) => setStarter(event.target.value)}>
                <option value="blank">Start from scratch</option>
                <option value="tiles">Tile arrangement starter</option>
              </select>
            </label>
            <button className="brass-button" type="submit" disabled={!chapters.length}>
              Create puzzle
            </button>
            {!chapters.length && <Link href={story}>Add a chapter in Passages</Link>}
          </form>
          <nav className={styles.panel} aria-label="Chronicle puzzles">
            <h3>Chronicle puzzles</h3>
            {puzzles.length === 0 ? (
              <p>No puzzles in this draft.</p>
            ) : (
              <ul className={styles.list}>
                {puzzles.map(({ block, chapter }) => (
                  <li key={block.id}>
                    <button
                      type="button"
                      aria-current={selected?.block.id === block.id ? "true" : undefined}
                      onClick={() => {
                        if (selectedId === block.id) compositionHeading.current?.focus();
                        else {
                          focusComposition.current = true;
                          onSelect(block.id);
                        }
                      }}
                    >
                      <strong>{block.title}</strong>
                      <span>
                        {chapter.title}
                        {block.isEnabled ? "" : " · Disabled"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>
        </div>
        {selected ? (
          <section className={styles.panel} aria-labelledby="puzzle-composition-title">
            <div className={styles.compositionHeader}>
              <div>
                <h3 id="puzzle-composition-title" ref={compositionHeading} tabIndex={-1}>
                  {selected.block.title}
                </h3>
                <Link href={`${story}?passage=${encodeURIComponent(selected.block.id)}`}>
                  {selected.chapter.title} · Open Passage
                </Link>
              </div>
              <div className={styles.actions}>
                <button type="button" onClick={onPreview}>
                  Preview puzzle
                </button>
                <button type="button" onClick={onPlay} disabled={!selected.block.isEnabled}>
                  Play from this puzzle
                </button>
              </div>
            </div>
            <label className="contract-field">
              <span>Passage title</span>
              <input
                maxLength={120}
                value={selected.block.title}
                onChange={(event) =>
                  onChange((block) => {
                    block.title = event.target.value;
                  })
                }
              />
            </label>
            <SequencePuzzleEditor
              key={selected.block.id}
              block={selected.block}
              candidates={all.filter(({ block }) => block.id !== selected.block.id)}
              onChange={onChange}
              workshopChapterId={selected.chapter.id}
            />
          </section>
        ) : (
          <div className={styles.panel}>
            <p>Select or create a puzzle to begin composing.</p>
          </div>
        )}
      </div>
    </section>
  );
}
