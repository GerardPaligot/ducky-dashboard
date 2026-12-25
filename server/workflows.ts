import { botsOf } from "../shared/bots.ts";
import { openThreads } from "../shared/findings.ts";
import { justLaunched, launchBranch } from "../shared/launch.ts";
import { hasRested } from "../shared/launches.ts";
import { planLimits } from "../shared/plans.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import {
  author,
  stepId,
  type Run,
  type RunState,
  type StepId,
  type TriggerId,
  type WorkflowRequest,
} from "../shared/schema/workflows.ts";
import {
  fillBlanks,
  misfit,
  triggers,
  unresolved,
} from "../shared/workflows.ts";
import { type Agents } from "./agents.ts";
import { launch, type Planning } from "./launch.ts";
import { findLinked } from "./linked.ts";
import { uncheckedTools } from "./messages.ts";
import { hasBranch, type Catalog } from "./orchestrators/index.ts";
import { nothingToSend, publish } from "./publish.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { openingOf, silent, type Slots } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

// What became of the agent of a step.
export type Turn =
  // The step was never started.
  | { kind: "none" }
  // Or it may work, or it did not start yet. `unread` when its tool does not answer.
  | { kind: "working"; note?: string; unread?: true }
  // `rested` once GitHub has had the time to show its work.
  | { kind: "done"; rested: boolean }
  // It is at rest, and its tool cannot tell how it ended.
  | { kind: "unsure"; rested: boolean; note: string }
  // It will not finish the step. `gone` when its tool does not have it any more.
  | { kind: "lost"; reason: string; gone?: true };

type Pull = {
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  head?: string;
  draft?: boolean;
};

type Found = {
  head: string;
  // The robot comments that can be sent.
  open: number[];
  unresolved: number;
  // An agent already answered one of them.
  answered: boolean;
  // The text of the review has some, which have no thread.
  inText: boolean;
};

// "unread" when GitHub did not answer.
export type Facts = {
  now: number;
  // Why nothing can be known about its project.
  project?: { gone: boolean; reason: string };
  turns: Record<StepId, Turn>;
  // Absent when there is none.
  pull?: Pull | "unread";
  // The commit that the review is about.
  reviewed?: string;
  // Only once a review, or its fix, ended.
  findings?: Found | "unread";
};

type Waiting = Extract<RunState, { kind: "waiting" }>;

type Stopped = Omit<Extract<RunState, { kind: "stopped" }>, "at">;

// When it ends, `advance` says when.
type Next =
  Waiting | Stopped | Omit<Extract<RunState, { kind: "ready" }>, "at">;

export type Decision =
  | Next
  | { kind: "start"; step: "open" }
  | { kind: "start"; step: TriggerId; pull: Pull; findings: number[] }
  // The owner merged the pull request, so nothing is left to do.
  | { kind: "merged"; step: StepId };

const wait = (step: StepId, note?: string, you?: true): Waiting => ({
  ...{ kind: "waiting", step, note },
  ...(you && { you }),
});

// Nothing could be checked, so what waits for the owner still does.
const still = ({ state }: Pick<Run, "state">, step: StepId, note?: string) =>
  wait(
    step,
    note,
    state.kind === "waiting" && state.step === step ? state.you : undefined,
  );

const stop = (step: StepId, reason: string): Stopped => ({
  ...{ kind: "stopped", step, reason },
});

const withTime = (next: Next): RunState =>
  next.kind === "waiting" ? next : { ...next, at: new Date().toISOString() };

const github = "Ducky cannot check GitHub.";

const goneFrom = (tool: string) => `Its agent is no longer in ${tool}.`;

const outcome = ({ inText, unresolved }: Found) => ({
  kind: "ready" as const,
  // Without a thread, zero would say that the review found nothing.
  open: inText && !unresolved ? undefined : unresolved,
  note: inText
    ? "A review has findings in its text. Read them on the pull request."
    : undefined,
});

