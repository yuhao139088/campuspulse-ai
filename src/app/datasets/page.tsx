import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/datasets";
import Production from "@/components/production/datasets";

export default function Page() {
  return <WorkspacePage path="/datasets" demo={<Demo/>}><Production/></WorkspacePage>;
}
