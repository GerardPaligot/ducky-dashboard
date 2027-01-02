// What the owner decides about what Ducky learns and looks for in a project: the lessons, the
// cleanups, the bots with a job of the owner, and the results.
import { z } from "zod";
import { gardenerOf } from "../../shared/garden.ts";
import { learnerOf, noLearner } from "../../shared/lessons.ts";
import { isOwnBot } from "../../shared/own-bots.ts";
import { pausedNote } from "../../shared/plans.ts";
import { pullAt } from "../../shared/links.ts";
import { importanceNames } from "../../shared/results.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { ownCorrection } from "../../shared/schema/choices.ts";
import { words } from "../../shared/schema/checks.ts";
import { startsAfter, type GardenRequest } from "../../shared/schema/garden.ts";
import { type GoalRequest } from "../../shared/schema/goals.ts";
import { type CausedItem } from "../../shared/schema/merge-days.ts";
import { type LessonRequest } from "../../shared/schema/lessons.ts";
import {
  triedSentence,
  type OwnBotsRequest,
} from "../../shared/schema/own-bots.ts";
import {
  importance,
  type ResultsRequest,
} from "../../shared/schema/results.ts";
import { ruleText, whatLimit } from "../../shared/schema/rule-parts.ts";
import {
  gardenHolds,
  gardenNotice,
  gardenOf,
} from "../../shared/state/garden.ts";
import { hasCode } from "../../shared/tasks.ts";
import { lessonNotice, unwritten } from "../../shared/state/lessons.ts";
import {
  answersOf,
  ownBotsOf,
  subjectText,
} from "../../shared/state/own-bots.ts";
import { digest } from "../roadmaps-shape.ts";
import { startFacts } from "../start-facts.ts";
import { findTask, named, taskRef } from "./common.ts";
import {
  beganIn,
  bodyOf,
  botName,
  byTask,
  checkOn,
  checkStart,
  count,
  doing,
  doneIf,
  idIn,
  ofProject,
  onOff,
  oneOf,
  quoted,
  wrong,
  type Place,
} from "./doing.ts";
import { ofWork } from "./work-of.ts";

const canStart = "Planned agents can start now.";

const lesson = (request: LessonRequest) => ({
  request,
  done: lessonNotice(request),
});

const ofLessons = doing<LessonRequest>("/api/lessons");

const lessonOf = ({ overview, project }: Place) =>
  overview.lessons?.list.find((l) => l.projectId === project.id);

const lessonRows = [
  ofLessons({
    name: "learn",
    about: "Looks for rules in the reviews of the project.",
    input: {},
    make(place) {
      const { overview, project } = place;
      const learner = learnerOf(overview.bots, project.sourceId);
      if (!learner) throw wrong(noLearner);
      const last = lessonOf(place);
      const hides =
        last?.state.kind === "waiting" || last?.state.kind === "working"
          ? "An agent already reads the reviews of this project."
          : last?.state.kind === "proposed"
            ? "Decide about the proposals first, or close them."
            : last && unwritten(last, overview);
      if (hides) throw wrong(hides);
      checkStart(place);
      return {
        ...lesson({ type: "learn", projectId: project.id }),
        title: `Starts ${learner.name} to read the reviews of this project.`,
        lines: ["It proposes rules. You decide about each one."],
        target: "lessons " + project.id,
      };
    },
    happened: async ({ lessons }, record) =>
      beganIn(lessons.of(record.projectId), record),
  }),
  ofLessons({
    name: "lesson-close",
    about: "Closes the proposals of the lessons. Refused rules stay refused.",
    input: {},
    make(place) {
      const last = lessonOf(place);
      if (!last) throw wrong("This project has no lesson to close.");
      const left = last.rules.filter((r) => !r.answer).length;
      return {
        ...lesson({ type: "close", id: last.id }),
        title: "Closes these proposals.",
        lines: [
          left
            ? `${left} of ${last.rules.length} wait for your decision.`
            : "No proposal waits for your decision.",
        ],
        target: "lesson " + last.id,
      };
    },
    happened: async ({ lessons }, record) =>
      doneIf(lessons.get(idIn(record))?.state.kind === "closed"),
  }),
  ofLessons({
    name: "lesson-never",
    about: "Makes one correction of yours enough for a rule, or not any more.",
    input: {
      correction: text.min(1).max(200).optional(),
      on: onOff.default(true),
    },
    make({ ducky, input, project }) {
      const all = bodyOf(
        { status: 200, body: ducky.correctionEngine.shown(project.id) },
        z.array(ownCorrection),
      );
      const { id, said } = oneOf(all, input.correction, {
        nameOf: (c) => quoted(c.said.slice(0, 80)),
        what: "correction",
      });
      return {
        ...lesson({
          ...{ type: "never", projectId: project.id },
          ...{ correction: id, on: input.on },
        }),
        title: input.on
          ? "Asks for a rule about this correction."
          : "Takes this correction as one of several again.",
        lines: ["You wrote: " + said],
        seen: { correction: id, on: input.on ? "on" : "" },
        target: "correction " + id,
      };
    },
    happened: async ({ correctionEngine }, { projectId, seen }) =>
      doneIf(
        correctionEngine
          .shown(projectId)
          .some((c) => c.id === seen.correction && !!c.never === !!seen.on),
      ),
  }),
  ofLessons({
    name: "weekly",
    about: "Lets the project learn from its reviews every week, or not.",
    needsCode: false,
    input: { on: onOff },
    make({ input: { on }, project }) {
      const made = lesson({ type: "weekly", projectId: project.id, on });
      return {
        ...made,
        title: "Changes when this project learns.",
        target: "lessons " + project.id,
        done: on ? `${made.done}. ${canStart}` : made.done,
      };
    },
  }),
  ofLessons({
    name: "lesson-reopen",
    about: "Shows the proposals again when no pull request has them.",
    needsCode: false,
    input: {},
    make(place) {
      const last = lessonOf(place);
      if (!last) throw wrong("This project has no lesson.");
      return {
        ...lesson({ type: "reopen", id: last.id }),
        title: "Shows these proposals again.",
        target: "lesson " + last.id,
      };
    },
  }),
];

