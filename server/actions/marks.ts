// What the owner says about work that goes on or ended: its workflow, its result, and the marks
// that only change what the page shows.
import { z } from "zod";
import { codeOf } from "../../services/index.ts";
import { workId } from "../../services/none/index.ts";
import { choicesFor, describeCompletion } from "../../shared/completions.ts";
import { lastCheck, toTryOf } from "../../shared/final.ts";
import { healthOf } from "../../shared/health.ts";
import { isHeld, toReadIn } from "../../shared/improvements.ts";
import { unpushedText } from "../../shared/progress.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { words } from "../../shared/schema/checks.ts";
import { type ShowRequest } from "../../shared/schema/cleared.ts";
import {
  type CompletionRequest,
  type ShownCompletion,
} from "../../shared/schema/completions.ts";
import { type RerunRequest } from "../../shared/schema/health.ts";
import { type LocalFinding } from "../../shared/schema/local.ts";
import { type FinishedRequest } from "../../shared/schema/progress.ts";
import { type quietRequest } from "../../shared/schema/pulls.ts";
import { type SeenRequest } from "../../shared/schema/refusals.ts";
import { type StarRequest } from "../../shared/schema/stars.ts";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { type WorktreeKeeping } from "../../shared/schema/worktrees.ts";
import { writtenRequest } from "../../shared/schema/written.ts";
import {
  completionNotices,
  workflowNotices,
} from "../../shared/state/follow-notes.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { canReview, needsLook } from "../../shared/workflows-runs.ts";
import { type Context } from "../context.ts";
import { startFacts } from "../start-facts.ts";
import { named, taskRef } from "./common.ts";
import {
  botName,
  byTask,
  checkOn,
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
import { ofWork, workOf } from "./work-of.ts";

const ofRuns = doing<WorkflowRequest>("/api/workflows");
const ofResults = doing<CompletionRequest>("/api/completions");

// The workflow of a task, with what each of its rows says about it.
export async function runOf(ducky: Context, { project }: Place, task: string) {
  const { overview, run, taskId } = await workOf(ducky, project, task);
  if (!run) throw wrong("This task has no workflow.");
  return {
    ...{ overview, run },
    about: {
      seen: (taskId ? { task: taskId } : {}) as Record<string, string>,
      target: "run " + run.id,
    },
  };
}

export const workLine = ({ title }: { title: string }) => "Work: " + title;

// A place in the code, without a word of the finding.
const placeIn = ({ file, line }: Pick<LocalFinding, "file" | "line">) =>
  file ? file + (line ? ":" + line : "") : "a place that Ducky forgot";

const secretsOf = (ducky: Context, { id }: Pick<ShownRun, "id">) =>
  ducky.local.findings(id).filter((f) => f.secret && !f.replacedAt);

const runRows = [
  ofRuns({
    name: "review",
    about: "Starts a reviewer that was skipped.",
    input: { task: taskRef, bot: text.min(1).max(200).optional() },
    async make({ ducky, input, ...place }) {
      const { about, overview, run } = await runOf(ducky, place, input.task);
      const skipped = canReview(run)
        ? run.steps.flatMap(({ by, reason, requestId }) =>
            reason && requestId
              ? [
                  {
                    ...{ id: by ?? requestId, reason, requestId },
                    name: botName(overview, by, "Reviewer"),
                  },
                ]
              : [],
          )
        : [];
      if (!skipped.length) throw wrong("No reviewer of this task was skipped.");
      checkOn(run.projectId, overview);
      if (!input.bot && skipped.length > 1)
        throw wrong(
          `Say which one, after the task: ${skipped.map((s) => s.name).join(", ")}.`,
        );
      const { name, reason, requestId } = input.bot
        ? named(skipped, input.bot, "skipped reviewer")
        : skipped[0];
      return {
        request: { type: "review", id: run.id, requestId },
        title: `Starts ${name} anyway.`,
        lines: [workLine(run), "Skipped: " + reason],
        ...about,
        seen: { ...about.seen, reviewer: requestId },
        done: workflowNotices.review,
      };
    },
    happened: async ({ workflows }, record) => {
      const run = workflows.run(idIn(record));
      return doneIf(run && !run.skipped?.reasons[record.seen.reviewer]);
    },
    result: ofWork,
  }),
  ofRuns({
    name: "improve",
    about:
      "Sends improvements to the author. Without IDs of findings, all that wait.",
    input: { task: taskRef, findings: z.array(text).min(1).max(50).optional() },
    values: ["task"],
    async make({ ducky, input, ...place }) {
      const { about, overview, run } = await runOf(ducky, place, input.task);
      const waiting = run.local
        ? ducky.local.findings(run.id).filter(isHeld)
        : toReadIn(run).map((id) => ({ id, file: undefined, line: undefined }));
      const findings = input.findings
        ? waiting.filter((f) => input.findings!.includes(f.id))
        : waiting;
      if (!waiting.length)
        throw wrong("No improvement of this task waits for you.");
      if (findings.length !== (input.findings ?? findings).length)
        throw wrong(
          `Give the IDs of improvements that wait: ${waiting.map((f) => f.id).join(", ")}.`,
        );
      checkOn(run.projectId, overview);
      const size = findings.length;
      return {
        request: {
          ...{ type: "improve", id: run.id },
          findings: findings.map((f) => f.id),
        },
        title: `Asks the author to correct ${size === 1 ? "1 improvement" : `${size} improvements`}.`,
        lines: [
          workLine(run),
          ...findings.map((f) => (run.local ? placeIn(f) : f.id)),
        ],
        ...{ ...about, done: workflowNotices.improve },
      };
    },
    happened: async ({ workflows }, record) =>
      (workflows.run(idIn(record))?.improved ?? []).some(
        ({ at }) => at >= record.takenAt!,
      )
        ? "done"
        : undefined,
    result: ofWork,
  }),
  ofRuns({
    name: "anyway",
    about: "Lets the workflow of a task go on without what it waits for.",
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const { about, run } = await runOf(ducky, place, input.task);
      const { id, local, pull, state, steps } = run;
      const head = state.kind === "waiting" ? state.head : undefined;
      if (head)
        return {
          request: { type: "anyway", id, head },
          title: "Goes on with this pull request.",
          lines: [
            workLine(run),
            "Its last commit: " + head,
            "Choose this only if the pull request has all the work, as after a rebase or a squash.",
          ],
          ...{ ...about, done: "The workflow goes on with this pull request" },
        };
      if (!local?.unanswered)
        throw wrong("The workflow of this task does not wait for that.");
      if (local.secrets)
        throw wrong(
          `Replace the secret first. The history of the ${local.stays ? "branch" : "pull request"} would show it.`,
        );
      const goesOn = !!pull || !!local.stays;
      const byYou = steps.some((s) => s.id === "open" && s.by === "you");
      return {
        request: { type: "anyway", id, send: local.sends.at(-1) },
        title: goesOn
          ? "Goes on without the missing answers."
          : "Opens the pull request without the missing answers.",
        lines: [
          workLine(run),
          goesOn
            ? "The findings without an answer stay in Review comments."
            : byYou
              ? "You then choose Open PR on its agent."
              : "Ducky then asks its agent to push the work and to open the pull request.",
        ],
        ...{ ...about, done: workflowNotices.anyway },
      };
    },
    happened: async ({ workflows }, record) => {
      const at = workflows.run(idIn(record))?.local?.anyway;
      return at && at >= record.takenAt! ? "done" : undefined;
    },
    result: ofWork,
  }),
  // It tries nothing. The owner says something, and the code confirms it.
  ofRuns({
    name: "tried",
    about: "Says that you tried what only you can check, or do not need it.",
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const { about, run } = await runOf(ducky, place, input.task);
      const toTry = toTryOf(run);
      const check = lastCheck(run)?.requestId;
      if (!toTry || !check)
        throw wrong("This task has nothing that only you can check.");
      return {
        request: { type: "tried", id: run.id, check },
        title:
          "You say that you tried what only you can check, or that you do not need it.",
        lines: [workLine(run), "To try yourself: " + toTry],
        ...{ ...about, done: workflowNotices.tried },
      };
    },
    happened: async ({ workflows }, record) => {
      const run = workflows.run(idIn(record));
      return run && lastCheck(run)?.tried ? "done" : undefined;
    },
    result: ofWork,
  }),
  ofRuns({
    name: "secret-replaced",
    about: "Says that you replaced the secret that a finding is about.",
    input: { task: taskRef, finding: text.min(1).max(200).optional() },
    async make({ ducky, input, ...place }) {
      const { about, run } = await runOf(ducky, place, input.task);
      const finding = oneOf(secretsOf(ducky, run), input.finding, {
        ...{ nameOf: placeIn, what: "finding about a secret" },
        none: "This task has no secret to replace.",
      });
      return {
        request: { type: "replaced", id: run.id, finding: finding.id },
        title:
          "You say that you replaced the secret that this finding is about.",
        lines: [workLine(run), "Place: " + placeIn(finding)],
        warnings: [
          "The work can then go on and open its pull request, and the history shows the old secret.",
        ],
        ...about,
        seen: { ...about.seen, finding: finding.id },
        done: workflowNotices.replaced,
      };
    },
    happened: async ({ local }, record) =>
      local
        .findings(idIn(record))
        .some((f) => f.id === record.seen.finding && f.replacedAt)
        ? "done"
        : undefined,
    result: ofWork,
  }),
  ofRuns({
    name: "work-dismiss",
    about: "Takes a workflow that ended out of what needs you.",
    needsCode: false,
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const { about, run } = await runOf(ducky, place, input.task);
      if (!needsLook(run)) throw wrong("This workflow does not wait for you.");
      return {
        request: { type: "dismiss", id: run.id },
        title: "Takes this workflow out of what needs you.",
        ...{ ...about, done: workflowNotices.dismiss },
      };
    },
    result: ofWork,
  }),
];

