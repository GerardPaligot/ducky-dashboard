import { askingBlock } from "../../../shared/blocked.ts";
import { lastCheck, mayMerge, mergingOf } from "../../../shared/final.ts";
import { limitsOf, reviewersName } from "../../../shared/limits.ts";
import {
  author,
  type ProjectStart,
  type WorkflowRequest,
} from "../../../shared/schema/workflows.ts";
import {
  canResume,
  canReview,
  canStop,
  finalAnswer,
  misfit,
  removeFirst,
  triggers,
  workersAt,
  workflowOf,
} from "../../../shared/workflows.ts";
import { withWorkflow } from "../../lib/work.ts";
import { ago, commitId, repository } from "../data/basics.ts";
import { merged } from "../data/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withEvent, withRun } from "../runs.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";
import { mergePull } from "./merge.ts";
import { projectOf } from "./projects.ts";

// What the server refuses.
function check(request: WorkflowRequest) {
  const { bots = [], limits, workflows } = read();
  // The page offers nothing here that the server refuses.
  if ("sourceId" in request) return;
  if (request.type !== "save") {
    const run = workflows?.runs.find((r) => r.id === request.id);
    if (!run) throw new Refusal(404, "This workflow is no longer available.");
    if (request.type === "resume") {
      if (run.state.kind === "stopped" && !canResume(run))
        throw new Refusal(409, "This workflow ended, so it cannot continue.");
      return;
    }
    if (request.type === "reply" || request.type === "recheck") {
      if (
        run.dismissed ||
        !finalAnswer(run) ||
        lastCheck(run)?.requestId !== request.check
      )
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "answer") {
      if (askingBlock(run)?.block.id !== request.block)
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "review") {
      const step = run.steps.find((s) => s.requestId === request.requestId);
      if (step?.review !== "skipped" || !canReview(run))
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "stop" ? !canStop(run) : run.state.kind === "waiting")
      throw new Refusal(409, "This workflow changed. Check it again.");
    return;
  }
  const { workflow } = request;
  const { reviewers } = limitsOf(limits, workflow.sourceId);
  const chosen = workersAt("review", workflow).length;
  if (chosen > reviewers)
    throw new Refusal(
      409,
      `“${reviewersName}” is ${reviewers}. ${removeFirst(chosen, reviewers)}`,
    );
  for (const { id } of triggers)
    for (const worker of workersAt(id, workflow)) {
      if (worker === author) continue;
      const bot = bots.find(
        (b) =>
          b.id === worker && !b.deleted && b.sourceId === workflow.sourceId,
      );
      const reason = bot
        ? misfit(id, bot)
        : "This bot is no longer in this project. Choose another one.";
      if (reason) throw new Refusal(409, reason);
    }
}

const soon = 4000;

// The workflow, while its final check can go on without the owner.
function checking(id: string) {
  const { plans, projects, workflows } = read();
  const run = workflows?.runs.find((r) => r.id === id);
  const sourceId = projects?.find((p) => p.id === run?.projectId)?.sourceId;
  return run?.state.kind === "waiting" &&
    run.state.step === "final" &&
    sourceId &&
    workflowOf(workflows?.saved, sourceId).on &&
    !plans?.paused
    ? { run, sourceId }
    : undefined;
}

// The author pushes what the owner asked for, which cancels the answer.
function pushAgain(id: string) {
  const pull = checking(id)?.run.pull;
  if (!pull) return;
  const headRefOid = commitId(crypto.randomUUID().slice(0, 8));
  change((old) => ({
    ...withRun(old, id, (r) => withEvent(r, { kind: "outdated", at: ago(0) })),
    prs: old.prs.map((p) => (p.url === pull.url ? { ...p, headRefOid } : p)),
  }));
  checkAgain(id);
}

// The blocked agent got the answer of the owner, and works again.
const workAgain = (id: string) =>
  change((old) => ({
    ...withRun(old, id, (r) => ({
      ...r,
      state: { kind: "waiting", step: "code" },
      blocks: r.blocks?.map((b) => ({
        ...b,
        events: b.events.map((e) =>
          e.kind === "sent" ? { ...e, unsent: undefined } : e,
        ),
      })),
    })),
    agents: old.agents.map((a) =>
      a.launchId === id
        ? {
            ...{ ...a, status: "running", unread: undefined },
            ...{ stage: "Finishing the work", updatedAt: ago(0) },
          }
        : a,
    ),
    roadmaps: old.roadmaps?.map((r) => ({
      ...r,
      steps: r.steps.map((s) =>
        s.launchId === id ? { ...s, state: { kind: "working" } } : s,
      ),
    })),
  }));

