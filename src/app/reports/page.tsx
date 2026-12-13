import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/reports";
import Production from "@/components/production/reports";

export default function Page() {
  return <WorkspacePage path="/reports" demo={<Demo/>}><Production/></WorkspacePage>;
}
