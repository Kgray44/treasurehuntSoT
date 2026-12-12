"use client";

import styles from "./ChronicleAuthoring.module.css";
import { PuzzleWorkshop } from "@/components/studio/PuzzleWorkshop";
import { compositionConnectionType, compositionDraftSchema } from "@/chronicle/puzzle-composition";
import { createPuzzleComposition, type WorkshopStarter } from "@/components/studio/puzzle-workshop-model";
import {
  defaultPuzzleOutcomeLabels,
  sequencePuzzleDraftSchema,
  sequencePuzzleOutcomeTypes,
} from "@/chronicle/sequence-puzzle";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AnimatePresence, motion } from "motion/react";
import { useAnimationDirector } from "@/animation/director/useAnimationDirector";
import { SceneHost, useSceneTargetRegistration } from "@/animation/hosts/SceneHost";
import { useOptionalSceneHost } from "@/animation/hosts/SceneHostContext";
import type { SceneHostHandle } from "@/animation/hosts/scene-host-types";
import { useMotionMode } from "@/animation/motion/useMotionMode";
import { platformMotionEasing, resolvePlatformMotionToken } from "@/animation/platform/motion-tokens";
import { readStayStoryMotion, storyMotionPresets } from "@/animation/presentation/story-motion";
import { PublishedBlockView } from "@/components/tales/PublishedBlockView";
import { useActionDialog } from "@/components/ui/ActionDialog";
import { ResilientImage } from "@/components/ui/ResilientImage";
import { StudioCommandPalette, type StudioCommand } from "@/components/studio/StudioCommandPalette";
import { StudioCanvasViewControls } from "@/components/studio/StudioCanvasViewControls";
import { StudioSelectionToolbar } from "@/components/studio/StudioSelectionToolbar";
import { StudioStatusHeader } from "@/components/studio/StudioStatusHeader";
import { ChronicleDetails } from "@/components/studio/ChronicleDetails";
import { StudioValidationPanel } from "@/components/studio/StudioValidationPanel";
import { StudioNoEditableDraftState } from "@/components/studio/StudioNoEditableDraftState";
import { DrydockScenarioLab } from "@/components/studio/DrydockScenarioLab";
import { DrydockLaunchGate } from "@/components/studio/DrydockLaunchGate";
import { DrydockCompatibilityPanel } from "@/components/studio/DrydockCompatibilityPanel";
import { ShipwrightPublishingReview } from "@/components/studio/ShipwrightPublishingReview";
import { LandfallWorkspace } from "@/components/studio/LandfallWorkspace";
import { SpatialAttachment } from "@/components/studio/parallax/SpatialAttachment";
import {
  TideglassStudioComparison,
  type TideglassStudioComparisonDto,
} from "@/components/tideglass/TideglassStudioComparison";
import {
  ContractAwareInspector,
  type StudioVariableExplorer,
} from "@/components/studio/inspector/ContractAwareInspector";
import type {
  Asset,
  Block,
  DeletedBlock,
  DraftState,
  EditorData,
  LibraryRecord,
  RegistryItem,
  UploadEntry,
  Version,
} from "@/components/studio/studio-types";
import { studioCopy } from "@/language/studio-copy";
import type {
  DraftValidationResult,
  InspectorField,
  JsonObject,
  StudioDraftInput,
  ValidationIssue,
} from "@/chronicle/types";
import type { InsertionPlan, ReusableContentEnvelope, ReusableParameter } from "@/studio/reusable-content";
import { getDrydockRuleDefinition } from "@/drydock/rules";
import type { DrydockVariableDeclaration } from "@/drydock/variables";
import { renameStudioDraftVariable } from "@/studio/authoring/variables";

type DrydockGraphSurvey = {
  proofCompleteness: string;
  nodes: Array<{
    id: string;
    blockType: string;
    isEntry: boolean;
    isTerminal: boolean;
    isReachable: boolean;
    canReachTerminal: boolean;
    stronglyConnectedComponent: number | null;
    annotations: Array<{ code: string; severity: string }>;
  }>;
};
type DrydockRepairPreview = {
  kind: "CANONICAL_TARGET_MIRROR";
  classification: "SAFE_AUTOMATIC";
  blockId: string;
  sourceChecksum: string;
  expectedIssueChanges: { resolved: readonly string[]; introduced: readonly string[] };
  description: string;
  after: { configuration: JsonObject; nextBlockId: string | null };
};
type DrydockMigrationPreview = {
  sourceVersion: number;
  targetVersion: number;
  migrationIds: string[];
  warnings: string[];
  affectedFields: string[];
  dataLoss: string[];
  canonicalOutputChanges: string[];
  after: { schemaVersion: number; configuration: JsonObject; presentation: JsonObject; completion: JsonObject };
};
type ReusableLibraryItem = {
  id: string;
  kind: string;
  name: string;
  description: string;
  tags: string[];
  status: string;
  currentVersionNumber: number;
  currentVersionId: string | null;
  checksum: string | null;
  usageCount: number;
  updatedAt: string;
};
type ReusableParameterPrompt = {
  mode: "PRESET" | "INSERT";
  item: ReusableLibraryItem;
  parameters: ReusableParameter[];
  values: Record<string, string | number | boolean>;
};
type InstalledCommunityReusableItem = {
  id: string;
  itemType: string;
  title: string;
  releaseId: string;
  releaseVersion: string;
  listingTitle: string;
  license: Record<string, unknown>;
  attribution: string[];
  compatibility: Record<string, unknown>;
  updateState: "CURRENT" | "LOCAL_MODIFICATION";
  insertionState: "UNAVAILABLE_NO_AUTHORING_ENVELOPE";
};
type PublicationReceipt = {
  id: string;
  versionLabel: string;
  checksum: string;
  evidenceId: string;
  publishedAt: string;
};

const clone = <T,>(value: T): T => structuredClone(value);
const chronicleDetailLabels = {
  title: "Title",
  slug: "Address",
  subtitle: "Subtitle",
  shortDescription: "Short description",
  longDescription: "Long description",
  theme: "Theme",
  visibility: "Visibility",
  coverAssetId: "Cover image",
  playerCountMin: "Minimum players",
  playerCountMax: "Maximum players",
  estimatedDuration: "Estimated minutes",
  contentWarnings: "Content warnings",
} as const;
/** Transitional source guard while the extracted contract-aware Inspector owns the live surface. */
const legacyInspectorFallbackEnabled = false;

const publishTargetProperties = {
  "version-seal": ["transform", "filter", "opacity"],
  "publish-ledger": ["transform", "opacity"],
  "release-ribbon": ["transform", "opacity"],
} as const;

function PublishTarget({ part }: { part: keyof typeof publishTargetProperties }) {
  const registration = useMemo(
    () => ({
      targetKey: `studio-publish:${part}`,
      part,
      ownerHint: "gsap" as const,
      allowedProperties: publishTargetProperties[part],
    }),
    [part],
  );
  const { bindTarget } = useSceneTargetRegistration(registration);
  return <div ref={bindTarget} data-scene-part={part} data-runtime-boundary="gsap" />;
}

function PublishHostBridge({ onReady }: { onReady: (host: SceneHostHandle) => void }) {
  const host = useOptionalSceneHost();
  useLayoutEffect(() => {
    if (host) onReady(host);
  }, [host, onReady]);
  return (
    <>
      <PublishTarget part="version-seal" />
      <PublishTarget part="publish-ledger" />
      <PublishTarget part="release-ribbon" />
    </>
  );
}

