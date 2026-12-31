import {
  onDesign,
  onLaunch,
  pullOf,
  onPlan,
  useClick,
  useOff,
} from "../lib/clicking.ts";
import { useForm } from "../lib/forms.ts";
import { type PlanRequest } from "../../shared/schema/plans.ts";
import { useNewWork } from "../lib/written.ts";
import { useState } from "react";
import { type Draft } from "../components/AgentActions.tsx";
import { NewAgent, type Sent } from "../components/NewAgent.tsx";
import { DuckyContext, useDucky } from "../lib/ducky.ts";
import { launchedOf, launchNotice, startOf } from "../lib/launch.ts";
import { planNotice, type Awaited } from "../lib/plans.ts";
import { withPull, type Popup } from "../lib/popup.ts";
import { useSnapshots } from "../lib/snapshots.ts";
import {
  branchEntry,
  designEntry,
  key,
  projectFor,
  taskEntry,
  toolsOf,
} from "../../shared/state/work.ts";
import { compassEntry, withAccepted } from "../../shared/state/compass.ts";
import {
  gardenEntry,
  gardenTitle,
  withCleanup,
} from "../../shared/state/garden.ts";
import { lessonEntry } from "../../shared/state/lessonsWork.ts";
import { evaluatesIdea } from "../../shared/evaluations.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { inProject } from "../../shared/tasks.ts";

// Starts an agent in a project, now or later.
function Launch(draft: Draft) {
  const { challenge, from, lessons, repair, source, plan, writes } = draft;
  const ducky = useDucky();
  const { close, data, finish, finishOn } = ducky;
  // Another project can list the task of a design too.
  const elsewhere = challenge
    ? challenge.design.projectId !== ducky.projectId
    : !!source && ducky.locate(source).elsewhere;
  const here = elsewhere ? undefined : ducky.project;
  const writing = useNewWork(here, evaluatesIdea(draft.profile));
  const work = writes && writing;
  const opened = work ? work.task : (draft.task ?? ducky.task);
  // The lists do not hold every task that the page can open. After a start that failed, they
  // can have what the form said then.
  const others = work
    ? ducky.tasks.filter((t) => t.id !== work.task.id)
    : ducky.tasks;
  const listed =
    opened && !others.some((t) => t.id === opened.id)
      ? [...others, opened]
      : others;
  const about = challenge ? designEntry(challenge.design) : source;
  // Kept with the form, so a failed poll cannot remove it and its launch ID.
  const [project] = useState(here ?? (about && projectFor(about, data)));
  const act = useClick();
  const form = useForm();
  const other = repair
    ? [key(branchEntry(repair))]
    : lessons
      ? [
          `${draft.compass ? "Compass" : draft.cleanup ? "Garden" : "Lesson"}:` +
            (draft.compass || draft.cleanup ? lessons.projectId : lessons.id),
        ]
      : [];
  // The works that another click kept off when the owner wanted to start.
  const [wanted, want] = useState(challenge ? onDesign(challenge.design) : []);
  const off = useOff(wanted);
  if (!project) return null;
  const view = elsewhere ? data : ducky.shown;
  const tasks = here ? listed : data.tasks.filter((t) => inProject(t, project));
  // The overview does not list the task of each design.
  const asked = challenge && {
    ...{ id: challenge.design.taskId, title: challenge.design.title, url: "" },
    ...tasks.find((t) => t.id === challenge.design.taskId),
  };
  // The end of a start of any kind. `build` is the launch whose design comes first.
  function send(
    { request, ...choices }: Sent,
    {
      build,
      awaited,
      refine,
    }: { build?: Sent; awaited?: Awaited; refine?: true } = {},
  ) {
    const task = listed.find((t) => t.id === request.taskId);
    const about = onLaunch(request, project!.repository, view, other);
    const on = challenge
      ? onDesign(challenge.design)
      : [...about, ...(plan ? onPlan(plan) : [])];
    const { existingAgentId } = request;
    const title =
      task?.title ??
      challenge?.design.title ??
      pullOf(request, project!.repository, view)?.title ??
      project!.name;
    const sent = challenge
      ? "Second opinion started"
      : build
        ? "Design started"
        : existingAgentId
          ? "Sent to agent"
          : request.repair
            ? "Repair started"
            : request.lessons
              ? draft.compass
                ? "An agent writes the files"
                : draft.cleanup
                  ? "An agent does the cleanup"
                  : "An agent writes the rules"
              : undefined;
    const said = (body: unknown) => launchNotice(launchedOf(body), sent);
    const shared = {
      ...{ title, on, form },
      first: work ? work.save : undefined,
      // The same form, with the task and the project of this one.
      again: {
        ...{ kind: "launch" as const, ...draft },
        ...(!writes && { task: opened }),
        projectId: project!.id,
      },
      ...(!awaited &&
        !existingAgentId && {
          start: startOf(title, request),
        }),
    };
    const planned: PlanRequest | undefined = awaited && {
      ...{ type: "create", request, ...choices },
      ...{ condition: awaited.condition, replaces: plan?.id },
    };
    const accepted = refine
      ? act({
          ...{ ...shared, kind: "split", start: undefined },
          request: { type: "start", launch: request, ...choices },
          said: () => "The Assistant reads the task first",
        })
      : planned
        ? act({
            ...{ ...shared, kind: "plan", request: planned },
            said: (body) =>
              planNotice(planned, body, data.plans?.paused, awaited!.title),
          })
        : challenge
          ? act({
              ...{ ...shared, kind: "design", said },
              request: { type: "challenge", id: challenge.design.id, request },
            })
          : build
            ? act({
                ...{ ...shared, kind: "design", said },
                request: {
                  ...{ type: "start", request },
                  ...{ build: build.request, ...choices },
                },
              })
            : act({
                ...{ ...shared, kind: "launch", said },
                request: { ...request, ...choices },
              });
    if (!accepted) return want(on);
    if (challenge) finishOn(designEntry(challenge.design));
    // The overview of a project with a task list does not show it.
    else if (work && (work.idea || awaited)) finishOn(taskEntry(work.task));
    else if (plan && from) finishOn(from);
    else if (!awaited && !work && here && task) finishOn(taskEntry(task));
    else finish();
  }
  return (
    <>
      <NewAgent
        tools={toolsOf(data, project.sourceId, project)}
        project={project}
        data={{
          ...view,
          // The project lists only the pull requests of its tasks.
          prs: plan ? ducky.pulls : view.prs,
          tasks: asked
            ? [...tasks.filter((t) => t.id !== asked.id), asked]
            : tasks,
        }}
        initialTask={asked ?? (repair || lessons ? undefined : opened)}
        draft={draft}
        work={work}
        unread={!!here && ducky.detail.isError}
        agents={data.agents}
        off={off}
        submit={send}
        submitDesign={(request, build) => {
          const { request: _, ...choices } = build;
          send({ request, ...choices }, { build });
        }}
        cancel={close}
      />
    </>
  );
}

