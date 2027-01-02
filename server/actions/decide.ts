// What waits for a decision of the owner: a question of an agent, a design, a split, a plan or
// a rule. Each one sends what the button of the page would send.
import { z } from "zod";
import { countWords, wordLimit } from "../../shared/designs.ts";
import { questionLimit } from "../../shared/schema/blocks.ts";
import { words } from "../../shared/schema/checks.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type LessonRule } from "../../shared/schema/lessons.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  roadmapPrompts,
  type ShownRoadmap,
} from "../../shared/schema/roadmaps.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";
import { shownTeamLessons } from "../../shared/schema/team-lessons.ts";
import { uncovered } from "../../shared/splits.ts";
import { answerableDesigner, type Asking } from "../../shared/state/blocked.ts";
import { answerable } from "../../shared/blocked.ts";
import { workflowNotices } from "../../shared/state/follow-notes.ts";
import { filesNote, losers } from "../../shared/state/plans-between.ts";
import {
  approvalProblem,
  leadName,
  mergeNote,
  namesOf,
  revisedBy,
  stacksIn,
} from "../../shared/state/steps.ts";
import { nameOf } from "../../shared/roadmaps.ts";
import { teamLessonsPath } from "../../shared/team-lessons.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { define, type Draft } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { digest } from "../roadmaps-shape.ts";
import { startFacts } from "../start-facts.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { taskIdOf, taskRef } from "./common.ts";
import {
  bodyOf,
  botName,
  checkOn,
  madeDraft,
  ofProject,
  quoted,
  wrong,
} from "./doing.ts";
import { launchEnd, ofWork, workOf } from "./work-of.ts";

const splits = "/api/splits";
const designs = "/api/designs";
const roadmaps = "/api/roadmaps";
const workflows = "/api/workflows";
const lessons = "/api/lessons";

// One thing that waits, by its ID. A design and a split also have the number of their task.
type Waiting = { id: string; title: string; taskId?: string } & (
  | { kind: "design"; design: ShownDesign }
  | { kind: "split"; split: ShownSplit }
  | { kind: "plan"; plan: ShownRoadmap }
  | { kind: "rule"; lesson: string; rule: LessonRule }
  | { kind: "team"; team: string }
);

const isShown = ({ opinion }: ShownDesign) =>
  opinion?.state?.kind !== "working";

function waitingIn(data: Snapshot, project: DuckyProject): Waiting[] {
  const { lessons: learned } = data;
  return [
    ...ofProject(data.designs, project)
      .filter(
        ({ state }) =>
          state.kind === "review" ||
          (state.kind === "approved" && state.changed),
      )
      .map((design) => ({
        ...{ kind: "design" as const, design, id: design.id },
        ...{ title: "Design: " + design.title, taskId: design.taskId },
      })),
    ...ofProject(data.splits, project)
      .filter((s) => s.state.kind === "proposed")
      .map((split) => ({
        ...{ kind: "split" as const, split, id: split.id },
        ...{ title: "Split: " + split.title, taskId: split.taskId },
      })),
    ...ofProject(data.roadmaps, project)
      .filter((r) => r.state.kind === "proposed")
      .map((plan) => ({
        ...{ kind: "plan" as const, plan, id: plan.id },
        title: nameOf(plan),
      })),
    ...ofProject(learned?.list, project)
      .filter((l) => l.state.kind === "proposed")
      .flatMap((l) =>
        l.rules.map((rule) => ({
          ...{ kind: "rule" as const, rule, lesson: l.id, id: rule.id },
          title: "Rule: " + rule.text,
        })),
      ),
    ...(learned?.team ?? [])
      .filter((l) => l.projectIds.includes(project.id))
      .map((l) => ({
        ...{ kind: "team" as const, team: l.team, id: l.id },
        title: "Lesson for " + l.name,
      })),
  ];
}

const listed = (all: Waiting[]) =>
  all.map(({ id, title }) => `${title} (${id})`).join(", ");

