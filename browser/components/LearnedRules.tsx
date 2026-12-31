import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { ruleStates, seenIn, stateOrder } from "../../shared/learned-rules.ts";
import { howNames } from "../../shared/lessons.ts";
import {
  shownRule,
  type RuleCount,
  type ShownRule,
} from "../../shared/schema/learned-rules.ts";
import { type RuleState } from "../../shared/schema/rule-parts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { ago } from "../../shared/state/work.ts";
import { Explain } from "./Explain.tsx";
import { cameIn, CommentLinks } from "./RuleParts.tsx";
import { Status } from "./ui.tsx";

const tones: Record<RuleState, string> = {
  back: "waiting",
  early: "idle",
  less: "running",
  never: "passed",
  gone: "idle",
};

const few = 5;

const numbers = (since: RuleCount, before: RuleCount) =>
  cameIn({ since: seenIn(since), before: seenIn(before) });

// The rules that merged pull requests brought, and how often each mistake came since.
export function LearnedRules({
  project,
  stamp = "",
}: {
  project: DuckyProject;
  // It changes when there can be new numbers.
  stamp?: string;
}) {
  const { data: snapshot } = useDucky();
  const [all, setAll] = useState(false);
  const states = snapshot.lessons?.followed?.find(
    (f) => f.projectId === project.id,
  )?.states;
  const { data, error, refetch } = useQuery({
    queryKey: ["learned-rules", project.id, stamp, JSON.stringify(states)],
    enabled: !!states,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      read(
        "/api/lessons/rules?" + new URLSearchParams({ project: project.id }),
        z.array(shownRule),
        { signal, failure: "Ducky could not read the rules." },
      ),
  });
  // Without a merged rule there is nothing to follow.
  if (!states) return null;
  const more = (data?.length ?? 0) - few;
  return (
    <section className="learned-rules" aria-label="Rules that Ducky follows">
      <span className="name-about">
        <h4>Rules that Ducky follows</h4>
        <Explain of="followed" />
      </span>
      {error && (
        <p role="alert" className="failed">
          {error.message}{" "}
          <button className="inline-action" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      )}
      <ul className="rule-counts" aria-label="How many rules are in each state">
        {stateOrder.map(
          (state) =>
            !!states[state] && (
              <li key={state}>
                <b>{states[state]}</b> {ruleStates[state]}
              </li>
            ),
        )}
      </ul>
      <ol aria-label="Rules">
        {data?.slice(0, all ? undefined : few).map((rule) => (
          <Row key={rule.id} {...{ rule, project }} />
        ))}
      </ol>
      {more > 0 && !all && (
        <button className="textbtn" onClick={() => setAll(true)}>
          Show {more} more
        </button>
      )}
      <p className="muted">
        These numbers do not say why. The bots, the reviewers and the work also
        change.
      </p>
    </section>
  );
}

function Row({
  project: { repository },
  rule: { before, earlier, file, how, mergedAt, pull, since, state, text },
}: {
  project: DuckyProject;
  rule: ShownRule;
}) {
  return (
    <li>
      <Status tone={tones[state]}>{ruleStates[state]}</Status>
      <p>{text}</p>
      <p>{numbers(since, before)}</p>
      <small className="muted">
        {howNames[how]} in <code>{file}</code>, since #{pull}, {ago(mergedAt)}
      </small>
      {since.comments.length > 0 && (
        <div className="lesson-comments">
          <CommentLinks comments={since.comments} repository={repository} />
        </div>
      )}
      {earlier && (
        <details className="more">
          <summary>Its earlier version</summary>
          <p>{earlier.text}</p>
          <small className="muted">
            The mistake came back in {seenIn(earlier.since).count} of{" "}
            {counted(seenIn(earlier.since).of, "pull request")}.
          </small>
        </details>
      )}
    </li>
  );
}
