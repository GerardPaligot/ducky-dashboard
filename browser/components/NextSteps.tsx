import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  conflictLimit,
  type ApprovedLaunch,
  type LaunchRequest,
  type NextSteps,
} from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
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
  comparesDesign,
  mergesItself,
  opensItself,
  stepNames,
  stepsAfter,
  useAt,
  workflowOf,
} from "../../shared/workflows.ts";
import { approvedBlank } from "../../shared/architecture.ts";
import { fileBlank, opinionBlank } from "../../shared/designs.ts";
import { checkBlanks, sendBacks } from "../../shared/final.ts";
import { worktreeBlank } from "../../shared/launch.ts";
import { alwaysReviews, ruleOf } from "../../shared/rules.ts";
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
  plan?: Pick<Plan, "request" | "always">,
) {
  const planned = plan?.request;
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
    ({ id, kind }) => chosen[id] ?? (designed || !comparesDesign(kind)),
  );
  // Those that review only when the change needs them, with their rule.
  const first = alwaysReviews(wanted.map((b) => useAt("review", b.kind)));
  const conditional = wanted.flatMap((bot, i) => {
    const rule =
      i !== first && ruleOf(data.workflows?.rules, project!.sourceId, bot.id);
    return rule ? { bot, rule } : [];
  });
  // Those that the owner wants for this task in any case, by ID.
  const [always, setAlways] = useState(plan?.always ?? []);
  const checker = workflow && botsAt("final", workflow, bots).at(0);
  const [checked, setChecked] = useState(
    !planned?.workflow || !!planned.workflow.final,
  );
  const [byYou, setByYou] = useState(!!planned?.workflow?.final?.byYou);
  // Whether Ducky can merge this task by itself.
  const byDucky =
    checked &&
    !!project &&
    !request?.lessons &&
    mergesItself(project.sourceId, data);
  // Who is there only because of the design.
  const withDesign = !designed
    ? []
    : reviewers.filter(
        ({ id, kind }) => comparesDesign(kind) && chosen[id] === undefined,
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
            final: checked ? { byYou: byDucky && byYou } : undefined,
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
    // Its agent opens the pull request by itself.
    alone: !!request && opensItself(request),
    work: request?.repair ? "repair" : request?.lessons ? "work" : "task",
    // Who does each step, unless the owner wants nobody. It does not depend on what
    // Ducky still reads, but the prompts do, so only `steps` can be shown and sent.
    team: steps ?? (on ? after("") : undefined),
    follow,
    setFollow,
    reviewers,
    wanted,
    want: (id: string, on: boolean) => choose((old) => ({ ...old, [id]: on })),
    conditional,
    always: conditional.flatMap(({ bot: { id } }) =>
      always.includes(id) ? id : [],
    ),
    wantAlways: (id: string, on: boolean) =>
      setAlways((old) => [...old.filter((x) => x !== id), ...(on ? [id] : [])]),
    // Who does the final check, if the project has one, and whether this task wants it.
    checker,
    checked,
    setChecked,
    byDucky,
    // Only the owner merges the rules of the project.
    onlyByYou: !!request?.lessons,
    // The owner merges this task, although Ducky could.
    byYou,
    setByYou,
    withDesign,
    // Who does not review, because there is no design.
    withoutDesign: designed
      ? []
      : reviewers.filter(
          (bot) => comparesDesign(bot.kind) && !wanted.includes(bot),
        ),
    posting,
    commenting,
    start,
    steps,
    missing: on && !steps,
  };
}

// What the list says about a step. `other` does one that has no bot.
const shown = <Id extends string>(
  id: Id,
  { bot, profile, prompt }: Pick<ApprovedLaunch, "bot" | "profile" | "prompt">,
  other?: typeof author,
) => ({ id, by: bot?.id ?? other, use: profile, prompt });

// The steps after the code, with the exact prompt of each one.
export function StepList({
  steps: { open, review, fix, final, conflicts },
}: {
  steps: NextSteps;
}) {
  const list = [
    { id: "open", by: open ? author : "you", prompt: open?.prompt } as const,
    ...(review ?? []).map((step) => shown("review", step)),
    ...(fix ? [shown("fix", fix, author)] : []),
    ...(final ? [shown("final", final.check)] : []),
  ];
  const back = sentBack(final);
  return (
    <>
      <ol className="next-steps" aria-label="Next steps">
        {list.map((step) => (
          <Step key={step.id + step.by} {...step} />
        ))}
      </ol>
      <small>
        {!final
          ? "Then the task is ready for you."
          : final.byYou
            ? "Then you merge this one yourself."
            : "Then you merge, or Ducky does if the project allows it."}
      </small>
      {back.length > 0 && (
        <>
          <h4 className="any-time">If the final check sends it back</h4>
          <ul
            className="next-steps"
            aria-label="If the final check sends it back"
          >
            {back.map(({ id, name, by, use, prompt }) => (
              <Step key={id} id="final" {...{ name, by, use, prompt }} />
            ))}
          </ul>
          <small>
            At most {sendBacks} times. After that, the final check asks you.
          </small>
        </>
      )}
      {conflicts && (
        <>
          <h4 className="any-time">If it gets conflicts</h4>
          <ul className="next-steps" aria-label="If it gets conflicts">
            <Step {...shown("conflicts", conflicts, author)} />
          </ul>
          <small>
            At any time until the pull request is merged or closed, at most{" "}
            {conflictLimit} times.
          </small>
        </>
      )}
      <Added
        prompts={[...list, ...back, conflicts].flatMap(
          (step) => step?.prompt ?? [],
        )}
      />
    </>
  );
}

// Who can get the work back from the final check, and with which prompt. The author
// also gets what the owner answers.
export const sentBack = (final: NextSteps["final"]) =>
  !final
    ? []
    : (
        [
          ["findings", "Fix what is missing", final.findings],
          ["ci", "Fix CI", final.ci],
          [
            "author",
            final.findings && final.ci
              ? "Do what you answer"
              : "Finish the work",
            final.author,
          ],
        ] as const
      ).flatMap(([id, name, step]) =>
        step ? { ...shown(id, step, author), name } : [],
      );

function Step({
  id,
  name = stepNames[id],
  by,
  use,
  prompt,
}: {
  id: StepId;
  name?: string;
  by?: string;
  use?: ProfileId;
  // Absent when the owner does it.
  prompt?: string;
}) {
  return (
    <li>
      <b>{name}</b>
      <span className="muted">
        <StepBot by={by} use={use} />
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
  [checkBlanks.missing]: "what the final check or you found missing",
  [checkBlanks.address]: "the address of Ducky",
  [checkBlanks.key]: "the key of this check",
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
