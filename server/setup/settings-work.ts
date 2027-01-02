// The settings of the bots and the workflow of a project or of a team.
import {
  chooserNames,
  chooserQuestion,
  noChooser,
} from "../../shared/reviewer-choice.ts";
import { botsOf } from "../../shared/bots.ts";
import { asksOnly, decidesAlone } from "../../shared/asking.ts";
import {
  chiefOf,
  choiceOf,
  noChief,
  withChoice,
} from "../../shared/blocked.ts";
import { correctsNames } from "../../shared/finding-kinds.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { mergerNames, mergingOf } from "../../shared/final.ts";
import { changedBy, harnessOf, withHarness } from "../../shared/harness.ts";
import { placeNames, reviewPlaceOf } from "../../shared/local.ts";
import {
  firstLimits,
  limitsOf,
  withLimit,
  reviewersName,
  runningName,
} from "../../shared/limits.ts";
import { type AnswererChoice } from "../../shared/schema/blocks.ts";
import {
  guardLimit,
  type Approving,
  type Merging,
} from "../../shared/schema/checks.ts";
import {
  harness as harnessSchema,
  harnessUse,
  type Harness,
} from "../../shared/schema/harness.ts";
import { hasUse, type KindId } from "../../shared/schema/kinds.ts";
import { onPull, type ReviewPlace } from "../../shared/schema/local.ts";
import { type TeamEdit } from "../../shared/schema/team.ts";
import { mostReviewers } from "../../shared/schema/launch.ts";
import { mostRunning } from "../../shared/schema/limits.ts";
import { type Allowed, type SetupValue } from "../../shared/schema/setup.ts";
import {
  author,
  workflowRequest,
  type TriggerId,
  type Workflow,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import {
  openPullNames,
  refineNames,
  settingNames,
  stackNames,
  yesNames,
} from "../../shared/setting-names.ts";
import { answererNames, reachOfTeam } from "../../shared/state/blocked.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import {
  firstWorkflow,
  titleAt,
  triggers,
  useAt,
  usesIn,
  workflowOf,
} from "../../shared/workflows-bots.ts";
import { hasCode } from "../../shared/tasks.ts";
import { teamNameOf } from "../../shared/team.ts";
import { Refusal } from "../refusal.ts";
import { stackProblem } from "../routes/stacks.ts";
import { startFacts } from "../start-facts.ts";
import { factsOf } from "../team.ts";
import {
  choice,
  inTeam,
  none,
  onOff,
  switched,
  wordIn,
  wordsIn,
  type At,
  type SetupPlaces,
  type Setting,
  raised,
} from "./setting.ts";

export const workflowAt = ({ places, sourceId }: At) =>
  workflowOf(places.workflows.saved, sourceId);

export const botsAtPlace = ({ places, sourceId }: At) =>
  botsOf(places.bots, sourceId);

export const limitsAt = ({ places, sourceId }: At) =>
  limitsOf(places.limits, sourceId);

export const reviewAt = ({ places, sourceId }: At) =>
  reviewPlaceOf(places.workflows.places, sourceId);

const save = (at: At, change: Partial<Workflow>): TeamEdit => ({
  on: "workflow",
  request: { type: "save", workflow: { ...workflowAt(at), ...change } },
});

// Who the owner named for a step, by the name that the values allow.
const workerNamed = (at: At, value: SetupValue) => {
  const word = wordIn(value);
  if (word === none || word === author) return;
  return botsAtPlace(at).find((b) => b.name === word)?.id;
};

const isOn = (value: SetupValue) => value === "on";

const toOn = (reason: string) => (_: At, __: SetupValue, after: SetupValue) =>
  isOn(after) ? reason : undefined;

// A bot that is added or takes the place of another one.
const startsBot = (_: At, before: SetupValue, after: SetupValue) =>
  wordsIn(after).some((one) => one !== none && !wordsIn(before).includes(one))
    ? "The workflow then starts it by itself."
    : undefined;

// A bot that was deleted or got another kind does nothing.
const nameOf = (at: At, fits: (kind: KindId) => unknown, id?: string) =>
  id === author
    ? author
    : botsAtPlace(at).find((b) => b.id === id && fits(b.kind))?.name;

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
  read: (at) => nameOf(at, fits, read(at)) ?? none,
  asks: startsBot,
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
  edit: (at, value) =>
    save(at, { [id]: value === author ? author : workerNamed(at, value) }),
});

const canWork = (kind: KindId) => useAt("review", kind);

