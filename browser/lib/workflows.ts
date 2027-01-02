import { workflowNotice } from "../../shared/state/workflow-words.ts";
import { type WorkflowRequest } from "../../shared/schema/workflows.ts";
import { teamNameOf } from "../../shared/team.ts";
import { onDesign, onRun, useClick, useOff } from "./clicking.ts";
import { type Again } from "./clicks.ts";
import { useDucky } from "./ducky.ts";
import { useForm } from "./forms.ts";
import { useEdit } from "./team.ts";
import { designEntry, runEntry } from "../../shared/state/work.ts";

// Changes the workflow of a project, or of a task. `on` is the work whose buttons it has.
// `done` runs at the click, or once the owner answered the question of its team. A dialog gives
// `again`, which shows it once more after a failure.
export function useWorkflowChange({
  on = [],
  done,
  again,
}: { on?: string[]; done?: () => void; again?: Again } = {}) {
  const { data, report, shown } = useDucky();
  const act = useClick();
  const own = useForm();
  const edit = useEdit();
  const off = useOff(on);
  // The work or the project that a request is about.
  function about(request: WorkflowRequest) {
    if (!("id" in request)) {
      const { sourceId } = request.type === "save" ? request.workflow : request;
      const project = data.projects?.find((p) => p.sourceId === sourceId);
      return {
        title: project?.name ?? teamNameOf(data, sourceId),
        scope: `${request.type} ${sourceId}`,
      };
    }
    const { id } = request;
    const views = [shown, data];
    const run = views
      .flatMap((v) => v.workflows?.runs ?? [])
      .find((r) => r.id === id);
    // Its first agent can be blocked before it has a workflow.
    const design = views
      .flatMap((v) => v.designs ?? [])
      .find((d) => d.builder.requestId === id);
    return {
      title: run?.title ?? design?.title ?? "Workflow",
      on: run
        ? onRun(run)
        : design
          ? onDesign(design)
          : on.length
            ? on
            : ["Workflow:" + id],
      place: run
        ? { entry: runEntry(run) }
        : design && { entry: designEntry(design) },
      // Only for the small choices of a work, whose note stands there.
      ...((request.type === "tried" || request.type === "replaced") && {
        scope: "Workflow:" + id,
      }),
    };
  }
  return {
    busy: !!off || edit.busy,
    off,
    // `form` names the control of a setting, for its note.
    act(request: WorkflowRequest, form = own) {
      const plain = () => {
        const accepted = act({
          ...{ kind: "workflow", request, form, again, ...about(request) },
          said: () => workflowNotice(request, data),
        });
        if (accepted) done?.();
      };
      // The other ones are not in a team.
      if (["save", "rule", "place"].includes(request.type))
        edit.send({
          ...{ edit: { on: "workflow", request }, plain },
          done() {
            done?.();
            report(workflowNotice(request, data));
          },
        });
      else plain();
    },
  };
}
