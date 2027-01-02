// The end of work: its merge, its task and its worktrees. A bot can have read a text of somebody
// outside of the project and then called the command, so such work gives the page instead.
import { z } from "zod";
import { tasksOf } from "../../services/index.ts";
import { canCheckAgain, answerable } from "../../shared/blocked.ts";
import { choicesFor, describeCompletion } from "../../shared/completions.ts";
import {
  numberOf,
  prAgents,
  pullTaskIds,
  repositoryOf,
} from "../../shared/links.ts";
import { projectHash } from "../../shared/page-address.ts";
import { mergeRequest } from "../../shared/schema/merges.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type ShownTaskEnd,
  type TaskEndRequest,
} from "../../shared/schema/task-ends.ts";
import { type WorkflowRequest } from "../../shared/schema/workflows.ts";
import {
  isRemoving,
  worktreeRemoval,
  type Worktree,
} from "../../shared/schema/worktrees.ts";
import { type writtenDone } from "../../shared/schema/written.ts";
import {
  completionNotices,
  workflowNotices,
} from "../../shared/state/follow-notes.ts";
import { unresolvedLabel } from "../../shared/state/labels.ts";
import {
  branchNote,
  mergeOverlaps,
  methodNames,
  olderProof,
  pausedStarts,
  redNote,
  staysOpen,
  stillAtWork,
} from "../../shared/state/merging.ts";
import { nameOfPlan, plansAfter } from "../../shared/state/planned.ts";
import { proofResult } from "../../shared/state/stage-line-proof.ts";
import {
  describeEnd,
  markNote,
  mayMark,
} from "../../shared/state/task-ends.ts";
import { prEntry } from "../../shared/state/work.ts";
import {
  lossNotes,
  plural,
  readyWorktrees,
  reasonOf,
} from "../../shared/state/worktrees.ts";
import { isWritten } from "../../shared/tasks.ts";
import { define, type OnPage } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { askWhyPage, mergeFor, offerFor } from "../merge.ts";
import { startFacts } from "../start-facts.ts";
import { pullsOfWork } from "../work-pulls.ts";
import { taskRef, taskTitle } from "./common.ts";
import {
  byTask,
  checkOn,
  doing,
  idIn,
  madeDraft,
  ofProject,
  wrong,
} from "./doing.ts";
import { aboutResult, lastAt, resultMoved, runOf, workLine } from "./marks.ts";
import { ofWork, workOf } from "./work-of.ts";

// Why only a click can end this work, whatever the owner confirmed before.
async function whyOnPage(
  ducky: Context,
  project: DuckyProject,
  overview: Snapshot,
  taskId: string,
): Promise<OnPage | undefined> {
  const pulls = await startFacts(ducky)
    .project(project.id, overview)
    .then((view) =>
      pullsOfWork(ducky, project, taskId, {
        agents: [...view.agents, ...overview.agents],
        prs: [...view.prs, ...overview.prs],
        tasks: view.tasks,
      }),
    )
    .catch(() => undefined);
  if (!pulls)
    return {
      page: projectHash(project.id, { taskId }),
      says: "Ducky could not read every pull request of this work, so only a click on the page can do this.",
    };
  return askWhyPage(ducky.services, {
    ...{ projectId: project.id, taskIds: [taskId], pulls },
  });
}

const mergeInput = z.strictObject({
  task: taskRef.optional(),
  pull: z.number().int().positive().optional(),
});

