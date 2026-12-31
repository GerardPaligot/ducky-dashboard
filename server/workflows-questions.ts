import { pausedReason } from "../shared/services.ts";
import { randomUUID } from "node:crypto";
import {
  answerable,
  askingBlock,
  canCheckAgain,
  openBlock,
  inOneMessage,
  isOfOwner,
  placeOf,
} from "../shared/blocked.ts";
import { type BlockEvent } from "../shared/schema/blocks.ts";
import { type Design } from "../shared/schema/designs.ts";
import { type WorkflowRequest } from "../shared/schema/workflows.ts";
import { resumedState } from "../shared/workflows-runs.ts";
import { checkAgain, isRead } from "./blocks.ts";
import { type DesignEngine } from "./designs.ts";
import { accessTo } from "./linked.ts";
import { whereOf } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { ok } from "./route.ts";
import { heldSince } from "./overdue.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork, wait } from "./turns.ts";
import { createUnblock } from "./unblock.ts";
import { type Turns } from "./workflows-agents.ts";
import { changed } from "./workflows-states.ts";
import { type Decision, type Facts, type Turn } from "./workflows-types.ts";
import { changeBlock, workAt } from "./works.ts";

// The questions of the agents, and who answers them.
export function createQuestions(
  stores: Stores,
  designers: Pick<DesignEngine, "follow" | "isWritten" | "leave">,
  {
    turnOf,
    unblock,
  }: Pick<Turns, "turnOf"> & { unblock: ReturnType<typeof createUnblock> },
) {
  const { designs, projects } = stores;

  // Whether somebody can have to answer the designer now. A design that is written can wait
  // for the owner for days, so it needs no list of the agents and no question to its tool at
  // each check. The overview has its own list, and sees when the designer works again.
  function mayAsk(design: Design) {
    const run = workAt(stores, design.build.requestId);
    return (
      !!run &&
      (!!openBlock(run) ||
        (isRead(stores, run) && !designers.isWritten(design.id)))
    );
  }

  // The question of a designer, which ended its turn with it or waits inside its turn.
  async function advanceDesign(design: Design, catalog: Catalog) {
    const checkedAt = Date.now();
    const project = projects.list().find((p) => p.id === design.projectId);
    const found = await designers.follow(design, catalog);
    const work = design.build.requestId;
    if (!found || !project || pausedReason(project, "code")) return;
    const { agent, last, place, state } = found;
    const access = accessTo(
      ...([projects, catalog, design.projectId, undefined] as const),
      whereOf(projects, design.id),
    );
    const none: Turn = { kind: "none" };
    const turn = await turnOf(last, catalog);
    const facts: Facts = {
      now: checkedAt,
      turns: {
        ...{ code: none, open: none, fix: none, final: none, conflicts: none },
        design: turn,
      },
      reviews: [],
      ...(access.kind !== "ready" && { project: access }),
    };
    const isMissing = state.kind === "missing";
    const asks =
      turn.kind === "working"
        ? !!turn.asks
        : isMissing && !!place && turn.kind === "done" && turn.rested;
    const decision: Decision = {
      ...wait("code", isMissing ? state.reason : undefined),
      ...(isMissing && { you: true }),
      ...(asks && { blocked: "design", launch: design.id }),
    };
    const next = await unblock(
      ...([
        workAt(stores, work)!,
        decision,
        facts,
        catalog,
        checkedAt,
      ] as const),
    );
    designs.setWaits(
      design.id,
      next?.kind === "waiting" && (next.note || next.queue)
        ? heldSince(
            design.waits,
            { note: next.note, queue: next.queue },
            checkedAt,
            !!next.you,
          )
        : undefined,
    );
    // Nothing more comes from Ducky now.
    if (
      !next &&
      agent &&
      !isAtWork(turn) &&
      !("rested" in turn && !turn.rested)
    )
      designers.leave(design.id, agent.updatedAt);
  }

  // The agents that wait inside their turn for the owner, in their tool, and when each one
  // last did something.
  const waitsForOwner = new Map<string, string>();

  // The work that this agent does for Ducky.
  const workOfAgent = (id: string) =>
    projects
      .allAssignments()
      .filter((a) => a.agentId === id || a.existingAgentId === id)
      .flatMap(
        ({ requestId, workflow }) =>
          workAt(
            stores,
            workflow ?? designs.get(requestId)?.build.requestId ?? requestId,
          ) ?? [],
      )
      .at(-1);

  // Whether its question is in its task: the Chief of Staff answers it, or the task asks the
  // owner. Until Ducky looked, it can be.
  function asksInTask({
    id,
    status,
    updatedAt,
  }: Pick<Catalog["agents"][number], "id" | "status" | "updatedAt">) {
    if (status !== "waiting" || waitsForOwner.get(id) === updatedAt)
      return false;
    const run = workOfAgent(id);
    if (!run || run.dismissed || run.state.kind !== "waiting") return false;
    const block = openBlock(run)?.block;
    return (block?.asked && block.agentId === id) || isRead(stores, run);
  }

  function noteWaiting(catalog: Catalog) {
    waitsForOwner.clear();
    for (const { id, status, updatedAt } of catalog.agents) {
      const run = status === "waiting" ? workOfAgent(id) : undefined;
      const block = run && openBlock(run)?.block;
      if (run && !(block?.asked && block.agentId === id))
        waitsForOwner.set(id, updatedAt);
    }
  }

  // Sends what the owner wrote to a blocked agent, at the next check.
  function answerBlocked(
    id: string,
    {
      answers,
      block: seen,
    }: Pick<Extract<WorkflowRequest, { type: "answer" }>, "answers" | "block">,
    talk?: true,
  ) {
    const run = workAt(stores, id)!;
    const block = answerable(run)?.block;
    if (block?.id !== seen) return changed();
    const asked = block.answer?.answers ?? [];
    // One text can answer everything.
    if (answers.length > 1 && answers.length !== asked.length) return changed();
    const each = answers.length === asked.length ? answers : undefined;
    const event: BlockEvent = {
      ...{ kind: "sent", at: new Date().toISOString(), by: "you" },
      text: each
        ? inOneMessage(
            each.map((text, i) => ({
              question: asked[i].question,
              text,
              by: isOfOwner(block, i, { answers }) ? undefined : "lead",
            })),
          )
        : answers[0],
      ...{ answers: each, requestId: randomUUID(), talk },
    };
    changeBlock(
      stores,
      id,
      block,
      // Their answer ends the time that they had.
      { ...block, later: undefined, events: [...block.events, event] },
      // As with Resume, the owner looked at it.
      {
        state: resumedState(placeOf(block, !!run.next.local)),
        restored: undefined,
      },
    );
    return ok();
  }

  // The owner says that a blocked agent has nothing left to do.
  function settleBlocked(
    id: string,
    {
      block: seen,
      text,
    }: Pick<
      Extract<WorkflowRequest, { type: "nothingLeft" }>,
      "block" | "text"
    >,
    talk?: true,
  ) {
    const run = workAt(stores, id);
    const block = run && askingBlock(run)?.block;
    return block?.id === seen &&
      canCheckAgain(block, run!.next.local) &&
      checkAgain(stores, id, block, "you", { talk, text })
      ? ok()
      : changed();
  }
  return {
    ...{ advanceDesign, answerBlocked, asksInTask, mayAsk, noteWaiting },
    settleBlocked,
  };
}
