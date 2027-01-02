import { dirname } from "node:path";
import { hereAnswer, type Project, workAnswer } from "./answers.ts";
import { type Given } from "./arguments.ts";
import { Failed, type Service } from "./service.ts";
import { projectList } from "./text.ts";

// Where the command runs. Git gives nothing when it fails.
export type Place = {
  folder: string;
  git(...args: string[]): Promise<string | undefined>;
};

// A user name and a password stay here. `git` is only the name of every SSH address.
const withoutLogin = (address: string) =>
  address.replace(
    /^((?:[a-z][\w+.-]*:\/\/)?)([^/]*)@/i,
    (_, scheme: string, login: string) =>
      scheme +
      (/^git(:|$)/.test(login) && !/^http/i.test(scheme) ? "git@" : ""),
  );

async function placeQuery({ folder, git }: Place) {
  const [common, origin] = await Promise.all([
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
    git("remote", "get-url", "origin"),
  ]);
  const query = new URLSearchParams({ folder });
  // A worktree is elsewhere, and its project is the main checkout.
  if (common?.startsWith("/")) query.append("folder", dirname(common));
  if (origin) query.set("remote", withoutLogin(origin));
  return query;
}

const list = (projects: Project[]) =>
  projects.length ? "\n" + projectList(projects) : "";

const isNamed = ({ id, name }: Project, wanted: string) =>
  [id, name, name.replace(/ in \S+$/, "")].some(
    (known) => known.toLowerCase() === wanted.toLowerCase(),
  );

// Several projects share the folder of the command.
export class SeveralHere extends Failed {}

// What the owner does first, in a Ducky without a project.
export const noProject =
  "Ducky has no project yet. Add one with ducky project add <folder>.";

// The project that the owner named, or the one of this folder.
export async function findProject(
  service: Service,
  given: Pick<Given, "project">,
  place: Place,
): Promise<Project> {
  const { all, found } = await lookFor(service, given, place);
  if (found) return found;
  if (!all.length) throw new Failed(1, noProject);
  throw new Failed(
    1,
    "This folder is in no project of Ducky, so choose one with --project:" +
      list(all),
  );
}

// The same for what also works without a project. Nothing when the folder is in none.
export const projectHere = async (
  ...[service, given, place]: Parameters<typeof findProject>
): Promise<Project | undefined> => (await lookFor(service, given, place)).found;

async function lookFor(
  service: Service,
  { project: wanted }: Pick<Given, "project">,
  place: Place,
): Promise<{ all: Project[]; found?: Project }> {
  const query = wanted === undefined ? `?${await placeQuery(place)}` : "";
  const { value } = await service.read("/api/here" + query, hereAnswer);
  const { projects } = value;
  const found = projects.filter((p) =>
    wanted === undefined ? p.here : isNamed(p, wanted),
  );
  if (found.length > 1)
    throw new (wanted === undefined ? SeveralHere : Failed)(
      1,
      (wanted === undefined
        ? "This folder has several projects, so choose one with --project:"
        : "Several projects have this name, so give the whole name or the ID:") +
        list(found),
    );
  if (found.length || wanted === undefined)
    return { all: projects, found: found[0] };
  if (!projects.length) throw new Failed(1, noProject);
  throw new Failed(
    1,
    "Ducky has no project with this name, so choose one of these:" +
      list(projects),
  );
}

// The ID of an open task, by its number in the project.
export async function taskIn(
  service: Service,
  { id, name }: Pick<Project, "id" | "name">,
  wanted: string,
) {
  const { value } = await service.read(
    "/api/work?project=" + encodeURIComponent(id),
    workAnswer,
  );
  const number = wanted.replace("#", "");
  // An ID can have its repository before the number.
  const task = value.projects
    .flatMap((p) => p.tasks)
    .find((t) => t.id === number || t.id.endsWith("#" + number));
  if (!task)
    throw new Failed(
      1,
      `No open task has this number in ${name}. List them with ducky tasks.`,
    );
  return task.id;
}