const workflow: Setting[] = [
  {
    ...{ ...work, key: "workflow.on", name: settingNames.workflow },
    first: "off",
    allowed: () => switched(),
    read: (at) => onOff(workflowAt(at).on),
    edit: (at, value) => save(at, { on: isOn(value) }),
    asks: toOn("It then starts agents without a click."),
  },
  {
    ...{ ...work, key: "workflow.open-pr", name: settingNames.openPull },
    first: "off",
    allowed: () => switched(openPullNames),
    read: (at) => onOff(workflowAt(at).openPR),
    edit: (at, value) => save(at, { openPR: isOn(value) }),
    asks: toOn("A pull request then opens without a click."),
  },
  step("design"),
  {
    ...{ ...work, key: "workflow.review", name: titleAt("review") },
    first: [],
    allowed: (at) => ({
      kind: "list",
      most: limitsAt(at).reviewers,
      of: botsAtPlace(at)
        .filter((b) => canWork(b.kind))
        .map((b) => b.name),
    }),
    read: (at) =>
      (workflowAt(at).review ?? []).flatMap(
        (id) => nameOf(at, canWork, id) ?? [],
      ),
    edit(at, value) {
      const names = wordsIn(value);
      const review = names.flatMap(
        (name) => botsAtPlace(at).find((b) => b.name === name) ?? [],
      );
      return save(at, {
        review: review.length ? review.map((b) => b.id) : undefined,
        uses: usesIn(workflowAt(at), review),
      });
    },
    // The first one that fits always reviews.
    ordered: true,
    asks: startsBot,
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
    edit: (at, value) => save(at, { ci: workerNamed(at, value) }),
  },
  step("conflicts"),
];

const savePlace = (at: At, change: Partial<ReviewPlace>): TeamEdit => ({
  on: "workflow",
  request: { type: "place", ...reviewAt(at), ...change },
});

const review = { group: "review", place: "team", inFile } as const;

const reviews: Setting[] = [
  {
    ...{ ...review, key: "review.place", name: settingNames.place },
    first: reviewPlaceOf([], "").in,
    allowed: () => choice(placeNames),
    read: (at) => reviewAt(at).in,
    edit: (at, value) => savePlace(at, { in: value as ReviewPlace["in"] }),
    asks: (_, __, after) =>
      after === onPull
        ? "The reviews are then public, where the pull request is."
        : undefined,
  },
  {
    ...{ ...review, key: "review.summary", name: settingNames.summary },
    first: onOff(reviewPlaceOf([], "").summary),
    allowed: () => switched(yesNames),
    read: (at) => onOff(reviewAt(at).summary),
    edit: (at, value) => savePlace(at, { summary: isOn(value) }),
    asks: toOn("The pull request then says what the reviews found."),
  },
  {
    ...{ ...review, key: "review.corrects", name: settingNames.corrects },
    first: "all",
    allowed: () => choice(correctsNames),
    read: (at) => reviewAt(at).corrects ?? "all",
    edit: (at, value) =>
      savePlace(at, { corrects: value === "bugs" ? "bugs" : undefined }),
  },
  {
    ...{ ...review, key: "review.chooses", name: chooserQuestion },
    first: "all",
    allowed: () => choice(chooserNames),
    read: (at) => reviewAt(at).chooses ?? "all",
    edit(at, value) {
      // A project of a team without one starts all its reviewers.
      if (value === "lead" && !inTeam(at) && !chiefAt(at))
        throw new Refusal(409, noChooser);
      return savePlace(at, { chooses: value === "lead" ? "lead" : undefined });
    },
    asks: (_, __, after) =>
      after === "lead"
        ? "The Chief of Staff can then leave a reviewer out."
        : undefined,
  },
];

const decide = { group: "decide", place: "project", inFile } as const;

export const mergingAt = ({ places, sourceId }: At) =>
  mergingOf(places.workflows.merging, sourceId);

export const teamAtPlace = ({ places, sourceId }: At) =>
  linkOf(places, sourceId)?.team;

export const chiefAt = (at: At) =>
  chiefOf(at.places.bots, at.sourceId, workflowAt(at).final);

// What only one place has. The schema refuses what the values do not say, such as a path.
function sent(request: WorkflowRequest) {
  const { data, error } = workflowRequest.safeParse(request);
  if (data) return { path: "/api/workflows", request: data };
  const [{ message }] = error.issues;
  throw new Refusal(409, `Check this value. ${message}`);
}

