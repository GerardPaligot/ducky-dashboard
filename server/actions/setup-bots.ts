// The bots of a project or of a team. One that follows a team changes in the team, or only in
// its project, as the owner says with --where.
import { z } from "zod";
import { firstTool } from "../../services/index.ts";
import { changeLine, valueIn, valueWords } from "../../shared/allowed.ts";
import { newNames, offerPlace } from "../../shared/bot-names.ts";
import { asSaved, botsOf } from "../../shared/bots.ts";
import { unknownName } from "../../shared/closest.ts";
import { withEdit } from "../../shared/edits.ts";
import { firstLook, firstSettings, standard } from "../../shared/first-bot.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { accountFor } from "../../shared/launch.ts";
import { ownKind } from "../../shared/own-bots.ts";
import { computerOf } from "../../shared/places.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { kinds, usesOf } from "../../shared/schema/kinds.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { setupValue, type SetupValue } from "../../shared/schema/setup.ts";
import { teamEdit, type TeamEdit } from "../../shared/schema/team.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { deletionOf } from "../../shared/state/effects.ts";
import { lacksTool } from "../../shared/state/follow.ts";
import { toolsOf } from "../../shared/state/work.ts";
import { stable } from "../../shared/team.ts";
import { toolName } from "../../shared/tool-names.ts";
import { botsAt, triggers } from "../../shared/workflows-bots.ts";
import { defineShared, type Action } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { readAccounts, validateModel } from "../launch-accounts.ts";
import { startFacts } from "../start-facts.ts";
import { Refusal } from "../refusal.ts";
import {
  lookAgain,
  lookAt,
  lookFor,
  seenOf,
  unordered,
} from "../setup/again.ts";
import {
  accountNames,
  botFields,
  fieldsOf,
  firstJob,
  reasonFor,
  type BotField,
} from "../setup/bot-fields.ts";
import {
  editPaths,
  placeOfWhere,
  plannedEdit,
  teamOf,
  type Where,
} from "../setup/outcome.ts";
import { placeAsked } from "../setup/reads.ts";
import { atPlace, choice, type At } from "../setup/setting.ts";
import { workflowAt } from "../setup/settings-work.ts";
import { placesOf } from "../team.ts";
import { named } from "./common.ts";
import { madeDraft, quoted, wrong } from "./doing.ts";

const where = z.enum(["here", "team"]).optional();

const near = { team: text.optional(), where };

const fields = z.record(z.string(), setupValue);

type Values = z.infer<typeof fields>;

type Set = [BotField, SetupValue][];

const several = `Give several fields together with --stdin, such as {"fields":{"model":"<model>","reasoning":"<level>"}}.`;

// The bot that the owner named, or the one of the team that it comes from.
function botAt(
  ducky: Context,
  project: DuckyProject | undefined,
  asked: { bot: string; team?: string; where?: Where },
) {
  const place = placeAsked(ducky, project, asked.team);
  const places = placesOf(ducky);
  const bot = named(botsOf(places.bots, place.sourceId), asked.bot, "bot");
  const sourceId = placeOfWhere(places, place.sourceId, asked.where);
  if (sourceId === place.sourceId) return { bot, name: place.name, sourceId };
  const team = teamOf(places, place.sourceId)!;
  const from = linkOf(places, place.sourceId)?.bots.find(
    (l) => l.id === bot.id && l.as !== "left",
  )?.from;
  const theirs = botsOf(places.bots, sourceId).find((b) => b.id === from);
  if (!theirs)
    throw wrong(
      `This bot is only in this project, so ${team.name} cannot have this change. Use --where here.`,
    );
  return { bot: theirs, name: team.name, sourceId };
}

const withPlaces = (at: At, edit: TeamEdit): At => ({
  ...at,
  places: withEdit(at.places, edit) as At["places"],
});

// Each form of the page saves by itself.
const formOf = ({ on, request }: TeamEdit) =>
  [on, "type" in request ? request.type : ""].join(" ");

