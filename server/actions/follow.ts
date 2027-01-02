// What the owner asks of work that started: a message, a stop, or that it goes on. Each one
// sends what the button of the page would send in this state.
import { publishWords } from "../../shared/state/start-words.ts";
import { z } from "zod";
import { toolOf } from "../../services/index.ts";
import { answerable } from "../../shared/blocked.ts";
import { asksOwner, needsReview } from "../../shared/designs.ts";
import { lastCheck } from "../../shared/final.ts";
import {
  canPublish,
  publicationLabels,
  publicationState,
  publishLabel,
  publishPrompt,
} from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { words } from "../../shared/schema/checks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type ShownSplit } from "../../shared/schema/splits.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { mayUseActive } from "../../shared/start-notes.ts";
import { agentProblem } from "../../shared/state/computers.ts";
import {
  afterCheck,
  maybeRunning,
  mergesAlone,
  mergesNext,
  resumeNotes,
  resumeOf,
  startsAgain,
  stopNote,
  stopSplitNotes,
  workflowNotices,
} from "../../shared/state/follow-notes.ts";
import { asPlan } from "../../shared/state/splits.ts";
import { actionOfStep } from "../../shared/state/step-row.ts";
import { chiefName, conversationOf } from "../../shared/state/talks.ts";
import {
  canResume,
  canStop,
  finalAnswer,
} from "../../shared/workflows-runs.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { define, type Draft } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { checkOn, idIn, madeDraft, ofTask, wrong } from "./doing.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { taskRef } from "./common.ts";
import { whyOnPage } from "./why-page.ts";
import {
  launchEnd,
  ofWork,
  onlyAgent,
  questionOf,
  workOf,
  type WorkOf,
} from "./work-of.ts";

const aTask = z.strictObject({ task: taskRef });
const withText = aTask.extend({ text: words.optional() });

const about = ({ title }: Pick<WorkOf, "title">) => "Work: " + title;

function checkAgent(agent: Agent, { overview }: WorkOf) {
  const problem = agentProblem(agent, overview);
  if (problem) throw wrong(problem);
}

// What changed about the last final check since the owner looked.
const checkSeen = (run: Pick<ShownRun, "checks">) => {
  const last = lastCheck(run);
  return last && `${last.requestId} ${last.events.length}`;
};

async function checkMoved({ workflows }: Context, record: Confirmation) {
  const run = workflows.run(idIn(record));
  return run && checkSeen(run) !== record.seen.check
    ? ("done" as const)
    : undefined;
}

// The steps that a split can start again, as its card offers them.
function startsIn(split: ShownSplit, { overview, part }: WorkOf) {
  const { build, parts, propose, research, state } = split;
  const stuck = (one: { state: { kind: string } }) =>
    ["held", "stopped", "unconfirmed"].includes(one.state.kind);
  if (state.kind === "failed") {
    const step = state.during === "research" ? research : propose;
    return step ? [{ ...step, title: split.title, reason: state.reason }] : [];
  }
  const of = (one: ShownSplit["build"], title: string) => ({
    ...{ ...one, title },
    reason: "reason" in one.state ? one.state.reason : undefined,
  });
  if (state.kind === "whole")
    return stuck(build) ? [of(build, split.title)] : [];
  const plan = asPlan(split);
  return state.kind === "running"
    ? parts
        .filter((p) => !part || p.key === part.part.key)
        .filter(stuck)
        .filter((p) => {
          const step = plan.steps.find((s) => s.key === p.key);
          const action =
            step && actionOfStep(step, plan, overview, overview.prs);
          return action?.kind === "retry" || action?.kind === "lost";
        })
        .map((p) => of(p, p.title))
    : [];
}

