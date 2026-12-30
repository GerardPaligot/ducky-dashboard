import { useMutation } from "@tanstack/react-query";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { teamName } from "../../shared/team.ts";
import { client, holding, isHeld } from "./client.ts";
import { send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { useEdit } from "./team.ts";
import { withDesigner, withWorkflow } from "./work.ts";

const notices: Record<
  Exclude<WorkflowRequest["type"], "answering" | "approving" | "merging">,
  string
> = {
  save: "Workflow saved",
  stop: "Workflow stopped",
  dismiss: "Workflow dismissed",
  resume: "Workflow resumed",
  guard: "List saved",
  answer: "Your answer goes to the agent soon",
  reply: "Answer sent",
  tried: "Marked as done",
  done: "Marked as done",
  recheck: "A new final check starts soon",
  rule: "Choice saved",
  review: "The review starts soon",
  place: "Choice saved",
  stacking: "Choice saved",
  improve: "The author corrects them soon",
  resend: "The findings go out again soon",
  anyway: "The workflow goes on without the missing answers",
  replaced: "Secret marked as replaced",
};

const noticeOf = (request: WorkflowRequest) =>
  request.type === "merging"
    ? request.by === "lead"
      ? "Ducky merges from now on"
      : "You merge from now on"
    : request.type === "answering"
      ? {
          lead: "The Chief of Staff answers from now on",
          team: `Same as ${teamName} from now on`,
          you: "You answer from now on",
        }[request.by]
      : request.type === "approving"
        ? request.by === "lead"
          ? "The Chief of Staff approves the designs from now on"
          : "You approve the designs from now on"
        : request.type === "anyway" && request.head
          ? "The workflow goes on with this pull request"
          : notices[request.type];

// The stop on screen, so that an old page cannot resume a later one.
export const resumeOf = ({ id, state }: ShownRun): WorkflowRequest => ({
  ...{ type: "resume", id },
  at: state.kind === "stopped" ? state.at : undefined,
});

// Changes the workflow of a project, or of a task. Its place shows `error`. A list has
// no place for it, so it asks for a notice. A dialog closes itself in `done`.
export function useWorkflowChange({
  notice = false,
  done,
}: { notice?: boolean; done?: () => void } = {}) {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const edit = useEdit();
  function finished(request: WorkflowRequest) {
    if (!gone.current) done?.();
    report(noticeOf(request));
  }
  const { mutate, error, isPending, variables } = useMutation({
    mutationKey: holding("workflow"),
    async mutationFn(request: WorkflowRequest) {
      await send("/api/workflows", request, "The workflow was not changed.");
      // A refresh can take seconds, and the next change starts from this one.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) =>
          old && {
            ...old,
            designs: withDesigner(old.designs, request),
            workflows: withWorkflow(old.workflows, request),
          },
      );
    },
    onSuccess: (_, request) => finished(request),
    onError(error) {
      if (notice || gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending || edit.busy,
    error,
    // The kind of the request that failed.
    failed: error ? variables?.type : undefined,
    // What is being saved, so that a control shows it at once.
    saving:
      isPending && variables.type === "save" ? variables.workflow : undefined,
    act(request: WorkflowRequest) {
      if (isHeld("workflow")) return;
      const plain = () => mutate(request);
      // The other ones are not in My team.
      if (["save", "rule", "place"].includes(request.type))
        edit.send({
          ...{ edit: { on: "workflow", request }, plain },
          done: () => finished(request),
        });
      else plain();
    },
  };
}
