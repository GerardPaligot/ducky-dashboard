// What a setup file does to a project or a team. The plan has no wait in it: it reads what is
// known, and starts again when something has to be learned first. So nothing changes between
// the last plan and the save.
import { asSaved, formatExcess, plain } from "../../shared/bots.ts";
import { valueIn } from "../../shared/allowed.ts";
import { unknownName } from "../../shared/closest.ts";
import { editProblem, withEdit } from "../../shared/edits.ts";
import { outcomeOf } from "../../shared/follow.ts";
import { followersOf, settled } from "../../shared/follow-sync.ts";
import { harnessOf, sameHarness } from "../../shared/harness.ts";
import { accountFor } from "../../shared/launch.ts";
import { limitsOf } from "../../shared/limits.ts";
import { ruleOf } from "../../shared/rules.ts";
import { botRequest, type Bot } from "../../shared/schema/bots.ts";
import { kindOf } from "../../shared/schema/kinds.ts";
import { onPull } from "../../shared/schema/local.ts";
import { rule as ruleSchema } from "../../shared/schema/rules.ts";
import {
  type ApplyRequest,
  type FileBot,
  type SetupFile,
} from "../../shared/schema/setup-file.ts";
import { type ShownAction } from "../../shared/schema/confirmations.ts";
import { type SetupValue } from "../../shared/schema/setup.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  isTeamId,
  type TeamEdit,
  type TeamEffect,
} from "../../shared/schema/team.ts";
import { orchestratorNames, type ToolRef } from "../../shared/schema/tools.ts";
import { hasCode } from "../../shared/tasks.ts";
import { fingerprint, stable, type Places } from "../../shared/team.ts";
import { toolName } from "../../shared/tool-names.ts";
import { reviewsOf, usesIn, botsAt } from "../../shared/workflows-bots.ts";
import { renameChats } from "../chats.ts";
import { type Context } from "../context.ts";
import { readAccounts, validateModel } from "../launch-accounts.ts";
import { notInDucky } from "../messages.ts";
import { Refusal } from "../refusal.ts";
import { ok, refuse, type Answer } from "../route.ts";
import { stackProblem } from "../routes/stacks.ts";
import { startFacts } from "../start-facts.ts";
import { checkSetups, factsOf, takesBots } from "../team.ts";
import {
  checkLeaks,
  fileSettings,
  isForTeam,
  readFile,
  ready,
} from "./file.ts";
import { botLines, reachLines, settingLines, valueNow } from "./apply-shown.ts";
import { effectsIn, placeMark, teamOf } from "./outcome.ts";
import {
  atPlace,
  inTeam,
  none,
  wordsIn,
  type At,
  type Setting,
  type SetupPlaces,
} from "./setting.ts";
import {
  botsAtPlace,
  harnessLines,
  limitsAt,
  reviewAt,
  workflowAt,
} from "./settings-work.ts";

const wrong = (says: string) => new Refusal(409, says);

// Something that the plan needs from a tool or a service, and does not have yet.
class Unknown extends Error {}

function learning() {
  const known = new Map<string, unknown>();
  const asked = new Map<string, () => Promise<unknown>>();
  return {
    of<T>(key: string, read: () => Promise<T>): T {
      if (known.has(key)) return known.get(key) as T;
      asked.set(key, read);
      throw new Unknown();
    },
    async learn() {
      const missing = [...asked];
      asked.clear();
      await Promise.all(
        missing.map(async ([key, read]) => known.set(key, await read())),
      );
    },
  };
}

type Learning = ReturnType<typeof learning>;

type Asked = {
  sourceId: string;
  file: SetupFile;
  ids: ApplyRequest["ids"];
  // What the page knows of every project, for the words.
  data: Snapshot;
};

export type Plan = {
  before: SetupPlaces;
  after: SetupPlaces;
  seen: string;
  shown: Pick<ShownAction, "lines" | "warnings" | "prompts">;
  // Whether Ducky merges by itself after it, and did not before.
  merges: boolean;
};

