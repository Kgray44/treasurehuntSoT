import { TaleEditorSection } from "@/components/studio/TaleEditorSection";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ taleId: string }>;
  searchParams: Promise<{ puzzle?: string; chapter?: string }>;
}) {
  const [{ taleId }, { puzzle, chapter }] = await Promise.all([params, searchParams]);
  return (
    <TaleEditorSection taleId={taleId} section="puzzles" initialPuzzleId={puzzle} initialPuzzleChapterId={chapter} />
  );
}
