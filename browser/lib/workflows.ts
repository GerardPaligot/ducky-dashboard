import { useMutation } from "@tanstack/react-query";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type WorkflowRequest } from "../../shared/schema/workflows.ts";
import { client, holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { withWorkflow } from "./work.ts";

const notices: Record<WorkflowRequest["type"], string> = {
  save: "Workflow saved",
  stop: "Workflow stopped",
  dismiss: "Workflow dismissed",
  resume: "Workflow resumed",
};

// Changes the workflow of a project, or of a task. Its place shows `error`. A list has
// no place for it, so it asks for a notice.
export function useWorkflowChange({ notice = false } = {}) {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending, variables } = useMutation({
    mutationKey: holding("workflow"),
    async mutationFn(request: WorkflowRequest) {
      await send("/api/workflows", request, "The workflow was not changed.");
      // A refresh can take seconds, and the next change starts from this one.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && { ...old, workflows: withWorkflow(old.workflows, request) },
      );
    },
    onSuccess: (_, { type }) => report(notices[type]),
    onError(error) {
      if (notice || gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending,
    error,
    // What is being saved, so that a control shows it at once.
    saving:
      isPending && variables.type === "save" ? variables.workflow : undefined,
    act(request: WorkflowRequest) {
      if (!isHeld("workflow")) mutate(request);
    },
  };
}
