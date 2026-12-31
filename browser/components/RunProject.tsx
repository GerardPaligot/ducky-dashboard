import { type ReactNode } from "react";
import { type Entry } from "../../shared/state/work.ts";
import { type Place } from "./Accounts.tsx";
import { hasCode } from "../../shared/tasks.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

// Where a run starts that belongs to no project. `kept` is what the owner wrote and what the
// agent does, because the choice of another project gives a new form.
export type RunPlace = {
  at?: SourceProject;
  // The task belongs to it, so the server finds it too.
  bound: boolean;
  field?: ReactNode;
  kept: { current: { text?: string; use?: ProfileId } };
};

// Where the form starts its agent: in the project on screen or, without one, in the place of
// the run.
export function runFrom(
  place: RunPlace | undefined,
  entry: Entry | undefined,
  { projects = [] }: Snapshot,
  project?: DuckyProject,
) {
  const id = place ? place.at?.id : project?.sourceId;
  const name = project?.name ?? place?.at?.name;
  const own = project ? [project] : projects.filter((p) => p.sourceId === id);
  const linksCode = !own.length || own.some(hasCode);
  const task = entry?.kind === "Task" ? entry.value.id : "";
  // Where its default account comes from.
  const accounts: Place = id && !place?.bound ? { project: id } : { run: task };
  // The branch that its worktree starts from, in words.
  const base = !place
    ? linksCode
      ? "origin/HEAD"
      : "the default branch of this folder"
    : !name
      ? "the default branch of its project"
      : (linksCode ? "origin/HEAD of " : "the default branch of ") + name;
  return { id, name, accounts, base };
}

export function RunProject({
  places,
  value,
  choose,
  focus,
}: {
  places: SourceProject[];
  value?: string;
  choose: (id: string) => void;
  // The choice made this form new, so the focus comes back.
  focus: boolean;
}) {
  return (
    <label>
      Project
      <select
        autoFocus={focus}
        value={value ?? ""}
        onChange={(e) => choose(e.target.value)}
      >
        {!value && <option value="">Choose a project</option>}
        {places.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
