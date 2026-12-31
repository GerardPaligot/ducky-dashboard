import { resumedAt } from "../shared/services.ts";
import { randomUUID } from "node:crypto";
import {
  askOf,
  checkBlanks,
  checkState,
  fillCheck,
  fillMissing,
  lastCheck,
  mayMerge,
  ownerWords,
  toTryOf,
} from "../shared/final.ts";
import { holdsMerges } from "../shared/health.ts";
import { isImproving } from "../shared/improvements.ts";
import { fillWorktree } from "../shared/launch.ts";
import { countFindings, secretNote } from "../shared/local.ts";
import { pausedNote } from "../shared/plans.ts";
import { pointsText } from "../shared/reports.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { canPost, type ProfileId } from "../shared/schema/profiles.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run, type WorkflowRequest } from "../shared/schema/workflows.ts";
import { letsMerge } from "../shared/workflows-deciders.ts";
import { resumedState } from "../shared/workflows-runs.ts";
import { currentCheck } from "../shared/workflows-steps.ts";
import { pullMerged, restoredReason } from "../shared/workflows-words.ts";
import {
  asked,
  decideFinal,
  mergeChecked,
  mergeOf,
  waitsFor,
  type Merged,
} from "./final.ts";
import { whyNotAgain } from "./blocks.ts";
import { hashOf, newKey } from "./leads.ts";
import { isNewer } from "./local.ts";
import { notInDucky, uncheckedTools } from "./messages.ts";
import {
  describeAgents,
  type Catalog,
  type Directory,
} from "./orchestrators/index.ts";
import { ok } from "./route.ts";
import { type Services } from "./services.ts";
import { reviewerAsked } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { noCode, stop, wait, withoutProject } from "./turns.ts";
import { createTalking, type Listener } from "./talking.ts";
import { type Turns } from "./workflows-agents.ts";
import { type Conflicts } from "./workflows-conflicts.ts";
import { type Starts } from "./workflows-starts.ts";
import {
  changed,
  endTask,
  fresh,
  queueAt,
  withTime,
} from "./workflows-states.ts";
import {
  type Decision,
  type Facts,
  type Pull,
  type Round,
  type Turn,
  type Waiting,
} from "./workflows-types.ts";

// What the final check changes about a task whose other steps ended.
export function finish(
  run: Run,
  { final, here, local, now, turns }: Facts,
  pull: Pull,
  ready: Decision,
): { decision: Decision; working?: true } {
  const step = "final";
  const last = lastCheck(run);
  const next = decideFinal(run, {
    ...{ now, ...final! },
    ...(here && { stays: true }),
    newer: !!last && !!local && isNewer(local.findings, last.at),
    ...{ code: turns.code, turn: turns.final },
    pull: { ...pull, head: pull.head! },
  });
  switch (next.kind) {
    case "ready":
      return { decision: ready };
    case "note": {
      const { blocked, ...note } = next;
      return { decision: blocked ? { ...note, blocked: step } : note };
    }
    case "stop":
      return { decision: stop(step, next.reason) };
    case "wait":
      return {
        decision: next.hidden
          ? withoutProject(run, step, next.hidden.kind, next.hidden.reason)
          : {
              ...wait(step, next.note, next.you),
              ...(next.ci && { ci: true }),
            },
        working: next.agent,
      };
    default:
      return {
        decision: run.unsure?.includes(step)
          ? stop(step, restoredReason([step]))
          : { ...next, pull },
      };
  }
}