// The pull request that the owner named, with what the page knows around it.
async function pullAsked(
  ducky: Context,
  project: DuckyProject,
  { pull, task }: z.infer<typeof mergeInput>,
) {
  if ((task === undefined) === (pull === undefined))
    throw wrong("Give one task, or a pull request with --pull.");
  const reads = startFacts(ducky);
  if (task === undefined) {
    const overview = await reads.overview();
    const view = await reads.project(project.id, overview);
    const { prs, problem } = await reads.pulls(project.id);
    const pr = prs.find((p) => p.number === pull);
    if (pr) return { overview, pr, taskId: undefined, view };
    throw wrong(problem ?? `There is no open pull request #${pull} here.`);
  }
  const { overview, subject, taskId } = await workOf(ducky, project, task);
  const [pr, ...more] = subject?.prs ?? [];
  if (!pr) throw wrong("This task has no open pull request.");
  if (more.length)
    throw wrong(
      `This task has several pull requests, so give one with --pull: ${[pr, ...more].map((p) => p.number).join(", ")}.`,
    );
  return {
    ...{ overview, pr, taskId },
    view: await reads.project(project.id, overview),
  };
}

// What the page shows about it beside the answer of the code service.
function aroundMerge(
  pr: PR,
  completes: string[],
  overview: Snapshot,
  view: Snapshot,
) {
  const overlaps = mergeOverlaps(pr, overview, view);
  const agents = (prAgents(overview).get(pr.url) ?? []).filter((a) =>
    ["running", "waiting"].includes(a.status),
  );
  const plans = plansAfter(prEntry(pr), overview, completes);
  return {
    lines: [
      ...(staysOpen(pr) ? [staysOpen(pr)!] : []),
      ...plans.map(
        (plan) =>
          `${nameOfPlan(plan, overview)} starts on ${plan.title} after this.`,
      ),
    ],
    warnings: [
      ...(agents.length
        ? [
            `${agents.map((a) => a.title).join(", ")}: ${stillAtWork(agents.length)}`,
          ]
        : []),
      ...[overlaps?.conflicts, overlaps?.unsure].flatMap((list) =>
        list?.items.length ? [`${list.title}: ${list.items.join(", ")}.`] : [],
      ),
      ...(overlaps?.local ? [overlaps.local] : []),
      ...(overlaps?.leftOut ?? []),
      ...(plans.length && overview.plans?.paused ? [pausedStarts] : []),
    ],
  };
}

export const merge = define<z.infer<typeof mergeInput>>({
  ...{ name: "merge", command: "merge", values: ["task"], needsCode: true },
  about: "Merges the pull request of a task.",
  ...{ path: "/api/merge", input: mergeInput },
  async draft(ducky, project, asked) {
    const { overview, pr, taskId, view } = await pullAsked(
      ...([ducky, project, asked] as const),
    );
    const offer = await offerFor(ducky, pr.url, project.id);
    const taskIds = [
      ...new Set([
        ...(taskId ? [taskId] : []),
        ...(pr.taskId ? [pr.taskId] : []),
        ...(pr.taskIds ?? []),
        ...pullTaskIds(pr, prAgents(overview).get(pr.url) ?? [], overview),
      ]),
    ].sort();
    const closes = offer.closes.map(({ id }) => id);
    const page = await askWhyPage(ducky.services, {
      ...{ projectId: project.id, pulls: [pr.url] },
      taskIds: [...taskIds, ...closes],
    });
    if (page) return page;
    const { base, commits, files, head, preferred: method, title } = offer;
    const name = `#${offer.number} ${title}`;
    const around = aroundMerge(pr, closes, overview, view);
    const comments = unresolvedLabel({ ...pr, unresolved: offer.unresolved });
    const red = redNote(pr, base, overview);
    const { proof } =
      overview.workflows?.runs.find(
        (r) => r.pull?.url.toLowerCase() === pr.url.toLowerCase(),
      ) ?? {};
    return madeDraft("/api/merge", {
      request: { url: pr.url, head, base, method, projectId: project.id },
      title: `Merges ${name}.`,
      lines: [
        `Into: ${base}`,
        `Last commit: ${head.slice(0, 7)}`,
        `Method: ${methodNames[method]}`,
        `Commits: ${commits}`,
        `Changed files: ${files}`,
        ...(proof
          ? [
              `Success criteria: ${proofResult(proof).result}${proof.commit && proof.commit !== head ? `. ${olderProof}` : ""}`,
            ]
          : []),
        ...(offer.closes.length
          ? offer.closes.map((issue) => `Closes ${taskTitle(issue)}`)
          : ["Closes no issue"]),
        ...around.lines,
        `${branchNote(offer)} Its worktrees stay until you remove them.`,
      ],
      warnings: [
        ...(red ? [red] : []),
        ...(comments ? [comments + "."] : []),
        ...around.warnings,
      ],
      seen: {
        ...(taskId && { task: taskId }),
        ...{ tasks: JSON.stringify(taskIds), head },
      },
      target: "pull " + pr.url.toLowerCase(),
      done: `Merged ${name}`,
    });
  },
  // The decider is not a click, so a text from outside that arrives now still gives the page.
  run: (ducky, { request, seen }) => {
    const asked = mergeRequest.parse(request);
    return mergeFor(ducky, asked, {
      ...{ by: "command", projectId: asked.projectId! },
      taskIds: z.array(z.string()).parse(JSON.parse(seen.tasks)),
    });
  },
  async happened({ services }, record) {
    const url = idIn(record);
    const { head, state } = await services.readMergeFacts(
      repositoryOf(url)!,
      numberOf(url),
    );
    if (state !== "MERGED") return "nothing";
    return head === record.seen.head ? "done" : undefined;
  },
  result: ofWork,
});

