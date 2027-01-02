// The settings of the bots and the workflow of a project or of a team.
import { chooserNames, chooserQuestion } from "../../shared/reviewer-choice.ts";
import { botsOf } from "../../shared/bots.ts";
import { choiceOf } from "../../shared/blocked.ts";
import { correctsNames } from "../../shared/finding-kinds.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { mergerNames, mergingOf } from "../../shared/final.ts";
import { changedBy, harnessOf, withHarness } from "../../shared/harness.ts";
import { placeNames, reviewPlaceOf } from "../../shared/local.ts";
import {
  firstLimits,
  limitsOf,
  reviewersName,
  runningName,
} from "../../shared/limits.ts";
import { guardLimit } from "../../shared/schema/checks.ts";
import {
  harness as harnessSchema,
  harnessUse,
  type Harness,
} from "../../shared/schema/harness.ts";
import { hasUse, type KindId } from "../../shared/schema/kinds.ts";
import { mostReviewers } from "../../shared/schema/launch.ts";
import { mostRunning } from "../../shared/schema/limits.ts";
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import { author, type TriggerId } from "../../shared/schema/workflows.ts";
import {
  openPullNames,
  refineNames,
  settingNames,
  stackNames,
  yesNames,
} from "../../shared/setting-names.ts";
import { answererNames } from "../../shared/state/blocked.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import {
  firstWorkflow,
  titleAt,
  triggers,
  useAt,
  workflowOf,
} from "../../shared/workflows-bots.ts";
import { teamNameOf } from "../../shared/team.ts";
import { Refusal } from "../refusal.ts";
import { factsOf } from "../team.ts";
import {
  choice,
  inTeam,
  none,
  onOff,
  switched,
  wordIn,
  type At,
  type Setting,
} from "./setting.ts";

export const workflowAt = ({ places, sourceId }: At) =>
  workflowOf(places.workflows.saved, sourceId);

export const botsAtPlace = ({ places, sourceId }: At) =>
  botsOf(places.bots, sourceId);

export const limitsAt = ({ places, sourceId }: At) =>
  limitsOf(places.limits, sourceId);

export const reviewAt = ({ places, sourceId }: At) =>
  reviewPlaceOf(places.workflows.places, sourceId);

// A bot that was deleted does nothing.
const nameOf = (at: At, id?: string) =>
  id === author ? author : botsAtPlace(at).find((b) => b.id === id)?.name;

const inFile = true;
const work = { group: "workflow", place: "team", inFile } as const;

const oneBot = (
  key: string,
  name: string,
  read: (at: At) => string | undefined,
  fits: (kind: KindId) => unknown,
  byAuthor: boolean,
): Setting => ({
  ...{ ...work, key, name, first: byAuthor ? author : none },
  allowed: (at) =>
    choice({
      ...Object.fromEntries(
        botsAtPlace(at)
          .filter((b) => fits(b.kind))
          .map((b) => [b.name, b.name]),
      ),
      ...(byAuthor && { [author]: "Whoever wrote the code" }),
      [none]: "Nobody",
    }),
  read: (at) => nameOf(at, read(at)) ?? none,
});

const step = (id: Exclude<TriggerId, "review">): Setting => ({
  ...oneBot(
    "workflow." + id,
    titleAt(id),
    (at) => workflowAt(at)[id],
    (kind) => useAt(id, kind),
    triggers.find((t) => t.id === id)!.author,
  ),
  first: firstWorkflow("")[id] ?? none,
});

