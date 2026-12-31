import { dirname } from "node:path";
import { hereAnswer, type Project } from "./answers.ts";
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

// The project that the owner named, or the one of this folder.
export async function findProject(
  service: Service,
  { project: wanted }: Pick<Given, "project">,
  place: Place,
): Promise<Project> {
  const query = wanted === undefined ? `?${await placeQuery(place)}` : "";
  const { value } = await service.read("/api/here" + query, hereAnswer);
  const { projects } = value;
  if (!projects.length)
    throw new Failed(1, "Ducky has no project yet, so add one on its page.");
  const found = projects.filter((p) =>
    wanted === undefined ? p.here : isNamed(p, wanted),
  );
  if (found.length === 1) return found[0];
  if (found.length)
    throw new Failed(
      1,
      (wanted === undefined
        ? "This folder has several projects, so choose one with --project:"
        : "Several projects have this name, so give the whole name or the ID:") +
        list(found),
    );
  throw new Failed(
    1,
    (wanted === undefined
      ? "This folder is in no project of Ducky, so choose one with --project:"
      : "Ducky has no project with this name, so choose one of these:") +
      list(projects),
  );
}
