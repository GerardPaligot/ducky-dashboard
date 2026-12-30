// What a bot understood of its task before it writes code, and the correction of the owner.
// The correction is a message of `completions.ts`, which waits for the bot, keeps the workflow
// at its code meanwhile, and sends it once.
import { randomUUID } from "node:crypto";
import { isCorrecting, saysGoal } from "../shared/completions.ts";
import { isAfter, sameGoal, waitsForTurn } from "../shared/goals.ts";
import {
  goalLimit,
  type GoalAnswer,
  type GoalRequest,
  type ShownGoal,
} from "../shared/schema/goals.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { isAlive, over, wasGiven } from "./completions.ts";
import { type Context } from "./context.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { keptFor } from "./storage/completions.ts";
import { type Stores } from "./storage/index.ts";
import { alone } from "./worktrees.ts";

type Known = Pick<Stores, "completions" | "designs" | "projects" | "workflows">;

export const howToGoal = {
  goal: { answer: "goal", goal: "…", excluded: "…", check: "…" },
  goalRule: `Each text of a goal has at most ${goalLimit} characters.`,
};

// The launch record does not say if its agent follows a design.
function isAsked({ designs, projects }: Known, id: string) {
  const record = projects.assignment(id);
  const follows = designs.ofWork(id)?.end?.kind === "approved";
  return !!record && !follows && saysGoal({ ...record, design: undefined });
}

export async function receiveGoal(
  ducky: Context,
  id: string,
  { answer: _, ...said }: GoalAnswer,
): Promise<Answer> {
  const { completions, projects } = ducky;
  if (!isAsked(ducky, id))
    return refuse(
      409,
      "Ducky does not ask you for a goal. Go on with your work.",
    );
  if (!(await isAlive(ducky, id))) return over();
  const { events = [], goals } = completions.get(id) ?? {};
  const last = goals?.at(-1);
  const corrected = events.findLast((e) => e.kind === "sent" && e.about);
  const given =
    corrected?.kind === "sent" &&
    projects.assignment(corrected.requestId)?.createdAt;
  // The same one again is a retry after a lost response, but after a correction it is the
  // answer of the bot.
  if (!last || !sameGoal(last, said) || (given && !isAfter(last, given)))
    completions.addGoal(id, { at: new Date().toISOString(), ...said });
  return ok();
}

// Whether the bot can get a correction: its task is still at the code, and nothing else of the
// owner or of the check is on its way. Without a workflow, only its turn says that the bot
// still writes the code.
function isOpen(
  value: Completion,
  {
    assignment,
    run,
    works,
  }: {
    assignment: (id: string) => Assignment | undefined;
    run?: Pick<Run, "dismissed" | "state">;
    works: boolean;
  },
) {
  const last = value.events.at(-1);
  const waits =
    last?.kind === "sent" &&
    !(last.about && wasGiven(assignment(last.requestId)));
  return (
    !waits &&
    (!last || ["answered", "over", "sent"].includes(last.kind)) &&
    (run
      ? !run.dismissed &&
        run.state.kind === "waiting" &&
        run.state.step === "code"
      : works)
  );
}

export const correctGoal = (
  ducky: Context,
  { at, id, text }: GoalRequest,
): Promise<Answer> =>
  alone("workflow " + id, async () => {
    const { completions, projects } = ducky;
    const value = completions.get(id);
    const last = value?.events.at(-1);
    if (
      !value?.goals?.length ||
      !projects.list().some((p) => p.id === value.projectId)
    )
      return refuse(404, "This goal is no longer available.");
    // The answer to the first click may have been lost. The same words about a newer goal
    // are another correction.
    if (
      last?.kind === "sent" &&
      last.about &&
      last.text === text &&
      Date.parse(at) <= Date.parse(last.at)
    )
      return ok();
    if (value.goals.at(-1)!.at !== at)
      return refuse(
        409,
        "The bot changed its goal since. Read it, then send your text again.",
      );
    const run = ducky.workflows.run(id);
    const works = !!run || (await isAlive(ducky, id));
    const { assignment } = projects;
    if (!isOpen(value, { assignment, run, works }))
      return refuse(
        409,
        isCorrecting(value)
          ? "Your last correction is still on its way to the bot. Nothing was sent."
          : "This task is not at its code any more, so the bot cannot get this. Nothing was sent.",
      );
    return completions.note(
      id,
      value,
      {
        ...{ kind: "sent", at: new Date().toISOString(), by: "you" },
        ...{ about: "goal", requestId: randomUUID(), text },
      },
      // The click is an answer to a restore too.
      { restored: undefined },
    )
      ? ok()
      : refuse(409, "This task changed. Refresh the page, then try again.");
  });

// What the pages see. A bot that said nothing is not there.
export function showGoals(
  recent: Completion[],
  visible: Pick<DuckyProject, "id">[],
  {
    agents,
    assignment,
    runOf,
  }: Pick<Catalog, "agents"> & {
    assignment: (id: string) => Assignment | undefined;
    runOf: (id: string) => Pick<Run, "dismissed" | "state"> | undefined;
  },
): ShownGoal[] {
  const ids = new Set(visible.map((p) => p.id));
  return recent.flatMap((value) => {
    const { createdAt, events, goals, hold, id, projectId, taskId } = value;
    if (
      !goals?.length ||
      !ids.has(projectId) ||
      Date.now() - Date.parse(createdAt) > keptFor
    )
      return [];
    const corrections = events.flatMap((e, i): ShownGoal["corrections"] => {
      if (e.kind !== "sent" || !e.about) return [];
      const { at, text } = e;
      const after = events.slice(i + 1);
      const next = after.findIndex((x) => x.kind === "sent");
      const ended = after
        .slice(0, next < 0 ? undefined : next)
        .find((x) => x.kind === "over");
      const record = assignment(e.requestId);
      // The record is as old as the message, which waits for the end of the turn.
      if (record && wasGiven(record))
        return [{ at, text, given: record.createdAt }];
      return ended
        ? [{ at, text, failed: ended.reason }]
        : [{ at, text, waits: hold?.note ?? waitsForTurn }];
    });
    const agent = agents.find((a) => a.id === assignment(id)?.agentId);
    const works = ["running", "waiting"].includes(agent?.status ?? "");
    const open = isOpen(value, { assignment, run: runOf(id), works });
    return [{ ...{ id, projectId, taskId, goals, corrections }, open }];
  });
}