const workflow: Setting[] = [
  {
    ...{ ...work, key: "workflow.on", name: settingNames.workflow },
    first: "off",
    allowed: () => switched(),
    read: (at) => onOff(workflowAt(at).on),
  },
  {
    ...{ ...work, key: "workflow.open-pr", name: settingNames.openPull },
    first: "off",
    allowed: () => switched(openPullNames),
    read: (at) => onOff(workflowAt(at).openPR),
  },
  step("design"),
  {
    ...{ ...work, key: "workflow.review", name: titleAt("review") },
    first: [],
    allowed: (at) => ({
      kind: "list",
      most: limitsAt(at).reviewers,
      of: botsAtPlace(at)
        .filter((b) => useAt("review", b.kind))
        .map((b) => b.name),
    }),
    read: (at) =>
      (workflowAt(at).review ?? []).flatMap((id) => nameOf(at, id) ?? []),
  },
  step("fix"),
  step("final"),
  {
    ...oneBot(
      ...(["workflow.ci", settingNames.ci] as const),
      (at) => workflowAt(at).ci ?? author,
      (kind) => hasUse(kind, "ci-fixer"),
      true,
    ),
    // Without a bot, whoever wrote the code does it.
    allowed: (at) =>
      choice({
        ...Object.fromEntries(
          botsAtPlace(at)
            .filter((b) => hasUse(b.kind, "ci-fixer"))
            .map((b) => [b.name, b.name]),
        ),
        [author]: "Whoever wrote the code",
      }),
  },
  step("conflicts"),
];

const review = { group: "review", place: "team", inFile } as const;

const reviews: Setting[] = [
  {
    ...{ ...review, key: "review.place", name: settingNames.place },
    first: reviewPlaceOf([], "").in,
    allowed: () => choice(placeNames),
    read: (at) => reviewAt(at).in,
  },
  {
    ...{ ...review, key: "review.summary", name: settingNames.summary },
    first: onOff(reviewPlaceOf([], "").summary),
    allowed: () => switched(yesNames),
    read: (at) => onOff(reviewAt(at).summary),
  },
  {
    ...{ ...review, key: "review.corrects", name: settingNames.corrects },
    first: "all",
    allowed: () => choice(correctsNames),
    read: (at) => reviewAt(at).corrects ?? "all",
  },
  {
    ...{ ...review, key: "review.chooses", name: chooserQuestion },
    first: "all",
    allowed: () => choice(chooserNames),
    read: (at) => reviewAt(at).chooses ?? "all",
  },
];

const decide = { group: "decide", place: "project", inFile } as const;

export const mergingAt = ({ places, sourceId }: At) =>
  mergingOf(places.workflows.merging, sourceId);

export const teamAtPlace = ({ places, sourceId }: At) =>
  linkOf(places, sourceId)?.team;

const decisions: Setting[] = [
  {
    ...{ ...decide, key: "decide.merge", name: settingNames.merge },
    first: "you",
    allowed: () => choice(mergerNames),
    read: (at) => mergingAt(at).by,
  },
  {
    ...{ ...decide, key: "decide.never-merge", name: settingNames.guard },
    first: [],
    allowed: () => ({ kind: "list", most: guardLimit }),
    read: (at) => mergingAt(at).guarded,
  },
  {
    ...{ ...decide, key: "decide.answer", name: settingNames.answer },
    place: "team",
    allowed: (at) => {
      const team = teamAtPlace(at);
      return choice({
        ...answererNames,
        ...(team && { team: "Same as " + teamNameOf(at.places, team) }),
      });
    },
    read: (at) =>
      choiceOf(at.places.workflows.answering, at.sourceId) ??
      (teamAtPlace(at) ? "team" : "you"),
  },
  {
    ...{ ...decide, key: "decide.design", name: settingNames.design },
    allowed: () => choice(answererNames),
    read: (at) => approverOf(at.sourceId, at.places).by,
  },
];

const begin = { group: "start", place: "project", inFile } as const;

const starts: Setting[] = [
  {
    ...{ ...begin, key: "start.stack", name: settingNames.stack },
    first: "off",
    allowed: () => switched(stackNames),
    read: ({ ducky, sourceId }) => onOff(ducky.workflows.stacks(sourceId)),
  },
  {
    ...{ ...begin, key: "start.refine", name: settingNames.refine },
    first: "on",
    allowed: () => switched(refineNames),
    read: ({ ducky, sourceId }) =>
      onOff(!ducky.workflows.refining().some((r) => r.sourceId === sourceId)),
  },
];

