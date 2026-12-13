import { TaleEditorSection } from "@/components/studio/TaleEditorSection";
export const dynamic = "force-dynamic";
export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ taleId: string }>;
  searchParams: Promise<{
    passage?: string | string[];
    block?: string | string[];
    tool?: string;
    puzzle?: string;
    chapter?: string;
  }>;
}) {
  const [{ taleId }, { passage, block, tool, puzzle, chapter }] = await Promise.all([params, searchParams]);
  if (tool === "puzzles")
    return (
      <TaleEditorSection taleId={taleId} section="puzzles" initialPuzzleId={puzzle} initialPuzzleChapterId={chapter} />
    );
  const passageId = typeof passage === "string" ? passage : typeof block === "string" ? block : undefined;
  return <TaleEditorSection taleId={taleId} initialPuzzleId={passageId} />;
}
