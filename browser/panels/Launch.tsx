import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type Draft } from "../components/AgentActions.tsx";
import { NewAgent } from "../components/NewAgent.tsx";
import { holding, isHeld } from "../lib/client.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import {
  launch as sendLaunch,
  launchNotice,
  refreshAccounts,
  startDesign,
} from "../lib/launch.ts";
import { usePlanning } from "../lib/plans.ts";
import { type Popup } from "../lib/popup.ts";
import { projectFor, taskEntry, toolsOf } from "../lib/work.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { inProject } from "../../shared/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

type Start = { request: ApprovedLaunch; build?: ApprovedLaunch };

// Starts an agent in a project, now or later.
function Launch(draft: Draft) {
  const { source, plan } = draft;
  const ducky = useDucky();
  const { close, data, finish, open, refresh, report } = ducky;
  const elsewhere = !!source && ducky.locate(source).elsewhere;
  const here = elsewhere ? undefined : ducky.project;
  // Kept with the form, so a failed poll cannot remove it and its launch ID.
  const [project] = useState(here ?? (source && projectFor(source, data)));
  const planning = usePlanning();
  const gone = useGone();
  const launching = useMutation({
    mutationKey: holding("launch"),
    retry: false,
    // With `build`, the agent writes the design of that launch.
    mutationFn: ({ request, build }: Start) =>
      build ? startDesign(request, build) : sendLaunch(request),
    onSuccess(launched, { request, build }) {
      finish();
      const task = here && ducky.tasks.find((t) => t.id === request.taskId);
      if (task && !gone.current) open(taskEntry(task));
      report(
        launchNotice(
          launched,
          build
            ? "Design started"
            : request.existingAgentId
              ? "Sent to agent"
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
  return (
    <>
      <NewAgent
        tools={toolsOf(data, project.sourceId)}
        project={project}
        data={{
          ...view,
          // The project lists only the pull requests of its tasks.
          prs: plan ? ducky.pulls : view.prs,
          tasks: here
            ? ducky.tasks
            : data.tasks.filter((t) => inProject(t, project)),
        }}
        initialTask={ducky.task}
        draft={draft}
        unread={!!here && ducky.detail.isError}
        agents={data.agents}
        planned={data.plans?.list.length ?? 0}
        busy={launching.isPending || planning.busy}
        submit={(request, condition) => {
          if (condition)
            planning.act({
              type: "create",
              request,
              condition,
              replaces: plan?.id,
            });
          else if (!isHeld("launch")) launching.mutate({ request });
        }}
        submitDesign={(request, build) => {
          if (!isHeld("launch")) launching.mutate({ request, build });
        }}
        cancel={close}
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
            : sent?.worktreeId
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

export const launch: Popup<Draft> = {
  className: "project-form launch-form",
  origin: ({ from, source }) => from ?? source,
  Content: Launch,
};
