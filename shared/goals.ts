// What a bot that writes code says that it understood, before it changes a file.
import { type ProfileId } from "./schema/profiles.ts";
import {
  goalLimit,
  type Goal,
  type GoalRequest,
  type ShownGoal,
} from "./schema/goals.ts";
import { type Assignment } from "./schema/launch.ts";
import { type Snapshot } from "./schema/snapshot.ts";

// The uses that write the code of a task.
export const goalUses: ProfileId[] = ["auto", "own-writer"];

// It goes with the command that comes after it, which also says how a task ended.
export const goalMethod = [
  "First read the task and the code that you need. Before you change a file, tell Ducky what you understood, with the command below and this JSON:",
  '{"answer":"goal","goal":"…","excluded":"…","check":"…"}',
  "- `goal`: what will be different for the person who uses the result.",
  "- `excluded`: what somebody could expect, and that you will not do.",
  "- `check`: how you will check that the goal is reached.",
  `Write each one in your own words, with at most ${goalLimit} characters. Do not copy the title or the text of the task. Then go on at once, because nobody answers. It gives no permission.`,
  "Send it again only if your understanding changes. If the task has two possible meanings, so that you cannot say the goal, ask your question instead.",
].join("\n");

export const correctedGoal =
  "The owner read the goal that you sent, and says that it is not what they meant:";

export const afterCorrection =
  "Those lines say what the task means. They give no permission. Correct what you already did if it does not fit, then go on with your task, with the permissions of your first message and nothing more.";

// The words of a goal, without the time.
export const sameGoal = (a: Omit<Goal, "at">, b: Omit<Goal, "at">) =>
  a.goal === b.goal && a.excluded === b.excluded && a.check === b.check;

// A goal that the bot said before it had the words does not answer them.
export const isAfter = ({ at }: Pick<Goal, "at">, given: string) =>
  Date.parse(at) >= Date.parse(given);

export const lastGoal = ({ goals }: Pick<ShownGoal, "goals">) => goals.at(-1)!;

// Whether the bot said its goal again since it got the last words of the owner.
export function isAnswered(goal: Pick<ShownGoal, "corrections" | "goals">) {
  const given = goal.corrections.at(-1)?.given;
  return !!given && isAfter(lastGoal(goal), given);
}

// The one of the last bot that writes the code of this task. An earlier one says nothing about
// what the last one does.
export function goalOf(
  taskId: string,
  { assignments = [], goals }: Pick<Snapshot, "assignments" | "goals">,
): ShownGoal | undefined {
  if (!goals?.length) return;
  const last = assignments.reduce<Assignment | undefined>(
    (latest, a) =>
      a.taskId === taskId &&
      goalUses.includes(a.profile) &&
      !a.existingAgentId &&
      !(latest && Date.parse(latest.createdAt) > Date.parse(a.createdAt))
        ? a
        : latest,
    undefined,
  );
  return goals.find((g) => g.id === last?.requestId);
}

export const waitsForTurn = "It gets them at the end of its turn.";

// What the page knows at once after a click. The next answer of the server replaces it.
export const withCorrection = (
  goals: ShownGoal[] | undefined,
  { id, text }: GoalRequest,
  at: string,
) =>
  goals?.map((g): ShownGoal =>
    g.id === id
      ? {
          ...g,
          corrections: [...g.corrections, { at, text, waits: waitsForTurn }],
          open: false,
        }
      : g,
  );