// The places during the plan. Each edit has the rules of its form on the page.
function editing(ducky: Context, sourceId: string, unusable: Unusable) {
  let at = atPlace(ducky, sourceId);
  const effects: TeamEffect[][] = [];
  const facts = { ...factsOf(ducky), unusable };
  const to = (places: Places) => {
    at = { ...at, places: places as SetupPlaces };
  };
  return {
    at: () => at,
    effects,
    to,
    edit(edit: TeamEdit) {
      if (!inTeam(at)) {
        const problem = editProblem(edit, at.places);
        if (problem) throw wrong(problem);
        return to(withEdit(at.places, edit));
      }
      const outcome = outcomeOf({ type: "all", edit }, at.places, facts);
      if ("problem" in outcome)
        throw new Refusal(outcome.status, outcome.problem);
      effects.push(outcome.projects);
      to(outcome.after);
    },
  };
}

type Unusable = ReturnType<typeof checkSetups>["unusable"];

type Editing = ReturnType<typeof editing>;

// A team has no default account, and names no project that has one.
function accountOf(
  ducky: Context,
  sourceId: string,
  { name, ...ref }: ToolRef & { name: string },
  { of }: Learning,
) {
  const tool = ducky.services.orchestrators.find(
    (o) => o.id === ref.orchestrator,
  )!;
  const accounts = of(stable(["accounts", ref]), () =>
    readAccounts(ducky.services.tools, tool, ref.provider),
  );
  if (!Array.isArray(accounts))
    throw new Refusal(accounts.status, `${name}: ${accounts.body.error}`);
  const isTeam = isTeamId(sourceId);
  const preferred = isTeam
    ? undefined
    : ducky.projects.preferredAccount(sourceId, ref);
  const account = accountFor({ accounts, preferred })?.id;
  if (account) return account;
  const what = `${toolName(ref)} in ${orchestratorNames[ref.orchestrator]}`;
  throw wrong(
    isTeam
      ? `A team has no default account, and ${what} does not have exactly one. Add ${name} to the team with ducky bot add, then apply the file again.`
      : `Choose an account for ${what} first, with ducky account default.`,
  );
}

// The bot after the file, and the one that it changes. An absent field stays as it is, while
// the bot can still have it.
function botAfter(
  { ids, sourceId }: Asked,
  given: FileBot,
  old: Bot | undefined,
  accountFor: (ref: ToolRef) => string,
): Bot {
  const { comments, instructions, kind, name, picture } = given;
  const ref = { orchestrator: given.tool, provider: given.provider };
  const sameKind = old?.kind === kind;
  const sameTool =
    old?.settings.orchestrator === ref.orchestrator &&
    old.settings.provider === ref.provider;
  const or = <T>(value: T | null | undefined, now: T | undefined) =>
    value === undefined ? now : (value ?? undefined);
  const id = old?.id ?? ids[name];
  if (!id) throw wrong(`The request has no ID for the new bot ${name}.`);
  const kept = sameKind ? old : undefined;
  const now = sameTool ? old?.settings : undefined;
  const bot = {
    ...{ id, sourceId, name, picture, kind, instructions, comments },
    settings: {
      ...ref,
      account: now?.account ?? accountFor(ref),
      model: or(given.model, now?.model),
      reasoning: or(given.reasoning, now?.reasoning),
    },
    createsIssues: or(given.createsIssues, kept?.createsIssues) || undefined,
    format: or(given.format, kept?.format),
    job: given.job ?? kept?.job,
  };
  const { data, error } = botRequest.safeParse({ type: "save", bots: [bot] });
  if (data?.type === "save") return data.bots[0];
  const [{ message, path }] = error!.issues;
  const field = path.slice(2).map(String).join(".");
  throw wrong(
    field
      ? `Check ${field} of ${name}. ${message}`
      : `The fields of ${name} do not fit its kind, ${kindOf(kind).name}.`,
  );
}

function checkBot(
  ducky: Context,
  sourceId: string,
  bot: Bot,
  unusable: Unusable,
  { of }: Learning,
) {
  const { account, orchestrator } = bot.settings;
  if (!isTeamId(sourceId)) {
    const problem = unusable(sourceId, bot);
    if (problem) throw wrong(problem.why);
    return;
  }
  // The projects that follow say the rest.
  const tool = ducky.services.orchestrators.find((o) => o.id === orchestrator)!;
  const problem = of(stable(["model", bot.settings]), () =>
    validateModel(tool, bot.settings, account),
  );
  if (problem)
    throw new Refusal(problem.status, `${bot.name}: ${problem.body.error}`);
}

