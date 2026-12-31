import { type ComputerId } from "../../shared/places.ts";
import { type AgentChoice } from "./AgentFields.tsx";
import { useQueries } from "@tanstack/react-query";
import { chosenIn, harnessOf, useOf } from "../../shared/harness.ts";
import { type NextSteps } from "../../shared/schema/launch.ts";
import { checkQuery, type Checked } from "../lib/harness.ts";
import { pluginStates } from "../lib/missingTools.ts";
import { useDucky } from "../lib/ducky.ts";

type Start = Omit<Checked, "computer" | "sourceId">;

type Agent =
  | false
  | undefined
  | {
      // Absent until the form is filled.
      start?: Start | false;
      choice: Pick<AgentChoice, "accounts" | "blocked">;
    };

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
  const asked = [designer, worker].flatMap((agent) =>
    sourceId && agent && agent.start && !agent.choice.blocked
      ? [
          {
            start: { ...agent.start, computer, sourceId },
            account: agent.choice.accounts.account?.name,
          },
        ]
      : [],
  );
  const answers = useQueries({
    queries: asked.map(({ start }) => checkQuery(start)),
  });
  const lines = asked.map((one, i) => ({ ...one, answer: answers[i] }));
  const problems = lines.flatMap(({ answer: { data } }) =>
    data && data.state !== "ready" ? [pluginStates[data.state] + "."] : [],
  );
  return { lines, problem: problems.at(0), later, sourceId, computer };
}

// What each of them starts with, and why it cannot start.
export function SkillNotes({
  computer,
  later,
  lines,
  sourceId,
}: ReturnType<typeof useSkills>) {
  const { data } = useDucky();
  const notes = lines.map(({ account, answer, start }) => {
    const { profile, provider, sourceId } = start;
    const chosen = chosenIn(harnessOf(sourceId, data), profile, provider);
    const wrong = answer.data?.state !== "ready" && answer.data;
    const reason = wrong ? wrong.reason : answer.error?.message;
    // Ducky's instructions need no word here.
    if (!chosen && !reason) return null;
    return (
      <div key={profile} className="skill-note">
        {chosen && (
          <small className="block muted">
            Starts with the skill {chosen.plugin}:{chosen.skill}.
          </small>
        )}
        {reason && (
          <p role="alert" className="waiting">
            {reason}
            {account && ` Account: ${account}.`}{" "}
            <button
              type="button"
              className="inline-action"
              disabled={answer.isFetching}
              onClick={() => void answer.refetch()}
            >
              {answer.isFetching ? "Checking…" : "Check again"}
            </button>
          </p>
        )}
      </div>
    );
  });
  return (
    <>
      {notes}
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
  const { conflicts, final, fix, review = [], update } = steps ?? {};
  const later = [
    ...[...review, fix, conflicts, update?.fixer],
    ...[final?.check, final?.findings, final?.ci],
  ].flatMap((step) => (step?.bot && useOf(step.profile) ? [step] : []));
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
