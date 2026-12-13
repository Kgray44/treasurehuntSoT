import type { Point } from "./coordinates";

type Rect = { left: number; top: number; right: number; bottom: number };
export type AimTargetKey = { id: string; version: number; epoch: number; registration: symbol };
export type AimTarget = AimTargetKey & { rect: Rect; canSelect: () => boolean };
export type AimFrame = {
  sequence: number;
  at: number;
  now: number;
  context: string;
  pointer: Point | null;
  uncertainty: number;
  pinch: number | null;
};
export type AimObservationIdentity = Pick<AimFrame, "at" | "sequence" | "context">;
export type AimSelection = Readonly<AimTargetKey & AimObservationIdentity>;
const confirmedSelections = new WeakSet<AimSelection>();

export function isConfirmedSelection(selection: AimSelection): boolean {
  return confirmedSelections.has(selection);
}

type AimState = {
  candidateId: string | null;
  highlightedId: string | null;
  ambiguous: boolean;
  selection: AimSelection | null;
};

export const aimPolicy = {
  version: 1,
  maxAgeMs: 150,
  maxGapMs: 150,
  minTargetSize: 48,
  maxSnapPx: 8,
  maxUncertaintyPx: 32,
  highlightMs: 120,
  neutralMs: 100,
  confirmMs: 80,
  maxTransitionMs: 180,
  closeAt: 0.25,
  openAt: 0.45,
} as const;
const empty = (): AimState => ({ candidateId: null, highlightedId: null, ambiguous: false, selection: null });
export const sameAimTarget = (a: AimTargetKey | null, b: AimTargetKey) =>
  a?.id === b.id && a.version === b.version && a.epoch === b.epoch && a.registration === b.registration;
const key = ({ id, version, epoch, registration }: AimTargetKey): AimTargetKey => ({
  id,
  version,
  epoch,
  registration,
});
const distance = (p: Point, r: Rect) =>
  Math.hypot(Math.max(r.left - p.x, p.x - r.right, 0), Math.max(r.top - p.y, p.y - r.bottom, 0));

export function hasAimRoom({ left, right, top, bottom }: Rect, minimum: number = aimPolicy.minTargetSize): boolean {
  return [left, right, top, bottom].every(Number.isFinite) && right - left >= minimum && bottom - top >= minimum;
}

const eligible = (target: AimTarget) => hasAimRoom(target.rect) && target.canSelect();

export class AimSession {
  private sequence = -1;
  private at = -Infinity;
  private context = "";
  private candidate: AimTargetKey | null = null;
  private candidateAt = 0;
  private highlight: AimTargetKey | null = null;
  private neutralAt: number | null = null;
  private armed = false;
  private transitionAt: number | null = null;
  private closure: { target: AimTargetKey; at: number; frames: number } | null = null;

  cancel() {
    this.candidate = null;
    this.highlight = null;
    this.neutralAt = null;
    this.armed = false;
    this.transitionAt = null;
    this.closure = null;
    return empty();
  }

  update(frame: AimFrame, targets: readonly AimTarget[]): AimState {
    const { at, now, sequence, context, pointer, pinch, uncertainty } = frame;
    if (
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      !Number.isFinite(at) ||
      at < 0 ||
      !Number.isFinite(now) ||
      now < at ||
      now - at > aimPolicy.maxAgeMs ||
      !context ||
      pinch === null ||
      !Number.isFinite(pinch) ||
      pinch < 0 ||
      !Number.isFinite(uncertainty) ||
      uncertainty < 0 ||
      (pointer && ![pointer.x, pointer.y].every(Number.isFinite))
    )
      return this.cancel();

    if (this.context !== context) {
      this.cancel();
      this.sequence = -1;
      this.at = -Infinity;
      this.context = context;
    }
    if (sequence <= this.sequence || at <= this.at) return this.cancel();
    if (at - this.at > aimPolicy.maxGapMs) this.cancel();
    this.sequence = sequence;
    this.at = at;

    if (this.transitionAt !== null && at - this.transitionAt > aimPolicy.maxTransitionMs) return this.cancel();

    // A visible pointer can contradict the highlight until the closure locks it.
    // Some valid pinches briefly obscure the pointing posture, leaving no estimate.
    if (pinch < aimPolicy.openAt && !this.closure && this.highlight && pointer) {
      const current = this.aimedTarget(pointer, uncertainty, targets);
      if (current.ambiguous || !current.target || !sameAimTarget(this.highlight, current.target))
        return { ...this.cancel(), ambiguous: current.ambiguous };
    }

    if (pinch < aimPolicy.openAt && pinch > aimPolicy.closeAt) {
      if (
        this.closure ||
        !this.armed ||
        !this.highlight ||
        targets.filter((target) => sameAimTarget(this.highlight, target) && eligible(target)).length !== 1
      )
        return this.cancel();
      this.transitionAt ??= at;
      return { ...empty(), highlightedId: this.highlight.id };
    }

    if (pinch <= aimPolicy.closeAt) {
      if (!this.closure && this.armed && this.highlight) {
        this.closure = { target: this.highlight, at, frames: 0 };
      }
      this.armed = false;
      this.transitionAt = null;
      this.neutralAt = null;
      this.candidate = null;
      if (!this.closure) return this.cancel();
      const locked = this.closure;
      if (targets.filter((t) => sameAimTarget(locked.target, t) && eligible(t)).length !== 1) return this.cancel();
      locked.frames++;
      const state = { ...empty(), highlightedId: locked.target.id };
      if (locked.frames < 3 || at - locked.at < aimPolicy.confirmMs) return state;
      this.closure = null;
      this.highlight = null;
      const selection = Object.freeze({ ...locked.target, at, sequence, context });
      confirmedSelections.add(selection);
      return { ...state, selection };
    }

    if (this.closure || this.transitionAt !== null) return this.cancel();
    if (!pointer) return this.cancel();

    const { target: next, ambiguous } = this.aimedTarget(pointer, uncertainty, targets);
    if (!next) return { ...this.cancel(), ambiguous };
    if (!sameAimTarget(this.candidate, next)) {
      this.cancel();
      this.candidate = key(next);
      this.candidateAt = at;
    }
    this.neutralAt ??= at;
    if (at - this.candidateAt >= aimPolicy.highlightMs) this.highlight = key(next);
    this.armed = this.highlight !== null && at - this.neutralAt >= aimPolicy.neutralMs;
    return { ...empty(), candidateId: next.id, highlightedId: this.highlight?.id ?? null };
  }

  private aimedTarget(pointer: Point, uncertainty: number, targets: readonly AimTarget[]) {
    if (uncertainty > aimPolicy.maxUncertaintyPx) return { target: null, ambiguous: false };
    const snapRadius = (target: AimTarget) => aimPolicy.maxSnapPx + (sameAimTarget(this.highlight, target) ? 2 : 0);
    const possible = targets.filter(
      (target) => eligible(target) && distance(pointer, target.rect) <= Math.max(snapRadius(target), uncertainty),
    );
    if (possible.length > 1) return { target: null, ambiguous: true };
    const [target] = possible;
    return {
      target: target && distance(pointer, target.rect) <= snapRadius(target) ? target : null,
      ambiguous: false,
    };
  }
}