// One edit with all these values, and the bot and its place after it.
function editWith(first: At, bot: Bot, values: Set) {
  let at = first;
  let next = bot;
  const save = (one: Bot): TeamEdit => ({
    ...{ on: "bots", request: { type: "save", bots: [asSaved(one)] } },
  });
  let edit: TeamEdit | undefined;
  for (const [field, value] of values) {
    const made =
      field.edit?.(at, next, value) ??
      save({ ...next, ...field.write!(next, value) });
    if (edit && formOf(made) !== formOf(edit))
      throw wrong(
        "Ducky saves these fields separately, so change them in two commands.",
      );
    edit = made;
    if (made.on === "bots" && made.request.type === "save")
      next = made.request.bots[0];
    at = withPlaces(at, made);
  }
  edit ??= save(next);
  return { at: withPlaces(at, edit), bot: next, edit };
}

// The fields that the owner gave, in the order of the form, because one can decide what the
// next one allows.
async function valuesFor(
  ducky: Context,
  place: string,
  bot: Bot,
  given: Values,
): Promise<Set> {
  const values: Set = [];
  const now = () => editWith(atPlace(ducky, place), bot, values);
  const check = (key: string) => {
    const keys = fieldsOf(now().bot).map((f) => f.key);
    if (!keys.includes(key))
      throw new Refusal(404, unknownName("field", key, keys));
  };
  for (const field of botFields) {
    const value = given[field.key];
    if (value === undefined) continue;
    check(field.key);
    const { at, bot: next } = now();
    const words = [value].flat();
    const found = valueIn(
      await field.allowed(at, next),
      field.name,
      words.length ? words : ["none"],
    );
    if ("problem" in found) throw wrong(found.problem);
    values.push([field, found.value]);
  }
  Object.keys(given).forEach(check);
  return values;
}

// What the form of the page checks before it saves. Each start checks again.
async function checkSetup(
  ducky: Context,
  { name, settings }: Bot,
  tools: ReturnType<typeof toolsOf>,
) {
  const { account, orchestrator, provider, reasoning, model } = settings;
  const lacks = lacksTool({ name, settings } as Bot, tools);
  if (lacks) throw wrong(lacks.why);
  if (reasoning && !model)
    throw wrong(`A reasoning level needs a model. ${several}`);
  // The route asks the other computer.
  if (computerOf(account)) return;
  const tool = ducky.services.orchestrators.find((o) => o.id === orchestrator)!;
  const accounts = await readAccounts(ducky.services.tools, tool, provider);
  if (!Array.isArray(accounts))
    throw new Refusal(accounts.status, accounts.body.error);
  if (!accounts.some((a) => a.id === account && a.usable)) {
    const names = Object.keys(await accountNames(ducky, settings));
    throw wrong(
      `Choose a ${toolName(settings)} account that is signed in: ${names.join(", ") || "none is"}. Give several fields together with --stdin, such as {"fields":{"provider":"${provider}","account":"<account>"}}.`,
    );
  }
  const problem = await validateModel(tool, settings, account);
  if (problem)
    throw new Refusal(problem.status, `${problem.body.error} ${several}`);
}

// A text is too long for one line, so it is in the prompts.
const texts = ["instructions", "format"];

const lengthOf = (value: SetupValue) => {
  const words = valueWords(value);
  return words === "none" ? 0 : words.length;
};

const lineOf = (
  { key, name }: BotField,
  before: SetupValue,
  after: SetupValue,
) =>
  texts.includes(key)
    ? `${name}: ${lengthOf(before)} → ${lengthOf(after)} characters`
    : changeLine(name, before, after);

function readKeys(ducky: Context, { bot, keys, sourceId }: z.infer<typeof of>) {
  const at = atPlace(ducky, sourceId);
  return valuesOf(at, bot, keys);
}

function valuesOf(at: At, id: string, keys: string[]) {
  const bot = botsOf(at.places.bots, at.sourceId).find((b) => b.id === id);
  return keys.map((key) => {
    const field = bot && fieldsOf(bot).find((f) => f.key === key);
    return field ? unordered(field.read(bot, at)) : null;
  });
}

const of = z.object({
  ...{ sourceId: resourceId, bot: z.uuid(), keys: z.array(text) },
});

const happened = lookAgain(of, readKeys);

