// The setup file: what it holds, and what it never holds. See `.agents/docs/flows/setup.md`.
import { z } from "zod";
import { designs } from "../../shared/designs.ts";
import { answererOf } from "../../shared/blocked.ts";
import { asSaved, botsOf, plain } from "../../shared/bots.ts";
import { unknownName } from "../../shared/closest.ts";
import { ruleProblem } from "../../shared/edits.ts";
import { harnessOf } from "../../shared/harness.ts";
import { leakIn, type HiddenTitle } from "../../shared/lessons.ts";
import { hasPrivateAddress } from "../../shared/private-addresses.ts";
import { ruleOf } from "../../shared/rules.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { usesOf } from "../../shared/schema/kinds.ts";
import {
  fileFormat,
  fileLimit,
  setupFile,
  type FileBot,
  type SetupFile,
} from "../../shared/schema/setup-file.ts";
import { type SetupValue } from "../../shared/schema/setup.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { botsAt, reviewsOf, reviewUse } from "../../shared/workflows-bots.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { readTitles } from "../titles.ts";
import { packageVersion } from "../storage/release.ts";
import { atPlace, type At, type Setting } from "./setting.ts";
import { chiefAt, workflowAt, workSettings } from "./settings-work.ts";

const wrong = (says: string) => new Refusal(409, says);

// A register can wait for a tool. What a file holds is always in the database.
export function ready<T>(value: T | Promise<T>): T {
  if (value instanceof Promise) throw Error("A setting of a file waits");
  return value;
}

// A function, because the settings read the routes, which read this file.
export const fileSettings = () => workSettings.filter((s) => s.inFile);

// What only a project has.
export const isForTeam = ({ place }: Pick<Setting, "place">) =>
  place === "team";

const settingIn = (key: string) => fileSettings().find((s) => s.key === key);

const pathText = (path: PropertyKey[]) => path.map(String).join(".");

// The file that somebody gives, or why Ducky does not take it.
export function readFile(value: unknown): SetupFile {
  const first = z
    .looseObject({ ducky: z.literal("setup"), format: z.int().min(1) })
    .safeParse(value);
  if (!first.success)
    throw wrong(
      "This is no setup file of Ducky. Write one with ducky setup export.",
    );
  if (first.data.format > fileFormat)
    throw wrong(
      "This file is from a newer Ducky. Update Ducky, then try again.",
    );
  if (JSON.stringify(value).length > fileLimit)
    throw wrong(`The file has more than ${fileLimit} characters.`);
  const { data: file, error } = setupFile.safeParse(value);
  if (!file) {
    const [issue] = error.issues;
    throw wrong(
      issue.code === "unrecognized_keys"
        ? `Ducky does not know this field of the file: ${pathText([...issue.path, issue.keys[0]])}.`
        : `Check ${pathText(issue.path)} in the file. ${issue.message}`,
    );
  }
  const names = file.bots.map((b) => plain(b.name));
  const twice = file.bots.find((b, i) => names.indexOf(plain(b.name)) !== i);
  if (twice) throw wrong(`The file has two bots with the name ${twice.name}.`);
  for (const key of Object.keys(file.settings)) {
    const setting = settingIn(key);
    if (!setting)
      throw wrong(
        "This setting cannot be in a file. " +
          unknownName(
            "setting of a file",
            key,
            fileSettings().map((s) => s.key),
          ),
      );
    if (file.kind === "team" && !isForTeam(setting))
      throw wrong(`The file is for a team, and a team has no ${key}.`);
  }
  return file;
}

// Every text of a value, however deep it is.
const textsIn = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(textsIn)
      : [];

// Why a file shows something private. It names the place and never the text, because the owner
// can show the answer to others.
export function leakOf({ bots, settings }: SetupFile, titles: HiddenTitle[]) {
  const found = (value: unknown) => {
    for (const text of textsIn(value)) {
      const leak =
        leakIn(text, titles) ??
        (hasPrivateAddress(text)
          ? "an address of a private network"
          : undefined);
      if (leak) return leak;
    }
  };
  const says = (place: string, leak: string) =>
    `A setup file cannot have ${leak}. Take it out of ${place} first.`;
  for (const [i, { name, ...fields }] of bots.entries()) {
    const own = found(name);
    if (own) return says(`the name of bot ${i + 1}`, own);
    for (const [field, value] of Object.entries(fields)) {
      const leak = found(value);
      if (leak) return says(`${field} of ${name}`, leak);
    }
  }
  for (const [key, value] of Object.entries(settings)) {
    const leak = found(value);
    if (leak) return says(key, leak);
  }
}