// What still holds a step whose agent was started. Undefined once it ended.
function pending(run: Run, step: StepId, turn: Turn) {
  const { state } = run;
  if (turn.kind === "working")
    return turn.unread
      ? // A draft waits for the owner in the step before.
        still(run, state.kind === "waiting" ? state.step : step, turn.note)
      : wait(step, turn.note);
  if (turn.kind === "lost") return stop(step, turn.reason);
  if (turn.kind === "unsure")
    return turn.rested
      ? wait(step, turn.note, true)
      : still(run, step, turn.note);
}

// What a workflow does now. It only reads its arguments.
export function decide(run: Run, facts: Facts): Decision {
  const { createdAt, next, state } = run;
  const { findings, project, pull, reviewed, turns } = facts;
  const at = "step" in state ? state.step : "code";
  if (facts.now - Date.parse(createdAt) > planLimits.days * 86_400_000)
    return stop(at, `${planLimits.days} days have passed.`);
  if (project)
    return project.gone
      ? stop(at, project.reason)
      : still(run, at, project.reason);
  if (pull === "unread") return still(run, at, github);
  if (pull?.state === "MERGED") return { kind: "merged", step: at };
  if (pull?.state === "CLOSED")
    return stop(at, `#${pull.number} was closed without a merge.`);

  if (turns.fix.kind !== "none") {
    const held = pending(run, "fix", turns.fix);
    if (held) return held;
    if (turns.fix.kind === "done" && !turns.fix.rested) return wait("fix");
    if (!findings || findings === "unread") return wait("fix", github);
    return { ...outcome(findings), fixed: true };
  }

  if (turns.review.kind !== "none") {
    const moved = stop(
      at,
      "The pull request has new commits since the review started.",
    );
    if (pull && pull.head !== reviewed) return moved;
    const held = pending(run, "review", turns.review);
    if (held) return held;
    if (!next.review?.comments)
      return {
        kind: "ready",
        note: "The review is in the answer of its agent.",
      };
    if (!pull || !findings || findings === "unread") return wait(at, github);
    if (findings.head !== reviewed) return moved;
    const { open } = findings;
    // GitHub can show a new comment late.
    if (!open.length && turns.review.kind === "done" && !turns.review.rested)
      return wait("review");
    if (!open.length || !next.fix) return outcome(findings);
    // Only a fix that Ducky does not remember can have done it.
    if (findings.answered)
      return stop("fix", "An agent already answered the findings.");
    if (!next.fix.bot && turns.code.kind === "working")
      return wait("fix", "The agent that wrote the code is working.");
    return { kind: "start", step: "fix", pull, findings: open };
  }

  // The message goes to the agent that wrote the code.
  const asked = turns.open.kind !== "none";
  const code = asked ? turns.open : turns.code;
  const step = pull
    ? next.review
      ? "review"
      : "open"
    : asked || at === "open"
      ? "open"
      : "code";
  // With its pull request open, how it ended says nothing more.
  const past = code.kind === "unsure" || (code.kind === "lost" && code.gone);
  const held = !(pull && past) && pending(run, step, code);
  if (held) return held;
  if (!pull) {
    if (!next.open || asked) {
      // GitHub can show a new pull request late. While the owner is asked, nothing
      // happened since.
      if (
        at === "open" &&
        !("you" in state) &&
        !("rested" in code && code.rested)
      )
        return wait("open");
      return wait(
        "open",
        asked
          ? "The agent opened no pull request. Read its answer."
          : "Choose Open PR.",
        true,
      );
    }
    return { kind: "start", step: "open" };
  }
  if (pull.draft)
    return wait(
      "open",
      `#${pull.number} is a draft. Mark it ready for review.`,
      true,
    );
  return next.review
    ? { kind: "start", step: "review", pull, findings: [] }
    : { kind: "ready" };
}

// A tool can report an agent at rest just before it records how the turn ended.
const settling = 60_000;

// How long the facts can be trusted. The Mac can also sleep before the start.
const fresh = 60_000;