export function TaleEditor({
  taleId,
  initialSection = "story",
  initialPassageId,
  initialPuzzleChapterId,
  authenticated,
}: {
  taleId: string;
  initialSection?:
    | "story"
    | "settings"
    | "assets"
    | "locations"
    | "landfall"
    | "artifacts"
    | "versions"
    | "trials"
    | "puzzles";
  initialPassageId?: string;
  initialPuzzleChapterId?: string;
  authenticated: boolean;
}) {
  const { requestAction, dialog } = useActionDialog();
  const { mode } = useMotionMode();
  const { director } = useAnimationDirector();
  const layoutMotion = resolvePlatformMotionToken("layout", mode);
  const stateMotion = resolvePlatformMotionToken("state", mode);
  const [data, setData] = useState<EditorData | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialPassageId ?? null);
  const [selectedIds, setSelectedIds] = useState<string[]>(initialPassageId ? [initialPassageId] : []);
  const [past, setPast] = useState<DraftState[]>([]);
  const [future, setFuture] = useState<DraftState[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState("Loading Chronicle...");
  const [error, setError] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(initialSection === "settings");
  const [draftConflict, setDraftConflict] = useState(false);
  const [latestConflictDraft, setLatestConflictDraft] = useState<EditorData | null>(null);
  const conflictRef = useRef(false);
  const [unavailableTale, setUnavailableTale] = useState<Pick<
    EditorData["tale"],
    "id" | "slug" | "title" | "subtitle"
  > | null>(null);
  const [validation, setValidation] = useState<DraftValidationResult | null>(null);
  const [validationPanelOpen, setValidationPanelOpen] = useState(false);
  const [validationFocusField, setValidationFocusField] = useState<string | null>(null);
  const [issueSearch, setIssueSearch] = useState("");
  const [issueCategory, setIssueCategory] = useState("ALL");
  const [issueSeverity, setIssueSeverity] = useState<"ALL" | "error" | "warning">("ALL");
  const [selectedRuleCode, setSelectedRuleCode] = useState<string | null>(null);
  const [selectedRepairBlockId, setSelectedRepairBlockId] = useState<string | null>(null);
  const [graphSurvey, setGraphSurvey] = useState<DrydockGraphSurvey | null>(null);
  const [variableExplorer, setVariableExplorer] = useState<StudioVariableExplorer | null>(null);
  const [surveyLoading, setSurveyLoading] = useState<"" | "graph" | "variables">("");
  const [assetDrawer, setAssetDrawer] = useState(false);
  const [assetSearch, setAssetSearch] = useState("");
  const [assetMedia, setAssetMedia] = useState("ALL");
  const [assetRole, setAssetRole] = useState("ALL");
  const [assetTag, setAssetTag] = useState("ALL");
  const [assetCollection, setAssetCollection] = useState("ALL");
  const [assetContext, setAssetContext] = useState("ALL");
  const [assetUsage, setAssetUsage] = useState("ALL");
  const [assetLimit, setAssetLimit] = useState(24);
  const [libraryTab, setLibraryTab] = useState<"blocks" | "chapters" | "outline" | "reuse">("blocks");
  const [reusableItems, setReusableItems] = useState<ReusableLibraryItem[]>([]);
  const [installedCommunityItems, setInstalledCommunityItems] = useState<InstalledCommunityReusableItem[]>([]);
  const [reusableLoading, setReusableLoading] = useState(false);
  const [reusableError, setReusableError] = useState("");
  const [reusableSearch, setReusableSearch] = useState("");
  const [reusableKindFilter, setReusableKindFilter] = useState<"ALL" | "PRESET" | "FRAGMENT" | "CHAPTER_TEMPLATE">(
    "ALL",
  );
  const [reusableParameterPrompt, setReusableParameterPrompt] = useState<ReusableParameterPrompt | null>(null);
  const [reusableParameters, setReusableParameters] = useState<ReusableParameter[]>([]);
  const [reusableParameterDraft, setReusableParameterDraft] = useState({
    key: "",
    label: "",
    type: "TEXT" as ReusableParameter["type"],
    required: true,
    helpText: "",
    destinationPath: "",
  });
  const [blockSearch, setBlockSearch] = useState("");
  const [collapsedChapters, setCollapsedChapters] = useState<string[]>([]);
  const [previewBlock, setPreviewBlock] = useState(false);
  const puzzlePreviewDialog = useRef<HTMLElement>(null);
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [previewReducedMotion, setPreviewReducedMotion] = useState(false);
  const [previewReplay, setPreviewReplay] = useState(0);
  const [librarySearch, setLibrarySearch] = useState("");
  const [librarySort, setLibrarySort] = useState<"name" | "region">("name");
  const [versionComparison, setVersionComparison] = useState<TideglassStudioComparisonDto | null>(null);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [insertedId, setInsertedId] = useState<string | null>(null);
  const [deletedBlock, setDeletedBlock] = useState<DeletedBlock | null>(null);
  const [publishState, setPublishState] = useState<"idle" | "publishing" | "published" | "failed">("idle");
  const [publishedVersion, setPublishedVersion] = useState<string | null>(null);
  const [publicationReceipt, setPublicationReceipt] = useState<PublicationReceipt | null>(null);
  const [publicationError, setPublicationError] = useState("");
  const [launchGateStatus, setLaunchGateStatus] = useState<string | null>(null);
  const [uploadEntries, setUploadEntries] = useState<UploadEntry[]>([]);
  const [placedAssetId, setPlacedAssetId] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [autosaveKick, setAutosaveKick] = useState(0);
  const saving = useRef<Promise<boolean> | null>(null);
  const draftRevision = useRef(0);
  const autosaveVersionRef = useRef<number | null>(null);
  const publicationStatusHold = useRef(false);
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLElement>(null);
  const publishHost = useRef<SceneHostHandle | null>(null);
  const inspectorReturnFocus = useRef<HTMLElement | null>(null);
  const commandReturnFocus = useRef<HTMLElement | null>(null);
  const inspectorFocusRequested = useRef(false);
  const inspectorTitle = useRef<HTMLInputElement | null>(null);
  const validationIssues = useMemo(() => {
    if (!validation) return [];
    const search = issueSearch.trim().toLocaleLowerCase();
    return [...validation.errors, ...validation.warnings].filter((issue) => {
      const severity = validation.errors.includes(issue) ? "error" : "warning";
      const category = issue.category ?? "STUDIO";
      return (
        (issueSeverity === "ALL" || issueSeverity === severity) &&
        (issueCategory === "ALL" || issueCategory === category) &&
        (!search || `${issue.code} ${issue.message} ${category}`.toLocaleLowerCase().includes(search))
      );
    });
  }, [issueCategory, issueSearch, issueSeverity, validation]);
  const validationCategories = useMemo(
    () =>
      [
        ...new Set(
          [...(validation?.errors ?? []), ...(validation?.warnings ?? [])].map((issue) => issue.category ?? "STUDIO"),
        ),
      ].sort(),
    [validation],
  );
  const filteredValidation = useMemo<DraftValidationResult | null>(() => {
    if (!validation) return null;
    return {
      ...validation,
      errors: validation.errors.filter((issue) => validationIssues.includes(issue)),
      warnings: validation.warnings.filter((issue) => validationIssues.includes(issue)),
    };
  }, [validation, validationIssues]);
  const selectedRule = useMemo(
    () => (selectedRuleCode ? getDrydockRuleDefinition(selectedRuleCode) : undefined),
    [selectedRuleCode],
  );
  const graphNodesById = useMemo(() => new Map(graphSurvey?.nodes.map((node) => [node.id, node]) ?? []), [graphSurvey]);
  const selectionAnchorId = useRef<string | null>(null);
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const load = useCallback(
    async (resetHistory = false) => {
      const response = await fetch(`/api/studio/tales/${taleId}`, { cache: "no-store" });
      const body = (await response.json()) as EditorData & {
        error?: string;
        code?: string;
        tale?: Pick<EditorData["tale"], "id" | "slug" | "title" | "subtitle">;
      };
      if (!response.ok) {
        setUnavailableTale(body.code === "NO_EDITABLE_DRAFT" && body.tale ? body.tale : null);
        setError(body.error ?? "This Chronicle could not be opened. Reload the page and try again.");
        return;
      }
      const nextDraft = { tale: body.tale, chapters: body.draft.chapters, landfall: body.draft.landfall ?? null };
      draftRevision.current = 0;
      autosaveVersionRef.current = body.draft.autosaveVersion;
      setData(body);
      setDraft(nextDraft);
      setDirty(false);
      if (resetHistory) {
        setPast([]);
        setFuture([]);
      }
      setDraftConflict(false);
      setLatestConflictDraft(null);
      conflictRef.current = false;
      setUnavailableTale(null);
      setError("");
      setSaveState(`Saved at ${new Date(body.draft.savedAt).toLocaleTimeString()}`);
    },
    [taleId],
  );
  useEffect(() => {
    if (!authenticated) return;
    queueMicrotask(() => void load());
  }, [authenticated, load]);

  const loadReusableItems = useCallback(async () => {
    if (!data) return;
    setReusableLoading(true);
    setReusableError("");
    try {
      const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, { cache: "no-store" });
      const body = (await response.json()) as {
        items?: ReusableLibraryItem[];
        installedCommunityItems?: InstalledCommunityReusableItem[];
        error?: string;
      };
      if (!response.ok) setReusableError(body.error ?? "Reusable content could not be opened.");
      else {
        setReusableItems(body.items ?? []);
        setInstalledCommunityItems(body.installedCommunityItems ?? []);
      }
    } catch {
      setReusableError("Reusable content could not be opened. Check your connection and try again.");
    } finally {
      setReusableLoading(false);
    }
  }, [data, taleId]);

  async function archiveReusableItem(item: ReusableLibraryItem) {
    if (!data) return;
    const usageDetail = item.usageCount
      ? `This item has ${item.usageCount} recorded ${item.usageCount === 1 ? "use" : "uses"}. Existing Chronicle copies remain unchanged.`
      : "This item has no recorded uses. Existing Chronicle copies remain unchanged.";
    if (
      !(await requestAction({
        title: `Archive “${item.name}”?`,
        detail: usageDetail,
        confirmLabel: "Archive reusable item",
        destructive: true,
      }))
    )
      return;
    setReusableError("");
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ action: "archive", itemId: item.id }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setReusableError(body.error ?? "The reusable item could not be archived.");
    setReusableItems((items) => items.filter((candidate) => candidate.id !== item.id));
  }

  function addReusableParameter() {
    if (!reusableParameterDraft.key || !reusableParameterDraft.label || !reusableParameterDraft.destinationPath) {
      setReusableError("Give the reusable parameter a key, label, and canonical destination field.");
      return;
    }
    if (reusableParameters.some((parameter) => parameter.key === reusableParameterDraft.key)) {
      setReusableError("Reusable parameter keys must be unique within this item.");
      return;
    }
    setReusableError("");
    setReusableParameters((items) => [...items, { ...reusableParameterDraft }]);
    setReusableParameterDraft({ key: "", label: "", type: "TEXT", required: true, helpText: "", destinationPath: "" });
  }

  async function saveSelectedAsPreset(workshop = false) {
    if (!data || !draft || !selected) return;
    if (dirty && !(await save(draft, false))) return;
    setReusableError("");
    const name = `${selected.block.title} preset`;
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({
        action: "create-preset",
        name,
        blockId: selected.block.id,
        parameters: workshop ? [] : reusableParameters,
        ...(workshop ? { tags: ["puzzle-workshop"] } : {}),
      }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setReusableError(body.error ?? "The Passage preset could not be saved.");
    if (!workshop) setLibraryTab("reuse");
    await loadReusableItems();
  }

  async function readWorkshopStarter(itemId: string) {
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content?itemId=${encodeURIComponent(itemId)}`, {
      cache: "no-store",
    });
    const result = (await response.json()) as { envelope?: ReusableContentEnvelope; error?: string };
    const envelope = result.envelope;
    const source = envelope?.blocks[0];
    const composition = compositionDraftSchema.safeParse(source?.configuration);
    if (
      !response.ok ||
      !composition.success ||
      !source ||
      !envelope ||
      envelope.kind !== "PRESET" ||
      envelope.blocks.length !== 1 ||
      source.blockType !== "sequencePuzzle"
    )
      throw new Error(result.error ?? "This starter could not be opened.");
    return { envelope, source, definition: composition.data };
  }

  async function insertWorkshopStarter(itemId: string, chapterIndex: number) {
    if (!data || !draft?.chapters[chapterIndex]) return;
    setReusableLoading(true);
    setReusableError("");
    try {
      const { envelope, source, definition } = await readWorkshopStarter(itemId);
      const id = crypto.randomUUID();
      const next = change((candidate) => {
        candidate.chapters[chapterIndex].blocks.push({
          id,
          blockType: source.blockType,
          title: source.title,
          schemaVersion: source.schemaVersion,
          configuration: { ...definition, moments: [] },
          presentation: clone(source.presentation),
          completion: clone(source.completion),
          isEnabled: true,
          nextBlockId: null,
          connections: [],
        });
      }, "Puzzle starter pending save");
      if (!next) return;
      setSelectedId(id);
      setSelectedIds([id]);
      const saved = await save(next, false, undefined, {
        itemId: envelope.itemId,
        versionId: envelope.versionId,
        sourceKind: "PRESET_APPLIED",
        insertedBlockIds: [id],
        insertedChapterIds: [],
        provenance: {
          ...envelope.attribution,
          sourceItemId: envelope.itemId,
          sourceVersionId: envelope.versionId,
          modified: true,
        },
      });
      if (!saved) setReusableError("The new copy is in your draft. Its Library usage could not be recorded.");
      else await loadReusableItems();
    } catch {
      setReusableError("The starter could not be opened. Try again.");
    } finally {
      setReusableLoading(false);
    }
  }

  async function saveSelectionAsFragment() {
    if (!data || !draft || selectedIds.length < 2) return;
    if (dirty && !(await save(draft, false))) return;
    setReusableError("");
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({
        action: "create-fragment",
        name: `${selectedIds.length} Passage fragment`,
        blockIds: selectedIds,
        parameters: reusableParameters,
      }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setReusableError(body.error ?? "The reusable fragment could not be saved.");
    setLibraryTab("reuse");
    await loadReusableItems();
  }

  async function saveSelectedChapterAsTemplate() {
    if (!data || !draft || !selected) return;
    if (dirty && !(await save(draft, false))) return;
    setReusableError("");
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({
        action: "create-chapter-template",
        name: `${selected.chapter.title} template`,
        chapterId: selected.chapter.id,
        parameters: reusableParameters,
      }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setReusableError(body.error ?? "The Chapter template could not be saved.");
    setLibraryTab("reuse");
    await loadReusableItems();
  }

  async function applyReusablePreset(
    item: ReusableLibraryItem,
    parameterValues: Record<string, string | number | boolean> = {},
    parametersChecked = false,
  ) {
    if (!data || !draft || !selected) return setReusableError("Select a Passage before applying a reusable preset.");
    setReusableError("");
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content?itemId=${encodeURIComponent(item.id)}`, {
      cache: "no-store",
    });
    const definition = (await response.json()) as { envelope?: ReusableContentEnvelope; error?: string };
    if (!response.ok || !definition.envelope)
      return setReusableError(definition.error ?? "The reusable preset could not be opened.");
    if (definition.envelope.kind !== "PRESET" || definition.envelope.blocks.length !== 1)
      return setReusableError("Only a single-Passage preset can be applied in this context.");
    if (definition.envelope.blocks[0].blockType !== selected.block.blockType)
      return setReusableError(
        `This ${definition.envelope.blocks[0].blockType} preset cannot be applied to a ${selected.block.blockType} Passage.`,
      );
    if (!parametersChecked && (definition.envelope.parameters?.length ?? 0)) {
      setReusableParameterPrompt({
        mode: "PRESET",
        item,
        parameters: definition.envelope.parameters,
        values: Object.fromEntries(
          definition.envelope.parameters
            .filter((parameter) => parameter.defaultValue !== undefined)
            .map((parameter) => [parameter.key, parameter.defaultValue!]),
        ),
      });
      return;
    }
    const resolvedResponse = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ action: "resolve-preset", itemId: item.id, parameterValues }),
    });
    const resolved = (await resolvedResponse.json()) as { envelope?: ReusableContentEnvelope; error?: string };
    const source = resolved.envelope?.blocks[0];
    if (!resolvedResponse.ok || !resolved.envelope || !source)
      return setReusableError(resolved.error ?? "The reusable preset could not be resolved.");
    const next = change((candidate) => {
      const target = candidate.chapters
        .flatMap((chapter) => chapter.blocks)
        .find((block) => block.id === selected.block.id);
      if (!target) return;
      target.configuration = structuredClone(source.configuration);
      target.presentation = structuredClone(source.presentation);
      target.completion = structuredClone(source.completion);
      target.schemaVersion = source.schemaVersion;
    }, "Reusable preset pending save");
    if (!next) return;
    const saved = await save(next, false, undefined, {
      itemId: resolved.envelope.itemId,
      versionId: resolved.envelope.versionId,
      sourceKind: "PRESET_APPLIED",
      insertedBlockIds: [selected.block.id],
      insertedChapterIds: [],
      provenance: {
        ...resolved.envelope.attribution,
        sourceItemId: resolved.envelope.itemId,
        sourceVersionId: resolved.envelope.versionId,
        modified: true,
      },
    });
    if (!saved) return;
    setReusableItems((items) =>
      items.map((candidate) =>
        candidate.id === item.id ? { ...candidate, usageCount: candidate.usageCount + 1 } : candidate,
      ),
    );
  }

  async function insertReusableFragment(
    item: ReusableLibraryItem,
    parameterValues: Record<string, string | number | boolean> = {},
    parametersChecked = false,
  ) {
    if (!data || !draft) return;
    if (item.kind === "FRAGMENT" && !selected)
      return setReusableError("Select a destination Passage before inserting a reusable fragment.");
    setReusableError("");
    if (!parametersChecked) {
      const definitionResponse = await fetch(
        `/api/studio/tales/${taleId}/reusable-content?itemId=${encodeURIComponent(item.id)}`,
        { cache: "no-store" },
      );
      const definition = (await definitionResponse.json()) as { envelope?: ReusableContentEnvelope; error?: string };
      if (!definitionResponse.ok || !definition.envelope)
        return setReusableError(definition.error ?? "The reusable item could not be opened.");
      if (definition.envelope.parameters.length) {
        setReusableParameterPrompt({
          mode: "INSERT",
          item,
          parameters: definition.envelope.parameters,
          values: Object.fromEntries(
            definition.envelope.parameters
              .filter((parameter) => parameter.defaultValue !== undefined)
              .map((parameter) => [parameter.key, parameter.defaultValue!]),
          ),
        });
        return;
      }
    }
    const response = await fetch(`/api/studio/tales/${taleId}/reusable-content`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({
        action: "plan-insert",
        itemId: item.id,
        operationId: crypto.randomUUID(),
        targetChapterId: selected?.chapter.id,
        targetBlockId: item.kind === "FRAGMENT" ? selected?.block.id : undefined,
        draft,
        parameterValues,
      }),
    });
    const plan = (await response.json()) as InsertionPlan & { error?: string };
    if (!response.ok) return setReusableError(plan.error ?? "The reusable fragment could not be planned.");
    const preview = [
      `${Object.keys(plan.remap.blocks).length} Passage${Object.keys(plan.remap.blocks).length === 1 ? "" : "es"} will be copied${item.kind === "FRAGMENT" ? " and connected from the selected Passage" : ""}.`,
      `${Object.keys(plan.remap.chapters).length} Chapter${Object.keys(plan.remap.chapters).length === 1 ? "" : "s"} will be added.`,
      plan.warnings.length ? plan.warnings.join(" ") : "No unresolved external ports were reported.",
    ].join(" ");
    if (
      !(await requestAction({
        title: `Insert “${item.name}”?`,
        detail: preview,
        confirmLabel: "Insert reusable content",
      }))
    )
      return;
    const next = change((candidate) => {
      const replacement = new Map(plan.chapters.map((chapter) => [chapter.id, chapter]));
      candidate.chapters = candidate.chapters.map((chapter) => replacement.get(chapter.id) ?? chapter);
      for (const chapter of plan.chapters)
        if (!candidate.chapters.some((existing) => existing.id === chapter.id)) candidate.chapters.push(chapter);
    }, "Reusable fragment pending save");
    if (!next) return;
    const saved = await save(next, false, undefined, {
      itemId: plan.sourceItemId,
      versionId: plan.sourceVersionId,
      sourceKind: "FRAGMENT_INSERTED",
      insertedBlockIds: Object.values(plan.remap.blocks),
      insertedChapterIds: Object.values(plan.remap.chapters),
      provenance: {
        ...plan.attribution,
        sourceItemId: plan.sourceItemId,
        sourceVersionId: plan.sourceVersionId,
        modified: true,
      },
    });
    if (!saved) return;
    if (plan.warnings.length) setReusableError(plan.warnings.join(" "));
    setReusableItems((items) =>
      items.map((candidate) =>
        candidate.id === item.id ? { ...candidate, usageCount: candidate.usageCount + 1 } : candidate,
      ),
    );
  }

  useEffect(() => {
    if (!selectedId || !inspectorFocusRequested.current) return;
    inspectorFocusRequested.current = false;
    const frame = requestAnimationFrame(() => inspectorTitle.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || !validationFocusField) return;
    let focusFrame: number | undefined;
    const frame = requestAnimationFrame(() => {
      // The inspector section remounts to open the issue's section. Defer one
      // paint beyond selection so its contract field exists before focus.
      focusFrame = requestAnimationFrame(() => {
        const paths = new Set([
          validationFocusField,
          validationFocusField.startsWith("configuration.")
            ? validationFocusField.slice("configuration.".length)
            : `configuration.${validationFocusField}`,
        ]);
        const field = [...document.querySelectorAll<HTMLElement>("[data-inspector-field]")].find((element) =>
          paths.has(element.dataset.inspectorField ?? ""),
        );
        const target = field?.querySelector<HTMLElement>("input, select, textarea, button");
        target?.focus({ preventScroll: true });
        setValidationFocusField(null);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (focusFrame !== undefined) cancelAnimationFrame(focusFrame);
    };
  }, [selectedId, validationFocusField]);

  useEffect(() => {
    if (!insertedId) return;
    const frame = requestAnimationFrame(() => {
      const destination = document.querySelector<HTMLElement>(`[data-block-id="${insertedId}"]`);
      destination?.scrollIntoView({ block: "nearest" });
      destination?.focus({ preventScroll: true });
      setInsertedId(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [insertedId]);

  const save = useCallback(
    async (
      state: DraftState,
      quiet = true,
      revision = draftRevision.current,
      reusableUsage?: StudioDraftInput["reusableUsage"],
    ) => {
      if (!data) return false;
      if (conflictRef.current) return false;
      if (saving.current) return saving.current;
      const savePromise = (async () => {
        setSaveState("Saving...");
        if (!quiet) setError("");
        try {
          const response = await fetch(`/api/studio/tales/${taleId}/draft`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
            body: JSON.stringify({
              autosaveVersion: autosaveVersionRef.current ?? data.draft.autosaveVersion,
              tale: state.tale,
              chapters: state.chapters,
              landfall: state.landfall,
              reusableUsage,
            }),
          });
          const body = (await response.json()) as {
            autosaveVersion?: number;
            savedAt?: string;
            error?: string;
            code?: string;
          };
          if (!response.ok) {
            if (body.code === "DRAFT_CONFLICT") {
              conflictRef.current = true;
              setDraftConflict(true);
              void fetch(`/api/studio/tales/${taleId}`, { cache: "no-store" })
                .then(async (latest) => {
                  if (latest.ok) setLatestConflictDraft((await latest.json()) as EditorData);
                })
                .catch(() => {
                  /* Local edits stay intact when comparison is unavailable. */
                });
            }
            setSaveState(body.code === "DRAFT_CONFLICT" ? "Conflict - unsaved changes preserved" : "Save failed");
            setError(body.error ?? "This Chronicle could not be saved. Your changes remain in this browser.");
            return false;
          }
          const nextAutosaveVersion =
            body.autosaveVersion ?? (autosaveVersionRef.current ?? data.draft.autosaveVersion) + 1;
          autosaveVersionRef.current = nextAutosaveVersion;
          setData((current) =>
            current
              ? {
                  ...current,
                  tale: state.tale,
                  draft: {
                    ...current.draft,
                    landfall: state.landfall,
                    autosaveVersion: nextAutosaveVersion,
                    savedAt: body.savedAt ?? new Date().toISOString(),
                    validationState: "STALE",
                  },
                }
              : current,
          );
          if (publicationStatusHold.current) {
            setDirty(false);
          } else if (draftRevision.current > revision) {
            setDirty(true);
            setSaveState("Unsaved changes");
            setAutosaveKick((value) => value + 1);
          } else {
            setDirty(false);
            setSaveState(`Saved at ${new Date(body.savedAt ?? Date.now()).toLocaleTimeString()}`);
          }
          return true;
        } catch {
          setSaveState("Save failed");
          setError("This Chronicle could not be saved. Your changes remain in this browser.");
          return false;
        } finally {
          saving.current = null;
        }
      })();
      saving.current = savePromise;
      return savePromise;
    },
    [data, taleId],
  );
  useEffect(() => {
    if (!draft || !dirty || draftConflict) return;
    const revision = draftRevision.current;
    const timer = setTimeout(() => void save(draft, true, revision), 1100);
    return () => clearTimeout(timer);
  }, [autosaveKick, draft, dirty, draftConflict, save]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [dirty]);

  function change(mutator: (next: DraftState) => void, pendingSaveState = "Unsaved changes") {
    if (!draft) return undefined;
    publicationStatusHold.current = false;
    const next = clone(draft);
    mutator(next);
    draftRevision.current += 1;
    setPast((items) => [...items.slice(-24), draft]);
    setFuture([]);
    setDraft(next);
    setDirty(true);
    setSaveState(pendingSaveState);
    setValidation(null);
    setValidationPanelOpen(false);
    return next;
  }
  function undo() {
    if (!draft || !past.length) return;
    const previous = past.at(-1)!;
    draftRevision.current += 1;
    setPast(past.slice(0, -1));
    setFuture([draft, ...future]);
    setDraft(previous);
    setDirty(true);
    setSaveState("Undo pending save");
  }
  function redo() {
    if (!draft || !future.length) return;
    const next = future[0];
    draftRevision.current += 1;
    setFuture(future.slice(1));
    setPast([...past, draft]);
    setDraft(next);
    setDirty(true);
    setSaveState("Redo pending save");
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLocaleLowerCase() !== "k") return;
      event.preventDefault();
      openCommandPalette();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const selected = useMemo(
    () =>
      draft?.chapters
        .flatMap((chapter) => chapter.blocks.map((block) => ({ chapter, block })))
        .find((item) => item.block.id === selectedId) ?? null,
    [draft, selectedId],
  );
  const puzzlePreviewOpen = previewBlock && selected?.block.blockType === "sequencePuzzle";
  useLayoutEffect(() => {
    if (!puzzlePreviewOpen) return;
    const dialog = puzzlePreviewDialog.current;
    const opener = document.activeElement;
    dialog?.querySelector("button")?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [puzzlePreviewOpen]);
  const selectedDefinition = data?.registry.find((item) => item.type === selected?.block.blockType);
  const reusableParameterDestinations = useMemo(() => {
    if (!selected) return [];
    const source = selected.block;
    return (["configuration", "presentation", "completion"] as const).flatMap((section) =>
      Object.keys(source[section]).map((field) => ({
        label: `${section} · ${field}`,
        value: `blocks.${source.id}.${section}.${field}`,
      })),
    );
  }, [selected]);
  const rankedReusableItems = useMemo(() => {
    const search = reusableSearch.trim().toLocaleLowerCase();
    const score = (item: ReusableLibraryItem) => {
      if (item.kind === "PRESET") return selected ? 3 : 0;
      if (item.kind === "FRAGMENT") return selected ? 2 : 0;
      return 1;
    };
    return reusableItems
      .filter((item) => reusableKindFilter === "ALL" || item.kind === reusableKindFilter)
      .filter(
        (item) =>
          !search ||
          `${item.name} ${item.description} ${item.tags.join(" ")} ${item.kind}`.toLocaleLowerCase().includes(search),
      )
      .sort(
        (left, right) =>
          score(right) - score(left) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
      );
  }, [reusableItems, reusableKindFilter, reusableSearch, selected]);
  const studioCommands = useMemo<StudioCommand[]>(
    () => [
      {
        id: "studio.undo",
        label: "Undo last edit",
        shortcut: "Ctrl Z",
        disabled: !past.length,
        run: undo,
      },
      {
        id: "studio.redo",
        label: "Redo last edit",
        shortcut: "Ctrl Shift Z",
        disabled: !future.length,
        run: redo,
      },
      {
        id: "studio.preview-chronicle",
        label: "Preview Chronicle",
        description: "Open the current draft preview without changing runtime truth.",
        run: () => void preview(),
      },
      {
        id: "studio.preview-passage",
        label: "Preview selected Passage",
        disabled: !selected,
        run: () => setPreviewBlock(true),
      },
      {
        id: "studio.validate",
        label: "Validate Chronicle",
        description: "Request the authoritative Chronicle validation result.",
        run: () => void validate(),
      },
      {
        id: "studio.publish",
        label: "Review and publish Chronicle",
        description: "Open the source-bound release review before creating an immutable Version.",
        disabled: publishState === "publishing",
        run: () => openPublishingReview(),
      },
      {
        id: "studio.focus-library",
        label: "Focus Passage library",
        run: () => document.getElementById("studio-library")?.focus(),
      },
      {
        id: "studio.focus-canvas",
        label: "Focus Chronicle canvas",
        run: () => document.getElementById("studio-canvas")?.focus(),
      },
      {
        id: "studio.focus-inspector",
        label: "Open selected Passage inspector",
        disabled: !selected,
        run: () => selected && openInspector(selected.block.id),
      },
      ...((data?.registry ?? []).slice(0, 8).map((item) => ({
        id: `studio.insert.${item.type}`,
        label: `Insert ${item.displayName}`,
        description: "Insert an existing canonical Passage type into the first chapter.",
        disabled: !draft?.chapters.length,
        run: () => addBlock(item.type, 0),
      })) as StudioCommand[]),
    ],
    [data?.registry, draft?.chapters.length, future.length, past.length, publishState, selected],
  );
  const saveVisualState =
    saveState.includes("failed") || saveState.includes("Conflict")
      ? "failed"
      : saveState.includes("Saving") || saveState.includes("Unsaved") || saveState.includes("pending")
        ? "pending"
        : "saved";
  const validationStatus =
    saveState === "Validating..."
      ? { state: "checking" as const, label: "Checking", detail: "The authoritative Chronicle validation is running." }
      : dirty
        ? { state: "stale" as const, label: "Refresh needed", detail: "This draft changed after its last validation." }
        : validation?.errors.length
          ? {
              state: "blocking" as const,
              label: `${validation.errors.length} blocking`,
              detail: "Blocking findings must be resolved before publishing.",
            }
          : validation?.warnings.length
            ? {
                state: "attention" as const,
                label: `${validation.warnings.length} to review`,
                detail: "These findings do not block publication, but still need review.",
              }
            : validation?.valid
              ? { state: "ready" as const, label: "Ready", detail: "The current draft passed its latest validation." }
              : {
                  state: "stale" as const,
                  label: "Not checked",
                  detail: "Run validation before publishing this Chronicle.",
                };
  const activeDragLabel = activeDragId?.startsWith("library:")
    ? data?.registry.find((item) => item.type === activeDragId.slice("library:".length))?.displayName
    : draft?.chapters.flatMap((chapter) => chapter.blocks).find((block) => block.id === activeDragId)?.title;
  const referencedIds = useMemo(() => {
    const ids = new Set<string>();
    if (!draft) return ids;
    const assetIds = new Set(data?.assets.map((asset) => asset.id) ?? []);
    const visit = (value: unknown) => {
      if (typeof value === "string" && assetIds.has(value)) ids.add(value);
      else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") Object.values(value).forEach(visit);
    };
    visit(draft.tale.coverAssetId);
    draft.chapters.forEach((chapter) => {
      visit(chapter.coverAssetId);
      chapter.blocks.forEach((block) => visit(block.configuration));
    });
    return ids;
  }, [data, draft]);
  const assetContexts = useMemo(() => {
    const contexts = new Map<string, Set<string>>();
    const add = (id: string | null | undefined, context: string) => {
      if (!id) return;
      const values = contexts.get(id) ?? new Set<string>();
      values.add(context);
      contexts.set(id, values);
    };
    add(draft?.tale.coverAssetId, "TALE");
    draft?.chapters.forEach((chapter) => {
      add(chapter.coverAssetId, "CHAPTER");
      const visit = (value: unknown) => {
        if (typeof value === "string" && data?.assets.some((asset) => asset.id === value)) add(value, "CHAPTER");
        else if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === "object") Object.values(value).forEach(visit);
      };
      chapter.blocks.forEach((block) => visit(block.configuration));
    });
    data?.locations.forEach((item) => {
      add(item.mapAssetId, "LOCATION");
      add(item.displayAssetId, "LOCATION");
    });
    data?.artifacts.forEach((item) => {
      add(item.artworkAssetId, "ARTIFACT");
      add(item.revealVideoAssetId, "ARTIFACT");
      add(item.modelAssetId, "ARTIFACT");
    });
    return contexts;
  }, [data, draft]);
  const recentAssetIds = useMemo(() => new Set(data?.assets.slice(0, 12).map((asset) => asset.id) ?? []), [data]);
  const filteredAssets = useMemo(() => {
    const query = assetSearch.toLocaleLowerCase();
    return (
      data?.assets
        .filter((asset) =>
          `${asset.displayName} ${asset.description ?? ""} ${asset.tags.join(" ")} ${asset.roles.join(" ")}`
            .toLocaleLowerCase()
            .includes(query),
        )
        .filter((asset) => assetMedia === "ALL" || asset.mediaType === assetMedia)
        .filter((asset) => assetRole === "ALL" || asset.roles.includes(assetRole))
        .filter((asset) => assetTag === "ALL" || asset.tags.includes(assetTag))
        .filter(
          (asset) =>
            assetCollection === "ALL" || asset.collectionItems.some((item) => item.collectionId === assetCollection),
        )
        .filter(
          (asset) =>
            assetUsage === "ALL" ||
            (assetUsage === "USED"
              ? referencedIds.has(asset.id)
              : assetUsage === "UNUSED"
                ? !referencedIds.has(asset.id)
                : recentAssetIds.has(asset.id)),
        )
        .filter((asset) => assetContext === "ALL" || assetContexts.get(asset.id)?.has(assetContext))
        .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()) ?? []
    );
  }, [
    assetCollection,
    assetContext,
    assetContexts,
    assetMedia,
    assetRole,
    assetSearch,
    assetTag,
    assetUsage,
    data,
    recentAssetIds,
    referencedIds,
  ]);
  const filteredRegistry = useMemo(() => {
    const query = blockSearch.toLocaleLowerCase();
    return (
      data?.registry.filter((item) =>
        `${item.displayName} ${item.description} ${item.category}`.toLocaleLowerCase().includes(query),
      ) ?? []
    );
  }, [blockSearch, data]);
  const filteredLocations = useMemo(
    () =>
      (data?.locations ?? [])
        .filter((item) =>
          `${item.name} ${item.region ?? ""} ${item.playerFacingDescription ?? ""}`
            .toLocaleLowerCase()
            .includes(librarySearch.toLocaleLowerCase()),
        )
        .sort((left, right) =>
          librarySort === "region"
            ? (left.region ?? "").localeCompare(right.region ?? "") || left.name.localeCompare(right.name)
            : left.name.localeCompare(right.name),
        ),
    [data, librarySearch, librarySort],
  );
  const filteredArtifacts = useMemo(
    () =>
      (data?.artifacts ?? [])
        .filter((item) =>
          `${item.name} ${item.shortDescription ?? ""} ${item.loreDescription ?? ""}`
            .toLocaleLowerCase()
            .includes(librarySearch.toLocaleLowerCase()),
        )
        .sort((left, right) => left.name.localeCompare(right.name)),
    [data, librarySearch],
  );

  const recordUsageCount = (id: string) =>
    draft?.chapters.reduce(
      (count, chapter) =>
        count + chapter.blocks.filter((block) => JSON.stringify(block.configuration).includes(`"${id}"`)).length,
      0,
    ) ?? 0;

  function addBlock(
    type: string,
    chapterIndex: number,
    blockIndex?: number,
    puzzle?: { starter: WorkshopStarter; title: string },
  ) {
    const definition = data?.registry.find((item) => item.type === type);
    if (!definition) return;
    const id = crypto.randomUUID();
    change((next) => {
      const configuration: JsonObject =
        type === "sequencePuzzle" && puzzle && puzzle.starter !== "legacy"
          ? createPuzzleComposition(puzzle.starter)
          : clone(definition.defaultConfiguration);
      if (type === "sequencePuzzle" && puzzle?.starter === "legacy") {
        Object.assign(configuration, {
          prompt: "",
          tiles: [
            { id: "tile-1", label: "" },
            { id: "tile-2", label: "" },
          ],
          solutions: [
            { sequence: [], outcome: "SUCCESS" },
            { sequence: [], outcome: "CHOICE" },
          ],
          fallbackLabel: "",
        });
      }
      if (type === "setVariable") configuration.variableId = `var-${id}`;
      next.chapters[chapterIndex].blocks.splice(blockIndex ?? next.chapters[chapterIndex].blocks.length, 0, {
        id,
        blockType: type,
        title: puzzle?.title ?? definition.defaultTitle,
        configuration,
        presentation: clone(definition.defaultPresentation ?? {}),
        completion: clone(definition.defaultCompletion ?? {}),
        creatorNotes: "",
        isEnabled: true,
        schemaVersion: definition.schemaVersion,
      });
    });
    setSelectedId(id);
    setSelectedIds([id]);
    setInsertedId(id);
  }
  function duplicateWorkshopPuzzle() {
    if (!selected) return;
    const id = crypto.randomUUID();
    const source = selected.block;
    change((candidate) => {
      const chapter = candidate.chapters.find(({ id }) => id === selected.chapter.id);
      if (!chapter) return;
      const index = chapter.blocks.findIndex((block) => block.id === source.id);
      chapter.blocks.splice(index + 1, 0, { ...clone(source), id, title: `${source.title.slice(0, 114)} copy` });
    }, "Puzzle copy pending save");
    setSelectedId(id);
    setSelectedIds([id]);
  }

  function openInspector(id: string, origin?: HTMLElement | null) {
    if (origin) inspectorReturnFocus.current = origin;
    inspectorFocusRequested.current = true;
    setSelectedId(id);
    setSelectedIds([id]);
    selectionAnchorId.current = id;
  }
  function selectBlock(id: string, origin: HTMLElement, additive = false, range = false) {
    if (range && draft && selectionAnchorId.current) {
      const blocks = draft.chapters.flatMap((chapter) => chapter.blocks);
      const start = blocks.findIndex((block) => block.id === selectionAnchorId.current);
      const end = blocks.findIndex((block) => block.id === id);
      if (start >= 0 && end >= 0) {
        inspectorReturnFocus.current = origin;
        inspectorFocusRequested.current = false;
        setSelectedId(id);
        setSelectedIds(blocks.slice(Math.min(start, end), Math.max(start, end) + 1).map((block) => block.id));
        return;
      }
    }
    if (!additive) {
      openInspector(id, origin);
      return;
    }
    inspectorReturnFocus.current = origin;
    inspectorFocusRequested.current = false;
    setSelectedId(id);
    setSelectedIds((items) => (items.includes(id) ? items.filter((item) => item !== id) : [...items, id]));
    selectionAnchorId.current = id;
  }
  function closeInspector() {
    setSelectedId(null);
    setSelectedIds([]);
    const frame = requestAnimationFrame(() => inspectorReturnFocus.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }
  function openCommandPalette() {
    const activeElement = document.activeElement;
    commandReturnFocus.current = activeElement instanceof HTMLElement ? activeElement : null;
    setCommandPaletteOpen(true);
  }
  function closeCommandPalette() {
    setCommandPaletteOpen(false);
    const frame = requestAnimationFrame(() => commandReturnFocus.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }
  function panCanvas(direction: "up" | "down") {
    canvas.current?.scrollBy({ top: direction === "up" ? -280 : 280, behavior: "smooth" });
  }
  function fitCanvas() {
    setCanvasZoom(1);
    canvas.current?.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  }
  function focusBlock(id: string, origin?: HTMLElement | null) {
    if (origin) inspectorReturnFocus.current = origin;
    inspectorFocusRequested.current = false;
    const chapter = draft?.chapters.find((item) => item.blocks.some((block) => block.id === id));
    if (chapter) setCollapsedChapters((items) => items.filter((chapterId) => chapterId !== chapter.id));
    setSelectedId(id);
    setSelectedIds([id]);
    requestAnimationFrame(() => {
      const destination = document.querySelector<HTMLElement>(`[data-block-id="${id}"]`);
      destination?.scrollIntoView({ block: "center" });
      destination?.focus({ preventScroll: true });
    });
  }

  function focusValidationIssue(issue: ValidationIssue, origin: HTMLElement) {
    if (issue.spatialStudioHref?.startsWith("/studio/parallax?")) {
      window.location.assign(issue.spatialStudioHref);
      return;
    }
    setValidationPanelOpen(true);
    setSelectedRuleCode(issue.code);
    setSelectedRepairBlockId(issue.code === "DRYDOCK_LEGACY_NEXT_TARGET_CONFLICT" ? (issue.blockId ?? null) : null);
    if (!issue.blockId) return;
    setValidationFocusField(issue.field ?? null);
    focusBlock(issue.blockId, origin);
  }
  function moveBlock(blockId: string, chapterIndex: number, blockIndex: number) {
    change((next) => {
      let found: Block | undefined;
      for (const chapter of next.chapters) {
        const index = chapter.blocks.findIndex((block) => block.id === blockId);
        if (index >= 0) found = chapter.blocks.splice(index, 1)[0];
      }
      if (found)
        next.chapters[chapterIndex].blocks.splice(
          Math.min(blockIndex, next.chapters[chapterIndex].blocks.length),
          0,
          found,
        );
    });
  }
  function moveSelectionToNextChapter() {
    if (!draft || selectedIds.length < 2) return;
    const selectedSet = new Set(selectedIds);
    const sourceIndex = Math.max(
      ...draft.chapters.map((chapter, index) =>
        chapter.blocks.some((block) => selectedSet.has(block.id)) ? index : -1,
      ),
    );
    const destinationIndex = Math.min(sourceIndex + 1, draft.chapters.length - 1);
    if (sourceIndex < 0 || destinationIndex === sourceIndex) return;
    change((next) => {
      const selectedBlocks = next.chapters.flatMap((chapter) =>
        chapter.blocks.filter((block) => selectedSet.has(block.id)),
      );
      next.chapters.forEach((chapter) => {
        chapter.blocks = chapter.blocks.filter((block) => !selectedSet.has(block.id));
      });
      next.chapters[destinationIndex].blocks.push(...selectedBlocks);
    });
  }
  function drop(event: React.DragEvent, chapterIndex: number, blockIndex: number) {
    event.preventDefault();
    try {
      const payload = JSON.parse(event.dataTransfer.getData("application/x-chronicle")) as {
        kind: string;
        type?: string;
        id?: string;
      };
      if (payload.kind === "library" && payload.type) addBlock(payload.type, chapterIndex, blockIndex);
      if (payload.kind === "block" && payload.id) moveBlock(payload.id, chapterIndex, blockIndex);
    } catch {}
  }
  function dndStart(event: DragStartEvent) {
    const id = String(event.active.id);
    setActiveDragId(id);
    setDragAnnouncement(`Picked up ${id.startsWith("library:") ? "a new Passage" : "a Passage"}.`);
  }
  function dndCancel() {
    setActiveDragId(null);
    setDragAnnouncement("Move cancelled. The Passage order is unchanged.");
  }
  function dndEnd(event: DragEndEvent) {
    setActiveDragId(null);
    if (!event.over || !draft) {
      setDragAnnouncement("Move cancelled. The Passage order is unchanged.");
      return;
    }
    const activeId = String(event.active.id);
    const overId = String(event.over.id);
    if (activeId === overId) {
      setDragAnnouncement("Passage returned to its original position.");
      return;
    }
    let chapterIndex = -1;
    let blockIndex = -1;
    if (overId.startsWith("drop:")) {
      const [, chapter, block] = overId.split(":");
      chapterIndex = Number(chapter);
      blockIndex = Number(block);
    } else {
      chapterIndex = draft.chapters.findIndex((chapter) => chapter.blocks.some((block) => block.id === overId));
      blockIndex = draft.chapters[chapterIndex]?.blocks.findIndex((block) => block.id === overId) ?? -1;
    }
    if (chapterIndex < 0 || blockIndex < 0) {
      setDragAnnouncement("Move cancelled. A valid destination was not available.");
      return;
    }
    if (activeId.startsWith("library:")) addBlock(activeId.slice("library:".length), chapterIndex, blockIndex);
    else moveBlock(activeId, chapterIndex, blockIndex);
    setDragAnnouncement(`Placed the Passage in Chapter ${chapterIndex + 1}, position ${blockIndex + 1}.`);
  }
  function updateSelected(mutator: (block: Block) => void) {
    if (!selectedId) return;
    change((next) => {
      const block = next.chapters.flatMap((chapter) => chapter.blocks).find((candidate) => candidate.id === selectedId);
      if (block) mutator(block);
    });
  }

  async function deleteSelectedAuthoritatively() {
    if (!selected || !draft) return;
    if (
      !(await requestAction({
        title: `Delete “${selected.block.title}”?`,
        detail:
          "The Passage will remain visible if authoritative saving fails. A successful deletion can be undone from the editor notice.",
        confirmLabel: "Delete Passage",
        destructive: true,
      }))
    )
      return;
    const next = clone(draft);
    const chapter = next.chapters.find((item) => item.id === selected.chapter.id);
    const index = chapter?.blocks.findIndex((block) => block.id === selected.block.id) ?? -1;
    if (!chapter || index < 0) return;
    const [removed] = chapter.blocks.splice(index, 1);
    setSaveState("Saving Passage deletion...");
    if (!(await save(next, false))) return;
    setPast((items) => [...items.slice(-24), draft]);
    setFuture([]);
    draftRevision.current += 1;
    setDraft(next);
    setDirty(false);
    setDeletedBlock({ chapterId: chapter.id, index, block: removed });
    setSaveState(`Deleted ${removed.title}. Undo is available.`);
    closeInspector();
  }

  async function restoreDeletedBlock() {
    if (!deletedBlock || !draft) return;
    const next = clone(draft);
    const chapter = next.chapters.find((item) => item.id === deletedBlock.chapterId);
    if (!chapter) return;
    chapter.blocks.splice(Math.min(deletedBlock.index, chapter.blocks.length), 0, clone(deletedBlock.block));
    setSaveState("Restoring deleted Passage...");
    if (!(await save(next, false))) return;
    setPast((items) => [...items.slice(-24), draft]);
    setFuture([]);
    draftRevision.current += 1;
    setDraft(next);
    setDirty(false);
    setSelectedId(deletedBlock.block.id);
    setInsertedId(deletedBlock.block.id);
    setDeletedBlock(null);
    setSaveState(`Restored ${deletedBlock.block.title}`);
  }

  async function validate() {
    if (!draft || !data) return;
    if (dirty && !(await save(draft, false))) return;
    setSaveState("Validating...");
    const response = await fetch(`/api/studio/tales/${taleId}/validate`, {
      method: "POST",
      headers: { "x-csrf-token": data.csrfToken },
    });
    const body = (await response.json()) as typeof validation & { error?: string };
    if (!response.ok || !body) {
      setError(body?.error ?? "Validation could not be completed. Try again.");
      return;
    }
    setSelectedRepairBlockId(null);
    setValidation(body);
    setValidationPanelOpen(true);
    setSaveState(body.valid ? "Draft validation passed" : "Draft validation failed");
  }
  async function previewAndApplySafeRepair(blockId: string) {
    if (!draft || !data) return;
    if (dirty && !(await save(draft, false))) return;
    const sourceRevision = autosaveVersionRef.current ?? data.draft.autosaveVersion;
    setSaveState("Loading safe repair preview...");
    try {
      const response = await fetch(
        `/api/studio/tales/${taleId}/repairs/${encodeURIComponent(blockId)}?autosaveVersion=${sourceRevision}`,
        { cache: "no-store" },
      );
      const body = (await response.json()) as {
        sourceRevision?: number;
        preview?: DrydockRepairPreview;
        error?: string;
      };
      if (!response.ok || !body.preview || body.sourceRevision !== sourceRevision || body.preview.blockId !== blockId) {
        setSaveState("Safe repair unavailable");
        setError(body.error ?? "A current safe repair preview could not be loaded.");
        return;
      }
      const preview = body.preview;
      const confirmed = await requestAction({
        title: "Apply safe target-mirror repair?",
        detail: `${preview.description} It will resolve ${preview.expectedIssueChanges.resolved.join(", ")} without changing canonical Passage connections.`,
        confirmLabel: "Apply safe repair",
      });
      if (!confirmed) {
        setSaveState("Safe repair preview dismissed");
        return;
      }
      if ((autosaveVersionRef.current ?? data.draft.autosaveVersion) !== sourceRevision) {
        setSaveState("Safe repair preview is stale");
        setError("The Chronicle changed while the repair preview was open. Preview it again from the current draft.");
        return;
      }
      change((next) => {
        const target = next.chapters.flatMap((chapter) => chapter.blocks).find((block) => block.id === blockId);
        if (!target) throw new Error("The repaired Passage is no longer present in this draft.");
        target.configuration = clone(preview.after.configuration);
        target.nextBlockId = preview.after.nextBlockId;
      }, "Safe repair queued for autosave; Undo is available.");
      setSelectedRepairBlockId(null);
    } catch (cause) {
      setSaveState("Safe repair unavailable");
      setError(cause instanceof Error ? cause.message : "A current safe repair preview could not be loaded.");
    }
  }
  async function loadGraphSurvey() {
    setSurveyLoading("graph");
    const response = await fetch(`/api/studio/tales/${taleId}/graph-survey`, { cache: "no-store" });
    const body = (await response.json()) as { survey?: DrydockGraphSurvey; error?: string };
    setSurveyLoading("");
    if (!response.ok || !body.survey) {
      setError(body.error ?? "The static graph survey could not be loaded.");
      return;
    }
    setGraphSurvey(body.survey);
  }
  async function loadVariableExplorer() {
    setSurveyLoading("variables");
    const response = await fetch(`/api/studio/tales/${taleId}/variable-explorer`, { cache: "no-store" });
    const body = (await response.json()) as { explorer?: StudioVariableExplorer; error?: string };
    setSurveyLoading("");
    if (!response.ok || !body.explorer) {
      setError(body.error ?? "The variable explorer could not be loaded.");
      return;
    }
    setVariableExplorer(body.explorer);
  }
  async function renameVariable(variableId: string, nextName: string): Promise<boolean> {
    if (!draft || !variableExplorer) return false;
    const variable = variableExplorer.variables.find((candidate) => candidate.id === variableId);
    if (!variable) {
      setError("Reload declared variables before renaming this variable.");
      return false;
    }
    const references = [...variable.readers, ...variable.writers];
    const affectedBlocks = new Set(references.map((reference) => reference.blockId).filter(Boolean));
    const expressionCount = variable.readers.filter((reference) => reference.kind === "EXPRESSION").length;
    const confirmed = await requestAction({
      title: `Rename ${variable.name}?`,
      detail: `Drydock will keep stable ID ${variable.id} and update ${references.length} governed reference${references.length === 1 ? "" : "s"} across ${affectedBlocks.size} Passage${affectedBlocks.size === 1 ? "" : "s"}${expressionCount ? `, including ${expressionCount} expression${expressionCount === 1 ? "" : "s"}` : ""}. Authored prose is not searched or changed.`,
      confirmLabel: "Rename variable",
    });
    if (!confirmed) return false;
    try {
      const declarations = variableExplorer.variables.map(
        (candidate) =>
          ({
            id: candidate.id,
            name: candidate.name,
            type: candidate.type,
            scope: candidate.scope,
            ...(candidate.defaultValue === undefined ? {} : { defaultValue: candidate.defaultValue }),
            ...(candidate.description ? { description: candidate.description } : {}),
            allowedOperations: candidate.allowedOperations,
            privacy: candidate.privacy,
          }) as Omit<DrydockVariableDeclaration, "schemaVersion">,
      );
      change((next) => {
        next.chapters = renameStudioDraftVariable({
          chapters: next.chapters,
          declarations,
          variableId,
          nextName,
        });
      }, "Variable rename queued for autosave; Undo is available.");
      setVariableExplorer((current) =>
        current
          ? {
              ...current,
              variables: current.variables.map((candidate) =>
                candidate.id === variableId ? { ...candidate, name: nextName } : candidate,
              ),
            }
          : current,
      );
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Drydock could not rename this variable.");
      return false;
    }
  }
  async function previewAndApplyMigration(blockId: string) {
    if (!data || !draft) return;
    try {
      const response = await fetch(
        `/api/studio/tales/${taleId}/migrations/${blockId}?autosaveVersion=${autosaveVersionRef.current ?? data.draft.autosaveVersion}`,
        { cache: "no-store" },
      );
      const body = (await response.json()) as {
        sourceRevision?: number;
        preview?: DrydockMigrationPreview;
        error?: string;
      };
      if (!response.ok || !body.preview || body.sourceRevision === undefined) {
        setError(body.error ?? "A current Drydock migration preview could not be loaded.");
        return;
      }
      const preview = body.preview;
      const warnings = preview.warnings.length ? ` Warnings: ${preview.warnings.join(" ")}` : "";
      const confirmed = await requestAction({
        title: `Apply Drydock migration v${preview.sourceVersion} → v${preview.targetVersion}?`,
        detail: `Drydock will update ${preview.affectedFields.length} structural field${preview.affectedFields.length === 1 ? "" : "s"}: ${preview.affectedFields.join(", ") || "schema metadata"}. Data loss: ${preview.dataLoss.join(", ") || "not reported"}. Canonical output: ${preview.canonicalOutputChanges.join(", ") || "not reported"}.${warnings}`,
        confirmLabel: "Apply migration",
      });
      if (!confirmed) {
        setSaveState("Migration preview dismissed");
        return;
      }
      if ((autosaveVersionRef.current ?? data.draft.autosaveVersion) !== body.sourceRevision) {
        setSaveState("Migration preview is stale");
        setError(
          "The Chronicle changed while the migration preview was open. Preview it again from the current draft.",
        );
        return;
      }
      change((next) => {
        const target = next.chapters.flatMap((chapter) => chapter.blocks).find((block) => block.id === blockId);
        if (!target) throw new Error("The migrated Passage is no longer present in this draft.");
        target.schemaVersion = preview.after.schemaVersion;
        target.configuration = clone(preview.after.configuration);
        target.presentation = clone(preview.after.presentation);
        target.completion = clone(preview.after.completion);
      }, "Drydock migration queued for autosave; Undo is available.");
    } catch (cause) {
      setSaveState("Migration unavailable");
      setError(cause instanceof Error ? cause.message : "A current Drydock migration preview could not be loaded.");
    }
  }
  function openPublishingReview() {
    if (typeof window !== "undefined")
      window.location.assign(`/studio/tales/${encodeURIComponent(taleId)}/versions#publication-review`);
  }
  async function publish(releaseNotes: string) {
    if (!draft || !data) return;
    if (launchGateStatus !== null && launchGateStatus !== "VERIFIED") {
      setPublicationError("Drydock has not verified the current Chronicle source for publication.");
      return;
    }
    if (dirty && !(await save(draft, false))) return;
    const notes = releaseNotes.trim();
    setPublishState("publishing");
    publicationStatusHold.current = false;
    setPublishedVersion(null);
    setPublicationReceipt(null);
    setPublicationError("");
    setSaveState("Publishing...");
    if (!root.current || !publishHost.current) {
      setPublicationError("Publishing is not ready. Try again.");
      setSaveState("Publishing failed");
      setPublishState("failed");
      return;
    }
    type PublishResult = Partial<PublicationReceipt> & { validation?: typeof validation; error?: string };
    let operationError = "This Chronicle could not be published.";
    let operationValidation: typeof validation | undefined;
    let operationPromise: Promise<PublishResult> | null = null;
    const operation = () => {
      operationPromise ??= (async () => {
        const response = await fetch(`/api/studio/tales/${taleId}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
          body: JSON.stringify({
            releaseNotes: notes,
            autosaveVersion: autosaveVersionRef.current ?? data.draft.autosaveVersion,
          }),
        });
        const body = (await response.json()) as PublishResult;
        if (!response.ok || !body.id || !body.versionLabel || !body.checksum || !body.evidenceId || !body.publishedAt) {
          operationError = body.error ?? operationError;
          operationValidation = body.validation;
          throw new Error("studio-publish-rejected");
        }
        return body;
      })();
      return operationPromise;
    };
    let fallbackResult: PublishResult | undefined;
    let authoritativeReceipt: PublicationReceipt | null = null;
    try {
      const receipt = await director.play<PublishResult>("studio-publish", {
        root: root.current,
        hostId: publishHost.current.hostId,
        hostKind: publishHost.current.kind,
        sceneHost: publishHost.current,
        requestSource: "operation",
        eventOrActionId: `${taleId}:${data.draft.autosaveVersion + 1}`,
        queue: false,
        operation,
        finalStateRuntime: {
          holdSafePose: () => undefined,
          verifyReadableState: (semanticState) => semanticState === "version-published-readable",
        },
        presentationFallback: async (context) => {
          if (context.fallback !== "readable-publish-result" || context.signal?.aborted)
            return { completed: false, readable: false };
          fallbackResult = await operation();
          return { completed: true, readable: true, semanticState: "version-published-readable" };
        },
      });
      const body = receipt.operationResult ?? fallbackResult;
      if (!body?.id || !body.versionLabel || !body.checksum || !body.evidenceId || !body.publishedAt)
        throw new Error("studio-publish-not-presented");
      authoritativeReceipt = body as PublicationReceipt;
    } catch {
      const completedOperation = await (operationPromise as Promise<PublishResult> | null)?.catch(() => undefined);
      if (
        !completedOperation?.id ||
        !completedOperation.versionLabel ||
        !completedOperation.checksum ||
        !completedOperation.evidenceId ||
        !completedOperation.publishedAt
      ) {
        setPublicationError(operationError);
        if (operationValidation) setValidation(operationValidation);
        setSaveState("Publishing failed");
        setPublishState("failed");
        return;
      }
      authoritativeReceipt = completedOperation as PublicationReceipt;
    }
    if (!authoritativeReceipt) return;
    setPublishedVersion(authoritativeReceipt.versionLabel);
    setPublicationReceipt(authoritativeReceipt);
    setPublishState("published");
    publicationStatusHold.current = true;
    setSaveState(`Published as Version ${authoritativeReceipt.versionLabel}`);
    await load();
    setSaveState(`Published as Version ${authoritativeReceipt.versionLabel}`);
  }
  async function previewPublishedEdition() {
    if (!data || !publicationReceipt) return;
    const response = await fetch(`/api/studio/tales/${taleId}/versions/${publicationReceipt.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ action: "preview" }),
    });
    const body = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !body.url) {
      setPublicationError(body.error ?? "The published Edition preview could not be opened.");
      return;
    }
    window.open(body.url, "_blank", "noopener,noreferrer");
  }
  async function preview(blockId?: string) {
    if (!draft || !data) return;
    if (dirty && !(await save(draft, false))) return;
    const response = await fetch(`/api/studio/tales/${taleId}/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ blockId }),
    });
    const body = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !body.url) return setError(body.error ?? "The Preview Voyage could not be started. Try again.");
    window.open(body.url, "_blank", "noopener,noreferrer");
  }

  async function taleAction(action: "duplicate" | "archive") {
    if (!data) return;
    if (
      action === "archive" &&
      !(await requestAction({
        title: "Archive this Chronicle?",
        detail: "Published Versions and existing Voyages will not change.",
        confirmLabel: "Archive Chronicle",
        destructive: true,
      }))
    )
      return;
    const response = await fetch(`/api/studio/tales/${taleId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ action }),
    });
    const body = (await response.json()) as { id?: string; error?: string };
    if (!response.ok) return setError(body.error ?? "The Chronicle action could not be completed.");
    window.location.assign(action === "duplicate" && body.id ? `/studio/tales/${body.id}` : "/studio");
  }

  async function versionAction(version: Version, action: "preview" | "restore" | "fork") {
    if (!data) return;
    if (
      (action === "restore" || action === "fork") &&
      !(await requestAction({
        title:
          action === "restore"
            ? `Copy Version ${version.versionLabel} into a new draft?`
            : `Create a Chronicle from Version ${version.versionLabel}?`,
        detail:
          action === "restore"
            ? "The immutable release and current draft history will remain intact."
            : "The source Chronicle and its Version history will be preserved.",
        confirmLabel: action === "restore" ? "Create Draft Copy" : "Create Chronicle",
      }))
    )
      return;
    const response = await fetch(`/api/studio/tales/${taleId}/versions/${version.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ action }),
    });
    const body = (await response.json()) as { id?: string; url?: string; error?: string };
    if (!response.ok) return setError(body.error ?? `Version ${version.versionLabel} could not be updated.`);
    if (action === "preview" && body.url) window.open(body.url, "_blank", "noopener,noreferrer");
    else if (action === "fork" && body.id) window.location.assign(`/studio/tales/${body.id}`);
    else {
      setSelectedId(null);
      await load();
      setSaveState(`Version ${version.versionLabel} copied into a new Chronicle draft`);
    }
  }

  async function compareVersion(version: Version) {
    if (!data) return;
    const current = data.versions.find((candidate) => candidate.isCurrent) ?? data.versions[0];
    if (!current || current.id === version.id) return setVersionComparison(null);
    const response = await fetch(
      `/api/studio/tales/${taleId}/versions/compare?left=${encodeURIComponent(version.id)}&right=${encodeURIComponent(current.id)}`,
      { cache: "no-store" },
    );
    const body = (await response.json()) as TideglassStudioComparisonDto & { error?: string };
    if (!response.ok) return setError(body.error ?? "Version comparison failed.");
    setVersionComparison(body);
  }

  async function showAssetUsages(asset: Asset) {
    const response = await fetch(`/api/studio/assets/${asset.id}`, { cache: "no-store" });
    const body = (await response.json()) as { usages?: Array<{ label: string; field?: string }>; error?: string };
    if (!response.ok) return setError(body.error ?? "Asset usages could not be loaded.");
    await requestAction({
      title: `${asset.displayName} usages`,
      detail: body.usages?.length
        ? `Used by ${body.usages.map((item) => `${item.label}${item.field ? ` (${item.field})` : ""}`).join("; ")}.`
        : "This asset is not referenced by the current Chronicle draft.",
      confirmLabel: "Close",
      cancelLabel: "Back",
      eyebrow: "Asset library",
    });
  }

  async function upload(files: FileList | null) {
    if (!files?.length || !data) return;
    const batch = Array.from(files).map((file, index) => ({
      id: `${file.name}-${file.lastModified}-${index}`,
      name: file.name,
      file,
    }));
    setUploadEntries(batch.map(({ id, name }) => ({ id, name, state: "queued" })));
    setSaveState(`Uploading ${batch.length} file${batch.length === 1 ? "" : "s"}…`);
    let completed = 0;
    let failed = 0;
    for (const item of batch) {
      setUploadEntries((entries) =>
        entries.map((entry) => (entry.id === item.id ? { ...entry, state: "uploading" } : entry)),
      );
      const form = new FormData();
      form.append("files", item.file);
      try {
        const response = await fetch(`/api/studio/tales/${taleId}/assets`, {
          method: "POST",
          headers: { "x-csrf-token": data.csrfToken },
          body: form,
        });
        const body = (await response.json()) as { error?: string };
        if (!response.ok) {
          failed += 1;
          setUploadEntries((entries) =>
            entries.map((entry) =>
              entry.id === item.id ? { ...entry, state: "failed", detail: body.error ?? "Upload failed." } : entry,
            ),
          );
        } else {
          completed += 1;
          setUploadEntries((entries) =>
            entries.map((entry) =>
              entry.id === item.id ? { ...entry, state: "ready", detail: "Ready for placement" } : entry,
            ),
          );
        }
      } catch {
        failed += 1;
        setUploadEntries((entries) =>
          entries.map((entry) =>
            entry.id === item.id
              ? { ...entry, state: "failed", detail: "The upload connection was interrupted." }
              : entry,
          ),
        );
      }
    }
    if (completed) await load();
    if (failed) setError(`${failed} file${failed === 1 ? "" : "s"} could not be uploaded. Other files were preserved.`);
    setSaveState(
      failed ? `${completed} ready · ${failed} failed` : `${completed} file${completed === 1 ? "" : "s"} ready`,
    );
    setAssetDrawer(true);
  }

  async function replaceAsset(asset: Asset, files: FileList | null) {
    const file = files?.[0];
    if (!file || !data) return;
    if (
      !(await requestAction({
        title: `Replace ${asset.displayName}?`,
        detail: "The new file will preserve this asset's logical identity and Chronicle references.",
        confirmLabel: "Replace File",
        destructive: true,
      }))
    )
      return;
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`/api/studio/assets/${asset.id}`, {
      method: "PUT",
      headers: { "x-csrf-token": data.csrfToken },
      body: form,
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setError(body.error ?? "Asset replacement failed.");
    await load();
  }

  async function editAsset(asset: Asset) {
    if (!data) return;
    const values = await requestAction({
      title: `Edit ${asset.displayName}`,
      detail: "Update the author-facing metadata and choose any Collections that should contain this asset.",
      confirmLabel: "Save Metadata",
      fields: [
        { id: "displayName", label: "Display name", initialValue: asset.displayName, required: true, maxLength: 160 },
        {
          id: "description",
          label: "Description",
          initialValue: asset.description ?? "",
          multiline: true,
          maxLength: 1000,
        },
        {
          id: "tags",
          label: "Tags",
          description: "Separate tags with commas.",
          initialValue: asset.tags.join(", "),
          maxLength: 500,
        },
        {
          id: "roles",
          label: "Roles",
          description: "Separate roles with commas.",
          initialValue: asset.roles.join(", "),
          maxLength: 500,
        },
        {
          id: "collectionIds",
          label: "Collections",
          description: data.collections.length
            ? "Choose every Collection that should include this asset."
            : "No Collections are available yet.",
          initialValue: asset.collectionItems.map((item) => item.collectionId).join(","),
          choices: data.collections.map((item) => ({ value: item.id, label: item.name })),
          multiple: true,
        },
      ],
    });
    if (!values) return;
    const response = await fetch(`/api/studio/assets/${asset.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({
        displayName: values.displayName,
        description: values.description,
        tags: values.tags
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        roles: values.roles
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        collectionIds: values.collectionIds
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setError(body.error ?? "Asset metadata could not be saved.");
    await load();
  }

  async function libraryAction(
    entity: "collection" | "location" | "artifact",
    action: "create" | "update" | "archive",
    id?: string,
  ) {
    if (!data) return;
    let values: JsonObject = {};
    const entityLabel = entity === "location" ? "Waypoint" : entity === "artifact" ? "Artifact" : "collection";
    if (action === "create" || action === "update") {
      const existing =
        entity === "collection"
          ? data.collections.find((item) => item.id === id)
          : entity === "location"
            ? data.locations.find((item) => item.id === id)
            : data.artifacts.find((item) => item.id === id);
      const commonFields = [
        {
          id: "name",
          label: `${entityLabel[0].toUpperCase()}${entityLabel.slice(1)} name`,
          initialValue: existing?.name ?? "",
          required: true,
          maxLength: 160,
        },
      ];
      const entityFields =
        entity === "collection"
          ? [
              { id: "description", label: "Description", initialValue: existing?.description ?? "", multiline: true },
              {
                id: "collectionType",
                label: "Collection type",
                initialValue: existing?.collectionType ?? "GENERAL",
                choices: [
                  { value: "GENERAL", label: "General" },
                  { value: "LOCATION_REFERENCE", label: "Waypoint reference" },
                  { value: "NEGATIVE_REFERENCE", label: "Negative reference" },
                  { value: "ARTIFACT", label: "Artifact" },
                ],
              },
            ]
          : entity === "location"
            ? [
                { id: "region", label: "Region", initialValue: existing?.region ?? "" },
                {
                  id: "playerFacingDescription",
                  label: "Player-facing description",
                  initialValue: existing?.playerFacingDescription ?? "",
                  multiline: true,
                },
                {
                  id: "captainNotes",
                  label: "Private Captain notes",
                  initialValue: existing?.captainNotes ?? "",
                  multiline: true,
                },
                {
                  id: "referenceCollectionId",
                  label: "Reference Collection",
                  initialValue: existing?.referenceCollectionId ?? "",
                  choices: [
                    { value: "", label: "No reference Collection" },
                    ...data.collections.map((item) => ({ value: item.id, label: item.name })),
                  ],
                },
              ]
            : [
                {
                  id: "ordinaryGameObjectLabel",
                  label: "Ordinary in-game object",
                  initialValue: existing?.ordinaryGameObjectLabel ?? "",
                },
                {
                  id: "shortDescription",
                  label: "Short description",
                  initialValue: existing?.shortDescription ?? "",
                  multiline: true,
                },
                {
                  id: "loreDescription",
                  label: "Lore description",
                  initialValue: existing?.loreDescription ?? "",
                  multiline: true,
                },
              ];
      const result = await requestAction({
        title: `${action === "create" ? "Create" : "Edit"} ${entityLabel}`,
        detail: "Use named product fields. Internal record identifiers remain hidden from the ordinary editor.",
        confirmLabel: action === "create" ? `Create ${entityLabel}` : `Save ${entityLabel}`,
        fields: [...commonFields, ...entityFields],
      });
      if (!result) return;
      values = result;
    } else if (
      !(await requestAction({
        title: `Archive this ${entityLabel}?`,
        detail: "Referenced records remain protected and will be reported instead of silently removed.",
        confirmLabel: `Archive ${entityLabel}`,
        destructive: true,
      }))
    )
      return;
    const response = await fetch(`/api/studio/tales/${taleId}/library`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": data.csrfToken },
      body: JSON.stringify({ entity, action, id, data: values }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) return setError(body.error ?? "Library update failed.");
    await load();
  }

  if (!authenticated)
    return (
      <main className="studio-auth-gate">
        <section>
          <h1>Account authorization required</h1>
          <Link className="brass-button" href={`/sign-in?returnTo=${encodeURIComponent(`/studio/tales/${taleId}`)}`}>
            Continue to account sign-in
          </Link>
        </section>
      </main>
    );
  if (!data || !draft) {
    if (unavailableTale) return <StudioNoEditableDraftState tale={unavailableTale} section={initialSection} />;
    return (
      <main className="studio-loading" aria-live="polite">
        {error || "Opening your Chronicle..."}
      </main>
    );
  }

  const nav = [
    "story",
    "puzzles",
    "trials",
    "settings",
    "assets",
    "locations",
    "landfall",
    "artifacts",
    "versions",
  ] as const;
  const puzzleUrl = `/studio/tales/${encodeURIComponent(taleId)}?tool=puzzles`;
  const currentPuzzleId = selected?.block.blockType === "sequencePuzzle" ? selected.block.id : null;
  const referencedPuzzles =
    selected && initialSection === "story"
      ? draft.chapters.flatMap((chapter) =>
          chapter.blocks.flatMap((block) => {
            if (block.blockType !== "sequencePuzzle") return [];
            const puzzle = sequencePuzzleDraftSchema.safeParse(block.configuration);
            const composition = compositionDraftSchema.safeParse(block.configuration);
            const moments = composition.success ? composition.data.moments : puzzle.success ? puzzle.data.moments : [];
            const roles = (moments ?? [])
              .filter((moment) => moment.passageId === selected.block.id)
              .map((moment) => moment.role);
            const arrivals = (block.connections ?? [])
              .filter((edge) => edge.targetBlockId === selected.block.id)
              .flatMap((edge) => {
                if (composition.success)
                  return composition.data.outcomes
                    .filter(({ id }) => compositionConnectionType(id) === edge.connectionType)
                    .map(({ label }) => label);
                const type = sequencePuzzleOutcomeTypes.find((outcome) => outcome === edge.connectionType);
                return type
                  ? [(puzzle.success && puzzle.data.outcomeLabels?.[type]) || defaultPuzzleOutcomeLabels[type]]
                  : [];
              });
            return roles.length || arrivals.length ? [{ block, roles, arrivals }] : [];
          }),
        )
      : [];
  const navLabels = {
    story: "Passages",
    puzzles: "Puzzle Workshop",
    trials: "Sea Trials",
    settings: "Chronicle Details",
    assets: "Assets",
    locations: "Waypoints",
    landfall: "Living Chart",
    artifacts: "Artifacts",
    versions: "Versions",
  } as const;
  return (
    <>
      <motion.main
        ref={root}
        className={`tale-editor ${styles["chronicle-editor"]}`}
        data-editor-tool={initialSection}
        layout={mode !== "reduced"}
        data-motion-mode={mode}
        onClickCapture={async (event) => {
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
          if (
            !dirty ||
            !link ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey ||
            link.target === "_blank"
          )
            return;
          event.preventDefault();
          const revision = draftRevision.current;
          if (saving.current) await saving.current;
          if (draftRevision.current !== revision) return;
          if (await save(draft, false, revision)) {
            if (draftRevision.current === revision) window.location.assign(link.href);
          }
        }}
      >
        <SceneHost
          kind="platform-ceremony"
          hostKey={`studio-publish:${taleId}`}
          className={`studio-publish-cinematic-boundary state-${publishState}`}
          aria-hidden="true"
        >
          <PublishHostBridge onReady={(host) => (publishHost.current = host)} />
        </SceneHost>
        <StudioStatusHeader
          compact={initialSection === "puzzles"}
          taleId={taleId}
          title={draft.tale.title}
          onTitleChange={(title) =>
            change((next) => {
              next.tale.title = title;
            })
          }
          detailsOpen={detailsOpen}
          onToggleDetails={() => setDetailsOpen((open) => !open)}
          canUndo={Boolean(past.length)}
          canRedo={Boolean(future.length)}
          saveState={saveState}
          saveVisualState={saveVisualState}
          validationState={validationStatus.state}
          validationLabel={validationStatus.label}
          validationDetail={validationStatus.detail}
          publishState={publishState}
          publishPermitted={publishState !== "publishing"}
          publishedVersion={publishedVersion}
          moreOpen={moreOpen}
          reducedMotion={mode === "reduced"}
          layoutDuration={layoutMotion.durationSeconds}
          ceremonyDuration={resolvePlatformMotionToken("ceremony", mode).durationSeconds}
          onUndo={undo}
          onRedo={redo}
          onPreview={() => void preview()}
          onValidate={() => void validate()}
          onOpenValidation={() => validation && setValidationPanelOpen(true)}
          onPublish={openPublishingReview}
          onOpenCommands={openCommandPalette}
          onToggleMore={() => setMoreOpen((open) => !open)}
          onCloseMore={() => setMoreOpen(false)}
          onDuplicate={() => {
            setMoreOpen(false);
            void taleAction("duplicate");
          }}
          onArchive={() => {
            setMoreOpen(false);
            void taleAction("archive");
          }}
        />
        <nav className="editor-section-nav" aria-label="Chronicle authoring sections">
          {nav.map((item) => (
            <Link
              key={item}
              className={initialSection === item ? "active" : ""}
              href={
                item === "story"
                  ? `/studio/tales/${taleId}`
                  : item === "puzzles"
                    ? puzzleUrl
                    : `/studio/tales/${taleId}/${item}`
              }
            >
              {initialSection === item && (
                <motion.span className="studio-active-section" layoutId="studio-active-section" />
              )}
              <span>{navLabels[item]}</span>
            </Link>
          ))}
        </nav>
        {detailsOpen && (
          <ChronicleDetails
            tale={draft.tale}
            assets={data.assets}
            saveState={saveState}
            onChange={(patch) =>
              change((next) => {
                Object.assign(next.tale, patch);
              })
            }
            onSave={() => void save(draft, false)}
            onClose={() => {
              setDetailsOpen(false);
              requestAnimationFrame(() => document.getElementById("chronicle-details-trigger")?.focus());
            }}
          />
        )}
        {draftConflict && (
          <section className="editor-error" role="alert" aria-label="Draft conflict">
            <p>A newer draft was saved in another window. Your edits remain here; automatic saving is paused.</p>
            {latestConflictDraft ? (
              <div className={styles["chronicle-conflict-comparison"]}>
                <h2>Review draft differences</h2>
                <p>
                  Your window has {draft.chapters.length} Chapters; the latest saved draft has{" "}
                  {latestConflictDraft.draft.chapters.length}.
                </p>
                <table>
                  <thead>
                    <tr>
                      <th>Detail</th>
                      <th>Your window</th>
                      <th>Latest saved</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        "title",
                        "slug",
                        "subtitle",
                        "shortDescription",
                        "longDescription",
                        "theme",
                        "visibility",
                        "coverAssetId",
                        "playerCountMin",
                        "playerCountMax",
                        "estimatedDuration",
                        "contentWarnings",
                      ] as const
                    )
                      .filter((key) => draft.tale[key] !== latestConflictDraft.tale[key])
                      .map((key) => (
                        <tr key={key}>
                          <th>{chronicleDetailLabels[key]}</th>
                          <td>{String(draft.tale[key] ?? "—")}</td>
                          <td>{String(latestConflictDraft.tale[key] ?? "—")}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>The latest saved comparison is unavailable. Your unsaved edits are still here.</p>
            )}
            <button
              type="button"
              onClick={async () => {
                if (
                  await requestAction({
                    title: "Load the latest saved draft?",
                    detail:
                      "This replaces your unsaved edits in this window with the latest saved draft. Cancel to keep working with your current edits.",
                    confirmLabel: "Load latest draft",
                    destructive: true,
                  })
                )
                  await load(true);
              }}
            >
              Load latest saved draft
            </button>
          </section>
        )}
        {error && (
          <div className="editor-error" role="alert">
            <span>{error}</span>
            {!draftConflict && dirty && (
              <button type="button" onClick={() => void save(draft, false)}>
                Retry save
              </button>
            )}
            <button onClick={() => setError("")}>Dismiss</button>
          </div>
        )}
        <AnimatePresence initial={false}>
          {deletedBlock && (
            <motion.div
              className="studio-undo-banner"
              role="status"
              initial={{ opacity: 0, y: mode === "reduced" ? 0 : -stateMotion.distancePx }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
            >
              <span>{deletedBlock.block.title} was deleted after the draft was saved.</span>
              <button onClick={() => void restoreDeletedBlock()}>Undo deletion</button>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {validation && validationPanelOpen ? (
            <motion.div
              initial={{ opacity: 0, x: mode === "reduced" ? 0 : stateMotion.distancePx }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
            >
              <StudioValidationPanel
                result={filteredValidation ?? validation}
                onClose={() => setValidationPanelOpen(false)}
                onFocusIssue={focusValidationIssue}
              >
                <div className="validation-filters" aria-label="Issue filters">
                  <input
                    value={issueSearch}
                    onChange={(event) => setIssueSearch(event.target.value)}
                    placeholder="Search rule code or message"
                    aria-label="Search validation issues"
                  />
                  <select
                    value={issueSeverity}
                    onChange={(event) => setIssueSeverity(event.target.value as "ALL" | "error" | "warning")}
                    aria-label="Filter validation severity"
                  >
                    <option value="ALL">All severities</option>
                    <option value="error">Blocking</option>
                    <option value="warning">Warnings</option>
                  </select>
                  <select
                    value={issueCategory}
                    onChange={(event) => setIssueCategory(event.target.value)}
                    aria-label="Filter validation category"
                  >
                    <option value="ALL">All categories</option>
                    {validationCategories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="validation-survey-actions">
                  <button onClick={() => void loadGraphSurvey()} disabled={surveyLoading === "graph"}>
                    {surveyLoading === "graph" ? "Loading graph survey..." : "Open static graph outline"}
                  </button>
                  <button onClick={() => void loadVariableExplorer()} disabled={surveyLoading === "variables"}>
                    {surveyLoading === "variables" ? "Loading variables..." : "Open variable explorer"}
                  </button>
                </div>
                {selectedRule && (
                  <section className="validation-rule-detail" aria-live="polite">
                    <strong>
                      {selectedRule.code}: {selectedRule.title}
                    </strong>
                    <p>{selectedRule.summary}</p>
                    <p>{selectedRule.technicalExplanation}</p>
                    <p>
                      Category: {selectedRule.category}. Severity: {selectedRule.defaultSeverity}. Repair:{" "}
                      {selectedRule.repairClassification}.
                    </p>
                    <p>
                      Waiver: {selectedRule.waiverPolicy === "NEVER" ? "not permitted" : "requires governed review"}.
                      Compatibility: {selectedRule.compatibilityPolicy}.
                    </p>
                    {selectedRuleCode === "DRYDOCK_LEGACY_NEXT_TARGET_CONFLICT" && selectedRepairBlockId ? (
                      <button onClick={() => void previewAndApplySafeRepair(selectedRepairBlockId)}>
                        Preview safe repair
                      </button>
                    ) : null}
                  </section>
                )}
                {graphSurvey && (
                  <section className="validation-graph-outline" aria-label="Static graph outline">
                    <strong>Static graph outline</strong>
                    <p>Proof: {graphSurvey.proofCompleteness}. Select a Passage to navigate to it.</p>
                    <ol>
                      {graphSurvey.nodes.map((node) => (
                        <li key={node.id}>
                          <button onClick={(event) => focusBlock(node.id, event.currentTarget)}>
                            {node.blockType} ({node.id})
                          </button>
                          <span>
                            {node.isEntry ? " Entry." : ""}
                            {node.isTerminal ? " Terminal." : ""}
                            {!node.isReachable ? " Unreachable." : ""}
                            {!node.canReachTerminal ? " No terminal path." : ""}
                            {node.stronglyConnectedComponent !== null
                              ? ` Cycle group ${node.stronglyConnectedComponent}.`
                              : ""}
                            {node.annotations.length
                              ? ` Rules: ${node.annotations.map((annotation) => annotation.code).join(", ")}.`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
                {variableExplorer && (
                  <section className="validation-variable-explorer" aria-label="Variable explorer">
                    <strong>Variable explorer</strong>
                    <ul>
                      {variableExplorer.variables.map((variable) => (
                        <li key={variable.id}>
                          <strong>{variable.name}</strong> ({variable.id}): {variable.type.kind}, {variable.scope},{" "}
                          {variable.privacy}. {variable.unusedState}. Initialization proof:{" "}
                          {variable.initialization.proofStatus}.
                          {variable.defaultValue !== undefined
                            ? ` Default: ${JSON.stringify(variable.defaultValue)}.`
                            : " No declared default."}
                          {variable.readers.length ? (
                            <span>
                              {" "}
                              Readers: {variable.readers.map((reader) => reader.blockId ?? reader.fieldPath).join(", ")}
                              .
                            </span>
                          ) : null}
                          {variable.writers.length ? (
                            <span>
                              {" "}
                              Writers: {variable.writers.map((writer) => writer.blockId ?? writer.fieldPath).join(", ")}
                              .
                            </span>
                          ) : null}
                          {variable.relatedIssueCodes.length ? (
                            <span> Rules: {variable.relatedIssueCodes.join(", ")}.</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </StudioValidationPanel>
            </motion.div>
          ) : null}
        </AnimatePresence>
        {initialSection !== "puzzles" && (
          <StudioSelectionToolbar
            selectedTitle={selected?.block.title ?? null}
            selectionCount={selectedIds.length}
            onPreview={() => setPreviewBlock(true)}
            onPreviewFromHere={() => selected && void preview(selected.block.id)}
            onCloseInspector={closeInspector}
            onMoveSelection={moveSelectionToNextChapter}
          />
        )}
        {initialSection === "story" && (
          <DndContext
            sensors={dndSensors}
            collisionDetection={closestCenter}
            onDragStart={dndStart}
            onDragCancel={dndCancel}
            onDragEnd={dndEnd}
          >
            <p className="sr-only" role="status" aria-live="assertive">
              {dragAnnouncement}
            </p>
            <div className="editor-workbench">
              <aside id="studio-library" className="block-library" tabIndex={-1} aria-label="Passage library">
                <div>
                  <p className="eyebrow">Passage library</p>
                  <h2>Passages</h2>
                  <p>Build, navigate, and inspect the complete Chronicle flow.</p>
                </div>
                <div className="library-tabs" role="tablist" aria-label="Chronicle tools">
                  {(["blocks", "chapters", "outline", "reuse"] as const).map((tab) => (
                    <button
                      key={tab}
                      role="tab"
                      aria-selected={libraryTab === tab}
                      className={libraryTab === tab ? "active" : ""}
                      onClick={() => {
                        setLibraryTab(tab);
                        if (tab === "reuse") void loadReusableItems();
                      }}
                    >
                      {tab === "blocks"
                        ? "Passages"
                        : tab === "chapters"
                          ? "Chapters"
                          : tab === "outline"
                            ? "Outline"
                            : "Reuse"}
                    </button>
                  ))}
                </div>
                {libraryTab === "blocks" && (
                  <>
                    <input
                      className="block-search"
                      type="search"
                      value={blockSearch}
                      onChange={(event) => setBlockSearch(event.target.value)}
                      placeholder="Search Passages"
                      aria-label="Search Passages"
                    />
                    {[...new Set(filteredRegistry.map((item) => item.category))].map((category) => (
                      <details key={category} open>
                        <summary>{category}</summary>
                        {filteredRegistry
                          .filter((item) => item.category === category)
                          .map((item) => (
                            <DraggableLibraryItem key={item.type} item={item} onAdd={() => addBlock(item.type, 0)} />
                          ))}
                      </details>
                    ))}
                  </>
                )}
                {libraryTab === "chapters" && (
                  <nav className="chapter-navigator" aria-label="Chapter navigator">
                    {draft.chapters.map((chapter, index) => (
                      <button
                        key={chapter.id}
                        onClick={() =>
                          document.getElementById(`chapter-${chapter.id}`)?.scrollIntoView({ behavior: "smooth" })
                        }
                      >
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <strong>{chapter.title}</strong>
                        <small>{chapter.blocks.length} Passages</small>
                      </button>
                    ))}
                  </nav>
                )}
                {libraryTab === "outline" && (
                  <ol className="story-outline">
                    {draft.chapters.flatMap((chapter) =>
                      chapter.blocks.map((block, index) => (
                        <li key={block.id}>
                          <button onClick={(event) => openInspector(block.id, event.currentTarget)}>
                            <span>{index + 1}</span>
                            <strong>{block.title}</strong>
                            <small>{block.blockType}</small>
                          </button>
                        </li>
                      )),
                    )}
                  </ol>
                )}
                {libraryTab === "reuse" && (
                  <section className="reusable-library" aria-label="Reusable content">
                    <div className="library-section-heading">
                      <div>
                        <h3>Templates, fragments, and presets</h3>
                        <p>Private reusable content keeps its source version and attribution when it is inserted.</p>
                      </div>
                      <button type="button" onClick={() => void loadReusableItems()} disabled={reusableLoading}>
                        {reusableLoading ? "Refreshing…" : "Refresh"}
                      </button>
                    </div>
                    {selected && (
                      <section className="reusable-parameter-authoring" aria-label="Reusable parameter slots">
                        <h4>Reusable parameter slots</h4>
                        <p>Optional slots apply only to the next preset, fragment, or Chapter template you save.</p>
                        <div>
                          <label>
                            <span>Key</span>
                            <input
                              aria-label="Reusable parameter key"
                              value={reusableParameterDraft.key}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({ ...current, key: event.target.value }))
                              }
                              placeholder="opening_text"
                            />
                          </label>
                          <label>
                            <span>Label</span>
                            <input
                              aria-label="Reusable parameter label"
                              value={reusableParameterDraft.label}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({ ...current, label: event.target.value }))
                              }
                              placeholder="Opening text"
                            />
                          </label>
                          <label>
                            <span>Type</span>
                            <select
                              aria-label="Reusable parameter type"
                              value={reusableParameterDraft.type}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({
                                  ...current,
                                  type: event.target.value as ReusableParameter["type"],
                                }))
                              }
                            >
                              {(
                                [
                                  "TEXT",
                                  "TITLE",
                                  "ASSET",
                                  "ARTIFACT",
                                  "LOCATION",
                                  "VARIABLE",
                                  "DURATION",
                                  "TARGET",
                                  "CHOICE_LABEL",
                                  "VISIBILITY",
                                ] as const
                              ).map((type) => (
                                <option key={type} value={type}>
                                  {type.replaceAll("_", " ")}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Destination</span>
                            <select
                              aria-label="Reusable parameter destination"
                              value={reusableParameterDraft.destinationPath}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({
                                  ...current,
                                  destinationPath: event.target.value,
                                }))
                              }
                            >
                              <option value="">Choose a field</option>
                              {reusableParameterDestinations.map((destination) => (
                                <option key={destination.value} value={destination.value}>
                                  {destination.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Help text</span>
                            <input
                              aria-label="Reusable parameter help text"
                              value={reusableParameterDraft.helpText}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({ ...current, helpText: event.target.value }))
                              }
                              placeholder="Explain what the Creator should choose."
                            />
                          </label>
                          <label>
                            <input
                              aria-label="Reusable parameter required"
                              type="checkbox"
                              checked={reusableParameterDraft.required}
                              onChange={(event) =>
                                setReusableParameterDraft((current) => ({ ...current, required: event.target.checked }))
                              }
                            />
                            Required
                          </label>
                          <button type="button" onClick={addReusableParameter}>
                            Add parameter slot
                          </button>
                        </div>
                        {reusableParameters.length > 0 && (
                          <ul>
                            {reusableParameters.map((parameter) => (
                              <li key={parameter.key}>
                                {parameter.label} ({parameter.type}) → {parameter.destinationPath}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReusableParameters((items) => items.filter((item) => item.key !== parameter.key))
                                  }
                                >
                                  Remove
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </section>
                    )}
                    {selected && (
                      <button type="button" onClick={() => void saveSelectedAsPreset()}>
                        Save selected Passage as preset
                      </button>
                    )}
                    {selectedIds.length >= 2 && (
                      <button type="button" onClick={() => void saveSelectionAsFragment()}>
                        Save {selectedIds.length} selected Passages as fragment
                      </button>
                    )}
                    {selected && (
                      <button type="button" onClick={() => void saveSelectedChapterAsTemplate()}>
                        Save selected Chapter as template
                      </button>
                    )}
                    <div className="reusable-library-controls">
                      <input
                        type="search"
                        value={reusableSearch}
                        onChange={(event) => setReusableSearch(event.target.value)}
                        placeholder="Search reusable content"
                        aria-label="Search reusable content"
                      />
                      <select
                        value={reusableKindFilter}
                        onChange={(event) =>
                          setReusableKindFilter(
                            event.target.value as "ALL" | "PRESET" | "FRAGMENT" | "CHAPTER_TEMPLATE",
                          )
                        }
                        aria-label="Filter reusable content"
                      >
                        <option value="ALL">All reusable content</option>
                        <option value="PRESET">Presets</option>
                        <option value="FRAGMENT">Fragments</option>
                        <option value="CHAPTER_TEMPLATE">Chapter templates</option>
                      </select>
                    </div>
                    {reusableParameterPrompt && (
                      <form
                        className="reusable-parameter-prompt"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const prompt = reusableParameterPrompt;
                          setReusableParameterPrompt(null);
                          if (prompt.mode === "PRESET") void applyReusablePreset(prompt.item, prompt.values, true);
                          else void insertReusableFragment(prompt.item, prompt.values, true);
                        }}
                      >
                        <h4>Configure {reusableParameterPrompt.item.name}</h4>
                        {reusableParameterPrompt.parameters.map((parameter) => (
                          <label key={parameter.key}>
                            <span>
                              {parameter.label}
                              {parameter.required ? " (required)" : ""}
                            </span>
                            <input
                              type={parameter.type === "DURATION" ? "number" : "text"}
                              required={parameter.required}
                              value={String(reusableParameterPrompt.values[parameter.key] ?? "")}
                              onChange={(event) =>
                                setReusableParameterPrompt((current) =>
                                  current
                                    ? {
                                        ...current,
                                        values: {
                                          ...current.values,
                                          [parameter.key]:
                                            parameter.type === "DURATION"
                                              ? Number(event.target.value)
                                              : event.target.value,
                                        },
                                      }
                                    : current,
                                )
                              }
                            />
                            <small>{parameter.helpText}</small>
                          </label>
                        ))}
                        <button type="button" onClick={() => setReusableParameterPrompt(null)}>
                          Cancel
                        </button>
                        <button type="submit">Preview insertion</button>
                      </form>
                    )}
                    {reusableError && <p role="alert">{reusableError}</p>}
                    {!reusableLoading && !reusableError && !rankedReusableItems.length && (
                      <p>No reusable content yet. Save a governed Passage, selection, or Chapter to reuse it safely.</p>
                    )}
                    <ul className="reusable-library-list">
                      {rankedReusableItems.map((item) => (
                        <li key={item.id}>
                          <p className="eyebrow">
                            {item.kind.replaceAll("_", " ")} · Version {item.currentVersionNumber}
                          </p>
                          <strong>{item.name}</strong>
                          <p>{item.description || "No description provided."}</p>
                          <small>
                            {item.kind === "PRESET"
                              ? selected
                                ? "Available when its canonical Passage type matches the selected Passage."
                                : "Select a compatible Passage to apply this preset."
                              : item.kind === "FRAGMENT"
                                ? selected
                                  ? "Will copy internal connections into the selected Chapter; reconnect exposed ports explicitly."
                                  : "Select a destination Passage to choose a Chapter for this fragment."
                                : "Will create a new Chapter and preserve only its internal connections."}
                          </small>
                          {item.tags.length > 0 && <small>{item.tags.join(" · ")}</small>}
                          <p>
                            <small>
                              {item.usageCount} recorded {item.usageCount === 1 ? "use" : "uses"}
                            </small>
                          </p>
                          <button type="button" onClick={() => void archiveReusableItem(item)}>
                            Archive
                          </button>
                          {item.kind === "PRESET" && (
                            <button type="button" onClick={() => void applyReusablePreset(item)} disabled={!selected}>
                              Apply to selected Passage
                            </button>
                          )}
                          {item.kind === "FRAGMENT" && (
                            <button
                              type="button"
                              onClick={() => void insertReusableFragment(item)}
                              disabled={!selected}
                            >
                              Insert into selected Chapter
                            </button>
                          )}
                          {item.kind === "CHAPTER_TEMPLATE" && (
                            <button type="button" onClick={() => void insertReusableFragment(item)}>
                              Insert as new Chapter
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                    <section className="installed-community-content" aria-label="Installed Community content">
                      <h4>Installed Community content</h4>
                      {!installedCommunityItems.length && (
                        <p>No clean, active installed Community templates or presets are available to this Creator.</p>
                      )}
                      <ul className="reusable-library-list">
                        {installedCommunityItems.map((item) => (
                          <li key={item.id}>
                            <p className="eyebrow">
                              {item.itemType.replaceAll("_", " ")} · Release {item.releaseVersion}
                            </p>
                            <strong>{item.title}</strong>
                            <p>
                              From {item.listingTitle}.{" "}
                              {item.updateState === "CURRENT"
                                ? "Installed release is current."
                                : "Installed copy has local changes."}
                            </p>
                            <small>
                              License:{" "}
                              {typeof item.license.key === "string" ? item.license.key : "recorded by Harborlight"}.
                              Attribution:{" "}
                              {item.attribution.length ? item.attribution.join(", ") : "recorded by Harborlight"}.
                            </small>
                            <p>
                              <small>
                                Insertion is unavailable: this accepted package stores no Shipwright authoring envelope.
                                Harborlight release and lineage remain read-only.
                              </small>
                            </p>
                          </li>
                        ))}
                      </ul>
                    </section>
                  </section>
                )}
              </aside>
              <section
                ref={canvas}
                id="studio-canvas"
                className="story-canvas"
                aria-label="Chronicle timeline"
                tabIndex={-1}
                style={{ zoom: canvasZoom }}
              >
                <header>
                  <div>
                    <p className="eyebrow">Chronicle flow</p>
                    <h2>
                      {draft.chapters.length} chapter{draft.chapters.length === 1 ? "" : "s"}
                    </h2>
                  </div>
                  <div className="studio-canvas-actions">
                    <StudioCanvasViewControls
                      zoom={canvasZoom}
                      onZoomChange={setCanvasZoom}
                      onFit={fitCanvas}
                      onPan={panCanvas}
                    />
                    <button
                      onClick={() =>
                        change((next) =>
                          next.chapters.push({
                            id: crypto.randomUUID(),
                            title: `Chapter ${next.chapters.length + 1}`,
                            subtitle: "",
                            description: "",
                            coverAssetId: null,
                            estimatedDuration: null,
                            isOptional: false,
                            metadata: {},
                            blocks: [],
                          }),
                        )
                      }
                    >
                      + {studioCopy.addChapter.value}
                    </button>
                  </div>
                </header>
                {draft.chapters.map((chapter, chapterIndex) => (
                  <motion.article
                    className="chapter-timeline"
                    id={`chapter-${chapter.id}`}
                    key={chapter.id}
                    layout={mode !== "reduced"}
                    transition={{ duration: layoutMotion.durationSeconds, ease: platformMotionEasing("layout") }}
                  >
                    <header>
                      <span>{String(chapterIndex + 1).padStart(2, "0")}</span>
                      <input
                        value={chapter.title}
                        aria-label={`Chapter ${chapterIndex + 1} title`}
                        onChange={(event) =>
                          change((next) => {
                            next.chapters[chapterIndex].title = event.target.value;
                          })
                        }
                      />
                      <div>
                        <button
                          onClick={() =>
                            setCollapsedChapters((items) =>
                              items.includes(chapter.id)
                                ? items.filter((id) => id !== chapter.id)
                                : [...items, chapter.id],
                            )
                          }
                          aria-expanded={!collapsedChapters.includes(chapter.id)}
                          aria-label={`${collapsedChapters.includes(chapter.id) ? "Expand" : "Collapse"} ${chapter.title}`}
                        >
                          {collapsedChapters.includes(chapter.id) ? "+" : "−"}
                        </button>
                        <button
                          disabled={chapterIndex === 0}
                          onClick={() =>
                            change((next) => {
                              const [item] = next.chapters.splice(chapterIndex, 1);
                              next.chapters.splice(chapterIndex - 1, 0, item);
                            })
                          }
                          aria-label="Move chapter up"
                        >
                          ↑
                        </button>
                        <button
                          disabled={chapterIndex === draft.chapters.length - 1}
                          onClick={() =>
                            change((next) => {
                              const [item] = next.chapters.splice(chapterIndex, 1);
                              next.chapters.splice(chapterIndex + 1, 0, item);
                            })
                          }
                          aria-label="Move chapter down"
                        >
                          ↓
                        </button>
                      </div>
                    </header>
                    {!collapsedChapters.includes(chapter.id) && (
                      <SortableContext
                        items={chapter.blocks.map((block) => block.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        <DropZone id={`drop:${chapterIndex}:0`} onDrop={(event) => drop(event, chapterIndex, 0)} />
                        {!chapter.blocks.length && <div className="empty-chapter">Drop the first Passage here.</div>}
                        {chapter.blocks.map((block, blockIndex) => {
                          const definition = data.registry.find((item) => item.type === block.blockType);
                          const graphNode = graphNodesById.get(block.id);
                          const graphState = graphNode
                            ? [
                                graphNode.isEntry ? "ENTRY" : "",
                                graphNode.isTerminal ? "TERMINAL" : "",
                                !graphNode.isReachable ? "UNREACHABLE" : "",
                                !graphNode.canReachTerminal ? "NO_TERMINAL_PATH" : "",
                                graphNode.stronglyConnectedComponent !== null ? "CYCLE" : "",
                                ...graphNode.annotations.map((annotation) => annotation.code),
                              ]
                                .filter(Boolean)
                                .join(" ")
                            : undefined;
                          return (
                            <SortableStoryBlock key={block.id} id={block.id}>
                              {(attributes, listeners) => (
                                <>
                                  <article
                                    {...attributes}
                                    {...listeners}
                                    role="group"
                                    aria-label={`Passage: ${block.title}`}
                                    className={`timeline-block ${selectedIds.includes(block.id) ? "selected" : ""}`}
                                    id={`block-${block.id}`}
                                    data-block-id={block.id}
                                    data-selection-count={selectedIds.length}
                                    data-validation-error={
                                      validation?.errors.some((issue) => issue.blockId === block.id)
                                        ? "true"
                                        : undefined
                                    }
                                    data-drydock-graph-state={graphState}
                                    tabIndex={0}
                                    onClick={(event) =>
                                      selectBlock(
                                        block.id,
                                        event.currentTarget,
                                        event.metaKey || event.ctrlKey,
                                        event.shiftKey,
                                      )
                                    }
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") {
                                        event.preventDefault();
                                        selectBlock(
                                          block.id,
                                          event.currentTarget,
                                          event.metaKey || event.ctrlKey,
                                          event.shiftKey,
                                        );
                                        return;
                                      }
                                      listeners?.onKeyDown?.(event);
                                    }}
                                  >
                                    <button
                                      className="timeline-selection-toggle"
                                      type="button"
                                      aria-label={`${selectedIds.includes(block.id) ? "Deselect" : "Select"} ${block.title}`}
                                      aria-pressed={selectedIds.includes(block.id)}
                                      onPointerDown={(event) => event.stopPropagation()}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        selectBlock(block.id, event.currentTarget, true);
                                      }}
                                    >
                                      {selectedIds.includes(block.id) ? "✓" : "+"}
                                    </button>
                                    <span className="drag-handle" aria-hidden="true">
                                      ⠿
                                    </span>
                                    <span className="block-icon" aria-hidden="true">
                                      {definition?.icon ?? "?"}
                                    </span>
                                    <div>
                                      <small>{definition?.displayName ?? block.blockType}</small>
                                      <strong>{block.title}</strong>
                                      <p>
                                        {String(
                                          block.configuration.heading ??
                                            block.configuration.prompt ??
                                            block.configuration.caption ??
                                            block.configuration.body ??
                                            definition?.description ??
                                            "",
                                        ).slice(0, 130)}
                                      </p>
                                      {graphNode && (
                                        <span className="drydock-graph-annotation" aria-label="Static graph analysis">
                                          {graphNode.isEntry ? "Entry. " : ""}
                                          {graphNode.isTerminal ? "Terminal. " : ""}
                                          {!graphNode.isReachable ? "Unreachable. " : ""}
                                          {!graphNode.canReachTerminal ? "No terminal path. " : ""}
                                          {graphNode.stronglyConnectedComponent !== null
                                            ? `Cycle group ${graphNode.stronglyConnectedComponent}. `
                                            : ""}
                                          {graphNode.annotations.length
                                            ? `Rules: ${graphNode.annotations.map((annotation) => annotation.code).join(", ")}.`
                                            : ""}
                                        </span>
                                      )}
                                    </div>
                                    <div className="block-move">
                                      <button
                                        disabled={blockIndex === 0}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          moveBlock(block.id, chapterIndex, blockIndex - 1);
                                        }}
                                        aria-label="Move Passage up"
                                      >
                                        ↑
                                      </button>
                                      <button
                                        disabled={
                                          blockIndex === chapter.blocks.length - 1 &&
                                          chapterIndex === draft.chapters.length - 1
                                        }
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          if (blockIndex < chapter.blocks.length - 1)
                                            moveBlock(block.id, chapterIndex, blockIndex + 2);
                                          else
                                            moveBlock(
                                              block.id,
                                              Math.min(chapterIndex + 1, draft.chapters.length - 1),
                                              0,
                                            );
                                        }}
                                        aria-label="Move Passage down"
                                      >
                                        ↓
                                      </button>
                                    </div>
                                  </article>
                                  <DropZone
                                    id={`drop:${chapterIndex}:${blockIndex + 1}`}
                                    onDrop={(event) => drop(event, chapterIndex, blockIndex + 1)}
                                  />
                                </>
                              )}
                            </SortableStoryBlock>
                          );
                        })}
                        <button className="chapter-add" onClick={() => addBlock("narrative", chapterIndex)}>
                          + {studioCopy.addPassage.value}
                        </button>
                        <Link className="chapter-add" href={`${puzzleUrl}&chapter=${encodeURIComponent(chapter.id)}`}>
                          Add Puzzle
                        </Link>
                      </SortableContext>
                    )}
                  </motion.article>
                ))}
              </section>
              <motion.aside
                aria-label="Passage inspector"
                className={`block-inspector ${selected ? "has-selection" : "empty"}`}
                data-inspector-state={selected ? "open" : "closed"}
                initial={false}
                animate={{
                  opacity: selected ? 1 : 0.74,
                  x: selected && mode !== "reduced" ? [stateMotion.distancePx, 0] : 0,
                }}
                transition={{ duration: stateMotion.durationSeconds, ease: platformMotionEasing("state") }}
              >
                {selected && selectedDefinition ? (
                  <>
                    {currentPuzzleId && (
                      <Link
                        className="brass-button"
                        href={`${puzzleUrl}&puzzle=${encodeURIComponent(currentPuzzleId)}`}
                      >
                        Open in Puzzle Workshop
                      </Link>
                    )}
                    {referencedPuzzles.length > 0 && (
                      <nav aria-label="Puzzle references">
                        <ul>
                          {referencedPuzzles.map(({ block, roles, arrivals }) => (
                            <li key={block.id}>
                              <Link href={`${puzzleUrl}&puzzle=${encodeURIComponent(block.id)}`}>{block.title}</Link>
                              {" · "}
                              {[...roles.map((role) => role.toLowerCase()), ...arrivals].join(", ")}
                            </li>
                          ))}
                        </ul>
                      </nav>
                    )}
                    <ContractAwareInspector
                      block={selected.block}
                      chapter={selected.chapter}
                      chapters={draft?.chapters ?? []}
                      registry={selectedDefinition}
                      assets={data.assets}
                      locations={data.locations}
                      artifacts={data.artifacts}
                      landfall={draft?.landfall ?? null}
                      validation={validation}
                      onChange={updateSelected}
                      onTitleChange={(title) =>
                        updateSelected((block) => {
                          block.title = title;
                        })
                      }
                      variableExplorer={variableExplorer}
                      onRequestVariables={() => void loadVariableExplorer()}
                      onRenameVariable={renameVariable}
                      onRequestMigration={(blockId) => void previewAndApplyMigration(blockId)}
                      initialFocusField={validationFocusField}
                      titleInputRef={inspectorTitle}
                      onClose={closeInspector}
                    />
                    <SpatialAttachment taleId={taleId} block={selected.block} onChange={updateSelected} />
                    {legacyInspectorFallbackEnabled && selected && selectedDefinition && data ? (
                      <>
                        <header>
                          <button
                            className="inspector-mobile-close"
                            onClick={closeInspector}
                            aria-label="Close Passage inspector"
                          >
                            ×
                          </button>
                          <p className="eyebrow">{selectedDefinition.displayName}</p>
                          <input
                            ref={inspectorTitle}
                            value={selected.block.title}
                            aria-label="Passage title"
                            onChange={(event) =>
                              updateSelected((block) => {
                                block.title = event.target.value;
                              })
                            }
                          />
                        </header>
                        <div className="inspector-fields">
                          {selectedDefinition.fields.map((field) => (
                            <Field
                              key={field.key}
                              field={field}
                              value={
                                field.key === "completionMode"
                                  ? (selected.block.completion.mode ?? selected.block.configuration.completionMode)
                                  : selected.block.configuration[field.key]
                              }
                              assets={data.assets}
                              locations={data.locations}
                              artifacts={data.artifacts}
                              onChange={(value) =>
                                updateSelected((block) => {
                                  if (field.key === "completionMode") {
                                    block.completion.mode = value;
                                    delete block.configuration.completionMode;
                                    delete block.configuration.verificationProvider;
                                  } else block.configuration[field.key] = value;
                                })
                              }
                            />
                          ))}
                          {selected.block.blockType === "imageTransformation" && (
                            <AlignmentEditor
                              value={selected.block.configuration.alignment}
                              assets={data.assets}
                              beforeId={String(selected.block.configuration.beforeAssetId ?? "")}
                              afterId={String(selected.block.configuration.afterAssetId ?? "")}
                              onChange={(value) =>
                                updateSelected((block) => {
                                  block.configuration.alignment = value;
                                })
                              }
                            />
                          )}
                          <fieldset className="journal-presentation-fields">
                            <legend>Player journal presentation</legend>
                            <label>
                              <span>Spread mode</span>
                              <select
                                value={String(selected.block.presentation.spreadMode ?? "")}
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    if (event.target.value) block.presentation.spreadMode = event.target.value;
                                    else delete block.presentation.spreadMode;
                                  })
                                }
                              >
                                <option value="">Automatic for this Passage type</option>
                                <option value="left">Left page</option>
                                <option value="right">Right page</option>
                                <option value="two-page">Two-page spread</option>
                                <option value="overlay">Physical insert</option>
                                <option value="cinematic">Cinematic expansion</option>
                              </select>
                            </label>
                            <label>
                              <span>Page-turn behavior</span>
                              <select
                                value={String(selected.block.presentation.pageTurnBehavior ?? "")}
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    if (event.target.value) block.presentation.pageTurnBehavior = event.target.value;
                                    else delete block.presentation.pageTurnBehavior;
                                  })
                                }
                              >
                                <option value="">Manual by default</option>
                                <option value="manual">Manual</option>
                                <option value="automatic">Automatic</option>
                                <option value="captain-triggered">Captain-triggered</option>
                                <option value="locked">Locked</option>
                              </select>
                            </label>
                            <label>
                              <span>Paper style</span>
                              <input
                                value={String(selected.block.presentation.paperStyle ?? "")}
                                placeholder="weathered"
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    block.presentation.paperStyle = event.target.value;
                                  })
                                }
                              />
                            </label>
                            <label>
                              <span>Ink style</span>
                              <input
                                value={String(selected.block.presentation.inkStyle ?? "")}
                                placeholder="midnight"
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    block.presentation.inkStyle = event.target.value;
                                  })
                                }
                              />
                            </label>
                          </fieldset>
                          <fieldset className="journal-presentation-fields shipwright-motion-fields">
                            <legend>Passage animation</legend>
                            <p>
                              These settings are saved with this Passage and play in the published journal.
                              Reduced-motion preferences always take priority for the Crew.
                            </p>
                            <label data-inspector-field="transitionIn">
                              <span>Opening animation</span>
                              <select
                                value={String(selected.block.presentation.transitionIn ?? "fade")}
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    block.presentation.transitionIn = event.target.value;
                                  })
                                }
                              >
                                {storyMotionPresets.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    {preset.label} — {preset.description}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label data-inspector-field="transitionOut">
                              <span>Leaving animation</span>
                              <select
                                value={String(selected.block.presentation.transitionOut ?? "minimize")}
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    block.presentation.transitionOut = event.target.value;
                                  })
                                }
                              >
                                {storyMotionPresets.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    {preset.label} — {preset.description}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label data-inspector-field="backgroundScene">
                              <span>While this Passage is active</span>
                              <select
                                value={readStayStoryMotion(selected.block.presentation.backgroundScene) ?? ""}
                                onChange={(event) =>
                                  updateSelected((block) => {
                                    if (event.target.value)
                                      block.presentation.backgroundScene = `shipwright-stay:${event.target.value}`;
                                    else delete block.presentation.backgroundScene;
                                  })
                                }
                              >
                                <option value="">Keep the journal&apos;s natural resting state</option>
                                {storyMotionPresets.map((preset) => (
                                  <option key={preset.id} value={preset.id}>
                                    {preset.label} — {preset.description}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </fieldset>
                          <label>
                            <span>Private creator notes</span>
                            <textarea
                              rows={5}
                              value={selected.block.creatorNotes ?? ""}
                              onChange={(event) =>
                                updateSelected((block) => {
                                  block.creatorNotes = event.target.value;
                                })
                              }
                            />
                          </label>
                        </div>
                      </>
                    ) : null}
                    <div className="inspector-danger">
                      <button
                        onClick={() => {
                          const id = selected.block.id;
                          change((next) => {
                            const chapter = next.chapters.find((item) => item.id === selected.chapter.id);
                            if (chapter) {
                              const source = chapter.blocks.find((item) => item.id === id);
                              if (source)
                                chapter.blocks.splice(chapter.blocks.indexOf(source) + 1, 0, {
                                  ...clone(source),
                                  id: crypto.randomUUID(),
                                  title: `${source.title} Copy`,
                                });
                            }
                          });
                        }}
                      >
                        Duplicate Passage
                      </button>
                      <button onClick={() => void deleteSelectedAuthoritatively()}>Delete Passage</button>
                    </div>
                  </>
                ) : (
                  <div className="inspector-empty">
                    <span>☞</span>
                    <h2>Select a Passage</h2>
                    <p>Its content, presentation, verification, assets, and private notes will appear here.</p>
                  </div>
                )}
              </motion.aside>
            </div>
            <DragOverlay dropAnimation={mode === "reduced" ? null : undefined}>
              {activeDragId && (
                <div className="studio-drag-overlay" aria-hidden="true">
                  <span>Move</span>
                  <strong>{activeDragLabel ?? "Passage"}</strong>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        )}
        {previewBlock && selected && (
          <div className="block-preview-backdrop" role="presentation" onMouseDown={() => setPreviewBlock(false)}>
            <section
              ref={puzzlePreviewOpen ? puzzlePreviewDialog : undefined}
              className="block-preview-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="block-preview-title"
              onMouseDown={(event) => event.stopPropagation()}
              onKeyDown={
                puzzlePreviewOpen
                  ? (event) => {
                      if (event.key === "Escape") {
                        event.stopPropagation();
                        setPreviewBlock(false);
                        return;
                      }
                      if (event.key !== "Tab") return;
                      const controls = [
                        ...event.currentTarget.querySelectorAll<HTMLElement>(
                          "button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex='0']",
                        ),
                      ].filter((control) => control.getClientRects().length);
                      const first = controls[0];
                      const last = controls.at(-1);
                      if (event.shiftKey ? event.target === first : event.target === last) {
                        event.preventDefault();
                        (event.shiftKey ? last : first)?.focus();
                      }
                    }
                  : undefined
              }
            >
              <header>
                <div>
                  <p className="eyebrow">Preview Voyage</p>
                  <h2 id="block-preview-title">{selected.block.title}</h2>
                </div>
                <button onClick={() => setPreviewBlock(false)} aria-label="Close Passage preview">
                  ×
                </button>
              </header>
              <div className="block-preview-toolbar">
                <div role="group" aria-label="Preview viewport">
                  <button
                    className={previewViewport === "desktop" ? "active" : ""}
                    onClick={() => setPreviewViewport("desktop")}
                  >
                    Desktop
                  </button>
                  <button
                    className={previewViewport === "tablet" ? "active" : ""}
                    onClick={() => setPreviewViewport("tablet")}
                  >
                    Tablet
                  </button>
                  <button
                    className={previewViewport === "mobile" ? "active" : ""}
                    onClick={() => setPreviewViewport("mobile")}
                  >
                    Mobile
                  </button>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={previewReducedMotion}
                    onChange={(event) => setPreviewReducedMotion(event.target.checked)}
                  />
                  Reduced motion
                </label>
                <button onClick={() => setPreviewReplay((value) => value + 1)}>Replay Passage</button>
              </div>
              <div
                className={`block-preview-viewport ${previewViewport} ${previewReducedMotion ? "reduced-motion" : ""}`}
              >
                <PublishedBlockView
                  key={previewReplay}
                  block={selected.block}
                  assets={data.assets.map((asset) => ({
                    id: asset.id,
                    displayName: asset.displayName,
                    url: `/api/media/${asset.id}?variant=PREVIEW&version=draft:${data.draft.id}`,
                  }))}
                />
              </div>
              <aside className="block-preview-validation">
                <strong>Validation</strong>
                {validation ? (
                  [...validation.errors, ...validation.warnings].filter((issue) => issue.blockId === selected.block.id)
                    .length ? (
                    [...validation.errors, ...validation.warnings]
                      .filter((issue) => issue.blockId === selected.block.id)
                      .map((issue, index) => <p key={`${issue.message}-${index}`}>{issue.message}</p>)
                  ) : (
                    <p>No issue was reported for this Passage in the last draft validation.</p>
                  )
                ) : (
                  <p>Run Validate Chronicle to show schema and connection issues beside this preview.</p>
                )}
              </aside>
            </section>
          </div>
        )}
        {initialSection === "puzzles" && (
          <PuzzleWorkshop
            taleId={taleId}
            chapters={draft.chapters}
            chapterId={initialPuzzleChapterId}
            selected={currentPuzzleId && selected ? selected : undefined}
            onSelect={(id) => {
              setSelectedId(id);
              setSelectedIds([id]);
            }}
            onCreate={(chapterIndex, starter, title) =>
              addBlock("sequencePuzzle", chapterIndex, undefined, { starter, title })
            }
            onChange={updateSelected}
            onDuplicate={duplicateWorkshopPuzzle}
            library={{
              items: reusableItems.filter((item) => item.kind === "PRESET" && item.tags.includes("puzzle-workshop")),
              loading: reusableLoading,
              error: reusableError,
              onOpen: loadReusableItems,
              onSave: async () => {
                setReusableLoading(true);
                try {
                  await saveSelectedAsPreset(true);
                } catch {
                  setReusableError("The puzzle could not be saved as a starter. Try again.");
                } finally {
                  setReusableLoading(false);
                }
              },
              onInsert: insertWorkshopStarter,
              onInspect: async (itemId) => (await readWorkshopStarter(itemId)).definition,
            }}
            onPreview={() => setPreviewBlock(true)}
            onPlay={() => {
              if (currentPuzzleId) void preview(currentPuzzleId);
            }}
          />
        )}
        {initialSection === "trials" && (
          <>
            <DrydockLaunchGate taleId={taleId} csrfToken={data.csrfToken} onReadinessChange={setLaunchGateStatus} />
            <DrydockCompatibilityPanel taleId={taleId} csrfToken={data.csrfToken} />
            <DrydockScenarioLab taleId={taleId} csrfToken={data.csrfToken} />
          </>
        )}
        {initialSection === "landfall" && (
          <LandfallWorkspace
            taleId={taleId}
            draftId={data.draft.id}
            sourceVersion={data.draft.autosaveVersion}
            csrfToken={data.csrfToken}
            unsaved={dirty}
            chapterOptions={draft.chapters.map((chapter) => ({
              id: chapter.id,
              title: chapter.title,
              blocks: chapter.blocks.map((block) => ({ id: block.id, title: block.title })),
            }))}
            definition={draft.landfall ?? null}
            assets={data.assets}
            locations={data.locations}
            taleVisibility={draft.tale.visibility}
            onChange={(landfall) =>
              change((next) => {
                next.landfall = landfall;
              })
            }
          />
        )}
        {initialSection === "assets" && (
          <LibraryPanel
            title="Asset Library"
            eyebrow="Reusable media"
            action={
              <>
                <button onClick={() => setAssetDrawer(true)}>Upload media</button>
                <button onClick={() => void libraryAction("collection", "create")}>New collection</button>
              </>
            }
          >
            <div className="asset-search">
              <input
                value={assetSearch}
                onChange={(event) => setAssetSearch(event.target.value)}
                placeholder="Search names, tags, and roles"
              />
              <span>{filteredAssets.length} assets</span>
            </div>
            <div className="asset-filters" aria-label="Asset filters">
              <select
                value={assetMedia}
                onChange={(event) => setAssetMedia(event.target.value)}
                aria-label="Media type"
              >
                <option value="ALL">All media</option>
                {[...new Set(data.assets.map((asset) => asset.mediaType))].map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
              <select
                value={assetContext}
                onChange={(event) => setAssetContext(event.target.value)}
                aria-label="Used by"
              >
                <option value="ALL">Any context</option>
                <option value="TALE">Chronicle cover</option>
                <option value="CHAPTER">Chapter / Passage</option>
                <option value="LOCATION">Waypoint</option>
                <option value="ARTIFACT">Artifact</option>
              </select>
              <select value={assetRole} onChange={(event) => setAssetRole(event.target.value)} aria-label="Asset role">
                <option value="ALL">All roles</option>
                {[...new Set(data.assets.flatMap((asset) => asset.roles))].sort().map((role) => (
                  <option key={role}>{role}</option>
                ))}
              </select>
              <select value={assetTag} onChange={(event) => setAssetTag(event.target.value)} aria-label="Asset tag">
                <option value="ALL">All tags</option>
                {[...new Set(data.assets.flatMap((asset) => asset.tags))].sort().map((tag) => (
                  <option key={tag}>{tag}</option>
                ))}
              </select>
              <select
                value={assetCollection}
                onChange={(event) => setAssetCollection(event.target.value)}
                aria-label="Collection"
              >
                <option value="ALL">All collections</option>
                {data.collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </select>
              <select
                value={assetUsage}
                onChange={(event) => setAssetUsage(event.target.value)}
                aria-label="Asset usage"
              >
                <option value="ALL">All usage</option>
                <option value="RECENT">Recently added</option>
                <option value="USED">Used</option>
                <option value="UNUSED">Unused</option>
              </select>
            </div>
            <div className="asset-grid">
              {filteredAssets.slice(0, assetLimit).map((asset) => (
                <article key={asset.id}>
                  {asset.mediaType === "IMAGE" ? (
                    <ResilientImage
                      loading="lazy"
                      src={`/api/media/${asset.id}?variant=THUMBNAIL`}
                      alt=""
                      fallbackLabel={`${asset.displayName} thumbnail unavailable`}
                    />
                  ) : (
                    <div className="asset-kind">{asset.mediaType}</div>
                  )}
                  <h3>{asset.displayName}</h3>
                  <p>{asset.width && asset.height ? `${asset.width} × ${asset.height}` : asset.mimeType}</p>
                  <div>
                    {asset.roles.map((role) => (
                      <span key={role}>{role}</span>
                    ))}
                    {asset.tags.map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </div>
                  <div className="asset-card-actions">
                    <button onClick={() => void editAsset(asset)}>Edit metadata</button>
                    <button onClick={() => void showAssetUsages(asset)}>View usages</button>
                    <a href={`/api/media/${asset.id}?variant=ORIGINAL&download=1`}>Download original</a>
                    <label className="asset-replace">
                      Replace file
                      <input type="file" onChange={(event) => void replaceAsset(asset, event.target.files)} />
                    </label>
                  </div>
                  <button
                    onClick={async () => {
                      if (
                        !(await requestAction({
                          title: `Archive ${asset.displayName}?`,
                          detail:
                            "Referenced assets remain protected and will be reported instead of silently removed.",
                          confirmLabel: "Archive Asset",
                          destructive: true,
                        }))
                      )
                        return;
                      const response = await fetch(`/api/studio/assets/${asset.id}`, {
                        method: "DELETE",
                        headers: { "x-csrf-token": data.csrfToken },
                      });
                      const body = (await response.json()) as { usages?: Array<{ label: string }>; error?: string };
                      if (!response.ok)
                        setError(
                          body.usages?.length
                            ? `Still used by: ${body.usages.map((item) => item.label).join(", ")}`
                            : (body.error ?? "Could not archive asset."),
                        );
                      else await load();
                    }}
                  >
                    Archive
                  </button>
                </article>
              ))}
            </div>
            {assetLimit < filteredAssets.length && (
              <button className="asset-show-more" onClick={() => setAssetLimit((value) => value + 24)}>
                Show 24 more assets
              </button>
            )}
            <h3>Collections</h3>
            <div className="record-list">
              {data.collections.map((item) => (
                <article key={item.id}>
                  <strong>{item.name}</strong>
                  <span>{item.collectionType}</span>
                  <button onClick={() => void libraryAction("collection", "update", item.id)}>Edit</button>
                  <button onClick={() => void libraryAction("collection", "archive", item.id)}>Delete</button>
                </article>
              ))}
            </div>
          </LibraryPanel>
        )}
        {initialSection === "locations" && (
          <LibraryPanel
            title="Waypoints"
            eyebrow="Destinations and verification references"
            action={<button onClick={() => void libraryAction("location", "create")}>Create Waypoint</button>}
          >
            <p className="panel-note">
              Reference and negative-reference collections can be prepared now for the future vision helper. Recognition
              is not active in Phase 1.
            </p>
            <div className="library-filters">
              <input
                type="search"
                value={librarySearch}
                onChange={(event) => setLibrarySearch(event.target.value)}
                placeholder="Search Waypoints"
              />
              <select value={librarySort} onChange={(event) => setLibrarySort(event.target.value as "name" | "region")}>
                <option value="name">Sort by name</option>
                <option value="region">Sort by region</option>
              </select>
            </div>
            <div className="record-grid">
              {filteredLocations.map((item) => (
                <article key={item.id}>
                  <p className="card-kicker">{item.region || "Uncharted region"}</p>
                  <h3>{item.name}</h3>
                  <p>{item.playerFacingDescription || "No player-facing description yet."}</p>
                  <small>
                    {item.referenceCollectionId ? "Reference collection assigned" : "No verification references"}
                  </small>
                  <small>Used by {recordUsageCount(item.id)} Passages</small>
                  <button onClick={() => void libraryAction("location", "update", item.id)}>Edit Waypoint</button>
                  <button onClick={() => void libraryAction("location", "create", item.id)}>Duplicate</button>
                  <button onClick={() => void libraryAction("location", "archive", item.id)}>Archive</button>
                </article>
              ))}
            </div>
          </LibraryPanel>
        )}
        {initialSection === "artifacts" && (
          <LibraryPanel
            title="Artifacts"
            eyebrow="Lore and collection rewards"
            action={<button onClick={() => void libraryAction("artifact", "create")}>Create artifact</button>}
          >
            <div className="library-filters">
              <input
                type="search"
                value={librarySearch}
                onChange={(event) => setLibrarySearch(event.target.value)}
                placeholder="Search artifacts"
              />
              <select value={librarySort} onChange={(event) => setLibrarySort(event.target.value as "name" | "region")}>
                <option value="name">Sort by name</option>
              </select>
            </div>
            <div className="record-grid">
              {filteredArtifacts.map((item) => (
                <article key={item.id}>
                  <p className="card-kicker">{item.ordinaryGameObjectLabel || "Artifact"}</p>
                  <h3>{item.name}</h3>
                  <p>{item.shortDescription || item.loreDescription || "No lore has been written."}</p>
                  <small>Used by {recordUsageCount(item.id)} Passages</small>
                  <button onClick={() => void libraryAction("artifact", "update", item.id)}>Edit</button>
                  <button onClick={() => void libraryAction("artifact", "create", item.id)}>Duplicate</button>
                  <button onClick={() => void libraryAction("artifact", "archive", item.id)}>Archive</button>
                </article>
              ))}
            </div>
          </LibraryPanel>
        )}
        {initialSection === "versions" && (
          <LibraryPanel title="Version history" eyebrow="Immutable releases">
            <ShipwrightPublishingReview
              taleId={taleId}
              csrfToken={data.csrfToken}
              savedAt={data.draft.savedAt}
              onSave={() => (draft ? save(draft, false) : Promise.resolve(false))}
              onPublish={(notes) => publish(notes)}
              publishState={publishState}
              publishError={publicationError}
              receipt={publicationReceipt}
              onPreviewPublished={previewPublishedEdition}
            />
            <div id="published-version-history" className="version-list">
              {!data.versions.length && <p>No published Version exists yet.</p>}
              {data.versions.map((version) => (
                <motion.article
                  key={version.id}
                  layout={mode !== "reduced"}
                  data-version-lock="immutable"
                  transition={{ duration: layoutMotion.durationSeconds, ease: platformMotionEasing("layout") }}
                >
                  <span className={version.isCurrent ? "current" : ""}>v{version.versionLabel}</span>
                  <div>
                    <strong>{new Date(version.publishedAt).toLocaleString()}</strong>
                    <p>{version.releaseNotes || "No release notes."}</p>
                    <small className="immutable-version-lock" aria-label="Immutable published Version">
                      <span aria-hidden="true">◆</span> Immutable release
                    </small>
                  </div>
                  <small>
                    {version.activeSessions} active Voyage{version.activeSessions === 1 ? "" : "s"}
                  </small>
                  {version.activeSessions > 0 ? (
                    <p className="version-active-voyage-note">
                      Active Voyages remain pinned to this immutable Version until their own journey concludes.
                    </p>
                  ) : null}
                  <div className="version-actions">
                    <button onClick={() => void versionAction(version, "preview")}>Preview release</button>
                    <button onClick={() => void versionAction(version, "restore")}>Copy into new draft</button>
                    <button onClick={() => void versionAction(version, "fork")}>Create new Chronicle</button>
                    {!version.isCurrent && (
                      <button onClick={() => void compareVersion(version)}>Compare to current</button>
                    )}
                  </div>
                </motion.article>
              ))}
            </div>
            {versionComparison && (
              <TideglassStudioComparison
                comparison={versionComparison}
                versionLabels={Object.fromEntries(data.versions.map((version) => [version.id, version.versionLabel]))}
                onClose={() => setVersionComparison(null)}
              />
            )}
          </LibraryPanel>
        )}
        {(assetDrawer || initialSection === "assets") && (
          <aside className={`asset-drawer ${assetDrawer ? "open" : "page-open"}`} aria-label="Asset drawer">
            <header>
              <div>
                <p className="eyebrow">Media hold</p>
                <h2>Upload and reuse assets</h2>
              </div>
              <button onClick={() => setAssetDrawer(false)} aria-label="Close asset drawer">
                ×
              </button>
            </header>
            <label
              className="upload-drop"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void upload(event.dataTransfer.files);
              }}
            >
              <input
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/avif,video/mp4,video/webm,audio/mpeg,audio/ogg,audio/wav,application/pdf"
                onChange={(event) => void upload(event.target.files)}
              />
              <strong>Drop files or choose from this device</strong>
              <span>Originals are preserved; image thumbnails and player variants are generated.</span>
            </label>
            <AnimatePresence initial={false}>
              {uploadEntries.length > 0 && (
                <motion.ul
                  className="upload-progress-list"
                  aria-label="File upload progress"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  {uploadEntries.map((entry) => (
                    <motion.li key={entry.id} layout={mode !== "reduced"} data-upload-state={entry.state}>
                      <span>
                        <strong>{entry.name}</strong>
                        <small>{entry.detail ?? entry.state}</small>
                      </span>
                      {entry.state === "uploading" ? (
                        <progress aria-label={`${entry.name} uploading`} />
                      ) : entry.state === "ready" ? (
                        <progress aria-label={`${entry.name} ready`} max={1} value={1} />
                      ) : (
                        <span aria-hidden="true">{entry.state === "failed" ? "!" : "·"}</span>
                      )}
                    </motion.li>
                  ))}
                </motion.ul>
              )}
            </AnimatePresence>
            <div className="drawer-filters">
              <input
                type="search"
                value={assetSearch}
                onChange={(event) => setAssetSearch(event.target.value)}
                placeholder="Search media"
              />
              <select
                value={assetUsage}
                onChange={(event) => setAssetUsage(event.target.value)}
                aria-label="Drawer usage filter"
              >
                <option value="ALL">All media</option>
                <option value="RECENT">Recent</option>
                <option value="UNUSED">Unused</option>
              </select>
              <select
                value={assetCollection}
                onChange={(event) => setAssetCollection(event.target.value)}
                aria-label="Drawer collection filter"
              >
                <option value="ALL">All collections</option>
                {data.collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="drawer-assets">
              {filteredAssets.slice(0, 24).map((asset) => (
                <button
                  key={asset.id}
                  className={placedAssetId === asset.id ? "asset-placed" : ""}
                  data-placement-state={placedAssetId === asset.id ? "placed" : "ready"}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(
                      "application/x-chronicle-asset",
                      JSON.stringify({ id: asset.id, mediaType: asset.mediaType }),
                    );
                  }}
                  onClick={() => {
                    const readyForPlacement = asset.variants.some((variant) => variant.processingState === "READY");
                    if (selected && readyForPlacement) {
                      updateSelected((block) => {
                        const firstAssetField = selectedDefinition?.fields.find(
                          (field) =>
                            field.kind === "asset" &&
                            (!field.mediaTypes?.length || field.mediaTypes.includes(asset.mediaType)),
                        );
                        if (firstAssetField) block.configuration[firstAssetField.key] = asset.id;
                      });
                      setPlacedAssetId(asset.id);
                    }
                  }}
                  disabled={!asset.variants.some((variant) => variant.processingState === "READY")}
                >
                  <span>
                    {asset.mediaType === "IMAGE" ? (
                      <ResilientImage
                        loading="lazy"
                        src={`/api/media/${asset.id}?variant=THUMBNAIL`}
                        alt=""
                        fallbackLabel={`${asset.displayName} thumbnail unavailable`}
                      />
                    ) : (
                      asset.mediaType
                    )}
                  </span>
                  <strong>{asset.displayName}</strong>
                  <small>
                    {asset.variants.some((variant) => variant.processingState === "READY")
                      ? placedAssetId === asset.id
                        ? "Placed in selected field"
                        : "Ready for placement"
                      : "Processing"}
                  </small>
                </button>
              ))}
            </div>
          </aside>
        )}
        <StudioCommandPalette open={commandPaletteOpen} commands={studioCommands} onClose={closeCommandPalette} />
      </motion.main>
      {dialog}
    </>
  );
}

function DraggableLibraryItem({ item, onAdd }: { item: RegistryItem; onAdd: () => void }) {
  const { attributes, isDragging, listeners, setNodeRef, transform } = useDraggable({
    id: `library:${item.type}`,
    data: { kind: "library", type: item.type },
    attributes: { roleDescription: "sortable Passage" },
  });
  return (
    <article className={isDragging ? "dnd-dragging" : ""}>
      <button
        type="button"
        ref={setNodeRef}
        className="block-library-drag-handle"
        style={{ transform: CSS.Translate.toString(transform) }}
        {...attributes}
        {...listeners}
      >
        <span aria-hidden="true">{item.icon}</span>
        <span>
          <strong>{item.displayName}</strong>
          <small>{item.description}</small>
        </span>
      </button>
      <button onClick={onAdd} aria-label={`Add ${item.displayName} to first chapter`}>
        Add
      </button>
    </article>
  );
}

function SortableStoryBlock({
  id,
  children,
}: {
  id: string;
  children: (attributes: DraggableAttributes, listeners: DraggableSyntheticListeners | undefined) => React.ReactNode;
}) {
  const { mode } = useMotionMode();
  const layoutMotion = resolvePlatformMotionToken("layout", mode);
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      className={isDragging ? "dnd-dragging" : ""}
      data-dnd-transform-owner="true"
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <motion.div
        className="post-drop-layout-wrapper"
        data-post-drop-layout-wrapper="true"
        layout={!isDragging && mode !== "reduced"}
        transition={{ duration: layoutMotion.durationSeconds, ease: platformMotionEasing("layout") }}
      >
        {children(attributes, listeners)}
      </motion.div>
    </div>
  );
}

function DropZone({ id, onDrop }: { id: string; onDrop: (event: React.DragEvent) => void }) {
  const { isOver, setNodeRef } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`timeline-drop ${isOver ? "dnd-over" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === "copy" ? "copy" : "move";
      }}
      onDrop={onDrop}
    >
      <span>Drop here</span>
    </div>
  );
}

function Field({
  field,
  value,
  assets,
  locations,
  artifacts,
  onChange,
}: {
  field: InspectorField;
  value: unknown;
  assets: Asset[];
  locations: LibraryRecord[];
  artifacts: LibraryRecord[];
  onChange: (value: unknown) => void;
}) {
  const fieldTarget = { "data-inspector-field": field.key };
  const label = (
    <span>
      {field.label}
      {field.required && <b aria-label="required"> *</b>}
    </span>
  );
  if (field.kind === "textarea")
    return (
      <label {...fieldTarget}>
        {label}
        <textarea rows={5} value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />
        {field.help && <small>{field.help}</small>}
      </label>
    );
  if (field.kind === "boolean")
    return (
      <label className="check-field" {...fieldTarget}>
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        {label}
      </label>
    );
  if (field.kind === "number")
    return (
      <label {...fieldTarget}>
        {label}
        <input
          type="number"
          value={typeof value === "number" ? value : ""}
          onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        />
      </label>
    );
  if (field.kind === "select")
    return (
      <label {...fieldTarget}>
        {label}
        <select value={String(value ?? "")} onChange={(event) => onChange(event.target.value)}>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );
  if (field.kind === "asset")
    return (
      <label
        {...fieldTarget}
        className="asset-field-drop"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("application/x-chronicle-asset")) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          try {
            const dropped = JSON.parse(event.dataTransfer.getData("application/x-chronicle-asset")) as {
              id?: string;
              mediaType?: string;
            };
            if (
              dropped.id &&
              assets.some(
                (asset) =>
                  asset.id === dropped.id && (!field.mediaTypes?.length || field.mediaTypes.includes(asset.mediaType)),
              )
            )
              onChange(dropped.id);
          } catch {}
        }}
      >
        {label}
        <select value={String(value ?? "")} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">No asset selected</option>
          {assets
            .filter((asset) => !field.mediaTypes?.length || field.mediaTypes.includes(asset.mediaType))
            .map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.displayName} · {asset.mediaType.toLocaleLowerCase()}
              </option>
            ))}
        </select>
        <small>Choose an asset or drag one here from the media drawer.</small>
      </label>
    );
  if (field.kind === "location" || field.kind === "artifact") {
    const records = field.kind === "location" ? locations : artifacts;
    const recordLabel = field.kind === "location" ? "Waypoint" : "Artifact";
    return (
      <label {...fieldTarget}>
        {label}
        <select value={String(value ?? "")} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">Choose {recordLabel}</option>
          {records.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (field.kind === "json" && (field.key === "acceptedAnswers" || field.key === "hints"))
    return (
      <StringListField
        label={label}
        values={Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []}
        itemLabel={field.key === "acceptedAnswers" ? "Answer" : "Hint"}
        onChange={onChange}
      />
    );
  if (field.kind === "json" && field.key === "choices")
    return <ChoiceListField label={label} value={value} onChange={onChange} />;
  if (field.kind === "json")
    return (
      <fieldset className="structured-list-field" disabled {...fieldTarget}>
        <legend>{label}</legend>
        <p>This advanced field needs a governed structured editor before it can be changed here.</p>
      </fieldset>
    );
  return (
    <label {...fieldTarget}>
      {label}
      <input value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} />
      {field.help && <small>{field.help}</small>}
    </label>
  );
}

function StringListField({
  label,
  values,
  itemLabel,
  onChange,
}: {
  label: React.ReactNode;
  values: string[];
  itemLabel: string;
  onChange: (value: unknown) => void;
}) {
  return (
    <fieldset className="structured-list-field">
      <legend>{label}</legend>
      {values.length ? (
        <ol>
          {values.map((value, index) => (
            <li key={`${itemLabel}-${index}`}>
              <label>
                {itemLabel} {index + 1}
                <input
                  value={value}
                  onChange={(event) =>
                    onChange(values.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))
                  }
                />
              </label>
              <button type="button" onClick={() => onChange(values.filter((_, itemIndex) => itemIndex !== index))}>
                Remove {itemLabel.toLocaleLowerCase()}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p>No {itemLabel.toLocaleLowerCase()}s have been added.</p>
      )}
      <button type="button" onClick={() => onChange([...values, ""])}>
        Add {itemLabel.toLocaleLowerCase()}
      </button>
    </fieldset>
  );
}

function ChoiceListField({
  label,
  value,
  onChange,
}: {
  label: React.ReactNode;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const choices = Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
      )
    : [];
  return (
    <fieldset className="structured-list-field">
      <legend>{label}</legend>
      <p className="field-help">Name each Crew choice here. Passage connections own its destination.</p>
      <ol>
        {choices.map((choice, index) => (
          <li key={String(choice.id ?? `choice-${index}`)}>
            <label>
              Choice {index + 1}
              <input
                value={String(choice.label ?? "")}
                onChange={(event) =>
                  onChange(
                    choices.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, label: event.target.value } : item,
                    ),
                  )
                }
              />
            </label>
            <small>{choice.targetBlockId ? "Connected to a Passage" : "Needs a Passage connection"}</small>
            <button
              type="button"
              disabled={choices.length <= 2}
              onClick={() => onChange(choices.filter((_, itemIndex) => itemIndex !== index))}
            >
              Remove choice
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        onClick={() =>
          onChange([
            ...choices,
            { id: `choice-${crypto.randomUUID()}`, label: `Choice ${choices.length + 1}`, targetBlockId: "" },
          ])
        }
      >
        Add choice
      </button>
    </fieldset>
  );
}

function AlignmentEditor({
  value,
  assets,
  beforeId,
  afterId,
  onChange,
}: {
  value: unknown;
  assets: Asset[];
  beforeId: string;
  afterId: string;
  onChange: (value: JsonObject) => void;
}) {
  const alignment =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as JsonObject)
      : { x: 0, y: 0, scale: 1, rotation: 0, opacity: 50, focalX: 50, focalY: 50 };
  const before = assets.find((asset) => asset.id === beforeId);
  const after = assets.find((asset) => asset.id === afterId);
  const set = (key: string, next: number) => onChange({ ...alignment, [key]: next });
  return (
    <fieldset className="alignment-editor">
      <legend>Before / after alignment</legend>
      <div className="alignment-stage">
        {before && (
          <ResilientImage
            src={`/api/media/${before.id}?variant=PREVIEW`}
            alt="Before alignment reference"
            fallbackLabel="Before reference unavailable"
          />
        )}
        {after && (
          <ResilientImage
            src={`/api/media/${after.id}?variant=PREVIEW`}
            alt="After alignment reference"
            fallbackLabel="After reference unavailable"
            style={{
              opacity: Number(alignment.opacity ?? 50) / 100,
              transform: `translate(${Number(alignment.x ?? 0)}px, ${Number(alignment.y ?? 0)}px) scale(${Number(alignment.scale ?? 1)}) rotate(${Number(alignment.rotation ?? 0)}deg)`,
            }}
          />
        )}
      </div>
      {(
        [
          ["opacity", 0, 100, 1],
          ["x", -200, 200, 1],
          ["y", -200, 200, 1],
          ["scale", 0.5, 2, 0.01],
          ["rotation", -20, 20, 0.5],
        ] as const
      ).map(([key, min, max, step]) => (
        <label key={key}>
          <span>
            {key} <b>{String(alignment[key] ?? (key === "scale" ? 1 : 0))}</b>
          </span>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={Number(alignment[key] ?? (key === "scale" ? 1 : 0))}
            onChange={(event) => set(key, Number(event.target.value))}
          />
        </label>
      ))}
      <button
        type="button"
        onClick={() => onChange({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 50, focalX: 50, focalY: 50 })}
      >
        Reset alignment
      </button>
    </fieldset>
  );
}

function LibraryPanel({
  title,
  eyebrow,
  action,
  children,
}: {
  title: string;
  eyebrow: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="editor-single-panel library-panel">
      <header>
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
