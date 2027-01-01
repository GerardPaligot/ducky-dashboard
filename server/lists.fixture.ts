// The sources of a test with their lists, which say that all their tasks are the owner's.
import { listKey } from "../shared/tasks.ts";
import { type Services } from "./services.ts";

const listed = <Found extends { tasks: { id: string }[] }>(
  found: Found,
  projects: Parameters<typeof listKey>[0][],
) => ({
  ...found,
  taskLists: Object.fromEntries(
    projects.map((project) => [
      listKey(project),
      found.tasks.map((task) => task.id),
    ]),
  ),
});

export function withLists({ readProjectSources, readSources }: Services) {
  return {
    readProjectSources: (async (tasks, repository, ...rest) =>
      listed(await readProjectSources(tasks, repository, ...rest), [
        { tasks, repository },
      ])) as Services["readProjectSources"],
    readSources: (async (ids, hints, projects = [], ...rest) =>
      listed(
        await readSources(ids, hints, projects, ...rest),
        projects,
      )) as Services["readSources"],
  };
}
