import { isSuspended } from "../shared/waiting.ts";
import { hasCode } from "../shared/tasks.ts";
import { pausedReason } from "../shared/services.ts";
import { isDeepStrictEqual } from "node:util";
import { checkState, lastCheck } from "../shared/final.ts";
import {
  chiefOf,
  choiceOf,
  letsChief,
  noChief,
  rowAfter,
} from "../shared/blocked.ts";
import { fixOf, isImproving } from "../shared/improvements.ts";
import { type WorkEdit } from "../shared/edits.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { isTeamId } from "../shared/schema/team.ts";
import {
  stepId,
  type Run,
  type RunState,
  type StepId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import {
  canResume,
  canStop,
  isWatching,
  showRun,
} from "../shared/workflows-runs.ts";
import { type Agents } from "./agents.ts";
import { mergeOf } from "./final.ts";
import { createCompletions } from "./completions.ts";
import { undecided as openDesigns } from "./decisions.ts";
import { createStacks, resumeEarly } from "./early-stacks.ts";
import { createEarly, createUpdates } from "./early-updates.ts";
import { type DesignEngine } from "./designs.ts";
import { createLate } from "./late.ts";
import { notInDucky } from "./messages.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import {
  createImprovements,
  giveBack,
  improvedOnce,
  resumeImproved,
} from "./improvements.ts";
import { createReturns } from "./returns.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { type Slots } from "./slots.ts";
import { toStart } from "./slots-launchers.ts";
import { type Stores } from "./storage/index.ts";
import {
  git as unreadGit,
  isAtWork,
  isStarted,
  noCode,
  still,
  stop,
  wait,
} from "./turns.ts";
import { createTalking } from "./talking.ts";
import { type Talks } from "./talks.ts";
import { createUnblock } from "./unblock.ts";
import { createTurns } from "./workflows-agents.ts";
import { createChoice } from "./workflows-choice.ts";
import { createConflicts } from "./workflows-conflicts.ts";
import { decide } from "./workflows-decide.ts";
import { createFacts } from "./workflows-facts.ts";
import { createFinal } from "./workflows-final.ts";
import { createFindings } from "./workflows-findings.ts";
import { createHere } from "./workflows-here.ts";
import { createPulls } from "./workflows-pulls.ts";
import { createQuestions } from "./workflows-questions.ts";
import { createReviews, reviewedAs } from "./workflows-reviews.ts";
import { createStarts, type Outside } from "./workflows-starts.ts";
import { changed, endTask, queueAt, withTime } from "./workflows-states.ts";
import { limitWait, waitsAt } from "./workflows-waits.ts";
import {
  type Decided,
  type Decision,
  type Next,
  type Pull,
  type Round,
  type Waiting,
} from "./workflows-types.ts";
import { createWatch } from "./workflows-watch.ts";
import { workAt } from "./works.ts";
import { alone } from "./worktrees.ts";

