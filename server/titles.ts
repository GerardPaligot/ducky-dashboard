// The titles of the tasks that nothing on another service can have.
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { hiddenTitle } from "../shared/lessons.ts";
import { isWritten } from "../shared/tasks.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";

type Titled = { id?: string; title: string };

const hidden = (tasks: Titled[]) =>
  tasks.flatMap(({ id, title }) =>
    id && (tasksOf(id).private || isWritten(id))
      ? [hiddenTitle(id, title)]
      : [],
  );

// Those of the workflows and of the splits, which Ducky knows without a question. No list has
// a sub task, and the agents of the others read its title.
export const titlesHere = ({
  splits,
  workflows,
}: Pick<Stores, "splits" | "workflows">) => [
  ...hidden(
    workflows.runs().map(({ taskId, title }) => ({ id: taskId, title })),
  ),
  ...splits.list().flatMap(({ parts, taskId: id, title }) => {
    const whole = hidden([{ id, title }]);
    return whole.length
      ? [...whole, ...parts.map((p) => hiddenTitle(id, p.title))]
      : [];
  }),
];

// The lists have the open ones, and the workflows those behind the merged pull requests.
// It fails when their service does not answer for this project.
export async function readTitles(
  services: Pick<Services, "readProjectSources">,
  stores: Pick<Stores, "projects" | "splits" | "workflows">,
  recent: () => Promise<Pick<Snapshot, "tasks">>,
  { id: projectId }: Pick<DuckyProject, "id">,
) {
  const lists = await Promise.all(
    stores.projects.list().flatMap(({ id, repository, tasks, ...project }) => {
      const { errors, private: isPrivate } = tasksIn(tasks);
      if (!isPrivate) return [];
      // An agent at work goes on during a pause, so the last list has to do.
      const isPaused = !!project.services.tasks.pausedAt;
      return services
        .readProjectSources(tasks, repository, [], undefined, isPaused)
        .then((found) => ({
          ...{ id, tasks: found.tasks },
          unread: !!found.errors[errors] || (isPaused && !found.tasks.length),
        }));
    }),
  );
  if (lists.some((l) => l.id === projectId && l.unread))
    throw Error("The tasks were not read");
  return [
    ...hidden(lists.flatMap((l) => l.tasks)),
    // An older list is better than nothing for another project that was not read.
    ...hidden((await recent()).tasks),
    ...titlesHere(stores),
  ];
}