// A plan or an evaluation opens from any page, but the form needs the tasks of its project.
// So it reads that project here, and the page behind stays as it is.
function InProject({ projectId, ...draft }: Draft & { projectId: string }) {
  const ducky = useDucky();
  const { live, ...snapshots } = useSnapshots(projectId);
  return (
    <DuckyContext.Provider value={{ ...ducky, ...snapshots }}>
      <Form {...draft} />
    </DuckyContext.Provider>
  );
}

const Form = (draft: Draft) =>
  draft.compass || draft.cleanup ? (
    <Accepted {...draft} />
  ) : (
    <Launch {...draft} />
  );

// The form of the accepted principles and goals, and the one of an accepted cleanup, are the one
// of the accepted rules.
function Accepted(draft: Draft) {
  const ducky = useDucky();
  const accepting = draft.cleanup ? withCleanup : withAccepted;
  const add = (data: Snapshot) => accepting(data, draft.lessons!);
  // The prompt is made from what the page shows.
  const own = { data: add(ducky.data), shown: add(ducky.shown) };
  return (
    <DuckyContext.Provider value={{ ...ducky, ...own }}>
      <Launch {...draft} />
    </DuckyContext.Provider>
  );
}

export const launch: Popup<Draft> = {
  className: "project-form launch-form",
  origin: ({ challenge, cleanup, compass, from, lessons, source }) =>
    challenge
      ? designEntry(challenge.design)
      : lessons
        ? compass
          ? compassEntry({ projectId: lessons.projectId, waits: 0 })
          : cleanup
            ? gardenEntry({
                ...{ id: lessons.projectId, projectId: lessons.projectId },
                title: gardenTitle,
              })
            : lessonEntry(lessons)
        : (from ?? source),
  form: ({ challenge, from, lessons, plan, repair, source, task, ...draft }) =>
    [
      "launch",
      ...[location.hash, draft.projectId, draft.profile, draft.prNumber],
      ...[draft.writes, draft.reuse, task?.id, plan?.id, lessons?.id],
      ...[challenge?.version, repair?.commit, source && key(source)],
      from && key(from),
    ].join(":"),
  // The form refuses a pull request that is not at the commit that it opened with.
  renew: ({ source, ...draft }, data) => ({
    ...draft,
    source: source && withPull({ entry: source }, data).entry,
  }),
  Content({ projectId, ...draft }) {
    const reads = projectId ?? draft.plan?.request.projectId;
    return reads ? (
      <InProject {...draft} projectId={reads} />
    ) : (
      <Form {...draft} />
    );
  },
};
