import {
  aimPolicy,
  hasAimRoom,
  isConfirmedSelection,
  sameAimTarget,
  type AimFrame,
  type AimSelection,
  type AimTarget,
  type AimTargetKey,
} from "./aim-session";

type Operation = "HIGHLIGHT" | "SELECT";
type SemanticObject = Readonly<{ ref: string; version: number }>;
type Geometry = { rect: AimTarget["rect"]; epoch: number };
type Select = (object: SemanticObject) => void;

export type InteractionTarget = {
  targetId: string;
  targetVersion: number;
  owner: string;
  surfaceId: string;
  semanticObject: SemanticObject;
  visibilityScope: () => boolean;
  geometryProvider: () => Geometry | null;
  supportedOperations: readonly Operation[];
  constraints: { minVisibleSize: number; confirmation: "PINCH_EDGE"; interruption: "CANCEL" };
  feedbackPolicy: "VISIBLE_HIGHLIGHT_AND_RESULT";
  permissionEvaluator: (operation: Operation, object: SemanticObject) => boolean;
  onSelect: Select;
  fallbackActions: { select: Select };
};

type Registration = { target: InteractionTarget; identity: symbol };
const validVersion = (version: number) => Number.isSafeInteger(version) && version > 0;

export class InteractionTargetRegistry {
  private readonly entries = new Map<string, Registration>();
  private readonly consumed = new WeakSet<AimTargetKey>();

  constructor(
    private readonly owner: string,
    private readonly surfaceId: string,
  ) {}

  register(target: InteractionTarget): () => void {
    const { targetId, targetVersion, semanticObject, constraints } = target;
    if (
      target.owner !== this.owner ||
      target.surfaceId !== this.surfaceId ||
      !targetId.trim() ||
      !semanticObject.ref.trim() ||
      !validVersion(semanticObject.version) ||
      !validVersion(targetVersion) ||
      !Number.isFinite(constraints.minVisibleSize) ||
      constraints.minVisibleSize < aimPolicy.minTargetSize
    )
      throw new Error("REACH_TARGET_INVALID");
    if (this.entries.has(targetId)) throw new Error("REACH_TARGET_ALREADY_REGISTERED");

    const registration: Registration = {
      identity: Symbol(targetId),
      target: {
        ...target,
        semanticObject: Object.freeze({ ...semanticObject }),
        constraints: { ...constraints },
        supportedOperations: [...target.supportedOperations],
        fallbackActions: { ...target.fallbackActions },
      },
    };
    this.entries.set(targetId, registration);
    return () => {
      if (this.entries.get(targetId) === registration) this.entries.delete(targetId);
    };
  }

  snapshot(): AimTarget[] {
    const snapshot: AimTarget[] = [];
    for (const entry of this.entries.values()) {
      const current = this.eligibleGeometry(entry);
      if (!current) continue;
      snapshot.push({
        ...current.key,
        rect: current.geometry.rect,
        canSelect: () => this.currentSelection(current.key) !== null,
      });
    }
    return snapshot;
  }

  applySelection(selection: AimSelection, frame: Pick<AimFrame, "at" | "sequence" | "context" | "now">): boolean {
    if (!isConfirmedSelection(selection) || this.consumed.has(selection)) return false;
    this.consumed.add(selection);
    if (
      selection.at !== frame.at ||
      selection.sequence !== frame.sequence ||
      selection.context !== frame.context ||
      !Number.isFinite(frame.now) ||
      frame.now < frame.at ||
      frame.now - frame.at > aimPolicy.maxAgeMs
    )
      return false;
    const entry = this.currentSelection(selection);
    if (!entry) return false;
    entry.target.onSelect(entry.target.semanticObject);
    return true;
  }

  selectConventionally(id: string): boolean {
    const target = this.entries.get(id)?.target;
    if (!target || !target.visibilityScope() || !this.permitted(target, "SELECT")) return false;
    target.fallbackActions.select(target.semanticObject);
    return true;
  }

  private permitted(target: InteractionTarget, operation: Operation): boolean {
    return (
      target.supportedOperations.includes(operation) && target.permissionEvaluator(operation, target.semanticObject)
    );
  }

  private currentSelection(selection: AimTargetKey): Registration | null {
    const entry = this.entries.get(selection.id);
    const current = entry && this.eligibleGeometry(entry);
    return entry && current && sameAimTarget(selection, current.key) ? entry : null;
  }

  private eligibleGeometry(entry: Registration) {
    const target = entry.target;
    if (
      !target.visibilityScope() ||
      target.feedbackPolicy !== "VISIBLE_HIGHLIGHT_AND_RESULT" ||
      target.constraints.confirmation !== "PINCH_EDGE" ||
      target.constraints.interruption !== "CANCEL" ||
      !this.permitted(target, "HIGHLIGHT") ||
      !this.permitted(target, "SELECT")
    )
      return null;
    const geometry = target.geometryProvider();
    if (
      !geometry ||
      !Number.isSafeInteger(geometry.epoch) ||
      geometry.epoch < 0 ||
      !hasAimRoom(geometry.rect, target.constraints.minVisibleSize)
    )
      return null;
    return {
      geometry,
      key: {
        id: target.targetId,
        version: target.targetVersion,
        epoch: geometry.epoch,
        registration: entry.identity,
      },
    };
  }
}
