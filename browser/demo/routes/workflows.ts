import { endTask } from "./written.ts";
import {
  askingBlock,
  canCheckAgain,
  letsChief,
} from "../../../shared/blocked.ts";
import { workflowProblem } from "../../../shared/edits.ts";
import {
  lastCheck,
  mayMerge,
  mergingOf,
  toTryOf,
} from "../../../shared/final.ts";
import {
  isHeld,
  isImproving,
  lastImproved,
  toReadIn,
} from "../../../shared/improvements.ts";
import { countFindings, secretNote } from "../../../shared/local.ts";
import {
  type LocalFinding,
  type TaskReview,
} from "../../../shared/schema/local.ts";
import { isTeamId } from "../../../shared/schema/team.ts";
import {
  type ProjectStart,
  type ShownRun,
  type WorkflowRequest,
} from "../../../shared/schema/workflows.ts";
import { workflowOf } from "../../../shared/workflows-bots.ts";
import {
  canResume,
  canReview,
  canStop,
  finalAnswer,
} from "../../../shared/workflows-runs.ts";
import { reachOfTeam } from "../../../shared/state/blocked.ts";
import { withWorkflow } from "../../../shared/state/work.ts";
import { ago, commitId, repository } from "../data/basics.ts";
import { keepList, lists, reports } from "../data/reports.ts";
import { link, pullFor, reviews } from "../data/reviews.ts";
import { merged } from "../data/workflows.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { withEvent, withRun } from "../runs.ts";
import { settle } from "../starts.ts";
import { change, read } from "../state.ts";
import { answerDesigner, askedDesign } from "./designs.ts";
import { mergePull } from "./merge.ts";
import { projectOf } from "./projects.ts";

// What the server refuses.
function check(request: WorkflowRequest) {
  const { workflows } = read();
  if (
    request.type === "answering" &&
    isTeamId(request.sourceId) &&
    request.by !== "team" &&
    letsChief(request.by) &&
    reachOfTeam(read(), request.sourceId, request.by).ids.some(
      (id) => !request.named?.includes(id),
    )
  )
    throw new Refusal(409, "The page did not name each project that changes.");
  // The page offers nothing else here that the server refuses.
  if ("sourceId" in request) return;
  if (request.type === "answer" && askedDesign(request)) return;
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
    if (request.type === "done") {
      if (!run.local?.stays)
        throw new Refusal(409, "The end of this task is its pull request.");
      return;
    }
    if (request.type === "tried") {
      if (!toTryOf(run) || lastCheck(run)?.requestId !== request.check)
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "answer") {
      if (askingBlock(run)?.block.id !== request.block)
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "nothingLeft") {
      const block = askingBlock(run)?.block;
      if (block?.id !== request.block || !canCheckAgain(block, run.local))
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "review") {
      const step = run.steps.find((s) => s.requestId === request.requestId);
      if (step?.review !== "skipped" || !canReview(run))
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "resend" || request.type === "anyway") {
      const { local, state } = run;
      if (request.type === "anyway" && request.head) {
        if (state.kind !== "waiting" || state.head !== request.head)
          throw new Refusal(409, "This workflow changed. Check it again.");
        return;
      }
      if (
        !local?.unanswered ||
        local.sends.at(-1) !== request.send ||
        (request.type === "anyway" && local.secrets)
      )
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "improve") {
      const left = run.local
        ? reviews
            .get(run.id)!
            .findings.filter(isHeld)
            .map((f) => f.id)
        : toReadIn(run);
      if (
        run.dismissed ||
        run.state.kind !== "ready" ||
        request.findings.some((id) => !left.includes(id))
      )
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "replaced") {
      const finding = reviews
        .get(run.id)
        ?.findings.find((f) => f.id === request.finding);
      if (!finding?.secret || finding.replacedAt)
        throw new Refusal(409, "This workflow changed. Check it again.");
      return;
    }
    if (request.type === "stop" ? !canStop(run) : run.state.kind === "waiting")
      throw new Refusal(409, "This workflow changed. Check it again.");
    return;
  }
  const problem = workflowProblem(request.workflow, read());
  if (problem) throw new Refusal(409, problem);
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