export const stop = define<z.infer<typeof aTask>>({
  ...{ name: "stop", command: "stop", values: ["task"], needsCode: true },
  about: "Stops the work of a task, or one agent.",
  path: ["/api/workflows", "/api/designs", "/api/splits", "/api/action"],
  input: aTask,
  async draft(ducky, project, { task }) {
    const work = await workOf(ducky, project, task);
    const { design, overview, run, split } = work;
    if (design) {
      const { id } = design;
      const next =
        overview.bots?.find((b) => b.id === design.builder.botId)?.name ??
        "the builder";
      // The one that builds it already worked, and asked for a new version.
      const back =
        design.returns?.length &&
        overview.assignments?.some(
          (a) => a.requestId === design.builder.requestId,
        );
      return madeDraft("/api/designs", {
        request: { type: "stop", id },
        title: "Stops the design of this task.",
        lines: [
          about(work),
          back
            ? `If you stop, you answer ${next} yourself.`
            : `If you stop, ${next} does not start.`,
        ],
        ...{ target: "design " + id, done: "Design stopped" },
        seen: ofTask(work),
      });
    }
    if (split) {
      const { id, version } = split;
      return madeDraft("/api/splits", {
        request: { type: "stop", id, version },
        title: "Stops the split of this task.",
        lines: [about(work), ...stopSplitNotes(split, overview)],
        ...{
          target: "split " + id,
          done: "Split stopped. Nothing new starts.",
        },
        seen: ofTask(work),
      });
    }
    if (run && canStop(run))
      return madeDraft("/api/workflows", {
        request: { type: "stop", id: run.id },
        title: "Stops the workflow of this task.",
        lines: [about(work), stopNote(run)],
        ...{ target: "run " + run.id, done: workflowNotices.stop },
        seen: ofTask(work),
      });
    const agent = onlyAgent(
      work.agents.filter((a) => a.status === "running" && a.canStop),
      "stop",
    );
    if (!agent) throw wrong("Nothing that works on this can be stopped now.");
    checkAgent(agent, work);
    return madeDraft("/api/action", {
      request: { type: "stop", id: agent.id },
      title: "Stops this agent.",
      lines: [
        `Agent: ${agent.title} · ${orchestratorNames[agent.orchestrator]}`,
      ],
      ...{ target: "agent " + agent.id, done: "Stop requested" },
      seen: ofTask(work),
    });
  },
  async happened({ designs, splits, workflows }, record) {
    const id = idIn(record);
    const isOver = {
      "/api/workflows": () => !!workflows.run(id)?.dismissed,
      "/api/designs": () => designs.get(id)?.end?.kind === "stopped",
      "/api/splits": () =>
        ["ending", "over"].includes(splits.get(id)?.state.kind ?? ""),
    }[record.path];
    return isOver?.() ? "done" : undefined;
  },
  result: ofWork,
});

export const resume = define<z.infer<typeof aTask>>({
  ...{ name: "resume", command: "resume", values: ["task"], needsCode: true },
  about: "Continues a workflow that stopped.",
  path: "/api/workflows",
  input: aTask,
  async draft(ducky, project, { task }) {
    const work = await workOf(ducky, project, task);
    const { overview, run } = work;
    if (!run || !canResume(run))
      throw wrong("This task has no workflow that stopped and can go on.");
    checkOn(run.projectId, work.overview);
    const { state, unsure = [] } = run;
    const { back, checks, restored } = resumeNotes(run, overview);
    return madeDraft("/api/workflows", {
      request: resumeOf(run),
      title: "Continues the workflow of this task from where it stopped.",
      lines: [
        about(work),
        ...(state.kind === "stopped" ? ["It stopped: " + state.reason] : []),
        ...(unsure.length ? [back] : []),
      ],
      warnings: unsure.length
        ? [
            `${restored} ${unsure.map((id) => stepNames[id]).join(", ")}.`,
            ...checks,
          ]
        : [],
      seen: {
        ...ofTask(work),
        at: (state.kind === "stopped" && state.at) || "",
      },
      ...{ target: "run " + run.id, done: workflowNotices.resume },
    });
  },
  async happened({ workflows }, record) {
    const run = workflows.run(idIn(record));
    return run &&
      !(run.state.kind === "stopped" && (run.state.at ?? "") === record.seen.at)
      ? "done"
      : undefined;
  },
  result: ofWork,
});

