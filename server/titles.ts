// The titles of the tasks that nothing on another service can have.
import { type DuckyProject } from "../shared/schema/projects.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { hiddenTitle } from "../shared/lessons.ts";
import { isWritten } from "../shared/tasks.ts";
import { lastLists } from "./lists.ts";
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

// Its own list is read again, and the other private ones are the last known, without a
// read. It fails when the service does not answer for this project. The workflows have
// the tasks behind the merged pull requests.
export async function readTitles(
  services: Pick<Services, "readProjectSources">,
  stores: Pick<Stores, "pages" | "projects" | "splits" | "workflows">,
  { id: projectId }: Pick<DuckyProject, "id">,
) {
  const projects = stores.projects.list();
  const own = projects.find((p) => p.id === projectId);
  let read: Titled[] = [];
  if (own && tasksIn(own.tasks).private) {
    const { repository, tasks } = own;
    // An agent at work goes on during a pause, so the last list has to do.
    const isPaused = !!own.services.tasks.pausedAt;
    const found = await services.readProjectSources(
      tasks,
      repository,
      [],
      undefined,
      isPaused,
    );
    if (
      found.errors[tasksIn(tasks).errors] ||
      (isPaused && !found.tasks.length)
    )
      throw Error("The tasks were not read");
    read = found.tasks;
  }
  const lists = lastLists(stores);
  return [
    ...hidden(read),
    ...hidden(projects.flatMap(({ id }) => lists.get(id)?.value ?? [])),
    ...titlesHere(stores),
  ];
}