// What another kind gives and takes.
function kindLines(before: Bot, after: Bot, at: At) {
  if (before.kind === after.kind) return [];
  const uses = (a: Bot, b: Bot) =>
    usesOf(a.kind)
      .filter((use) => !usesOf(b.kind).includes(use))
      .map((use) => profileOf(use).use)
      .join(", ") || "nothing";
  const workflow = workflowAt(at);
  return [
    `It can now do this too: ${uses(after, before)}.`,
    `It cannot do this any more: ${uses(before, after)}.`,
    ...triggers
      .filter(
        ({ id }) =>
          botsAt(id, workflow, [before]).length &&
          !botsAt(id, workflow, [after]).length,
      )
      .map(
        ({ title }) =>
          `The step “${title}” of the workflow does not start it any more.`,
      ),
  ];
}

// Only what the page would send, so a value that the schema refuses never gets a code.
function parsed(edit: TeamEdit) {
  const { data, error } = teamEdit.safeParse(edit);
  if (data) return data;
  const bot =
    edit.on === "bots" && edit.request.type === "save"
      ? edit.request.bots[0]
      : undefined;
  if (bot?.job && !bot.job.skill && !bot.instructions.trim())
    throw wrong(
      `Write what it does in "instructions", or name a skill in "job.skill". ${several}`,
    );
  const [{ message, path }] = error.issues;
  throw wrong(`Check ${path.at(-1)?.toString() ?? "the values"}. ${message}`);
}

const change = defineShared({
  ...{ name: "bot-change", command: "bot", needsCode: false, place: "team" },
  asks: true,
  ...{ path: editPaths, values: ["bot", "field?", "value?..."] },
  about:
    'Changes one field of a bot. ducky bot show <bot> lists them. --stdin takes several, such as {"fields":{"tool":"<tool>","account":"<account>"}}.',
  input: z.strictObject({
    ...{ bot: text, field: text.optional() },
    value: z.array(text).max(100).optional(),
    ...{ fields: fields.optional(), ...near },
  }),
  async draft(ducky, project, asked) {
    const { field, fields: more = {}, value = [] } = asked;
    if (field !== undefined && !value.length)
      throw wrong(`Give a value after ${field}.`);
    const given: Values = {
      ...more,
      ...(field !== undefined && {
        [field]: value.length === 1 ? value[0] : value,
      }),
    };
    if (!Object.keys(given).length)
      throw wrong("Name a field and its value, or give fields with --stdin.");
    const { bot, name: where, sourceId } = botAt(ducky, project, asked);
    if (given.kind === ownKind && bot.kind !== ownKind)
      if (!Object.keys(given).some((key) => key.startsWith("job.")))
        throw wrong(
          `A job of your own also needs its values: {"fields":{"kind":"${ownKind}","instructions":"<what it does>","job.on":"task","job.writes":"off","job.asks":"on"}} with --stdin.`,
        );
    const values = await valuesFor(ducky, sourceId, bot, given);
    const data = await startFacts(ducky).overview();
    const checked = editWith(atPlace(ducky, sourceId), bot, values);
    if (stable(checked.bot.settings) !== stable(bot.settings))
      await checkSetup(ducky, checked.bot, toolsOf(data, sourceId));
    const plan = await plannedEdit(ducky, {
      ...{ data, sourceId, where: asked.where },
      editOf(places) {
        const now = botsOf(places.bots, sourceId).find((b) => b.id === bot.id);
        if (!now) throw wrong("This bot was deleted. Create a new one.");
        const at = { ...atPlace(ducky, sourceId), places };
        return parsed(editWith(at, now, values).edit);
      },
    });
    const [before, after] = [plan.before, plan.after].map((places) => {
      const at = { ...atPlace(ducky, sourceId), places };
      return {
        ...{ at, bot: places.bots.find((b) => b.id === bot.id)! },
      };
    });
    const changes = botFields.flatMap((one) => {
      const [was, is] = [before, after].map(({ at, bot }) =>
        !one.of || one.of(bot) ? one.read(bot, at) : undefined,
      );
      return stable(unordered(was ?? "none")) ===
        stable(unordered(is ?? "none"))
        ? []
        : [{ field: one, was, is }];
    });
    const keys = [
      ...new Set([...Object.keys(given), ...changes.map((c) => c.field.key)]),
    ].sort();
    const hasKind = changes.some(({ field }) => field.key === "kind");
    const reasons = changes.flatMap(({ field, is, was }) =>
      // The new kind says it already.
      hasKind && field.key === "review.use"
        ? []
        : (reasonFor(field, was, is) ?? []),
    );
    const lines = changes.map(({ field, is, was }) =>
      lineOf(field, was ?? "none", is ?? "none"),
    );
    const written = changes.filter(({ field }) => texts.includes(field.key));
    return madeDraft(plan.path, {
      request: plan.request,
      asks: reasons.length || plan.asks ? true : undefined,
      title: `Changes ${bot.name} of ${where}.`,
      lines: [
        ...lines,
        ...kindLines(before.bot, after.bot, before.at),
        ...plan.lines,
      ],
      warnings: [...new Set([...reasons, ...plan.warnings])],
      prompts: written.length
        ? written.map(({ field, is }) => ({
            name: `${field.name} of ${after.bot.name}`,
            text: valueWords(is ?? "none"),
          }))
        : undefined,
      seen: seenOf(
        { sourceId, bot: bot.id, keys },
        valuesOf(before.at, bot.id, keys),
        valuesOf(after.at, bot.id, keys),
      ),
      ...{ target: "bot " + bot.id, done: lines.join("; ") },
    });
  },
  happened,
});

