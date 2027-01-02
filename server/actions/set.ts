// `ducky set`: one change of one setting. The register says what it means, so nothing here
// knows a setting. See `.agents/docs/flows/setup.md`.
import { z } from "zod";
import { changeLine, valueIn } from "../../shared/allowed.ts";
import { unknownName } from "../../shared/closest.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { defineShared } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { lookAgain, seenOf, unordered } from "../setup/again.ts";
import { placeAsked } from "../setup/reads.ts";
import { atPlace, inTeam, type Setting } from "../setup/setting.ts";
import { allSettings } from "../setup/settings.ts";
import { madeDraft, wrong } from "./doing.ts";

function settingOf(ducky: Context, wanted: string) {
  const all = allSettings(ducky);
  const found = all.find((s) => s.key.toLowerCase() === wanted.toLowerCase());
  if (found) return found;
  throw new Refusal(
    404,
    unknownName(
      "setting",
      wanted,
      all.map((s) => s.key),
    ),
  );
}

// Where it is changed. A setting of Ducky ignores the project.
function placeFor(
  ducky: Context,
  { key, place }: Setting,
  project: DuckyProject | undefined,
  team: string | undefined,
) {
  if (place === "ducky") return { sourceId: "", name: "Ducky" };
  const found = placeAsked(ducky, project, team);
  if (place === "project" && inTeam(found))
    throw wrong(`A team has no ${key}. Choose a project with --project.`);
  return found;
}

const of = z.object({ key: text, sourceId: resourceId.or(z.literal("")) });

const readNow = async (ducky: Context, { key, sourceId }: z.infer<typeof of>) =>
  unordered(await settingOf(ducky, key).read(atPlace(ducky, sourceId)));

export const set = defineShared({
  ...{ name: "set", command: "set", needsCode: false, place: "team" },
  about:
    "Changes one setting. ducky settings shows their names, their values and what is allowed.",
  values: ["setting", "value..."],
  path: [
    ...["/api/projects/services", "/api/computers/runs-on"],
    "/api/task-places",
  ],
  input: z.strictObject({
    setting: text.min(1).max(200),
    value: z.array(text.max(4096)).max(100).default([]),
    team: text.optional(),
  }),
  async draft(ducky, project, { setting: wanted, team, value: words }) {
    const setting = settingOf(ducky, wanted);
    const { changedBy, key, name } = setting;
    if (changedBy) throw wrong(`Another command changes it: ${changedBy}.`);
    if (!setting.request)
      throw wrong("The command cannot change it yet, so use the page.");
    const { name: where, sourceId } = placeFor(ducky, setting, project, team);
    const allowed = await setting.allowed(atPlace(ducky, sourceId));
    const found = valueIn(allowed, name, words);
    if ("problem" in found) throw wrong(found.problem);
    const first = atPlace(ducky, sourceId);
    const after = (await setting.normal?.(first, found.value)) ?? found.value;
    const sent = await setting.request(first, after);
    // Last, so that it is what is there now.
    const at = atPlace(ducky, sourceId);
    const before = await setting.read(at);
    const reason = setting.asks?.(at, before, after);
    const line = changeLine(name, before, after);
    return madeDraft(sent.path, {
      ...{ request: sent.request, asks: reason ? true : undefined },
      title: `Changes a setting of ${where}.`,
      lines: [line],
      warnings: reason ? [reason] : [],
      seen: seenOf({ key, sourceId }, unordered(before), unordered(after)),
      ...{ target: `setting ${sourceId} ${key}`, done: line },
    });
  },
  happened: lookAgain(
    of,
    readNow,
    (ducky, { key }) => !!settingOf(ducky, key).partly,
  ),
});