const garden = (request: GardenRequest) => ({
  request,
  done: gardenNotice(request),
});

const ofGarden = doing<GardenRequest>("/api/garden");

const cleanupIn = ({ overview, project }: Place, wanted?: string) =>
  oneOf(
    gardenOf(project.id, overview).cleanups.filter(
      (c) => c.state.kind !== "closed" || c.refused,
    ),
    wanted,
    { nameOf: (c) => quoted(c.what.slice(0, 80)), what: "cleanup" },
  );

const cleanup = resourceId.optional();

const wordsOf = ({ rule, what }: { what: string; rule?: { text: string } }) =>
  digest([what, rule?.text ?? ""]);

const gardenRow = (
  name: "garden-leave" | "garden-reopen",
  about: string,
  title: string,
) =>
  ofGarden({
    ...{ name, about, needsCode: false, input: { cleanup } },
    make({ input, ...place }) {
      const { id, what } = cleanupIn(place, input.cleanup);
      const type = name === "garden-leave" ? "leave" : "reopen";
      return {
        ...garden({ type, id }),
        ...{ title, lines: [what], target: "cleanup " + id },
      };
    },
  });

const gardenRows = [
  ofGarden({
    name: "garden-look",
    about: "Looks for cleanups in the whole project.",
    input: {},
    make(place) {
      const { overview, project } = place;
      const holds = gardenHolds(project, overview);
      if (holds) throw wrong(holds);
      checkStart(place);
      return {
        ...garden({ type: "look", projectId: project.id }),
        title: `Starts ${gardenerOf(overview.bots, project.sourceId)!.name} to look for cleanups.`,
        lines: ["You decide about each cleanup that it finds."],
        target: "garden " + project.id,
      };
    },
    happened: async ({ garden }, record) =>
      beganIn(garden.looks.of(record.projectId), record),
  }),
  ofGarden({
    name: "garden-change",
    about: "Changes the text of a cleanup. JSON with what and rule.",
    input: { cleanup, what: ruleText(whatLimit), rule: ruleText().optional() },
    values: ["cleanup", "what"],
    make({ input, ...place }) {
      const { id, rule, what } = cleanupIn(place, input.cleanup);
      if (input.rule && !rule)
        throw wrong("This cleanup has no rule to change.");
      return {
        ...garden({
          ...{ type: "change", id, what: input.what },
          ...(input.rule && { rule: input.rule }),
        }),
        title: "Changes this cleanup.",
        lines: [
          "Now: " + what,
          "New: " + input.what,
          ...(input.rule ? ["New rule: " + input.rule] : []),
        ],
        seen: {
          words: wordsOf({
            what: input.what,
            rule: rule && { text: input.rule ?? rule.text },
          }),
        },
        target: "cleanup " + id,
      };
    },
    happened: async ({ garden }, record) => {
      const now = garden.cleanups.get(idIn(record));
      return doneIf(now && wordsOf(now) === record.seen.words);
    },
  }),
  ofGarden({
    name: "garden-refuse",
    about: "Refuses a cleanup, or takes that back with off.",
    input: { cleanup, on: onOff.default(true) },
    make({ input, ...place }) {
      const { id, what } = cleanupIn(place, input.cleanup);
      return {
        ...garden({ type: "refuse", id, refused: input.on }),
        title: input.on
          ? "Refuses this cleanup."
          : "Lets this cleanup wait for you again.",
        lines: [what],
        ...{ seen: { on: input.on ? "on" : "" }, target: "cleanup " + id },
      };
    },
    happened: async ({ garden }, record) => {
      const now = garden.cleanups.get(idIn(record));
      return doneIf(now && !!now.refused === !!record.seen.on);
    },
  }),
  ofGarden({
    name: "garden-close",
    about: "Closes a look for cleanups that stopped.",
    input: {},
    make({ overview, project }) {
      const { look } = gardenOf(project.id, overview);
      if (look?.state.kind !== "stopped")
        throw wrong("This project has no look that stopped.");
      return {
        ...garden({ type: "close", id: look.id }),
        title: "Closes this look.",
        lines: [look.state.reason],
        target: "look " + look.id,
      };
    },
    happened: async ({ garden }, record) =>
      doneIf(garden.looks.get(idIn(record))?.state.kind === "closed"),
  }),
  ofGarden({
    name: "garden-starts",
    about: `Looks for cleanups after this many merges, from ${startsAfter.least} to ${startsAfter.most}, or never.`,
    needsCode: false,
    input: {
      after: z.union([
        z.literal("never").transform(() => null),
        count.pipe(z.int().min(startsAfter.least).max(startsAfter.most)),
      ]),
    },
    make({ input: { after }, project }) {
      const made = garden({ type: "starts", projectId: project.id, after });
      return {
        ...made,
        title: "Changes when the Gardener looks.",
        target: "garden " + project.id,
        done: after === null ? made.done : `${made.done}. ${canStart}`,
      };
    },
  }),
  gardenRow(
    "garden-reopen",
    "Shows an accepted cleanup again when no pull request has it.",
    "Shows this cleanup again.",
  ),
  gardenRow(
    "garden-leave",
    "Gives up an accepted cleanup.",
    "Gives this cleanup up.",
  ),
];