const add = defineShared({
  ...{ name: "bot-add", command: "bot", needsCode: true, place: "team" },
  ...{ path: editPaths, values: ["kind", "name?"] },
  about:
    'Adds a bot with the settings that the page suggests. --tool names its agent tool. --stdin takes its other values, such as {"fields":{"model":"<model>"}}.',
  input: z.strictObject({
    ...{ kind: text, name: text.optional(), team: text.optional() },
    ...{ tool: orchestratorId.optional(), fields: fields.optional() },
  }),
  async draft(ducky, project, { fields: more = {}, team, ...asked }, id) {
    const place = placeAsked(ducky, project, team);
    const { sourceId } = place;
    const names = Object.fromEntries(kinds.map((k) => [k.id, k.name]));
    const found = valueIn(choice(names), "Kind", [asked.kind]);
    if ("problem" in found) throw wrong(found.problem);
    const kind = found.value as Bot["kind"];
    const data = await startFacts(ducky).overview();
    const tools = toolsOf(data, sourceId);
    const word = (key: string) => {
      const value = more[key];
      return typeof value === "string" ? value : undefined;
    };
    const wanted = orchestratorId.safeParse(asked.tool ?? word("tool")).data;
    const usual = tools.includes(firstTool()) ? firstTool() : tools[0];
    const tool = wanted ?? usual;
    if (!tool)
      throw wrong(
        "No agent tool of this project works now, so a bot cannot start there.",
      );
    const suggested = firstSettings(
      ...([ducky.bots.suggestions(), { kind, sourceId }, tool] as const),
    );
    const first =
      suggested.orchestrator === tool ||
      (!wanted && tools.includes(suggested.orchestrator))
        ? suggested
        : { ...standard, orchestrator: tool };
    const provider = (word("provider") ??
      first.provider) as typeof first.provider;
    const setup =
      provider === first.provider
        ? first
        : { provider, orchestrator: first.orchestrator };
    const ref = { orchestrator: setup.orchestrator, provider };
    const accounts = await readAccounts(
      ducky.services.tools,
      ducky.services.orchestrators.find((o) => o.id === ref.orchestrator)!,
      provider,
    );
    const given =
      word("account") ?? ("account" in setup ? setup.account : undefined);
    const preferred = ducky.projects.preferredAccount(sourceId, ref);
    const account =
      given ??
      (Array.isArray(accounts)
        ? accountFor({ accounts, preferred })?.id
        : undefined);
    if (!account)
      throw wrong(
        Array.isArray(accounts)
          ? `Choose a ${toolName(ref)} account: ${
              accounts
                .filter((a) => a.usable)
                .map((a) => a.id)
                .join(", ") || "none is signed in"
            }. Give it with --stdin, such as {"fields":{"account":"<account>"}}.`
          : accounts.body.error,
      );
    const look = firstLook(ducky.bots.list(), sourceId, kind);
    const base: Bot = {
      ...{ ...look, name: asked.name?.trim() ?? look.name },
      ...{ id: id("bot"), sourceId, kind, comments: false },
      settings: { ...setup, account },
      ...(kind === ownKind && { job: firstJob }),
    };
    const { kind: _, name: __, tool: ___, ...rest } = more;
    const values = await valuesFor(ducky, sourceId, base, rest);
    const checked = editWith(atPlace(ducky, sourceId), base, values).bot;
    await checkSetup(ducky, checked, tools);
    const plan = await plannedEdit(ducky, {
      ...{ data, sourceId },
      editOf: (places) =>
        parsed(
          editWith({ ...atPlace(ducky, sourceId), places }, base, values).edit,
        ),
    });
    const at = { ...atPlace(ducky, sourceId), places: plan.after };
    const bot = plan.after.bots.find((b) => b.id === base.id)!;
    const shown = fieldsOf(bot).filter(
      (f) => !texts.includes(f.key) && !f.key.startsWith("review."),
    );
    const { instructions } = bot;
    return madeDraft(plan.path, {
      request: plan.request,
      title: `Adds ${bot.name} to ${place.name}, ${names[kind]}.`,
      lines: [
        ...shown.map((f) => `${f.name}: ${valueWords(f.read(bot, at))}`),
        ...(instructions
          ? [`Instructions: ${instructions.length} characters`]
          : []),
        "The workflow starts it only after you add it there.",
        ...plan.lines,
      ],
      warnings: [
        ...shown.flatMap((f) => reasonFor(f, undefined, f.read(bot, at)) ?? []),
        ...plan.warnings,
      ],
      prompts: instructions
        ? [{ name: `Instructions of ${bot.name}`, text: instructions }]
        : undefined,
      seen: lookFor({ bot: bot.id }),
      ...{ target: `bots ${sourceId}`, done: `Added ${bot.name}.` },
    });
  },
  happened: lookAt(z.object({ bot: z.uuid() }), ({ bots }, { bot }) =>
    bots.list().some((b) => b.id === bot) ? "done" : "nothing",
  ),
  result: ({ ids }): Record<string, string> =>
    ids.bot ? { bot: ids.bot } : {},
});

