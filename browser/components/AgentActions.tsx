import { Bot, Plus } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { projectProblem, reusableAgents, type Entry } from "../lib/work.ts";
import { nobodyYet, usePlansOf } from "./TaskPlans.tsx";
import { Reason } from "./ui.tsx";
import { botsOf } from "../../shared/bots.ts";
import { canFixFeedback } from "../../shared/launch.ts";
import { taskIds } from "../../shared/links.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { refusesFork } from "../../shared/testing.ts";

type Source = Extract<Entry, { kind: "PR" | "Agent" }>;

// What the form of a new agent starts with.
export type Draft = {
  // The job of a button that asks for one. Without it, the bot decides.
  profile?: ProfileId;
  source?: Source;
  // The panel to return to, when it is not the one of `source`.
  from?: Entry;
  reuse?: boolean;
  prNumber?: number;
  // The plan that this form changes.
  plan?: Plan;
  // The broken branch to repair, as the page showed it.
  repair?: Health;
  // The design to challenge, in the version that the owner reads.
  challenge?: { design: ShownDesign; version: string };
};

export const feedback =
  "The agent reads the latest PR comments and applies valid fixes. It can push to the PR branch only if verification passes. Then it can answer and resolve robot comments with your GitHub account. It never answers a person.";

// The reviews of a pull request. One that is not always there needs a bot with its job.
const reviewButtons: { job: ProfileId; label: string; always?: true }[] = [
  { job: "reviewer", label: "Review PR", always: true },
  { job: "challenger", label: "Interrogate", always: true },
  { job: "perf-reviewer", label: "Review performance" },
  { job: "architecture-reviewer", label: "Review architecture" },
  { job: "simplifier", label: "Simplify PR" },
  { job: "tester", label: "Test PR" },
];

export function ReviewButtons({
  project,
  pr,
  start,
  disabled,
}: {
  project: DuckyProject;
  pr: PR;
  start: (profile: ProfileId) => void;
  disabled: boolean;
}) {
  const { data } = useDucky();
  const bots = botsOf(data.bots, project.sourceId);
  return reviewButtons
    .filter(
      ({ job, always }) =>
        (always || bots.some((b) => b.job === job)) && !refusesFork(job, pr),
    )
    .map(({ job, label }) => (
      <button
        key={job}
        className="secondary"
        disabled={disabled}
        onClick={() => start(job)}
      >
        {label}
      </button>
    ));
}

export function AgentActions({
  data,
  project,
  source,
  task,
}: {
  data: Snapshot;
  project: DuckyProject;
  source?: Source;
  // Only its agents can be reused.
  task?: Task;
}) {
  const { data: overview, show } = useDucky();
  const problem = projectProblem(project, overview);
  const plans = usePlansOf(task, data);
  const planned = plans.length > 0;
  const pr = source?.kind === "PR" ? source.value : undefined;
  // The server refuses reuse while a tool cannot be checked.
  const unchecked = orchestratorId.options.filter((id) => data.errors[id]);
  const reusable =
    !problem &&
    !unchecked.length &&
    reusableAgents(data, project.id, task?.id).length > 0;
  const none = !task
    ? "No agents available to reuse in this project."
    : data.agents.some((a) => taskIds(a, data).includes(task.id)) ||
        data.assignments?.some((a) => a.taskId === task.id)
      ? "The agents of this task cannot be reused now."
      : planned
        ? nobodyYet(plans)
        : "This task has no agent yet.";
  function choose(reuse: boolean) {
    show({
      kind: "launch",
      profile: pr && "review-fixer",
      source,
      reuse,
    });
  }
  if (pr && !canFixFeedback(pr))
    return (
      <p role="alert">
        Addressing feedback requires a verified PR branch in this repository.
      </p>
    );
  return (
    <div className="mb-4">
      {pr && (
        <>
          <strong>Address feedback</strong>
          <p>{feedback}</p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="primary"
          disabled={!!problem}
          onClick={() => choose(false)}
        >
          <Plus />
          {planned ? "Start another agent" : "New agent"}
        </button>
        <button
          className="secondary"
          disabled={!reusable}
          onClick={() => choose(true)}
        >
          <Bot />
          Reuse agent
        </button>
      </div>
      <Reason>{problem}</Reason>
      {!reusable && !problem && (
        <small className="muted">
          {unchecked.length
            ? `Reuse is unavailable while Ducky cannot check ${unchecked.map((id) => orchestratorNames[id]).join(" and ")}.`
            : none}
        </small>
      )}
    </div>
  );
}