const ofOwn = doing<OwnBotsRequest>("/api/own-bots");

const ownBot = ({ overview, project }: Place, wanted: string) =>
  named(
    (overview.bots ?? []).filter(
      (b) => b.sourceId === project.sourceId && !b.deleted && isOwnBot(b),
    ),
    ...([wanted, "bot with a job of yours"] as const),
  );

const startIn = ({ overview, project }: Place, wanted?: string) =>
  oneOf(ofProject(ownBotsOf(overview).waiting, project), wanted, {
    nameOf: (s) =>
      `${botName(overview, s.botId, "A bot")}, ${subjectText(s.on, overview)}`,
    what: "start that waits",
  });

const botRef = text.min(1).max(200);

const answerRow = (
  name: "own-allow" | "own-refuse",
  about: string,
  done: string,
) =>
  ofOwn({
    ...{ name, about, input: { start: resourceId.optional() } },
    make({ input, ...place }) {
      const { overview, project } = place;
      const start = startIn(place, input.start);
      const answers = answersOf(start);
      const allows = name === "own-allow";
      if (!answers || (allows && !answers.allow))
        throw wrong("This start does not ask you anything now.");
      if (allows) checkOn(project.id, overview);
      const bot = botName(overview, start.botId, "this bot");
      return {
        request: { type: allows ? "allow" : "refuse", id: start.id },
        title: allows ? `Lets ${bot} start.` : `Does not start ${bot}.`,
        lines: [
          "About: " + subjectText(start.on, overview),
          "Why: " + start.why,
        ],
        ...{ target: "start " + start.id, done },
      };
    },
    happened: async ({ ownBots }, record) => {
      const start = ownBots.starts.get(idIn(record));
      if (!start) return;
      const { startedAt, state } = start;
      if (name === "own-refuse") return doneIf(state.kind === "over");
      // One that is over before its agent was refused, or ended by itself.
      return doneIf(
        state.kind !== "asks" && (state.kind !== "over" || startedAt),
      );
    },
  });