export const resultIn = ({ overview, project }: Place, task: string) =>
  byTask(ofProject(overview.completions, project), task, "result");

export const aboutResult = (value: ShownCompletion) => ({
  seen: {
    ...(value.taskId && { task: value.taskId }),
    last: String(value.events.length),
  },
  target: "result " + value.id,
});

export const lastAt = ({ events }: ShownCompletion) => events.at(-1)!.at;

const resultRow = (
  type: "leave" | "resume" | "stop",
  {
    about,
    needsCode,
    no,
    title,
  }: { about: string; needsCode: boolean; no: string; title: string },
) =>
  ofResults({
    ...{ name: "completion-" + type, about, needsCode },
    input: { task: taskRef },
    make({ input, ...place }) {
      const value = resultIn(place, input.task);
      if (!choicesFor(value)[type]) throw wrong(no);
      const { label, reason } = describeCompletion(value);
      return {
        request: { type, id: value.id, at: lastAt(value) },
        title,
        lines: [workLine(value), `Now: ${label}${reason ? ". " + reason : ""}`],
        ...{ ...aboutResult(value), done: completionNotices[type] },
      };
    },
    happened: resultMoved,
    result: ofWork,
  });

export async function resultMoved(
  { completions }: Context,
  record: Parameters<typeof idIn>[0] & { seen: Record<string, string> },
) {
  const value = completions.get(idIn(record));
  return value && String(value.events.length) !== record.seen.last
    ? ("done" as const)
    : undefined;
}

