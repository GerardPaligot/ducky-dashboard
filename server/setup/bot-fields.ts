// The fields of a bot, in the shape of a setting.
import { codeName } from "../../services/index.ts";
import { formatOf, designs } from "../../shared/designs.ts";
import { botsOf } from "../../shared/bots.ts";
import { longestOf } from "../../shared/follow-sync.ts";
import { ownKind, placeNames } from "../../shared/own-bots.ts";
import { ruleOf } from "../../shared/rules.ts";
import { nameLimit, type Bot } from "../../shared/schema/bots.ts";
import { canReview, kinds, kindOf, usesOf } from "../../shared/schema/kinds.ts";
import { formatLimit } from "../../shared/schema/launch.ts";
import { ownJob, whenLimit, type OwnJob } from "../../shared/schema/own-job.ts";
import { pictures } from "../../shared/schema/pictures.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { mostLines, mostPaths, type Rule } from "../../shared/schema/rules.ts";
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { type TeamEdit } from "../../shared/schema/team.ts";
import {
  botsAt,
  reviewsOf,
  reviewUse,
  useAt,
  usesIn,
} from "../../shared/workflows-bots.ts";
import { stable } from "../../shared/team.ts";
import { toolName } from "../../shared/tool-names.ts";
import { type Context } from "../context.ts";
import { readAccounts } from "../launch-accounts.ts";
import { startFacts } from "../start-facts.ts";
import {
  choice,
  none,
  onOff,
  switched,
  wordIn,
  wordsIn,
  type At,
} from "./setting.ts";
import { workflowAt } from "./settings-work.ts";

export type BotField = {
  key: string;
  // The words of the form.
  name: string;
  // Whether a bot like this one has it. Absent for all.
  of?(bot: Bot): boolean;
  allowed(at: At, bot: Bot): Allowed | Promise<Allowed>;
  read(bot: Bot, at: At): SetupValue;
  // The bot with another value, or what the page sends for a value that is not in the bot.
  write?(bot: Bot, value: SetupValue): Partial<Bot>;
  edit?(at: At, bot: Bot, value: SetupValue): TeamEdit;
  // Why this change needs a code.
  asks?(before: SetupValue, after: SetupValue): string | undefined;
  // For a right: what a bot without it has.
  right?: SetupValue;
};

// Why this change needs a code. Undefined stands for a bot that does not have the field.
export function reasonFor(
  { asks, right }: BotField,
  was: SetupValue | undefined,
  is: SetupValue | undefined,
) {
  const before = was ?? right;
  if (is === undefined || before === undefined) return;
  return stable(before) === stable(is) ? undefined : asks?.(before, is);
}

// Without the value that stands for no choice.
const given = (value: SetupValue) => {
  const word = wordIn(value);
  return word === none ? undefined : word;
};

const isOn = (value: SetupValue) => value === "on";

const toOn = (reason: string) => (_: SetupValue, after: SetupValue) =>
  isOn(after) ? reason : undefined;

const always = (reason: string) => () => reason;

const nextAgents = always("Its next agents start with this.");

const withSetup = (key: keyof Bot["settings"]) => ({
  write: ({ settings }: Bot, value: SetupValue) => ({
    settings: { ...settings, [key]: given(value) },
  }),
  asks: nextAgents,
});

// What a job starts with, as in the form of the page.
export const firstJob: OwnJob = {
  ...{ on: "task", writes: false, asks: true, perDay: 5 },
};

const isOwn = ({ job }: Bot) => !!job;
const isReviewer = ({ kind }: Bot) => !!useAt("review", kind);

const text = (most: number, form?: string): Allowed => ({
  ...{ kind: "text", most, form },
});

// The values that a tool lists, or any text while it does not answer.
const listed = async (
  read: () => Promise<Record<string, string>>,
  most: number,
): Promise<Allowed> => {
  const found = await read().catch(() => ({}));
  return Object.keys(found).length ? choice(found) : text(most);
};

export async function accountNames(
  { services }: Context,
  { orchestrator: id, provider }: Bot["settings"],
): Promise<Record<string, string>> {
  const tool = services.orchestrators.find((o) => o.id === id);
  const found = tool && (await readAccounts(services.tools, tool, provider));
  return Array.isArray(found)
    ? Object.fromEntries(
        found.filter((a) => a.usable).map((a) => [a.id, a.name]),
      )
    : {};
}

const modelsOf = (ducky: Context, { settings }: Bot) =>
  startFacts(ducky).models(settings, { account: settings.account });

const { maxValue, minValue } = ownJob.shape.perDay;

const fromJob = (
  key: string,
  name: string,
  allowed: Allowed,
  read: (job: OwnJob) => SetupValue,
  write: (value: SetupValue) => Partial<OwnJob>,
  asks?: BotField["asks"],
  right?: SetupValue,
): BotField => ({
  ...{ key: "job." + key, name, of: isOwn, asks, right },
  allowed: () => allowed,
  read: ({ job }) => (job ? read(job) : none),
  write: ({ job = firstJob }, value) => ({ job: { ...job, ...write(value) } }),
});

