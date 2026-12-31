import { codeName } from "../../services/index.ts";
import { Bot, Plus } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { formProblem } from "../../shared/state/computers.ts";
import {
  projectProblem,
  reusableAgents,
  type Entry,
} from "../../shared/state/work.ts";
import { Reason } from "./ui.tsx";
import { botsOf } from "../../shared/bots.ts";
import { canFixFeedback } from "../../shared/launch.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Lesson } from "../../shared/schema/lessons.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { hasUse } from "../../shared/schema/kinds.ts";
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
  // What a button asks for. Without it, the owner chooses what the bot does.
  profile?: ProfileId;
  source?: Source;
  // The panel to return to, when it is not the one of `source`.
  from?: Entry;
  reuse?: boolean;
  // The task to work on, when no address names it.
  task?: Task;
  prNumber?: number;
  // The project of the form, when another page can be on screen.
  projectId?: string;
  // New work for a project without a task list, or an idea. The owner writes its title and
  // its text.
  writes?: true;
  // The plan that this form changes.
  plan?: Plan;
  // The broken branch to repair, as the page showed it.
  repair?: Health;
  // The proposals whose accepted rules it writes, as the page showed them.
  lessons?: Lesson;
  // `lessons` are then the accepted principles and goals.
  compass?: true;
  // `lessons` is then one accepted cleanup with its rule.
  cleanup?: true;
  // The design to challenge, in the version that the owner reads.
  challenge?: { design: ShownDesign; version: string };
};

export const feedback = `The agent reads the latest PR comments and applies valid fixes. It can push to the PR branch only if verification passes. Then it can answer and resolve robot comments with your ${codeName()} account. It never answers a person.`;

// The reviews of a pull request. One that is not always there needs a bot that
// does it.
const reviewButtons: { use: ProfileId; label: string; always?: true }[] = [
  { use: "reviewer", label: "Review PR", always: true },
  { use: "challenger", label: "Challenge PR", always: true },
  { use: "perf-reviewer", label: "Review performance" },
  { use: "architecture-reviewer", label: "Review architecture" },
  { use: "simplifier", label: "Simplify PR" },
  { use: "tester", label: "Test PR" },
  { use: "test-checker", label: "Check tests" },
  { use: "interface-reviewer", label: "Review interface" },
  { use: "docs-reviewer", label: "Review documentation" },
  { use: "security-reviewer", label: "Review security" },
];

// The last one asks for nothing, so its form shows all that the bots can do here.
export function ReviewButtons({
  project,
  pr,
  start,
  disabled,
}: {
  project: DuckyProject;
  pr: PR;
  start: (profile?: ProfileId) => void;
  disabled: boolean;
}) {
  const { data } = useDucky();
  const bots = botsOf(data.bots, project.sourceId);
  const reviews = reviewButtons
    .filter(
      ({ use, always }) =>
        (always || bots.some((b) => hasUse(b.kind, use))) &&
        !refusesFork(use, pr),
    )
    .map(({ use, label }) => (
      <button
        key={use}
        className="secondary"
        disabled={disabled}
        onClick={() => start(use)}
      >
        {label}
      </button>
    ));
  return (
    <>
      {reviews}
      <button className="secondary" disabled={disabled} onClick={() => start()}>
        <Bot />
        Choose a bot
      </button>
    </>
  );
}

// Why no agent can be reused now, or undefined. `none` says why the list is empty.
export function reuseProblem(
  data: Snapshot,
  { id }: DuckyProject,
  none: string,
  taskId?: string,
) {
  // The server refuses it while a tool cannot be checked.
  const unchecked = orchestratorId.options.filter((tool) => data.errors[tool]);
  return unchecked.length
    ? `Reuse is unavailable while Ducky cannot check ${unchecked.map((tool) => orchestratorNames[tool]).join(" and ")}.`
    : reusableAgents(data, id, taskId).length
      ? undefined
      : none;
}

// For a pull request, or for the project of an agent.
export function AgentActions({
  data,
  project,
  source,
}: {
  data: Snapshot;
  project: DuckyProject;
  source: Source;
}) {
  const { data: overview, show } = useDucky();
  const problem = formProblem(project, overview);
  const pr = source.kind === "PR" ? source.value : undefined;
  const refusal =
    projectProblem(project, overview) ??
    reuseProblem(
      data,
      project,
      "No agents available to reuse in this project.",
    );
  const choose = (reuse: boolean) =>
    show({ kind: "launch", profile: pr && "review-fixer", source, reuse });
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
          New agent
        </button>
        <button
          className="secondary"
          disabled={!!refusal}
          onClick={() => choose(true)}
        >
          <Bot />
          Reuse agent
        </button>
      </div>
      <Reason projectId={project.id}>{refusal}</Reason>
    </div>
  );
}
