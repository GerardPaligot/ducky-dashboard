import { useQueries } from "@tanstack/react-query";
import { chosenIn, harnessOf } from "../../shared/harness.ts";
import { type ComputerId } from "../../shared/places.ts";
import { type NextSteps } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { agentSteps } from "../../shared/workflows-runs.ts";
import { useDucky } from "../lib/ducky.ts";
import { checkQuery, type Checked } from "../lib/harness.ts";
import { pluginStates } from "../../shared/state/missingTools.ts";
import { type AgentChoice } from "./AgentFields.tsx";

type Start = Omit<Checked, "computer" | "sourceId">;

type Agent =
  | false
  | undefined
  | {
      name?: string;
      // Absent until the form is filled.
      start?: Start | false;
      choice: Pick<AgentChoice, "accounts" | "blocked">;
    };

// The skill of a start. Without one, nothing has to be checked.
const skillOf = (
  { profile, provider }: Pick<Start, "profile" | "provider">,
  sourceId: string,
  data: Snapshot,
) => chosenIn(harnessOf(sourceId, data), profile, provider);

// The plugins of the agents that a form starts now. A missing one keeps the button off.
export function useSkills({
  computer,
  designer,
  later,
  sourceId,
  worker,
}: {
  computer?: ComputerId;
  // The project, once the owner chose it.
  sourceId?: string;
  designer: Agent;
  worker: Agent;
  // They start later, so a plugin that is missing now stops nothing here.
  later?: NextSteps;
}) {
  const { data } = useDucky();
  const asked = [designer, worker].flatMap((agent) => {
    if (!sourceId || !agent || !agent.start || agent.choice.blocked) return [];
    const { choice, name = "The agent", start } = agent;
    const chosen = skillOf(start, sourceId, data);
    return chosen
      ? [
          {
            ...{ chosen, name, start: { ...start, computer, sourceId } },
            account: choice.accounts.account?.name,
          },
        ]
      : [];
  });
  const answers = useQueries({
    queries: asked.map(({ start }) => checkQuery(start)),
  });
  const lines = asked.map((one, i) => ({ ...one, answer: answers[i] }));
  const problems = lines.flatMap(({ answer: { data } }) =>
    data && data.state !== "ready" ? [pluginStates[data.state] + "."] : [],
  );
  // With a design, two agents start.
  const isNamed = !!designer;
  return {
    ...{ computer, isNamed, later, lines, sourceId },
    problem: problems.at(0),
  };
}

// What each of them starts with, and why it cannot start.
export function SkillNotes({
  computer,
  isNamed,
  later,
  lines,
  sourceId,
}: ReturnType<typeof useSkills>) {
  // Two agents can miss the same plugin.
  const reasons = new Map<string, typeof lines>();
  for (const line of lines) {
    const { account, answer } = line;
    const wrong = answer.data?.state !== "ready" && answer.data;
    const reason = wrong ? wrong.reason : answer.error?.message;
    if (!reason) continue;
    const text = reason + (account ? ` Account: ${account}.` : "");
    reasons.set(text, [...(reasons.get(text) ?? []), line]);
  }
  return (
    <>
      {lines.length > 0 && (
        <div className="skill-note">
          {lines.map(({ chosen, name, start }) => (
            <small key={start.profile} className="block muted">
              {isNamed ? `${name} starts` : "Starts"} with the skill{" "}
              {chosen.plugin}:{chosen.skill}.
              {start.profile === "challenger" &&
                " It can start other reviewers, which uses more of your subscriptions."}
            </small>
          ))}
          {[...reasons].map(([reason, all]) => {
            const isFetching = all.some(({ answer }) => answer.isFetching);
            const names = new Intl.ListFormat("en").format(
              all.map(({ name }) => name),
            );
            return (
              <p key={reason} role="alert" className="waiting">
                {isNamed && `${names} cannot start. `}
                {reason}{" "}
                <button
                  type="button"
                  className="inline-action"
                  disabled={isFetching}
                  onClick={() => {
                    for (const { answer } of all) void answer.refetch();
                  }}
                >
                  {isFetching ? "Checking…" : "Check again"}
                </button>
              </p>
            );
          })}
        </div>
      )}
      {sourceId && <LaterSkills {...{ computer, sourceId, steps: later }} />}
    </>
  );
}

function LaterSkills({
  steps,
  sourceId,
  computer,
}: {
  steps?: NextSteps;
} & Pick<Checked, "computer" | "sourceId">) {
  const { data } = useDucky();
  const later = agentSteps(steps ?? {}).filter(
    (step) => step.bot && skillOf(step, sourceId, data),
  );
  const answers = useQueries({
    queries: later.map((step) => checkQuery({ ...step, computer, sourceId })),
  });
  const reasons = new Map(
    later.flatMap(({ bot }, i) => {
      const found = answers[i].data;
      const name = data.bots?.find((b) => b.id === bot!.id)?.name;
      return found && found.state !== "ready"
        ? [[bot!.id, `${name ?? "A next step"} will wait. ${found.reason}`]]
        : [];
    }),
  );
  return [...reasons].map(([id, reason]) => (
    <p key={id} className="waiting">
      {reason}
    </p>
  ));
}