// The only thing that waits under this number or ID.
async function choiceOf(
  ducky: Context,
  project: DuckyProject,
  wanted: string,
  command: "approve" | "refuse",
) {
  const reads = startFacts(ducky);
  const overview = await reads.overview();
  const all = waitingIn(overview, project);
  const known = all.find((w) => w.id === wanted);
  if (known) return { overview, found: known };
  const { tasks } = await reads.project(project.id, overview);
  const ids = [
    ...tasks.map((t) => t.id),
    ...all.flatMap((w) => w.taskId ?? []),
  ];
  const taskId = taskIdOf(
    [...new Set(ids)].map((id) => ({ id })),
    wanted,
  );
  const own = all.filter((w) => w.taskId === taskId);
  if (own.length === 1) return { overview, found: own[0] };
  throw wrong(
    own.length
      ? `Several things of this task wait for you. Give the ID of one in place of the task, as in ducky ${command} <ID>: ${listed(own)}.`
      : `Nothing of this task waits for you to ${command} it.` +
          (all.length ? ` In this project: ${listed(all)}.` : ""),
  );
}

// The design as it is now, with what its screen says before a decision.
async function designNow(ducky: Context, design: ShownDesign, data: Snapshot) {
  if (!isShown(design))
    throw wrong("A teammate still writes a second opinion about this design.");
  const { blocked, now, notes } = await ducky.designEngine.read(design.id);
  if (!now)
    throw wrong(blocked ?? "Ducky cannot read the file of this design.");
  const count = countWords(now.text);
  return {
    ...{ blocked, version: now.version },
    designer: botName(data, design.designer.botId, "The designer"),
    lines: [`Work: ${design.title}`, `File: ${design.path}`],
    warnings: [
      ...(count > wordLimit
        ? [
            `${count} words in the first part. It should have ${wordLimit} at most.`,
          ]
        : []),
      ...notes,
    ],
    prompts: [{ name: "Design", text: now.text }],
  };
}

async function approveDesign(
  ducky: Context,
  project: DuckyProject,
  design: ShownDesign,
  data: Snapshot,
) {
  const { blocked, version, lines, prompts, warnings } = await designNow(
    ducky,
    design,
    data,
  );
  if (blocked) throw wrong(blocked);
  const next = botName(data, design.builder.botId, "the builder");
  const again = design.state.kind === "approved";
  // The one that builds it said that it cannot work, so it gets the new version.
  const back = data.assignments?.some(
    (a) => a.requestId === design.builder.requestId,
  )
    ? design.returns?.at(-1)
    : undefined;
  if (!again && back?.version === version)
    throw wrong(
      `${next} says that this version cannot work. Ask for changes first.`,
    );
  if (!again && !back) checkOn(project.id, data);
  return madeDraft(designs, {
    request: { type: "approve", id: design.id, version },
    title: again
      ? "Approves the new version of this design."
      : back
        ? `Approves this design for ${next}.`
        : `Approves this design and starts ${next}.`,
    lines: [
      ...lines,
      again
        ? `${next} is not told about it.`
        : `${next} gets exactly this version.`,
    ],
    ...{ warnings, prompts, target: "design " + design.id },
    seen: { task: design.taskId },
    done:
      again || back ? "Design approved" : `Design approved. ${next} starts.`,
  });
}

// The criteria that no sub task has.
const leftOut = (split: ShownSplit) => {
  const missing = uncovered(split);
  return missing.length
    ? [
        `No sub task has these criteria, so Ducky asks you at the end: ${missing.map((c) => c.text).join("; ")}`,
      ]
    : [];
};

// The digest finds a click again whose answer was lost.
const ofSplit = (
  split: ShownSplit,
  request: { type: string; id: string; version: number },
) => ({
  request,
  seen: { task: split.taskId, clicked: digest(request) },
  target: "split " + split.id,
});

const pausedStarts = ({ plans }: Snapshot) =>
  plans?.paused ? ["Planned starts are paused, so nothing of it starts."] : [];