// The final check of a task, and its merge.
export function createFinal(
  services: Services,
  stores: Stores,
  {
    address,
    directory,
    heldAt,
    merged,
    talking,
    turnOf,
  }: {
    address: () => string;
    directory: Directory;
    // When something else than the task last held back each workflow.
    heldAt: Map<string, number>;
    // Ducky merged a pull request by itself.
    merged: (projectId: string) => void;
    talking: ReturnType<typeof createTalking>;
  } & Pick<Turns, "turnOf">,
  starts: Starts,
  { isMended }: Pick<Conflicts, "isMended">,
) {
  const { bots, checks, merges, plans, projects, workflows } = stores;
  const { offAt, reporting, seenIn, startLocal, startStep, whyOff } = starts;

  // The last agent that the final check started.
  function finalLaunch(run: Run) {
    const last = lastCheck(run);
    const state = last && checkState(last);
    const id = state?.kind === "sent" ? state.requestId : last?.requestId;
    return id ? projects.assignment(id) : undefined;
  }

  // Whether Ducky merges after the answer of this check. The owner can change it at any
  // time.
  const merging = (run: Run, sourceId: string) => {
    const at = lastCheck(run)?.answer?.at;
    if (!at || run.next.final?.byYou) return false;
    return mergesFor(sourceId, at);
  };

  // What only the agent of a final check gets, so nothing that Ducky keeps holds it: a
  // new key, or what is missing.
  function fillFinal(
    runId: string,
    requestId: string,
    prompt: string,
    profile: ProfileId,
  ) {
    const run = workflows.run(runId)!;
    const last = lastCheck(run)!;
    if (last.requestId === requestId) {
      const key = newKey();
      checks.saveKey(requestId, hashOf(key));
      return talking.message(
        ...([runId, requestId, "check"] as const),
        fillCheck(prompt, address(), key, ownerWords(run)),
      );
    }
    const state = checkState(last);
    const asks =
      state.kind === "sent" && state.text === undefined
        ? askOf(last)
        : undefined;
    if (asks && canPost(profile)) {
      const way = run.next.local ? "review" : "alone";
      return [
        reporting(runId, requestId, prompt, profile, way),
        pointsText(asks, "reviewer"),
      ].join("\n");
    }
    const filled = asks
      ? prompt.replaceAll(checkBlanks.missing, () => pointsText(asks, "fixer"))
      : fillMissing(
          prompt,
          state.kind === "sent" && state.text !== undefined
            ? { by: state.talk ? "talk" : "owner", text: state.text }
            : { by: "check", text: last.answer!.reason },
        );
    return reporting(runId, requestId, filled, profile);
  }

  // Whether the Chief of Staff completes the tasks of a project, for an answer of this time.
  const mergesFor = (sourceId: string, at: string) =>
    letsMerge(sourceId, {
      bots: bots.list(),
      workflows: {
        ...{ saved: workflows.list(), runs: [] },
        merging: checks.merging(),
      },
    }) && mayMerge(checks.mergingOf(sourceId), at);

  // Reads the turn of the last check, and what a merge needs. `replied` is the turn after
  // an answer to its agent.
  async function factsOf(
    run: Run,
    facts: Facts,
    work: Pull,
    project: DuckyProject,
    catalog: Catalog,
    replied?: Turn,
  ) {
    const { here } = facts;
    const launch = finalLaunch(run);
    const turn = replied ?? (await turnOf(launch, catalog));
    const inTalk =
      launch?.profile === "final-checker" && launch.existingAgentId;
    // Its answer ends the check. What the agent does there since is for the owner.
    facts.turns.final =
      inTalk && lastCheck(run)?.answer ? { kind: "done", rested: true } : turn;
    facts.final = {
      // The time for CI begins once the commit can be checked.
      seenAt:
        run.seenHead?.commit === work.head && !work.draft && !work.conflicts
          ? Date.parse(run.seenHead!.at)
          : facts.now,
      merges: !here && merging(run, project.sourceId),
      mergedAt: merges.lastAt(project.repository),
      heldAt: Math.max(heldAt.get(run.id) ?? 0, resumedAt(project)),
      fixing: !here && isMended(work, catalog),
      again: !whyNotAgain(stores, run),
      unread: !!inTalk && talking.isUnread(launch, facts.turns.final, catalog),
    };
  }

  // The pull request was merged with the commit of the last check.
  function settleMerged(run: Run, event: Merged) {
    endTask(stores, run);
    const byDucky = event.by === "ducky";
    const reason = byDucky ? "Ducky merged the pull request." : pullMerged;
    const state = withTime(stop("final", reason));
    const more = { state, dismissed: true, seen: undefined } as const;
    if (workflows.note(run.id, lastCheck(run)!, event, more) && byDucky)
      merged(run.projectId);
  }

  // What the owner has to look at before the merge of a task that was reviewed in Ducky.
  function whyHeld({ id, next }: Run) {
    if (!next.local) return;
    const counts = countFindings(stores.local.findings(id));
    return (
      secretNote(counts) ??
      (counts.open
        ? "The review in Ducky has findings without an answer."
        : undefined)
    );
  }

  // The Chief of Staff gave this answer in the conversation of the task. Ducky knows that the
  // owner began that turn, and not what they asked for. A text of somebody else can have
  // asked for it, so this is no click of the owner.
  async function whyOnlyYou(run: Run, { answer }: Check, repository: string) {
    if (!answer?.talk) return;
    const [task, pull] = await Promise.all([
      !run.taskId || services.wroteTask(run.taskId).catch(() => undefined),
      services.wrotePull(repository, run.pull!.number).catch(() => undefined),
    ]);
    if (task && pull) return;
    const why =
      task === false
        ? "Somebody else wrote or changed something in the task."
        : pull === false
          ? "Somebody else wrote something on the pull request."
          : "Ducky could not read who wrote the task and the comments.";
    return `${why} The answer Merge came from the conversation, so you confirm this merge yourself.`;
  }

  // Merges what was checked, or says why not. Only the owner can end a reason that does
  // not pass.
  async function mergeNow(
    run: Run,
    check: Check,
    { repository, sourceId }: DuckyProject,
    { heldAt: held = 0, mergedAt }: NonNullable<Facts["final"]>,
    branch: string,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<{ wait: Waiting } | { asks: string } | "merged"> {
    const step = "final";
    const off = whyOff(sourceId, step);
    if (off) return { wait: wait(step, off, true) };
    const reason = whyHeld(run);
    if (reason) return { asks: reason };
    if (plans.paused())
      return {
        wait: {
          ...wait(step, pausedNote),
          queue: {
            since: queueAt(run, step)?.since ?? new Date().toISOString(),
            by: "switch",
          },
        },
      };
    // What takes too long becomes a question.
    const later = (reason: string) =>
      Date.now() - Math.max(held, Date.parse(check.answer!.at)) > waitsFor
        ? { asks: reason }
        : { wait: wait(step, reason) };
    const everyone = await directory("every");
    const seen = seenIn(run.projectId, everyone);
    if (seen.errors.length)
      return later(
        uncheckedTools(seen, ", where an agent may work on this branch"),
      );
    if (
      (await describeAgents(everyone, sourceId)).some(
        (a) => a.branch === branch && ["running", "waiting"].includes(a.status),
      )
    )
      return later("An agent works on the branch of this pull request.");
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release)
      return { wait: wait(step, "Ducky is restarting for an update.") };
    const stopped = () => {
      const now = workflows.run(run.id);
      if (!now || now.dismissed || now.state.kind !== "waiting")
        return "This workflow was stopped.";
      if (!projects.enabled().has(sourceId)) return notInDucky;
      if (!merging(now, sourceId)) return "You merge this pull request.";
      const held = whyHeld(now);
      if (held) return held;
      if (isImproving(now))
        return "The author still corrects improvements, so Ducky checks the work again after that.";
      if (isNewer(stores.local.findings(run.id), check.at))
        return "A review in Ducky changed since the final check, so Ducky checks it again.";
      if (plans.paused()) return pausedNote;
      // The Mac can sleep between two reads.
      if (Date.now() - checkedAt > fresh)
        return "The last look took too long, so Ducky checks again.";
      return (
        whyOff(sourceId, step) ??
        (isMended(run.pull!, catalog)
          ? "An agent is fixing this pull request."
          : undefined)
      );
    };
    try {
      // The repair is what the branch waits for.
      if (!run.repair) {
        const health = await services
          .readHealth(repository)
          .catch(() => "unread" as const);
        // A merge used this answer, so a broken branch that holds it gets its notice.
        if (health && health !== "unread")
          stores.pages.decidedHealth(repository, Date.now());
        if (health === "unread")
          return later(
            "Ducky could not read the checks of the default branch.",
          );
        const reason = health && holdsMerges(health);
        if (reason) {
          heldAt.set(run.id, Date.now());
          return { wait: wait(step, reason) };
        }
      }
      const refused = await mergeChecked(
        services,
        merges,
        run.pull!.url,
        check,
        {
          ...{ taskId: run.taskId, mergedAt, stopped },
          onlyYou: () => whyOnlyYou(run, check, repository),
          guarded: () => [
            ...checks.mergingOf(sourceId).guarded,
            // They decide how every later agent chooses, also before they exist.
            ...projects
              .list()
              .filter((p) => p.sourceId === sourceId)
              .flatMap((p) => Object.values(stores.compass.pathsOf(p.id))),
          ],
          begin: () =>
            workflows.note(run.id, check, {
              ...{ kind: "merging", at: new Date().toISOString() },
            }),
        },
      );
      if (!refused) return "merged";
      return refused.passes ? later(refused.reason) : { asks: refused.reason };
    } finally {
      release();
    }
  }

  // The owner decides about the last check.
  function ask({ change, result, run }: Round, reason: string) {
    const now = workflows.run(run.id)!;
    if (workflows.note(run.id, lastCheck(now)!, asked(reason)))
      change({ kind: "ready", ...result });
  }

  // Starts an agent of the final check. One that cannot start asks the owner.
  async function startFinal(
    round: Round,
    step: Omit<ApprovedLaunch, "requestId">,
    requestId: string,
    pull: Pull,
    failed: string,
    to?: Listener,
  ) {
    const { catalog, change, checkedAt, facts, run } = round;
    const next = await startStep(
      run,
      { step: "final", pull, findings: [] },
      { ...step, requestId },
      facts.branch!,
      catalog,
      checkedAt,
      to,
      (prompt) => fillFinal(run.id, requestId, prompt, step.profile),
    );
    if (next.kind === "stopped") ask(round, `${failed} ${next.reason}`);
    else change(next);
  }

  // What a crash must not lose. The other starts would pass in front without the queue.
  const atFinal = ({ mark, run }: Round) =>
    mark({ ...wait("final"), queue: queueAt(run, "final") });

  async function check(round: Round, pull: Pull) {
    const { catalog, change, checkedAt, now, run } = round;
    const last = lastCheck(run);
    const state = last && checkState(last);
    const { head, into } = pull;
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project) return;
    // Also for what the owner approved before these rules.
    const tasks = services.writtenTasks(run.taskId);
    const check = currentCheck(run, project, into, tasks);
    // Before the start, so that a crash cannot start another one.
    const requestId =
      state?.kind === "checking" ? last!.requestId : randomUUID();
    atFinal(round);
    workflows.addCheck(run.id, {
      ...{ requestId, head: head!, base: into ?? "", at: now, events: [] },
    });
    const failed = "The final check did not start.";
    const to = await talking.ready(
      ...([run, "final", offAt("final"), catalog, checkedAt] as const),
    );
    if ("next" in to)
      return to.next.kind === "stopped"
        ? ask(round, `${failed} ${to.next.reason}`)
        : change(to.next);
    return startFinal(round, check, requestId, pull, failed, to);
  }

  async function send(round: Round, pull: Pull) {
    const { catalog, change, checkedAt, facts, now, run } = round;
    const last = lastCheck(run);
    const state = last && checkState(last);
    const { final } = run.next;
    atFinal(round);
    let sent = state;
    if (sent?.kind === "back") {
      const to = final![sent.to] ? sent.to : "author";
      sent = { kind: "sent", at: now, to, requestId: randomUUID() };
      if (!workflows.note(run.id, last!, sent)) return;
    }
    if (sent?.kind !== "sent") return;
    const asks = sent.text === undefined ? askOf(last!) : undefined;
    const reviewer = reviewerAsked(run, last!, sent);
    if (reviewer) {
      const failed = "Ducky could not ask the reviewer.";
      const approved = {
        ...{ ...reviewer, requestId: sent.requestId },
        // It never shares a worktree, where another agent can work since.
        prompt: fillWorktree(reviewer.prompt, "new"),
      };
      const { requestId, ...step } = approved;
      if (!run.next.local)
        return startFinal(round, step, requestId, pull, failed);
      const next = await startLocal(
        run,
        { step: "final", commit: pull.head! },
        approved,
        ...([facts.branch!, catalog, checkedAt] as const),
        (prompt) => fillFinal(run.id, sent.requestId, prompt, approved.profile),
      );
      return next.kind === "stopped"
        ? ask(round, `${failed} ${next.reason}`)
        : change(next);
    }
    return startFinal(
      round,
      final![sent.to] ?? final!.author,
      sent.requestId,
      pull,
      asks
        ? "Ducky could not ask for the proof."
        : sent.text === undefined
          ? "Ducky could not send the work back."
          : "Ducky could not send your answer.",
    );
  }

  async function merge(round: Round) {
    const { catalog, change, checkedAt, facts, pull, run } = round;
    const last = lastCheck(run);
    const project = projects.list().find((p) => p.id === run.projectId);
    if (!project) return;
    atFinal(round);
    const ended = await mergeNow(
      ...([{ ...run, pull }, last!, project] as const),
      ...([facts.final!, facts.branch!, catalog, checkedAt] as const),
    );
    if (ended !== "merged") {
      if (services.limits.held()) return change(wait("final", noCode));
      return "asks" in ended ? ask(round, ended.asks) : change(ended.wait);
    }
    const now = workflows.run(run.id)!;
    const event = mergeOf(now, last!.head);
    return event && settleMerged(now, event);
  }

  // What the owner does with the last check, instead of merging.
  function answerCheck(
    run: Run,
    request:
      | Extract<WorkflowRequest, { type: "reply" | "recheck" }>
      | {
          type: "replace";
          check: string;
          answer: NonNullable<Check["answer"]>;
        },
    talk?: true,
  ) {
    const last = lastCheck(run);
    const state = last && checkState(last);
    if (
      run.dismissed ||
      run.state.kind !== "ready" ||
      last?.requestId !== request.check ||
      !(state?.kind === "merge" || state?.kind === "asks")
    )
      return changed();
    const at = new Date().toISOString();
    const event: CheckEvent =
      request.type === "reply"
        ? {
            ...{ kind: "sent", at, to: "author", requestId: randomUUID() },
            ...{ text: request.text, talk },
          }
        : {
            ...{ kind: "again", at, talk },
            text: request.type === "recheck" ? request.text : undefined,
          };
    const unsure = run.unsure?.filter((step) => step !== "final");
    const more = {
      ...{ state: resumedState("final"), seen: undefined },
      // CI can run again for the same commit, and has its whole time again.
      seenHead: undefined,
      // As with Resume, the owner looked at it.
      unsure: unsure?.length ? unsure : undefined,
    };
    // Nobody checks the same commit again. The new answer counts from now, as any other.
    const replaced: Check | undefined =
      request.type === "replace"
        ? {
            ...{ requestId: randomUUID(), head: last.head, base: last.base },
            ...{ at, answer: { ...request.answer, at }, events: [] },
          }
        : undefined;
    return workflows.note(run.id, last, event, more, replaced)
      ? ok()
      : changed();
  }

  // The owner tried what only they can check, also when the task is over.
  const setTried = (run: Run, check: string) =>
    toTryOf(run) && lastCheck(run)!.requestId === check
      ? (workflows.setTried(run.id, check), ok())
      : changed();
  return {
    answerCheck,
    check,
    merge,
    mergesFor,
    send,
    setTried,
    settleMerged,
    factsOf,
  };
}

export type Final = ReturnType<typeof createFinal>;