export function createWorkflows(
  services: Services,
  stores: Stores,
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  // What the pages share.
  overview: () => Promise<Snapshot>,
  // Where an agent on this Mac reaches Ducky.
  address: () => string,
  // Ducky merged a pull request by itself.
  merged: () => void,
  talks: Talks,
  lastSeen: Parameters<typeof createCompletions>[2]["lastSeen"],
  designers: Pick<DesignEngine, "follow" | "isWritten" | "leave">,
  does?: Outside,
) {
  const { bots, checks, designs, projects, team, workflows } = stores;

  // When the default branch or the limit of the code service last held back each
  // workflow. That time does not count as a wait that lasts too long.
  const heldAt = new Map<string, number>();
  const turns = createTurns(services, stores);
  const { turnOf } = turns;
  const starts = createStarts(services, stores, slots, {
    ...{ address, directory, does, linkedAgents, projectSnapshot },
  });
  const {
    catalogAndAgents,
    launchFor,
    offAt,
    start,
    startLocal,
    startStep,
    unchecked,
    wasStarted,
  } = starts;

  const talking = createTalking(stores, talks, {
    ...{ address, directory, launchFor, services, start, turnOf },
  });
  const pulls = createPulls(services, stores, turnOf);
  const { accept, branchesFor, openingByHand } = pulls;
  const conflicts = createConflicts(stores);
  const { fixesOf, nextFix } = conflicts;
  const early = createEarly(services, stores, pulls);
  const updates = createUpdates(services, stores, starts);
  const stacks = createStacks(
    ...([services, stores, pulls, conflicts, early, updates] as const),
  );
  const onMac = createHere(
    ...([services, stores, { branchesFor, openingByHand }, early] as const),
    stacks,
  );
  const { endHere, lookingHere, noteEnd } = onMac;
  const { chooseAgain, chooseFirst, dropChoice } = createChoice(
    ...([services, stores] as const),
    { address, launchFor, start, talking, turnOf },
  );
  const reviewing = createReviews(services, stores, {
    ...{ chooseFirst, directory, startLocal, turnOf, wasStarted },
  });
  const {
    bringBack,
    followReviewers,
    goingOn,
    idleReviewers,
    renewReviewers,
    reviewHere,
    startAnyway,
    startReviews,
  } = reviewing;
  const findings = createFindings(stores, { accept, startLocal, wasStarted });
  const { fixHere, goOnWithout, setReplaced } = findings;
  const final = createFinal(
    services,
    stores,
    { address, directory, heldAt, merged, talking, turnOf },
    starts,
    conflicts,
  );
  const { answerCheck, check, merge, mergesFor, send, setTried, settleMerged } =
    final;

  const returns = createReturns(services, stores);
  const improving = createImprovements(services, stores, starts);

  const unblock = createUnblock(services, stores, {
    ...{ launchFor, start, turnOf, address, talking },
  });

  const ending = createCompletions(services, stores, {
    ...{ address, launchFor, mergesFor, start, talking, turnOf },
    ...{ completed: merged, lastSeen, recent: overview },
  });
  const { readFacts } = createFacts(
    ...([services, stores, turnOf, pulls, conflicts, onMac] as const),
    ...([reviewing, final, early] as const),
  );
  const questions = createQuestions(stores, designers, { turnOf, unblock });
  const {
    advanceDesign,
    answerBlocked,
    asksInTask,
    mayAsk,
    noteWaiting,
    settleBlocked,
  } = questions;
  const watch = createWatch(services, stores, overview, {
    ...{ branchesFor, endHere, fixesOf, settleMerged },
  });
  const { retire, woken } = watch;
  const late = createLate(services, stores);

  // A pause of its code. It then waits, and nothing is read or decided. The next check
  // after the pause goes on. A pause of the tasks holds only the launches that read one.
  function isPaused({ id, projectId, state }: Run) {
    const project = projects.list().find((p) => p.id === projectId);
    const note = project && pausedReason(project, "code");
    if (note && state.kind === "waiting" && state.note !== note)
      workflows.change(id, { state: { ...state, note, you: undefined } });
    return !!note;
  }

  async function advance(run: Run, catalog: Catalog): Promise<void> {
    const checkedAt = Date.now();
    const back = await returns.holds(run.id, catalog, turnOf);
    if (back && "note" in back) {
      const { step } = run.state as Extract<RunState, { step: StepId }>;
      const state = wait(step, back.note);
      if (!isDeepStrictEqual(run.state, state))
        workflows.change(run.id, { state: withTime(state), waits: undefined });
      return;
    }
    const facts = await readFacts(run, catalog);
    const given = giveBack(run, facts);
    if (given) {
      workflows.change(run.id, given);
      return advance(workflows.run(run.id)!, catalog);
    }
    // The time until the code service answers again does not count as a wait that lasts
    // too long.
    if (services.limits.held()) heldAt.set(run.id, checkedAt);
    let { decision, result }: Decided =
      back && !facts.pull && !facts.project
        ? {
            decision: {
              ...stop("code", back.why),
              ...{ blocked: "code", onlyYou: back.you },
            },
          }
        : decide(run, facts);
    // Undefined when the workflow goes on as without the Chief of Staff.
    const unblocked = async (decision: Decision) => {
      const next = await unblock(run, decision, facts, catalog, checkedAt);
      run = workflows.run(run.id)!;
      return next;
    };
    const blocked = await unblocked(decision);
    while (
      !blocked &&
      (decision.kind === "note" || decision.kind === "committed")
    ) {
      // Its agent answered, or the owner acted, since this check began.
      if (decision.kind === "note") {
        if (!workflows.note(run.id, lastCheck(run)!, decision.event)) return;
      } else {
        const now = workflows.run(run.id)!;
        if (now.dismissed || now.state.kind === "stopped") return;
        const local = { ...now.local, ...decision.work };
        workflows.change(run.id, { local });
      }
      run = workflows.run(run.id)!;
      // Work that stays on this Mac can end with this commit, so Git says more now.
      if (run.next.local?.stays && !facts.here) return advance(run, catalog);
      ({ decision, result } = decide(run, facts));
    }
    const here = facts.here !== "unread" ? facts.here?.pull : undefined;
    // Before the state says that it is finished.
    if (here && (run.result || result)) {
      const { sourceId } = projects.list().find((p) => p.id === run.projectId)!;
      await noteEnd(run, sourceId, here);
      run = workflows.run(run.id)!;
    }
    if (decision.kind === "same") return;
    const pull =
      facts.pull && facts.pull !== "unread"
        ? { number: facts.pull.number, url: facts.pull.url }
        : run.pull;
    // With its pull request open, how the agent that wrote it ended says nothing more.
    const isOver = (id: Exclude<StepId, "review">) => {
      // Its agent ended without the code, because the design cannot work.
      if (id === "code" && back && !pull) return false;
      if (id === "commit") return !!run.local?.commit;
      if (id === "update") return !!run.early?.end;
      // The end of a correction of improvements is not the one of the approved fix.
      if (
        id === "fix" &&
        !run.next.local &&
        run.next.fix?.requestId !== fixOf(run)
      )
        return false;
      // A late review gets another message.
      if (
        id === "fix" &&
        run.next.local &&
        facts.reviews.some(({ turn }) => turn.kind === "none" || isAtWork(turn))
      )
        return false;
      const turn = facts.turns[id];
      return (
        turn.kind === "done" ||
        (!!pull &&
          (id === "code" || id === "open") &&
          turn.kind === "unsure" &&
          turn.rested)
      );
    };
    const done = stepId.options.filter(
      (id) =>
        // Conflicts and final checks can come again, and each reviewer ends by itself.
        id !== "conflicts" &&
        id !== "final" &&
        (run.done?.includes(id) || (id !== "review" && isOver(id))),
    );
    const now = new Date().toISOString();
    const reviews = { ...run.reviews };
    for (const { requestId, turn } of facts.reviews) {
      if (!requestId) continue;
      const reviewed = reviewedAs(turn, reviews[requestId], now);
      if (reviewed) reviews[requestId] = reviewed;
      else delete reviews[requestId];
    }
    // Every fix until now is over when the decision is about something else.
    const settled =
      decision.kind === "start" ||
      !("step" in decision && decision.step === "conflicts")
        ? facts.fixes?.length
        : undefined;
    // Something else can hold back a start that waited for a place. It then holds back
    // no other one, and keeps its rank.
    const ranked = (given: Next): Next => {
      const next =
        given.kind === "waiting" && given.note === noCode
          ? { ...given, note: unchecked() }
          : given;
      if (next.kind !== "waiting" || next.queue || next.you) return next;
      const queue = queueAt(run, next.step);
      const now = { ...run, state: next, ...(settled && { settled }) };
      return queue && toStart(now, stores).length
        ? { ...next, queue: { since: queue.since } }
        : next;
    };
    const wasHeld = isSuspended(run.state);
    const save = (next: Next, waits: Run["waits"], dismissed?: true) =>
      workflows.change(run.id, {
        state: withTime(next),
        waits,
        // Only once it goes on, because each change makes the pages read again.
        ...(wasHeld &&
          !isSuspended(next) && {
            heldUntil: now,
          }),
        // Nothing was read when its project does not answer.
        ...(facts.reviews.length && { reviews }),
        ...(pull && { pull }),
        ...(done.length && { done }),
        ...(settled && { settled }),
        ...(facts.final && {
          seenHead: {
            commit: (here ?? (facts.pull as Pull)).head!,
            at: new Date(facts.final.seenAt).toISOString(),
          },
        }),
        ...{ result, dismissed, seen: undefined },
        // Forgotten once the step goes on, or once it waits for the owner.
        ...((decision.kind !== "waiting" || decision.you) && {
          again: undefined,
        }),
        ...(result && { late: undefined }),
        ...(result && improvedOnce(run, facts)),
      });
    const change = (given: Next, dismissed?: true) => {
      const { next, waits } = limitWait(
        ...([run, ranked(given), facts] as const),
        () => projects.launchesOfRun(run),
        { ended: !!result, merges: decision.kind === "merge" },
      );
      save(next, waits, dismissed);
    };
    // Where it is just before Ducky does something, which a crash must not lose. The time of
    // a wait only counts once Ducky knows what came of it.
    const mark = (next: Waiting) => save(ranked(next), waitsAt(run, next.step));
    if (blocked || decision.kind === "note") return blocked && change(blocked);
    const round: Round = {
      get run() {
        return run;
      },
      set run(now) {
        run = now;
      },
      ...{
        facts,
        catalog,
        checkedAt,
        now,
        reviews,
        result,
        pull,
        change,
        mark,
      },
    };
    dropChoice(round);
    // Before a commit that no reviewer reads is final, whom it needs after all.
    const last = lastCheck(run);
    const finishes =
      decision.kind === "check"
        ? !last || checkState(last).kind !== "checking"
        : decision.kind === "ready" &&
          !run.next.final &&
          run.state.kind !== "ready";
    const work =
      decision.kind === "check"
        ? decision.pull
        : (here ?? (facts.pull !== "unread" ? facts.pull : undefined));
    const again = finishes && work && (await chooseAgain(round, work));
    if (again && "next" in again) return change(again.next);
    if (again) {
      bringBack(run, again.back);
      return advance(workflows.run(run.id)!, catalog);
    }
    switch (decision.kind) {
      case "over": {
        if (facts.here) {
          endHere(run, "branch");
          return;
        }
        const { pull } = facts;
        const event =
          pull && pull !== "unread" && pull.state === "MERGED"
            ? mergeOf(run, pull.head)
            : undefined;
        if (event) return settleMerged(run, event);
        if (pull && pull !== "unread" && pull.state === "MERGED")
          endTask(stores, run);
        return change(stop(decision.step, decision.reason), true);
      }
      case "check":
        return check(round, decision.pull);
      case "send":
        return send(round, decision.pull);
      case "merge":
        return merge(round);
      case "start":
        // A crash during the start must not lose what the steps ended with.
        if (decision.step === "conflicts" || decision.step === "review")
          mark({
            ...wait(decision.step),
            // The other starts would pass in front without it.
            queue: queueAt(run, decision.step),
          });
        if (decision.step === "review") {
          const { pull } = decision;
          const held = await chooseFirst(round, pull);
          if (held) return change(held);
          // The owner can also stop it between two starts.
          const { next, failed } = await startReviews(run, facts, (approved) =>
            startStep(
              ...([run, decision, approved] as const),
              ...([facts.branch!, catalog, checkedAt] as const),
            ),
          );
          if (failed) reviews[failed] = { end: "failed", at: now };
          return change(next);
        }
        const approved =
          decision.step === "fix"
            ? run.next.fix!
            : decision.step === "conflicts"
              ? nextFix(run)
              : undefined;
        const next = await (isImproving(run) && decision.step === "fix"
          ? improving.start(round, decision.pull)
          : startStep(
              ...([run, decision, approved] as const),
              ...([facts.branch!, catalog, checkedAt] as const),
            ));
        return change(
          (next.kind !== "ready" && (await unblocked(next))) || next,
        );
      case "local": {
        if (decision.step === "review") return reviewHere(round);
        if (decision.step === "update")
          return updates.sendUpdate(round, decision);
        const next = await fixHere(round, decision);
        const sent = round.run.local?.sends?.at(-1);
        // The message could not start, so a reviewer that waits still can.
        return decision.during &&
          !(sent && projects.assignment(sent.requestId)) &&
          !facts.reviews.every(isStarted) &&
          workflows.run(run.id)?.state.kind === "waiting"
          ? reviewHere(round)
          : change(next);
      }
      case "stack": {
        const next = await stacks.act(round, decision);
        if (!next) return;
        if (next !== "again") return change(next);
        run = workflows.run(run.id)!;
        // The owner can have stopped it meanwhile.
        if (run.state.kind === "waiting") return advance(run, catalog);
        return;
      }
      case "updated": {
        if (!(await updates.finish(run, decision.end)))
          return change(still(run, "update", unreadGit));
        run = workflows.run(run.id)!;
        // What follows is about the commits that the branch has now. The owner can have
        // stopped it meanwhile.
        return run.early?.end && advance(run, catalog);
      }
      case "committed":
        return;
      default:
        return change(decision);
    }
  }

  // The next check continues it. It decides again from everything that is true then.
  function resume(run: Run, at?: string, idle?: Set<string>, again?: true) {
    const { id, state } = run;
    // Another click was first.
    if (!run.dismissed && state.kind !== "stopped") return ok();
    if (!canResume(run))
      return refuse(
        409,
        "This workflow ended, so it cannot continue. Start an agent on the task instead.",
      );
    if (at && state.kind === "stopped" && state.at !== at)
      return refuse(409, "This workflow changed. Check it again.");
    const project = projects.list().find((p) => p.id === run.projectId);
    if (project && !hasCode(project) && !run.next.local?.stays)
      return refuse(
        409,
        "This workflow ends in a pull request, and its project has no code service now. Start an agent on the task instead, or choose one for Code in the services of the project.",
      );
    const resumed = resumeImproved(run);
    workflows.resume(id, again);
    if (resumed) workflows.change(id, resumed);
    // The branch says if the merged code is there. Without it, its agent gets it again.
    if (run.early && "step" in state && state.step === "update")
      workflows.change(id, { early: resumeEarly(run.early) });
    if (idle) renewReviewers(workflows.run(id)!, idle);
    return ok();
  }

  function setMerging({
    sourceId,
    ...request
  }: Extract<WorkflowRequest, { type: "merging" | "guard" }>) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    if (request.type === "guard") {
      checks.setGuarded(sourceId, request.guarded);
      return ok();
    }
    const { answering, by } = request;
    const refused = answering && setAnswering({ sourceId, by: answering });
    if (refused && refused.status !== 200) return refused;
    checks.setMerger(sourceId, by);
    return ok();
  }

  // Whether a project of this team gets answers when the team says so, because it has no
  // choice of its own.
  function wouldAnswer(
    sourceId: string,
    of: string,
    follows: ReturnType<typeof team.follows>,
  ) {
    const { final, on } = workflowOf(workflows.list(), sourceId);
    return (
      on &&
      follows.some((f) => f.sourceId === sourceId && f.team === of) &&
      !choiceOf(checks.answering(), sourceId) &&
      !!chiefOf(bots.list(), sourceId, final)
    );
  }

  function setAnswering({
    sourceId,
    by,
    named = [],
  }: Omit<Extract<WorkflowRequest, { type: "answering" }>, "type">) {
    const isTeam = isTeamId(sourceId);
    if (
      isTeam
        ? by === "team" || !team.teams().some((t) => t.id === sourceId)
        : !projects.enabled().has(sourceId)
    )
      return refuse(403, notInDucky);
    const follows = team.follows();
    if (by === "team" && !follows.some((f) => f.sourceId === sourceId))
      return refuse(
        409,
        "This project follows no team. Choose who answers in this project.",
      );
    const { final } = workflowOf(workflows.list(), sourceId);
    // The projects of a team without one stay with the owner.
    if (letsChief(by) && !isTeam && !chiefOf(bots.list(), sourceId, final))
      return refuse(409, noChief);
    // One of them can have got its Chief of Staff on another device since.
    const unnamed =
      isTeam && letsChief(by)
        ? projects
            .list()
            .find(
              (p) =>
                !named.includes(p.sourceId) &&
                wouldAnswer(p.sourceId, sourceId, follows),
            )
        : undefined;
    if (unnamed)
      return refuse(
        409,
        `The Chief of Staff would now answer in ${unnamed.name} too. Check the list, then choose again.`,
      );
    checks.setAnswerer(sourceId, by);
    if (rowAfter(follows, sourceId, by)?.first)
      checks.setFirstAnswerer(sourceId);
    return ok();
  }

  function setApproving({
    sourceId,
    by,
  }: Omit<Extract<WorkflowRequest, { type: "approving" }>, "type">) {
    if (!projects.enabled().has(sourceId)) return refuse(403, notInDucky);
    const { final } = workflowOf(workflows.list(), sourceId);
    if (letsChief(by) && !chiefOf(bots.list(), sourceId, final))
      return refuse(409, noChief);
    checks.setApprover({ sourceId, by });
    return ok();
  }

  return {
    turnOf,
    // Also for the design of a task, which comes before its workflow.
    ...{ start, launchFor, talking, returns },
    async tick(listed: typeof directory) {
      const list = workflows
        .runs()
        .filter((run) => !run.dismissed || goingOn(run).length);
      const ends = ending.open();
      const unread = () =>
        process.stderr.write("Ducky could not check a result.\n");
      await Promise.all(
        ends.rest.map(({ id }) =>
          alone("workflow " + id, () => ending.look(id)).catch(unread),
        ),
      );
      const open = openDesigns(stores).filter(mayAsk);
      if (
        !list.length &&
        !open.length &&
        !ends.moves.length &&
        !talking.hasUnsettled()
      )
        return;
      // Also confirms the launches whose agent a tool lists late.
      const { catalog } = await catalogAndAgents(listed);
      const lookHere = lookingHere();
      const awake = await woken(list, lookHere);
      await Promise.all([
        ...open.map(({ build, id }) =>
          alone("workflow " + build.requestId, async () => {
            const design = designs.get(id);
            if (design) await advanceDesign(design, catalog);
          }),
        ),
        ...list.map(({ id }) =>
          alone("workflow " + id, async () => {
            const run = workflows.run(id);
            if (!run) return;
            if (goingOn(run).length) await followReviewers(run, catalog);
            // Its agent found nothing to change, or waits for the owner.
            if (run.dismissed || ending.holds(id, catalog) || isPaused(run))
              return;
            await talking
              .first(...([run, offAt("final"), catalog, Date.now()] as const))
              .catch(() => {});
            const moved = await late.follow(run, lookHere).catch(() => {});
            const now = workflows.run(id)!;
            await (now.state.kind === "waiting" || awake.has(id) || moved
              ? advance(now, catalog)
              : retire(now, lookHere).catch(() => {}));
          }),
        ),
      ]);
      await Promise.all(
        ends.moves.map(({ id }) =>
          alone("workflow " + id, () =>
            ending.advance(id, catalog, Date.now()),
          ).catch(unread),
        ),
      );
      noteWaiting(catalog);
      // Last, because a step still needs to know how the turn of its message ended.
      await talking.settle(catalog);
    },
    completions: ending,
    asksInTask,
    startTalk: talking.byOwner,
    // Continues a stopped workflow, and tells the agent that stopped to go on. The owner
    // asked for it in the conversation of the task.
    startAgain: (id: string) =>
      alone("workflow " + id, async () => {
        const run = workflows.run(id)!;
        const idle = run.next.local && (await idleReviewers(run));
        return resume(run, undefined, idle, true);
      }),
    // Puts another answer in the place of the last one of the final check. The owner asked
    // for it in the conversation of the task.
    replaceAnswer(
      id: string,
      check: string,
      answer: NonNullable<Check["answer"]>,
    ) {
      const run = workflows.run(id);
      return run
        ? answerCheck(run, { type: "replace", check, answer }, true)
        : changed();
    },
    // With `talk`, the owner asked for it in the conversation of the task.
    handle(
      request: Exclude<
        WorkflowRequest,
        WorkEdit | { type: "refining" | "stacking" }
      >,
      talk?: true,
    ) {
      if (request.type === "answering") return setAnswering(request);
      if (request.type === "approving") return setApproving(request);
      if ("sourceId" in request) return setMerging(request);
      const { id, type } = request;
      const run = workflows.run(id);
      // It can still be at its design.
      if (type === "answer" && workAt(stores, id))
        return alone("workflow " + id, async () =>
          workAt(stores, id) ? answerBlocked(id, request, talk) : changed(),
        );
      if (!run) return refuse(404, "This workflow is no longer available.");
      if (type === "nothingLeft")
        return alone("workflow " + id, async () =>
          settleBlocked(id, request, talk),
        );
      if (type === "resume")
        return run.next.local
          ? alone("workflow " + id, async () => {
              const now = workflows.run(id)!;
              return resume(now, request.at, await idleReviewers(now));
            })
          : resume(run, request.at);
      if (type === "done")
        return alone("workflow " + id, async () =>
          endHere(workflows.run(id)!, "you"),
        );
      if (type === "replaced") return setReplaced(id, request.finding);
      if (type === "improve")
        return alone("workflow " + id, async () =>
          improving.ask(id, request.findings),
        );
      if (type === "resend" || type === "anyway")
        return alone("workflow " + id, async () => goOnWithout(id, request));
      // After a check that runs, which knows nothing of it and could start a merge.
      if (type === "review")
        return alone("workflow " + id, async () =>
          startAnyway(id, request.requestId),
        );
      if (request.type === "tried") return setTried(run, request.check);
      if ("check" in request) return answerCheck(run, request, talk);
      if (run.dismissed) return ok();
      const shown = showRun(run);
      if (type === "stop" ? !canStop(shown) : run.state.kind === "waiting")
        return changed();
      if (run.state.kind === "waiting")
        workflows.change(id, {
          state: withTime(stop(run.state.step, "You stopped it.")),
          dismissed: true,
        });
      else if (type === "dismiss" && isWatching(shown)) workflows.see(id);
      else workflows.dismiss(id);
      return ok();
    },
  };
}

export type WorkflowEngine = ReturnType<typeof createWorkflows>;
