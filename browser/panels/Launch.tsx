import { useNewWork } from "../lib/written.ts";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type Draft } from "../components/AgentActions.tsx";
import { NewAgent, type Sent } from "../components/NewAgent.tsx";
import { holding, isHeld } from "../lib/client.ts";
import { DuckyContext, useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import {
  challengeDesign,
  launch as sendLaunch,
  launchNotice,
  refreshAccounts,
  startDesign,
} from "../lib/launch.ts";
import { usePlanning } from "../lib/plans.ts";
import { type Popup } from "../lib/popup.ts";
import { useSnapshots } from "../lib/snapshots.ts";
import { designEntry, projectFor, taskEntry, toolsOf } from "../lib/work.ts";
import { compassEntry, withAccepted } from "../lib/compass.ts";
import { gardenEntry, gardenTitle, withCleanup } from "../lib/garden.ts";
import { lessonEntry } from "../lib/lessonsWork.ts";
import { evaluatesIdea } from "../../shared/evaluations.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { inProject } from "../../shared/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

type Start = Sent & { build?: ApprovedLaunch };

// Starts an agent in a project, now or later.
function Launch(draft: Draft) {
  const { challenge, from, lessons, repair, source, plan, writes } = draft;
  const ducky = useDucky();
  const { close, data, finish, finishOn, open, refresh, report } = ducky;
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
  const planning = usePlanning({
    back: work ? taskEntry(work.task) : plan && from,
  });
  const gone = useGone();
  const launching = useMutation({
    mutationKey: holding("launch"),
    retry: false,
    // With `build`, the agent writes the design of that launch.
    async mutationFn({ request, build, ...choices }: Start) {
      if (work) await work.save();
      return challenge
        ? challengeDesign(challenge.design.id, request)
        : build
          ? startDesign(request, build, choices)
          : sendLaunch({ ...request, ...choices });
    },
    onSuccess(launched, { request, build }) {
      finish();
      const task = here && listed.find((t) => t.id === request.taskId);
      if (!gone.current) {
        if (challenge) finishOn(designEntry(challenge.design));
        // The overview of a project with a task list does not show it.
        else if (work && work.idea) finishOn(taskEntry(work.task));
        else if (task) open(taskEntry(task));
      }
      report(
        launchNotice(
          launched,
          challenge
            ? "Second opinion started"
            : build
              ? "Design started"
              : request.existingAgentId
                ? "Sent to agent"
                : request.repair
                  ? "Repair started"
                  : request.lessons
                    ? draft.compass
                      ? "An agent writes the files"
                      : draft.cleanup
                        ? "An agent does the cleanup"
                        : "An agent writes the rules"
                    : undefined,
        ),
      );
    },
    onError: refreshAccounts,
    onSettled: () => void refresh(),
  });
  if (!project) return null;
  const { error, variables } = launching;
  const sent = variables?.request;
  const view = elsewhere ? data : ducky.shown;
  const tasks = here ? listed : data.tasks.filter((t) => inProject(t, project));
  // The overview does not list the task of each design.
  const asked = challenge && {
    ...{ id: challenge.design.taskId, title: challenge.design.title, url: "" },
    ...tasks.find((t) => t.id === challenge.design.taskId),
  };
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
        busy={launching.isPending || planning.busy}
        submit={(sent, awaited) => {
          if (awaited)
            planning.act(
              {
                type: "create",
                ...sent,
                condition: awaited.condition,
                replaces: plan?.id,
              },
              awaited.title,
              work?.save,
            );
          else if (!isHeld("launch")) launching.mutate(sent);
        }}
        submitDesign={(request, { request: build, ...choices }) => {
          if (!isHeld("launch"))
            launching.mutate({ request, build, ...choices });
        }}
        cancel={close}
        confirmed={launching.reset}
      />
      {error && (
        <p role="alert" className="failed">
          {error.message} Check{" "}
          {sent ? orchestratorNames[sent.orchestrator] : "the agent tool"}{" "}
          before retrying.
        </p>
      )}
      {launching.isPending && (
        <p role="status">
          {sent?.existingAgentId
            ? "Sending to agent…"
            : sent?.worktreeId || challenge
              ? "Starting agent…"
              : "Creating worktree and starting agent…"}
        </p>
      )}
      {planning.error && (
        <p className="failed" role="alert">
          {planning.error.message}
        </p>
      )}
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
      <Launch {...draft} />
    </DuckyContext.Provider>
  );
}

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
  Content({ projectId, ...draft }) {
    const reads = projectId ?? draft.plan?.request.projectId;
    return reads ? (
      <InProject {...draft} projectId={reads} />
    ) : draft.compass || draft.cleanup ? (
      <Accepted {...draft} />
    ) : (
      <Launch {...draft} />
    );
  },
};
