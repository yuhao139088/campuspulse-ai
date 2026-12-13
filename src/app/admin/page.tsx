import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/admin";
import Production from "@/components/production/admin";

export default function Page() {
  return <WorkspacePage path="/admin" demo={<Demo/>}><Production/></WorkspacePage>;
}
