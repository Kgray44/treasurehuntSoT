"use client";

import styles from "./ChronicleAuthoring.module.css";

import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { studioCopy } from "@/language/studio-copy";

type PublishState = "idle" | "publishing" | "published" | "failed";

export function StudioStatusHeader({
  compact = false,
  taleId,
  title,
  canUndo,
  canRedo,
  saveState,
  saveVisualState,
  validationState,
  validationLabel,
  validationDetail,
  publishState,
  publishPermitted,
  publishedVersion,
  moreOpen,
  reducedMotion,
  layoutDuration,
  ceremonyDuration,
  onUndo,
  onRedo,
  onPreview,
  onValidate,
  onOpenValidation,
  onPublish,
  onOpenCommands,
  onToggleMore,
  onCloseMore,
  onDuplicate,
  onArchive,
  onTitleChange,
  detailsOpen,
  onToggleDetails,
}: {
  compact?: boolean;
  taleId: string;
  title: string;
  canUndo: boolean;
  canRedo: boolean;
  saveState: string;
  saveVisualState: string;
  validationState: "ready" | "blocking" | "attention" | "stale" | "checking";
  validationLabel: string;
  validationDetail: string;
  publishState: PublishState;
  publishPermitted: boolean;
  publishedVersion: string | null;
  moreOpen: boolean;
  reducedMotion: boolean;
  layoutDuration: number;
  ceremonyDuration: number;
  onUndo: () => void;
  onRedo: () => void;
  onPreview: () => void;
  onValidate: () => void;
  onOpenValidation: () => void;
  onPublish: () => void;
  onOpenCommands: () => void;
  onToggleMore: () => void;
  onCloseMore: () => void;
  onDuplicate: () => void;
  onArchive: () => void;
  onTitleChange: (title: string) => void;
  detailsOpen: boolean;
  onToggleDetails: () => void;
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [workingTitle, setWorkingTitle] = useState(title);
  const [titleError, setTitleError] = useState("");
  const titleButton = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    const shell = document.querySelector<HTMLElement>(".product-shell-header");
    if (!element) return;
    const update = () => {
      element.parentElement?.style.setProperty("--chronicle-shell-offset", `${shell?.offsetHeight ?? 0}px`);
      element.parentElement?.style.setProperty("--chronicle-header-height", `${element.offsetHeight}px`);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (shell) observer.observe(shell);
    return () => observer.disconnect();
  }, []);
  function finishTitle(commit: boolean) {
    const next = workingTitle.trim();
    if (commit && !next) {
      setTitleError("Give your Chronicle a title.");
      return;
    }
    if (commit && next !== title) onTitleChange(next);
    setEditingTitle(false);
    setTitleError("");
    requestAnimationFrame(() => titleButton.current?.focus());
  }
  return (
    <motion.header
      ref={header}
      className={`editor-topbar ${styles["chronicle-status-header"]}`}
      data-compact={compact || undefined}
      layoutId={`studio-editor-shell-${taleId}`}
      transition={{ duration: layoutDuration }}
    >
      <div>
        <Link href="/studio/library">← Studio</Link>
        <span className="draft-mark">Draft</span>
        {editingTitle ? (
          <form
            className={styles["chronicle-title-form"]}
            onSubmit={(event) => {
              event.preventDefault();
              finishTitle(true);
            }}
          >
            <label>
              <span className="sr-only">Chronicle title</span>
              <input
                autoFocus
                value={workingTitle}
                maxLength={160}
                aria-invalid={Boolean(titleError)}
                aria-describedby={titleError ? "chronicle-title-error" : undefined}
                onChange={(event) => setWorkingTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    finishTitle(false);
                  }
                }}
              />
            </label>
            <button type="submit">Apply title</button>
            <button type="button" onClick={() => finishTitle(false)}>
              Cancel
            </button>
            {titleError && (
              <span id="chronicle-title-error" role="alert" aria-label="Chronicle title error">
                {titleError}
              </span>
            )}
          </form>
        ) : (
          <h1 aria-label={title}>
            <button
              type="button"
              className={styles["chronicle-title-button"]}
              ref={titleButton}
              aria-label={`Rename Chronicle: ${title}`}
              onClick={() => {
                setWorkingTitle(title);
                setEditingTitle(true);
              }}
            >
              <span className={styles["chronicle-title-text"]}>{title}</span>
              <span aria-hidden="true"> ✎</span>
            </button>
          </h1>
        )}
      </div>
      <div className="editor-history">
        <button disabled={!canUndo} onClick={onUndo} aria-label="Undo last edit">
          ↶ Undo
        </button>
        <button disabled={!canRedo} onClick={onRedo} aria-label="Redo edit">
          ↷ Redo
        </button>
      </div>
      <div className="studio-status-cluster" aria-label="Chronicle status">
        <p
          className={`save-state ${saveState.includes("failed") || saveState.includes("Conflict") ? "error" : ""}`}
          data-save-state={saveVisualState}
          role="status"
          aria-label="Chronicle save status"
          aria-live="polite"
        >
          <span className="studio-status-label">Save</span>
          <span>{saveState}</span>
        </p>
        <button
          type="button"
          className="validation-status"
          data-validation-state={validationState}
          onClick={onOpenValidation}
          title={validationDetail}
        >
          <span>Validation</span>
          <strong>{validationLabel}</strong>
        </button>
      </div>
      <AnimatePresence initial={false}>
        {publishState === "published" && publishedVersion ? (
          <motion.span
            key={publishedVersion}
            className="publish-authority-seal"
            data-authority-state="confirmed"
            role="status"
            initial={reducedMotion ? false : { opacity: 0, scale: 1.2, rotate: -8 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: ceremonyDuration }}
          >
            <span aria-hidden="true">◆</span> Version {publishedVersion} published
          </motion.span>
        ) : null}
      </AnimatePresence>
      <div className="editor-primary-actions">
        <button
          id="chronicle-details-trigger"
          type="button"
          aria-expanded={detailsOpen}
          aria-controls="chronicle-details"
          onClick={onToggleDetails}
        >
          Chronicle Details
        </button>
        <button type="button" onClick={onOpenCommands} aria-label="Open Studio command palette">
          Commands <kbd>Ctrl K</kbd>
        </button>
        <button type="button" onClick={onPreview}>
          {studioCopy.previewVoyage.value}
        </button>
        <button type="button" onClick={onValidate}>
          {studioCopy.validateChronicle.value}
        </button>
        <button
          type="button"
          className="publish-button"
          data-authority-state={publishState}
          disabled={publishState === "publishing" || !publishPermitted}
          aria-busy={publishState === "publishing"}
          title={
            publishPermitted ? undefined : "Drydock has not verified the current Chronicle source for publication."
          }
          onClick={onPublish}
        >
          {publishState === "publishing" ? "Publishing..." : studioCopy.publishChronicle.value}
        </button>
        <div className="editor-more">
          <button
            type="button"
            className="editor-more-trigger"
            aria-expanded={moreOpen}
            aria-controls="studio-more-actions"
            onClick={onToggleMore}
            onKeyDown={(event) => {
              if (event.key === "Escape") onCloseMore();
            }}
          >
            More
          </button>
          {moreOpen ? (
            <div id="studio-more-actions">
              {compact && (
                <div className={styles["compact-workshop-menu"]}>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMore();
                      onToggleDetails();
                    }}
                  >
                    Chronicle Details
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMore();
                      onOpenCommands();
                    }}
                  >
                    Commands
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMore();
                      onPreview();
                    }}
                  >
                    {studioCopy.previewVoyage.value}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onCloseMore();
                      onValidate();
                    }}
                  >
                    {studioCopy.validateChronicle.value}
                  </button>
                  <button
                    type="button"
                    disabled={publishState === "publishing" || !publishPermitted}
                    onClick={() => {
                      onCloseMore();
                      onPublish();
                    }}
                  >
                    {studioCopy.publishChronicle.value}
                  </button>
                </div>
              )}
              <Link href={`/studio/tales/${taleId}/settings`}>Chronicle settings</Link>
              <Link href={`/studio/tales/${taleId}/versions`}>{studioCopy.versionHistory.value}</Link>
              <button type="button" onClick={onDuplicate}>
                {studioCopy.duplicateChronicle.value}
              </button>
              <button type="button" className="danger" onClick={onArchive}>
                {studioCopy.archiveChronicle.value}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </motion.header>
  );
}
