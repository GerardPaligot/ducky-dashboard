import { Bot, Plus } from "lucide-react";
import { type ReactNode } from "react";
import { type Entry } from "../lib/work.ts";
import { canFixFeedback, eligibleAgents } from "../../shared/launch.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";

export type Context = { data: Snapshot; project: DuckyProject; demo: boolean };

type Source = Extract<Entry, { kind: "PR" | "Agent" }>;

export type Draft = {
  kind: "launch";
  profile: ProfileId;
  source?: Source;
  // The panel to return to, when it is not the one of `source`.
  from?: Entry;
  reuse?: boolean;
  prNumber?: number;
  // The plan that this form changes.
  plan?: Plan;
};

export type Launch = LaunchRequest & { prompt: string };

export const feedback =
  "The agent reads the latest PR comments and applies valid fixes. It can push to the PR branch only if verification passes. Then it can answer and resolve robot comments with your GitHub account. It never answers a person.";

export function ReviewButtons({
  start,
}: {
  start: (profile: ProfileId) => void;
}) {
  return (
    <>
      <button className="secondary" onClick={() => start("reviewer")}>
        Review PR
      </button>
      <button className="secondary" onClick={() => start("challenger")}>
        Interrogate
      </button>
    </>
  );
}

export function AgentActions({
  data,
  project,
  source,
  show,
  children,
}: Pick<Context, "data" | "project"> & {
  // More buttons.
  children?: ReactNode;
  source?: Source;
  show: (draft: Draft) => void;
}) {
  const pr = source?.kind === "PR" ? source.value : undefined;
  // The server refuses reuse while a tool cannot be checked.
  const unchecked = orchestratorId.options.filter((id) => data.errors[id]);
  const reusable =
    !unchecked.length && eligibleAgents(data, project.id).length > 0;
  function choose(reuse: boolean) {
    show({
      kind: "launch",
      profile: pr ? "review-fixer" : "auto",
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
        <button className="primary" onClick={() => choose(false)}>
          <Plus />
          New agent
        </button>
        <button
          className="secondary"
          disabled={!reusable}
          onClick={() => choose(true)}
        >
          <Bot />
          Reuse agent
        </button>
        {children}
      </div>
      {!reusable && (
        <small className="muted">
          {unchecked.length
            ? `Reuse is unavailable while Ducky cannot check ${unchecked.map((id) => orchestratorNames[id]).join(" and ")}.`
            : "No agents available to reuse in this project."}
        </small>
      )}
    </div>
  );
}
