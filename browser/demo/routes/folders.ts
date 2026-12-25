import {
  type FolderCheck,
  type FolderList,
} from "../../../shared/schema/folders.ts";
import { orchestratorId } from "../../../shared/schema/tools.ts";
import { folders as samples } from "../data/folders.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";
import { withOutage } from "./projects.ts";

const unknown = () => {
  const known = new Set(read().sources!.map((s) => s.id));
  return samples.filter((f) => !known.has(f.id));
};

function check(path: string): FolderCheck {
  const { errors, projects, sources } = withOutage(read());
  const id = path.replace(/^~/, "/Users/sample").replace(/\/+$/, "");
  const source = sources!.find((s) => s.id === id);
  const folder = source ?? samples.find((f) => f.id === id);
  if (!folder)
    throw new Refusal(
      400,
      "This folder does not exist in the demo. Choose one of the list.",
    );
  if (!folder.repository)
    throw new Refusal(
      400,
      "This repository has no GitHub origin. Set the remote origin to its GitHub address, then try again.",
    );
  return {
    id,
    name: folder.name,
    repository: folder.repository,
    enabled: !!source?.enabled,
    tools: orchestratorId.options.map((tool) => ({
      id: tool,
      known: !!source?.orchestrators.includes(tool),
      problem: errors[tool],
    })),
    workspaces: source?.workspaces ?? [],
    links: projects!
      .filter((p) => p.sourceId === id)
      .map(({ name, tasks, workspaceId, workspaceName }) => ({
        ...{ name, tasks, workspaceId, workspaceName },
        gone: false,
      })),
  };
}

export const folders: Route[] = [
  {
    method: "GET",
    path: "/api/folder",
    answer: ({ query }) => check(query.get("path")!),
  },
  {
    method: "GET",
    path: "/api/folders",
    answer: (): FolderList => ({
      folders: unknown().map(({ id, name }) => ({ id, name })),
    }),
  },
];