function changeBots(
  ducky: Context,
  asked: Asked,
  on: Editing,
  { learned, unusable }: { learned: Learning; unusable: Unusable },
) {
  const { file, sourceId } = asked;
  const known = botsAtPlace(on.at());
  const oldOf = ({ name }: { name: string }) =>
    known.find((b) => plain(b.name) === plain(name));
  const all = file.bots.map((given) => ({
    old: oldOf(given),
    bot: botAfter(asked, given, oldOf(given), (ref) =>
      accountOf(ducky, sourceId, { ...ref, name: given.name }, learned),
    ),
  }));
  const changed = all.filter(
    ({ bot, old }) => !old || stable(asSaved(old)) !== stable(bot),
  );
  const repository = on.at().project?.repository;
  for (const { bot, old } of changed) {
    if (stable(old?.settings) !== stable(bot.settings))
      checkBot(ducky, sourceId, bot, unusable, learned);
    const excess = repository ? formatExcess(bot, repository) : 0;
    if (excess)
      throw wrong(
        `The format of the design of ${bot.name} is ${excess} characters too long for the prompt. Shorten it.`,
      );
  }
  if (!changed.length) return;
  on.edit({
    ...{ on: "bots" },
    request: { type: "save", bots: changed.map(({ bot }) => bot) },
  });
}

// The value of the file as this place takes it.
function valueFor(setting: Setting, at: At, given: unknown): SetupValue {
  const { key, name } = setting;
  // The form of the file already checked it.
  if (key === "harness") return JSON.stringify(given);
  const words = wordsIn(given as SetupValue);
  if (key.startsWith("workflow.")) {
    const allowed = ready(setting.allowed(at));
    const offered =
      allowed.kind === "choice"
        ? allowed.of.map((c) => c.value)
        : allowed.kind === "list"
          ? (allowed.of ?? [])
          : [];
    const names = botsAtPlace(at).map((b) => b.name);
    const unknown = words.find(
      (word) =>
        ![...offered, ...names, none].some((one) => plain(one) === plain(word)),
    );
    if (unknown !== undefined)
      throw wrong(`${key}: ` + unknownName("bot", unknown, names));
  }
  const found = valueIn(
    ...([ready(setting.allowed(at)), name] as const),
    words.length ? words : [none],
  );
  if ("problem" in found) throw wrong(`${key}: ${found.problem}`);
  return found.value;
}

const isSame = (setting: Setting, at: At, given: unknown, value: SetupValue) =>
  setting.key === "harness"
    ? sameHarness(
        harnessOf(at.sourceId, at.places),
        given as Parameters<typeof sameHarness>[1],
      )
    : stable(valueNow(setting, at)) === stable(value);

// The settings of the file with one form, as one edit. Undefined when they change nothing.
function editFrom(first: At, settings: Given[]) {
  let at = first;
  let edit: TeamEdit | undefined;
  for (const [setting, given] of settings) {
    const value = valueFor(setting, at, given);
    if (isSame(setting, at, given, value)) continue;
    edit = setting.edit!(at, value);
    at = { ...at, places: withEdit(at.places, edit) as SetupPlaces };
  }
  return { at, edit };
}

type Given = [Setting, SetupFile["settings"][string]];

// What the reviewers of the file do in the workflow, and when.
function changeReviews(
  { file: { bots } }: Asked,
  on: Editing,
  first: TeamEdit | undefined,
) {
  const at = first
    ? { ...on.at(), places: withEdit(on.at().places, first) as SetupPlaces }
    : on.at();
  const own = botsAtPlace(at);
  const given = bots.flatMap(({ name, review }) =>
    review
      ? [{ review, bot: own.find((b) => plain(b.name) === plain(name))! }]
      : [],
  );
  const workflow = workflowAt(at);
  const reviewers = botsAt("review", workflow, own);
  for (const { bot, review } of given)
    if (review.use && !reviewsOf(bot.kind).includes(review.use))
      throw wrong(
        `review.use of ${bot.name} does not fit its kind. It can be: ${reviewsOf(bot.kind).join(", ") || none}.`,
      );
  const uses = usesIn(
    {
      uses: {
        ...workflow.uses,
        ...Object.fromEntries(
          given.flatMap(({ bot, review }) =>
            review.use ? [[bot.id, review.use]] : [],
          ),
        ),
      },
    },
    reviewers,
  );
  const next = { ...workflow, uses };
  if (stable(next) !== stable(workflowAt(on.at())))
    on.edit({
      ...{ on: "workflow", request: { type: "save", workflow: next } },
    });
  return given;
}

