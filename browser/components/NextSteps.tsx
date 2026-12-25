import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { comparisonStart } from "../../shared/schema/comparisons.ts";
import {
  conflictLimit,
  promptLimit,
  type LaunchRequest,
  type NextSteps,
} from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { author, type StepId } from "../../shared/schema/workflows.ts";
import {
  blanks,
  botAt,
  canFollow,
  stepNames,
  stepsAfter,
  workflowOf,
} from "../../shared/workflows.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { CommenterNote, useCommenter } from "./Commenter.tsx";
import { StepBot } from "./TaskWorkflow.tsx";
import { TooLong } from "./TooLong.tsx";

// What continues the work of a launch, if the project has a workflow and the owner
// wants it for this task.
export function useNextSteps(
  project: DuckyProject | undefined,
  // Absent until the form is filled.
  request: LaunchRequest | undefined,
  first = true,
) {
  const { data } = useDucky();
  const { bots } = data;
  const [follow, setFollow] = useState(first);
  // A retry in the same form must never start a step twice.
  const [ids] = useState(() => ({
    open: crypto.randomUUID(),
    review: crypto.randomUUID(),
    fix: crypto.randomUUID(),
    conflicts: Array.from({ length: conflictLimit }, () => crypto.randomUUID()),
  }));
  const workflow =
    project && workflowOf(data.workflows?.saved, project.sourceId);
  const offered =
    !!project && !!workflow?.on && !!request && canFollow(request);
  const on = offered && follow;
  const posting = on && !!botAt("review", workflow, bots)?.comments;
  const commenting = useCommenter(project?.id, posting);
  const { comments } = commenting;
  const start = useQuery({
    enabled: on,
    queryKey: ["base", project?.id],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      read(`/api/projects/${project!.id}/start`, comparisonStart, {
        signal,
        failure: "Ducky could not read the default branch.",
      }),
  });
  const base = start.isFetching ? undefined : start.data?.base;
  // A reviewer that cannot post never starts in silence.
  const steps =
    on && base && (!posting || comments)
      ? stepsAfter(request, { workflow, bots, project, base, comments, ids })
      : undefined;
  const long = Object.values(steps ?? {}).some(
    (step) => step && step.prompt.length > promptLimit.project,
  );
  return {
    offered,
    follow,
    setFollow,
    posting,
    commenting,
    start,
    steps,
    blocked: on && (!steps || long),
  };
}

export function FollowOption({
  next: { offered, follow, setFollow, posting, commenting, start, steps },
}: {
  next: ReturnType<typeof useNextSteps>;
}) {
  const { data } = useDucky();
  if (!offered) return null;
  return (
    <div className="follow">
      <label className="related-option">
        <input
          type="checkbox"
          checked={follow}
          onChange={(e) => setFollow(e.target.checked)}
        />
        Follow the workflow
      </label>
      {!follow ? (
        <small>Nothing starts by itself after this agent.</small>
      ) : (
        <>
          {posting && <CommenterNote {...commenting} />}
          {start.isFetching ? (
            <small role="status">Reading the default branch…</small>
          ) : (
            start.isError && (
              <p role="alert">
                {start.error.message}{" "}
                <button onClick={() => start.refetch()}>Retry</button>
              </p>
            )
          )}
          {steps && <StepList steps={steps} />}
          {steps && data.plans?.paused && (
            <p className="waiting">
              Planned starts are paused on the Agents page, so the next steps
              wait.
            </p>
          )}
        </>
      )}
    </div>
  );
}

// The steps after the code, with the exact prompt of each one.
export function StepList({
  steps: { open, review, fix, conflicts },
}: {
  steps: NextSteps;
}) {
  const list = [
    { id: "open", by: open ? author : "you", prompt: open?.prompt },
    ...(review
      ? [{ id: "review", by: review.bot?.id, prompt: review.prompt } as const]
      : []),
    ...(fix
      ? [{ id: "fix", by: fix.bot?.id ?? author, prompt: fix.prompt } as const]
      : []),
  ] as const;
  return (
    <>
      <ol className="next-steps" aria-label="Next steps">
        {list.map((step) => (
          <Step key={step.id} {...step} />
        ))}
      </ol>
      <small>Then the task is ready for you.</small>
      {conflicts && (
        <>
          <h4 className="any-time">If it gets conflicts</h4>
          <ul className="next-steps" aria-label="If it gets conflicts">
            <Step
              id="conflicts"
              by={conflicts.bot?.id ?? author}
              prompt={conflicts.prompt}
            />
          </ul>
          <small>
            At any time until the pull request is merged or closed, at most{" "}
            {conflictLimit} times.
          </small>
        </>
      )}
      {(review || fix || conflicts) && (
        <small>
          Ducky adds only what is marked in the prompts: the number of the pull
          request, its commit and the findings.
        </small>
      )}
    </>
  );
}

function Step({
  id,
  by,
  prompt,
}: {
  id: StepId;
  by?: string;
  // Absent when the owner does it.
  prompt?: string;
}) {
  return (
    <li>
      <b>{stepNames[id]}</b>
      <span className="muted">
        <StepBot by={by} />
        {!prompt && ", with Open PR"}
      </span>
      {prompt && (
        <details>
          <summary>
            Prompt <code>{prompt.length} characters</code>
          </summary>
          <pre>
            <Blanks text={prompt} />
          </pre>
        </details>
      )}
      {prompt && <TooLong length={prompt.length} limit={promptLimit.project} />}
    </li>
  );
}

const names: string[] = Object.values(blanks);

// Marks what Ducky fills in later.
const Blanks = ({ text }: { text: string }) =>
  text
    .split(new RegExp(`(${names.join("|")})`))
    .map((part, i) =>
      names.includes(part) ? <mark key={i}>{part}</mark> : part,
    );
