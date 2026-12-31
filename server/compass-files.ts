// The two files of a project, at the last commit of its default branch that Ducky knows. A
// pull request can change them, and never what a bot reads.
import { createHash } from "node:crypto";
import {
  compassKinds,
  readCompass,
  type CompassFile,
} from "../shared/compass.ts";
import { type CompassNames } from "../shared/launch-compass.ts";
import { type CompassKind } from "../shared/schema/compass.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { hasCode } from "../shared/tasks.ts";
import { tooLong } from "./git.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { rootAt } from "./located.ts";

// The version of a file, which a test and a proposal are about.
export const versionOf = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export type ProjectFile = {
  path: string;
  // Absent when there is none, or when Ducky could not read it.
  text?: string;
  version: string | null;
  found: CompassFile;
};

export type ProjectFiles = { commit?: string } & Record<
  CompassKind,
  ProjectFile
>;

type Known = {
  services: Pick<Services, "git">;
  stores: Pick<Stores, "compass" | "projects">;
};

// The commit of the default branch now, as this Mac knows it.
export const defaultCommit = ({ git }: Pick<Services, "git">, cwd: string) =>
  git
    .defaultBranch(cwd)
    .then((base) => (base ? git.commitAt(cwd, base) : undefined))
    .catch(() => undefined);

// Undefined for a project without a code service. A file that Ducky could not read is
// "unreadable", because nothing may wait for it.
export async function filesOf(
  { services: { git }, stores }: Known,
  project: DuckyProject,
): Promise<ProjectFiles | undefined> {
  if (!hasCode(project)) return;
  const paths = stores.compass.pathsOf(project.id);
  const cwd = rootAt(stores.projects, project);
  const commit = await defaultCommit({ git }, cwd);
  const read = async (kind: CompassKind): Promise<ProjectFile> => {
    const path = paths[kind];
    const without = (state: "long" | "unreadable") => ({
      ...{ path, version: null, found: { state } },
    });
    if (!commit) return without("unreadable");
    try {
      const text = await git.textAt(cwd, commit, path);
      return {
        ...{ path, text, found: readCompass(text, kind) },
        version: text === undefined ? null : versionOf(text),
      };
    } catch (error) {
      return without(
        (error as Error).message === tooLong ? "long" : "unreadable",
      );
    }
  };
  const [principles, goals] = await Promise.all(compassKinds.map(read));
  return { commit, principles, goals };
}

// What the prompt of an agent names. Undefined when there is nothing to read.
export async function namesOf(
  known: Known,
  project: DuckyProject,
): Promise<CompassNames | undefined> {
  const files = await filesOf(known, project);
  if (!files?.commit) return;
  const pathOf = ({ found, path }: ProjectFile) =>
    found.state === "ready" ? path : undefined;
  return {
    commit: files.commit,
    principles: pathOf(files.principles),
    goals: pathOf(files.goals),
  };
}