const rename = defineShared({
  ...{ name: "bot-rename", command: "bot", needsCode: false, place: "team" },
  asks: true,
  ...{ path: editPaths, values: ["bot", "name"] },
  about: "Gives a bot another name. An open conversation keeps its title.",
  input: z.strictObject({ ...{ bot: text, name: text }, ...near }),
  async draft(ducky, project, asked) {
    const { bot, name: where, sourceId } = botAt(ducky, project, asked);
    const data = await startFacts(ducky).overview();
    const to = asked.name.trim();
    const plan = await plannedEdit(ducky, {
      ...{ data, sourceId, where: asked.where },
      editOf: () =>
        parsed({
          on: "bots",
          request: {
            ...{ type: "rename", sourceId },
            names: [{ id: bot.id, from: bot.name, to }],
          },
        }),
    });
    const line = changeLine("Name", bot.name, to);
    return madeDraft(plan.path, {
      request: plan.request,
      asks: plan.asks ? true : undefined,
      title: `Renames ${bot.name} of ${where}.`,
      ...{ lines: [line, ...plan.lines], warnings: plan.warnings },
      seen: seenOf(
        ...([
          { sourceId, bot: bot.id, keys: ["name"] },
          [bot.name],
          [to],
        ] as const),
      ),
      ...{ target: "bot " + bot.id, done: line },
    });
  },
  happened,
});