const resultRows = [
  ofResults({
    name: "completion-send",
    about: "Answers the agent of a task that wants to end.",
    input: { task: taskRef, text: words },
    make({ input, ...place }) {
      const value = resultIn(place, input.task);
      if (!choicesFor(value).send)
        throw wrong("The result of this task does not wait for an answer.");
      checkOn(place.project.id, place.overview);
      const { reason } = describeCompletion(value);
      return {
        request: {
          ...{ type: "send", id: value.id, at: lastAt(value) },
          text: input.text,
        },
        title: "Sends your text to the agent of this task.",
        lines: [
          workLine(value),
          ...(reason ? [reason] : []),
          "Your text: " + input.text,
        ],
        ...{ ...aboutResult(value), done: completionNotices.send },
      };
    },
    happened: resultMoved,
    result: ofWork,
  }),
  resultRow("stop", {
    about: "Stops the check of the result of a task.",
    ...{ needsCode: true, title: "Stops the check of this result." },
    no: "Nothing checks the result of this task now.",
  }),
  resultRow("resume", {
    about: "Goes on with the result of a task.",
    ...{ needsCode: true, title: "Goes on with this result." },
    no: "The result of this task did not stop.",
  }),
  resultRow("leave", {
    about: "Leaves the task of an evaluated idea open.",
    ...{ needsCode: false, title: "Leaves this task open." },
    no: "This task has no evaluation that you can leave.",
  }),
];