const completeInput = z.strictObject({
  task: taskRef,
  text: z.string().trim().min(1).max(20_000).optional(),
});

export const complete = define<z.infer<typeof completeInput>>({
  ...{ name: "complete", command: "complete", values: ["task", "text"] },
  ...{ needsCode: true, input: completeInput },
  about: "Completes a task that needed no pull request.",
  path: ["/api/completions", "/api/task-ends"],
  async draft(ducky, project, { task, text }) {
    const { overview, subject, taskId, title } = await workOf(
      ...([ducky, project, task] as const),
    );
    if (!taskId) throw wrong("This agent has no task.");
    if (isWritten(taskId))
      throw wrong("You wrote this work in Ducky. Use ducky do written-done.");
    const takes = !!tasksOf(taskId).completes;
    if (text && !takes)
      throw wrong("This list has no place for a comment, so give only a task.");
    const { name } = tasksOf(taskId);
    const value = ofProject(overview.completions, project).findLast(
      (c) => c.taskId === taskId,
    );
    const isEnd = !!value && choicesFor(value).complete;
    if (!isEnd && !(subject && mayMark(subject)))
      throw wrong(
        value
          ? `This task cannot be completed here now: ${describeCompletion(value).label}.`
          : `This task has no result that you can complete. Close it in ${name}.`,
      );
    const page = await whyOnPage(ducky, project, overview, taskId);
    if (page) return page;
    if (!isEnd)
      return madeDraft("/api/task-ends", {
        request: { type: "mark", projectId: project.id, taskId },
        title: "Marks this task as done in your list.",
        lines: ["Work: " + title, markNote],
        seen: { task: taskId },
        target: "end " + taskId,
        done: "Ducky marks the task as done",
      });
    const comment = takes ? (text ?? value.comment ?? "") : "";
    const { label, reason } = describeCompletion(value);
    return madeDraft("/api/completions", {
      request: { type: "complete", id: value.id, at: lastAt(value), comment },
      title: `Completes this task in ${name}.`,
      lines: [
        "Work: " + title,
        `Now: ${label}${reason ? ". " + reason : ""}`,
        ...(takes
          ? [comment ? "Ducky comments there: " + comment : "No comment."]
          : []),
      ],
      ...{ ...aboutResult(value), done: completionNotices.complete },
    });
  },
  async happened(ducky, record) {
    if (!record.target.startsWith("end ")) return resultMoved(ducky, record);
    return ducky.taskEnds.shown().some((e) => e.taskId === record.seen.task)
      ? "done"
      : undefined;
  },
  result: ofWork,
});

const cleanInput = z.strictObject({
  folders: z.array(z.string().min(1).max(1024)).min(1).max(250).optional(),
});

