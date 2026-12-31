// How a launch ended, for what waits for its end.
import {
  completionState,
  hasFinished,
  writesNoCode,
} from "../shared/completions.ts";
import { evaluatesIdea } from "../shared/evaluations.ts";
import { agentIdOf } from "../shared/launches.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { preparesSplit } from "../shared/splitting.ts";
import { endOfIdea } from "./ideas.ts";
import { requestOf } from "./completions.ts";
import { type Stores } from "./storage/index.ts";

type Ends = Pick<Stores, "completions" | "projects" | "splits">;

// The split that this agent prepared, or the one that came after it.
const splitFor = (
  { splits }: Pick<Stores, "splits">,
  { projectId, taskId }: Assignment,
) =>
  splits
    .list()
    .findLast((s) => s.taskId === taskId && s.projectId === projectId);

// Whether the agent of this launch finished its task, for what waits for its end. Undefined
// when Ducky never asked it, as in an older release, or when it wrote code.
export function endOf(
  { splits, ...stores }: Ends,
  id: string,
):
  | { kind: "finished" }
  | { kind: "open" }
  | { kind: "needsYou"; reason: string }
  | undefined {
  const { completions, projects } = stores;
  const record = projects.assignment(id);
  if (record && preparesSplit(record.profile)) {
    const split = splitFor({ splits }, record);
    if (split && split.state.kind !== "over") return { kind: "open" };
    if (split?.state.kind === "over") {
      const { how } = split.state;
      if (how === "done") return { kind: "finished" };
      if (how === "stopped")
        return {
          kind: "needsYou",
          reason: "The split of this task was stopped.",
        };
    }
    // The task stayed whole, so its own agent says how it ended.
    return split && endOf({ splits, ...stores }, split.build.launch.requestId);
  }
  const value = completions.get(id);
  if (!record || !value) return;
  const noCode = writesNoCode(requestOf(record));
  // It left code after all, so its pull request says it.
  if (value.events.at(-1)?.kind === "over" && !noCode) return;
  const isIdea = evaluatesIdea(record.profile);
  const idea = isIdea && endOfIdea(value);
  if (idea) return idea;
  const state = completionState(value);
  // Ducky did not look yet if an agent that writes code left some.
  if (state.kind === "finished" && !value.hold?.busy && !noCode)
    return { kind: "open" };
  if (!isIdea && hasFinished(value)) return { kind: "finished" };
  if (state.kind === "question")
    return { kind: "needsYou", reason: state.question };
  if (state.kind === "silent")
    return { kind: "needsYou", reason: state.reason };
  if (!noCode) return value.events.length ? { kind: "open" } : undefined;
  return state.kind === "over"
    ? { kind: "needsYou", reason: "Its agent did not finish this task." }
    : { kind: "open" };
}

// The launch whose end this agent has to say, which can have come in a message. An agent that
// prepared a split ends with its task, or with the one that got the whole task.
export function lastAsked(stores: Ends, agentId: string) {
  const { completions, projects } = stores;
  const last = projects
    .allAssignments()
    .filter(
      (a) =>
        agentIdOf(a) === agentId &&
        (completions.wasAsked(a.requestId) || preparesSplit(a.profile)),
    )
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .at(-1);
  if (!last) return;
  const ending = endOf(stores, last.requestId);
  const split = preparesSplit(last.profile) && splitFor(stores, last);
  const build = split && projects.assignment(split.build.launch.requestId);
  return { launch: build || last, ending };
}