// Refuses a file with something private. A title that Ducky could not read could be in it.
export async function checkLeaks(
  ducky: Context,
  sourceId: string,
  file: SetupFile,
) {
  const followers = new Set(
    isTeamId(sourceId)
      ? ducky.team
          .follows()
          .filter((f) => f.team === sourceId)
          .map((f) => f.sourceId)
      : [sourceId],
  );
  const projects = ducky.projects
    .list()
    .filter((p) => followers.has(p.sourceId));
  // A team without a project still meets the titles that Ducky knows.
  const asked = projects.length ? projects : [{ id: "" }];
  let titles: HiddenTitle[];
  try {
    titles = (
      await Promise.all(
        asked.map((project) => readTitles(ducky.services, ducky, project)),
      )
    ).flat();
  } catch {
    throw new Refusal(
      502,
      "Ducky could not read the titles of the private tasks, so it cannot check this file. Try again.",
    );
  }
  const leak = leakOf(file, titles);
  if (leak) throw wrong(leak);
}

export function fileBotOf(at: At, bot: Bot): FileBot {
  const { places, sourceId } = at;
  const { comments, createsIssues, format, instructions, job } = asSaved(bot);
  const { kind, name, picture, settings } = bot;
  const workflow = workflowAt(at);
  const reviews = botsAt("review", workflow, [bot]).length > 0;
  const saved = ruleOf(places.workflows.rules, sourceId, bot.id);
  // The one that always reviews can still have a rule from before.
  const rule =
    saved &&
    !ruleProblem(
      { ...{ type: "rule", sourceId, rule: saved }, botId: bot.id },
      places,
    )
      ? saved
      : undefined;
  return {
    ...{ name, picture, kind },
    ...{ tool: settings.orchestrator, provider: settings.provider },
    model: settings.model ?? null,
    reasoning: settings.reasoning ?? null,
    ...{ instructions, comments },
    ...(kind === "assistant" && { createsIssues: !!createsIssues }),
    ...(usesOf(kind).some(designs) && { format: format ?? null }),
    ...(job && { job }),
    ...(reviews && {
      review: {
        ...{ files: rule?.files ?? [], lines: rule?.lines ?? null },
        ...(reviewsOf(kind).length > 1 && { use: reviewUse(workflow, bot) }),
      },
    }),
  };
}

// What counts while the place has no Chief of Staff, in place of a choice for one.
const withoutChief: Record<string, string> = {
  ...{ "decide.merge": "you", "decide.answer": "you" },
  "review.chooses": "all",
};

const valueOf = (setting: Setting, at: At): SetupFile["settings"][string] => {
  const { places, sourceId } = at;
  if (setting.key === "harness") return harnessOf(sourceId, places);
  const alone = withoutChief[setting.key];
  if (alone && !chiefAt(at)) return alone;
  // What the team of this project says, because the other place has no such team.
  if (setting.key === "decide.answer")
    return answererOf(
      { ...places.workflows, follows: places.follows },
      sourceId,
    );
  return ready<SetupValue>(setting.read(at));
};

export function fileOf(
  at: At,
  writtenBy: SetupFile["writtenBy"] = { version: packageVersion() },
): SetupFile {
  const isTeam = isTeamId(at.sourceId);
  return setupFile.parse({
    ...{ ducky: "setup", format: fileFormat, writtenBy },
    kind: isTeam ? "team" : "project",
    bots: botsOf(at.places.bots, at.sourceId).map((b) => fileBotOf(at, b)),
    settings: Object.fromEntries(
      fileSettings()
        .filter((s) => !isTeam || isForTeam(s))
        .map((s) => [s.key, valueOf(s, at)]),
    ),
  });
}

export async function exportSetup(ducky: Context, sourceId: string) {
  // Only a release knows its commit.
  const now = await ducky.services.updates?.status().catch(() => undefined);
  const file = fileOf(atPlace(ducky, sourceId), {
    version: packageVersion(),
    commit: now?.live.commit,
  });
  await checkLeaks(ducky, sourceId, file);
  return file;
}