const remove = defineShared({
  ...{ name: "bot-delete", command: "bot", needsCode: true, place: "team" },
  ...{ path: editPaths, values: ["bot"] },
  about: "Deletes a bot. Its agents go on, and keep its name.",
  input: z.strictObject({ bot: text, ...near }),
  async draft(ducky, project, asked) {
    const { bot, name: where, sourceId } = botAt(ducky, project, asked);
    const data = await startFacts(ducky).overview();
    const plan = await plannedEdit(ducky, {
      ...{ data, sourceId, where: asked.where },
      editOf: () => ({ on: "bots", request: { type: "delete", id: bot.id } }),
    });
    const { lost, note } = deletionOf(bot, data);
    return madeDraft(plan.path, {
      request: plan.request,
      title: `Deletes ${bot.name} of ${where}.`,
      lines: [...(note ? [note] : []), ...plan.lines],
      warnings: [...new Set([...lost, ...plan.warnings])],
      seen: lookFor({ bot: bot.id }),
      ...{ target: "bot " + bot.id, done: `Deleted ${bot.name}.` },
    });
  },
  happened: lookAt(z.object({ bot: z.uuid() }), ({ bots }, { bot }) =>
    bots.list().some((b) => b.id === bot && !b.deleted) ? "nothing" : "done",
  ),
});

// The bots that Ducky asks about since an old update.
const askedAbout = ({ bots }: Context, question: "alike" | "instructed") =>
  bots
    .list()
    .filter(
      (b) =>
        !b.deleted && (question === "alike" ? b.alike : b.was === "custom"),
    );

const kept = z.object({
  question: z.enum(["alike", "instructed"]),
  ids: z.array(z.uuid()),
});

// The two questions of an old update, which the page shows until they have an answer. Nothing
// asks them again, so each one needs a code.
const keep = defineShared({
  ...{ name: "bot-keep", command: "bot", needsCode: true, place: "ducky" },
  ...{ path: "/api/bots", values: ["question", "bot?..."] },
  about:
    "Keeps bots that an update of Ducky asks about: alike for those that got the same kind, instructed for those that only followed their instructions. Without a bot, all of them.",
  input: z.strictObject({
    question: z.enum(["alike", "instructed"]),
    bot: z.array(text).max(1000).optional(),
  }),
  async draft(ducky, _, { bot: wanted, question }) {
    const asked = askedAbout(ducky, question);
    const chosen = wanted?.map((one) => named(asked, one, "bot")) ?? asked;
    if (!chosen.length) throw wrong("Ducky does not ask this about a bot now.");
    const names = chosen.map((b) => quoted(b.name)).join(", ");
    const ids = chosen.map((b) => b.id);
    return madeDraft("/api/bots", {
      request: { type: "keep", question, ids },
      title: `Keeps ${names} as they are.`,
      lines: ["Ducky does not ask this about them again."],
      seen: lookFor({ question, ids }),
      ...{ target: "bots keep " + question, done: `Kept ${names}.` },
    });
  },
  happened: lookAt(kept, (ducky, { ids, question }) =>
    askedAbout(ducky, question).some((b) => ids.includes(b.id))
      ? "nothing"
      : "done",
  ),
});

const offersNames = (ducky: Context, place: string) =>
  !ducky.bots.keptNames().includes(place) &&
  newNames(place, placesOf(ducky), (id) => ducky.projects.enabled().has(id))
    .length > 0;

const keepNames = defineShared({
  ...{ name: "bot-keep-names", command: "bot", needsCode: true },
  ...{ place: "team", path: "/api/bots", values: [] },
  about: "Keeps the names of the bots, so that Ducky offers no new ones here.",
  input: z.strictObject({ team: text.optional() }),
  async draft(ducky, project, { team }) {
    const { sourceId } = placeAsked(ducky, project, team);
    const place = offerPlace(sourceId, placesOf(ducky).follows);
    if (!offersNames(ducky, place))
      throw wrong("Ducky offers no new names here.");
    return madeDraft("/api/bots", {
      request: { type: "keepNames", sourceId: place },
      title: "Keeps the names of these bots.",
      lines: ["Ducky does not offer new names here again."],
      seen: lookFor({ place }),
      ...{ target: "bots names " + place, done: "Your names stay." },
    });
  },
  happened: lookAt(z.object({ place: resourceId }), ({ bots }, { place }) =>
    bots.keptNames().includes(place) ? "done" : "nothing",
  ),
});

export const botActions: Action[] = [
  ...[add, change, rename, remove, keep, keepNames],
];
