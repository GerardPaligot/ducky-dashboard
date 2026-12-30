// The one answer of the Chief of Staff about the reviewers of a task. `workflows-choice.ts`
// asks, and decides what follows.
import { isDeepStrictEqual } from "node:util";
import { leftIn, openChoice } from "../shared/reviewer-choice.ts";
import {
  type ChoiceAnswer,
  type ReviewerChoice,
} from "../shared/schema/reviewer-choice.ts";
import { type ChoiceKey } from "./access.ts";
import { type Context } from "./context.ts";
import { hashOf } from "./leads.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";

// The question that this key belongs to, as long as it is the last one of its workflow.
export function findChoice(
  { checks, workflows }: Pick<Stores, "checks" | "workflows">,
  key: string,
): ChoiceKey | undefined {
  const choiceId = checks.ownerOf(hashOf(key));
  const run =
    choiceId &&
    workflows.runs().find((r) => r.choices?.at(-1)?.id === choiceId);
  return run ? { runId: run.id, choiceId } : undefined;
}

export const howToChoose = {
  send: "One entry for each reviewer as JSON, once.",
  reviewers: [
    { id: "<id>", needed: true },
    { id: "<id>", needed: false, reason: "…" },
  ],
  rules: [
    "Each reviewer that is not needed has a reason: one sentence on one line, of 200 characters at most.",
    "A reviewer that you do not name starts.",
  ],
};

const over = () =>
  refuse(
    401,
    "This question is over, so its answer changes nothing. Stop here.",
  );

function waitingFor(
  { workflows }: Pick<Context, "workflows">,
  { choiceId, runId }: ChoiceKey,
): ReviewerChoice | undefined {
  const run = workflows.run(runId);
  const open = run && openChoice(run);
  return open?.id === choiceId &&
    !run!.dismissed &&
    run!.state.kind === "waiting"
    ? open
    : undefined;
}

// Whoever has the key of an agent that ended is not that agent.
async function isAlive(ducky: Context, { choiceId }: ChoiceKey) {
  const { projects, workflowEngine } = ducky;
  const record = projects.assignment(choiceId);
  return isAtWork(await workflowEngine.turnOf(record, await ducky.directory()));
}

export async function receiveChoice(
  ducky: Context,
  key: ChoiceKey,
  value: ChoiceAnswer,
): Promise<Answer> {
  const { choiceId, runId } = key;
  // The first answer counts. The same one again is a retry after a lost response.
  const known = () => {
    const choice = ducky.workflows
      .run(runId)
      ?.choices?.find((c) => c.id === choiceId);
    if (!choice?.answer) return;
    return isDeepStrictEqual(choice.answer.left, leftIn(choice.about, value))
      ? ok()
      : refuse(409, "Ducky already has another answer to this question.");
  };
  const before = known();
  if (before) return before;
  if (!waitingFor(ducky, key) || !(await isAlive(ducky, key))) return over();
  // Something can have happened while the tools answered.
  const meanwhile = known();
  if (meanwhile) return meanwhile;
  const open = waitingFor(ducky, key);
  const answer = open && {
    at: new Date().toISOString(),
    left: leftIn(open.about, value),
  };
  return answer && ducky.workflows.answerChoice(runId, choiceId, answer)
    ? ok()
    : over();
}