export const retry = define<z.infer<typeof aTask>>({
  ...{ name: "retry", command: "retry", values: ["task"], needsCode: true },
  about: "Sends the findings again, or starts a sub task again.",
  path: ["/api/workflows", "/api/splits"],
  input: aTask,
  async draft(ducky, project, { task }) {
    const work = await workOf(ducky, project, task);
    const { part, run } = work;
    const send = run?.local?.unanswered && run.local.sends.at(-1);
    if (run && send)
      return madeDraft("/api/workflows", {
        request: { type: "resend", id: run.id, send },
        title: "Sends the findings without an answer again.",
        lines: [about(work)],
        ...{ seen: { ...ofTask(work), send }, target: "run " + run.id },
        done: workflowNotices.resend,
      });
    const split = work.split ?? part?.split;
    const starts = split ? startsIn(split, work) : [];
    if (!split || !starts.length)
      throw wrong("Nothing of this task waits to be tried again.");
    if (starts.length > 1)
      throw wrong(
        `Several sub tasks can start again. Give one in place of the task: ${starts
          .map((s) => `${s.title}${"taskId" in s ? ` (${s.taskId})` : ""}`)
          .join(", ")}.`,
      );
    checkOn(split.projectId, work.overview);
    const [{ launchId, reason, state, title }] = starts;
    return madeDraft("/api/splits", {
      request: { type: "retry", id: split.id, launchId },
      title: `Tries “${title}” again.`,
      lines: [
        about(work),
        ...(reason ? [reason] : []),
        startsAgain(state.kind === "held"),
      ],
      warnings: state.kind === "unconfirmed" ? [maybeRunning()] : [],
      ...{
        seen: { ...ofTask(work), launch: launchId },
        target: "split " + split.id,
      },
      done: "Ducky starts it again",
    });
  },
  async happened({ splits, workflows }, record) {
    const id = idIn(record);
    const { launch, send } = record.seen;
    if (send)
      return workflows.run(id)?.local?.sends?.at(-1)?.requestId === send
        ? undefined
        : "done";
    const split = splits.get(id);
    if (!split) return;
    const { build, parts, propose, research } = split;
    // A new try has a new launch.
    return [build, propose, research, ...parts].some(
      (s) => s?.launch.requestId === launch,
    )
      ? undefined
      : "done";
  },
  result: ofWork,
});

export const check = define<z.infer<typeof withText>>({
  ...{ name: "check", command: "check", needsCode: true },
  values: ["task", "text"],
  about: "Asks for a new final check.",
  path: "/api/workflows",
  input: withText,
  async draft(ducky, project, { task, text }) {
    const work = await workOf(ducky, project, task);
    const { overview, run } = work;
    const last = run && finalAnswer(run) && lastCheck(run);
    if (!run || !last)
      throw wrong("This task has no answer of a final check to check again.");
    checkOn(run.projectId, work.overview);
    const page = await whyNotNow(ducky, project, work, run);
    if (page) return page;
    return madeDraft("/api/workflows", {
      request: { type: "recheck", id: run.id, check: last.requestId, text },
      title: "Asks for a new final check of this task.",
      lines: [
        ...[about(work), ...(text ? ["Your text: " + text] : [])],
        ...[afterCheck, ...(mergesNextIn(run, overview) ? [mergesNext] : [])],
      ],
      ...{
        seen: { ...ofTask(work), check: checkSeen(run)! },
        target: "run " + run.id,
      },
      done: workflowNotices.recheck,
    });
  },
  happened: checkMoved,
  result: ofWork,
});

// Ducky can merge because of what the command sends, without another look of the owner.
const whyNotNow = async (
  ducky: Context,
  project: DuckyProject,
  { overview }: WorkOf,
  run: ShownRun,
) =>
  mergesNextIn(run, overview)
    ? whyOnPage(ducky, project, overview, {
        taskIds: run.taskId ? [run.taskId] : [],
        pulls: run.pull ? [run.pull.url] : [],
      })
    : undefined;

const mergesNextIn = (run: ShownRun, overview: WorkOf["overview"]) =>
  !run.local?.stays && mergesAlone(run, overview);

// The second opinion that the designer did not get yet.
async function opinionOf(
  ducky: Context,
  work: WorkOf,
  requestId: string,
): Promise<Draft | undefined> {
  const { design, overview } = work;
  const { opinion } = design ?? {};
  if (!design || opinion?.state?.kind !== "ready" || opinion.sentAt) return;
  const read = (await ducky.designEngine.read(design.id)).opinion;
  if (!read) return;
  if (read.unsendable) throw wrong(read.unsendable);
  const { message, version } = read;
  const designer =
    overview.bots?.find((b) => b.id === design.designer?.botId)?.name ??
    "The designer";
  return madeDraft("/api/designs", {
    request: { type: "send", id: design.id, requestId, version, message },
    title: `Sends the second opinion to ${designer}.`,
    lines: [
      about(work),
      `${designer} receives this message, and can change the design.`,
    ],
    prompts: [{ name: "Message", text: message }],
    ...{ target: "design " + design.id, done: "Sent to " + designer },
    seen: ofTask(work),
  });
}

