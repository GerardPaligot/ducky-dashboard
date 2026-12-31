import { useKept } from "../lib/forms.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useQuery } from "@tanstack/react-query";
import {
  conflictLimit,
  type ApprovedLaunch,
  type LaunchRequest,
  type NextSteps,
} from "../../shared/schema/launch.ts";
import { onPull, type ReviewPlace } from "../../shared/schema/local.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  author,
  projectStart,
  type StepId,
} from "../../shared/schema/workflows.ts";
import { botsAt, onlyWithDesign, useAt } from "../../shared/workflows-bots.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import {
  blanks,
  canFollow,
  opensItself,
  stepsAfter,
  followedBy,
} from "../../shared/workflows-steps.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { approvedBlank } from "../../shared/architecture.ts";
import { nameBlanks } from "../../shared/branches.ts";
import { endBlanks } from "../../shared/completions.ts";
import { fileBlank, opinionBlank } from "../../shared/designs.ts";
import { updateBlanks } from "../../shared/early.ts";
import { checkBlanks, sendBacks } from "../../shared/final.ts";
import { worktreeBlank } from "../../shared/launch.ts";
import { localBlanks, reviewPlaceOf } from "../../shared/local.ts";
import { alwaysReviews, ruleOf } from "../../shared/rules.ts";
import { read } from "../lib/connection.ts";
import { whereName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useCommenter } from "./Commenter.tsx";
import { StepBot } from "./Steps.tsx";