function approveSplit(
  project: DuckyProject,
  split: ShownSplit,
  data: Snapshot,
) {
  checkOn(project.id, data);
  const { goal, id, parts, version, whyWhole } = split;
  // The Architect can also say that one task is enough.
  if (!parts.length)
    return madeDraft(splits, {
      ...ofSplit(split, { type: "whole", id, version }),
      title: "Starts this work as one task.",
      lines: [
        `Work: ${split.title}`,
        `The Architect does not split this task. ${whyWhole ?? ""}`.trim(),
      ],
      done: "The whole task starts soon",
    });
  return madeDraft(splits, {
    ...ofSplit(split, { type: "approve", id, version }),
    title: `Approves the split of this task into ${parts.length} sub tasks.`,
    lines: [
      `Work: ${split.title}`,
      ...(goal ? ["Goal: " + goal] : []),
      ...parts.map((p, i) => `${i + 1}. ${p.title}`),
      "Each one gets its own agent, review and pull request, and the next one starts after the merge.",
    ],
    warnings: [...leftOut(split), ...pausedStarts(data)],
    done: data.plans?.paused
      ? "Split approved. Planned starts are paused now."
      : "Split approved. Ducky starts the first sub task.",
  });
}

// What the card of a plan says before its approval.
function planNotes(project: DuckyProject, plan: ShownRoadmap, data: Snapshot) {
  const revised = revisedBy(plan, data);
  const names = namesOf(plan.steps, revised?.steps);
  const { steps } = plan;
  const merges = mergeNote(
    ...([steps, names, mergesItself(project.sourceId, data)] as const),
    stacksIn(project.sourceId, data),
  );
  const lost = losers(plan, data);
  const { shared, unread } = filesNote(plan, data);
  return {
    problem: approvalProblem(plan, names),
    lines: [
      `Plan: ${nameOf(plan)}`,
      ...steps.map(
        (s, i) => `${i + 1}. ${s.title}: ${botName(data, s.botId, "a bot")}`,
      ),
      ...(plan.message
        ? [`Message to ${plan.message.title}: ${plan.message.text}`]
        : []),
      ...(merges ? [merges] : []),
    ],
    warnings: [
      ...steps.flatMap((s, i) =>
        s.changes.map((text) => `Step ${i + 1} changed: ${text}`),
      ),
      ...(shared.length
        ? [
            `May change the same files as ${shared.map((s) => quoted(s.title)).join(", ")}. This is a guess of the Chief of Staff.`,
          ]
        : []),
      ...(unread ? ["Ducky could not read all running work."] : []),
      ...(lost.length
        ? [
            `These steps of other plans then need you, because they wait for work that does not come: ${lost.map(({ plan: other, step }) => `${step.title} (${nameOf(other)})`).join(", ")}`,
          ]
        : []),
      ...pausedStarts(data),
    ],
  };
}

async function approvePlan(
  ducky: Context,
  project: DuckyProject,
  plan: ShownRoadmap,
  data: Snapshot,
) {
  checkOn(project.id, data);
  const { lines, problem, warnings } = planNotes(project, plan, data);
  if (problem) throw wrong(problem.replace(" The reason is above.", ""));
  const { id, version } = plan;
  const { message, steps } = bodyOf(
    await ducky.roadmapEngine.prompts(id),
    roadmapPrompts,
  );
  const titleOf = (key: string) =>
    plan.steps.find((s) => s.key === key)?.title ?? key;
  return madeDraft(roadmaps, {
    request: { type: "approve", id, version },
    title: revisedBy(plan, data)
      ? "Approves the new version of this plan."
      : "Approves this plan. Then Ducky starts every step, and asks you nothing more.",
    ...{ lines, warnings, target: "plan " + id },
    prompts: [
      ...steps.flatMap(({ key, prompts }) =>
        prompts.map(({ prompt, title }) => ({
          ...{ name: `${titleOf(key)}, ${title}`, text: prompt },
        })),
      ),
      ...(message ? [{ name: "Message", text: message }] : []),
    ],
    done: data.plans?.paused
      ? "Plan approved. Planned starts are paused now."
      : "Plan approved. Ducky starts its steps.",
  });
}