// Changes the findings of a task, and what its workflow says about them.
function changeFindings(id: string, next: (f: LocalFinding) => LocalFinding) {
  const known = reviews.get(id)!;
  const findings = known.findings.map(next);
  reviews.set(id, { ...known, findings });
  change((old) =>
    withRun(old, id, (r) => ({
      ...r,
      local: { ...r.local!, ...countFindings(findings) },
    })),
  );
}

// The workflow of a review in Ducky, while it can go on without the owner.
function reviewedRun(id: string) {
  const run = read().workflows?.runs.find((r) => r.id === id);
  return run?.local && run.state.kind === "waiting" && !run.local.unanswered
    ? { ...run, local: run.local }
    : undefined;
}

// The author answers what it left out.
function answerRest(id: string) {
  if (!reviewedRun(id)) return;
  const commit = commitId("ab69");
  changeFindings(id, (f) =>
    f.answer ? f : { ...f, answer: { kind: "fixed", at: ago(0), commit } },
  );
  change((old) =>
    withRun(old, id, (r) => ({
      ...r,
      state: { kind: "waiting", step: "open" },
    })),
  );
  setTimeout(openReviewed, soon, id);
}

// The author got the improvements that the owner chose.
function startImproving(id: string, findings: string[]) {
  if (read().workflows?.runs.find((r) => r.id === id)?.local) {
    changeFindings(id, (f) =>
      findings.includes(f.id) ? { ...f, askedAt: ago(0) } : f,
    );
    change((old) =>
      withRun(old, id, (r) => ({
        ...r,
        state: { kind: "waiting", step: "fix" },
      })),
    );
  }
  setTimeout(endImproving, soon, id);
}

// It corrected them, and the work is ready again.
function endImproving(id: string) {
  const run = read().workflows?.runs.find((r) => r.id === id);
  if (run?.state.kind !== "waiting" || run.state.step !== "fix") return;
  const commit = commitId("ab70");
  if (run.local)
    changeFindings(id, (f) =>
      f.askedAt && !f.answer
        ? { ...f, answer: { kind: "fixed", at: ago(0), commit } }
        : f,
    );
  change((old) =>
    withRun(old, id, (r) => ({
      ...r,
      ...(isImproving(r) && {
        improved: [
          ...r.improved!.slice(0, -1),
          { ...lastImproved(r)!, done: true as const },
        ],
      }),
      state: { kind: "ready", at: ago(0), ...r.result },
    })),
  );
}

// The author opens the pull request, unless a secret holds it.
function openReviewed(id: string) {
  const run = reviewedRun(id);
  if (!run) return;
  const { fixed, open } = run.local;
  const result = { open, fixed: fixed > 0 || undefined };
  const ready: Pick<ShownRun, "result" | "state"> = {
    result,
    state: { kind: "ready", at: ago(0), ...result },
  };
  if (run.pull) {
    // The owner went on with the one that is open.
    change((old) => withRun(old, id, (r) => ({ ...r, ...ready })));
    return;
  }
  const note = secretNote(run.local);
  if (note) {
    change((old) =>
      withRun(old, id, (r) => ({
        ...r,
        state: { kind: "waiting", step: "open", note, you: true },
      })),
    );
    return;
  }
  const task = read().tasks.find((t) => t.id === run.taskId)!;
  const others = read().prs.filter((p) => p.url === link(p.number));
  const number = Math.max(...others.map((p) => p.number)) + 1;
  const pr = pullFor(number, task);
  change((old) => ({
    ...withRun(old, id, (r) => ({
      ...{ ...r, ...ready },
      pull: { number, url: pr.url },
    })),
    prs: [pr, ...old.prs],
  }));
}

