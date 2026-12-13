import WorkspacePage from "@/components/workspace-page";
import Demo from "@/components/demo/canvas";
import Production from "@/components/production/canvas";

export default function Page() {
  return <WorkspacePage path="/canvas" demo={<Demo/>}><Production/></WorkspacePage>;
}
