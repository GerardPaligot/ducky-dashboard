// What the owner can ask of the work of a task, and what the page and the command say about it.
import { codeName, toolNames } from "../../services/index.ts";
import { repositoryOf } from "../links.ts";
import { type CompletionRequest } from "../schema/completions.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownSplit } from "../schema/splits.ts";
import { orchestratorNames } from "../schema/tools.ts";
import { type ShownRun, type WorkflowRequest } from "../schema/workflows.ts";
import { mergesItself } from "../workflows-deciders.ts";
import { asPlan } from "./splits.ts";
import { agentsAtWork } from "./steps.ts";
import { pullLabel } from "./work.ts";

// What Ducky says after each one.
export const workflowNotices: Record<
  Exclude<WorkflowRequest["type"], "answering" | "approving" | "merging">,
  string
> = {
  save: "Workflow saved",
  stop: "Workflow stopped",
  dismiss: "Workflow dismissed",
  resume: "Workflow resumed",
  guard: "List saved",
  answer: "Your answer goes to the agent soon",
  reply: "Your answer goes to the agent soon",
  tried: "Marked as done",
  done: "Marked as done",
  recheck: "A new final check starts soon",
  nothingLeft: "A new final check starts soon",
  rule: "Choice saved",
  review: "The review starts soon",
  place: "Choice saved",
  refining: "Choice saved",
  stacking: "Choice saved",
  improve: "The author corrects them soon",
  resend: "The findings go out again soon",
  anyway: "The workflow goes on without the missing answers",
  replaced: "Secret marked as replaced",
};

// The stop on screen, so that an old page cannot resume a later one.
export const resumeOf = ({
  id,
  state,
}: Pick<ShownRun, "id" | "state">): WorkflowRequest => ({
  ...{ type: "resume", id },
  at: state.kind === "stopped" ? state.at : undefined,
});

// What a workflow does not do any more once the owner stops it.
export function stopNote({
  conflicts,
  local,
  state,
  steps,
}: Pick<ShownRun, "conflicts" | "local" | "state" | "steps">) {
  const final = steps.some((s) => s.id === "final");
  if (state.kind !== "ready")
    return `No other step starts${final && !local?.stays ? ", and Ducky does not merge it" : ""}. An agent that is working goes on.`;
  const rest = [
    ...(conflicts ? ["no bot fixes its conflicts any more"] : []),
    ...(final ? ["no other final check starts"] : []),
    ...(local?.stays ? ["Ducky does not see its merge any more"] : []),
  ];
  return `Then ${rest.join(", and ")}.`;
}

// Whether Ducky merges this work after the answer Merge.
export function mergesAlone(
  { byYou, projectId }: Pick<ShownRun, "byYou" | "projectId">,
  data: Snapshot,
) {
  const home = data.projects?.find((p) => p.id === projectId);
  return !byYou && !!home && mergesItself(home.sourceId, data);
}

// What to look at before a workflow goes on, for the steps that may run twice after Ducky was
// restored from a copy.
export function resumeNotes(run: ShownRun, data: Snapshot) {
  const { id, pull, unsure = [] } = run;
  const one = unsure.length === 1;
  const final = unsure.includes("final");
  const review = unsure.includes("review");
  // A review and a final check start agents. The other steps are messages to the author.
  const messages = unsure.filter((s) => s !== "review" && s !== "final");
  const request = pull
    ? `pull request ${pullLabel(pull.number, repositoryOf(pull.url), data)}`
    : "its pull request";
  const writer = data.assignments?.find((a) => a.requestId === id);
  return {
    restored: `Ducky was restored from a copy, and cannot tell if it already asked for ${one ? "this step. It" : "these steps. They"} may run twice:`,
    checks: [
      review &&
        `The review starts new agents. First look for agents of this project that already review ${run.local ? "this task" : `${request}, and for their comments on ${codeName()}`}.`,
      final &&
        `The final check is a message in the conversation with the Chief of Staff, and can send the work to another agent. First look in this conversation, and for agents of this project that already finish ${request}. ${mergesAlone(run, data) ? "After the answer Merge, Ducky merges, as you chose for this project." : "Ducky does not merge it. You do."}`,
      messages.length > 0 &&
        `${
          review || final
            ? messages.length === 1
              ? "The other step is a message"
              : "Each other step is a message"
            : one
              ? "It is a message"
              : "Each one is a message"
        } to the agent that wrote the code. First check its conversation${writer ? ` in ${orchestratorNames[writer.orchestrator]}` : ""}${pull ? `, and ${request}` : ""}.`,
    ].filter((note) => note !== false),
    back: "When you resume it, all the steps that you approved are back, with the same bots and prompts.",
  };
}

export const afterCheck =
  "A new final check follows what you send to the author. When you ask only for a new final check, it looks at all the work again, and the author gets nothing.";

export const mergesNext = "If the next answer is Merge, Ducky merges it.";

export function stopSplitNotes(split: ShownSplit, data: Snapshot) {
  const count = agentsAtWork(asPlan(split), data).length;
  return [
    "Ducky starts nothing more for this task, and you cannot start this split again. The task stays open.",
    ...(split.state.kind === "running"
      ? [
          "The pull requests that are open stay open." +
            (count === 0
              ? ""
              : count === 1
                ? " 1 agent works now. It ends its turn, and nothing follows it."
                : ` ${count} agents work now. They end their turn, and nothing follows them.`),
        ]
      : []),
  ];
}

export const maybeRunning = () =>
  `An agent may be running already. Look in ${toolNames("or")} before you continue.`;

export const startsAgain = (started: boolean) =>
  "This starts a new agent with the text that you approved." +
  (started ? " The earlier agent and its pull request stay as they are." : "");

export const completionNotices: Record<CompletionRequest["type"], string> = {
  complete: "Ducky completes the task soon",
  send: "Your text goes to the agent soon",
  stop: "Check stopped",
  resume: "Ducky goes on with the result",
  leave: "The task stays open",
};