const agentIn = async (ducky: Context, place: Place, wanted: string) => {
  const reads = startFacts(ducky);
  const { agents } = await reads.project(place.project.id, place.overview);
  const agent = agents.find((a) => a.id === wanted);
  if (agent) return agent;
  throw wrong("This project has no agent with this ID.");
};

const agentTarget = (id: string) => "agent " + id;

const markRows = [
  doing<RerunRequest>("/api/health/rerun")({
    name: "rerun",
    about: "Runs the checks of the default branch again, on its last commit.",
    input: {},
    make({ overview, project }) {
      const found = healthOf(project.repository, overview);
      if (found?.state.kind !== "untested" || !found.state.rerun)
        throw wrong("The checks of the default branch cannot run again now.");
      return {
        request: { projectId: project.id, commit: found.commit },
        title: "Runs the checks of the default branch again.",
        lines: [
          `Project: ${project.name}, ${found.branch} at ${found.commit.slice(0, 7)}`,
          `Ducky then writes to ${codeOf(project.repository).name}: it asks to run the checks of this commit again, with your account. It changes no code.`,
        ],
        seen: { commit: found.commit },
        target: "health " + project.id,
        done: "The checks run again",
      };
    },
    // Its service says what the checks of this commit do now.
    async happened(ducky, { projectId, seen }) {
      const project = ducky.projects.list().find((p) => p.id === projectId);
      const now = healthOf(
        project?.repository,
        await startFacts(ducky).overview(),
      );
      return doneIf(
        now?.commit === seen.commit && now.state.kind !== "untested",
      );
    },
  }),
  doing<StarRequest>("/api/stars")({
    name: "star",
    about: "Puts the project first in the list, or not any more.",
    needsCode: false,
    input: { on: onOff.default(true) },
    make: ({ input: { on }, project }) => ({
      request: { projectId: project.id, starred: on },
      title: on ? "Stars this project." : "Removes the star.",
      target: "star " + project.id,
      done: on ? "Project starred" : "Star removed",
    }),
  }),
  doing<z.infer<typeof quietRequest>>("/api/quiet")({
    name: "quiet",
    about:
      "Takes a pull request out of what needs you, until something happens there.",
    needsCode: false,
    input: { pull: count },
    async make({ ducky, input, ...place }) {
      const reads = startFacts(ducky);
      const { prs } = await reads.project(place.project.id, place.overview);
      const pull = prs.find((p) => p.number === input.pull);
      if (!pull?.updatedAt)
        throw wrong(`#${input.pull} is not an open pull request here.`);
      return {
        request: { url: pull.url, updatedAt: pull.updatedAt },
        title: `Takes #${pull.number} out of what needs you.`,
        target: "pull " + pull.url,
        done: `#${pull.number} is quiet until something happens there`,
      };
    },
  }),
  doing<ShowRequest>("/api/show-again")({
    name: "show-again",
    about: "Shows an agent again that newer work took the place of.",
    needsCode: false,
    input: { agent: resourceId },
    async make({ ducky, input, ...place }) {
      const { id } = await agentIn(ducky, place, input.agent);
      return {
        request: { agentId: id },
        title: "Shows this agent again.",
        ...{ target: agentTarget(id), done: "The agent shows again" },
      };
    },
  }),
  doing<FinishedRequest>("/api/finished")({
    name: "finished",
    about: "Says that the work of an agent is finished, or not.",
    needsCode: false,
    input: { agent: resourceId, on: onOff.default(true) },
    async make({ ducky, input, ...place }) {
      const agent = await agentIn(ducky, place, input.agent);
      const { id, unpushed, updatedAt } = agent;
      const left = unpushed
        ? ` Its worktree still has ${unpushedText(unpushed)}.`
        : "";
      return {
        request: { agentId: id, updatedAt, finished: input.on },
        title: "Marks this agent.",
        target: agentTarget(id),
        done: input.on
          ? "Marked as finished." + left
          : "Not marked as finished any more",
      };
    },
  }),
  doing<SeenRequest>("/api/refusals/seen")({
    name: "seen",
    about: "Says that you saw the commands that Ducky refused to an agent.",
    needsCode: false,
    input: { agent: resourceId },
    make({ input, overview, project }) {
      const refused = ofProject(overview.refusals, project);
      if (!refused.some((r) => r.agentId === input.agent))
        throw wrong("Ducky refused no command of this agent that you missed.");
      return {
        request: { agentId: input.agent },
        title: "Marks these refusals as seen.",
        ...{ target: agentTarget(input.agent), done: "Marked as seen" },
      };
    },
  }),
  doing<WorktreeKeeping>("/api/worktrees/keep")({
    name: "keep",
    about: "Keeps a worktree, or does not any more.",
    needsCode: false,
    input: { worktree: resourceId, on: onOff.default(true) },
    async make({ ducky, input, project }) {
      const { worktrees } = await ducky.worktreeCheck.read();
      const own = worktrees.filter((w) =>
        w.sourceIds.includes(project.sourceId),
      );
      // Its folder, or its branch.
      const found =
        own.find((w) => w.id === input.worktree) ??
        own.find((w) => w.branch === input.worktree);
      if (!found)
        throw wrong("This project has no worktree with this folder or branch.");
      return {
        request: { id: found.id, kept: input.on },
        title: "Marks this worktree.",
        target: "worktree " + found.id,
        done: input.on
          ? `Kept: ${found.title}. Ducky does not remove it`
          : `Ducky can remove ${found.title} again`,
      };
    },
  }),
  doing<{ id: string }>("/api/worktrees/dismiss")({
    name: "dismiss-worktree",
    about: "Takes the result of the last removal of worktrees off the page.",
    needsCode: false,
    input: {},
    make({ ducky }) {
      const last = ducky.worktreeRemover.last();
      if (!last) throw wrong("There is no result of a removal.");
      return {
        request: { id: last.id },
        title: "Takes this result off the page.",
        ...{ target: "removal " + last.id, done: "Result removed" },
      };
    },
  }),
  doing<z.infer<typeof writtenRequest>>("/api/written")({
    name: "written",
    about: "Saves a piece of work or an idea without starting an agent.",
    needsCode: false,
    input: {
      ...writtenRequest.pick({ title: true, text: true }).shape,
      idea: writtenRequest.shape.idea,
    },
    values: ["title", "text"],
    make({ id, input, overview, project }) {
      const off = projectProblem(project, overview);
      if (off) throw wrong(off);
      const task = workId(id("work"));
      return {
        request: { ...input, id: task, projectId: project.id },
        title: `Saves ${quoted(input.title)}.`,
        ...{ seen: { task }, target: "written " + task, done: "Saved" },
      };
    },
    result: ofWork,
  }),
];

export const markActions = [...runRows, ...resultRows, ...markRows];