// The author pushes what the owner asked for, which cancels the answer.
export function push(id: string) {
  const pull = checking(id)?.run.pull;
  if (!pull) return;
  const headRefOid = commitId(crypto.randomUUID().slice(0, 8));
  change((old) => ({
    ...withRun(old, id, (r) => withEvent(r, { kind: "outdated", at: ago(0) })),
    prs: old.prs.map((p) => (p.url === pull.url ? { ...p, headRefOid } : p)),
  }));
}

function pushAgain(id: string) {
  push(id);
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

// A new check starts.
export function startCheck(id: string) {
  const pull = checking(id)?.run.pull;
  const pr = read().prs.find((p) => p.url === pull?.url);
  if (!pr) return false;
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
  return true;
}

// It later answers "Merge".
function checkAgain(id: string) {
  if (startCheck(id)) setTimeout(answerMerge, soon, id);
}

export function answerCheck(id: string) {
  if (!checking(id)) return false;
  change((old) =>
    withRun(old, id, (r) => ({
      ...keepList(r, lastCheck(r)!.head, ago(0)),
      checks: r.checks!.map((c, i, all) =>
        i < all.length - 1
          ? c
          : {
              ...c,
              answer: {
                ...{ kind: "merge", at: ago(0) },
                reason:
                  "The last point is settled. No comment is open, and CI passed.",
                decisions: ["Kept the other texts, because they are clear."],
              },
            },
      ),
    })),
  );
  return true;
}

function answerMerge(id: string) {
  if (answerCheck(id)) setTimeout(mergeOrAsk, soon, id);
}

// The setting is read just before the merge, because it can change after the answer.
export function mergeOrAsk(id: string) {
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
    method: "GET",
    path: "/api/workflows/:id/findings",
    answer({ params: { id } }): TaskReview {
      if (!read().workflows?.runs.some((r) => r.id === id))
        throw new Refusal(404, "This workflow is no longer available.");
      return {
        ...(reviews.get(id) ?? { reviews: [], findings: [] }),
        reports: reports.get(id) ?? [],
        proof: lists.get(id),
      };
    },
  },
  {
    // The demo has no folder to show.
    method: "POST",
    path: "/api/workflows/folder",
    answer({ value: { id } }: Call<{ id: string }>) {
      if (!read().workflows?.runs.find((r) => r.id === id)?.local?.end?.path)
        throw new Refusal(404, "This folder is not on this Mac any more.");
    },
  },
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }: Call<WorkflowRequest>) {
      check(value);
      const designer = value.type === "answer" && askedDesign(value);
      if (designer) return answerDesigner(designer, value.answers);
      change((old) => ({
        ...old,
        workflows: withWorkflow(old.workflows, value, old.follows),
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
      if (value.type === "improve") startImproving(value.id, value.findings);
      if (value.type === "resend") setTimeout(answerRest, soon, value.id);
      if (value.type === "anyway") setTimeout(openReviewed, soon, value.id);
      if (value.type === "replaced") {
        const { finding, id } = value;
        changeFindings(id, (f) =>
          f.id === finding ? { ...f, replacedAt: ago(0) } : f,
        );
        const run = reviewedRun(id);
        if (run?.state.kind === "waiting" && run.state.step === "open") {
          change((old) =>
            withRun(old, id, (r) => ({
              ...r,
              state: { kind: "waiting", step: "open" },
            })),
          );
          setTimeout(openReviewed, soon, id);
        }
      }
      if (value.type === "done")
        endTask(read().workflows?.runs.find((r) => r.id === value.id)?.taskId);
      if (value.type === "answer") setTimeout(workAgain, soon, value.id);
      if (value.type === "reply") setTimeout(pushAgain, soon, value.id);
      if (value.type === "recheck" || value.type === "nothingLeft")
        setTimeout(checkAgain, soon, value.id);
    },
  },
];