const ownRows = [
  ofOwn({
    name: "own-start",
    about:
      "Starts a bot with a job of yours, on a task or a pull request if it works on one.",
    input: { bot: botRef, on: taskRef.optional() },
    async make({ ducky, input, ...place }) {
      checkStart(place);
      const { overview, project } = place;
      const bot = ownBot(place, input.bot);
      if (!isOwnBot(bot)) throw wrong("This bot has no job of yours.");
      const works = bot.job.on;
      if (works !== "project" && !input.on)
        throw wrong(
          `Say which ${works === "pull" ? "pull request" : "task"}, after the bot.`,
        );
      const on =
        works === "project"
          ? "project"
          : works === "pull"
            ? "pull:" + count.parse(input.on)
            : "task:" + (await findTask(ducky, project, input.on!));
      const view = await startFacts(ducky).project(project.id, overview);
      return {
        request: { type: "start", bot: bot.id, on },
        title: `Starts ${bot.name}.`,
        lines: [
          "About: " + subjectText(on, view),
          bot.job.writes ? "It can change code." : "It only reads the code.",
        ],
        warnings: overview.plans?.paused ? [pausedNote] : [],
        ...{ target: `own ${bot.id} ${on}`, done: `${bot.name} starts` },
      };
    },
    happened: async ({ ownBots }, record) => {
      const [, bot, on] = record.target.split(" ");
      const own = ownBots.starts.of(record.projectId);
      return beganIn(
        own.filter((s) => s.by === "you" && s.botId === bot && s.on === on),
        record,
      );
    },
  }),
  answerRow(
    "own-allow",
    "Lets a bot with a job of yours start.",
    "The bot starts",
  ),
  answerRow(
    "own-refuse",
    "Does not let a bot with a job of yours start.",
    "It does not start",
  ),
  ofOwn({
    name: "own-try",
    about:
      "Asks the Chief of Staff when a sentence would have started a bot. It starts no bot.",
    input: {
      ...triedSentence,
      writes: onOff.default(false),
    },
    make({ input, ...place }) {
      checkStart(place);
      return {
        request: { type: "try", projectId: place.project.id, ...input },
        title: "Asks the Chief of Staff about this sentence.",
        lines: [
          `${input.name}: ${input.when}`,
          "It reads what happened in the last days, and starts no bot. The page of the bot shows its answer.",
        ],
        target: "try " + place.project.id,
        done: "The Chief of Staff reads the sentence",
      };
    },
    happened: async ({ ownBots }, record) =>
      beganIn(
        ownBots.questions.of(record.projectId).filter((q) => q.trial),
        record,
      ),
  }),
  ofOwn({
    name: "own-pause",
    about: "Pauses a bot with a job of yours, or not any more with off.",
    needsCode: false,
    input: { bot: botRef, on: onOff.default(true) },
    make({ input, ...place }) {
      const { id, name } = ownBot(place, input.bot);
      return {
        request: { type: "pause", bot: id, paused: input.on },
        title: "Changes whether this bot starts by itself.",
        target: "own " + id,
        done: input.on ? `${name} is paused` : `${name} can start again`,
      };
    },
  }),
];

const resultInput = {
  // What the owner says about it.
  say: z.enum(["judge", "group", "cause"]),
  // The pull request, or a task for `cause`.
  of: taskRef,
  // The importance of a finding, or the pull request or the task that caused a problem.
  value: text.min(1).max(300).optional(),
  // The ID of a finding.
  finding: text.min(1).max(64).optional(),
  with: text.min(1).max(64).optional(),
};

const pullIn = (value: string) => {
  const { data } = count.safeParse(value);
  if (data) return data;
  throw wrong(`${value} is not the number of a pull request.`);
};

const causeSeen = (item: CausedItem, cause: string | number = "") => ({
  ...{ item: JSON.stringify(item), cause: String(cause) },
});

