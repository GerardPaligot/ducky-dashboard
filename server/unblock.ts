// What a workflow does when the agent of a step failed, or ended its turn, and the step is
// not done: Ducky starts it again once, or the Chief of Staff looks. Then Ducky sends its
// answer or asks the owner.
import { randomUUID } from "node:crypto";
import {
  againText,
  answerLimit,
  answerPrompt,
  blockState,
  fillLook,
  isOfOwner,
  longestSaid,
  openBlock,
  placeOf,
  tailOf,
  timesAnswered,
  turnAnswer,
  wasRestarted,
} from "../shared/blocked.ts";
import { askOf, checkState, fillMissing, lastCheck } from "../shared/final.ts";
import { fixOf, isImproving } from "../shared/improvements.ts";
import { fillWorktree, launchPrompt } from "../shared/launch.ts";
import { fillLocal, reviewSummary } from "../shared/local.ts";
import { type ReportWay } from "../shared/reports.ts";
import { hasRested } from "../shared/launches.ts";
import {
  questionLimit,
  type Block,
  type BlockedStep,
  type BlockEvent,
} from "../shared/schema/blocks.ts";
import {
  type ApprovedLaunch,
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import {
  fillBlanks,
  fillBranch,
  opensItself,
} from "../shared/workflows-steps.ts";
import { giveNameKey } from "./branches.ts";
import { chiefFor, launchAt, whyNotAgain, whyOwner } from "./blocks.ts";
import { giveKinds } from "./finding-kinds.ts";
import { improvedPrompt } from "./improvements.ts";
import { type Planning } from "./launch-planning.ts";
import { hashOf, newKey } from "./leads.ts";
import { hiddenIn } from "./linked.ts";
import { describeAgents, type Catalog } from "./orchestrators/index.ts";
import { giveReport, reportersOf } from "./reports.ts";
import { type Services } from "./services.ts";
import { answeredBy, heardBy, silent, toTalk } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import { type createTalking } from "./talking.ts";
import { hasFailed, isAtWork, stop, wait } from "./turns.ts";
import { addBlock, changeBlock, workAt } from "./works.ts";
import {
  type Decision,
  type Facts,
  type Next,
  type Starting,
  type Turn,
} from "./workflows-types.ts";

// How long Ducky tries to read the last answer of an agent.
const readsFor = 10 * 60_000;

// How long a tool has to give an answer to an agent that waits inside its turn.
const takesFor = 5 * 60_000;

// How long it tries to start a look, or to send an answer, when nothing but an error holds
// it back.
const triesFor = 60 * 60_000;

const now = () => new Date().toISOString();

const isAtRest = (agent: Catalog["agents"][number]) =>
  !["running", "waiting"].includes(agent.status);

const restoredCopy =
  "Ducky was restored from a copy, and cannot tell if this agent already got an answer.";

// What the owner or the Chief of Staff says to one question of an agent.
const textFor = ({ answer }: Block, sent: Sent, i: number) =>
  sent.by === "you"
    ? // One text of the owner answers everything.
      (sent.answers?.[i] ?? sent.text)
    : answer!.answers[i].message;

// The code service, Git or the tool of the project did not say yet where the task is.
const isUnclear = (
  { project, pull, unclear, work }: Facts,
  step: BlockedStep,
) =>
  !!project ||
  [pull, unclear, work].includes("unread") ||
  (typeof pull === "object" &&
    pull.state === "OPEN" &&
    (pull.conflicts === undefined || (step === "conflicts" && !pull.base)));

type Blocked = Pick<Block, "launch" | "step">;

// The question that this agent still waits with, inside its turn.
const stillAsked = (facts: Facts, block: Block) => {
  const turn = turnAt(facts, block);
  return turn.kind === "working" && turn.asks?.id === block.asked!.id;
};

// Whether this question does not wait any more, so somebody answered it. A tool that says
// nothing now, or that does not list the agent, leaves this open.
const isTaken = (facts: Facts, block: Block, { agents }: Catalog) => {
  const turn = turnAt(facts, block);
  return (
    !!block.asked &&
    turn.kind === "working" &&
    !turn.unread &&
    turn.asks?.id !== block.asked.id &&
    agents.some((a) => a.id === block.agentId)
  );
};

type Sent = Extract<BlockEvent, { kind: "sent" }>;

type Pull = Extract<Facts["pull"], object>;

// What became of the blocked agent.
function turnAt({ reviews, turns }: Facts, { launch, step }: Blocked): Turn {
  if (step !== "review") return turns[step] ?? { kind: "none" };
  const { silent, turn } = reviews.find((r) => r.requestId === launch) ?? {};
  return silent === "unsure"
    ? { kind: "unsure", rested: true, note: "" }
    : (turn ?? { kind: "none" });
}

// The step of the workflow that waits meanwhile.
const placeIn = (
  { next }: Run,
  block: Pick<Block, "design" | "failed" | "step">,
) => placeOf(block, !!next.local);

// Something did not answer, or needs some time, so nothing is known about the block.
function isUnread(decision: Decision, facts: Facts, block: Blocked) {
  const turn = turnAt(facts, block);
  return (
    decision.kind === "waiting" &&
    (isUnclear(facts, block.step) ||
      turn.kind === "unsure" ||
      isAtWork(turn) ||
      ("rested" in turn && !turn.rested))
  );
}

// Its tool cannot tell any more how the turn of the blocked agent ended, and the decision
// comes only from that. It ended well before its block.
const isUnsure = (
  decision: Decision,
  facts: Facts,
  block: Blocked,
  place: StepId,
) =>
  turnAt(facts, block).kind === "unsure" &&
  !isUnclear(facts, block.step) &&
  (decision.kind === "note"
    ? decision.event.kind === "asked"
    : decision.kind === "waiting" ||
      (decision.kind === "stopped" &&
        !decision.closed &&
        decision.step === place));

const why = (decision: Decision) =>
  "reason" in decision
    ? decision.reason
    : "note" in decision
      ? decision.note
      : decision.kind === "note" && "reason" in decision.event
        ? decision.event.reason
        : undefined;

// How a block ends once the decision is about something else.
const endOf = (
  decision: Decision,
  { pull }: Facts,
  place: StepId,
): Pick<Extract<BlockEvent, { kind: "over" }>, "how" | "reason"> =>
  decision.kind === "stopped" ||
  (decision.kind === "note" && decision.event.kind === "asked") ||
  (decision.kind === "over" &&
    typeof pull === "object" &&
    pull.state === "CLOSED") ||
  (decision.kind === "waiting" && decision.you && decision.step === place)
    ? { how: "ended", reason: why(decision) }
    : { how: "on" };

export function createUnblock(
  services: Services,
  stores: Stores,
  {
    address,
    launchFor,
    start,
    talking,
    turnOf,
  }: {
    address: () => string;
    launchFor: (
      catalog: Catalog,
      request: ApprovedLaunch,
      how: Omit<Planning, "planned" | "approvedBot">,
    ) => ReturnType<Starting["begin"]>;
    start: (
      run: Run,
      starting: Starting,
      catalog: Catalog,
      checkedAt: number,
    ) => Promise<Next>;
    talking: Pick<
      ReturnType<typeof createTalking>,
      "asStarted" | "isUnread" | "message" | "ready"
    >;
    turnOf: (record: Assignment | undefined, catalog: Catalog) => Promise<Turn>;
  },
) {
  const { checks, projects } = stores;

  // Since when each look, message or answer meets only errors. The time in a queue does not
  // count, and a restart gives it the whole time again.
  const failing = new Map<string, number>();

  // The agents whose last answer nobody can use, and when each one last did something.
  const useless = new Map<string, string>();

  function failsFor(id: string, limit: number) {
    const since = failing.get(id) ?? Date.now();
    failing.set(id, since);
    return Date.now() - since > limit;
  }

  const answerOf = (tool: Assignment["orchestrator"], agentId: string) =>
    services.orchestrators.find((o) => o.id === tool)!.answer(agentId);

  // False when something else happened to it since.
  const note = (run: Run, block: Block, event: BlockEvent) =>
    changeBlock(stores, run.id, block, {
      ...block,
      events: [...block.events, event],
    });

  const asks = (run: Run, block: Block): Next => {
    const state = blockState(block);
    const place = placeIn(run, block);
    return state.kind === "asks"
      ? wait(place, state.question ?? state.reason, true)
      : wait(place);
  };

  // The owner decides now, whatever the answer was.
  function ask(run: Run, reason: string): Next {
    const { block } = openBlock(run)!;
    note(run, block, { kind: "asked", at: now(), reason });
    return asks(run, workAt(stores, run.id)!.blocks!.at(-1)!);
  }

  // A start for this block, and nothing more once something else happened to it.
  async function begin(
    run: Run,
    block: Block,
    failed: string,
    how: Omit<Starting, "step" | "hold" | "wasStarted" | "off"> & {
      off: () => string | undefined;
    },
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const step = placeIn(run, block);
    const kind = blockState(block).kind;
    const next = await start(
      run,
      {
        ...how,
        step,
        hold: (note) => wait(step, note),
        off() {
          const last = workAt(stores, run.id)?.blocks?.at(-1);
          return last?.id === block.id && blockState(last).kind === kind
            ? how.off()
            : "This workflow changed. Ducky checks it again.";
        },
        wasStarted: () => !!projects.assignment(how.requestId),
      },
      catalog,
      checkedAt,
    );
    if (next.kind === "stopped") return ask(run, `${failed} ${next.reason}`);
    if (next.kind !== "waiting" || !next.note || next.queue || next.project)
      failing.delete(how.requestId);
    else if (failsFor(how.requestId, triesFor))
      return ask(run, `${failed} ${next.note}`);
    return next;
  }

  // Asks for the look in the conversation of the task.
  async function look(
    run: Run,
    block: Block,
    catalog: Catalog,
    checkedAt: number,
  ) {
    const failed = "The Chief of Staff could not look.";
    const off = () => whyOwner(stores, workAt(stores, run.id)!);
    const to = await talking.ready(
      ...([run, placeIn(run, block), off, catalog, checkedAt] as const),
    );
    if ("next" in to)
      return to.next.kind === "stopped"
        ? ask(run, `${failed} ${to.next.reason}`)
        : to.next;
    const bot = chiefFor(stores, run)!;
    const project = projects.list().find((p) => p.id === run.projectId)!;
    const request: LaunchRequest = {
      ...{ requestId: block.id, projectId: run.projectId, taskId: run.taskId },
      ...{ profile: "block-checker", ...bot.settings, ...toTalk(to) },
      bot: { id: bot.id, instructions: bot.instructions },
      ...{ includeRelated: false, instructions: "" },
    };
    const prompt = launchPrompt(request, {
      ...{ agents: [], errors: {}, prs: [] },
      tasks: services.writtenTasks(run.taskId),
      projects: [talking.asStarted(run.id, project)],
    });
    return begin(
      ...([run, block] as const),
      failed,
      {
        ...{ requestId: block.id, orchestrator: request.orchestrator, off },
        ...{ agentId: to.agentId, talk: true as const },
        launcher: heardBy(to, projects),
        begin: (gate) =>
          launchFor(
            catalog,
            { ...request, prompt },
            {
              ...{ gate, workflow: run.id },
              blocked: { title: run.title },
              // Each start has a new key, and only its hash is kept.
              fill(prompt) {
                const key = newKey();
                checks.saveKey(block.id, hashOf(key));
                return talking.message(
                  ...([run.id, block.id, "look"] as const),
                  fillLook(prompt, address(), key),
                );
              },
            },
          ),
      },
      catalog,
      checkedAt,
    );
  }

  // The approved prompt of the blocked step, as its agent got it. Undefined for the first
  // step, whose agent has it already.
  function promptOf(
    run: Run,
    { launch, step }: Blocked,
    { branch, here, pull }: Facts,
  ): string | undefined {
    const { conflicts, final, fix, local, open, review } = run.next;
    if (step === "code" || step === "design") return;
    const project = projects.list().find((p) => p.id === run.projectId);
    // The key of its first message ended with its turn, so it gets another one.
    const reporting = (id: string, prompt: string, way?: ReportWay) => {
      const { use } = reportersOf(stores, run).find((r) => r.id === id) ?? {};
      return use
        ? giveReport(
            ...([stores, address(), prompt] as const),
            ...([{ requestId: id, runId: run.id, profile: use, way }] as const),
          )
        : prompt;
    };
    const named = (prompt: string) => {
      const { remote } = stores.branches.of(run.id) ?? {};
      return fillBranch(prompt, run.id, branch!, remote);
    };
    const again = (
      id: string,
      commit: string,
      prompt: string,
      way: ReportWay,
    ) => reporting(id, named(fillLocal(prompt, { commit })), way);
    if (step === "commit")
      return reporting(local!.requestId, named(local!.prompt));
    const work = typeof here === "object" ? here.pull : pull;
    const { number, head } = (typeof work === "object" ? work : {}) as Pull;
    const known = { prNumber: number, revision: head! };
    const fill = (prompt: string, findings?: number[]) =>
      named(
        local?.stays
          ? fillLocal(prompt, { commit: head! })
          : fillBlanks(prompt, { ...known, findings }),
      );
    if (step === "fix" && !local) {
      const id = fixOf(run)!;
      const ids = projects.assignment(id)!.findings?.map((f) => f.id);
      const prompt = isImproving(run)
        ? improvedPrompt(stores, services, run, project!, work as Pull)
        : fix!.prompt;
      return reporting(id, fill(prompt, ids));
    }
    if (step === "review") {
      const { revision, worktreeId } = projects.assignment(launch!)!;
      const reviewer = review!.find((r) => r.requestId === launch)!;
      const seen = fillWorktree(reviewer.prompt, worktreeId ? "shared" : "new");
      return giveKinds(
        local
          ? again(launch!, revision!, seen, "review")
          : reporting(launch!, fill(seen)),
        ...([reviewer, { inDucky: !!local, run, project }] as const),
      );
    }
    if (step === "fix") {
      const { commit, requestId } = run.local!.sends!.at(-1)!;
      return again(requestId, commit, fix!.prompt, "fixes");
    }
    if (step === "open")
      return reporting(
        open!.requestId,
        fillLocal(giveNameKey(stores, address(), run.id, named(open!.prompt)), {
          summary: local && reviewSummary(stores.local.findings(run.id)),
        }),
      );
    if (step === "conflicts") {
      const id = conflicts!.requestIds.findLast((id) =>
        projects.assignment(id),
      );
      return reporting(id!, fill(conflicts!.prompt));
    }
    const last = lastCheck(run)!;
    const state = checkState(last);
    if (state.kind !== "sent") return;
    // It only looks for a proof, and another check follows without it.
    if (askOf(last) && state.text === undefined) return;
    const { prompt } = final![state.to] ?? final!.author;
    return reporting(
      state.requestId,
      fillMissing(
        fill(prompt),
        state.text === undefined
          ? { by: "check", text: last.answer!.reason }
          : { by: state.talk ? "talk" : "owner", text: state.text },
      ),
    );
  }

  // The message to the blocked agent, in its own conversation.
  async function send(
    run: Run,
    block: Block,
    sent: Sent,
    facts: Facts,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const record = launchAt(run, block.step, projects, block.launch)!;
    const { orchestrator, provider } = record;
    const agent = catalog.agents.find((a) => a.id === block.agentId)!;
    const project = projects.list().find((p) => p.id === run.projectId);
    const step = placeIn(run, block);
    if (
      project &&
      facts.branch &&
      (await describeAgents(catalog, project.sourceId)).some(
        (a) =>
          a.id !== agent.id &&
          a.branch === facts.branch &&
          ["running", "waiting"].includes(a.status),
      )
    )
      return wait(step, "Another agent works on the branch of this task.");
    const isOnPull =
      (["conflicts", "final"].includes(block.step) && !run.next.local?.stays) ||
      (!run.next.local && ["review", "fix"].includes(block.step));
    const pull = isOnPull ? (facts.pull as Pull) : undefined;
    const request: ApprovedLaunch = {
      ...{ requestId: sent.requestId, projectId: run.projectId },
      ...{ taskId: run.taskId, profile: "block-fixer" },
      ...{ orchestrator, provider, existingAgentId: agent.id },
      ...{ prNumber: pull?.number, revision: pull?.head },
      ...{ includeRelated: false, instructions: "" },
      // The whole message has no place in a record.
      prompt: "The answer to a blocked agent.",
    };
    return begin(
      ...([run, block] as const),
      "Ducky could not send this answer.",
      {
        ...{ requestId: sent.requestId, orchestrator, agentId: agent.id },
        launcher: answeredBy(run, block, projects),
        off: () => whyStopped(workAt(stores, run.id)!, sent.by),
        begin: (gate) =>
          launchFor(catalog, request, {
            ...{ gate, workflow: run.id },
            blocked: {
              ...{ title: run.title, updatedAt: agent.updatedAt },
              reply: block.asked && {
                id: block.asked.id,
                answers: Object.fromEntries(
                  block.asked.questions.map((question, i) => [
                    question,
                    turnAnswer(
                      isOfOwner(block, i, sent)
                        ? sent
                        : { ...sent, by: "lead" },
                      textFor(block, sent, i),
                    ),
                  ]),
                ),
              },
            },
            fill: () =>
              answerPrompt(sent, {
                computer: record.computer,
                design: block.step === "design",
                step: promptOf(run, block, facts),
                opens: opensItself(run),
                stays: !!run.next.local?.stays,
              }),
          }),
      },
      catalog,
      checkedAt,
    );
  }

  // Whether the agent did nothing since it was blocked. Undefined when its tool cannot
  // tell. A tool can also say another time after somebody only opened the conversation.
  async function isUnchanged(
    run: Run,
    block: Block,
    agent: Catalog["agents"][number],
  ): Promise<boolean | undefined> {
    // The same question still waits.
    if (block.asked) return true;
    if (!isAtRest(agent)) return false;
    const { updatedAt } = agent;
    if (updatedAt === block.updatedAt) return true;
    try {
      const { text = "" } = await answerOf(agent.orchestrator, agent.id);
      return (
        tailOf(text, longestSaid) === block.said &&
        changeBlock(stores, run.id, block, { ...block, updatedAt })
      );
    } catch {
      return;
    }
  }

  // What an open block needs now. Undefined once it is over, or while nothing is known.
  async function goOn(
    run: Run,
    decision: Decision,
    facts: Facts,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next | undefined> {
    const { block, state } = openBlock(run)!;
    const step = placeIn(run, block);
    // An answer can come meanwhile. The next check then sees both.
    const end = (event: ReturnType<typeof endOf>) =>
      note(run, block, { kind: "over", at: now(), ...event })
        ? undefined
        : wait(step);
    const found = "blocked" in decision ? decision.blocked : undefined;
    const place = placeIn(run, block);
    const { local, open } = run.next;
    const asked = local ?? open;
    // The first step is done once Ducky asked for what comes next, or once there is work
    // that the owner can send.
    if (
      block.step === "code" &&
      !("onlyYou" in decision && decision.onlyYou) &&
      (asked
        ? projects.publication(asked.requestId)
        : facts.turns.code.kind === "done" && facts.work === "some")
    )
      return end({ how: "on" });
    // Its work can be there now. Only the attempt to send it says so.
    const sends =
      block.step === "code" &&
      decision.kind === "start" &&
      (decision.step === "open" || decision.step === "commit");
    if (state.kind === "sent" && projects.assignment(state.requestId)) {
      if (block.asked && stillAsked(facts, block)) {
        if (!failsFor(state.requestId, takesFor)) return wait(step);
        const tool = launchAt(run, block.step, projects, block.launch)!;
        return ask(
          run,
          `The agent did not take this answer. Answer it in ${orchestratorNames[tool.orchestrator]}, or send it again.`,
        );
      }
      // Else a permission that the agent needs later would still count as this question.
      if (!found && isTaken(facts, block, catalog)) return end({ how: "on" });
      if (!found && (sends || isUnread(decision, facts, block))) return;
      const same =
        found === block.step &&
        ("launch" in decision ? decision.launch : undefined) === block.launch;
      return end(
        same
          ? { how: "again" }
          : found
            ? { how: "on" }
            : endOf(decision, facts, place),
      );
    }
    const record = launchAt(run, block.step, projects, block.launch);
    const agent = catalog.agents.find((a) => a.id === block.agentId);
    if (!agent) {
      const hidden =
        record &&
        (silent(catalog, record.orchestrator) ||
          hiddenIn(projects, catalog, record));
      return hidden
        ? undefined
        : end({
            how: "ended",
            reason: "Its agent is no longer in its tool.",
          });
    }
    if (block.asked) {
      // Its tool did not say it at this check.
      if (
        !found &&
        !isTaken(facts, block, catalog) &&
        isUnread(decision, facts, block)
      )
        return;
      if (!stillAsked(facts, block)) return end({ how: "changed" });
    } else if (!isAtRest(agent)) return end({ how: "changed" });
    // The owner can have done the work while Ducky asks.
    if (state.kind === "asks" && sends) return;
    if (
      found !== block.step &&
      !sends &&
      !isUnsure(decision, facts, block, place)
    ) {
      const unread =
        isUnread(decision, facts, block) ||
        // The attempt to send its work waits for a place.
        (state.kind === "asks" &&
          block.step === "code" &&
          !!asked &&
          !facts.pull &&
          facts.turns.code.kind === "done" &&
          decision.kind === "waiting");
      if (!unread) return end(endOf(decision, facts, place));
      // Its project says more.
      if (facts.project) return;
      return state.kind === "asks" ? asks(run, block) : undefined;
    }
    const unchanged = await isUnchanged(run, block, agent);
    if (unchanged === undefined)
      return state.kind === "asks"
        ? asks(run, block)
        : wait(step, "Ducky cannot read the last answer of the agent.");
    if (!unchanged) return end({ how: "changed" });
    // Its time can be another one now.
    run = workAt(stores, run.id)!;
    return answer(run, facts, catalog, checkedAt);
  }

  async function answer(
    run: Run,
    facts: Facts,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next> {
    const { block, state } = openBlock(run)!;
    const step = placeIn(run, block);
    if (state.kind === "asks") return asks(run, block);
    if (run.restored)
      return block.step === "design"
        ? ask(run, `${restoredCopy} Read what it wrote first.`)
        : stop(step, `${restoredCopy} Read what it wrote, then choose Resume.`);
    const owner = whyStopped(run, state.kind === "sent" ? state.by : "lead");
    if (owner) return ask(run, owner);
    const launched = projects.assignment(block.id);
    const turn = await turnOf(launched, catalog);
    if (state.kind === "looking") {
      if (!launched) return look(run, block, catalog, checkedAt);
      if (isAtWork(turn))
        return wait(step, "note" in turn ? turn.note : undefined);
      // It asks once more, in another conversation.
      const talk = stores.talks.last(run.id);
      if (
        launched.existingAgentId &&
        talk &&
        Date.parse(talk.at) < Date.parse(block.at) &&
        talking.isUnread(launched, turn, catalog)
      ) {
        const again = { ...block, id: randomUUID(), at: now() };
        if (!changeBlock(stores, run.id, block, again)) return wait(step);
        run = workAt(stores, run.id)!;
        return look(run, openBlock(run)!.block, catalog, checkedAt);
      }
      return ask(
        run,
        "The Chief of Staff gave no answer. " +
          (turn.kind === "lost"
            ? turn.reason
            : turn.kind === "unsure"
              ? turn.note
              : "Its agent ended without one."),
      );
    }
    // Two agents never work in one worktree. The conversation of the task writes nothing
    // there, and the owner can talk to it.
    if (isAtWork(turn) && !launched?.existingAgentId) return wait(step);
    if (state.kind === "sent")
      return send(run, block, state, facts, catalog, checkedAt);
    if (timesAnswered(run, block.step, !!run.next.local) >= answerLimit)
      return ask(
        run,
        `The Chief of Staff already answered this agent ${answerLimit} times at this step.`,
      );
    // Before the message, so that a crash cannot send another one.
    const sent: Sent = {
      ...{ kind: "sent", at: now(), by: "lead", text: state.message },
      requestId: randomUUID(),
    };
    if (!note(run, block, sent)) return wait(step);
    run = workAt(stores, run.id)!;
    return send(run, openBlock(run)!.block, sent, facts, catalog, checkedAt);
  }

  // Why nobody but the owner writes to the agent any more.
  const whyStopped = (run: Run, by: Sent["by"]) =>
    by === "you"
      ? undefined
      : by === "ducky"
        ? whyNotAgain(stores, run)
        : whyOwner(stores, run);

  // What the workflow shows instead of its own decision. Undefined when that one counts.
  return async function unblock(
    run: Run,
    decision: Decision,
    facts: Facts,
    catalog: Catalog,
    checkedAt: number,
  ): Promise<Next | undefined> {
    if (openBlock(run)) {
      const next = await goOn(run, decision, facts, catalog, checkedAt);
      if (next) return next;
      run = workAt(stores, run.id)!;
      if (openBlock(run)) return;
    }
    const step = "blocked" in decision ? decision.blocked : undefined;
    if (!step) return;
    const launch = "launch" in decision ? decision.launch : undefined;
    const onlyYou = "onlyYou" in decision ? decision.onlyYou : undefined;
    const looks = !onlyYou && !whyOwner(stores, run);
    const failed = hasFailed(turnAt(facts, { launch, step }));
    const { agentId, existingAgentId } =
      launchAt(run, step, projects, launch) ?? {};
    const agent = catalog.agents.find(
      (a) => a.id === (agentId ?? existingAgentId),
    );
    if (!agent) return;
    const turn = turnAt(facts, { launch, step });
    const asked = turn.kind === "working" ? turn.asks : undefined;
    if (asked ? !looks : !isAtRest(agent)) return;
    if (asked) {
      if (
        asked.text.length > longestSaid ||
        asked.questions.length > questionLimit
      )
        return;
      addBlock(stores, run.id, {
        ...{ id: randomUUID(), step, launch, agentId: agent.id },
        ...{ updatedAt: agent.updatedAt, at: now(), said: asked.text },
        why: "Its agent has a question, and waits inside its turn.",
        asked: { id: asked.id, questions: asked.questions },
        events: [],
      });
      run = workAt(stores, run.id)!;
      return openBlock(run)
        ? answer(run, facts, catalog, checkedAt)
        : undefined;
    }
    // One that ended its turn can have asked something, so who can read it goes first.
    const again =
      !onlyYou &&
      (!!run.again ||
        // The owner started a design, and decides if it starts again.
        (step !== "design" &&
          (failed || !looks) &&
          !whyNotAgain(stores, run) &&
          !wasRestarted(run, step, agent.id)));
    if (!looks && !again && !onlyYou) return;
    const about = {
      ...(failed && { failed }),
      // Only a design that cannot work leaves nobody else to answer.
      ...(onlyYou && { design: true as const }),
    };
    const place = placeIn(run, { step, ...about });
    if (run.restored && step !== "design")
      return stop(
        place,
        `${restoredCopy} Read what it wrote, then choose Resume.`,
      );
    if (useless.get(agent.id) === agent.updatedAt) return;
    let said: string | undefined;
    try {
      const { text, whole } = await answerOf(agent.orchestrator, agent.id);
      failing.delete(agent.id);
      // Nobody has to read all of it to tell the agent to go on.
      if (whole || failed || again) said = text;
    } catch {
      if (!failed && !again)
        return failsFor(agent.id, readsFor)
          ? undefined
          : wait(place, "Ducky reads the last answer of the agent.");
    }
    if (failed || again) said = tailOf(said ?? "", longestSaid);
    else if (!said?.trim() || said.length > longestSaid) {
      // Its tool can write the end of an answer late.
      if (hasRested(Date.parse(agent.updatedAt)))
        useless.set(agent.id, agent.updatedAt);
      return;
    }
    // Before the start, so that a crash cannot start another one.
    const reason = why(decision) ?? "Its agent ended its turn.";
    const sent: Sent = {
      ...{ kind: "sent", at: now(), requestId: randomUUID() },
      ...(run.again ? { by: "you", talk: true } : { by: "ducky" }),
      text: againText(reason),
    };
    addBlock(stores, run.id, {
      ...{ id: randomUUID(), step, launch, agentId: agent.id },
      ...{ updatedAt: agent.updatedAt, at: now(), said, why: reason },
      ...about,
      events: onlyYou
        ? [{ kind: "asked", at: now(), reason: onlyYou }]
        : again
          ? [sent]
          : [],
    });
    run = workAt(stores, run.id)!;
    return openBlock(run) ? answer(run, facts, catalog, checkedAt) : undefined;
  };
}