function changeRules(on: Editing, given: ReturnType<typeof changeReviews>) {
  for (const { bot, review } of given) {
    const { places, sourceId } = on.at();
    const files = review.files.length ? review.files : undefined;
    const lines = review.lines ?? undefined;
    const now = ruleOf(places.workflows.rules, sourceId, bot.id);
    if (
      stable({ files, lines }) ===
      stable({ files: now?.files, lines: now?.lines })
    )
      continue;
    const checked =
      files || lines ? ruleSchema.safeParse({ files, lines }) : undefined;
    if (checked?.error)
      throw wrong(
        `Check review of ${bot.name}. ${checked.error.issues[0].message}`,
      );
    on.edit({
      on: "workflow",
      request: { type: "rule", sourceId, botId: bot.id, rule: checked?.data },
    });
  }
}

function changePlace(
  ducky: Context,
  asked: Asked,
  on: Editing,
  learned: Learning,
) {
  const { file } = asked;
  const isTeam = inTeam(on.at());
  const settings: Given[] = fileSettings().flatMap((setting) =>
    Object.hasOwn(file.settings, setting.key) && (!isTeam || isForTeam(setting))
      ? [[setting, file.settings[setting.key]]]
      : [],
  );
  const of = (group: string) => settings.filter(([s]) => s.group === group);
  const places = on.at().places;
  // A bot with another kind can have left a step that the file does not name.
  if (!isTeam) on.to(settled(places, asked.sourceId));
  const reviewers = settings.filter(([s]) => s.key === "limits.reviewers");
  const limit = editFrom(on.at(), reviewers);
  const isHigher = limitsAt(limit.at).reviewers > limitsAt(on.at()).reviewers;
  if (limit.edit && isHigher) on.edit(limit.edit);
  const reviews = changeReviews(
    asked,
    on,
    editFrom(on.at(), of("workflow")).edit,
  );
  if (limit.edit && !isHigher) on.edit(limit.edit);
  changeRules(on, reviews);
  const { at, edit } = editFrom(on.at(), of("review"));
  const { project } = at;
  if (edit && reviewAt(at).in === onPull && project && !hasCode(project))
    throw wrong(
      "This project has no pull request, so its bots cannot review there. Take review.place out of the file.",
    );
  if (edit) on.edit(edit);
  for (const [setting, given] of settings) {
    if (!setting.put) continue;
    const now = on.at();
    const value = valueFor(setting, now, given);
    if (isSame(setting, now, given, value)) continue;
    if (setting.key === "start.stack" && value === "on") {
      const place = reviewAt(now);
      const problem = learned.of("stack " + place.in, () =>
        stackProblem(
          { ...pick(ducky), workflows: { placeOf: () => place } },
          now.sourceId,
        ),
      );
      if (problem) throw wrong(problem);
    }
    on.to(setting.put(now, value));
  }
}

const pick = ({ projects, services }: Context) => ({ projects, services });

// Everything that the owner sees before the change, and what it reaches.
const stateOf = ({ places, sourceId }: At, ids: string[]) =>
  [sourceId, ...ids].map((id) => [
    ...[id, placeMark(places, id), limitsOf(places.limits, id)],
    ...fileSettings().map((setting) =>
      setting.group === "workflow" || setting.key === "harness"
        ? null
        : valueNow(setting, { sourceId: id, places } as At),
    ),
    harnessLines(harnessOf(id, places)),
  ]);

