// One setting of the owner, in one shape: the reads, the changes and the setup file all come
// from it. See `.agents/docs/flows/setup.md`.
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { type Context } from "../context.ts";
import { placesOf } from "../team.ts";

// Where a setting is read: a checkout, a team, or Ducky itself, which has no `sourceId`.
export type At = {
  ducky: Context;
  // Everything about bots and workflows, as the database has it now.
  places: ReturnType<typeof placesOf>;
  sourceId: string;
  project?: DuckyProject;
};

export const atPlace = (
  ducky: Context,
  sourceId = "",
  project = ducky.projects.list().find((p) => p.sourceId === sourceId),
): At => ({ ducky, places: placesOf(ducky), sourceId, project });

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
  // What the page sends for a value that is allowed.
  request?(
    at: At,
    value: SetupValue,
  ): Maybe<{ path: string; request: unknown }>;
  // Why this change needs a code: it gives a right, spends more, or removes something.
  asks?(at: At, before: SetupValue, after: SetupValue): string | undefined;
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
