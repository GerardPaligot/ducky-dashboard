// What a bot understood of its task before it writes code, and the correction of the owner.
// The correction is a message of `completions.ts`, which waits for the bot, keeps the workflow
// at its code meanwhile, and sends it once.
import { randomUUID } from "node:crypto";
import { isCorrecting, saysGoal } from "../shared/completions.ts";
import { sameGoal, waitsForTurn } from "../shared/goals.ts";
import {
  goalLimit,
  type GoalAnswer,
  type GoalRequest,
  type ShownGoal,
} from "../shared/schema/goals.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { isAlive, keptFor, over, wasGiven } from "./completions.ts";
import { type Context } from "./context.ts";
import { ok, refuse, type Answer } from "./route.ts";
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
  const { completions } = ducky;
  if (!isAsked(ducky, id))
    return refuse(
      409,
      "Ducky does not ask you for a goal. Go on with your work.",
    );
  if (!(await isAlive(ducky, id))) return over();
  const last = completions.get(id)?.goals?.at(-1);
  // The same one again is a retry after a lost response.
  if (!last || !sameGoal(last, said))
    completions.addGoal(id, { at: new Date().toISOString(), ...said });
  return ok();
}

// Whether the bot can get a correction: its task is still at the code, and nothing else of the
// owner or of the check is on its way.
function isOpen({ projects, workflows }: Known, value: Completion) {
  const run = workflows.run(value.id);
  const last = value.events.at(-1);
  const waits =
    last?.kind === "sent" &&
    !(last.about && wasGiven(projects.assignment(last.requestId)));
  return (
    !waits &&
    (!last || ["answered", "over", "sent"].includes(last.kind)) &&
    (!run ||
      (!run.dismissed &&
        run.state.kind === "waiting" &&
        run.state.step === "code"))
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
    // The answer to the first click may have been lost.
    if (last?.kind === "sent" && last.about && last.text === text) return ok();
    if (value.goals.at(-1)!.at !== at)
      return refuse(
        409,
        "The bot changed its goal since. Read it, then send your text again.",
      );
    // Without a workflow, only its turn says that it still writes the code.
    const isDone = !ducky.workflows.run(id) && !(await isAlive(ducky, id));
    if (isDone || !isOpen(ducky, value))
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
  stores: Known,
  visible: Pick<DuckyProject, "id">[],
): ShownGoal[] {
  const ids = new Set(visible.map((p) => p.id));
  return stores.completions
    .since(new Date(Date.now() - keptFor).toISOString())
    .flatMap((value) => {
      const { createdAt, events, goals, hold, id, projectId, taskId } = value;
      if (
        !goals?.length ||
        !ids.has(projectId) ||
        Date.now() - Date.parse(createdAt) > keptFor
      )
        return [];
      const corrections = events.flatMap((e, i) => {
        if (e.kind !== "sent" || !e.about) return [];
        const { at, text } = e;
        const after = events.slice(i + 1);
        const next = after.findIndex((x) => x.kind === "sent");
        const ended = after
          .slice(0, next < 0 ? undefined : next)
          .find((x) => x.kind === "over");
        if (wasGiven(stores.projects.assignment(e.requestId)))
          return [{ at, text }];
        return ended
          ? [{ at, text, failed: ended.reason }]
          : [{ at, text, waits: hold?.note ?? waitsForTurn }];
      });
      return [
        {
          ...{ id, projectId, taskId, goals, corrections },
          open: isOpen(stores, value),
        },
      ];
    });
}
