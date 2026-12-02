import { validatePublishedSpatialMoments } from "@/parallax/publication";
import type { DrydockValidationReport } from "@/drydock/reports";
import type { LandfallDefinition } from "@/landfall/schema";
import { validateLandfallDefinition } from "@/landfall/definition";

export type JsonObject = Record<string, unknown>;

export type InspectorField = {
  key: string;
  label: string;
  kind: "text" | "textarea" | "number" | "boolean" | "select" | "asset" | "location" | "artifact" | "json";
  required?: boolean;
  help?: string;
  options?: Array<{ value: string; label: string }>;
  mediaTypes?: string[];
};

export type StudioBlockInput = {
  id: string;
  blockType: string;
  title: string;
  internalLabel?: string | null;
  configuration: JsonObject;
  presentation?: JsonObject;
  completion?: JsonObject;
  creatorNotes?: string | null;
  isEnabled?: boolean;
  schemaVersion?: number;
  /** Canonical BlockConnection mirrors this legacy pointer; Drydock validates disagreement. */
  nextBlockId?: string | null;
  /** Canonical edge authority. Studio must round-trip these rather than recreating them from legacy mirrors. */
  connections?: Array<{
    targetBlockId: string;
    connectionType: string;
    label?: string | null;
    conditionExpression?: string | null;
    orderIndex?: number;
  }>;
};

export type StudioChapterInput = {
  id: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  coverAssetId?: string | null;
  estimatedDuration?: number | null;
  isOptional?: boolean;
  metadata?: JsonObject;
  blocks: StudioBlockInput[];
};

export type StudioDraftInput = {
  autosaveVersion: number;
  /** When supplied, Landfall participates in the same Studio autosave revision. */
  landfall?: unknown;
  tale: {
    title: string;
    slug: string;
    subtitle?: string | null;
    shortDescription?: string | null;
    longDescription?: string | null;
    coverAssetId?: string | null;
    theme?: string;
    visibility?: string;
    playerCountMin?: number;
    playerCountMax?: number;
    estimatedDuration?: number | null;
    contentWarnings?: string | null;
  };
  chapters: StudioChapterInput[];
  reusableUsage?: {
    itemId: string;
    versionId: string;
    sourceKind: string;
    insertedBlockIds: string[];
    insertedChapterIds: string[];
    provenance: { sourceOwnerId: string; sourceItemId?: string; sourceVersionId?: string; modified: boolean };
  };
};

export type ValidationIssue = {
  spatialStudioHref?: string;
  severity: "error" | "warning";
  code: string;
  message: string;
  /** Drydock category is present for static issues; legacy Studio checks omit it. */
  category?: string;
  remediation?: string;
  chapterId?: string;
  blockId?: string;
  assetId?: string;
  field?: string;
};

export type DraftValidationResult = {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  checkedAt: string;
  /** Latest exact-source Drydock receipt; persisted with the draft validation summary. */
  drydockReport?: DrydockValidationReport;
};

export type PublishedBlock = StudioBlockInput & {
  chapterId: string;
  orderIndex: number;
  nextBlockId: string | null;
  connections: Array<{
    targetBlockId: string;
    connectionType: string;
    label?: string | null;
    conditionExpression?: string | null;
    orderIndex: number;
  }>;
};

export type PublishedChapter = Omit<StudioChapterInput, "blocks"> & {
  orderIndex: number;
  entryBlockId: string | null;
  completionBlockId: string | null;
  blocks: PublishedBlock[];
};

export type PublishedTaleSnapshot = {
  schemaVersion: 1;
  landfall?: LandfallDefinition;
  tale: {
    id: string;
    slug: string;
    title: string;
    subtitle: string | null;
    shortDescription: string | null;
    longDescription: string | null;
    coverAssetId: string | null;
    theme: string;
    visibility: string;
    playerCountMin: number;
    playerCountMax: number;
    estimatedDuration: number | null;
    contentWarnings: string | null;
  };
  chapters: PublishedChapter[];
  assets: Array<{
    id: string;
    mediaType: string;
    displayName: string;
    description: string | null;
    mimeType: string;
    width: number | null;
    height: number | null;
    roles: string[];
    variants?: Array<{ id: string; role: string; mimeType: string; processingState: string }>;
  }>;
  locations: Array<Record<string, unknown>>;
  artifacts: Array<Record<string, unknown>>;
  publishedAt: string;
};

export type VerificationProviderType =
  | "captainManual"
  | "playerConfirmation"
  | "textAnswer"
  | "timer"
  | "visionLocation"
  | "visionObject"
  | "watchglass"
  | "externalWebhook";

export type VerificationSubmission = {
  schemaVersion: 1;
  eventId: string;
  idempotencyKey: string;
  eventType: "verification.observation" | "verification.result";
  providerType: VerificationProviderType;
  providerInstanceId?: string;
  sessionId: string;
  publishedVersionId: string;
  blockId: string;
  verificationRequestId: string;
  observedAt: string;
  result: "match" | "notMatch" | "uncertain";
  confidence?: number;
  evidence?: JsonObject;
};

export function parseJsonObject(value: string | null | undefined): JsonObject {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function parseJsonArray<T>(value: string | null | undefined): T[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Published snapshots are immutable artifacts generated by this application.
 * Treat malformed historical rows as unavailable rather than trying to
 * reconstruct player-facing state from unchecked data.
 */
export function parsePublishedSnapshot(value: string): PublishedTaleSnapshot {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Published Chronicle snapshot is invalid.");
  const snapshot = parsed as Partial<PublishedTaleSnapshot>;
  if (snapshot.schemaVersion !== 1 || !snapshot.tale || !Array.isArray(snapshot.chapters))
    throw new Error("Published Chronicle snapshot is incomplete.");
  if (snapshot.landfall !== undefined) snapshot.landfall = validateLandfallDefinition(snapshot.landfall);
  validatePublishedSpatialMoments(snapshot as PublishedTaleSnapshot);
  return snapshot as PublishedTaleSnapshot;
}
