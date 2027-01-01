import { codeOf } from "../../services/index.ts";
import { repositoryAt } from "../../shared/links.ts";
import { type HereAnswer } from "../../shared/schema/events.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { ok, type Routes } from "../route.ts";

// The projects of the longest folder that has one of these in it. Two can share a folder.
function inFolders(projects: DuckyProject[], folders: string[]) {
  const found = projects.filter(({ sourceId }) =>
    folders.some((f) => f === sourceId || f.startsWith(sourceId + "/")),
  );
  const longest = Math.max(...found.map((p) => p.sourceId.length));
  return found.filter((p) => p.sourceId.length === longest);
}

function atRemote(projects: DuckyProject[], address: string | null) {
  const repository = address && repositoryAt(address)?.toLowerCase();
  return projects.filter((p) => p.repository.toLowerCase() === repository);
}

// Every project, and which ones a command is in. It asks no Git.
export const here: Routes = ({ projects }) => [
  {
    method: "GET",
    path: "/api/here",
    answer({ query }) {
      const all = projects.list();
      const near = inFolders(all, query.getAll("folder"));
      const found = near.length ? near : atRemote(all, query.get("remote"));
      return ok({
        projects: all.map((project) => ({
          id: project.id,
          name: codeOf(project.repository).none
            ? project.name
            : `${project.name} in ${project.repository}`,
          here: found.includes(project),
        })),
      } satisfies HereAnswer);
    },
  },
];
