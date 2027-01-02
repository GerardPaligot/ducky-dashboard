// The fields of a bot, in the shape of a setting.
import { formatOf, designs } from "../../shared/designs.ts";
import { longestOf } from "../../shared/follow-sync.ts";
import { placeNames } from "../../shared/own-bots.ts";
import { ruleOf } from "../../shared/rules.ts";
import { nameLimit, type Bot } from "../../shared/schema/bots.ts";
import { canReview, kinds, kindOf, usesOf } from "../../shared/schema/kinds.ts";
import { formatLimit } from "../../shared/schema/launch.ts";
import { ownJob, whenLimit } from "../../shared/schema/own-job.ts";
import { pictures } from "../../shared/schema/pictures.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { mostLines, mostPaths } from "../../shared/schema/rules.ts";
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { reviewsOf, reviewUse, useAt } from "../../shared/workflows-bots.ts";
import { toolName } from "../../shared/tool-names.ts";
import { type Context } from "../context.ts";
import { readAccounts } from "../launch-accounts.ts";
import { startFacts } from "../start-facts.ts";
import { choice, none, onOff, switched, type At } from "./setting.ts";
import { workflowAt } from "./settings-work.ts";

export type BotField = {
  key: string;
  // The words of the form.
  name: string;
  // Whether a bot like this one has it. Absent for all.
  of?(bot: Bot): boolean;
  allowed(at: At, bot: Bot): Allowed | Promise<Allowed>;
  read(bot: Bot, at: At): SetupValue;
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
  read: (job: NonNullable<Bot["job"]>) => SetupValue,
): BotField => ({
  ...{ key: "job." + key, name, of: isOwn },
  allowed: () => allowed,
  read: ({ job }) => (job ? read(job) : none),
});

export const botFields: BotField[] = [
  {
    ...{ key: "name", name: "Name" },
    allowed: () => text(nameLimit),
    read: (b) => b.name,
  },
  {
    ...{ key: "picture", name: "Picture" },
    allowed: () => choice(Object.fromEntries(pictures.map((p) => [p, p]))),
    read: (b) => b.picture,
  },
  {
    ...{ key: "kind", name: "Kind" },
    allowed: () =>
      choice(Object.fromEntries(kinds.map(({ id, name }) => [id, name]))),
    read: (b) => b.kind,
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
  },
  {
    ...{ key: "account", name: "Account" },
    allowed: ({ ducky }, { settings }) =>
      listed(() => accountNames(ducky, settings), 128),
    read: (b) => b.settings.account,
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
  },
  {
    ...{ key: "instructions", name: "Instructions" },
    allowed: (_, bot) => text(longestOf(bot)),
    read: (b) => b.instructions || none,
  },
  {
    ...{ key: "comments", name: "Post its review" },
    of: ({ kind }) => canReview(kind),
    allowed: () => switched(),
    read: (b) => onOff(b.comments),
  },
  {
    ...{ key: "creates-issues", name: "Create and edit issues" },
    of: ({ kind }) => kind === "assistant",
    allowed: () => switched(),
    read: (b) => onOff(b.createsIssues),
  },
  {
    ...{ key: "format", name: "Format of a design" },
    of: ({ kind }) => usesOf(kind).some(designs),
    allowed: () => text(formatLimit, `a text, or ${none} for the usual one`),
    read: (b) => (b.format ? formatOf(b) : none),
  },
  fromJob(
    ...(["skill", "Skill of the project"] as const),
    text(64, `the name of a skill, or ${none}`),
    (job) => job.skill ?? none,
  ),
  fromJob(
    ...(["when", "When it starts"] as const),
    text(whenLimit, `a sentence, or ${none} for only by click`),
    (job) => job.when ?? none,
  ),
  fromJob("on", "What it works on", choice(placeNames), (job) => job.on),
  fromJob("writes", "Change code", switched(), (job) => onOff(job.writes)),
  fromJob("asks", "Ask me", switched(), (job) => onOff(job.asks)),
  fromJob(
    ...(["per-day", "Starts in one day at most"] as const),
    { kind: "number", min: minValue!, max: maxValue! },
    (job) => String(job.perDay),
  ),
  {
    ...{ key: "review.files", name: "Files that need this review" },
    of: isReviewer,
    allowed: () => ({ kind: "list", most: mostPaths }),
    read: (b, { places, sourceId }) =>
      ruleOf(places.workflows.rules, sourceId, b.id)?.files ?? [],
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