function decideRule(
  { lesson, rule }: Extract<Waiting, { kind: "rule" }>,
  answer: "accepted" | "refused",
) {
  return madeDraft(lessons, {
    request: { type: "decide", id: lesson, rule: rule.id, answer },
    title: answer === "accepted" ? "Accepts this rule." : "Refuses this rule.",
    lines: [
      `${rule.type === "remove" ? "Removes" : "Adds"}: ${rule.text}`,
      `File: ${rule.file}`,
      answer === "accepted"
        ? "No agent writes it yet. You start that on the page, once you decided about each rule."
        : "Ducky remembers it, and proposes it again only if much more is about it.",
    ],
    seen: { lesson, answer },
    target: "rule " + rule.id,
    done: answer === "accepted" ? "Rule accepted" : "Rule refused",
  });
}

async function decideTeam(
  ducky: Context,
  { id, team }: Extract<Waiting, { kind: "team" }>,
  accepts: boolean,
) {
  const shown = bodyOf(
    await ducky.lessonEngine.team.show(team),
    shownTeamLessons,
  );
  const lesson = shown.lessons.find((l) => l.id === id);
  if (lesson?.state !== "proposed")
    throw wrong("This lesson is not waiting for you any more.");
  const { from, text, why } = lesson;
  return madeDraft(teamLessonsPath, {
    request: accepts ? { type: "accept", id, text } : { type: "refuse", id },
    title: accepts
      ? "Accepts this lesson for the team."
      : "Refuses this lesson of the team.",
    lines: [
      "Lesson: " + text,
      `It comes from ${from.map((f) => f.project).join(", ")}.`,
      ...(accepts
        ? ["No bot changes. You write it in a bot of the team on the page."]
        : []),
    ],
    warnings: accepts ? why : [],
    ...{
      target: "lesson " + id,
      done: accepts ? "Lesson accepted" : "Lesson refused",
    },
  });
}

// Whether the record has the decision now, after a lost answer.
async function decided(
  ducky: Context,
  { ids, path, seen, target }: Confirmation,
  wanted: "approved" | "refused",
): Promise<"done" | "nothing" | undefined> {
  const id = target.split(" ")[1];
  switch (path) {
    case designs: {
      if (wanted === "refused")
        return launchEnd(ducky.projects.assignment(ids.message));
      const end = ducky.designs.get(id)?.end;
      return end?.kind === "approved" && end.version === seen.version
        ? "done"
        : undefined;
    }
    case splits:
      return ducky.splits.get(id)?.clicked === seen.clicked
        ? "done"
        : undefined;
    case roadmaps: {
      const kind = ducky.roadmaps.get(id)?.state.kind;
      const is = wanted === "approved" ? ["running", "done"] : ["refused"];
      return kind && is.includes(kind) ? "done" : undefined;
    }
    case lessons: {
      const rule = ducky.lessons
        .get(seen.lesson)
        ?.rules.find((r) => r.id === id);
      return rule?.answer === seen.answer ? "done" : undefined;
    }
  }
}

const which = z.strictObject({ task: taskRef });

export const approve = define<z.infer<typeof which>>({
  ...{ name: "approve", command: "approve", values: ["task or ID"] },
  ...{ needsCode: true, input: which },
  about: "Approves a design, a split, a plan or a rule that waits for you.",
  path: [designs, splits, roadmaps, lessons, teamLessonsPath],
  async draft(ducky, project, { task }): Promise<Draft> {
    const asked = await choiceOf(ducky, project, task, "approve");
    const { found, overview } = asked;
    switch (found.kind) {
      case "design": {
        const draft = await approveDesign(
          ...([ducky, project, found.design, overview] as const),
        );
        const { version } = draft.request as { version: string };
        return { ...draft, seen: { ...draft.seen, version } };
      }
      case "split":
        return approveSplit(project, found.split, overview);
      case "plan":
        return approvePlan(ducky, project, found.plan, overview);
      case "rule":
        return decideRule(found, "accepted");
      case "team":
        return decideTeam(ducky, found, true);
    }
  },
  happened: (ducky, record) => decided(ducky, record, "approved"),
  result: ofWork,
});

