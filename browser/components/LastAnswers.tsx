import { ArrowUpRight } from "lucide-react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { runItem } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { useHistory } from "../lib/history.ts";
import { runEntry } from "../../shared/state/work.ts";
import { FinalCheck } from "./FinalChecks.tsx";
import { CostState } from "./TaskCosts.tsx";

// The last answers of the final check of a project, which help to decide who merges.
export function LastAnswers({ project }: { project: DuckyProject }) {
  const { card, data, open } = useDucky();
  // The overview only counts them.
  const counted = !!data.workflows?.history?.some(
    (h) => h.sourceId === project.sourceId,
  );
  const {
    data: found,
    error,
    refetch,
  } = useHistory(counted ? project.id : undefined, data.refresh?.startedAt);
  const history = found?.answers;
  if (counted && !found)
    return (
      <section className="panel check-history" aria-label="Last answers">
        <h3>Last answers</h3>
        <CostState
          error={error}
          retry={() => void refetch()}
          what="last answers"
        />
      </section>
    );
  if (!history) return null;
  const { agreed, alone, last, merge } = history;
  return (
    <section className="panel check-history" aria-label="Last answers">
      <h3>
        {last.length === 1
          ? "The last answer"
          : `The last ${last.length} answers`}
      </h3>
      <p>
        {alone} of {last.length} {alone === 1 ? "was" : "were"} decided without
        you.{" "}
        {merge
          ? `${merge} ${merge === 1 ? "answer was" : "answers were"} Merge until now. You merged ${agreed} of them without asking for a change.`
          : "No answer was Merge until now."}
      </p>
      {last.map(({ check, pull, runId, title }) => {
        const run = found.runs.find((r) => r.id === runId);
        const entry = card(runItem(runId)) ?? (run && runEntry(run));
        return (
          <FinalCheck key={check.requestId} check={check} title={title}>
            {entry ? (
              <button
                className="inline-action"
                onClick={() => open(entry, "decisions")}
              >
                Open its task
              </button>
            ) : (
              <a href={pull.url} target="_blank" rel="noreferrer">
                Open #{pull.number} <ArrowUpRight />
              </a>
            )}
          </FinalCheck>
        );
      })}
    </section>
  );
}
