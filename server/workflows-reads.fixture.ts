// What a test of the workflows reads from a running Ducky.
import { type createWorkflows } from "./workflows.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { withPaths } from "../shared/history.ts";
import { type History } from "../shared/schema/history.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";

type Ducky = {
  read(): Promise<Snapshot>;
  get(path: string): Promise<{ body: unknown }>;
};

// As the page reads it.
export const pageOf = async (origin: string): Promise<Snapshot> =>
  withPaths(await (await fetch(origin + "/api/snapshot")).json());

// What the page knows of the projects: the snapshot has only those with something at
// work, or with a record that names them.
const withProjects = (data: Snapshot, added: DuckyProject[]): Snapshot => {
  const away = new Set(data.unavailable?.map((p) => p.id));
  const shown = data.projects ?? [];
  return {
    ...data,
    projects: [
      ...added.flatMap((p) =>
        away.has(p.id) ? [] : (shown.find((s) => s.id === p.id) ?? p),
      ),
      ...shown.filter((s) => !added.some((p) => p.id === s.id)),
    ],
  };
};

export const readWith = async (origin: string, added: DuckyProject[]) =>
  withProjects(await pageOf(origin), added);

export { openPages } from "./storage/pages.ts";

// What a check reads of one project, when a test has one view for all.
export const readOf = <T>(data: () => Promise<T>) =>
  (async () => ({ data: await data() })) as unknown as Parameters<
    typeof createWorkflows
  >[6];

export const historyOf = async (ducky: Ducky, of: string): Promise<History> =>
  (await ducky.get("history?of=" + of)).body as History;

// The overview has only what it shows without a click. The history has it all.
export async function wholeRun(ducky: Ducky, id?: string) {
  const { runs } = (await ducky.read()).workflows!;
  const shown = id ? runs.find((r) => r.id === id) : runs[0];
  const of = id ?? shown?.id;
  if (!of) return shown!;
  const whole = (await historyOf(ducky, of)).runs.find((r) => r.id === of);
  return whole ?? shown!;
}
