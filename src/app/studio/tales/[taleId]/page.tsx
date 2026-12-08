import { TaleEditorSection } from "@/components/studio/TaleEditorSection";
export const dynamic = "force-dynamic";
export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ taleId: string }>;
  searchParams: Promise<{ passage?: string }>;
}) {
  const [{ taleId }, { passage }] = await Promise.all([params, searchParams]);
  return <TaleEditorSection taleId={taleId} initialPuzzleId={passage} />;
}