// The request to an agent to send its work to the code service.
function publishing(work: WorkOf, requestId: string): Draft | undefined {
  const { agents, overview } = work;
  const agent = onlyAgent(agents.filter(canPublish), "message");
  if (!agent) return;
  const unsent = agent.unsent!;
  if (unsent.blocked) throw wrong(unsent.blocked);
  const last = publicationState(agent, overview.publications);
  if (last)
    throw wrong(
      `${publicationLabels[last]}. Check the agent in ${orchestratorNames[agent.orchestrator]} before you send again.`,
    );
  checkAgent(agent, work);
  const { branch, draft, files, prNumber } = unsent;
  const prompt = publishPrompt(unsent, draft);
  const mayDiffer = toolOf(agent.orchestrator).activeAccount && !agent.account;
  return madeDraft("/api/publish", {
    request: {
      ...{ requestId, agentId: agent.id, updatedAt: agent.updatedAt },
      ...{ draft, prompt },
    },
    title: `Asks the agent to send its work: ${publishLabel(unsent)}.`,
    lines: [
      `Agent: ${agent.title} · ${orchestratorNames[agent.orchestrator]}`,
      `Branch: ${branch} · ${files === 1 ? "1 changed file" : files + " changed files"}`,
      ...(prNumber ? [] : [draft ? "As a draft." : "Ready for review."]),
      publishWords.asks,
      ...(mayDiffer ? [mayUseActive(agent.orchestrator)] : []),
    ],
    prompts: [{ name: "Message", text: prompt }],
    ...{ target: "agent " + agent.id, done: "Request sent" },
    seen: ofTask(work),
  });
}

// The conversation with the Chief of Staff about this task.
export function talking(work: WorkOf, id: string): Draft | undefined {
  const talk = work.subject && conversationOf(work.subject);
  if (!talk?.start) return;
  checkOn(talk.projectId, work.overview);
  const { replaces, work: of } = talk.start;
  return madeDraft("/api/talks", {
    request: { work: of, id, replaces },
    title: `Starts ${replaces ? "another" : "a"} conversation with the ${chiefName} about this task.`,
    lines: [about(work), "It uses a part of your subscription."],
    ...{ target: "talk " + of, done: "The conversation starts" },
    seen: ofTask(work),
  });
}

export const message = define<z.infer<typeof withText>>({
  ...{ name: "message", command: "message", needsCode: true },
  values: ["task", "text"],
  about:
    "Sends your text to the author after the final check, or else what the page offers.",
  path: ["/api/workflows", "/api/publish", "/api/designs", "/api/talks"],
  input: withText,
  async draft(ducky, project, { task, text }, id) {
    const work = await workOf(ducky, project, task);
    const { design, overview, run } = work;
    if (text) {
      const last = run && finalAnswer(run) && lastCheck(run);
      if (!run || !last)
        throw wrong(
          (run && answerable(run)) || (design && asksOwner(design))
            ? "Its agent has a question. Use ducky answer."
            : design && needsReview(design)
              ? "Its design waits for you. Use ducky refuse to send your text to who writes it."
              : "No agent of this task can get a text from Ducky now. Without a text, this command sends what the page offers.",
        );
      const page = await whyNotNow(ducky, project, work, run);
      if (page) return page;
      return madeDraft("/api/workflows", {
        request: { type: "reply", id: run.id, check: last.requestId, text },
        title: "Sends your text to the author of this work.",
        lines: [
          ...[about(work), "Your text: " + text, afterCheck],
          ...(mergesNextIn(run, overview) ? [mergesNext] : []),
        ],
        ...{
          seen: { ...ofTask(work), check: checkSeen(run)! },
          target: "run " + run.id,
        },
        done: workflowNotices.reply,
      });
    }
    // The page puts the answer first too. ducky do talk still starts a conversation.
    const question = questionOf(run);
    if (question) throw wrong(question);
    const draft =
      (await opinionOf(ducky, work, id("message"))) ??
      publishing(work, id("message")) ??
      talking(work, id("message"));
    if (!draft)
      throw wrong(
        "The page offers no message for this task now. After a final check, give your text.",
      );
    return draft;
  },
  async happened(ducky, record) {
    const { projects } = ducky;
    const { ids, path } = record;
    if (path === "/api/workflows") return checkMoved(ducky, record);
    if (path === "/api/publish") {
      const sent = projects
        .publications()
        .find((p) => p.requestId === ids.message);
      return sent?.status === "started" ? "done" : undefined;
    }
    return launchEnd(projects.assignment(ids.message));
  },
  result: ofWork,
});