export function planNow(
  ducky: Context,
  asked: Asked,
  known: { learned: Learning; unusable: Unusable },
): Plan {
  const { data, file, sourceId } = asked;
  const on = editing(ducky, sourceId, known.unusable);
  const before = on.at();
  const team = teamOf(before.places, sourceId);
  if (team)
    throw wrong(
      `This project follows ${team.name}. Apply the file to the team, or leave the team first.`,
    );
  changeBots(ducky, asked, on, known);
  changePlace(ducky, asked, on, known.learned);
  const after = on.at();
  const followers = followersOf(before.places, sourceId, factsOf(ducky)).map(
    (f) => f.sourceId,
  );
  const [was, is] = [before, after].map((at) => stateOf(at, followers));
  if (stable(was) === stable(is))
    throw wrong(
      `This ${inTeam(before) ? "team" : "project"} already has this setup.`,
    );
  const bots = botLines(
    ...([before, after] as const),
    new Set(file.bots.map((b) => plain(b.name))),
  );
  const settings = settingLines(before, after);
  const effects = on.effects.map((projects) => effectsIn(projects, data));
  const left = fileSettings().filter(
    (s) =>
      inTeam(before) && !isForTeam(s) && Object.hasOwn(file.settings, s.key),
  );
  const mergerIn = ({ places }: At) =>
    places.workflows.merging.find((m) => m.sourceId === sourceId)?.by;
  return {
    ...{ before: before.places, after: after.places },
    seen: fingerprint([was, is]),
    shown: {
      lines: [
        ...bots.lines,
        ...settings.lines,
        ...(left.length
          ? [`Not for a team: ${left.map((s) => s.name).join(", ")}.`]
          : []),
        ...new Set(effects.flatMap((e) => e.lines)),
        ...(inTeam(before) ? reachLines(ducky, before, after, data) : []),
      ],
      warnings: [
        ...new Set([
          ...bots.warnings,
          ...settings.warnings,
          ...effects.flatMap((e) => e.warnings),
        ]),
      ],
      prompts: bots.prompts,
    },
    merges: mergerIn(after) === "lead" && mergerIn(before) !== "lead",
  };
}

// Makes the plan, and gives it to `use` at the same moment.
async function withPlan<T>(
  ducky: Context,
  {
    sourceId,
    file: given,
    ids,
  }: Pick<ApplyRequest, "file" | "ids" | "sourceId">,
  use: (plan: Plan) => T,
): Promise<T> {
  if (!takesBots(ducky, sourceId)) throw new Refusal(403, notInDucky);
  const file = readFile(given);
  const [data] = await Promise.all([
    startFacts(ducky).overview(),
    checkLeaks(ducky, sourceId, file),
  ]);
  const setups = checkSetups(ducky);
  const lessons = ducky.lessonEngine.team.saving();
  const learned = learning();
  for (;;) {
    let plan: Plan | undefined;
    let refusal: unknown;
    try {
      plan = planNow(...([ducky, { sourceId, file, ids, data }] as const), {
        learned,
        unusable: setups.unusable,
      });
    } catch (error) {
      refusal = error;
    }
    const problem =
      plan && isTeamId(sourceId)
        ? lessons.problem(plan.before, plan.after)
        : undefined;
    if (refusal instanceof Unknown) await learned.learn();
    else if (setups.isMissing()) await setups.learn();
    else if (lessons.isMissing()) await lessons.learn();
    else if (refusal) throw refusal;
    else if (problem) throw wrong(problem);
    else return use(plan!);
  }
}

export const planApply = (
  ducky: Context,
  asked: Pick<ApplyRequest, "file" | "ids" | "sourceId">,
) => withPlan(ducky, asked, (plan) => plan);

// Saves what the owner saw, or nothing.
export async function applySetup(
  ducky: Context,
  request: ApplyRequest,
): Promise<Answer> {
  const { id, seen, sourceId } = request;
  if (ducky.setups.has(id)) return ok();
  const saved = await withPlan(ducky, request, (plan) => {
    if (plan.seen !== seen) return;
    const { after, before } = plan;
    ducky.setups.apply({ id, sourceId, before, after });
    return plan;
  });
  if (!saved) return refuse(409, "Something changed. Run the command again.");
  ducky.lessonEngine.team.settle();
  await renameChats(ducky, saved.before.bots, saved.after.bots);
  return ok();
}
