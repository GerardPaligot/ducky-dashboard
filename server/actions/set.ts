// `ducky set`: one change of one setting. The register says what it means, so nothing here
// knows a setting. See `.agents/docs/flows/setup.md`.
import { z } from "zod";
import { changeLine, valueIn } from "../../shared/allowed.ts";
import { unknownName } from "../../shared/closest.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type SetupValue } from "../../shared/schema/setup.ts";
import { teamNameOf } from "../../shared/team.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { defineShared } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { lookAgain, seenOf, unordered } from "../setup/again.ts";
import {
  editPaths,
  placeOfWhere,
  plannedEdit,
  teamOf,
  type Where,
} from "../setup/outcome.ts";
import { placeAsked } from "../setup/reads.ts";
import { atPlace, inTeam, type At, type Setting } from "../setup/setting.ts";
import { allSettings } from "../setup/settings.ts";
import { startFacts } from "../start-facts.ts";
import { placesOf } from "../team.ts";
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

const marked = ({ ordered }: Setting, value: SetupValue) =>
  ordered ? value : unordered(value);

async function readNow(ducky: Context, { key, sourceId }: z.infer<typeof of>) {
  const setting = settingOf(ducky, key);
  return marked(setting, await setting.read(atPlace(ducky, sourceId)));
}

// What the page would send, with the value before and after it.
async function sentBy(
  ducky: Context,
  setting: Setting,
  {
    given,
    sourceId,
    where,
  }: { given: SetupValue; sourceId: string; where?: Where },
) {
  if (setting.edit) {
    const plan = await plannedEdit(ducky, {
      ...{ data: await startFacts(ducky).overview(), sourceId, where },
      editOf: (places) =>
        setting.edit!({ ...atPlace(ducky, sourceId), places }, given),
    });
    const read = (places: At["places"]) =>
      setting.read({ ...atPlace(ducky, sourceId), places });
    const [before, after] = [await read(plan.before), await read(plan.after)];
    return { ...plan, before, after };
  }
  const first = atPlace(ducky, sourceId);
  const after = (await setting.normal?.(first, given)) ?? given;
  const sent = await setting.request!(first, after, given);
  // Last, so that it is what is there now.
  const before = await setting.read(atPlace(ducky, sourceId));
  const team = setting.inFile && teamOf(placesOf(ducky), sourceId);
  return {
    ...{ lines: [], ...sent, before, after },
    warnings: team
      ? [`This project follows ${team.name}, so this needs your yes.`]
      : [],
    asks: !!team,
  };
}

export const set = defineShared({
  ...{ name: "set", command: "set", needsCode: false, place: "team" },
  asks: true,
  about:
    "Changes one setting. ducky settings shows their names, their values and what is allowed.",
  values: ["setting", "value..."],
  path: [
    ...["/api/projects/services", "/api/computers/runs-on"],
    ...["/api/task-places", "/api/harness", ...editPaths],
    ...["/api/relay", "/api/update/repository"],
  ],
  input: z.strictObject({
    setting: text.min(1).max(200),
    value: z.array(text.max(4096)).max(100).default([]),
    // The value of a setting that no word can say, such as the harness.
    json: z.unknown().optional(),
    team: text.optional(),
    where: z.enum(["here", "team"]).optional(),
  }),
  async draft(ducky, project, { json, setting: wanted, ...asked }) {
    const setting = settingOf(ducky, wanted);
    const { changedBy, key, name } = setting;
    if (changedBy) throw wrong(`Another command changes it: ${changedBy}.`);
    if (!setting.request && !setting.edit)
      throw wrong("The command cannot change it yet, so use the page.");
    if (asked.where && !setting.edit)
      throw wrong(`${key} is only of its own place, so leave out --where.`);
    const near = placeFor(ducky, setting, project, asked.team);
    const sourceId = placeOfWhere(
      ...([placesOf(ducky), near.sourceId, asked.where] as const),
    );
    const where =
      sourceId === near.sourceId
        ? near.name
        : teamNameOf(placesOf(ducky), sourceId);
    const words = json === undefined ? asked.value : [JSON.stringify(json)];
    const allowed = await setting.allowed(atPlace(ducky, sourceId));
    const found = valueIn(allowed, name, words);
    if ("problem" in found) throw wrong(found.problem);
    const plan = await sentBy(ducky, setting, {
      ...{ given: found.value, sourceId, where: asked.where },
    });
    const { after, before } = plan;
    const reason = setting.asks?.(atPlace(ducky, sourceId), before, after);
    const line = changeLine(name, before, after);
    return madeDraft(plan.path, {
      request: plan.request,
      asks: reason || plan.asks ? true : undefined,
      title: `Changes a setting of ${where}.`,
      lines: [line, ...plan.lines],
      warnings: [...(reason ? [reason] : []), ...plan.warnings],
      seen: seenOf(
        { key, sourceId },
        marked(setting, before),
        marked(setting, after),
      ),
      ...{ target: `setting ${sourceId} ${key}`, done: line },
    });
  },
  happened: lookAgain(
    of,
    readNow,
    (ducky, { key }) => !!settingOf(ducky, key).partly,
  ),
});
