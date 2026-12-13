import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/dashboard";
import Production from "@/components/production/dashboard";

export default function Page() {
  return <WorkspacePage path="/dashboard" demo={<Demo/>}><Production/></WorkspacePage>;
}