const lastRows = [
  doing<GoalRequest>("/api/goals")({
    name: "goal",
    about: "Says that a bot understood something else than you meant.",
    input: { task: taskRef, text: words },
    make({ input, overview, project }) {
      const value = byTask(
        ofProject(overview.goals, project).filter((g) => g.open),
        ...([input.task, "goal that you can still correct"] as const),
      );
      const last = value.goals.at(-1)!;
      return {
        request: { id: value.id, at: last.at, text: input.text },
        title: "Tells the bot what you meant.",
        lines: [
          "It understood: " + last.goal,
          "Not included: " + last.excluded,
          "Your text: " + input.text,
        ],
        seen: { task: value.taskId, at: last.at },
        ...{ target: "goal " + value.id, done: "The bot gets your text" },
      };
    },
    happened: async ({ completions }, record) =>
      doneIf(
        completions
          .get(idIn(record))
          ?.events.some(
            (e) =>
              e.kind === "sent" &&
              e.about === "goal" &&
              e.at >= record.takenAt!,
          ),
      ),
    result: ofWork,
  }),
  doing<ResultsRequest>("/api/results")({
    name: "result",
    about:
      "Corrects what Ducky says about the results: judge a pull request with an importance and finding, group its findings with finding and with, or say the cause of a pull request or a task.",
    input: resultInput,
    values: ["say", "of", "value", "finding"],
    async make({ ducky, input, project }) {
      const { finding, of, say, value, with: other } = input;
      const projectId = project.id;
      if (say === "cause") {
        // A number is a pull request where there is code.
        const { data: pull } = count.safeParse(of);
        const shown = {
          title: value
            ? `Says that ${value} caused the problem of ${of}.`
            : `Says that nothing caused the problem of ${of}.`,
          ...{ target: `result ${projectId} ${of}`, done: "Cause saved" },
        };
        if (pull && hasCode(project))
          return {
            request: {
              ...{ type: "cause", projectId, item: { pull } },
              ...(value && { cause: pullIn(value) }),
            },
            ...shown,
            seen: causeSeen({ pull }, value && pullIn(value)),
          };
        const item = { taskId: await findTask(ducky, project, of) };
        if (hasCode(project)) {
          const cause = value ? pullIn(value) : undefined;
          return {
            request: { type: "cause", projectId, item, cause },
            ...{ ...shown, seen: causeSeen(item, cause) },
          };
        }
        const cause = value && (await findTask(ducky, project, value));
        return {
          request: {
            type: "cause-work",
            projectId,
            item,
            ...(cause && { cause }),
          },
          ...{ ...shown, seen: causeSeen(item, cause) },
        };
      }
      const pull = pullIn(of);
      const seen = { pull: pullAt(project.repository, pull).toLowerCase() };
      const { findings } = await ducky.resultEngine.show(project);
      const own = findings.filter((f) => f.pull === pull);
      const one = oneOf(own, finding, {
        nameOf: (f) =>
          f.importance ? importanceNames[f.importance] : "Not judged",
        ...{ what: "finding", none: `Ducky knows no finding of #${pull}.` },
      });
      if (say === "group") {
        if (other && !own.some((f) => f.id === other))
          throw wrong("The other finding is not one of this pull request.");
        return {
          request: {
            ...{ type: "group", projectId, pull, id: one.id },
            ...(other && { with: other }),
          },
          title: other
            ? "Says that these two findings are about the same problem."
            : "Says that this finding is about a problem of its own.",
          lines: [one.url],
          ...{ seen, target: "finding " + one.id, done: "Findings changed" },
        };
      }
      const { data: worth } = importance.safeParse(value);
      if (!worth)
        throw wrong(`Give the importance: ${importance.options.join(", ")}.`);
      return {
        request: {
          ...{ type: "judge", projectId, pull, id: one.id },
          importance: worth,
        },
        title: `Says that this finding is: ${importanceNames[worth]}.`,
        lines: [
          one.url,
          ...(one.importance
            ? ["Now: " + importanceNames[one.importance]]
            : []),
        ],
        ...{ seen, target: "finding " + one.id, done: "Importance saved" },
      };
    },
    happened: async ({ projects, results }, record) => {
      const { cause, item, pull } = record.seen;
      // Each answer of the owner about a finding has its time.
      if (pull)
        return doneIf(
          results
            .judgments(pull)
            .some(
              (j) =>
                j.by === "you" &&
                j.id === record.target.slice("finding ".length) &&
                j.at >= record.takenAt!,
            ),
        );
      const project = projects.list().find((p) => p.id === record.projectId);
      if (!project) return;
      const { sourceId } = project;
      const now = [
        ...results.causes(sourceId),
        ...results.workCauses(sourceId),
      ].find((c) => JSON.stringify(c.item) === item);
      return doneIf(String(now?.cause ?? "") === cause);
    },
  }),
];

export const learnedActions = [
  ...[...lessonRows, ...gardenRows, ...ownRows, ...lastRows],
];
