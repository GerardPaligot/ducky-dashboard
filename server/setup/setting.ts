// One setting of the owner, in one shape: the reads, the changes and the setup file all come
// from it. See `.agents/docs/flows/setup.md`.
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isTeamId, type TeamEdit } from "../../shared/schema/team.ts";
import { type Context } from "../context.ts";
import { placesOf } from "../team.ts";

// With what a setup file changes in a project and no team gives.
export type SetupPlaces = ReturnType<typeof placesOf> & {
  workflows: Pick<NonNullable<Snapshot["workflows"]>, "refining" | "stacking">;
};

// Where a setting is read: a checkout, a team, or Ducky itself, which has no `sourceId`.
export type At = {
  ducky: Context;
  // Everything about bots and workflows, as the database has it now.
  places: SetupPlaces;
  sourceId: string;
  project?: DuckyProject;
};

export const atPlace = (
  ducky: Context,
  sourceId = "",
  project = ducky.projects.list().find((p) => p.sourceId === sourceId),
): At => {
  const places = placesOf(ducky);
  return {
    ...{ ducky, sourceId, project },
    places: {
      ...places,
      workflows: {
        ...places.workflows,
        stacking: ducky.workflows.stacking(),
        refining: ducky.workflows.refining(),
      },
    },
  };
};

export const inTeam = ({ sourceId }: Pick<At, "sourceId">) =>
  isTeamId(sourceId);

type Maybe<T> = T | Promise<T>;

export type Setting = {
  key: string;
  // The words of the page.
  name: string;
  group: string;
  // "team" is for a project or a team.
  place: "project" | "team" | "ducky";
  // Whether a setup file has it.
  inFile: boolean;
  // The command that changes it, when it is not `ducky set`.
  changedBy?: string;
  // The default.
  first?: SetupValue;
  allowed(at: At): Maybe<Allowed>;
  read(at: At): Maybe<SetupValue>;
  // The value as `read` will give it, or a refusal.
  normal?(at: At, value: SetupValue): Maybe<SetupValue>;
  // What the page sends for a value that is allowed, and what else the owner has to know.
  // `given` is the value as the owner wrote it.
  request?(
    at: At,
    value: SetupValue,
    given: SetupValue,
  ): Maybe<{ path: string; request: unknown; lines?: string[] }>;
  // The same for what a team gives to the projects that follow it.
  edit?(at: At, value: SetupValue): TeamEdit;
  // The places with this value, for a setting of a setup file that has no edit.
  put?(at: At, value: SetupValue): SetupPlaces;
  // Why this change needs a code: it gives a right, spends more, or removes something.
  asks?(at: At, before: SetupValue, after: SetupValue): string | undefined;
  // The order of a list counts.
  ordered?: true;
  // A lost answer can leave a part of it, such as the folder in a tool.
  partly?: true;
};

// For a setting with one value.
export const wordIn = (value: SetupValue) =>
  Array.isArray(value) ? value.join(" ") : value;

export const wordsIn = (value: SetupValue) =>
  Array.isArray(value) ? value : [value];

export const none = "none";

export const onOff = (on: unknown) => (on ? "on" : "off");

export const choice = (names: Record<string, string>): Allowed => ({
  kind: "choice",
  of: Object.entries(names).map(([value, name]) => ({ value, name })),
});

export const switched = (
  names: Record<"on" | "off", string> = { on: "On", off: "Off" },
) => choice({ on: names.on, off: names.off });

// A higher number, or none at all.
export const isRaised = (before: SetupValue, after: SetupValue) =>
  (Number(after) || Infinity) > (Number(before) || Infinity);

export const raised: Setting["asks"] = (_, before, after) =>
  isRaised(before, after)
    ? "More agents can then work at the same time, and use more of your subscription."
    : undefined;