export function createWorkflows(
  services: Services,
  stores: Stores,
  slots: Slots,
  linkedAgents: Agents["linkedAgents"],
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
) {
  const { bots, projects, workflows } = stores;

  async function turnOf(
    record: Assignment | undefined,
    catalog: Catalog,
    // Whether it was seen to end well.
    before?: boolean,
  ): Promise<Turn> {
    if (!record) return { kind: "none" };
    const { agentId, createdAt, existingAgentId, orchestrator } = record;
    const tool = orchestratorNames[orchestrator];
    const working = (note?: string): Turn => ({ kind: "working", note });
    const lost = (reason: string): Turn => ({ kind: "lost", reason });
    const gone: Turn = {
      ...{ kind: "lost", gone: true },
      reason: goneFrom(tool),
    };
    const unconfirmed = lost(
      `The start was not confirmed, so Ducky does not try again. Check ${tool}.`,
    );
    if (silent(catalog, orchestrator))
      return {
        ...{ kind: "working", unread: true },
        note: `Ducky cannot check ${tool}.`,
      };
    const id = agentId ?? existingAgentId;
    if (!id) return justLaunched(record) ? working() : unconfirmed;
    const agent = catalog.agents.find((a) => a.id === id);
    if (!agent && before) return { kind: "done", rested: true };
    if (!agent) return justLaunched(record) ? working() : gone;
    const { status, updatedAt } = agent;
    if (status === "running") return working();
    if (status === "waiting") return working("The agent has a question.");
    if (existingAgentId && updatedAt === record.previousUpdate)
      return justLaunched(record) ? working() : unconfirmed;
    if (status === "failed") return lost("The agent failed.");
    const end = Math.max(Date.parse(createdAt), Date.parse(updatedAt));
    const rested = hasRested(end);
    // It can be at rest for a moment before it reads a message.
    if (existingAgentId && Date.now() - Date.parse(createdAt) < settling)
      return working();
    const completed = await services.orchestrators
      .find((o) => o.id === orchestrator)!
      .completed(id)
      .catch(() => null);
    if (completed === null)
      return {
        kind: "unsure",
        rested,
        note: `${tool} cannot tell if the agent finished or was stopped.`,
      };
    if (completed) return { kind: "done", rested };
    return Date.now() - end < settling
      ? working()
      : lost(
          "The agent was stopped, or its tool has no record that it finished.",
        );
  }

  // Only the branch of this workflow leads to its pull request.
  async function readPull(
    { id, pull }: Run,
    repository: string,
  ): Promise<Pull | undefined> {
    const branch = launchBranch(id);
    let known = pull;
    if (!known) {
      let problem: unknown;
      const found = await services
        .readOutcomes(repository, [branch], (error) => (problem = error))
        .get(branch)!;
      if (problem) throw problem;
      const last =
        found.find((p) => p.state === "OPEN") ??
        found.toSorted((a, b) => b.number - a.number).at(0);
      if (!last || last.state !== "OPEN") return last;
      known = last;
    }
    const { number, url } = known;
    const pr = await services.readOpenPR(repository, number);
    if (!pr) {
      const state = await services.readPRState(url);
      if (state === "OPEN") throw Error("Incomplete answer");
      return { number, url, state };
    }
    if (
      pr.branch !== branch ||
      pr.isCrossRepository !== false ||
      !pr.headRefOid
    )
      throw Error("Another pull request");
    return { number, url, state: "OPEN", head: pr.headRefOid, draft: pr.draft };
  }

  async function readFacts(run: Run, catalog: Catalog): Promise<Facts> {
    const { next } = run;
    const none: Turn = { kind: "none" };
    const facts: Facts = {
      now: Date.now(),
      turns: { code: none, open: none, review: none, fix: none },
    };
    const { turns } = facts;
    const project = findLinked(projects, catalog, run.projectId);
    if ("status" in project)
      return {
        ...facts,
        project: { gone: project.status !== 502, reason: project.body.error },
      };
    const of = (step?: { requestId: string }) =>
      step && projects.assignment(step.requestId);
    const review = of(next.review);
    const turn = (step: StepId, record?: Assignment) =>
      turnOf(record, catalog, run.done?.includes(step));
    [turns.code, turns.open, turns.review, turns.fix] = await Promise.all([
      turn("code", projects.assignment(run.id)),
      turn("open", openingOf(run, projects)),
      turn("review", review),
      turn("fix", of(next.fix)),
    ]);
    if (turns.code.kind === "none")
      turns.code = { kind: "lost", reason: "Its agent was never started." };
    const { repository } = project;
    const ended = ({ kind }: Turn) => kind === "done" || kind === "unsure";
    const writer = turns.open.kind === "none" ? turns.code : turns.open;
    if (run.pull || ended(writer) || (writer.kind === "lost" && writer.gone))
      facts.pull = await readPull(run, repository).catch(
        () => "unread" as const,
      );
    const { pull } = facts;
    facts.reviewed = review?.revision;
    if (
      pull &&
      pull !== "unread" &&
      pull.state === "OPEN" &&
      ended(turns.fix.kind === "none" ? turns.review : turns.fix)
    )
      facts.findings = await services
        // Never cached, because the next step starts on this answer.
        .readFindings(repository, pull.number, "", "fresh")
        .then(
          (found) => ({
            head: found.head,
            open: openThreads(found).map((t) => t.id),
            unresolved: unresolved(found),
            answered: openThreads(found).some((t) => t.answered),
            inText: !!found.inText?.includes(review?.revision ?? ""),
          }),
          () => "unread" as const,
        );
    return facts;
  }

  const catalogAndAgents = async () => {
    const catalog = await directory();
    return { catalog, ...(await linkedAgents(catalog)) };
  };

  // The launch or the message of a step is the only proof that it started.
  const isStarted = ({ next }: Run, step: "open" | TriggerId) =>
    step === "open"
      ? projects.publication(next.open!.requestId)
      : projects.assignment(next[step]!.requestId);

  async function start(
    run: Run,
    decision: Extract<Decision, { kind: "start" }>,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { step } = decision;
    const hold = (note: string) => still(run, step, note);
    const code = projects.assignment(run.id)!;
    const message = step === "open" || !run.next[step]!.bot;
    const { requestId } = run.next[step]!;
    const orchestrator =
      step === "open" ? code.orchestrator : run.next[step]!.orchestrator;
    const tool = orchestratorNames[orchestrator];
    if (message ? catalog.errors.length : silent(catalog, orchestrator))
      return hold(
        message ? uncheckedTools(catalog) : `Ducky cannot check ${tool}.`,
      );
    // It can be archived since it ended.
    if (message && !catalog.agents.some((a) => a.id === code.agentId))
      return stop(step, goneFrom(tool));
    const project = findLinked(projects, catalog, run.projectId);
    if ("status" in project) return hold(project.body.error);
    const { sourceId } = project;
    const held = slots.held(catalog, requestId);
    if (held) return hold(held);
    if (!message) {
      // Restoring an older database brings back a workflow, but not its launches.
      const before =
        catalog.agents.some((a) => a.launchId === requestId) ||
        (await hasBranch(sourceId, launchBranch(requestId)).catch(() => null));
      if (before === null) return hold("Ducky cannot check Git.");
      if (before)
        return stop(step, `This step was already started. Check ${tool}.`);
    }
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return hold("Ducky is restarting for an update.");
    let late: string | undefined;
    const gate = () => {
      late =
        slots.held(catalog, requestId) ??
        (Date.now() - checkedAt > fresh
          ? "The start took too long, so Ducky checks again."
          : undefined);
      return (
        late ??
        (workflows.run(run.id)?.state.kind === "waiting"
          ? undefined
          : "This workflow was stopped.")
      );
    };
    const send = () => {
      const agentId = code.agentId!;
      return publish(
        services,
        projects,
        catalogAndAgents,
        {
          ...{ requestId, agentId, draft: false },
          updatedAt: catalog.agents.find((a) => a.id === agentId)?.updatedAt,
          prompt: run.next.open!.prompt,
        },
        { branch: launchBranch(run.id), gate },
      );
    };
    const begin = () => {
      if (decision.step === "open") return send();
      const { findings, pull } = decision;
      const approved = run.next[decision.step]!;
      const known = { prNumber: pull.number, revision: pull.head! };
      const request: ApprovedLaunch = {
        ...approved,
        ...known,
        existingAgentId: message ? code.agentId : undefined,
        prompt: fillBlanks(approved.prompt, { ...known, findings }),
      };
      const how: Planning = {
        ...{ planned: true, approvedBot: true, gate },
        ...{
          workflow: run.id,
          branch: launchBranch(run.id),
          sending: findings,
        },
      };
      const go = () =>
        launch(
          services,
          projects,
          bots,
          workflows,
          catalog,
          directory,
          projectSnapshot,
          request,
          how,
        );
      // Two new worktrees at once can fail on the lock of the Git config.
      return message ? go() : alone("start " + sourceId, go);
    };
    try {
      const { status, body } = await begin();
      if (isStarted(run, step)) return wait(step);
      if (late) return hold(late);
      const error = "error" in body ? body.error : "The start was refused.";
      // Everything is on GitHub, so the pull request may be opening by hand.
      if (status === 409 && error === nothingToSend)
        return wait(
          step,
          "The agent has no work to send. Read its answer, or open the pull request.",
          true,
        );
      return status === 502 ? hold(error) : stop(step, error);
    } catch (error) {
      if (isStarted(run, step)) return wait(step);
      return error instanceof Refusal && error.status !== 502
        ? stop(step, error.message)
        : hold("Ducky could not check everything it needs.");
    } finally {
      release();
    }
  }

  async function advance(run: Run, catalog: Catalog) {
    const checkedAt = Date.now();
    const facts = await readFacts(run, catalog);
    const decision = decide(run, facts);
    const pull =
      facts.pull && facts.pull !== "unread"
        ? { number: facts.pull.number, url: facts.pull.url }
        : run.pull;
    const done = stepId.options.filter(
      (id) => run.done?.includes(id) || facts.turns[id].kind === "done",
    );
    const change = (next: Next, dismissed?: true) =>
      workflows.change(run.id, {
        state: withTime(next),
        ...(pull && { pull }),
        ...(done.length && { done }),
        ...(dismissed && { dismissed }),
      });
    switch (decision.kind) {
      case "merged":
        return change(
          stop(decision.step, "The pull request was merged."),
          true,
        );
      case "start":
        return change(await start(run, decision, catalog, checkedAt));
      default:
        return change(decision);
    }
  }

  // A pull request that ended needs nobody, and neither does its workflow.
  async function retire({ id, pull, projectId, state }: Run) {
    const project = projects.list().find((p) => p.id === projectId);
    if (!pull || !project) return;
    const [found] = await services
      .readOutcomes(project.repository, [pull.number])
      .get(pull.number)!;
    if (
      found?.state === "MERGED" ||
      (found?.state === "CLOSED" && state.kind === "ready")
    )
      workflows.dismiss(id);
  }

  function save({ workflow }: Extract<WorkflowRequest, { type: "save" }>) {
    if (!projects.enabled().has(workflow.sourceId))
      return refuse(403, "Enable this project first.");
    for (const { id } of triggers) {
      const worker = workflow[id];
      if (!worker || worker === author) continue;
      const bot = botsOf(bots.list(), workflow.sourceId).find(
        (b) => b.id === worker,
      );
      const reason = bot
        ? misfit(id, bot)
        : "This bot is no longer in this project. Choose another one.";
      if (reason) return refuse(409, reason);
    }
    workflows.save(workflow);
    return ok();
  }

  return {
    async tick() {
      const list = workflows.runs().filter((run) => !run.dismissed);
      if (!list.length) return;
      // Also confirms the launches whose agent a tool lists late.
      const { catalog } = await catalogAndAgents();
      await Promise.all(
        list.map(({ id }) =>
          alone("workflow " + id, async () => {
            const run = workflows.run(id);
            if (!run || run.dismissed) return;
            await (run.state.kind === "waiting"
              ? advance(run, catalog)
              : retire(run).catch(() => {}));
          }),
        ),
      );
    },
    handle(request: WorkflowRequest) {
      if (request.type === "save") return save(request);
      const { id, type } = request;
      const run = workflows.run(id);
      if (!run) return refuse(404, "This workflow is no longer available.");
      if (run.dismissed) return ok();
      if ((run.state.kind === "waiting") !== (type === "stop"))
        return refuse(409, "This workflow changed. Check it again.");
      if (run.state.kind === "waiting")
        workflows.change(id, {
          state: withTime(stop(run.state.step, "You stopped it.")),
          dismissed: true,
        });
      else workflows.dismiss(id);
      return ok();
    },
  };
}