const limits: Setting[] = [
  {
    ...{ key: "limits.reviewers", name: reviewersName, inFile },
    ...{ group: "limits", place: "team" },
    first: String(limitsOf(firstLimits, "").reviewers),
    allowed: () => ({ kind: "number", min: 1, max: mostReviewers }),
    read: (at) => String(limitsAt(at).reviewers),
  },
  {
    ...{ key: "limits.running", name: runningName, inFile },
    ...{ group: "limits", place: "project", first: "same" },
    allowed: (): Allowed => ({
      ...{ kind: "number", min: 1, max: mostRunning },
      words: ["same"],
    }),
    read: (at) => String(limitsAt(at).running ?? "same"),
  },
];

// The plugins and the skills, one in each line, as a person reads them.
export const harnessLines = (harness: Harness) =>
  harness.kind === "ducky"
    ? "ducky"
    : [
        ...Object.entries(harness.plugins).map(([tool, name]) => [
          "plugin for " + tool,
          name,
        ]),
        ...Object.entries(harness.uses).map(([use, { note, skill }]) => [
          use,
          skill + (note ? ` (${note})` : ""),
        ]),
      ].map(([what, value]) => `${what}: ${value}`);

// "ducky", "same" for the one of the team, or the JSON of a harness of the owner.
function harnessIn(at: At, value: SetupValue): Harness | null {
  const word = wordIn(value).trim();
  if (word.toLowerCase() === "ducky") return { kind: "ducky" };
  if (word.toLowerCase() === "same" && !inTeam(at)) return null;
  let given: unknown;
  try {
    given = JSON.parse(word);
  } catch {
    given = undefined;
  }
  const { data } = harnessSchema.safeParse(
    given && typeof given === "object" ? { kind: "custom", ...given } : given,
  );
  if (data) return data;
  throw new Refusal(
    409,
    `Give ${inTeam(at) ? "ducky" : "ducky, same"}, or JSON with --stdin, such as ${JSON.stringify({ plugins: { claude: "<plugin>" }, uses: { build: { skill: "<skill>", note: "<one line>" } } })}. The uses are ${harnessUse.options.join(", ")}.`,
  );
}

const harnessAfter = (at: At, harness: Harness | null) =>
  harnessOf(at.sourceId, {
    ...at.places,
    harnesses: withHarness(at.places.harnesses, at.sourceId, harness),
  });

const harness: Setting = {
  ...{ key: "harness", name: settingNames.harness, group: "harness" },
  ...{ place: "team", inFile, first: "ducky" },
  allowed: (at) => ({
    ...{ kind: "text", most: 4000 },
    form: `${inTeam(at) ? "ducky" : "ducky, same"}, or JSON with --stdin`,
  }),
  read: (at) => harnessLines(harnessOf(at.sourceId, at.places)),
  normal: (at, value) => harnessLines(harnessAfter(at, harnessIn(at, value))),
  request(at, _, value) {
    const { ducky, places, sourceId } = at;
    const chosen = harnessIn(at, value);
    const enabled = [...ducky.projects.enabled()];
    const named = changedBy(enabled, places, sourceId, chosen);
    const { nameOf } = factsOf(ducky);
    return {
      path: "/api/harness",
      request: {
        ...{ place: sourceId, harness: chosen },
        ...(inTeam(at) && { named }),
      },
      lines: inTeam(at)
        ? [`Projects that change: ${named.map(nameOf).join(", ") || "none"}`]
        : [],
    };
  },
  asks: () => "The next agents start with other instructions.",
};

export const workSettings: Setting[] = [
  ...[workflow, reviews, decisions, starts, limits].flat(),
  harness,
];
