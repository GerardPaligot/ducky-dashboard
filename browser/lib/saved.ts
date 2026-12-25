import { type DuckyProject } from "../../shared/schema/projects.ts";
import { client } from "./client.ts";
import { useDucky } from "./ducky.ts";

// Shows the projects after their list changed.
export function useSaved() {
  const { go, notify, refresh } = useDucky();
  return async (project?: DuckyProject) => {
    await client.cancelQueries({ queryKey: ["snapshot"] });
    await refresh();
    client.removeQueries({ queryKey: ["project"] });
    go("Projects", project?.id);
    notify(project ? "Project linked" : "Selection saved");
  };
}