// What continues the work of a launch, if the project has a workflow and the owner
// wants it for this task.
export function useNextSteps(
  project: DuckyProject | undefined,
  // Absent until the form is filled.
  request: LaunchRequest | undefined,
  // Whether the launch starts with a design.
  designed: boolean,
  // The plan that is changed.
  plan?: Pick<Plan, "request" | "always" | "byHand">,
  // The work that only Ducky has the text of.
  tasks: Task[] = [],
) {
  const planned = plan?.request;
  const { data } = useDucky();
  const { bots } = data;
  const [follow, setFollow] = useKept("follow", !planned || !!planned.workflow);
  // A retry in the same form must never start a step twice.
  const [ids] = useKept(
    "ids",
    () => ({
      commit: crypto.randomUUID(),
      open: crypto.randomUUID(),
      fix: crypto.randomUUID(),
      conflicts: Array.from({ length: conflictLimit }, () =>
        crypto.randomUUID(),
      ),
    }),
    { once: true },
  );
  const [reviewIds] = useKept("reviewIds", () => new Map<string, string>(), {
    once: true,
  });
  const reviewId = (bot: string) => {
    if (!reviewIds.has(bot)) reviewIds.set(bot, crypto.randomUUID());
    return reviewIds.get(bot)!;
  };
  const workflow = project && followedBy(project, data.workflows?.saved);
  // Without a code service, the work ends on this Mac, and the bots review it there.
  const stays = !!project && !hasCode(project);
  const reviewers = workflow ? botsAt("review", workflow, bots) : [];
  // The reviewers that the owner put in or left out for this task, by ID.
  const [chosen, choose] = useKept<Record<string, boolean>>("chosen", () =>
    Object.fromEntries(
      planned?.workflow
        ? reviewers.map(({ id }) => [
            id,
            !!planned.workflow!.review?.some((r) => r.bot?.id === id),
          ])
        : [],
    ),
  );
  // What the reviewers do that the owner did not leave out.
  const uses = reviewers
    .filter(({ id }) => chosen[id] !== false)
    .map((bot) => useAt("review", bot.kind));
  const wanted = reviewers.filter(
    ({ id, kind }) => chosen[id] ?? (designed || !onlyWithDesign(kind, uses)),
  );
  // Those that review only when the change needs them, with their rule.
  const first = alwaysReviews(wanted.map((b) => useAt("review", b.kind)));
  // Or when the Chief of Staff says so, except those that the owner turned on by hand. A plan
  // that is changed shows its whole list as chosen, so only a click counts.
  const [byHand, setByHand] = useKept("byHand", plan?.byHand ?? []);
  const sourceId = project?.sourceId ?? "";
  const saved = reviewPlaceOf(data.workflows?.places, sourceId);
  const choosing =
    saved.chooses === "lead" && !!chiefOf(bots, sourceId, workflow?.final);
  const conditional = wanted.flatMap((bot, i) => {
    if (i === first) return [];
    const rule = ruleOf(data.workflows?.rules, sourceId, bot.id);
    const byLead = choosing && !byHand.includes(bot.id);
    return rule || byLead ? { bot, rule, byLead } : [];
  });
  // Those that the owner wants for this task in any case, by ID.
  const [always, setAlways] = useKept("always", plan?.always ?? []);
  const checker = workflow && botsAt("final", workflow, bots).at(0);
  const [checked, setChecked] = useKept(
    "checked",
    !planned?.workflow || !!planned.workflow.final,
  );
  const [byYou, setByYou] = useKept("byYou", !!planned?.workflow?.final?.byYou);
  // Whether Ducky can merge this task by itself.
  const byDucky =
    checked &&
    !!project &&
    !stays &&
    !request?.lessons &&
    mergesItself(project.sourceId, data);
  // Who is there only because of the design.
  const withDesign = !designed
    ? []
    : reviewers.filter(
        ({ id, kind }) =>
          onlyWithDesign(kind, uses) && chosen[id] === undefined,
      );
  const offered =
    !!project && !!workflow?.on && !!request && canFollow(request);
  const on = offered && (stays || follow);
  // Where the bots review this task. The setting decides, until the owner does it here. A
  // plan keeps its own choice.
  const [here, setPlace] = useKept<ReviewPlace["in"] | undefined>(
    "place",
    planned?.workflow?.review?.length
      ? planned.workflow.local
        ? "ducky"
        : onPull
      : undefined,
  );
  const place = here ?? saved.in;
  // A repair and the rules of the project get their review on the pull request.
  const placeable =
    on && !stays && wanted.length > 0 && !request.repair && !request.lessons;
  const inDucky = on && (stays || (placeable && place === "ducky"));
  const posting = on && !inDucky && wanted.some((bot) => bot.comments);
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
          ...{ workflow, bots, project, base, comments, tasks },
          local: inDucky ? { summary: saved.summary } : undefined,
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
  const kept = conditional.flatMap(({ bot: { id } }) =>
    always.includes(id) ? id : [],
  );
  const turnedOn = wanted.flatMap(({ id }) => (byHand.includes(id) ? id : []));
  return {
    // Whether the project has a workflow at all.
    on: !!workflow?.on,
    // Whether the team can continue this launch.
    offered,
    // The work stays on this Mac, and somebody has to commit it there.
    stays,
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
    want(id: string, on: boolean) {
      choose((old) => ({ ...old, [id]: on }));
      setByHand((old) => [...old.filter((x) => x !== id), ...(on ? [id] : [])]);
    },
    conditional,
    always: kept,
    // What a start gets beside its steps.
    choices: steps && {
      always: kept.length ? kept : undefined,
      byHand: turnedOn.length ? turnedOn : undefined,
    },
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
          (bot) => onlyWithDesign(bot.kind, uses) && !wanted.includes(bot),
        ),
    placeable,
    place,
    setPlace,
    inDucky,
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
  steps: { local, open, review, fix, final, conflicts },
}: {
  steps: NextSteps;
}) {
  const opening = {
    ...{ id: "open" as const, by: open ? author : "you" },
    prompt: open?.prompt,
  };
  const list = [
    local
      ? { id: "commit" as const, by: author, prompt: local.prompt }
      : opening,
    ...(review ?? []).map((step) => shown("review", step)),
    ...(fix ? [shown("fix", fix, author)] : []),
    ...(local && !local.stays ? [opening] : []),
    ...(final ? [shown("final", final.check)] : []),
  ];
  const back = sentBack(final);
  const { data } = useDucky();
  // Every step is on the computer of the launch.
  const one = final?.check ?? fix ?? review?.[0];
  const on = whereName(data, one?.computer);
  return (
    <>
      <ol className="next-steps" aria-label="Next steps">
        {list.map((step) => (
          <Step key={step.id + step.by} {...step} />
        ))}
      </ol>
      <small>
        {local?.stays
          ? `Then the work is finished on ${on}, and you merge it.`
          : !final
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
      <small>When a bot starts, Ducky adds how to send its report.</small>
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
  [endBlanks.key]: "the key of this task",
  [localBlanks.key]: "the key of this review",
  [localBlanks.fixKey]: "the key of these findings",
  [localBlanks.commit]: "the commit of the work",
  [localBlanks.pull]: "the number of the pull request, if there is one",
  [localBlanks.summary]: "the summary of the review",
  [nameBlanks.key]: "the key for the name of the branch",
  [nameBlanks.remote]: "the name of the branch on the code service",
  [updateBlanks.way]: "how to get the merged code",
  [updateBlanks.files]: "the files that changed on both sides",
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