// The rule of a reviewer with another list or number. Without both, it always reviews.
const ruleEdit =
  (change: (value: SetupValue) => Rule): BotField["edit"] =>
  ({ places, sourceId }, { id: botId }, value) => {
    const now = ruleOf(places.workflows.rules, sourceId, botId);
    const { files, lines } = {
      ...{ files: now?.files, lines: now?.lines },
      ...change(value),
    };
    const rule = files || lines ? { files, lines } : undefined;
    return {
      on: "workflow",
      request: { type: "rule", sourceId, botId, rule },
    };
  };

// Whether a list of files lets a file in that the list before kept out.
export function isWider(before: SetupValue, after: SetupValue) {
  const [was, is] = [wordsIn(before), wordsIn(after)];
  const added = (list: string[]) => list.filter((l) => !l.startsWith("!"));
  const without = (list: string[]) => list.filter((l) => l.startsWith("!"));
  if (!was.length) return false;
  return (
    without(was).some((line) => !is.includes(line)) ||
    (added(was).length > 0 &&
      (!added(is).length || added(is).some((line) => !was.includes(line))))
  );
}

export const botFields: BotField[] = [
  {
    ...{ key: "name", name: "Name" },
    allowed: () => text(nameLimit),
    read: (b) => b.name,
    write: (_, value) => ({ name: wordIn(value).trim() }),
  },
  {
    ...{ key: "picture", name: "Picture" },
    allowed: () => choice(Object.fromEntries(pictures.map((p) => [p, p]))),
    read: (b) => b.picture,
    write: (_, value) => ({ picture: value as Bot["picture"] }),
  },
  {
    ...{ key: "kind", name: "Kind" },
    allowed: () =>
      choice(Object.fromEntries(kinds.map(({ id, name }) => [id, name]))),
    read: (b) => b.kind,
    write(bot, value) {
      const kind = value as Bot["kind"];
      const own = kind === ownKind;
      return {
        kind,
        comments: bot.comments && canReview(kind),
        createsIssues: kind === "assistant" ? bot.createsIssues : undefined,
        format: usesOf(kind).some(designs) ? bot.format : undefined,
        job: own ? (bot.job ?? firstJob) : undefined,
      };
    },
    asks: always("Another kind changes what the bot can do."),
  },
  {
    ...{ key: "tool", name: "Agent tool" },
    allowed: () =>
      choice(
        Object.fromEntries(
          orchestratorId.options.map((id) => [id, orchestratorNames[id]]),
        ),
      ),
    read: (b) => b.settings.orchestrator,
    ...withSetup("orchestrator"),
  },
  {
    ...{ key: "provider", name: "Provider" },
    allowed: ({ ducky }, { settings }) =>
      listed(async () => {
        const { tools } = await startFacts(ducky).tools(settings);
        return Object.fromEntries(
          tools
            .filter((t) => !t.problem && !t.unread)
            .map((t) => [t.id, t.name]),
        );
      }, 64),
    read: (b) => b.settings.provider,
    ...withSetup("provider"),
  },
  {
    ...{ key: "account", name: "Account" },
    allowed: ({ ducky }, { settings }) =>
      listed(() => accountNames(ducky, settings), 128),
    read: (b) => b.settings.account,
    ...withSetup("account"),
  },
  {
    ...{ key: "model", name: "Model" },
    allowed: ({ ducky }, bot) =>
      listed(async () => {
        const models = await modelsOf(ducky, bot);
        return models.length
          ? {
              ...Object.fromEntries(models.map((m) => [m.id, m.model])),
              [none]: "The one of the provider",
            }
          : {};
      }, 200),
    read: (b) => b.settings.model ?? none,
    ...withSetup("model"),
  },
  {
    ...{ key: "reasoning", name: "Reasoning" },
    allowed: ({ ducky }, bot) =>
      listed(async () => {
        const model = (await modelsOf(ducky, bot)).find(
          (m) => m.id === bot.settings.model,
        );
        return Object.fromEntries(
          [...(model?.thinkingOptionIds ?? []), none].map((id) => [id, id]),
        );
      }, 64),
    read: (b) => b.settings.reasoning ?? none,
    ...withSetup("reasoning"),
  },
  {
    ...{ key: "instructions", name: "Instructions" },
    allowed: (_, bot) => text(longestOf(bot)),
    read: (b) => b.instructions || none,
    write: (_, value) => ({ instructions: given(value) ?? "" }),
    asks: always("Its next agents follow these instructions."),
  },
  {
    ...{ key: "comments", name: "Post its review" },
    of: ({ kind }) => canReview(kind),
    allowed: () => switched(),
    read: (b) => onOff(b.comments),
    write: (_, value) => ({ comments: isOn(value) }),
    asks: toOn(`It then posts its reviews on ${codeName()}.`),
    right: "off",
  },
  {
    ...{ key: "creates-issues", name: "Create and edit issues" },
    of: ({ kind }) => kind === "assistant",
    allowed: () => switched(),
    read: (b) => onOff(b.createsIssues),
    write: (_, value) => ({ createsIssues: isOn(value) || undefined }),
    asks: toOn("It can then create and edit issues, each after your yes."),
    right: "off",
  },
  {
    ...{ key: "format", name: "Format of a design" },
    of: ({ kind }) => usesOf(kind).some(designs),
    allowed: () => text(formatLimit, `a text, or ${none} for the usual one`),
    read: (b) => (b.format ? formatOf(b) : none),
    write: (_, value) => ({ format: given(value) }),
  },
  {
    ...fromJob(
      ...(["skill", "Skill of the project"] as const),
      text(64, `the name of a skill, or ${none}`),
      (job) => job.skill ?? none,
      (value) => ({ skill: given(value) }),
      always("Its next agents follow another text."),
    ),
    // The skill takes the place of the text.
    write({ instructions, job = firstJob }, value) {
      const skill = given(value);
      return {
        job: { ...job, skill },
        instructions: skill ? "" : instructions,
      };
    },
  },
  fromJob(
    ...(["when", "When it starts"] as const),
    text(whenLimit, `a sentence, or ${none} for only by click`),
    (job) => job.when ?? none,
    (value) => ({ when: given(value) }),
    (_, after) =>
      given(after) && "The Chief of Staff can then start it by itself.",
    none,
  ),
  fromJob(
    ...(["on", "What it works on", choice(placeNames)] as const),
    (job) => job.on,
    (value) => ({ on: value as OwnJob["on"] }),
  ),
  fromJob(
    ...(["writes", "Change code", switched()] as const),
    (job) => onOff(job.writes),
    (value) => ({ writes: isOn(value) }),
    toOn("It can then change code."),
    "off",
  ),
  fromJob(
    ...(["asks", "Ask me", switched()] as const),
    (job) => onOff(job.asks),
    (value) => ({ asks: isOn(value) }),
    (_, after) =>
      isOn(after)
        ? undefined
        : "The Chief of Staff then starts it without asking you.",
    "on",
  ),
  fromJob(
    ...(["per-day", "Starts in one day at most"] as const),
    { kind: "number", min: minValue!, max: maxValue! },
    (job) => String(job.perDay),
    (value) => ({ perDay: Number(value) }),
    (before, after) =>
      Number(after) > Number(before)
        ? "It can then start more often."
        : undefined,
    String(firstJob.perDay),
  ),
  {
    ...{ key: "review.files", name: "Files that need this review" },
    of: isReviewer,
    allowed: () => ({ kind: "list", most: mostPaths }),
    read: (b, { places, sourceId }) =>
      ruleOf(places.workflows.rules, sourceId, b.id)?.files ?? [],
    edit: ruleEdit((value) => {
      const files = wordsIn(value);
      return { files: files.length ? files : undefined };
    }),
    asks: (before, after) =>
      isWider(before, after) ? "It then reviews more tasks." : undefined,
  },
  {
    ...{ key: "review.lines", name: "Changed lines that need this review" },
    of: isReviewer,
    allowed: () => ({
      ...{ kind: "number", min: 1, max: mostLines },
      words: [none],
    }),
    read: (b, { places, sourceId }) =>
      String(ruleOf(places.workflows.rules, sourceId, b.id)?.lines ?? none),
    edit: ruleEdit((value) => ({ lines: Number(given(value)) || undefined })),
    asks: (before, after) =>
      given(before) && (Number(after) || 0) < Number(before)
        ? "It then reviews more tasks."
        : undefined,
  },
  {
    ...{ key: "review.use", name: "What does it do?" },
    of: isReviewer,
    allowed: (_, { kind }) =>
      choice(
        Object.fromEntries(
          reviewsOf(kind).map((use) => [use, profileOf(use).use]),
        ),
      ),
    read: (b, at) => reviewUse(workflowAt(at), b),
    edit(at, { id }, value) {
      const { places, sourceId } = at;
      const workflow = workflowAt(at);
      const uses = usesIn(
        { uses: { ...workflow.uses, [id]: value as ProfileId } },
        botsAt("review", workflow, botsOf(places.bots, sourceId)),
      );
      return {
        on: "workflow",
        request: { type: "save", workflow: { ...workflow, uses } },
      };
    },
    asks: always("It then does another review in the workflow."),
  },
];

export const fieldsOf = (bot: Bot) =>
  botFields.filter(({ of }) => !of || of(bot));

// One line about a bot, for the list.
export const botLine = ({ kind, settings }: Bot) =>
  [
    kindOf(kind).name,
    orchestratorNames[settings.orchestrator],
    toolName(settings),
    settings.model ?? "Default model",
    ...(settings.reasoning ? [settings.reasoning] : []),
  ].join(" · ");