const withWorkflows = (
  { places }: At,
  change: Partial<SetupPlaces["workflows"]>,
): SetupPlaces => ({
  ...places,
  workflows: { ...places.workflows, ...change },
});

// The list with another row for this place, or without one.
const withRow = <T extends { sourceId: string }>(
  all: T[] = [],
  sourceId: string,
  row?: T,
) => [...all.filter((r) => r.sourceId !== sourceId), ...(row ? [row] : [])];

const needsChief = (at: At, by: SetupValue) => {
  if (["later", "lead"].includes(wordIn(by)) && !chiefAt(at))
    throw new Refusal(409, noChief);
};

function checkApprover(at: At, by: SetupValue) {
  needsChief(at, by);
  if (by !== "you" && !workflowAt(at).on)
    throw new Refusal(409, "The workflow is off, so you approve.");
}

// As the page says them before it lets Ducky merge.
export async function mergeRisks({ ducky, project }: At) {
  const audience =
    project && hasCode(project)
      ? await startFacts(ducky)
          .commenter(project.id)
          .then(
            (c) => c.audience,
            () => undefined,
          )
      : "private";
  const strangers =
    "People you do not know can write issues and comments that an agent reads.";
  return [
    `${decidesAlone} ${asksOnly}`,
    ...(audience === "public"
      ? ["This repository is public. " + strangers]
      : audience
        ? []
        : ["Ducky could not check if this repository is public. " + strangers]),
  ];
}

const decisions: Setting[] = [
  {
    ...{ ...decide, key: "decide.merge", name: settingNames.merge },
    first: "you",
    allowed: () => choice(mergerNames),
    read: (at) => mergingAt(at).by,
    async request(at, value) {
      needsChief(at, value);
      const by = value as Merging["by"];
      return {
        ...sent({ type: "merging", sourceId: at.sourceId, by }),
        lines: by === "lead" ? await mergeRisks(at) : [],
      };
    },
    put(at, value) {
      needsChief(at, value);
      const { sourceId } = at;
      const by = value as Merging["by"];
      const { merging } = at.places.workflows;
      return withWorkflows(at, {
        merging: withRow(merging, sourceId, { ...mergingAt(at), by }),
      });
    },
    asks: (_, __, after) =>
      after === "lead"
        ? "Ducky then merges, and nobody else looks at the work before it. It does not fit a project where a merge also deploys."
        : undefined,
  },
  {
    ...{ ...decide, key: "decide.never-merge", name: settingNames.guard },
    first: [],
    allowed: () => ({ kind: "list", most: guardLimit }),
    read: (at) => mergingAt(at).guarded,
    normal: (_, value) => wordsIn(value).map((path) => path.trim()),
    request: ({ sourceId }, value) =>
      sent({ type: "guard", sourceId, guarded: wordsIn(value) }),
    put(at, value) {
      const { sourceId } = at;
      const guarded = wordsIn(value);
      sent({ type: "guard", sourceId, guarded });
      const { merging } = at.places.workflows;
      return withWorkflows(at, {
        merging: withRow(merging, sourceId, { ...mergingAt(at), guarded }),
      });
    },
    asks: (_, before, after) =>
      wordsIn(before).some((path) => !wordsIn(after).includes(path))
        ? "Ducky can then merge a change of these files by itself."
        : undefined,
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
    async request(at, value) {
      const { ducky, sourceId } = at;
      const by = value as AnswererChoice;
      if (!inTeam(at)) needsChief(at, by === "team" ? "you" : by);
      if (!inTeam(at) || by === "team" || by === "you")
        return sent({ type: "answering", sourceId, by });
      const data = await startFacts(ducky).overview();
      const { changed, ids, missing, off, own } = reachOfTeam(
        ...([data, sourceId, by] as const),
      );
      const line = (title: string, names: string[]) =>
        names.length ? [`${title}: ${names.join(", ")}`] : [];
      return {
        ...sent({ type: "answering", sourceId, by, named: ids }),
        lines: [
          `The Chief of Staff then answers in: ${changed.join(", ") || "no project for now"}`,
          ...line("No change without a Chief of Staff", missing),
          ...line("No change until the workflow is on", off),
          ...line("No change, because you chose there", own),
        ],
      };
    },
    put(at, value) {
      if (!inTeam(at)) needsChief(at, value);
      const { answering } = at.places.workflows;
      return withWorkflows(at, {
        answering: withChoice(
          { answering, follows: at.places.follows },
          at.sourceId,
          value as AnswererChoice,
        ),
      });
    },
    asks(at, _, after) {
      const by =
        after === "team"
          ? choiceOf(at.places.workflows.answering, teamAtPlace(at) ?? "")
          : after;
      return by === "lead" || by === "later"
        ? "The Chief of Staff then answers the blocked agents, and nobody else reads an answer before the agent gets it."
        : undefined;
    },
  },
  {
    ...{ ...decide, key: "decide.design", name: settingNames.design },
    allowed: () => choice(answererNames),
    read: (at) => approverOf(at.sourceId, at.places).by,
    request(at, value) {
      checkApprover(at, value);
      const by = value as Approving["by"];
      return sent({ type: "approving", sourceId: at.sourceId, by });
    },
    put(at, value) {
      checkApprover(at, value);
      const { sourceId } = at;
      const by = value as Approving["by"];
      const { approving } = at.places.workflows;
      return withWorkflows(at, {
        approving: withRow(approving, sourceId, { sourceId, by }),
      });
    },
    asks: (_, __, after) =>
      after === "you"
        ? undefined
        : "The Chief of Staff can then approve a design, and the code starts without you.",
  },
];