// A new check starts, and later answers "Merge".
function checkAgain(id: string) {
  const pull = checking(id)?.run.pull;
  const pr = read().prs.find((p) => p.url === pull?.url);
  if (!pr) return;
  change((old) =>
    withRun(old, id, (r) => ({
      ...r,
      state: { kind: "waiting", step: "final" },
      checks: [
        ...r.checks!,
        {
          ...{ requestId: crypto.randomUUID(), at: ago(0), events: [] },
          ...{ head: pr.headRefOid!, base: pr.baseRefName! },
        },
      ],
    })),
  );
  setTimeout(answerMerge, soon, id);
}

function answerMerge(id: string) {
  if (!checking(id)) return;
  change((old) =>
    withRun(old, id, (r) => ({
      ...r,
      checks: r.checks!.map((c, i, all) =>
        i < all.length - 1
          ? c
          : {
              ...c,
              answer: {
                ...{ kind: "merge", at: ago(0) },
                reason:
                  "The last point is settled. No comment is open, and CI passed.",
              },
            },
      ),
    })),
  );
  setTimeout(mergeOrAsk, soon, id);
}

// The setting is read just before the merge, because it can change after the answer.
function mergeOrAsk(id: string) {
  const { run, sourceId } = checking(id) ?? {};
  if (!run || !sourceId) return;
  const merging = mergingOf(read().workflows?.merging, sourceId);
  const answeredAt = lastCheck(run)?.answer?.at;
  if (answeredAt && mayMerge(merging, answeredAt) && !run.byYou)
    mergePull(run.pull!.url, "ducky");
  else
    change((old) =>
      withRun(old, id, (r) => ({
        ...r,
        state: { kind: "ready", at: ago(0), ...r.result },
      })),
    );
}

// A review that the owner started anyway waits for a place, runs and ends.
function endReview(id: string, requestId: string) {
  const run = read().workflows?.runs.find((r) => r.id === id);
  const step = run?.steps.find((s) => s.requestId === requestId);
  if (run?.state.kind !== "waiting" || !step) return;
  if (step.review === "waiting") {
    setTimeout(endReview, soon, id, requestId);
    return;
  }
  const { agentId } = read().assignments!.find(
    (a) => a.requestId === requestId,
  )!;
  const result = { open: 0 };
  change((old) =>
    settle({
      ...withRun(old, id, (r) => ({
        ...r,
        ...{ result, state: { kind: "ready", at: ago(0), ...result } },
        steps: r.steps.map((s) =>
          s === step ? { ...s, review: "done" as const } : s,
        ),
      })),
      agents: old.agents.map((a) =>
        a.id === agentId
          ? {
              ...{ ...a, status: "done", stage: "Done", unread: true },
              updatedAt: ago(0),
            }
          : a,
      ),
    }),
  );
}

export const workflows: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/merged",
    answer: ({ params }) => projectOf(params.id) && merged,
  },
  {
    method: "GET",
    path: "/api/projects/:id/start",
    answer: ({ params }): ProjectStart => ({
      base: projectOf(params.id).repository === repository ? "develop" : "main",
    }),
  },
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }: Call<WorkflowRequest>) {
      check(value);
      change((old) => ({
        ...old,
        workflows: withWorkflow(old.workflows, value),
      }));
      if (value.type === "review") {
        const { id, requestId } = value;
        change((old) =>
          settle(
            withRun(old, id, (r) => ({
              ...r,
              state: {
                ...{ kind: "waiting", step: "review" },
                queue: { since: ago(0) },
              },
            })),
          ),
        );
        setTimeout(endReview, soon, id, requestId);
      }
      if (value.type === "answer") setTimeout(workAgain, soon, value.id);
      if (value.type === "reply") setTimeout(pushAgain, soon, value.id);
      if (value.type === "recheck") setTimeout(checkAgain, soon, value.id);
    },
  },
];
