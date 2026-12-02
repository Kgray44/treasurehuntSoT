import { z } from "zod";
import {
  bindingSchema,
  compatibility,
  identifier,
  packageRef,
  providerRef,
  receiptSchema,
  type VisionReceipt,
} from "./contracts";

export const watchglassCompletionOptionsSchema = z.strictObject({
  bindingId: identifier,
  waypointVersionId: identifier,
  waypointVersion: z.number().int().positive().safe(),
  package: packageRef,
  provider: providerRef,
});

type BindingEvidence = Readonly<{
  binding: unknown;
  waypointVersionId: string;
  waypointVersion: number;
  package: z.infer<typeof packageRef>;
  provider: z.infer<typeof providerRef>;
  compatibility: z.infer<typeof compatibility>;
  providerState: "DISABLED" | "NOT_CONFIGURED" | "FIXTURE_ONLY";
}>;

export function validateCompletionBinding(
  input: unknown,
  fallback: unknown,
  evidence: BindingEvidence | null,
  context: { chronicleId: string; checkpointId: string },
) {
  const pin = watchglassCompletionOptionsSchema.safeParse(input);
  if (!pin.success) return "INVALID_PIN" as const;
  if (fallback !== "captainManual" && fallback !== "playerConfirmation") return "FALLBACK_REQUIRED" as const;
  if (!evidence) return "BINDING_UNAVAILABLE" as const;
  const parsed = bindingSchema.safeParse(evidence.binding);
  if (!parsed.success) return "BINDING_UNAVAILABLE" as const;
  const binding = parsed.data;
  const expected = pin.data;
  if (
    binding.id !== expected.bindingId ||
    binding.chronicleId !== context.chronicleId ||
    binding.checkpointId !== context.checkpointId ||
    binding.waypointVersionId !== expected.waypointVersionId ||
    binding.waypointVersion !== expected.waypointVersion ||
    binding.waypointVersionId !== evidence.waypointVersionId ||
    binding.waypointVersion !== evidence.waypointVersion ||
    [binding.package.id, evidence.package.id].some((value) => value !== expected.package.id) ||
    [binding.package.sha256, evidence.package.sha256].some((value) => value !== expected.package.sha256)
  )
    return "EXACT_PIN_MISMATCH" as const;
  if (
    (["id", "version", "modelDigest"] as const).some(
      (key) => binding.provider[key] !== expected.provider[key] || evidence.provider[key] !== expected.provider[key],
    )
  )
    return "PROVIDER_MISMATCH" as const;
  if (fallback !== binding.fallback) return "FALLBACK_MISMATCH" as const;
  if (evidence.compatibility !== "COMPATIBLE") return "COMPATIBILITY_UNVERIFIED" as const;
  return evidence.providerState === "FIXTURE_ONLY" && binding.runtimeMode === "DEVELOPMENT_MOCK"
    ? ("FIXTURE_ONLY" as const)
    : ("PROVIDER_UNAVAILABLE" as const);
}

/** One Voyage retains the command and event authority. Foundation receipts always fall back. */
export interface WatchglassCompletionPort {
  inspectReceipt(
    receipt: unknown,
  ): { disposition: "FALLBACK"; evidence: VisionReceipt } | { disposition: "UNAVAILABLE" };
}

export const watchglassCompletionPort: WatchglassCompletionPort = {
  inspectReceipt(receipt) {
    const parsed = receiptSchema.safeParse(receipt);
    return parsed.success ? { disposition: "FALLBACK", evidence: parsed.data } : { disposition: "UNAVAILABLE" };
  },
};