const withText = which.extend({ text: words.optional() });

export const refuse = define<z.infer<typeof withText>>({
  ...{ name: "refuse", command: "refuse", values: ["task or ID", "text"] },
  ...{ needsCode: true, input: withText },
  about:
    "Sends a design or a split back with your text, or refuses a plan or a rule.",
  path: [designs, splits, roadmaps, lessons, teamLessonsPath],
  async draft(ducky, project, { task, text }, id): Promise<Draft> {
    const asked = await choiceOf(ducky, project, task, "refuse");
    const { found, overview } = asked;
    const needed = (who: string) => {
      if (!text) throw wrong(`Write what ${who} must change, after the task.`);
      return text;
    };
    switch (found.kind) {
      case "design": {
        const { design } = found;
        if (design.state.kind !== "review")
          throw wrong("You approved this design already.");
        const now = await designNow(ducky, design, overview);
        const { designer, lines, prompts, version } = now;
        const said = needed(designer);
        return madeDraft(designs, {
          request: {
            ...{ type: "change", id: design.id, requestId: id("message") },
            ...{ version, text: said },
          },
          title: `Asks ${designer} to change this design.`,
          lines: [...lines, "Your text: " + said],
          ...{ prompts, target: "design " + design.id },
          ...{ seen: { task: design.taskId }, done: "Sent to " + designer },
        });
      }
      case "split": {
        const { split } = found;
        const said = needed("the Architect");
        return madeDraft(splits, {
          ...ofSplit(split, {
            ...{ type: "again", id: split.id, version: split.version },
            ...{ text: said },
          }),
          title: "Asks the Architect for another split of this task.",
          lines: [`Work: ${split.title}`, "Your text: " + said],
          done: "The Architect makes another split",
        });
      }
      case "plan": {
        const { plan } = found;
        const lead = leadName(project.id, overview);
        return madeDraft(roadmaps, {
          request: {
            ...{ type: "refuse", id: plan.id, version: plan.version },
            reason: text,
          },
          title: "Refuses this plan.",
          lines: [
            `Plan: ${nameOf(plan)}`,
            ...(text ? ["Your reason: " + text] : []),
            revisedBy(plan, overview)
              ? "Nothing of this version starts. The plan that you approved goes on as it is."
              : "Nothing of it starts.",
            `${lead} reads the reason the next time that it looks at the project.`,
          ],
          target: "plan " + plan.id,
          done: "Plan refused. Nothing started.",
        });
      }
      case "rule":
      case "team":
        if (text) throw wrong("This one takes no text, so give only its ID.");
        return found.kind === "rule"
          ? decideRule(found, "refused")
          : decideTeam(ducky, found, false);
    }
  },
  happened: (ducky, record) => decided(ducky, record, "refused"),
  result: ofWork,
});

const answerInput = which
  .extend({
    text: words.optional(),
    // One for each question, in their order.
    answers: words.array().min(1).max(questionLimit).optional(),
  })
  .refine((given) => !given.text || !given.answers, {
    message: "Give one text or a list of answers, not both.",
  });

const numbered = (texts: string[]) =>
  texts.map((text, i) => `${i + 1}. ${text}`).join(" ");

