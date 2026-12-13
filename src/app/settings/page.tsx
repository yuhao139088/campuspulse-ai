import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/settings";
import Production from "@/components/production/settings";

export default function Page() {
  return <WorkspacePage path="/settings" demo={<Demo/>}><Production/></WorkspacePage>;
}