const begin = { group: "start", place: "project", inFile } as const;

const starts: Setting[] = [
  {
    ...{ ...begin, key: "start.stack", name: settingNames.stack },
    first: "off",
    allowed: () => switched(stackNames),
    read: ({ places, sourceId }) =>
      onOff(places.workflows.stacking?.some((s) => s.sourceId === sourceId)),
    put(at, value) {
      const { sourceId } = at;
      const row = isOn(value) ? { sourceId } : undefined;
      const { stacking } = at.places.workflows;
      return withWorkflows(at, { stacking: withRow(stacking, sourceId, row) });
    },
    async request({ ducky, sourceId }, value) {
      const problem = isOn(value)
        ? await stackProblem(ducky, sourceId)
        : undefined;
      if (problem) throw new Refusal(409, problem);
      return sent({ type: "stacking", sourceId, on: isOn(value) });
    },
    asks: toOn(
      "The pull request of an early task then opens on top of another one, before that one is merged.",
    ),
  },
  {
    ...{ ...begin, key: "start.refine", name: settingNames.refine },
    first: "on",
    allowed: () => switched(refineNames),
    read: ({ places, sourceId }) =>
      onOff(!places.workflows.refining?.some((r) => r.sourceId === sourceId)),
    put(at, value) {
      const { sourceId } = at;
      const row = isOn(value) ? undefined : { sourceId };
      const { refining } = at.places.workflows;
      return withWorkflows(at, { refining: withRow(refining, sourceId, row) });
    },
    request: ({ sourceId }, value) =>
      sent({ type: "refining", sourceId, on: isOn(value) }),
  },
];

const runningRequest = (sourceId: string, value: SetupValue) => ({
  ...({ type: "project", sourceId } as const),
  running: value === "same" ? ("same" as const) : Number(value),
});

const limits: Setting[] = [
  {
    ...{ key: "limits.reviewers", name: reviewersName, inFile },
    ...{ group: "limits", place: "team" },
    first: String(limitsOf(firstLimits, "").reviewers),
    allowed: () => ({ kind: "number", min: 1, max: mostReviewers }),
    read: (at) => String(limitsAt(at).reviewers),
    edit: ({ sourceId }, value) => ({
      on: "reviewers",
      request: { type: "reviewers", sourceId, reviewers: Number(value) },
    }),
    asks: raised,
  },
  {
    ...{ key: "limits.running", name: runningName, inFile },
    ...{ group: "limits", place: "project", first: "same" },
    allowed: (): Allowed => ({
      ...{ kind: "number", min: 1, max: mostRunning },
      words: ["same"],
    }),
    read: (at) => String(limitsAt(at).running ?? "same"),
    request: ({ sourceId }, value) => ({
      path: "/api/limits",
      request: runningRequest(sourceId, value),
    }),
    put: ({ places, sourceId }, value) => ({
      ...places,
      limits: withLimit(places.limits, runningRequest(sourceId, value)),
    }),
    asks: raised,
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
  put: (at, value) => ({
    ...at.places,
    harnesses: withHarness(
      ...([at.places.harnesses, at.sourceId, harnessIn(at, value)] as const),
    ),
  }),
  asks: () => "The next agents start with other instructions.",
};

export const workSettings: Setting[] = [
  ...[workflow, reviews, decisions, starts, limits].flat(),
  harness,
];