// The answers of the owner at the place of their questions. Those of the Chief of Staff stay
// unless the owner gives every one.
function answersTo({ asks }: Asking, given: string[]) {
  const { message, question, questions, reason } = asks;
  const own = questions.filter((q) => q.by === "you");
  if (!given.length) {
    const asked = own.length
      ? own.map((q) => `${q.question} Recommended: ${q.text}`)
      : [`${question ?? reason}${message ? ` Recommended: ${message}` : ""}`];
    throw wrong(
      `Write your answer after the task${own.length > 1 ? ", or one for each question with --stdin" : ""}. ${numbered(asked)}`,
    );
  }
  if (!questions.length || given.length === questions.length) {
    if (!questions.length && given.length > 1)
      throw wrong("This agent waits for one answer.");
    return given;
  }
  if (given.length !== own.length)
    throw wrong(
      `Give ${own.length} answers as JSON with --stdin, in this order: ${numbered(own.map((q) => q.question))}`,
    );
  let next = 0;
  return questions.map((q) => (q.by === "you" ? given[next++] : q.text));
}

export const answer = define<z.infer<typeof answerInput>>({
  ...{ name: "answer", command: "answer", values: ["task", "text"] },
  ...{ needsCode: true, input: answerInput },
  about: "Answers the agent of a task, or the questions before a split.",
  path: [workflows, splits],
  async draft(ducky, project, { task, text, answers }): Promise<Draft> {
    const work = await workOf(ducky, project, task);
    const { design, run, split } = work;
    const given = answers ?? (text ? [text] : []);
    const asking =
      (run && answerable(run)) ?? (design && answerableDesigner(design));
    const questions =
      split?.state.kind === "questions" ? split.found?.questions : undefined;
    if (asking && questions)
      throw wrong(
        `Several things of this task wait for your answer: the questions of its split (${split!.id}) and its agent (${asking.block.id}). Answer them on the page.`,
      );
    if (questions && split) {
      const { id, version } = split;
      if (given.length !== questions.length)
        throw wrong(
          `${questions.length === 1 ? "Write your answer after the task." : `Give ${questions.length} answers as JSON with --stdin.`} ${numbered(
            questions.map(
              (q) =>
                `${q.question} Choices: ${q.choices.join("; ")}. Recommended: ${q.recommend}`,
            ),
          )}`,
        );
      return madeDraft(splits, {
        ...ofSplit(split, {
          ...{ type: "answer", id, version },
          ...{ answers: given },
        }),
        title: "Sends your answers. Then the Architect splits this task.",
        lines: [
          `Work: ${work.title}`,
          ...questions.map((q, i) => `${q.question} ${given[i]}`),
        ],
        done: "Answers saved. The Architect splits the task now.",
      });
    }
    if (!asking)
      throw wrong(
        "No agent of this task waits for an answer. ducky needs lists what waits for you.",
      );
    const { asks, block } = asking;
    const all = answersTo(asking, given);
    const id = run && answerable(run) ? run.id : design!.builder.requestId;
    return madeDraft(workflows, {
      request: { type: "answer", id, block: block.id, answers: all },
      title: "Sends your answer to the agent of this task.",
      lines: [
        `Work: ${work.title}`,
        ...(asks.questions.length === all.length
          ? asks.questions.map(
              (q, i) =>
                `${q.question} ${q.by === "lead" && q.text === all[i] ? "(Chief of Staff) " : ""}${all[i]}`,
            )
          : [asks.question ?? asks.reason, "Your answer: " + all[0]]),
        "It goes to the agent in its own conversation, and gives it no other permission.",
      ],
      seen: {
        ...(work.taskId && { task: work.taskId }),
        ...{ block: block.id, events: String(block.events.length) },
      },
      ...{ target: "work " + id, done: workflowNotices.answer },
    });
  },
  async happened(ducky, record) {
    const { path, seen, target } = record;
    if (path === splits) return decided(ducky, record, "approved");
    const id = target.split(" ")[1];
    const blocks =
      ducky.workflows.run(id)?.blocks ?? ducky.designs.ofWork(id)?.blocks;
    const sent = blocks
      ?.find((b) => b.id === seen.block)
      ?.events.slice(Number(seen.events))
      .some((e) => e.kind === "sent" && e.by === "you");
    return sent ? "done" : undefined;
  },
  result: ofWork,
});
