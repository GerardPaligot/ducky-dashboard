import { homeOf } from "./located.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Stores } from "./storage/index.ts";

// What the projects say about the Git folders.
export function foldersOf(projects: Stores["projects"]) {
  return {
    // Code is a choice for the whole folder. The agent tools are one for each project.
    isAlone: (root: string) => {
      const home = homeOf(projects, root);
      return projects.list().some((p) => p.sourceId === home && !hasCode(p));
    },
    baseIn: (root: string) => {
      const home = homeOf(projects, root);
      return projects
        .all()
        .find((p) => p.sourceId === home && p.services.code.base)?.services.code
        .base;
    },
  };
}