// A folder has the name of its computer before its path, except on the one of Ducky.
const isAt = ({ id, branch }: Worktree, folder: string) =>
  id === folder ||
  branch === folder ||
  id.endsWith((folder.startsWith("/") ? ":" : "/") + folder);

export const clean = define<z.infer<typeof cleanInput>>({
  ...{ name: "clean", command: "clean", values: ["folders"], needsCode: true },
  about: "Removes the worktrees that nobody needs any more.",
  ...{ path: "/api/worktrees/remove", input: cleanInput },
  async draft(ducky, project, { folders }) {
    const last = ducky.worktreeRemover.last();
    if (isRemoving(last))
      throw wrong("Ducky is already removing worktrees. Try again after that.");
    const list = await ducky.worktreeCheck.readProject(project.sourceId);
    const ready = readyWorktrees(list);
    const chosen = (folders ?? []).map((folder) => {
      const found = list.worktrees.filter((w) => isAt(w, folder));
      if (found.length !== 1)
        throw wrong(
          `${found.length ? "Several worktrees have" : "No worktree of this project has"} the name ${folder}. Give its whole path.`,
        );
      if (!ready.includes(found[0]))
        throw wrong(
          `Ducky does not remove ${found[0].id} from here. ${reasonOf(found[0])}`,
        );
      return found[0];
    });
    const worktrees = folders ? [...new Set(chosen)] : ready.slice(0, 250);
    const errors = list.errors.map(({ reason }) => reason);
    if (!worktrees.length)
      throw wrong(
        ["No worktree of this project is ready to remove.", ...errors].join(
          " ",
        ),
      );
    const count = plural(worktrees.length, "worktree");
    return madeDraft("/api/worktrees/remove", {
      request: {
        place: { projectId: project.id },
        worktrees: worktrees.map((w) => worktreeRemoval.strip().parse(w)),
      },
      title: `Removes ${count}.`,
      lines: [
        ...worktrees.map(
          (w) =>
            `${w.title}: ${w.id}${w.branch ? `, branch ${w.branch}` : ""}. ${reasonOf(w)}.`,
        ),
        "Every commit is saved elsewhere, and no file waits for a commit.",
        ...lossNotes(worktrees),
        "The branches stay.",
      ],
      warnings: errors,
      seen: {
        folders: JSON.stringify(worktrees.map((w) => w.id)),
        last: last?.id ?? "",
      },
      target: "worktrees " + project.id,
      done: `Ducky removes ${count}, one after the other. The page shows how each one ended.`,
    });
  },
  // The list of the last removal is saved before the first folder goes away.
  async happened({ worktreeRemover }, { seen }) {
    const last = worktreeRemover.last();
    if ((last?.id ?? "") === seen.last) return "nothing";
    const ids = last?.results.map(({ worktree }) => worktree.id);
    return JSON.stringify(ids) === seen.folders ? "done" : undefined;
  },
});

const ofRuns = doing<WorkflowRequest>("/api/workflows");
const ofEnds = doing<TaskEndRequest>("/api/task-ends");

const endRow = (
  type: "closed" | "try",
  {
    about,
    may,
    title,
    done,
  }: {
    about: string;
    may: ShownTaskEnd["state"]["kind"][];
    title: string;
    done: string;
  },
) =>
  ofEnds({
    ...{ name: "end-" + type, about, input: { task: taskRef } },
    async make({ ducky, input, overview, project }) {
      const end = byTask(
        ofProject(overview.taskEnds, project),
        ...([input.task, "end that waits for you"] as const),
      );
      const { id, state, taskId, tries } = end;
      if (!may.includes(state.kind))
        throw wrong("The end of this task does not wait for that.");
      const { detail, label } = describeEnd(end);
      return (
        (await whyOnPage(ducky, project, overview, taskId)) ?? {
          request: { type, id, tries },
          title,
          lines: [workLine(end), `Now: ${label}${detail ? ". " + detail : ""}`],
          warnings:
            type === "try" && state.kind === "unknown"
              ? ["It can have worked already."]
              : [],
          seen: { task: taskId, end: state.kind },
          ...{ target: "end " + id, done },
        }
      );
    },
    happened: async ({ taskEnds }, record) => {
      const end = taskEnds.get(idIn(record));
      return end && end.state.kind !== record.seen.end ? "done" : undefined;
    },
    result: ofWork,
  });

