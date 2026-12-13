import { TaleEditor } from "@/components/studio/TaleEditor";
import { PermissionState } from "@/components/ui/AsyncState";
import { requireOwnedStudioTale, requireStudioWorkspace } from "@/chronicle/studio-authorization";
export async function TaleEditorSection({
  taleId,
  section,
  initialPuzzleId,
  initialPuzzleChapterId,
}: {
  taleId: string;
  section?: "settings" | "assets" | "locations" | "landfall" | "artifacts" | "versions" | "trials" | "puzzles";
  initialPuzzleId?: string;
  initialPuzzleChapterId?: string;
}) {
  const workspace = await requireStudioWorkspace();
  if (!workspace) return <TaleEditor taleId={taleId} initialSection={section} authenticated={false} />;
  if (!(await requireOwnedStudioTale(taleId)))
    return (
      <main className="studio-auth-gate">
        <PermissionState
          primaryHeading
          title="Chronicle access unavailable"
          detail="Your account can use Creator Studio, but this private Chronicle is not owned by or shared with you."
          action={{ label: "Return to Chronicle Library", href: "/studio/library" }}
        />
      </main>
    );
  return (
    <TaleEditor
      key={`${taleId}:${section ?? "story"}`}
      taleId={taleId}
      initialSection={section}
      initialPassageId={initialPuzzleId}
      initialPuzzleChapterId={initialPuzzleChapterId}
      authenticated
    />
  );
}
