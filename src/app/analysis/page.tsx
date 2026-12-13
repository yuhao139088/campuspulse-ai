import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/analysis";
import Production from "@/components/production/analysis";

export default function Page() {
  return <WorkspacePage path="/analysis" demo={<Demo/>}><Production/></WorkspacePage>;
}