export const endActions = [
  ofRuns({
    name: "nothing-left",
    about:
      "Says that a blocked agent has nothing left to do, and asks for a new final check.",
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const { about, overview, run } = await runOf(ducky, place, input.task);
      const block = answerable(run)?.block;
      if (!block || !canCheckAgain(block, run.local))
        throw wrong("No agent of this task waits for that.");
      checkOn(run.projectId, overview);
      return (
        (await whyOnPage(ducky, place.project, overview, about.seen.task)) ?? {
          request: { type: "nothingLeft", id: run.id, block: block.id },
          title: "You say that nothing is left to do for this agent.",
          lines: [
            workLine(run),
            "A new final check reads the same commit again, and the agent gets nothing.",
          ],
          ...about,
          seen: { ...about.seen, block: block.id },
          done: workflowNotices.nothingLeft,
        }
      );
    },
    happened: async ({ workflows }, record) =>
      workflows
        .run(idIn(record))
        ?.blocks?.find((b) => b.id === record.seen.block)
        ?.events.some((e) => e.kind === "over")
        ? "done"
        : undefined,
    result: ofWork,
  }),
  ofRuns({
    name: "work-done",
    about: "Ends work that stays on its computer, without a pull request.",
    input: { task: taskRef },
    async make({ ducky, input, ...place }) {
      const { about, overview, run } = await runOf(ducky, place, input.task);
      if (!run.local?.stays)
        throw wrong("The end of this task is its pull request.");
      if (run.local.done) throw wrong("This work is done already.");
      const { end } = run.local;
      return (
        (await whyOnPage(ducky, place.project, overview, about.seen.task)) ?? {
          request: { type: "done", id: run.id },
          title:
            "You say that you have what you need of this work, or do not want it.",
          lines: [
            workLine(run),
            ...(end
              ? [
                  `Branch: ${end.branch}, at ${end.commit.slice(0, 7)}`,
                  `Changed files: ${end.count}`,
                ]
              : []),
            "No other step starts.",
          ],
          ...{ ...about, done: workflowNotices.done },
        }
      );
    },
    happened: async ({ workflows }, record) =>
      workflows.run(idIn(record))?.local?.done ? "done" : undefined,
    result: ofWork,
  }),
  endRow("try", {
    about: "Runs your command that marks a task as done again.",
    title: "Marks this task as done in your list again.",
    may: ["failed", "unknown"],
    done: "Ducky marks the task as done again",
  }),
  endRow("closed", {
    about: "Says that you closed a task in your list yourself.",
    title: "You say that you closed this task in your list.",
    may: ["failed", "unknown", "yours"],
    done: "Ducky does nothing more about this task",
  }),
  doing<z.infer<typeof writtenDone>>("/api/written/done")({
    name: "written-done",
    about: "Ends work that you wrote in Ducky.",
    input: { task: taskRef },
    async make({ ducky, input, project }) {
      const { overview, taskId, title } = await workOf(
        ...([ducky, project, input.task] as const),
      );
      if (!taskId || !isWritten(taskId))
        throw wrong("You did not write this work in Ducky.");
      if (ducky.written.get(taskId)?.doneAt)
        throw wrong("This work is done already.");
      return (
        (await whyOnPage(ducky, project, overview, taskId)) ?? {
          request: { id: taskId },
          title: "Ends this work. It leaves the lists, and its agent goes on.",
          lines: ["Work: " + title],
          seen: { task: taskId },
          ...{ target: "written " + taskId, done: workflowNotices.done },
        }
      );
    },
    happened: async ({ written }, record) =>
      written.get(record.seen.task)?.doneAt ? "done" : undefined,
    result: ofWork,
  }),
];
