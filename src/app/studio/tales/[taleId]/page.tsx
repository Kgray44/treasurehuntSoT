import { TaleEditorSection } from "@/components/studio/TaleEditorSection";
export const dynamic = "force-dynamic";
export default async function EditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ taleId: string }>;
  searchParams: Promise<{ block?: string | string[] }>;
}) {
  const { taleId } = await params;
  const { block } = await searchParams;
  return <TaleEditorSection taleId={taleId} initialBlockId={typeof block === "string" ? block : undefined} />;
}
