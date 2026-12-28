// The titles of the tasks in Asana, which nothing on GitHub can have.
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { trackerOf } from "../shared/tasks.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

type Titled = { id?: string; title: string };

const inAsana = (tasks: Titled[]) =>
  tasks.flatMap(({ id, title }) =>
    id && trackerOf(id) === "asana" ? [title] : [],
  );

// Those of the workflows, which Ducky knows without a question.
export const titlesOfRuns = ({ workflows }: Pick<Stores, "workflows">) =>
  inAsana(workflows.runs().map(({ taskId, title }) => ({ id: taskId, title })));

// The lists have the open ones, and the workflows those behind the merged pull requests.
// It fails when Asana does not answer for this project.
export async function readTitles(
  services: Pick<Services, "readProjectSources">,
  stores: Pick<Stores, "projects" | "workflows">,
  recent: () => Promise<Pick<Snapshot, "tasks">>,
  { id: projectId }: Pick<DuckyProject, "id">,
) {
  const lists = await Promise.all(
    stores.projects.list().flatMap(({ id, repository, tasks, ...project }) => {
      if (tasks.tracker !== "asana") return [];
      // An agent at work goes on during a pause, so the last list has to do.
      const isPaused = !!project.services.tasks.pausedAt;
      return services
        .readProjectSources(tasks, repository, [], undefined, isPaused)
        .then((found) => ({
          ...{ id, tasks: found.tasks },
          unread: !!found.errors.asana || (isPaused && !found.tasks.length),
        }));
    }),
  );
  if (lists.some((l) => l.id === projectId && l.unread))
    throw Error("Asana was not read");
  return [
    ...inAsana(lists.flatMap((l) => l.tasks)),
    // An older list is better than nothing for another project that was not read.
    ...inAsana((await recent()).tasks),
    ...titlesOfRuns(stores),
  ];
}
