import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  conflictLimit,
  type ApprovedLaunch,
  type LaunchRequest,
  type NextSteps,
} from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  author,
  projectStart,
  type StepId,
} from "../../shared/schema/workflows.ts";
import {
  blanks,
  botsAt,
  canFollow,
  stepNames,
  stepsAfter,
  workflowOf,
} from "../../shared/workflows.ts";
import {
  approvedBlank,
  reviewsArchitecture,
} from "../../shared/architecture.ts";
import { fileBlank, opinionBlank } from "../../shared/designs.ts";
import { worktreeBlank } from "../../shared/launch.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useCommenter } from "./Commenter.tsx";
import { StepBot } from "./TaskWorkflow.tsx";

// What continues the work of a launch, if the project has a workflow and the owner
// wants it for this task.
export function useNextSteps(
  project: DuckyProject | undefined,
  // Absent until the form is filled.
  request: LaunchRequest | undefined,
  // Whether the launch starts with a design.
  designed: boolean,
  // The plan that is changed.
  planned?: ApprovedLaunch,
) {
  const { data } = useDucky();
  const { bots } = data;
  const [follow, setFollow] = useState(!planned || !!planned.workflow);
  // A retry in the same form must never start a step twice.
  const [ids] = useState(() => ({
    open: crypto.randomUUID(),
    fix: crypto.randomUUID(),
    conflicts: Array.from({ length: conflictLimit }, () => crypto.randomUUID()),
  }));
  const [reviewIds] = useState(() => new Map<string, string>());
  const reviewId = (bot: string) => {
    if (!reviewIds.has(bot)) reviewIds.set(bot, crypto.randomUUID());
    return reviewIds.get(bot)!;
  };
  const workflow =
    project && workflowOf(data.workflows?.saved, project.sourceId);
  const reviewers = workflow ? botsAt("review", workflow, bots) : [];
  // The reviewers that the owner put in or left out for this task, by ID.
  const [chosen, choose] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      planned?.workflow
        ? reviewers.map(({ id }) => [
            id,
            !!planned.workflow!.review?.some((r) => r.bot?.id === id),
          ])
        : [],
    ),
  );
  const wanted = reviewers.filter(
    ({ id, job }) => chosen[id] ?? (designed || !reviewsArchitecture(job)),
  );
  // Who is there only because of the design.
  const withDesign = !designed
    ? []
    : reviewers.filter(
        ({ id, job }) => reviewsArchitecture(job) && chosen[id] === undefined,
      );
  const offered =
    !!project && !!workflow?.on && !!request && canFollow(request);
  const on = offered && follow;
  const posting = on && wanted.some((bot) => bot.comments);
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
      read(`/api/projects/${project!.id}/start`, projectStart, {
        signal,
        failure: "Ducky could not read the default branch.",
      }),
  });
  const base = start.isFetching ? undefined : start.data?.base;
  const after = (base: string) =>
    offered
      ? stepsAfter(request, {
          ...{ workflow, bots, project, base, comments },
          ids: {
            ...ids,
            review: Object.fromEntries(
              wanted.map(({ id }) => [id, reviewId(id)]),
            ),
            withDesign: withDesign.map(({ id }) => id),
          },
        })
      : undefined;
  // A reviewer that cannot post never starts in silence.
  const steps = on && base && (!posting || comments) ? after(base) : undefined;
  return {
    // Whether the project has a workflow at all.
    on: !!workflow?.on,
    // Whether the team can continue this launch.
    offered,
    // Who does each step, unless the owner wants nobody. It does not depend on what
    // Ducky still reads, but the prompts do, so only `steps` can be shown and sent.
    team: steps ?? (on ? after("") : undefined),
    follow,
    setFollow,
    reviewers,
    wanted,
    want: (id: string, on: boolean) => choose((old) => ({ ...old, [id]: on })),
    withDesign,
    // Who does not review, because there is no design.
    withoutDesign: designed
      ? []
      : reviewers.filter(
          (bot) => reviewsArchitecture(bot.job) && !wanted.includes(bot),
        ),
    posting,
    commenting,
    start,
    steps,
    missing: on && !steps,
  };
}

// The steps after the code, with the exact prompt of each one.
export function StepList({
  steps: { open, review, fix, conflicts },
}: {
  steps: NextSteps;
}) {
  const list = [
    { id: "open", by: open ? author : "you", prompt: open?.prompt },
    ...(review ?? []).map(
      ({ bot, prompt }) => ({ id: "review", by: bot?.id, prompt }) as const,
    ),
    ...(fix
      ? [{ id: "fix", by: fix.bot?.id ?? author, prompt: fix.prompt } as const]
      : []),
  ] as const;
  return (
    <>
      <ol className="next-steps" aria-label="Next steps">
        {list.map((step) => (
          <Step key={step.id + step.by} {...step} />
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
      <Added
        prompts={[...list, conflicts].flatMap((step) => step?.prompt ?? [])}
      />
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
    </li>
  );
}

// What Ducky fills in later, and how the page names it.
const filled: Record<string, string> = {
  [fileBlank]: "the name of the file of the design",
  [opinionBlank]: "the name of the file of the opinion",
  [approvedBlank]: "how to read the approved design",
  [blanks.prNumber]: "the number of the pull request",
  [blanks.revision]: "its commit",
  [blanks.findings]: "the findings",
  [worktreeBlank]: "whether the worktree of a reviewer is new or shared",
};

const names = Object.keys(filled);

// Says what the prompts do not have yet.
export function Added({ prompts }: { prompts: string[] }) {
  const parts = names
    .filter((name) => prompts.some((text) => text.includes(name)))
    .map((name) => filled[name]);
  const last = parts.pop();
  if (!last) return null;
  const all = parts.length ? parts.join(", ") + " and " + last : last;
  return <small>Ducky adds only what is marked in the prompts: {all}.</small>;
}

// Marks what Ducky fills in later.
export const Blanks = ({ text }: { text: string }) =>
  text
    .split(new RegExp(`(${names.join("|")})`))
    .map((part, i) =>
      names.includes(part) ? <mark key={i}>{part}</mark> : part,
    );
