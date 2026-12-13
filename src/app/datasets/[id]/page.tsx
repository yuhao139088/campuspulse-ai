import WorkspacePage from "@/components/workspace-page";
import DatasetDetail from "@/components/production/dataset-detail";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkspacePage path={"/datasets/" + encodeURIComponent(id)}><DatasetDetail id={id}/></WorkspacePage>;
}
